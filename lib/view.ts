/** Plain words for codes and timeline events. Used by the console and the demo page, so both say the same thing. */
export type Tone = "green" | "amber" | "red" | "blue" | "neutral";
type Label = { label: string; tone: Tone };

export const STATES: Record<string, Label> = {
  not_contacted: { label: "Not contacted", tone: "neutral" },
  opened: { label: "Waiting for reply", tone: "blue" },
  collecting: { label: "In conversation", tone: "blue" },
  confirming: { label: "Waiting for yes", tone: "blue" },
  writing: { label: "Writing to TMS", tone: "blue" },
  resolved: { label: "Delivery booked", tone: "green" },
  rto_confirmed: { label: "Return confirmed", tone: "green" },
  opted_out: { label: "Opted out", tone: "neutral" },
  closed_abuse: { label: "Closed politely", tone: "amber" },
  needs_human: { label: "Needs human", tone: "amber" },
  no_response: { label: "No reply", tone: "amber" },
};
export const REASONS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Not reachable", ADDRESS_ISSUE: "Address issue", COD_NOT_READY: "Cash not ready",
  CUSTOMER_REFUSED: "Refused", FUTURE_DELIVERY_REQUESTED: "Asked for later",
};
export const LANGUAGE_NAMES: Record<string, string> = { en: "English", hinglish: "Hinglish", hi: "Hindi", ta: "Tamil", tanglish: "Tanglish" };
export const ATTENTION: Record<string, string> = {
  no_response: "No reply after the reminder", wants_human: "Customer asked for a person", unclear: "The bot did not understand twice",
  abuse: "Customer was abusive", disputed_attempt: "Customer says nobody came", payment_question: "Payment question",
  wrong_person: "Number may be wrong", request_after_rto: "New request after the return was confirmed",
  write_failed: "The TMS refused the write", write_unknown: "TMS write not proven yet", write_pending: "TMS write waiting", write_blocked: "TMS write blocked",
  not_allowed: "The brand does not allow this action",
};
export const ACTIONS: Record<string, string> = {
  reattempt: "Re-attempt", address: "Address change", "payment-mode": "Online payment", rto: "Return to seller", "opt-out": "Opt-out",
};
const INTENTS: Record<string, string> = {
  reschedule: "wants delivery", fix_address: "address change", go_prepaid: "wants to pay online", refuse: "does not want it", not_ordered: "did not order it",
  confirm: "yes", deny: "no", opt_out: "no more messages", question: "question", off_topic: "off topic", dispute_attempt: "nobody came",
  wants_human: "wants a person", wants_discount_or_refund: "asks for discount or refund", already_paid: "already paid", wrong_person: "wrong person",
};
export const WRITE_STATUS: Record<string, Label> = {
  succeeded: { label: "Proven", tone: "green" }, succeeded_reconciled: { label: "Proven after re-reading", tone: "green" }, already_done: { label: "Already in the TMS", tone: "green" },
  pending: { label: "Waiting to send", tone: "amber" }, sending: { label: "Sending", tone: "blue" }, unknown: { label: "Not proven yet", tone: "amber" },
  failed: { label: "Refused", tone: "red" }, blocked: { label: "Blocked", tone: "red" }, superseded: { label: "Replaced by a newer choice", tone: "neutral" }, cancelled: { label: "Cancelled", tone: "neutral" },
};

const words = (value: unknown) => String(value ?? "").replaceAll("_", " ");
const list = (value: unknown, names: Record<string, string>) => (Array.isArray(value) ? value : []).map((v) => names[v] ?? words(v)).join(", ");

export const intentList = (intents: unknown) => list(intents, INTENTS) || "nothing clear";

export function sourceName(source: unknown): string {
  const s = String(source ?? "");
  if (s === "rules" || s === "plain yes") return "local rules";
  const name = s.replace("cache:", "");
  const model = ({ gemini: "Gemini", "groq-gpt-oss": "GPT-OSS on Groq", "groq-qwen": "Qwen on Groq" } as Record<string, string>)[name] ?? name;
  return s.startsWith("cache:") ? `${model}, saved answer` : model;
}

const DATE = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const showDate = (date: unknown) => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? words(date) : DATE.format(parsed);
};
const TIME = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
const DAY_TIME = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
/** Always Indian time, wherever the reader is. */
export const showTime = (at: string) => TIME.format(new Date(at));
export const showDayTime = (at: string) => DAY_TIME.format(new Date(at));

export function showDay(day: unknown): string {
  const d = day as { kind?: string; days?: number; weekday?: number; day?: number; month?: number | null } | null;
  if (!d) return "not said";
  if (d.kind === "weekday") return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.weekday ?? 0];
  if (d.kind === "date") return `day ${d.day}${d.month ? ` of month ${d.month}` : ""}`;
  return ({ "-1": "a past day", 0: "today", 1: "tomorrow", 2: "day after tomorrow" } as Record<string, string>)[String(d.days)] ?? `${d.days} days from now`;
}

type Tms = { status?: string; next_attempt?: { date: string; slot: string } | null; payment_mode?: string | null; opted_out?: boolean };
export function showTms(action: unknown, tms: unknown): string {
  const t = (tms ?? {}) as Tms;
  if (action === "reattempt" && t.next_attempt) return `${t.status}: ${showDate(t.next_attempt.date)}, ${t.next_attempt.slot}`;
  if (action === "payment-mode") return `Payment mode is ${t.payment_mode}`;
  if (action === "opt-out") return t.opted_out ? "Customer is opted out" : "Customer is not opted out";
  if (action === "address") return "The new address is on the shipment";
  return t.status ?? "";
}

const ADDRESS_PARTS = { line1: "house and street", landmark: "landmark", city: "city", pincode: "pincode" };

export type Stage = "case" | "understood" | "decided" | "written" | "ops";
export type EventView = Label & { stage: Stage; note?: string };

const ISSUES: Record<string, string> = { sunday: "no Sundays", too_far: "at most 3 days ahead", past: "that day has passed", slot_passed: "too late for that slot" };
export const showIssue = (issue: unknown) => ISSUES[String(issue)] ?? words(issue);

/** One timeline event in plain words. */
export function describeEvent(type: string, detail: Record<string, unknown>): EventView {
  const action = ACTIONS[String(detail.action)] ?? words(detail.action);
  const actions = list(detail.actions, ACTIONS);
  switch (type) {
    case "conversation_started": return { stage: "case", tone: "blue", label: detail.optedOut ? "Not messaged: customer opted out earlier" : "Conversation opened", note: `${REASONS[String(detail.reason)] ?? words(detail.reason)}, ${LANGUAGE_NAMES[String(detail.language)] ?? words(detail.language)}` };
    case "reminder_sent": return { stage: "case", tone: "blue", label: "Reminder sent", note: detail.early ? "Skipped ahead by the demo button" : "The only one" };
    case "no_response": return { stage: "case", tone: "amber", label: "No reply: handed to ops" };
    case "understood": {
      const facts = [intentList(detail.intents), detail.day && `day: ${showDay(detail.day)}`, detail.slot && `slot: ${detail.slot}`, Array.isArray(detail.address) && detail.address.length && `address parsed locally: ${Object.entries(ADDRESS_PARTS).filter(([p]) => (detail.address as string[]).includes(p)).map(([, name]) => name).join(", ")}`, detail.abusive && "abusive"];
      return { stage: "understood", tone: "blue", label: "Understood", note: `${facts.filter(Boolean).join("; ")}. By ${sourceName(detail.source)}.` };
    }
    case "attempt_disputed": return { stage: "decided", tone: "amber", label: "Reported: customer says nobody came" };
    case "closed_abuse": return { stage: "decided", tone: "amber", label: "Closed politely, nothing written" };
    case "replied": {
      const pending = Array.isArray(detail.pending) ? (detail.pending as { action: string; date?: string; slot?: string }[]) : [];
      if (detail.awaiting) return { stage: "decided", tone: "blue", label: `Asked for the ${detail.awaiting}`, note: "Nothing is written yet" };
      if (pending.length) return { stage: "decided", tone: "blue", label: "Asked for a yes", note: `${pending.map((p) => `${ACTIONS[p.action] ?? p.action}${p.date ? ` on ${showDate(p.date)}, ${p.slot}` : ""}`).join("; ")}. Nothing is written yet.` };
      return { stage: "decided", tone: STATES[String(detail.state)]?.tone ?? "neutral", label: `Replied: ${(STATES[String(detail.state)]?.label ?? words(detail.state)).toLowerCase()}`, note: detail.attention ? ATTENTION[String(detail.attention)] : undefined };
    }
    case "decision_saved": return { stage: "decided", tone: "blue", label: "Decision saved before any TMS call", note: actions };
    case "decision_repeated": return { stage: "decided", tone: "neutral", label: "Same choice again: joined the write in progress", note: actions };
    case "decision_blocked": return { stage: "decided", tone: "red", label: "Decision blocked", note: `${actions}: ${detail.blockedBy === "rto" ? "the return is confirmed" : "the customer opted out"}` };
    case "writes_superseded": return { stage: "decided", tone: "neutral", label: "Older choice replaced", note: actions };
    case "write_attempt": {
      const ok = /^2|^ok/i.test(String(detail.result));
      return { stage: "written", tone: ok ? "blue" : "amber", label: `TMS request: ${action}`, note: `Answer: ${detail.result}` };
    }
    case "writes_cancelled": return { stage: "written", tone: "neutral", label: "Remaining writes cancelled", note: actions };
    case "write_needs_ops": return { stage: "written", tone: "red", label: `${action}: gave up retrying, ops must check` };
    case "taken_over": return { stage: "ops", tone: "blue", label: "Taken over by a person", note: "The bot is paused" };
    case "handed_back": return { stage: "ops", tone: "blue", label: "Handed back to the bot" };
    case "ops_message": return { stage: "ops", tone: "blue", label: "A person sent a message" };
  }
  const status = WRITE_STATUS[type.replace(/^write_/, "")];
  if (status) return { stage: "written", tone: status.tone, label: `${action}: ${status.label.toLowerCase()}`, note: detail.tms ? showTms(detail.action, detail.tms) : detail.error ? String(detail.error) : undefined };
  return { stage: "case", tone: "neutral", label: words(type) };
}

const HIDDEN: Record<string, string> = { ADDR: "address", LMK: "landmark", PIN: "pincode", PHONE: "phone", NAME: "name", NUM: "number", EMAIL: "email" };
/** Turns placeholders such as <ADDR_1> into words. */
export const showMasked = (text: string) => text.replace(/<([A-Z]+)_\d+>/g, (whole, kind: string) => (HIDDEN[kind] ? `[${HIDDEN[kind]} hidden]` : whole));

export function showMinutes(minutes: number): string {
  if (minutes < 1) return `${Math.max(1, Math.round(minutes * 60))} s`;
  return minutes < 90 ? `${Math.round(minutes)} min` : `${(minutes / 60).toFixed(1)} h`;
}
