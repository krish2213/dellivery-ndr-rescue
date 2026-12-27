import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/types.ts";
import type { Understanding } from "../lib/agent/types.ts";
import { findAddress } from "../lib/agent/address.ts";
import { languageOf } from "../lib/agent/rules.ts";
import { STRINGS } from "../lib/agent/templates.ts";
import { openChat } from "./chat.ts";
import { testDb } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
const issue = { reason: "ADDRESS_ISSUE", remark: "Address incomplete, house number missing" };
const ai = (u: Partial<Understanding>) => async (): Promise<Understanding> =>
  ({ source: "test", language: "en", intents: [], day: null, slot: null, abusive: false, reply: null, ...u });

describe("landmarks", () => {
  it.each([
    "Flat 302 Shanti Apartments Sector 21 Mumbai 400021 near SBI ATM",
    "Flat 302 Shanti Apartments Sector 21, Mumbai - 400021, near SBI ATM. Thanks",
    "Flat 302 Shanti Apartments Sector 21 Mumbai 400021, SBI ATM ke paas",
    "Flat 302 Shanti Apartments Sector 21 near SBI ATM Mumbai 400021",
  ])("kept wherever it is: %s", async (text) => {
    const chat = await openChat(db, issue);
    const reply = (await chat.say(text))[0];
    expect(reply.match(/Mumbai/g)).toHaveLength(1);
    await chat.say("yes");
    expect(chat.tms.writes[0].body).toMatchObject({ line1: "Flat 302 Shanti Apartments Sector 21", landmark: "SBI ATM", city: "Mumbai", pincode: "400021" });
  });

  it("does not take a delivery request after the pincode as a landmark", () => {
    expect(findAddress("Flat 3, Rose Apartments, 400021, deliver tomorrow")?.parts).toEqual({ line1: "Flat 3, Rose Apartments", pincode: "400021" });
  });

  it("missing: the read-back says one can be added, and a plain yes still saves", async () => {
    const chat = await openChat(db, issue);
    const reply = (await chat.say("Flat 3, Rose Apartments, 400021"))[0];
    expect(reply).toContain(STRINGS.en.canAddLandmark);
    expect(reply.endsWith("Correct?")).toBe(true);
    await chat.say("yes");
    expect(chat.events()).toEqual(["ADDRESS_UPDATED"]);
  });

  it("sent next as a few words: merged, read back, then saved", async () => {
    const chat = await openChat(db, issue);
    await chat.say("Flat 3, Rose Apartments, 400021");
    expect((await chat.say("SBI ATM"))[0]).toContain("Flat 3, Rose Apartments, SBI ATM, Mumbai 400021");
    expect(chat.tms.writes).toEqual([]);
    expect(chat.tms.requests.filter((r) => r.path.includes("pincodes"))).toHaveLength(1);
    await chat.say("yes");
    expect(chat.tms.writes[0].body).toMatchObject({ line1: "Flat 3, Rose Apartments", landmark: "SBI ATM" });
  });

  it.each(["hello", "tomorrow evening", "theek nahi hai", "STOP", "why?"])("is not taken from: %s", async (text) => {
    const chat = await openChat(db, issue);
    await chat.all("Flat 3, Rose Apartments, 400021", text);
    expect((await chat.row()).draft.address?.landmark).toBeUndefined();
  });
});

describe("emoji yes", () => {
  it.each(["👍", "👌", "✅", "🙏", "👍🏽", "👍👍", " ✅ "])("%s confirms a pending question", async (emoji) => {
    const chat = await openChat(db);
    await chat.all("tomorrow evening", emoji);
    expect(chat.events()).toEqual(["REATTEMPT_SCHEDULED 2026-12-30 evening"]);
  });
  it("does nothing when no question is pending", async () => {
    const chat = await openChat(db);
    await chat.say("👍");
    expect((await chat.row()).draft.pending).toBeUndefined();
  });
});

describe("language", () => {
  it.each(["call me", "main road", "log in", "send to me", "do log to main"])("English: %s", (text) => expect(languageOf(text)).toBe("en"));
  it("too short to tell: keeps the current language", () => expect(languageOf("do it")).toBeNull());
  it("a clear Hindi word still counts", () => expect(languageOf("kal ghar pe do")).toBe("hinglish"));
});

describe("waiting for the TMS limit", () => {
  it("a confirmed write waits out a 60 second Retry-After", async () => {
    const chat = await openChat(db);
    await chat.say("tomorrow evening");
    chat.tms.retryAfter = 60;
    chat.tms.writeFaults = ["429"];
    expect((await chat.say("yes"))[0]).toContain("Done.");
  });

  it("longer than 75 seconds: says noted, then finishes later with the same key and tells the customer", async () => {
    const chat = await openChat(db);
    await chat.say("tomorrow evening");
    chat.tms.retryAfter = 90;
    chat.tms.writeFaults = ["429"];
    expect(await chat.say("yes")).toEqual([STRINGS.en.noted]);
    expect(await chat.row()).toMatchObject({ state: "needs_human", attention_reason: "write_unknown" });
    await chat.finish();
    expect(chat.events()).toEqual(["REATTEMPT_SCHEDULED 2026-12-30 evening"]);
    expect(new Set(chat.tms.writes.map((w) => w.key)).size).toBe(1);
    expect(await chat.row()).toMatchObject({ state: "resolved", attention_reason: null });
    const bodies = async () => (await db.query<{ body: string }>("SELECT body FROM messages WHERE conversation_id = $1 AND body LIKE 'Done.%'", [chat.id])).length;
    expect(await bodies()).toBe(1);
    await chat.finish();
    expect(await bodies()).toBe(1);
  });
});

describe("AI and opt-out", () => {
  it.each(["You useless people, stop bothering me", "बेकार लोग, परेशान मत करो"])("an insult the AI calls an opt-out is only closed: %s", async (text) => {
    const chat = await openChat(db, { llm: ai({ intents: ["opt_out"] }) });
    await chat.say(text);
    expect(chat.tms.writes).toEqual([]);
    expect((await chat.row()).state).toBe("closed_abuse");
  });
  it("an explicit opt-out with an insult still counts", async () => {
    const chat = await openChat(db, { llm: ai({ intents: [], abusive: true }) });
    await chat.say("stop messaging me you idiots");
    expect(chat.events()).toEqual(["CUSTOMER_OPTED_OUT"]);
  });
});

describe("language when the AI is wrong", () => {
  it.each(["Aaj match kaun jeeta?", "Pehle refund do phir lunga"])("clear Hinglish is not answered in English: %s", async (text) => {
    const chat = await openChat(db, { llm: ai({ language: "en", intents: ["off_topic"] }) });
    await chat.say(text);
    expect((await chat.row()).language).toBe("hinglish");
  });
});

describe("what the console may show", () => {
  it("hides the address in the customer's message and in our read-back", async () => {
    const chat = await openChat(db, issue);
    await chat.say("Flat 302 Shanti Apartments Sector 21 near SBI ATM Mumbai 400021");
    await chat.say("yes");
    const shown = (await db.query<{ masked: string }>("SELECT masked FROM messages WHERE conversation_id = $1 ORDER BY created_at", [chat.id])).map((m) => m.masked);
    expect(shown.every(Boolean)).toBe(true);
    expect(shown.join(" ")).not.toMatch(/Shanti|302|SBI|400021/);
    const events = JSON.stringify(await db.query("SELECT detail FROM timeline_events WHERE conversation_id = $1", [chat.id]));
    expect(events).not.toMatch(/Shanti|302|SBI|400021/);
  });
  it("keeps the request, the date rule and the TMS read-back for the receipt", async () => {
    const chat = await openChat(db);
    await chat.say("tomorrow evening");
    await chat.say("yes");
    const [decision] = await db.query<{ evidence: Record<string, unknown> }>("SELECT evidence FROM decisions WHERE conversation_id = $1", [chat.id]);
    expect(decision.evidence).toMatchObject({ source: "rules", slot: "evening", dateRule: { today: "2026-12-29", booked: "2026-12-30", slotFrom: "customer" } });
    const [written] = await db.query<{ detail: unknown }>("SELECT detail FROM timeline_events WHERE conversation_id = $1 AND type = 'write_succeeded'", [chat.id]);
    expect(written.detail).toMatchObject({ action: "reattempt", tms: { awb: chat.awb, status: "REATTEMPT_SCHEDULED", next_attempt: { date: "2026-12-30", slot: "evening" } } });
  });
});
