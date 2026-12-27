import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/types.ts";
import { sendReminder } from "../lib/agent/engine.ts";
import { handBack, listCases, readCase, readMetrics, sendAsHuman, takeOver } from "../lib/console.ts";
import { describeEvent } from "../lib/view.ts";
import { openChat, TUESDAY } from "./chat.ts";
import { testDb } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

describe("takeover", () => {
  it("silences the bot, lets a person write, and hands back", async () => {
    const chat = await openChat(db);
    await chat.say("tomorrow evening");
    await expect(sendAsHuman(db, chat.id, "Hello")).rejects.toThrow("Take over first");
    await takeOver(db, chat.id);
    await takeOver(db, chat.id);
    await sendAsHuman(db, chat.id, "Hello, this is Asha from the team.");
    expect((await readCase(db, chat.id))!.messages.at(-1)).toMatchObject({ sender: "ops", text: "Hello, this is Asha from the team." });
    expect(await chat.say("yes")).toEqual([]);
    expect(chat.events()).toEqual([]);
    await handBack(db, chat.id);
    // The old question is gone, so this yes books nothing by itself.
    await chat.say("yes");
    expect(chat.events()).toEqual([]);
    await chat.say("tomorrow evening");
    await chat.say("yes");
    expect(chat.events()).toEqual(["REATTEMPT_SCHEDULED 2026-12-30 evening"]);
    const seen = (await readCase(db, chat.id))!;
    expect(seen.timeline.filter((e) => ["taken_over", "ops_message", "handed_back"].includes(e.type)).map((e) => e.type)).toEqual(["taken_over", "ops_message", "handed_back"]);
  });
  it("cancels the reminder", async () => {
    const chat = await openChat(db);
    await takeOver(db, chat.id);
    await handBack(db, chat.id);
    expect(await sendReminder(db, chat.id, TUESDAY, true)).toBeNull();
  });
  it("is not possible after STOP", async () => {
    const chat = await openChat(db);
    await chat.say("STOP");
    await expect(takeOver(db, chat.id)).rejects.toThrow("opted out");
  });
  it("clears the reason for attention on hand back", async () => {
    const chat = await openChat(db);
    await chat.say("I want to talk to a person");
    expect((await listCases(db, { attention: true })).cases.map((c) => c.id)).toContain(chat.id);
    await takeOver(db, chat.id);
    await handBack(db, chat.id);
    expect((await listCases(db, { attention: true })).cases.map((c) => c.id)).not.toContain(chat.id);
  });
});

describe("case details", () => {
  it("never holds the phone or the address", async () => {
    const chat = await openChat(db, { reason: "ADDRESS_ISSUE", remark: "Address incomplete, house number missing", phone: "9876512345" });
    await chat.say("Flat 302 Shanti Apartments Sector 21 near SBI ATM Mumbai 400021");
    await chat.say("yes");
    await chat.say("tomorrow evening, call me on 9123498765");
    await chat.say("yes");
    const seen = (await readCase(db, chat.id))!;
    const all = JSON.stringify([seen, await listCases(db, {})]);
    expect(all).not.toMatch(/98765|91234|Shanti|302|SBI|400021|Old Street|204/);
    expect(seen.phone).toBe("•••••• 2345");
    expect(seen.receipts).toHaveLength(2);
    const [booking, address] = seen.receipts;
    expect(address.writes[0]).toMatchObject({ action: "address", status: "succeeded", attempts: 1, payload: { line1: "[hidden]" } });
    expect(booking).toMatchObject({ confirmation: "yes", evidence: { slot: "evening", dateRule: { booked: "2026-12-30" } } });
    expect(booking.writes[0].key).toBe(`dec_${booking.id}_reattempt`);
    expect(booking.writes[0].readBack).toMatchObject({ awb: chat.awb, next_attempt: { date: "2026-12-30", slot: "evening" } });
    expect(seen.timeline.every((e) => describeEvent(e.type, e.detail).label.length > 3)).toBe(true);
  });
  it("lists NDRs that were not messaged only when asked", async () => {
    const chat = await openChat(db);
    await db.query("INSERT INTO ndr_events (account_id, shipment_id, ndr_id, reason_code) SELECT account_id, id, 'NDR-quiet', 'COD_NOT_READY' FROM shipments WHERE awb = $1", [chat.awb]);
    const quiet = (await listCases(db, { status: "not_contacted" })).cases;
    expect(quiet).toHaveLength(1);
    expect(await readCase(db, quiet[0].id)).toMatchObject({ contacted: false, state: "not_contacted", messages: [] });
    expect((await listCases(db, {})).cases.map((c) => c.id)).not.toContain(quiet[0].id);
  });
});

it("metrics count only proven writes, and an address alone is not a rescue", async () => {
  const fresh = await testDb();
  expect(await readMetrics(fresh)).toMatchObject({ contacted: 0, rescuedPct: null, medianMinutes: null, costPerRescue: null });
  const [booked, returned, prepaid] = [await openChat(fresh), await openChat(fresh), await openChat(fresh)];
  await booked.all("tomorrow evening", "yes");
  await returned.all("I never ordered this", "yes");
  await prepaid.all("I want to pay online", "yes");
  await openChat(fresh);
  const m = await readMetrics(fresh);
  expect(m).toMatchObject({ contacted: 4, resolved: 2, rescued: 1, rescuedPct: 25 });
  expect(m.medianMinutes).toBeGreaterThanOrEqual(0);
});
