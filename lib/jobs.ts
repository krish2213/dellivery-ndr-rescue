/** Work that no customer message triggers: reminders, hand-offs, stuck writes and new NDRs. */
import { announceSettled, fetchNdr, openConversation, saveNdr, sendReminder, type EngineDeps, type NdrEvent } from "./agent/engine.ts";
import { sweepWrites } from "./writes/execute.ts";
import type { Db } from "./db/types.ts";

/** NDRs older than this when we first see them are listed, but not messaged: the courier has moved on. */
export const FRESH_MS = 2 * 60 * 60_000;
const PAGES_PER_RUN = 10;

export type JobResult = { reminders: number; handedToOps: number; writesRetried: number; settled: number; pages: number; newNdrs: number; opened: number; errors: string[] };

/** One run of the scheduled job. Each step is safe to repeat, and one failing step does not stop the others. */
export async function runJobs(deps: EngineDeps, ownAccountId: string | null): Promise<JobResult> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const deadline = deps.deadline ?? Date.now() + 60_000;
  const result: JobResult = { reminders: 0, handedToOps: 0, writesRetried: 0, settled: 0, pages: 0, newNdrs: 0, opened: 0, errors: [] };
  const step = async (name: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      result.errors.push(`${name}: ${(error as Error)?.name ?? "failed"}`); // the message could hold customer data
    }
  };

  await step("reminders", async () => {
    const due = await db.query<{ conversation_id: string }>(
      "SELECT conversation_id FROM reminders WHERE status = 'scheduled' AND due_at <= $1 ORDER BY due_at LIMIT 200", [now.toISOString()]);
    for (const { conversation_id } of due) if (await sendReminder(db, conversation_id, now)) result.reminders++;
  });
  await step("hand-off", async () => {
    result.handedToOps = await handSilentCasesToOps(db, now);
  });
  await step("writes", async () => {
    const tried = await sweepWrites(db, deps.clientFor, { budgetMs: 25_000, deadline });
    result.writesRetried = tried.length;
    for (const id of tried) result.settled += await announceSettled(deps, "shipment_id", id);
  });
  if (ownAccountId) await step("feed", () => pollFeed(deps, ownAccountId, now, deadline, result));

  await db.query("INSERT INTO job_runs (result, started_at) VALUES ($1::jsonb, $2)", [JSON.stringify(result), now.toISOString()]);
  return result;
}

/** No reply for as long after the reminder as before it: ops takes the case. */
async function handSilentCasesToOps(db: Db, now: Date): Promise<number> {
  const rows = await db.query(
    `WITH silent AS (
       UPDATE conversations c SET state = 'no_response', attention_reason = 'no_response', updated_at = now()
       FROM reminders r
       WHERE r.conversation_id = c.id AND c.state = 'opened' AND NOT c.bot_paused AND r.status = 'sent'
         AND $1::timestamptz - r.sent_at >= least(r.due_at - c.created_at, interval '1 day')
       RETURNING c.id, c.shipment_id)
     INSERT INTO timeline_events (shipment_id, conversation_id, type) SELECT shipment_id, id, 'no_response' FROM silent RETURNING id`,
    [now.toISOString()]);
  return rows.length;
}

async function pollFeed(deps: EngineDeps, accountId: string, now: Date, deadline: number, result: JobResult) {
  const { db } = deps;
  const client = await deps.clientFor(accountId);
  const [cursor] = await db.query<{ next_page: number }>("SELECT next_page FROM sync_cursor WHERE account_id = $1", [accountId]);
  let page = cursor?.next_page ?? 1;
  while (result.pages < PAGES_PER_RUN && Date.now() + 15_000 < deadline) {
    // The poll lane leaves room for live conversations.
    const reply = await client.request("GET", `/v1/ndr?status=open&page=${page}&per_page=50`, { lane: "poll", deadline: Math.min(deadline, Date.now() + 65_000) });
    if (reply.kind !== "ok") {
      result.errors.push(`feed page ${page}: ${reply.kind === "rejected" ? reply.status : reply.reason}`);
      return;
    }
    const { data = [], next_page } = reply.body as { data?: NdrEvent[]; next_page?: number | null };
    for (const event of data) {
      if (!event?.awb || !event.ndr_id) continue;
      const { isNew, opened } = await takeIn(db, accountId, event, now);
      if (isNew) result.newNdrs++;
      if (opened) result.opened++;
    }
    result.pages++;
    // Closed NDRs leave the list and later ones move up, so at the end step back one page and look again next time.
    const next = next_page ?? Math.max(1, page - 1);
    await db.query(
      "INSERT INTO sync_cursor (account_id, next_page) VALUES ($1, $2) ON CONFLICT (account_id) DO UPDATE SET next_page = excluded.next_page, updated_at = now()",
      [accountId, next]);
    if (!next_page) return;
    page = next_page;
  }
}

/** Stores an NDR once per ndr_id and messages the customer if the failed attempt is recent. */
export async function takeIn(db: Db, accountId: string, event: NdrEvent, now: Date): Promise<{ isNew: boolean; opened: boolean }> {
  const { isNew, ndrId } = await db.tx((tx) => saveNdr(tx, accountId, event));
  const age = now.getTime() - Date.parse(event.attempted_at ?? "");
  if (!(age < FRESH_MS)) return { isNew, opened: false };
  const [known] = await db.query("SELECT 1 FROM conversations WHERE ndr_event_id = $1 LIMIT 1", [ndrId]);
  if (known) return { isNew, opened: false };
  const { messages } = await openConversation(db, accountId, event, now, { onlyFirst: true });
  return { isNew, opened: messages.length > 0 };
}

/** Finds the AWB in a webhook body, whatever it is wrapped in. */
export function awbIn(body: unknown, depth = 0): string | null {
  if (!body || typeof body !== "object" || depth > 4) return null;
  const { awb } = body as { awb?: unknown };
  if (typeof awb === "string" && /^[\w.-]{1,64}$/.test(awb)) return awb;
  for (const value of Object.values(body)) {
    const found = awbIn(value, depth + 1);
    if (found) return found;
  }
  return null;
}

/** The names of the fields, never their values. */
export const shapeOf = (value: unknown, depth = 0): unknown =>
  Array.isArray(value) ? [shapeOf(value[0], depth + 1)]
  : value && typeof value === "object" && depth < 4 ? Object.fromEntries(Object.entries(value).slice(0, 40).map(([k, v]) => [k, shapeOf(v, depth + 1)]))
  : typeof value;

/** The webhook only tells us where to look. The NDR itself is read from the TMS, so a forged call cannot invent one. */
export async function takeInByAwb(deps: EngineDeps, accountId: string, awb: string) {
  const event = await fetchNdr(await deps.clientFor(accountId), awb, deps.deadline ?? Date.now() + 80_000);
  return takeIn(deps.db, accountId, event, deps.now?.() ?? new Date());
}
