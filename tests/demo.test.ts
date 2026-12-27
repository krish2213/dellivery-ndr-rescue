import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/types.ts";
import { LANGUAGES } from "../lib/agent/types.ts";
import { isDemoCase, readDemo } from "../lib/demo.ts";
import { QUICK } from "../lib/demo-options.ts";
import { visitorWait } from "../lib/visitor-limit.ts";
import { openChat } from "./chat.ts";
import { testDb } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

describe.each(LANGUAGES)("quick replies in %s", (language) => {
  const t = QUICK[language];
  const issue = { language, reason: "ADDRESS_ISSUE", remark: "Address incomplete, house number missing" };
  it.each([
    ["delivery", { language }, [t.tomorrow, t.yes], "REATTEMPT_SCHEDULED 2026-12-30 evening"],
    ["morning", { language }, [t.tomorrow, t.morning, t.yes], "REATTEMPT_SCHEDULED 2026-12-30 morning"],
    ["address", issue, [t.address, t.yes], "ADDRESS_UPDATED"],
    ["online payment", { language, reason: "COD_NOT_READY" }, [t.online, t.yes], "PAYMENT_LINK_SENT"],
    ["return", { language, reason: "CUSTOMER_REFUSED" }, [t.cancel, t.yes], "RTO_CONFIRMED"],
    ["no, then nothing", { language }, [t.tomorrow, t.no], ""],
    ["a person", { language }, [t.person], ""],
  ])("%s works without the AI", async (_name, options, says, expected) => {
    const chat = await openChat(db, options);
    await chat.all(...says);
    const events = chat.events().join();
    if (expected) expect(events).toContain(expected);
    else expect(events).toBe("");
    expect((await chat.row()).language).toBe(language);
  });
});

it("the demo API reaches only demo cases, and shows the steps in order", async () => {
  const chat = await openChat(db);
  await chat.all("tomorrow evening", "yes");
  expect(await readDemo(db, chat.id)).toBeNull();
  expect(await isDemoCase(db, chat.id)).toBe(false);
  await db.query("INSERT INTO demo_cases (conversation_id, scenario) VALUES ($1, 'unreachable')", [chat.id]);
  const seen = (await readDemo(db, chat.id))!;
  expect(seen.steps.map((s) => s.stage)).toEqual(["case", "case", "understood", "decided", "case", "understood", "decided", "written", "written", "decided"]);
  expect(seen).toMatchObject({ can_remind: false, confirming: false, state: "resolved" });
});

it("limits each visitor", async () => {
  const from = (ip: string) => new Request("http://x", { headers: { "x-real-ip": ip } });
  expect([await visitorWait(db, from("1.1.1.1"), "t", 2, 1), await visitorWait(db, from("1.1.1.1"), "t", 2, 1)]).toEqual([0, 0]);
  expect(await visitorWait(db, from("1.1.1.1"), "t", 2, 1)).toBeGreaterThan(0);
  expect(await visitorWait(db, from("2.2.2.2"), "t", 2, 1)).toBe(0);
});
