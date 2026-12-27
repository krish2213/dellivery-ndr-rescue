/**
 * The conversation engine, shared by the web chat and the eval hooks.
 * The AI or the rules say what the customer means. This code decides what happens, and nothing is written
 * to the TMS until the customer confirms a read-back. STOP is the only exception.
 */
import { randomUUID } from "node:crypto";
import { keyedHash } from "../crypto.ts";
import type { Db, Queryable } from "../db/types.ts";
import { addTimeline } from "../timeline.ts";
import { allowedLanguage, allows, brandRules } from "../brands.ts";
import type { TmsClient } from "../tms/client.ts";
import type { Action, ActionName } from "../writes/actions.ts";
import { confirmAndWrite, getResult, MAX_RUNS, runShipment, type WriteResult } from "../writes/execute.ts";
import { cityOfPincode, correctNumber, maskLine } from "./address.ts";
import { istToday, lastDate, requestedDate, resolveDate } from "./dates.ts";
import { isSafeReply } from "./guard.ts";
import type { Llm } from "./llm.ts";
import { maskMessage } from "./privacy.ts";
import { hasRomanIndianWord, isExactStop, isPlainYes, isSmallTalk, isYesEmoji, languageOf, parseRules } from "./rules.ts";
import { openerFor, openingLanguage, STRINGS, when, type Opener } from "./templates.ts";
import type { AddressParts, DateRule, Draft, Intent, Language, Understanding } from "./types.ts";

export type EngineDeps = {
  db: Db;
  clientFor: (accountId: string) => Promise<TmsClient>;
  /** Null = rules only. */
  llm: Llm | null;
  now?: () => Date;
  /** Epoch ms by which the reply must be ready. */
  deadline?: number;
};

export type NdrEvent = {
  ndr_id: string; awb: string; brand?: string; reason_code?: string; courier_remark?: string; attempt_no?: number; attempted_at?: string;
  payment_mode?: string; cod_amount?: number; customer?: { name?: string; phone?: string; preferred_language?: string | null };
  address?: { line1?: string; landmark?: string | null; city?: string; pincode?: string }; items?: { name?: string }[];
};

type Conversation = {
  id: string; state: string; language: Language; draft: Draft; bot_paused: boolean; attention_reason: string | null;
  shipment_id: string; account_id: string; awb: string; brand: string | null; customer: { name?: string }; cod_amount: string | number | null;
  items: { name?: string }[]; status: string; payment_mode: string | null; address: AddressParts & { landmark?: string | null };
  next_attempt: { date: string; slot: "morning" | "afternoon" | "evening" } | null; opted_out: boolean; customer_out: boolean;
  reason_code: string | null; courier_remark: string | null;
};

export class StartError extends Error {
  readonly status: 401 | 404 | 503;
  constructor(status: 401 | 404 | 503, message: string) {
    super(message);
    this.status = status;
  }
}

/** Sandbox-made NDRs all share one placeholder phone, so one STOP would silence every other test case. */
const SANDBOX_AWB = /^DLVS[0-9A-F]{8}$/;
const customerHash = (event: NdrEvent) =>
  keyedHash("customer", SANDBOX_AWB.test(event.awb) || !event.customer?.phone ? `awb:${event.awb}` : event.customer.phone.replace(/\D/g, "").slice(-10));

/** How long a confirmed write may wait, mostly for the TMS limit of 30 requests a minute. */
export const WRITE_WAIT_MS = 75_000;
const DEFAULT_REASON = "CUSTOMER_NOT_REACHABLE";

/** What each opener offers. If the brand does not allow it, we only ask for a day. */
const OFFERS: Record<Opener, ActionName> = {
  missed: "reattempt", later: "reattempt", no_cash: "payment-mode", address: "address", landmark: "address", pincode: "address", not_ordered: "rto", refused: "rto",
};
function openerText(brand: string | null | undefined, language: Language, reason: string, remark: string | null): string {
  const opener = openerFor(reason, remark);
  return allows(brand, OFFERS[opener]) ? STRINGS[language].opener[opener] : STRINGS[language].askSchedule;
}

/** Reads one NDR from the feed by AWB, never the whole feed. */
export async function fetchNdr(client: TmsClient, awb: string, deadline: number): Promise<NdrEvent> {
  const reply = await client.request("GET", `/v1/ndr?awb=${encodeURIComponent(awb)}`, { deadline });
  if (reply.kind === "rejected") throw reply.status === 401 || reply.status === 403 ? new StartError(401, "Invalid TMS key") : new StartError(404, "Unknown AWB");
  if (reply.kind === "no_answer") throw new StartError(503, "The TMS is not answering. Please try again.");
  const events = ((reply.body as { data?: NdrEvent[] } | null)?.data ?? []).filter((e) => e?.awb === awb && e.ndr_id);
  const event = events.sort((a, b) => String(b.attempted_at ?? "").localeCompare(String(a.attempted_at ?? "")))[0];
  if (!event) throw new StartError(404, "Unknown AWB");
  return event;
}

export async function startConversation(
  deps: EngineDeps, input: { accountId: () => Promise<string>; client: TmsClient; awb: string },
): Promise<{ conversationId: string; messages: string[] }> {
  const event = await fetchNdr(input.client, input.awb, deps.deadline ?? Date.now() + 80_000);
  return openConversation(deps.db, await input.accountId(), event, deps.now?.() ?? new Date());
}

/** Saves an NDR once. `isNew` is false if this ndr_id was already known. */
export async function saveNdr(tx: Queryable, accountId: string, event: NdrEvent) {
  const [shipment] = await tx.query<{ id: string; status: string; opted_out: boolean }>(
    `INSERT INTO shipments (account_id, awb, brand, customer, customer_hash, cod_amount, items, payment_mode, address)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8, $9::jsonb)
     ON CONFLICT (account_id, awb) DO UPDATE SET brand = excluded.brand, customer = excluded.customer RETURNING id, status, opted_out`,
    [accountId, event.awb, event.brand ?? null, JSON.stringify(event.customer ?? {}), customerHash(event), event.cod_amount ?? null,
      JSON.stringify(event.items ?? []), event.payment_mode ?? null, JSON.stringify(event.address ?? {})]);
  const [added] = await tx.query<{ id: string }>(
    `INSERT INTO ndr_events (account_id, shipment_id, ndr_id, reason_code, courier_remark, attempt_no, attempted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (account_id, ndr_id) DO NOTHING RETURNING id`,
    [accountId, shipment.id, event.ndr_id, event.reason_code ?? DEFAULT_REASON, event.courier_remark ?? null, event.attempt_no ?? null, event.attempted_at ?? null]);
  const [ndr] = added ? [added] : await tx.query<{ id: string }>("SELECT id FROM ndr_events WHERE account_id = $1 AND ndr_id = $2", [accountId, event.ndr_id]);
  return { shipment, ndrId: ndr.id, isNew: Boolean(added) };
}

/** Sends the opener. With `onlyFirst`, does nothing if this NDR already has a conversation. */
export async function openConversation(
  db: Db, accountId: string, event: NdrEvent, now: Date, options: { onlyFirst?: boolean } = {},
): Promise<{ conversationId: string; messages: string[] }> {
  const rules = brandRules(event.brand);
  const language = allowedLanguage(event.brand, openingLanguage(event.customer?.preferred_language, event.address?.city));
  const reason = event.reason_code ?? DEFAULT_REASON;
  const strings = STRINGS[language];

  return db.tx(async (tx) => {
    const { shipment, ndrId } = await saveNdr(tx, accountId, event);
    // saveNdr updates the shipment row, so a second opener for the same NDR waits here and then sees the first.
    if (options.onlyFirst) {
      const [existing] = await tx.query<{ id: string }>("SELECT id FROM conversations WHERE ndr_event_id = $1 LIMIT 1", [ndrId]);
      if (existing) return { conversationId: existing.id, messages: [] };
    }
    const optedOut = shipment.opted_out || (await tx.query("SELECT 1 FROM opt_outs WHERE account_id = $1 AND customer_hash = $2", [accountId, customerHash(event)])).length > 0;
    const returned = shipment.status === "RTO_CONFIRMED";
    const conversationId = randomUUID();
    await tx.query("INSERT INTO conversations (id, shipment_id, ndr_event_id, state, language) VALUES ($1, $2, $3, $4, $5)",
      [conversationId, shipment.id, ndrId, optedOut ? "opted_out" : returned ? "rto_confirmed" : "opened", language]);
    await addTimeline(tx, { shipmentId: shipment.id, conversationId, type: "conversation_started", detail: { reason, language, optedOut } });
    if (optedOut) return { conversationId, messages: [] };

    const text = [
      strings.hello(event.brand ?? "Dellivery", event.items?.[0]?.name ?? event.awb),
      ...(rules.tone === "warm" ? [strings.warm] : []),
      ...(returned ? [strings.alreadyReturned] : [...((event.attempt_no ?? 1) >= 2 ? [strings.secondTry] : []), openerText(event.brand, language, reason, event.courier_remark ?? null)]),
      strings.stopHint,
    ].join(" ");
    await tx.query("INSERT INTO messages (conversation_id, sender, body, masked) VALUES ($1, 'bot', $2, $2)", [conversationId, text]);
    if (!returned) {
      await tx.query("INSERT INTO reminders (conversation_id, due_at) VALUES ($1, $2::timestamptz + $3::int * interval '1 minute')",
        [conversationId, now.toISOString(), rules.reminderMinutes]);
    }
    return { conversationId, messages: [text] };
  });
}

/**
 * Sends the one reminder. Does nothing after a reply, opt-out, closure or takeover, or if it was already sent.
 * With `early`, it does not wait for the due time.
 */
export async function sendReminder(db: Db, conversationId: string, now: Date, early = false): Promise<string | null> {
  const c = await loadConversation(db, conversationId);
  if (!c || c.opted_out || c.customer_out) return null;
  const strings = STRINGS[c.language];
  const text = [
    strings.reminder(c.brand ?? "Dellivery", c.items[0]?.name ?? c.awb),
    openerText(c.brand, c.language, c.reason_code ?? DEFAULT_REASON, c.courier_remark), strings.stopHint,
  ].join(" ");
  return db.tx(async (tx) => {
    // Same row lock as an incoming message, so a reply and a reminder cannot cross.
    const [open] = await tx.query("SELECT 1 FROM conversations WHERE id = $1 AND state = 'opened' AND NOT bot_paused AND (busy_until IS NULL OR busy_until < clock_timestamp()) FOR UPDATE", [conversationId]);
    if (!open) return null;
    const [mine] = await tx.query(
      `UPDATE reminders SET status = 'sent', sent_at = $2 WHERE conversation_id = $1 AND status = 'scheduled' AND (due_at <= $2 OR $3::boolean)
       AND NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id = $1 AND sender <> 'bot') RETURNING conversation_id`,
      [conversationId, now.toISOString(), early]);
    if (!mine) return null;
    await tx.query("INSERT INTO messages (conversation_id, sender, body, masked) VALUES ($1, 'bot', $2, $2)", [conversationId, text]);
    await addTimeline(tx, { shipmentId: c.shipment_id, conversationId, type: "reminder_sent", detail: { early } });
    return text;
  });
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Handles one customer message and returns our replies. Null if the conversation does not exist. */
export async function handleMessage(deps: EngineDeps, conversationId: string, text: string): Promise<string[] | null> {
  const { db } = deps;
  const deadline = deps.deadline ?? Date.now() + 230_000;
  if (!(await db.query("SELECT 1 FROM conversations WHERE id = $1", [conversationId])).length) return null;

  // One message at a time, so two quick replies cannot both act on the same question.
  const token = randomUUID();
  for (;;) {
    const [mine] = await db.query(
      `UPDATE conversations SET busy_token = $2, busy_until = clock_timestamp() + interval '290 seconds'
       WHERE id = $1 AND (busy_until IS NULL OR busy_until < clock_timestamp()) RETURNING id`, [conversationId, token]);
    if (mine) break;
    if (Date.now() > deadline - 100_000) throw new Error("The conversation is busy");
    await sleep(150);
  }
  try {
    const c = await loadConversation(db, conversationId);
    const [message] = await db.query<{ id: string }>("INSERT INTO messages (conversation_id, sender, body) VALUES ($1, 'customer', $2) RETURNING id", [conversationId, text]);
    await db.query("UPDATE reminders SET status = 'cancelled' WHERE conversation_id = $1 AND status = 'scheduled'", [conversationId]);
    if (c.opted_out || c.customer_out || c.bot_paused) {
      await db.query("UPDATE messages SET masked = $2 WHERE id = $1", [message.id, maskMessage(text).masked]);
      await db.query("UPDATE conversations SET updated_at = now() WHERE id = $1", [conversationId]);
      return [];
    }

    const turn = new Turn(deps, c, message.id, deadline, deps.now?.() ?? new Date());
    const replies = (await turn.run(text)).filter(Boolean);
    const body = replies.join(" ");
    const { pending, awaiting } = c.draft;
    await db.tx(async (tx) => {
      const [saved] = await tx.query<{ bot_paused: boolean }>(
        "UPDATE conversations SET state = $2, language = $3, draft = $4::jsonb, attention_reason = $5, updated_at = now() WHERE id = $1 RETURNING bot_paused",
        [conversationId, c.state, c.language, JSON.stringify(c.draft), turn.attention]);
      // Someone took over while we were answering: a later "yes" belongs to them, not to our question.
      if (saved.bot_paused) await tx.query("UPDATE conversations SET draft = draft - 'pending' - 'awaiting' WHERE id = $1", [conversationId]);
      await tx.query("UPDATE messages SET masked = $2 WHERE id = $1", [message.id, turn.masked]);
      if (body) await tx.query("INSERT INTO messages (conversation_id, sender, body, masked) VALUES ($1, 'bot', $2, $3)", [conversationId, body, turn.hide(body)]);
      await addTimeline(tx, {
        shipmentId: c.shipment_id, conversationId, type: "replied",
        detail: { state: c.state, attention: turn.attention, awaiting, pending: pending?.map((a) => (a.action === "reattempt" ? { action: a.action, date: a.date, slot: a.slot } : { action: a.action })) },
      });
    });
    return body ? [body] : [];
  } finally {
    await db.query("UPDATE conversations SET busy_token = NULL, busy_until = NULL WHERE id = $1 AND busy_token = $2", [conversationId, token]);
  }
}

/** Lists conversations on this shipment whose confirmed write is still unproven. */
const unsettled = (db: Db, where: string, value: string) =>
  db.query<{ id: string; decision_id: string }>(`SELECT id, draft->>'unsettled' AS decision_id FROM conversations WHERE ${where} = $1 AND draft ? 'unsettled'`, [value]);

/**
 * Keeps retrying a conversation's unfinished writes, with their original keys, until they are proven or time runs out.
 * Then tells the customer. Call it after the reply has been sent, and from the scheduled job.
 */
export async function finishWrites(deps: EngineDeps, conversationId: string): Promise<void> {
  const { db } = deps;
  const deadline = deps.deadline ?? Date.now() + 30_000;
  for (;;) {
    const [open] = await db.query<{ shipment_id: string; account_id: string }>(
      `SELECT s.id AS shipment_id, s.account_id FROM conversations c JOIN shipments s ON s.id = c.shipment_id
       WHERE c.id = $1 AND EXISTS (SELECT 1 FROM outbox o WHERE o.shipment_id = s.id AND o.status IN ('pending','sending','unknown') AND o.runs < $2)`,
      [conversationId, MAX_RUNS]);
    if (!open) break;
    const budgetMs = Math.min(WRITE_WAIT_MS, (deadline - Date.now()) / 2);
    if (budgetMs < 5_000) return; // the scheduled job takes over
    await runShipment(db, await deps.clientFor(open.account_id), open.shipment_id, { budgetMs });
    const [left] = await db.query("SELECT 1 FROM outbox WHERE shipment_id = $1 AND status IN ('pending','sending','unknown')", [open.shipment_id]);
    if (left) await sleep(Math.min(15_000, Math.max(0, deadline - Date.now())));
  }
  await announceSettled(deps, "id", conversationId);
}

/** Sends "Done" for writes that were proven after we had only said "noted". */
export async function announceSettled(deps: EngineDeps, where: "id" | "shipment_id", value: string): Promise<number> {
  const { db } = deps;
  let sent = 0;
  for (const { id, decision_id } of await unsettled(db, where, value)) {
    const result = await getResult(db, decision_id);
    if (result.outcome === "uncertain") continue;
    const c = await loadConversation(db, id);
    const rows = await db.query<{ action: ActionName; payload: Record<string, unknown> }>(
      "SELECT o.action, o.payload FROM outbox o JOIN decisions d ON d.id = $1 WHERE o.decision_id = d.id OR o.id = ANY(d.joined_outbox_ids)", [decision_id]);
    const turn = new Turn(deps, c, "", 0, deps.now?.() ?? new Date());
    const silent = c.opted_out || c.customer_out || c.bot_paused || result.outcome !== "confirmed";
    const text = silent ? "" : turn.done(rows.map((r) => ({ action: r.action, ...r.payload }) as Action)).join(" ");
    await db.tx(async (tx) => {
      // Only one caller gets to announce it.
      const [mine] = await tx.query(
        "UPDATE conversations SET draft = draft - 'unsettled', state = $2, attention_reason = $3, updated_at = now() WHERE id = $1 AND draft->>'unsettled' = $4 RETURNING id",
        [id, c.state, result.outcome === "confirmed" ? null : "write_failed", decision_id]);
      if (!mine || !text) return;
      await tx.query("INSERT INTO messages (conversation_id, sender, body, masked) VALUES ($1, 'bot', $2, $2)", [id, text]);
      sent++;
    });
  }
  return sent;
}

async function loadConversation(db: Db, id: string): Promise<Conversation> {
  const [row] = await db.query<Conversation>(
    `SELECT c.id, c.state, c.language, c.draft, c.bot_paused, c.attention_reason, c.shipment_id, s.account_id, s.awb, s.brand, s.customer,
       s.cod_amount, s.items, s.status, s.payment_mode, s.address, s.next_attempt, s.opted_out, n.reason_code, n.courier_remark,
       EXISTS (SELECT 1 FROM opt_outs o WHERE o.account_id = s.account_id AND o.customer_hash = s.customer_hash) AS customer_out
     FROM conversations c JOIN shipments s ON s.id = c.shipment_id LEFT JOIN ndr_events n ON n.id = c.ndr_event_id WHERE c.id = $1`, [id]);
  return row;
}

const mentions = (line1: string, city?: string) => Boolean(city && line1.toLowerCase().includes(city.toLowerCase()));
const isAction = <N extends ActionName>(name: N) => (a: Action): a is Extract<Action, { action: N }> => a.action === name;

class Turn {
  attention: string | null;
  /** The customer's message as the console shows it. */
  masked = "";
  private understanding: Understanding | null = null;
  private dateRule: DateRule | undefined;
  private readonly private: string[] = [];
  private readonly deps: EngineDeps;
  private readonly c: Conversation;
  private readonly messageId: string;
  private readonly deadline: number;
  private readonly now: Date;

  constructor(deps: EngineDeps, c: Conversation, messageId: string, deadline: number, now: Date) {
    this.deps = deps;
    this.c = c;
    this.messageId = messageId;
    this.deadline = deadline;
    this.now = now;
    // They answered after all.
    this.attention = c.attention_reason === "no_response" ? null : c.attention_reason;
  }

  private get t() {
    return STRINGS[this.c.language];
  }

  /** Hides address details in one of our own messages. */
  hide(body: string): string {
    const { address: current, draft } = this.c;
    const actions = (draft.pending ?? []).filter(isAction("address"));
    const parts = [...this.private, ...[current, draft.address, ...actions].flatMap((a) => [a?.line1, a?.line1 && maskLine(a.line1), a?.landmark])];
    let text = body;
    for (const part of parts.filter((p): p is string => Boolean(p && p.length > 2)).sort((a, b) => b.length - a.length)) text = text.replaceAll(part, "[hidden]");
    return text.replace(/(?<!\d)\d{4,7}(?!\d)/g, "[hidden]").replace(/\[hidden\](?:[,\s]*\[hidden\])+/g, "[hidden]");
  }

  async run(text: string): Promise<string[]> {
    const { c } = this;
    const { draft } = c;
    this.masked = text;
    for (const action of (draft.pending ?? []).filter(isAction("address"))) this.private.push(action.line1, action.landmark ?? "");
    if (isExactStop(text)) {
      await this.event("understood", { source: "rules", intents: ["opt_out"], language: c.language });
      return this.optOut();
    }
    if ((isPlainYes(text) || isYesEmoji(text)) && draft.pending && !draft.awaiting) {
      this.setLanguage(languageOf(text));
      await this.event("understood", { source: "rules", intents: ["confirm"], language: c.language });
      return this.write();
    }

    const offered = draft.landmarkOffered && !isSmallTalk(text) ? ("landmark" as const) : undefined;
    draft.landmarkOffered = undefined;
    const { masked, address } = maskMessage(text, {
      names: c.customer.name ? [c.customer.name] : [],
      keep: [c.brand ?? "", ...c.items.map((i) => i.name ?? "")],
      expecting: isPlainYes(text) || this.looksLikeRequest(text) ? undefined : (draft.awaiting ?? offered),
    });
    this.masked = masked;
    const rules = parseRules(text, masked);
    const ai = this.deps.llm
      ? await this.deps.llm({ masked, conversationId: c.id, messageId: this.messageId, context: this.facts() }).catch(() => null)
      : null;
    const u: Understanding = ai ? { ...ai } : { ...rules };
    // The AI cannot see a day or slot that sits inside hidden address text, but the local rules can.
    if (ai && address) {
      u.day ??= rules.day;
      u.slot ??= rules.slot;
    }
    // An opt-out cannot be undone, so the AI alone may not turn an insult into one.
    if (ai && rules.abusive && !rules.explicitOptOut && ai.intents.includes("opt_out")) {
      u.intents = ai.intents.filter((i) => i !== "opt_out");
      u.abusive = true;
    }
    this.understanding = u;
    this.setLanguage(messageLanguage(text, masked, ai?.language ?? null));
    await this.event("understood", { source: u.source, intents: u.intents, day: u.day, slot: u.slot, abusive: u.abusive, language: c.language, address: address ? Object.keys(address) : undefined });
    if (rules.explicitOptOut) return this.optOut();
    return this.decide(text, u, address);
  }

  private looksLikeRequest(text: string): boolean {
    const r = parseRules(text);
    return r.abusive || r.intents.some((i) => i !== "off_topic" && i !== "deny" && i !== "confirm");
  }

  private setLanguage(language: Language | null) {
    if (language) this.c.language = allowedLanguage(this.c.brand, language);
  }

  private facts() {
    const { c } = this;
    const pending = c.draft.awaiting === "pincode" ? "asked for the pincode"
      : c.draft.awaiting === "address" ? "asked for the address"
      : c.draft.pending ? `asked to confirm: ${c.draft.pending.map((a) => (a.action === "reattempt" ? `delivery on ${a.date} ${a.slot}` : { address: "address change", "payment-mode": "online payment", rto: "return to seller", "opt-out": "opt out" }[a.action])).join(" and ")}`
      : "asked how to resolve the failed delivery";
    const booked = c.status === "REATTEMPT_SCHEDULED" && c.next_attempt;
    return {
      brand: c.brand ?? "", item: c.items[0]?.name ?? "", codAmount: c.cod_amount === null ? null : Number(c.cod_amount),
      payment: c.payment_mode ?? "COD", status: booked ? `delivery booked for ${booked.date} ${booked.slot}` : c.status === "RTO_CONFIRMED" ? "being returned to the seller" : "delivery attempt failed, nothing booked yet",
      pendingQuestion: pending, tone: brandRules(c.brand).tone,
    };
  }

  private async decide(text: string, u: Understanding, found: AddressParts | null): Promise<string[]> {
    const { c, t } = this;
    const { draft } = c;
    const has = (...intents: Intent[]) => intents.some((i) => u.intents.includes(i));

    // A correction such as "flat 402, not 204" changes the address we already have.
    const known = draft.address?.line1 ?? c.address.line1;
    const corrected = known ? correctNumber(known, text) : null;
    const address = corrected ? { ...found, line1: corrected } : found;

    const wantsDate = Boolean(u.day || u.slot) || has("reschedule");
    const refuses = has("not_ordered", "refuse") && !u.day && !u.slot;
    const actionable = wantsDate || refuses || has("go_prepaid") || Boolean(address);
    if (u.abusive && !actionable) return this.closePolitely();
    if (has("opt_out") && !u.abusive) return this.optOut();
    if (has("wrong_person") && !actionable) return this.handOver("wrong_person", t.wrongPerson);
    if (has("already_paid")) return this.handOver("payment_question", t.paidRefund);

    const prefix: string[] = [];
    if (has("dispute_attempt")) {
      draft.disputed = true;
      this.attention = "disputed_attempt";
      await this.event("attempt_disputed");
      prefix.push(t.disputed);
    }
    if (has("wants_discount_or_refund")) prefix.push(t.noPromise);

    const pending = draft.pending ?? [];
    const returned = c.status === "RTO_CONFIRMED";
    if (returned && actionable) return this.handOver("request_after_rto", t.alreadyReturned);

    const asked: ActionName[] = [
      ...(refuses ? ["rto" as const] : wantsDate ? ["reattempt" as const] : []),
      ...(has("go_prepaid") ? ["payment-mode" as const] : []), ...(address || has("fix_address") ? ["address" as const] : []),
    ];
    if (asked.some((action) => !allows(c.brand, action))) return this.handOver("not_allowed", [...prefix, t.handoff].join(" "));

    // Yes, in other words: nothing new, or the same details again.
    if (has("confirm") && pending.length && !draft.awaiting && !address && !this.changes(u, refuses)) return [...prefix, ...(await this.write())];
    if (has("wants_human") && !actionable) return this.handOver("wants_human", [...prefix, t.handoff].join(" "));

    if (refuses) {
      draft.notOrdered = has("not_ordered");
      draft.awaiting = undefined;
      draft.address = undefined;
      return this.readBack([{ action: "rto", reason: draft.notOrdered ? "Customer says they did not order it" : "Customer does not want the order" }], prefix);
    }

    // New details join what is already waiting for a yes; a return is dropped if the customer now wants delivery.
    let actions: Action[] = pending.filter((a) => a.action !== "rto");
    if (has("go_prepaid")) actions = [...actions.filter((a) => a.action !== "payment-mode"), { action: "payment-mode" }];
    if (u.day || u.slot || (wantsDate && !address && !has("go_prepaid", "fix_address", "wants_discount_or_refund") && !draft.awaiting)) {
      const { action, notes } = this.schedule(u, pending);
      prefix.push(...notes);
      actions = [...actions.filter((a) => a.action !== "reattempt"), action];
    }
    if (address) {
      const result = await this.mergeAddress(address);
      if ("ask" in result) {
        draft.pending = actions.length ? actions : undefined;
        c.state = "collecting";
        return [...prefix, result.ask];
      }
      prefix.push(...result.notes);
      actions = [...actions.filter((a) => a.action !== "address"), result.action];
    }
    if (address || u.day || u.slot || wantsDate || has("go_prepaid")) {
      if (draft.awaiting && !address) {
        // They added something while an address question is open: keep it, and ask again.
        draft.pending = actions.length ? actions : undefined;
        if (!u.day && !u.slot && !has("go_prepaid")) return [...prefix, this.question()];
        draft.awaiting = undefined;
        draft.address = undefined;
      }
      if (actions.length) return this.readBack(actions, prefix);
    }

    if (has("fix_address")) {
      draft.awaiting = "address";
      c.state = "collecting";
      return [...prefix, t.askAddress];
    }
    if (prefix.length) return [...prefix, has("wants_discount_or_refund") && !pending.length ? this.choice : this.question()];
    if (has("deny")) {
      if (!pending.length) return [this.choice];
      draft.pending = undefined;
      draft.address = undefined;
      c.state = "collecting";
      return [t.askChange];
    }
    if (has("confirm") && !draft.awaiting) return this.yesWithoutQuestion();
    if (has("question", "off_topic")) {
      const reply = u.reply && isSafeReply(u.reply) ? u.reply : t.offTopic;
      return [reply, this.question()];
    }
    return this.unclear();
  }

  /** Does the message ask for something other than what is waiting for a yes? */
  private changes(u: Understanding, refuses: boolean): boolean {
    const pending = this.c.draft.pending ?? [];
    if (refuses) return !pending.some(isAction("rto"));
    if (u.intents.includes("go_prepaid") && !pending.some(isAction("payment-mode"))) return true;
    if (!u.day && !u.slot) return false;
    const booking = pending.find(isAction("reattempt"));
    if (!booking) return true;
    return (u.day !== null && requestedDate(u.day, this.now) !== booking.date) || (u.slot !== null && u.slot !== booking.slot);
  }

  private schedule(u: Understanding, pending: Action[]): { action: Action; notes: string[] } {
    const { c, t } = this;
    // "Make it morning" keeps the day; "make it Tuesday" keeps the slot.
    const base = pending.find(isAction("reattempt")) ?? (c.status === "REATTEMPT_SCHEDULED" ? c.next_attempt : null);
    const asked = u.day ? requestedDate(u.day, this.now) : u.slot && base ? base.date : null;
    const { date, slot, issue } = resolveDate(asked, u.slot ?? base?.slot ?? null, this.now);
    this.dateRule = {
      today: istToday(this.now), asked, booked: date, slot, issue,
      slotFrom: u.slot && slot === u.slot ? "customer" : base?.slot === slot ? "earlier choice" : "default",
    };
    const note = c.draft.disputed ? "Customer request by chat. Customer says nobody came last time" : "Customer request by chat";
    return { action: { action: "reattempt", date, slot, note }, notes: issue ? [t.issue[issue](when(c.language, lastDate(this.now)))] : [] };
  }

  /** Combines new address details with what we have, then checks the pincode. */
  private async mergeAddress(found: AddressParts): Promise<{ ask: string } | { action: Action; notes: string[] }> {
    const { c, t } = this;
    const draft = c.draft;
    const saved = c.address;
    const earlier = draft.address ?? {};
    const mismatch = c.reason_code === "ADDRESS_ISSUE" && c.courier_remark?.toLowerCase() === "pincode mismatch";
    const next: AddressParts = {
      line1: found.line1 ?? earlier.line1 ?? saved.line1,
      landmark: found.landmark ?? earlier.landmark ?? (found.line1 || earlier.line1 ? undefined : (saved.landmark ?? undefined)),
      city: found.city ?? (found.pincode ? undefined : earlier.city),
      pincode: found.pincode ?? earlier.pincode ?? (mismatch ? undefined : saved.pincode),
    };
    draft.address = next;
    const ask = (question: string) => {
      draft.address = { ...next, pincode: undefined };
      draft.awaiting = "pincode";
      return { ask: question };
    };
    if (!next.line1) {
      draft.awaiting = "address";
      return { ask: t.askAddress };
    }
    if (!next.pincode) return ask(t.askPincodeMissing);
    if (!/^[1-9]\d{5}$/.test(next.pincode)) return ask(t.askPincodeInvalid);
    if (draft.servedPincode !== next.pincode) {
      if (!(await this.isServiceable(next.pincode))) return ask(t.askPincodeUnserviceable(next.pincode));
      draft.servedPincode = next.pincode;
    }

    const pinCity = cityOfPincode(next.pincode);
    const statedCity = found.city ?? next.city ?? saved.city;
    const notes = pinCity && statedCity && pinCity !== statedCity ? [t.cityMismatch(next.pincode, pinCity, statedCity)] : [];
    draft.awaiting = undefined;
    if (!next.landmark) {
      draft.landmarkOffered = true;
      notes.push(t.canAddLandmark);
    }
    return {
      action: { action: "address", line1: next.line1, landmark: next.landmark ?? null, city: pinCity ?? statedCity, pincode: next.pincode },
      notes,
    };
  }

  private async isServiceable(pincode: string): Promise<boolean> {
    const client = await this.deps.clientFor(this.c.account_id);
    const reply = await client.request("GET", `/v1/pincodes/${pincode}`, { deadline: Math.min(this.deadline, Date.now() + 8_000) });
    // No answer: go on. The TMS checks again when we write.
    return reply.kind !== "ok" || (reply.body as { serviceable?: boolean })?.serviceable !== false;
  }

  private describe(action: Action): string {
    const { c, t } = this;
    switch (action.action) {
      case "reattempt": return t.toReattempt(when(c.language, action.date, action.slot));
      case "address": {
        const typed = c.draft.address?.line1 === action.line1 && action.line1 !== c.address.line1;
        return t.toAddress([typed ? action.line1 : maskLine(action.line1), action.landmark, `${mentions(action.line1, action.city) ? "" : (action.city ?? "")} ${action.pincode}`.trim()].filter(Boolean).join(", "));
      }
      case "payment-mode": return t.toPrepaid;
      default: return t.toReturn;
    }
  }

  /** Offers a return only if the brand allows it. */
  private get choice(): string {
    return allows(this.c.brand, "rto") ? this.t.askChoice : this.t.askSchedule;
  }

  private readBack(actions: Action[], prefix: string[] = []): string[] {
    if (actions.some((a) => !allows(this.c.brand, a.action))) return this.handOver("not_allowed", this.t.handoff);
    this.c.draft.pending = actions;
    this.c.draft.awaiting = undefined;
    this.c.draft.unclear = 0;
    const u = this.understanding;
    this.c.draft.basis = {
      messageId: this.messageId, source: u?.source ?? "rules", intents: u?.intents ?? [], day: u?.day ?? null, slot: u?.slot ?? null,
      dateRule: actions.some(isAction("reattempt")) ? (this.dateRule ?? this.c.draft.basis?.dateRule) : undefined,
    };
    this.c.state = "confirming";
    return [...prefix, this.question()];
  }

  /** The question that is open now. */
  private question(): string {
    const { c, t } = this;
    if (c.draft.awaiting === "pincode") return t.askPincodeMissing;
    if (c.draft.awaiting === "address") return t.askAddress;
    if (c.draft.pending?.length) return t.confirm(c.draft.pending.map((a) => this.describe(a)));
    if (c.status === "RTO_CONFIRMED") return t.alreadyReturned;
    if (c.status === "REATTEMPT_SCHEDULED" && c.next_attempt) return t.alreadyBooked(when(c.language, c.next_attempt.date, c.next_attempt.slot));
    if (c.reason_code === "ADDRESS_ISSUE" && c.state === "opened" && allows(c.brand, "address")) return t.askAddress;
    if (c.reason_code === "CUSTOMER_REFUSED") return this.choice;
    return t.askSchedule;
  }

  private yesWithoutQuestion(): string[] {
    const { c } = this;
    if (c.status === "RTO_CONFIRMED" || c.status === "REATTEMPT_SCHEDULED") return [this.question()];
    if (c.reason_code === "ADDRESS_ISSUE" && c.state === "opened" && allows(c.brand, "address")) {
      c.draft.awaiting = "address";
      return [this.t.askAddress];
    }
    return this.readBack([this.schedule({ day: null, slot: null } as Understanding, []).action]);
  }

  private unclear(): string[] {
    const { c, t } = this;
    c.draft.unclear = (c.draft.unclear ?? 0) + 1;
    if (c.draft.unclear >= 2) return this.handOver("unclear", t.handoff);
    return [t.unclear, this.question()];
  }

  /** The customer said yes: write, and report only what the TMS proves. */
  private async write(): Promise<string[]> {
    const { c, t } = this;
    const { draft } = c;
    const actions = draft.pending!;
    const result = await confirmAndWrite(this.deps.db, await this.deps.clientFor(c.account_id), {
      shipmentId: c.shipment_id, conversationId: c.id, messageId: this.messageId, actions,
      evidence: { ...draft.basis, confirmedBy: this.understanding?.source ?? "plain yes" },
    }, this.writeBudget());

    draft.pending = undefined;
    draft.awaiting = undefined;
    draft.basis = undefined;
    draft.unclear = 0;
    const fresh = await loadConversation(this.deps.db, c.id);
    Object.assign(c, { status: fresh.status, next_attempt: fresh.next_attempt, address: fresh.address, payment_mode: fresh.payment_mode });

    if (result.outcome === "confirmed") return this.done(actions);
    if (result.outcome === "blocked") return result.blockedBy === "opt_out" ? [] : this.handOver("request_after_rto", t.alreadyReturned);
    if (result.outcome === "superseded") return [];
    if (result.outcome === "rejected") {
      const again = this.askAgain(result, actions);
      if (again) return again;
    }
    c.state = "needs_human";
    this.attention = result.outcome === "rejected" ? "write_failed" : "write_unknown";
    if (result.outcome === "uncertain") draft.unsettled = result.decisionId;
    return [t.noted];
  }

  /** Long enough to wait out a full minute of 429s. Halved, because waiting for the lease can take as long again. */
  private writeBudget() {
    return { budgetMs: Math.max(3_000, Math.min(WRITE_WAIT_MS, (this.deadline - Date.now() - 2_000) / 2)) };
  }

  done(actions: Action[]): string[] {
    const { c, t } = this;
    if (this.attention?.startsWith("write_")) this.attention = null;
    c.draft.address = undefined;
    if (actions.some(isAction("rto"))) {
      c.state = "rto_confirmed";
      return [t.doneReturn];
    }
    const booking = actions.find(isAction("reattempt"));
    const lines = [
      ...(actions.some(isAction("address")) ? [t.doneAddress] : []),
      ...(actions.some(isAction("payment-mode")) ? [t.donePrepaid] : []),
      ...(booking ? [t.doneReattempt(when(c.language, booking.date, booking.slot))] : []),
    ];
    if (booking || c.status === "REATTEMPT_SCHEDULED") {
      c.state = "resolved";
      return lines;
    }
    // Neither write closes the case in the TMS, so offer a slot. It is an open question: a stray second "yes" books nothing.
    c.state = "collecting";
    return [...lines, t.askSchedule];
  }

  /** The TMS refused something the customer can fix. */
  private askAgain(result: WriteResult, actions: Action[]): string[] | null {
    const { c, t } = this;
    const error = result.writes.find((w) => w.status === "failed")?.error ?? "";
    const left = actions.filter((a) => result.writes.some((w) => w.action === a.action && ["failed", "cancelled"].includes(w.status)));
    if (/BAD_DATE|SUNDAY|BAD_SLOT/.test(error)) {
      const old = actions.find(isAction("reattempt"))!;
      const next = resolveDate(old.date, old.slot, this.now);
      if (next.date === old.date && next.slot === old.slot) return null;
      return this.readBack(left.map((a) => (a.action === "reattempt" ? { ...a, date: next.date, slot: next.slot } : a)), next.issue ? [t.issue[next.issue](when(c.language, lastDate(this.now)))] : []);
    }
    const address = actions.find(isAction("address"));
    if (address && /NOT_SERVICEABLE|BAD_PINCODE/.test(error)) {
      c.draft.address = { line1: address.line1, landmark: address.landmark ?? undefined };
      c.draft.awaiting = "pincode";
      c.draft.pending = left.filter((a) => a.action !== "address");
      c.state = "collecting";
      return [t.askPincodeUnserviceable(address.pincode)];
    }
    return null;
  }

  private async optOut(): Promise<string[]> {
    const { c } = this;
    c.draft = {};
    c.state = "opted_out";
    // Our own opt-out is saved first and holds even if the TMS does not answer; the sweep finishes the TMS write.
    const result = await confirmAndWrite(this.deps.db, await this.deps.clientFor(c.account_id), {
      shipmentId: c.shipment_id, conversationId: c.id, messageId: this.messageId, actions: [{ action: "opt-out" }], evidence: { messageId: this.messageId, source: "rules", intents: ["opt_out"] },
    }, this.writeBudget());
    this.attention = result.outcome === "confirmed" ? null : "write_unknown";
    return [this.t.optedOut];
  }

  private async closePolitely(): Promise<string[]> {
    const { c } = this;
    const again = c.state === "closed_abuse";
    c.draft = {};
    c.state = "closed_abuse";
    this.attention = "abuse";
    await this.event("closed_abuse");
    return again ? [] : [this.t.abuse];
  }

  private handOver(reason: string, text: string): string[] {
    this.c.draft.pending = undefined;
    this.c.draft.awaiting = undefined;
    if (this.c.state !== "rto_confirmed") this.c.state = "needs_human";
    this.attention = reason;
    return [text];
  }

  private event(type: string, detail?: Record<string, unknown>) {
    return addTimeline(this.deps.db, { shipmentId: this.c.shipment_id, conversationId: this.c.id, type, detail });
  }
}

/** Script decides between Hindi and Hinglish, Tamil and Tanglish. Neutral messages (STOP, an address) keep the language. */
export function messageLanguage(text: string, masked: string, ai: Language | null): Language | null {
  const local = languageOf(masked);
  if (local === null) return null;
  if (/\p{Script=Tamil}/u.test(text)) return "ta";
  if (/\p{Script=Devanagari}/u.test(text)) return "hi";
  // The AI may refine Hinglish against Tanglish, but not turn clear Hindi or Tamil words into English, or the reverse.
  if (!ai || ai === "en" || !hasRomanIndianWord(masked)) return local;
  return ai === "hi" ? "hinglish" : ai === "ta" ? "tanglish" : ai;
}
