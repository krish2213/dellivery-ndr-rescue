import { randomUUID } from "node:crypto";
import type { Db } from "../db/types.ts";
import { addTimeline } from "../timeline.ts";
import type { TmsClient } from "../tms/client.ts";
import { ACTION_ORDER, isApplied, parseShipment, type ActionName, type Payload, type TmsShipment } from "./actions.ts";
import { saveDecision, type DecisionInput } from "./decide.ts";

/**
 * confirmed  every write is proven in the TMS. The only outcome that allows "done".
 * uncertain  not proven yet. Say "I've noted it, our team will confirm."
 * rejected   the TMS refused it. Ask again or escalate.
 * blocked    not allowed after an RTO or opt-out.
 * superseded the customer has since chosen something else.
 */
export type Outcome = "confirmed" | "uncertain" | "rejected" | "blocked" | "superseded";
export type WriteResult = {
  outcome: Outcome;
  decisionId?: string;
  blockedBy?: "rto" | "opt_out";
  writes: { action: ActionName; status: string; error: string | null }[];
};

type OutboxRow = {
  id: string;
  decision_id: string;
  conversation_id: string | null;
  action: ActionName;
  payload: Payload;
  idem_key: string;
  attempts: number;
  runs: number;
};
type Finish = { status: string; error?: string; retryAfterMs?: number };

const PROVEN = ["succeeded", "succeeded_reconciled", "already_done"];
export const MAX_RUNS = 10; // after this the sweep stops and ops takes over

export type RunOptions = { budgetMs?: number; leaseMs?: number };
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Saves a confirmed choice, writes it to the TMS and reports what is proven. */
export async function confirmAndWrite(db: Db, tms: TmsClient, input: DecisionInput, opts: RunOptions = {}): Promise<WriteResult> {
  const saved = await saveDecision(db, input);
  if (!saved.saved) return { outcome: "blocked", blockedBy: saved.blockedBy, writes: [] };
  await runShipment(db, tms, input.shipmentId, opts);
  return getResult(db, saved.decisionId);
}

export async function getResult(db: Db, decisionId: string): Promise<WriteResult> {
  const writes = await db.query<{ action: ActionName; status: string; error: string | null }>(
    `SELECT o.action, o.status, o.last_error AS error FROM outbox o JOIN decisions d ON d.id = $1
     WHERE o.decision_id = d.id OR o.id = ANY(d.joined_outbox_ids)`,
    [decisionId],
  );
  writes.sort((a, b) => ACTION_ORDER.indexOf(a.action) - ACTION_ORDER.indexOf(b.action));
  const has = (...statuses: string[]) => writes.some((w) => statuses.includes(w.status));
  const outcome: Outcome =
    writes.length > 0 && writes.every((w) => PROVEN.includes(w.status)) ? "confirmed"
    : has("blocked") ? "blocked"
    : has("failed") ? "rejected"
    : has("superseded") ? "superseded"
    : "uncertain";
  return { outcome, decisionId, writes };
}

/**
 * Sends a shipment's unfinished writes, in order. Only the lease holder may send, so writes to one
 * shipment never overlap. The time budget is shorter than the lease, so the lease outlives every request.
 */
export async function runShipment(db: Db, tms: TmsClient, shipmentId: string, opts: RunOptions = {}): Promise<void> {
  const { budgetMs = 25_000 } = opts;
  const leaseMs = opts.leaseMs ?? Math.max(90_000, budgetMs * 2);
  if (leaseMs < budgetMs * 2) throw new Error("The lease must be at least twice the time budget");
  const waitUntil = Date.now() + budgetMs;
  const token = randomUUID();
  let awb: string;
  for (;;) {
    const [row] = await db.query<{ awb: string }>(
      `UPDATE shipments SET lease_token = $2, lease_until = clock_timestamp() + $3::int * interval '1 millisecond'
       WHERE id = $1 AND (lease_until IS NULL OR lease_until < clock_timestamp()) RETURNING awb`,
      [shipmentId, token, leaseMs],
    );
    if (row) {
      awb = row.awb;
      break;
    }
    if (Date.now() > waitUntil) return; // still saved: the sweep will send it
    await sleep(100 + Math.random() * 100);
  }
  try {
    await sendAll(db, tms, shipmentId, awb, token, Date.now() + budgetMs);
  } finally {
    await db.query("UPDATE shipments SET lease_token = NULL, lease_until = NULL WHERE id = $1 AND lease_token = $2", [shipmentId, token]);
  }
}

async function sendAll(db: Db, tms: TmsClient, shipmentId: string, awb: string, token: string, deadline: number) {
  let state: TmsShipment | null = null;
  for (;;) {
    const rows = await db.query<OutboxRow>(
      `SELECT o.id, o.decision_id, d.conversation_id, o.action, o.payload, o.idem_key, o.attempts, o.runs
       FROM outbox o JOIN decisions d ON d.id = o.decision_id
       WHERE o.shipment_id = $1 AND o.status IN ('pending','sending','unknown')`,
      [shipmentId],
    );
    rows.sort((a, b) => ACTION_ORDER.indexOf(a.action) - ACTION_ORDER.indexOf(b.action));
    const row = rows[0];
    if (!row) return;

    // Know the current state before writing: it may already match, or a return may be under way.
    if (!state) {
      const read = await tms.getShipment(awb, { deadline });
      state = read.kind === "ok" ? parseShipment(read.body) : null;
      if (state?.awb !== awb) state = null;
      if (!state) {
        const missing = read.kind === "rejected";
        const error = read.kind === "ok" ? "read: wrong shipment" : `read: ${read.kind === "rejected" ? `${read.status} ${read.code}` : read.reason}`;
        const status = missing && row.attempts === 0 ? "failed" : row.attempts > 0 ? "unknown" : "pending";
        const retryAfterMs = read.kind === "no_answer" ? read.retryAfterMs : 0;
        await finish(db, shipmentId, row, { status, error, retryAfterMs });
        return;
      }
      await saveState(db, shipmentId, state);
    }

    const result = await sendOne(db, tms, shipmentId, awb, token, row, state, deadline);
    if (!result) {
      state = null; // replaced by a newer choice while sending; look again
      continue;
    }
    if (result.state) state = result.state;
    await finish(db, shipmentId, row, result);
    if (!PROVEN.includes(result.status)) return; // never send a re-attempt after an unproven address
  }
}

/** Returns null if a newer choice replaced this write. */
async function sendOne(
  db: Db, tms: TmsClient, shipmentId: string, awb: string, token: string, row: OutboxRow, before: TmsShipment, deadline: number,
): Promise<(Finish & { state?: TmsShipment }) | null> {
  const applied = (s: TmsShipment | null) => isApplied(awb, row.action, row.payload, s);
  const context = { shipmentId, conversationId: row.conversation_id, decisionId: row.decision_id };

  if (applied(before)) return { status: row.attempts > 0 ? "succeeded_reconciled" : "already_done", state: before };
  if (row.action !== "opt-out" && before.opted_out) return { status: "blocked", error: "OPTED_OUT" };
  if (row.action !== "opt-out" && before.status === "RTO_CONFIRMED") return { status: "blocked", error: "RTO_CONFIRMED" };

  const [started] = await db.query(
    "UPDATE outbox SET status = 'sending' WHERE id = $1 AND status IN ('pending','sending','unknown') RETURNING id", [row.id]);
  if (!started) return null;

  let replaced = false;
  const reply = await tms.write(awb, row.action, row.payload, {
    idempotencyKey: row.idem_key,
    deadline,
    // Recorded before sending, so a crash leaves proof that the write may have been sent.
    beforeAttempt: async () => {
      const [ok] = await db.query(
        `UPDATE outbox SET attempts = attempts + 1 WHERE id = $1 AND status = 'sending'
         AND EXISTS (SELECT 1 FROM shipments WHERE id = $2 AND lease_token = $3 AND lease_until > clock_timestamp()) RETURNING id`,
        [row.id, shipmentId, token],
      );
      replaced = !ok;
      return Boolean(ok);
    },
    afterAttempt: (result) => addTimeline(db, { ...context, type: "write_attempt", detail: { action: row.action, key: row.idem_key, result } }),
  });
  if (replaced) {
    const [still] = await db.query("SELECT 1 FROM shipments WHERE id = $1 AND lease_token = $2 AND lease_until > clock_timestamp()", [shipmentId, token]);
    return still ? null : { status: "unknown", error: "lease lost" };
  }

  const maybeSaved = reply.maybeSaved || row.attempts > 0;
  const answered = reply.kind === "ok" ? parseShipment(reply.body) : null;
  // A repeated key returns the first response, which may be out of date, so after any doubt read the shipment again.
  if (answered && applied(answered) && !maybeSaved) return { status: "succeeded", state: answered };
  if (reply.kind === "rejected" && reply.code === "OPTED_OUT") return { status: "blocked", error: "OPTED_OUT" };
  if (reply.kind === "rejected" && !maybeSaved && reply.status !== 409) return { status: "failed", error: `${reply.status} ${reply.code}` };

  if (reply.kind === "ok" || maybeSaved || reply.kind === "rejected") {
    const read = await tms.getShipment(awb, { deadline });
    const now = read.kind === "ok" ? parseShipment(read.body) : null;
    if (applied(now)) return { status: "succeeded_reconciled", state: now! };
    // Refused, and the shipment proves that no attempt was saved.
    if (now?.awb === awb && reply.kind === "rejected") return { status: "failed", error: `${reply.status} ${reply.code}`, state: now };
  }
  return {
    status: maybeSaved || reply.kind !== "no_answer" ? "unknown" : "pending",
    error: reply.kind === "ok" ? "response did not match the request" : reply.kind === "rejected" ? `${reply.status} ${reply.code}` : reply.reason,
    retryAfterMs: reply.kind === "no_answer" ? reply.retryAfterMs : 0,
  };
}

async function finish(db: Db, shipmentId: string, row: OutboxRow, result: Finish & { state?: TmsShipment }) {
  const open = result.status === "unknown" || result.status === "pending";
  const giveUp = open && row.runs + 1 >= MAX_RUNS;
  // 1, 2, 4 … 30 minutes between sweeps, or longer if the TMS asks for it.
  const delayMs = Math.max(result.retryAfterMs ?? 0, Math.min(60_000 * 2 ** row.runs, 30 * 60_000));
  await db.tx(async (tx) => {
    if (result.state) await saveState(tx, shipmentId, result.state);
    const [updated] = await tx.query(
      `UPDATE outbox SET status = $2, last_error = $3, runs = runs + 1,
         next_run_at = clock_timestamp() + $4::int * interval '1 millisecond',
         finished_at = CASE WHEN $5::boolean THEN NULL ELSE clock_timestamp() END
       WHERE id = $1 AND status IN ('pending','sending','unknown') RETURNING id`,
      [row.id, result.status, result.error ?? null, delayMs, open],
    );
    if (!updated) return; // replaced meanwhile: keep that status
    const context = { shipmentId, conversationId: row.conversation_id, decisionId: row.decision_id };
    await addTimeline(tx, { ...context, type: `write_${result.status}`, detail: { action: row.action, ...(result.error ? { error: result.error } : {}), ...(result.state ? { tms: readBack(result.state) } : {}) } });
    if (result.status === "failed" || result.status === "blocked") {
      const cancelled = await tx.query<{ action: string }>(
        `UPDATE outbox SET status = 'cancelled', last_error = $2, finished_at = clock_timestamp()
         WHERE shipment_id = $1 AND status IN ('pending','sending','unknown') RETURNING action`,
        [shipmentId, `${row.action} ${result.status}`],
      );
      if (cancelled.length) await addTimeline(tx, { ...context, type: "writes_cancelled", detail: { actions: cancelled.map((c) => c.action) } });
    }
    if (result.status === "failed" || result.status === "unknown" || giveUp) {
      if (row.conversation_id) {
        await tx.query("UPDATE conversations SET attention_reason = $2, updated_at = now() WHERE id = $1", [row.conversation_id, `write_${result.status}`]);
      }
      if (giveUp) await addTimeline(tx, { ...context, type: "write_needs_ops", detail: { action: row.action } });
    } else if (PROVEN.includes(result.status) && row.conversation_id) {
      await tx.query(
        "UPDATE conversations SET attention_reason = NULL, updated_at = now() WHERE id = $1 AND attention_reason IN ('write_unknown','write_pending')",
        [row.conversation_id],
      );
    }
  });
}

/** What the TMS showed, without the address. */
const readBack = (s: TmsShipment) => ({ awb: s.awb, status: s.status, next_attempt: s.next_attempt ?? null, payment_mode: s.payment_mode ?? null, opted_out: s.opted_out === true });

async function saveState(db: Pick<Db, "query">, shipmentId: string, s: TmsShipment) {
  await db.query(
    `UPDATE shipments SET status = $2, payment_mode = coalesce($3, payment_mode), address = coalesce($4::jsonb, address),
       next_attempt = $5::jsonb, payment_link = coalesce($6, payment_link), opted_out = opted_out OR $7::boolean, synced_at = clock_timestamp()
     WHERE id = $1`,
    [shipmentId, s.status, s.payment_mode ?? null, s.address ? JSON.stringify(s.address) : null,
      s.next_attempt ? JSON.stringify(s.next_attempt) : null, s.payment_link ?? null, s.opted_out === true],
  );
}

/** Finishes stuck writes. Call it on a schedule. `clientFor` builds a client for a TMS account. Returns the shipments it tried. */
export async function sweepWrites(db: Db, clientFor: (accountId: string) => Promise<TmsClient>, opts: RunOptions & { limit?: number; deadline?: number } = {}): Promise<string[]> {
  const due = await db.query<{ id: string; account_id: string }>(
    `SELECT s.id, s.account_id FROM shipments s
     JOIN (SELECT shipment_id, min(next_run_at) AS due FROM outbox
           WHERE status IN ('pending','sending','unknown') AND next_run_at <= clock_timestamp() AND runs < $1
           GROUP BY shipment_id) o ON o.shipment_id = s.id
     ORDER BY o.due LIMIT $2`,
    [MAX_RUNS, opts.limit ?? 10],
  );
  const tried: string[] = [];
  for (const { id, account_id } of due) {
    if (opts.deadline && Date.now() + 2 * (opts.budgetMs ?? 25_000) > opts.deadline) break;
    await runShipment(db, await clientFor(account_id), id, opts);
    tried.push(id);
  }
  return tried;
}
