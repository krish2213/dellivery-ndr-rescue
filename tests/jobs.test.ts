import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/types.ts";
import { STRINGS } from "../lib/agent/templates.ts";
import { sendReminder } from "../lib/agent/engine.ts";
import { awbIn, runJobs, shapeOf, takeIn } from "../lib/jobs.ts";
import { openChat, TUESDAY } from "./chat.ts";
import { testDb } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
const HOUR = 3_600_000;
const later = (hours: number) => () => new Date(TUESDAY.getTime() + hours * HOUR);
type Chat = Awaited<ReturnType<typeof openChat>>;
const job = (chat: Chat, hours: number, own: string | null = null) => runJobs({ ...chat.deps, now: later(hours), deadline: Date.now() + 60_000 }, own);
/** The database sets created_at to the real time; move it to the test's time. */
const openAt = async (options: Parameters<typeof openChat>[1] = {}) => {
  const chat = await openChat(db, options);
  await db.query("UPDATE conversations SET created_at = $2 WHERE id = $1", [chat.id, TUESDAY.toISOString()]);
  return chat;
};
const botMessages = async (chat: Chat) => (await db.query<{ body: string }>("SELECT body FROM messages WHERE conversation_id = $1 AND sender = 'bot' ORDER BY created_at", [chat.id])).map((m) => m.body);

describe("reminder", () => {
  it("is sent once, after 2 hours, then ops takes over", async () => {
    const chat = await openAt();
    await job(chat, 1.9);
    expect(await botMessages(chat)).toHaveLength(1);
    await job(chat, 2.1);
    await job(chat, 2.2);
    const sent = await botMessages(chat);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain(STRINGS.en.reminder("Plum", "Kurta"));
    expect((await chat.row()).state).toBe("opened");
    await job(chat, 4.2);
    expect(await chat.row()).toMatchObject({ state: "no_response", attention_reason: "no_response" });
    await job(chat, 9);
    expect(await botMessages(chat)).toHaveLength(2);
  });

  it("a customer can still answer after the hand-off", async () => {
    const chat = await openAt();
    await job(chat, 2.1);
    await job(chat, 4.2);
    await chat.all("tomorrow evening", "yes");
    expect(await chat.row()).toMatchObject({ state: "resolved", attention_reason: null });
  });

  it.each([
    ["a reply", (c: Chat) => c.say("tomorrow evening")],
    ["an opt-out", (c: Chat) => c.say("STOP")],
    ["closing after abuse", (c: Chat) => c.say("you useless idiots")],
    ["a takeover", (c: Chat) => db.query("UPDATE conversations SET bot_paused = true WHERE id = $1", [c.id])],
  ])("is never sent after %s", async (_name, act) => {
    const chat = await openAt();
    await act(chat);
    const before = (await botMessages(chat)).length;
    await job(chat, 3);
    expect(await sendReminder(db, chat.id, later(3)(), true)).toBeNull();
    expect(await botMessages(chat)).toHaveLength(before);
  });

  it("two jobs at once send it once", async () => {
    const chat = await openAt();
    await Promise.all([job(chat, 3), job(chat, 3)]);
    expect(await botMessages(chat)).toHaveLength(2);
  });
});

it("retries a stuck write with the same key and tells the customer", async () => {
  const chat = await openAt();
  await chat.say("tomorrow evening");
  chat.tms.writeFaults = Array(5).fill("500-before");
  await chat.say("yes");
  await db.query("UPDATE outbox SET next_run_at = now() - interval '1 second' WHERE status = 'unknown'");
  expect(await job(chat, 0.5)).toMatchObject({ writesRetried: 1, settled: 1, errors: [] });
  expect(new Set(chat.tms.writes.map((w) => w.key)).size).toBe(1);
  expect((await botMessages(chat)).at(-1)).toContain("Done.");
});

describe("new NDRs", () => {
  const event = (n: number, hoursAgo: number) => ({
    ndr_id: `FEED-${n}`, awb: `FEEDAWB${n}`, brand: "Plum", reason_code: "CUSTOMER_NOT_REACHABLE", attempt_no: 1,
    attempted_at: new Date(TUESDAY.getTime() - hoursAgo * HOUR).toISOString(), customer: { name: "X", phone: `80000${n}`, preferred_language: "en" }, address: { city: "Pune" },
  });

  it("polls with a saved cursor, dedupes, and messages only recent ones", async () => {
    const chat = await openAt();
    chat.tms.feed = Array.from({ length: 620 }, (_, i) => event(i, i % 100 === 0 ? 1 : 50));
    expect(await job(chat, 0, chat.accountId)).toMatchObject({ pages: 10, newNdrs: 500, opened: 5, errors: [] });
    expect(await job(chat, 0, chat.accountId)).toMatchObject({ pages: 3, newNdrs: 120, opened: 2 });
    chat.tms.feed.push(event(9999, 0));
    expect(await job(chat, 0, chat.accountId)).toMatchObject({ newNdrs: 1, opened: 1 });
    expect(await job(chat, 0, chat.accountId)).toMatchObject({ newNdrs: 0, opened: 0 });
  });

  it("the same NDR by webhook and poll at once gives one conversation", async () => {
    const chat = await openAt();
    await Promise.all([1, 2, 3].map(() => takeIn(db, chat.accountId, event(777, 0), TUESDAY)));
    expect(await db.query("SELECT 1 FROM conversations c JOIN ndr_events n ON n.id = c.ndr_event_id WHERE n.ndr_id = 'FEED-777'")).toHaveLength(1);
  });

  it("finds the AWB in any wrapping and logs only field names", () => {
    expect(awbIn({ event: "ndr.created", data: { ndr: { awb: "DLV1" } } })).toBe("DLV1");
    expect(awbIn({ awb: "a b" })).toBeNull();
    expect(JSON.stringify(shapeOf({ customer: { phone: "9167021521" } }))).not.toContain("9167");
  });
});
