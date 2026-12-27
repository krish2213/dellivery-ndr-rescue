/**
 * Every distinct sample chat through the real AI, with a fake TMS, checking the writes: npm run samples:ai
 * Paced to stay inside the free limits, so it takes several minutes. Similar chats share cached answers.
 */
import { readFileSync } from "node:fs";
import { createLlm, providersFromEnv } from "../lib/agent/llm.ts";
import { openChat } from "../tests/chat.ts";
import { testDb } from "../tests/helpers.ts";

type Sample = { conversation_id: string; reason_code: string; language: string; city: string; customer_turns: string[]; gold: Record<string, string | number | null> };
const all: Sample[] = readFileSync("evals/sample_conversations.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
const distinct = [...new Map(all.filter((s) => s.customer_turns.length).map((s) => [`${s.language}|${s.customer_turns.join("|")}`, s])).values()];

const GAP_MS: Record<string, number> = { gemini: 4_300, "groq-gpt-oss": 8_000, "groq-qwen": 30_000 };
const next: Record<string, number> = {};
const providers = providersFromEnv().map((p) => ({
  ...p,
  call: async (system: string, user: string) => {
    const wait = (next[p.name] ?? 0) - Date.now();
    next[p.name] = Math.max(Date.now(), next[p.name] ?? 0) + GAP_MS[p.name];
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    return p.call(system, user, AbortSignal.timeout(6_000)); // the pause must not eat into the time limit
  },
}));

const db = await testDb();
const llm = createLlm(db, providers, 120_000);
let passed = 0;
for (const s of distinct) {
  const { gold } = s;
  const chat = await openChat(db, { llm, reason: s.reason_code, city: s.city, language: s.language === "hinglish" ? "hi" : s.language });
  let reply: string[] = [];
  let early = false;
  for (const [i, turn] of s.customer_turns.entries()) {
    reply = await chat.say(turn);
    if (i < s.customer_turns.length - 1 && chat.tms.writes.length) early = true;
  }
  const expected: Record<string, unknown[]> = {
    reattempt: [{ action: "reattempt", date: chat.day(Number(gold.day_offset ?? 0)), slot: gold.slot }],
    address_update: [{ action: "address", line1: gold.line1, landmark: gold.landmark, pincode: gold.pincode }],
    prepaid: [{ action: "payment-mode", mode: "prepaid" }], rto: [{ action: "rto" }], opt_out: [{ action: "opt-out" }],
  };
  const want = expected[gold.action as string] ?? [];
  const got = chat.tms.writes.map((w) => ({ action: w.action, ...w.body }) as Record<string, unknown>);
  const row = await chat.row();
  const ok = !early && got.length === want.length && want.every((w, i) => Object.entries(w as object).every(([k, v]) => got[i][k] === v))
    && (row.language === s.language || gold.action === "opt_out") && (gold.action !== "close_politely" || row.state === "closed_abuse");
  if (ok) passed++;
  else console.log(`FAIL ${s.conversation_id} ${gold.action} (${s.language}, got ${row.language})\n  ${s.customer_turns.join(" || ")}\n  -> ${reply.join(" | ")}\n  wrote ${JSON.stringify(got)}`);
}
console.log(`${passed}/${distinct.length} distinct chats`);
console.table(await db.query("SELECT provider, error, count(*)::int AS n, round(avg(latency_ms))::int AS ms, round(sum(cost_inr), 3) AS inr FROM llm_calls GROUP BY 1, 2 ORDER BY 1"));
process.exit(passed === distinct.length ? 0 : 1);
