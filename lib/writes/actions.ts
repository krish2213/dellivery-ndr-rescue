/** The five TMS writes, and how to tell from a TMS shipment that each one took effect. */

export type Slot = "morning" | "afternoon" | "evening";

export type Action =
  | { action: "reattempt"; date: string; slot: Slot; note?: string }
  | { action: "address"; line1: string; landmark?: string | null; city?: string; pincode: string }
  | { action: "payment-mode" }
  | { action: "rto"; reason: string }
  | { action: "opt-out" };

export type ActionName = Action["action"];

/** Address goes before re-attempt, so a rider is never sent to the old address. */
export const ACTION_ORDER: ActionName[] = ["opt-out", "address", "payment-mode", "reattempt", "rto"];

export type TmsShipment = {
  awb: string;
  status: string;
  payment_mode?: string | null;
  payment_link?: string | null;
  opted_out?: boolean;
  next_attempt?: { date: string; slot: string } | null;
  address?: { line1?: string | null; landmark?: string | null; city?: string | null; pincode?: string | null } | null;
};

export type Payload = Record<string, unknown>;

export function toPayload(action: Action): Payload {
  switch (action.action) {
    case "reattempt":
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.date)) throw new Error("Re-attempt date must be YYYY-MM-DD");
      return { date: action.date, slot: action.slot, ...(action.note ? { note: action.note } : {}) };
    case "address": {
      const line1 = action.line1.trim();
      if (!line1 || !/^\d{6}$/.test(action.pincode)) throw new Error("Address needs line1 and a 6-digit pincode");
      const city = action.city?.trim();
      return { line1, landmark: action.landmark?.trim() || null, ...(city ? { city } : {}), pincode: action.pincode };
    }
    case "payment-mode":
      return { mode: "prepaid" };
    case "rto":
      return { reason: action.reason };
    case "opt-out":
      return {};
  }
}

export function parseShipment(body: unknown): TmsShipment | null {
  const s = body as TmsShipment | null;
  return s && typeof s === "object" && typeof s.awb === "string" && typeof s.status === "string" ? s : null;
}

const same = (a: unknown, b: unknown) => String(a ?? "").trim() === String(b ?? "").trim();

/** True only if this is the right shipment and it holds the values we asked for. */
export function isApplied(awb: string, action: ActionName, payload: Payload, s: TmsShipment | null): boolean {
  if (!s || s.awb !== awb) return false;
  switch (action) {
    case "reattempt":
      // An RTO leaves the old next_attempt in place, so the status matters too.
      return s.status === "REATTEMPT_SCHEDULED" && same(s.next_attempt?.date, payload.date) && same(s.next_attempt?.slot, payload.slot);
    case "address":
      return (
        same(s.address?.line1, payload.line1) &&
        same(s.address?.landmark, payload.landmark) &&
        same(s.address?.pincode, payload.pincode) &&
        (payload.city === undefined || same(s.address?.city, payload.city))
      );
    case "payment-mode":
      return /^PREPAID/i.test(s.payment_mode ?? "");
    case "rto":
      return s.status === "RTO_CONFIRMED";
    case "opt-out":
      return s.opted_out === true;
  }
}
