import type { Action, Slot } from "../writes/actions.ts";

export const LANGUAGES = ["en", "hi", "hinglish", "ta", "tanglish"] as const;
export type Language = (typeof LANGUAGES)[number];

export const INTENTS = [
  "reschedule", "fix_address", "go_prepaid", "refuse", "not_ordered", "confirm", "deny", "opt_out", "question",
  "off_topic", "dispute_attempt", "wants_human", "wants_discount_or_refund", "already_paid", "wrong_person",
] as const;
export type Intent = (typeof INTENTS)[number];

/** A day as the customer said it. Code turns it into a date. */
export type DayRef =
  | { kind: "offset"; days: number }
  | { kind: "weekday"; weekday: number } // 0 = Sunday
  | { kind: "date"; day: number; month: number | null };

export type Understanding = {
  source: string; // provider name, "cache" or "rules"
  language: Language | null; // null = the message does not show it
  intents: Intent[];
  day: DayRef | null;
  slot: Slot | null;
  abusive: boolean;
  reply: string | null; // only for questions and off-topic messages
};

export type AddressParts = { line1?: string; landmark?: string; city?: string; pincode?: string };

/** Working memory of a conversation (conversations.draft). */
export type Draft = {
  /** What a "yes" will write. */
  pending?: Action[];
  /** Address collected so far. */
  address?: AddressParts;
  awaiting?: "address" | "pincode";
  /** We said a landmark can be added; a short reply is one. */
  landmarkOffered?: boolean;
  /** A pincode already found serviceable, so it is not looked up twice. */
  servedPincode?: string;
  /** A confirmed choice whose write is not proven yet. */
  unsettled?: string;
  unclear?: number;
  notOrdered?: boolean;
  disputed?: boolean;
};
