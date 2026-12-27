import type { Slot } from "../writes/actions.ts";
import type { DayRef } from "./types.ts";

const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000;
/** Internal cut-offs (IST hour) for booking a slot today. Never quoted to customers. */
const LAST_HOUR: Record<Slot, number> = { morning: 9, afternoon: 13, evening: 17 };
const MAX_DAYS_AHEAD = 3;

export type DateIssue = "sunday" | "too_far" | "past" | "slot_passed";
export type Resolved = { date: string; slot: Slot; issue: DateIssue | null };

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);
export const istToday = (now: Date) => iso(now.getTime() + IST_MS);
export const addDays = (date: string, days: number) => iso(utc(date) + days * DAY_MS);
export const weekdayOf = (date: string) => new Date(utc(date)).getUTCDay();
export const lastDate = (now: Date) => {
  const last = addDays(istToday(now), MAX_DAYS_AHEAD);
  return weekdayOf(last) === 0 ? addDays(last, -1) : last;
};

/** The date the customer means, before any check. */
export function requestedDate(day: DayRef, now: Date): string {
  const today = istToday(now);
  if (day.kind === "offset") return addDays(today, day.days);
  if (day.kind === "weekday") return addDays(today, (day.weekday - weekdayOf(today) + 7) % 7);
  const [year, month] = today.split("-").map(Number);
  const make = (y: number, m: number) => iso(Date.UTC(y, m - 1, day.day));
  if (day.month === null) {
    const thisMonth = make(year, month);
    return thisMonth >= today ? thisMonth : make(year, month + 1);
  }
  const thisYear = make(year, day.month);
  return utc(thisYear) < utc(today) - 180 * DAY_MS ? make(year + 1, day.month) : thisYear;
}

/** Returns the requested date if it can be booked. Otherwise the nearest one that can, with the reason. */
export function resolveDate(requested: string | null, slot: Slot | null, now: Date): Resolved {
  const today = istToday(now);
  const hour = new Date(now.getTime() + IST_MS).getUTCHours();
  const wantedSlot = slot ?? "evening";
  const open = (date: string, s: Slot) =>
    date >= today && date <= addDays(today, MAX_DAYS_AHEAD) && weekdayOf(date) !== 0 && (date !== today || hour < LAST_HOUR[s]);
  if (requested && open(requested, wantedSlot)) return { date: requested, slot: wantedSlot, issue: null };

  const issue: DateIssue | null =
    !requested ? null
    : requested < today ? "past"
    : requested > addDays(today, MAX_DAYS_AHEAD) ? "too_far"
    : weekdayOf(requested) === 0 ? "sunday"
    : "slot_passed";
  if (issue === "slot_passed") {
    const later = (["afternoon", "evening"] as const).find((s) => open(today, s));
    if (later) return { date: today, slot: later, issue };
  }
  // With no day given, start from tomorrow.
  const target = requested ?? addDays(today, 1);
  const options = [0, 1, 2, 3].map((n) => addDays(today, n)).filter((date) => open(date, wantedSlot));
  options.sort((a, b) => Math.abs(utc(a) - utc(target)) - Math.abs(utc(b) - utc(target)) || utc(b) - utc(a)); // on a tie, the later day
  return { date: options[0], slot: wantedSlot, issue };
}
