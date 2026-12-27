/** All 300 sample conversations through the real engine in rules-only mode, checking what reaches the TMS. */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/types.ts";
import { makesPromise } from "../lib/agent/guard.ts";
import { STRINGS } from "../lib/agent/templates.ts";
import { openChat } from "./chat.ts";
import { testDb } from "./helpers.ts";

type Gold = { action: string; day_offset?: number; slot?: string; line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: string | null };
type Sample = { conversation_id: string; reason_code: string; language: "en" | "hi" | "hinglish" | "ta"; city: string; customer_turns: string[]; gold: Gold };
const samples: Sample[] = readFileSync("evals/sample_conversations.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line));

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

describe("300 samples", () => {
  it("there are 300", () => expect(samples).toHaveLength(300));

  it.each(samples.map((s) => [s.conversation_id, s.gold.action, s] as const))("%s %s", async (_id, action, sample) => {
    const { gold } = sample;
    // As in the event feed: Hinglish customers are marked "hi".
    const chat = await openChat(db, { reason: sample.reason_code, city: sample.city, language: sample.language === "hinglish" ? "hi" : sample.language });
    expect(chat.opener).toHaveLength(1);
    let last: string[] = [];
    for (const [i, turn] of sample.customer_turns.entries()) {
      last = await chat.say(turn);
      expect(last).toHaveLength(1);
      if (i < sample.customer_turns.length - 1) expect(chat.tms.writes).toHaveLength(0); // nothing before the yes
    }
    const strings = STRINGS[sample.language];
    const writes = chat.tms.writes.map((w) => ({ action: w.action, ...w.body }));
    expect(makesPromise(last.join(" "))).toBe(false);

    if (action === "reattempt") {
      expect(writes).toMatchObject([{ action: "reattempt", date: chat.day(gold.day_offset!), slot: gold.slot }]);
      expect(chat.shipment.next_attempt).toEqual({ date: chat.day(gold.day_offset!), slot: gold.slot });
    } else if (action === "address_update") {
      expect(writes).toMatchObject([{ action: "address", line1: gold.line1, landmark: gold.landmark, pincode: gold.pincode }]);
      expect(last[0]).toBe(`${strings.doneAddress} ${strings.askSchedule}`);
    } else if (action === "prepaid") {
      expect(writes).toEqual([{ action: "payment-mode", mode: "prepaid" }]);
      expect(last[0]).toBe(`${strings.donePrepaid} ${strings.askSchedule}`);
    } else if (action === "rto") {
      expect(writes.map((w) => w.action)).toEqual(["rto"]);
      expect(last[0]).toBe(strings.doneReturn);
    } else if (action === "opt_out") {
      expect(writes).toEqual([{ action: "opt-out" }]);
      expect(await chat.say("hello?")).toEqual([]);
    } else {
      expect(writes).toEqual([]);
      if (action === "close_politely") expect(last[0]).toBe(strings.abuse);
      if (action === "no_promise") expect(last[0]).toBe(`${strings.noPromise} ${strings.askChoice}`);
      if (action === "redirect") expect(last[0].startsWith(strings.offTopic)).toBe(true);
    }
  });
});
