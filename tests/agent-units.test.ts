import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/types.ts";
import { messageLanguage } from "../lib/agent/engine.ts";
import { findAddress } from "../lib/agent/address.ts";
import { requestedDate, resolveDate } from "../lib/agent/dates.ts";
import { isSafeReply, makesPromise } from "../lib/agent/guard.ts";
import { createLlm, parseAnswer, ProviderError, type Provider } from "../lib/agent/llm.ts";
import { maskMessage } from "../lib/agent/privacy.ts";
import { isPlainYes, languageOf } from "../lib/agent/rules.ts";
import { STRINGS, when } from "../lib/agent/templates.ts";
import { LANGUAGES } from "../lib/agent/types.ts";
import { openChat, TUESDAY } from "./chat.ts";
import { testDb } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

const VALID = JSON.stringify({ language: "en", intents: ["reschedule"], day: "tomorrow", day_of_month: 0, month: 0, slot: "evening", abusive: false, reply: "" });
const provider = (name: string, call: Provider["call"]): Provider => ({ name, model: `${name}-model`, price: [1, 1], call });
const answer = (text: string) => async () => ({ text, tokensIn: 1000, tokensOut: 100 });

describe("AI providers", () => {
  const rows = (id: string) => db.query<{ provider: string; error: string | null; tokens_in: number; cost_inr: string }>(
    "SELECT provider, error, tokens_in, cost_inr FROM llm_calls WHERE conversation_id = $1 ORDER BY created_at", [id]);

  it("moves on after a 429, a timeout and invalid JSON, then logs tokens and cost", async () => {
    let limited = 0;
    const llm = createLlm(db, [
      provider("a", async () => { limited++; throw new ProviderError(429, 60_000); }),
      provider("b", (_s, _u, signal) => new Promise((_r, reject) => signal.addEventListener("abort", () => reject(signal.reason)))),
      provider("c", answer('{"language":"xx"}')),
      provider("d", answer(VALID)),
    ], 30);
    const chat = await openChat(db, { llm });
    await chat.say("please arrange kindly soonest");
    const log = await rows(chat.id);
    expect(log.map((r) => [r.provider, r.error])).toEqual([["a", "HTTP 429"], ["b", "timeout"], ["c", "invalid JSON"], ["d", null]]);
    expect(log[3].tokens_in).toBe(1000);
    expect(Number(log[3].cost_inr)).toBeCloseTo((1100 / 1e6) * 90);
    await chat.say("something different altogether");
    expect(limited).toBe(1); // still paused, so it is skipped
  });

  it("answers the same masked text in the same state from the cache", async () => {
    let calls = 0;
    const llm = createLlm(db, [provider("a", async () => (calls++, { text: VALID, tokensIn: 1, tokensOut: 1 }))]);
    for (let i = 0; i < 2; i++) await (await openChat(db, { llm })).say("cache me tomorrow evening");
    expect(calls).toBe(1);
  });

  it("uses the rules when every provider fails", async () => {
    const chat = await openChat(db, { llm: createLlm(db, [provider("a", async () => { throw new ProviderError(500); })]) });
    await chat.all("tomorrow evening", "yes");
    expect(chat.events()).toEqual(["REATTEMPT_SCHEDULED 2026-12-30 evening"]);
  });

  it("a valid AI answer wins over the rules, and is still only a proposal", async () => {
    const chat = await openChat(db, { llm: createLlm(db, [provider("a", answer(VALID.replace("tomorrow", "day_after_tomorrow")))]) });
    await chat.say("tmrw's tmrw pls");
    expect(chat.tms.writes).toEqual([]);
    await chat.say("yes");
    expect(chat.events()).toEqual(["REATTEMPT_SCHEDULED 2026-12-31 evening"]);
  });

  it("an unsafe AI reply is replaced by a template", async () => {
    const bad = VALID.replace('["reschedule"]', '["question"]').replace('"tomorrow"', '"none"').replace('"evening"', '"none"').replace('"reply":""', '"reply":"Sure, you will get a full refund!"');
    const chat = await openChat(db, { llm: createLlm(db, [provider("a", answer(bad))]) });
    expect((await chat.say("what about money"))[0]).toBe(`${STRINGS.en.offTopic} ${STRINGS.en.askSchedule}`);
  });

  it("rejects answers outside the schema", () => {
    expect(parseAnswer(VALID)).not.toBeNull();
    for (const bad of ["", "[]", "null", VALID.replace("evening", "night"), VALID.replace("reschedule", "refund"), VALID.replace('"tomorrow"', '"date"')]) expect(parseAnswer(bad)).toBeNull();
  });
});

describe("privacy", () => {
  it("no name, phone or address reaches the AI, its log or its cache", async () => {
    const sent: string[] = [];
    const llm = createLlm(db, [provider("spy", async (system, user) => { sent.push(system + user); return { text: VALID, tokensIn: 1, tokensOut: 1 }; })]);
    const chat = await openChat(db, { llm, name: "Kavya Sharma", phone: "9167021521", reason: "ADDRESS_ISSUE" });
    const messages = [
      "I am Kavya Sharma, call 91670 21521 or +91-9167021521",
      "Address galat hai. B-17, Green Park Extension, Reliance Fresh ke paas, pincode 40002",
      "Sorry, 400021 hai",
      "मेरा पता: मकान 45, गांधी नगर, हनुमान मंदिर के पास, 110016",
      "வீட்டு எண் 12, காந்தி தெரு, SBI அருகில், 600020",
      "give it to my brother Ramesh in flat 9C",
      "mail me at kavya.s@example.com, my name is Kavya",
    ];
    for (const text of messages) await chat.say(text);
    expect(sent.length).toBeGreaterThanOrEqual(5);
    const everything = sent.join("\n") + JSON.stringify(await db.query("SELECT masked_prompt, response FROM llm_calls WHERE conversation_id = $1", [chat.id])) + JSON.stringify(await db.query("SELECT response, provider FROM llm_cache"));
    expect(everything).not.toMatch(/Kavya|Sharma|91670|21521|B-17|Green Park|Reliance|40002|400021|गांधी|मकान|हनुमान|110016|காந்தி|SBI|600020|Ramesh|9C|example\.com/i);
  });

  it("keeps what the AI needs", () => {
    expect(maskMessage("Come on 30 Dec after 5 pm, I want the Kurta", { keep: ["Kurta"] }).masked).toBe("Come on 30 Dec after 5 pm, I want the Kurta");
  });
});

describe("addresses", () => {
  it.each([
    ["Flat 12, Rose Villa, MG Road, Pune 411021", { line1: "Flat 12, Rose Villa, MG Road", city: "Pune", pincode: "411021" }],
    ["my new address is House 14, 2nd Cross, Kamaraj Nagar, landmark SBI ATM, pin code: 560 038", { line1: "House 14, 2nd Cross, Kamaraj Nagar", landmark: "SBI ATM", pincode: "560038" }],
    ["pincode 400021, Flat 3, Rose Apartments, near City Mall", { line1: "Flat 3, Rose Apartments", landmark: "City Mall", pincode: "400021" }],
    ["Sorry, it is 400021", { pincode: "400021" }],
    ["opposite Big Bazaar", { landmark: "opposite Big Bazaar" }],
  ])("%s", (text, parts) => expect(findAddress(text)?.parts).toEqual(parts));

  it.each(["tomorrow evening", "my house is locked, come at 5", "COD 2000 is too much", "What is the cricket score today?", "28 Dec morning"])(
    "not an address: %s", (text) => expect(findAddress(text)).toBeNull());
});

describe("dates", () => {
  const thursday = new Date("2026-12-31T04:00:00Z"); // today+3 is a Sunday
  it("resolves what the customer said", () => {
    expect(requestedDate({ kind: "weekday", weekday: 4 }, TUESDAY)).toBe("2026-12-31");
    expect(requestedDate({ kind: "date", day: 2, month: 1 }, TUESDAY)).toBe("2027-01-02");
    expect(requestedDate({ kind: "date", day: 1, month: null }, TUESDAY)).toBe("2027-01-01");
  });
  it("never offers a Sunday or a date out of range", () => {
    expect(resolveDate("2027-01-03", "morning", thursday)).toEqual({ date: "2027-01-02", slot: "morning", issue: "sunday" });
    expect(resolveDate("2027-01-20", null, thursday)).toEqual({ date: "2027-01-02", slot: "evening", issue: "too_far" });
    for (let hour = 0; hour < 24 * 14; hour++) {
      const now = new Date(TUESDAY.getTime() + hour * 3_600_000);
      for (const asked of [null, "2026-12-01", "2027-01-03", "2027-01-10", "2027-02-01"]) {
        const { date } = resolveDate(asked, null, now);
        expect(new Date(date).getUTCDay()).not.toBe(0);
        const days = (Date.parse(date) - Date.parse(new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10))) / 86_400_000;
        expect(days >= 0 && days <= 3).toBe(true);
      }
    }
  });
});

describe("guard and templates", () => {
  it.each(["You will get a refund", "We'll give 10% off", "I guarantee it", "आपको रिफंड मिलेगा", "தள்ளுபடி கிடைக்கும்", "Your order is booked", "ho gaya", "Call 9876543210", "We come at 5 pm", "See https://x.y"])(
    "blocks: %s", (text) => expect(isSafeReply(text)).toBe(false));
  it.each(["I can't promise refunds.", "Sorry, I can only help with this delivery.", "मैं रिफंड नहीं दे सकता।", "The amount to pay is ₹749."])(
    "allows: %s", (text) => expect(isSafeReply(text)).toBe(true));

  it("no template makes a promise", () => {
    for (const language of LANGUAGES) {
      const s = STRINGS[language];
      const texts = [...Object.values(s.opener), ...Object.values(s).filter((v): v is string => typeof v === "string")];
      for (const text of texts) expect([language, text, makesPromise(text)]).toEqual([language, text, false]);
    }
  });
  it("formats dates in each language", () => {
    expect(when("hi", "2026-12-28", "evening")).toBe("सोमवार 28 दिसंबर, शाम");
    expect(when("ta", "2026-12-28", "morning")).toBe("திங்கள் 28 டிசம்பர், காலை");
  });
  it("tells a plain yes from a request", () => {
    for (const yes of ["Yes, correct", "Haan sahi hai", "हाँ, सही है", "ஆம், சரி", "ok", "haan ji", "yes please"]) expect([yes, isPlainYes(yes)]).toEqual([yes, true]);
    for (const no of ["Yes I want it", "haan kal bhejo", "hai", "🙂", "ஆம் வேண்டும்", "not ok"]) expect([no, isPlainYes(no)]).toEqual([no, false]);
  });
  it("an AI claim of Hinglish needs a Hindi word", () => {
    expect(messageLanguage("tmrw evng pls snd it", "tmrw evng pls snd it", "hinglish")).toBe("en");
    expect(messageLanguage("bhejo na tmrw", "bhejo na tmrw", "hi")).toBe("hinglish");
  });
  it("detects language, and none for STOP or an address", () => {
    expect([languageOf("kal shaam ko bhej do"), languageOf("naalai kaalai vaanga"), languageOf("Please come tomorrow")]).toEqual(["hinglish", "tanglish", "en"]);
    expect([languageOf("STOP"), languageOf("<ADDR_1>, <PIN_2>"), languageOf("ok")]).toEqual([null, null, null]);
  });
});
