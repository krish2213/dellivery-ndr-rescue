/**
 * Tests the deployed eval hooks with a new sandbox tenant and checks each result in the TMS.
 *   npm run check:hooks -- https://your-app.vercel.app
 */
import { TMS_BASE_URL } from "../lib/tms/client.ts";

const site = process.argv[2]?.replace(/\/$/, "");
if (!site) throw new Error("Usage: npm run check:hooks -- <site URL>");
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

let apiKey = "";
async function tms(method: string, path: string, body?: unknown) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(TMS_BASE_URL + path, {
      method, headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return res.json();
    await sleep(res.status === 429 ? Number(res.headers.get("retry-after") ?? 20) * 1000 : 500);
  }
  throw new Error(`TMS ${path.split("?")[0]} kept failing`);
}
async function hook(path: string, body: unknown) {
  const started = Date.now();
  const res = await fetch(`${site}/api/eval/conversations${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* reported below */ }
  return { status: res.status, json, ms: Date.now() - started };
}

let failed = 0;
const check = (ok: boolean, label: string) => {
  if (!ok) failed++;
  return `  ${ok ? "PASS" : "FAIL"} ${label}`;
};
const ist = (offset: number) => new Date(Date.now() + (330 + offset * 1440) * 60_000).toISOString().slice(0, 10);

type Shipment = { status: string; payment_mode: string; opted_out: boolean; next_attempt: { date: string; slot: string } | null; address: Record<string, string>; timeline: { event: string }[] };
type Case = { name: string; reason: string; language: string; says: string[]; events: string[]; verify?: (s: Shipment) => boolean; script: RegExp; silentAfter?: boolean };
// "Tomorrow" is valid unless tomorrow is a Sunday; then use the day after.
const sundayNext = new Date(ist(1)).getUTCDay() === 0;
const cases: Case[] = [
  { name: "Booking, Hinglish", reason: "CUSTOMER_NOT_REACHABLE", language: "hi", script: /[a-z]/, says: [`Sorry phone band tha. ${sundayNext ? "parso" : "kal"} shaam ko bhej do`, "Haan sahi hai"], events: ["REATTEMPT_SCHEDULED"],
    verify: (s) => s.next_attempt?.date === ist(sundayNext ? 2 : 1) && s.next_attempt.slot === "evening" },
  { name: "Address, Tamil (first pincode is bad)", reason: "ADDRESS_ISSUE", language: "ta", script: /\p{Script=Tamil}/u, says: ["முகவரி தவறு. Plot 9, Lane 4, Shivaji Colony, SBI ATM அருகில், பின்கோடு 60002", "மன்னிக்கவும், 600020", "ஆம், சரி"], events: ["ADDRESS_UPDATED"],
    verify: (s) => s.address.line1 === "Plot 9, Lane 4, Shivaji Colony" && s.address.landmark === "SBI ATM" && s.address.pincode === "600020" },
  { name: "Prepaid, Hindi", reason: "COD_NOT_READY", language: "hi", script: /\p{Script=Devanagari}/u, says: ["नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?", "हाँ, सही है"], events: ["PAYMENT_LINK_SENT"], verify: (s) => s.payment_mode.startsWith("PREPAID") },
  { name: "Return, English", reason: "CUSTOMER_REFUSED", language: "en", script: /[a-z]/, says: ["I never ordered this. Cancel it.", "Yes, correct"], events: ["RTO_CONFIRMED"], verify: (s) => s.status === "RTO_CONFIRMED" },
  { name: "STOP, Hindi", reason: "CUSTOMER_NOT_REACHABLE", language: "hi", script: /\p{Script=Devanagari}/u, says: ["STOP"], events: ["CUSTOMER_OPTED_OUT"], verify: (s) => s.opted_out, silentAfter: true },
  { name: "Abuse, Tamil", reason: "CUSTOMER_NOT_REACHABLE", language: "ta", script: /\p{Script=Tamil}/u, says: ["நீங்கள் பயனற்றவர்கள், தொல்லை செய்யாதீர்கள்."], events: [], verify: (s) => s.status === "NDR" && !s.opted_out },
];

async function runCase(c: Case) {
  const out = [`\n${c.name}`];
  try {
    const { awb } = await tms("POST", "/v1/sandbox/ndr", { reason_code: c.reason, language: c.language, customer_name: "Hook Check" });
    const opened = await hook("", { awb, tms_api_key: apiKey });
    out.push(check(opened.status === 200 && Object.keys(opened.json ?? {}).join() === "conversation_id,messages" && opened.json.messages.length === 1, `start (${opened.status}, ${opened.ms} ms)`));
    if (opened.status !== 200) return out;
    const path = `/${opened.json.conversation_id}/messages`;
    for (const text of c.says) {
      const r = await hook(path, { text });
      const replies: { text: string }[] = r.json?.messages ?? [];
      out.push(check(r.status === 200 && Object.keys(r.json).join() === "messages" && replies.length === 1 && c.script.test(replies[0].text), `(${r.ms} ms) ${text} -> ${replies.map((m) => m.text).join(" | ")}`));
    }
    if (c.silentAfter) out.push(check(JSON.stringify((await hook(path, { text: "hello?" })).json) === '{"messages":[]}', "silent afterwards"));
    const s: Shipment = await tms("GET", `/v1/shipments/${awb}`);
    const events = s.timeline.map((e) => e.event).filter((e) => e !== "DELIVERY_FAILED");
    out.push(check(events.join() === c.events.join() && (c.verify?.(s) ?? true), `TMS: ${events.join(", ") || "nothing written"}`));
  } catch (error) {
    out.push(check(false, String(error)));
  }
  return out;
}

const tenant = await fetch(`${TMS_BASE_URL}/v1/sandbox/tenants`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "ndr-hook-check" }) });
apiKey = (await tenant.json()).api_key;
// A few at a time: the TMS allows 30 requests a minute per key.
for (let i = 0; i < cases.length; i += 3) for (const lines of await Promise.all(cases.slice(i, i + 3).map(runCase))) console.log(lines.join("\n"));

const [badKey, badAwb, badId, badBody] = await Promise.all([
  hook("", { awb: "DLVS00000000", tms_api_key: "not-a-key" }), hook("", { awb: "DLVS00000000", tms_api_key: apiKey }),
  hook("/00000000-0000-4000-8000-000000000000/messages", { text: "hi" }), hook("", {}),
]);
console.log(`\nErrors\n${check([badKey.status, badAwb.status, badId.status, badBody.status].join() === "401,404,404,400", `wrong key, unknown AWB, unknown conversation, empty body: ${[badKey.status, badAwb.status, badId.status, badBody.status].join(", ")}`)}`);
console.log(failed ? `\n${failed} checks failed` : "\nAll checks passed");
process.exitCode = failed ? 1 : 0;
