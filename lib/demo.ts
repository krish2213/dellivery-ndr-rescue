/** The public demo: real sandbox NDRs under our own TMS key. It can reach only cases that it created itself. */
import { randomUUID } from "node:crypto";
import { fetchNdr, openConversation, StartError, type EngineDeps } from "./agent/engine.ts";
import { SCENARIOS, type ScenarioId } from "./demo-options.ts";
import { describeEvent, showMasked, type Stage, type Tone } from "./view.ts";
import type { Language } from "./agent/types.ts";
import type { Db } from "./db/types.ts";

export async function startDemo(deps: EngineDeps, accountId: string, scenario: ScenarioId, language: Language): Promise<string> {
  const { reason } = SCENARIOS.find((s) => s.id === scenario)!;
  const deadline = deps.deadline ?? Date.now() + 60_000;
  const client = await deps.clientFor(accountId);
  const created = await client.request("POST", "/v1/sandbox/ndr", { body: { reason_code: reason, language, customer_name: "Demo Customer" }, idempotencyKey: `demo_${randomUUID()}`, deadline });
  const awb = created.kind === "ok" ? (created.body as { awb?: string })?.awb : undefined;
  if (!awb) throw new StartError(503, "The sandbox TMS is not answering. Please try again in a minute.");
  // The webhook for this NDR may arrive too; only the first of us opens the chat.
  const { conversationId } = await openConversation(deps.db, accountId, await fetchNdr(client, awb, deadline), deps.now?.() ?? new Date(), { onlyFirst: true });
  await deps.db.query("INSERT INTO demo_cases (conversation_id, scenario) VALUES ($1, $2) ON CONFLICT DO NOTHING", [conversationId, scenario]);
  return conversationId;
}

export const isDemoCase = async (db: Db, id: string) => (await db.query("SELECT 1 FROM demo_cases WHERE conversation_id = $1", [id])).length > 0;

export type DemoStep = { key: string; at: string; stage: Stage; tone: Tone; label: string; note?: string };
export type DemoCase = {
  id: string; scenario: ScenarioId; awb: string; brand: string | null; state: string; language: Language; bot_paused: boolean; opted_out: boolean; can_remind: boolean; confirming: boolean; busy: boolean;
  messages: { id: string; sender: "customer" | "bot" | "ops"; text: string; at: string }[]; steps: DemoStep[];
};

export async function readDemo(db: Db, id: string): Promise<DemoCase | null> {
  const [c] = await db.query<Omit<DemoCase, "messages" | "steps">>(
    `SELECT c.id, d.scenario, s.awb, s.brand, c.state, c.language, c.bot_paused, s.opted_out, coalesce(c.busy_until > clock_timestamp(), false) AS busy,
       (c.state = 'opened' AND NOT c.bot_paused AND coalesce(r.status = 'scheduled', false)) AS can_remind,
       (c.draft ? 'pending' AND NOT c.draft ? 'awaiting') AS confirming
     FROM demo_cases d JOIN conversations c ON c.id = d.conversation_id JOIN shipments s ON s.id = c.shipment_id LEFT JOIN reminders r ON r.conversation_id = c.id WHERE c.id = $1`, [id]);
  if (!c) return null;
  const [messages, events] = await Promise.all([
    db.query<{ id: string; sender: "customer" | "bot" | "ops"; text: string; masked: string | null; at: string }>(
      "SELECT id, sender, body AS text, masked, created_at AS at FROM messages WHERE conversation_id = $1 ORDER BY created_at LIMIT 200", [id]),
    db.query<{ id: number; type: string; detail: Record<string, unknown>; at: string }>(
      "SELECT id, type, detail, created_at AS at FROM timeline_events WHERE conversation_id = $1 ORDER BY id LIMIT 400", [id]),
  ]);
  const steps: DemoStep[] = [
    ...messages.filter((m) => m.sender === "customer").map((m) => ({
      key: m.id, at: m.at, stage: "case" as const, tone: "neutral" as const, label: "Message received", note: m.masked === null ? "Hiding private details" : `${/<[A-Z]+_\d+>/.test(m.masked) ? "The AI sees" : "Customer wrote"}: "${showMasked(m.masked)}"`,
    })),
    ...events.map((e) => ({ key: `e${e.id}`, at: e.at, ...describeEvent(e.type, e.detail) })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  return { ...c, messages: messages.map(({ id, sender, text, at }) => ({ id, sender, text, at })), steps };
}
