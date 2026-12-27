import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/types.ts";
import { STRINGS } from "../lib/agent/templates.ts";
import { INTENTS, LANGUAGES, type Understanding } from "../lib/agent/types.ts";
import { BRANDS, type BrandRules } from "../lib/brands.ts";
import { openChat, TUESDAY } from "./chat.ts";
import { testDb } from "./helpers.ts";

let db: Db;
const original = BRANDS.Plum;
const plum = (rules: Partial<BrandRules>) => { BRANDS.Plum = { ...original, ...rules }; };
beforeAll(async () => {
  db = await testDb();
});
afterAll(() => { BRANDS.Plum = original; });

it("every entry is valid", () => {
  for (const r of Object.values(BRANDS)) {
    expect(["warm", "formal"]).toContain(r.tone);
    expect(r.allowedActions).toContain("reattempt");
    expect(r.languages.length).toBeGreaterThan(0);
    expect(r.languages.every((l) => LANGUAGES.includes(l))).toBe(true);
    expect(r.reminderMinutes).toBeGreaterThan(0);
  }
});

describe("the engine obeys", () => {
  it("tone", async () => {
    plum({ tone: "warm" });
    expect((await openChat(db)).opener[0]).toContain(STRINGS.en.warm);
    plum({ tone: "formal" });
    expect((await openChat(db)).opener[0]).not.toContain(STRINGS.en.warm);
  });
  it("reminder delay", async () => {
    plum({ reminderMinutes: 45 });
    const chat = await openChat(db);
    const [r] = await db.query<{ due_at: string }>("SELECT due_at FROM reminders WHERE conversation_id = $1", [chat.id]);
    expect(new Date(r.due_at).getTime() - TUESDAY.getTime()).toBe(45 * 60_000);
  });
  it("languages", async () => {
    plum({ languages: ["en", "hinglish"] });
    const chat = await openChat(db, { language: "hi" });
    expect((await chat.row()).language).toBe("hinglish");
    await chat.say("நாளை மாலை அனுப்புங்கள்");
    expect((await chat.row()).language).toBe("en");
  });
  it.each([
    ["rto", "I never ordered this, cancel it"], ["payment-mode", "Can I pay online?"], ["address", "Flat 302 Shanti Apartments near SBI ATM Mumbai 400021"],
  ] as const)("allowed actions: without %s nothing is written, and a person takes the case", async (action, text) => {
    plum({ allowedActions: original.allowedActions.filter((a) => a !== action) });
    const chat = await openChat(db);
    await chat.all(text, "yes");
    expect(chat.events()).toEqual([]);
    const other = await openChat(db);
    await other.say(text);
    expect(await other.row()).toMatchObject({ state: "needs_human", attention_reason: "not_allowed" });
    await other.all("STOP");
    expect(other.events()).toEqual(["CUSTOMER_OPTED_OUT"]);
  });
  it("never offers what is not allowed", async () => {
    plum({ allowedActions: ["reattempt"] });
    for (const reason of ["COD_NOT_READY", "CUSTOMER_REFUSED", "ADDRESS_ISSUE"]) {
      const chat = await openChat(db, { reason, remark: "" });
      expect(`${chat.opener[0]} ${await chat.say("no")}`).not.toMatch(/online|return|pincode/i);
    }
  });
  it("tells the AI only the tone", async () => {
    plum({ tone: "formal" });
    let tone: string | undefined;
    const llm = async (ask: { context: { tone?: string } }): Promise<Understanding> => { tone = ask.context.tone; return { source: "t", language: "en", intents: [INTENTS[9]], day: null, slot: null, abusive: false, reply: null }; };
    await (await openChat(db, { llm })).say("what is the weather");
    expect(tone).toBe("formal");
  });
});
