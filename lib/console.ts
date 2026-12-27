/** What the ops console reads and does. Phones and addresses are hidden here, before anything leaves the server. */
import type { Db, Row } from "./db/types.ts";
import { maskMessage } from "./agent/privacy.ts";
import { addTimeline } from "./timeline.ts";
import type { Evidence } from "./receipt-types.ts";

const PROVEN = "('succeeded','succeeded_reconciled','already_done')";
const NEEDS = "(c.attention_reason IS NOT NULL OR c.bot_paused)";

export type Filters = { status?: string; reason?: string; language?: string; brand?: string; attention?: boolean; limit?: number };
export type CaseRow = {
  id: string; contacted: boolean; awb: string; brand: string | null; item: string | null; cod_amount: number | null; reason_code: string; state: string;
  language: string | null; bot_paused: boolean; attention_reason: string | null; updated_at: string; last_text: string | null; last_sender: string | null;
};
export type Metrics = { contacted: number; resolved: number; rescued: number; rescuedPct: number | null; medianMinutes: number | null; costInr: number; costPerRescue: number | null };
export type CaseList = { cases: CaseRow[]; total: number; attention: number; metrics: Metrics; brands: string[] };

export async function listCases(db: Db, f: Filters): Promise<CaseList> {
  const from = "FROM ndr_events n JOIN shipments s ON s.id = n.shipment_id LEFT JOIN conversations c ON c.ndr_event_id = n.id";
  const where = `WHERE CASE $1 WHEN 'all' THEN true WHEN 'contacted' THEN c.id IS NOT NULL WHEN 'not_contacted' THEN c.id IS NULL ELSE c.state = $1 END
    AND ($2 = '' OR n.reason_code = $2) AND ($3 = '' OR c.language = $3) AND ($4 = '' OR s.brand = $4) AND (NOT $5::boolean OR ${NEEDS})`;
  const params = [f.status || "contacted", f.reason ?? "", f.language ?? "", f.brand ?? "", f.attention ?? false];
  const [rows, [counts], brands, metrics] = await Promise.all([
    db.query<CaseRow & { last_body: string | null }>(
      `SELECT coalesce(c.id, n.id) AS id, c.id IS NOT NULL AS contacted, s.awb, s.brand, s.items->0->>'name' AS item, s.cod_amount::float8 AS cod_amount, n.reason_code,
         coalesce(c.state, 'not_contacted') AS state, c.language, coalesce(c.bot_paused, false) AS bot_paused, c.attention_reason,
         coalesce(c.updated_at, n.created_at) AS updated_at, m.masked AS last_text, m.body AS last_body, m.sender AS last_sender
       ${from} LEFT JOIN LATERAL (SELECT masked, body, sender FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) m ON true
       ${where} ORDER BY coalesce(c.updated_at, n.created_at) DESC, n.id LIMIT $6`, [...params, f.limit ?? 50]),
    db.query<{ total: number; attention: number }>(
      `SELECT (SELECT count(*)::int ${from} ${where}) AS total, (SELECT count(*)::int FROM conversations c WHERE ${NEEDS}) AS attention`, params),
    db.query<{ brand: string }>("SELECT DISTINCT brand FROM shipments WHERE brand IS NOT NULL ORDER BY brand"),
    readMetrics(db),
  ]);
  return {
    cases: rows.map(({ last_body, ...row }) => ({ ...row, last_text: row.last_text ?? (last_body && maskMessage(last_body).masked) })),
    total: counts.total, attention: counts.attention, metrics, brands: brands.map((b) => b.brand),
  };
}

/** Counts shipments, not chats, and only writes the TMS has proven. */
export async function readMetrics(db: Db): Promise<Metrics> {
  const [m] = await db.query<{ contacted: number; resolved: number; rescued: number; median: number | null; cost: number }>(
    `WITH contacted AS (
       SELECT c.shipment_id, min(m.created_at) AS first_at FROM conversations c JOIN messages m ON m.conversation_id = c.id AND m.sender <> 'customer' GROUP BY 1),
     solved AS (
       SELECT o.shipment_id, k.first_at, min(o.finished_at) AS solved_at, bool_or(o.action = 'reattempt') AS rebooked
       FROM outbox o JOIN contacted k USING (shipment_id) WHERE o.action IN ('reattempt','rto') AND o.status IN ${PROVEN} GROUP BY 1, 2)
     SELECT (SELECT count(*)::int FROM contacted) AS contacted, count(*)::int AS resolved,
       (count(*) FILTER (WHERE rebooked AND s.status = 'REATTEMPT_SCHEDULED'))::int AS rescued,
       (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM solved_at - first_at)) / 60)::float8 AS median,
       (SELECT coalesce(sum(cost_inr), 0)::float8 FROM llm_calls) AS cost
     FROM solved JOIN shipments s ON s.id = solved.shipment_id`);
  return {
    contacted: m.contacted, resolved: m.resolved, rescued: m.rescued, medianMinutes: m.median, costInr: m.cost,
    rescuedPct: m.contacted ? (100 * m.rescued) / m.contacted : null, costPerRescue: m.rescued ? m.cost / m.rescued : null,
  };
}

export type ChatMessage = { id: string; sender: "customer" | "bot" | "ops"; text: string; at: string };
export type TimelineRow = { id: number; type: string; detail: Record<string, unknown>; at: string };
export type Write = { action: string; payload: Record<string, unknown>; key: string; status: string; attempts: number; error: string | null; finished_at: string | null; readBack: Record<string, unknown> | null };
export type Receipt = { id: string; at: string; request: string | null; confirmation: string | null; evidence: Evidence; writes: Write[] };
export type AiCall = { id: string; provider: string; model: string; seen: string; answer: unknown; error: string | null; tokens_in: number; tokens_out: number; cost_inr: number; latency_ms: number; at: string };
export type CaseDetail = {
  id: string; contacted: boolean; awb: string; brand: string | null; item: string | null; cod_amount: number | null; payment_mode: string | null; status: string;
  next_attempt: { date: string; slot: string } | null; opted_out: boolean; reason_code: string; courier_remark: string | null; attempt_no: number | null; attempted_at: string | null;
  state: string; language: string | null; bot_paused: boolean; attention_reason: string | null; busy: boolean;
  phone: string; address: string; reminder: { status: string; due_at: string; sent_at: string | null } | null;
  messages: ChatMessage[]; timeline: TimelineRow[]; receipts: Receipt[]; ai: AiCall[];
};

const hidePhone = (phone?: string) => (phone ? `•••••• ${phone.replace(/\D/g, "").slice(-4)}` : "Not given");
const hidePincode = (pincode?: unknown) => (pincode ? `${String(pincode).slice(0, 3)}•••` : "");
const hideAddress = (a: { city?: unknown; pincode?: unknown }) => ["House and street hidden", `${a.city ?? ""} ${hidePincode(a.pincode)}`.trim()].filter(Boolean).join(", ");

function hidePayload(action: string, payload: Record<string, unknown>): Record<string, unknown> {
  if (action !== "address") return payload;
  return { line1: "[hidden]", landmark: payload.landmark ? "[hidden]" : null, city: payload.city, pincode: hidePincode(payload.pincode) };
}

const MESSAGES = "SELECT id, sender, masked, body, created_at AS at FROM messages WHERE conversation_id = $1 ORDER BY created_at LIMIT 300";
type MessageRow = { id: string; sender: ChatMessage["sender"]; masked: string | null; body: string; at: string };

export async function readCase(db: Db, id: string): Promise<CaseDetail | null> {
  const [c] = await db.query<Row & { conversation_id: string | null; shipment_id: string }>(
    `SELECT coalesce(c.id, n.id) AS id, c.id AS conversation_id, s.id AS shipment_id, s.awb, s.brand, s.items->0->>'name' AS item, s.cod_amount::float8 AS cod_amount, s.payment_mode,
       s.status, s.next_attempt, s.opted_out, n.reason_code, n.courier_remark, n.attempt_no, n.attempted_at, coalesce(c.state, 'not_contacted') AS state, c.language,
       coalesce(c.bot_paused, false) AS bot_paused, c.attention_reason, coalesce(c.busy_until > clock_timestamp(), false) AS busy,
       s.customer->>'phone' AS phone, s.customer->>'name' AS name, s.address, to_jsonb(r) - 'conversation_id' AS reminder
     FROM ndr_events n JOIN shipments s ON s.id = n.shipment_id LEFT JOIN conversations c ON c.ndr_event_id = n.id LEFT JOIN reminders r ON r.conversation_id = c.id
     WHERE c.id = $1 OR (n.id = $1 AND c.id IS NULL) LIMIT 1`, [id]);
  if (!c) return null;
  const { conversation_id: conversationId, shipment_id: shipmentId, name, address, phone, ...rest } = c;
  const [messages, timeline, decisions, ai] = conversationId ? await Promise.all([
    db.query<MessageRow>(MESSAGES, [conversationId]),
    db.query<TimelineRow & { decision_id: string | null }>(
      "SELECT id, type, detail, decision_id, created_at AS at FROM timeline_events WHERE shipment_id = $1 AND (conversation_id = $2 OR conversation_id IS NULL) ORDER BY id LIMIT 500", [shipmentId, conversationId]),
    db.query<{ id: string; at: string; message_id: string | null; evidence: Evidence; writes: (Omit<Write, "readBack"> & { decision_id: string })[] | null }>(
      `SELECT d.id, d.created_at AS at, d.message_id, d.evidence,
         (SELECT jsonb_agg(jsonb_build_object('action', o.action, 'payload', o.payload, 'key', o.idem_key, 'status', o.status, 'attempts', o.attempts, 'error', o.last_error,
            'finished_at', o.finished_at, 'decision_id', o.decision_id) ORDER BY o.created_at)
          FROM outbox o WHERE o.decision_id = d.id OR o.id = ANY(d.joined_outbox_ids)) AS writes
       FROM decisions d WHERE d.conversation_id = $1 ORDER BY d.created_at DESC LIMIT 50`, [conversationId]),
    db.query<Omit<AiCall, "seen"> & { seen: string }>(
      `SELECT id, provider, model, masked_prompt AS seen, response AS answer, error, tokens_in, tokens_out, cost_inr::float8 AS cost_inr, latency_ms, created_at AS at
       FROM llm_calls WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 50`, [conversationId]),
  ]) : [[], [], [], []];

  const names = typeof name === "string" ? [name] : [];
  const shown = messages.map((m) => ({ id: m.id, sender: m.sender, at: m.at, text: m.masked ?? maskMessage(m.body, { names }).masked }));
  const textOf = (messageId?: string | null) => shown.find((m) => m.id === messageId)?.text ?? null;
  return {
    ...(rest as Omit<CaseDetail, "contacted" | "phone" | "address" | "messages" | "timeline" | "receipts" | "ai">),
    contacted: Boolean(conversationId), phone: hidePhone(phone as string | undefined), address: hideAddress((address ?? {}) as Record<string, unknown>),
    messages: shown,
    timeline: timeline.map(({ id, type, detail, at }) => ({ id, type, detail, at })),
    receipts: decisions.map((d) => ({
      id: d.id, at: d.at, evidence: d.evidence, request: textOf(d.evidence.messageId), confirmation: d.evidence.messageId === d.message_id ? null : textOf(d.message_id),
      writes: (d.writes ?? []).map(({ decision_id, ...w }) => ({
        ...w, payload: hidePayload(w.action, w.payload),
        readBack: (timeline.findLast((e) => e.decision_id === decision_id && e.detail.action === w.action && e.detail.tms)?.detail.tms as Record<string, unknown> | undefined) ?? null,
      })),
    })),
    ai,
  };
}

/** A refusal the console can show. */
export class OpsError extends Error {}

/** Changes a conversation under its row lock, so a reply, a reminder and a takeover cannot cross. */
async function change<T>(db: Db, id: string, work: (tx: Parameters<Parameters<Db["tx"]>[0]>[0], c: { shipment_id: string; state: string; bot_paused: boolean; silenced: boolean }) => Promise<T>): Promise<T> {
  return db.tx(async (tx) => {
    const [c] = await tx.query<{ shipment_id: string; state: string; bot_paused: boolean; silenced: boolean }>(
      `SELECT c.shipment_id, c.state, c.bot_paused,
         s.opted_out OR EXISTS (SELECT 1 FROM opt_outs o WHERE o.account_id = s.account_id AND o.customer_hash = s.customer_hash) AS silenced
       FROM conversations c JOIN shipments s ON s.id = c.shipment_id WHERE c.id = $1 FOR UPDATE OF c`, [id]);
    if (!c) throw new OpsError("This case has no conversation yet.");
    return work(tx, c);
  });
}

/** Pauses the bot. An open question is dropped: a later "yes" is meant for the person, not for the bot. */
export const takeOver = (db: Db, id: string) => change(db, id, async (tx, c) => {
  if (c.silenced) throw new OpsError("The customer opted out, so nobody may message them.");
  if (c.bot_paused) return;
  await tx.query("UPDATE conversations SET bot_paused = true, state = CASE state WHEN 'confirming' THEN 'collecting' ELSE state END, draft = draft - 'pending' - 'awaiting' - 'landmarkOffered' - 'basis', updated_at = now() WHERE id = $1", [id]);
  await tx.query("UPDATE reminders SET status = 'cancelled' WHERE conversation_id = $1 AND status = 'scheduled'", [id]);
  await addTimeline(tx, { shipmentId: c.shipment_id, conversationId: id, type: "taken_over" });
});

export const handBack = (db: Db, id: string) => change(db, id, async (tx, c) => {
  if (!c.bot_paused) return;
  // The person has dealt with it. The bot answers the customer's next message.
  await tx.query(
    `UPDATE conversations SET bot_paused = false, attention_reason = CASE WHEN draft ? 'unsettled' THEN attention_reason END, updated_at = now(),
       state = CASE WHEN state IN ('needs_human','no_response','closed_abuse','confirming','opened') THEN 'collecting' ELSE state END, draft = draft - 'unclear' WHERE id = $1`, [id]);
  await addTimeline(tx, { shipmentId: c.shipment_id, conversationId: id, type: "handed_back" });
});

export const sendAsHuman = (db: Db, id: string, text: string) => change(db, id, async (tx, c) => {
  if (c.silenced) throw new OpsError("The customer opted out, so nobody may message them.");
  if (!c.bot_paused) throw new OpsError("Take over first, so the bot does not answer at the same time.");
  await tx.query("INSERT INTO messages (conversation_id, sender, body, masked) VALUES ($1, 'ops', $2, $3)", [id, text, maskMessage(text, { keep: [text] }).masked]);
  await tx.query("UPDATE conversations SET updated_at = now() WHERE id = $1", [id]);
  await addTimeline(tx, { shipmentId: c.shipment_id, conversationId: id, type: "ops_message" });
});
