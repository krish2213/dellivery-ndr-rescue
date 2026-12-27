/**
 * Probes undocumented TMS sandbox behaviour (BATTLE_PLAN.md section 3).
 *
 *   npm run probe:tms              all probes
 *   npm run probe:tms -- 1 4 9     selected probes
 *
 * Reads TMS_API_KEY from .env.local; if it is missing, creates a sandbox tenant and saves the key there.
 * The key is never printed. Customer names, phones and addresses are redacted from the output.
 * Each probe uses its own fresh sandbox shipment, so probes do not affect each other.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const BASE = "https://d2fx6o52qv8n2b.cloudfront.net";
const ENV_FILE = ".env.local";
const GAP_MS = 2300; // about 26 requests/min; the limit is 30
const MAX_TRIES = 6;

type Json = Record<string, unknown>;
type Reply = { status: number; body: unknown; tries: number[] };
type CallOptions = { body?: unknown; key?: string; auth?: string; retry?: boolean };

let apiKey = "";
let lastRequestAt = 0;
let requestCount = 0;
const statusCounts: Record<string, number> = {};

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Date in IST, `offset` days from today, as YYYY-MM-DD. IST has no daylight saving. */
function istDate(offset: number): string {
  return new Date(Date.now() + (330 + offset * 1440) * 60_000).toISOString().slice(0, 10);
}
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const validDates = () => [1, 2, 3].map(istDate).filter((date) => weekday(date) !== 0);

const PRIVATE_FIELDS = /^(name|phone|line1|landmark|customer_name|api_key|secret|token)$/i;
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    // The timeline repeats the address in free text.
    if ((value as Json).event === "ADDRESS_UPDATED") return { ...value, detail: "<redacted>" };
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, PRIVATE_FIELDS.test(k) && v ? "<redacted>" : redact(v)]),
    );
  }
  return typeof value === "string" && apiKey ? value.replaceAll(apiKey, "<key>") : value;
}
const show = (value: unknown) => JSON.stringify(redact(value));

async function send(method: string, path: string, opts: CallOptions): Promise<Response> {
  await sleep(Math.max(0, lastRequestAt + GAP_MS - Date.now()));
  lastRequestAt = Date.now();
  requestCount++;
  const headers: Record<string, string> = { authorization: `Bearer ${opts.auth ?? apiKey}` };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.key) headers["idempotency-key"] = opts.key;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: AbortSignal.timeout(30_000),
  });
  statusCounts[`${method} ${res.status}`] = (statusCounts[`${method} ${res.status}`] ?? 0) + 1;
  return res;
}

/** Retries 429 and 5xx. Writes without an Idempotency-Key are never retried after a 5xx. */
async function call(method: string, path: string, opts: CallOptions = {}): Promise<Reply> {
  const retry5xx = opts.retry ?? (method === "GET" || Boolean(opts.key));
  const tries: number[] = [];
  for (;;) {
    const res = await send(method, path, opts);
    tries.push(res.status);
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: keep the text.
    }
    const again = res.status === 429 || (res.status >= 500 && retry5xx);
    if (!again || tries.length >= MAX_TRIES) return { status: res.status, body, tries };
    if (res.status === 429) await sleep(Number(res.headers.get("retry-after") ?? 60) * 1000);
  }
}

function log(label: string, reply: Reply) {
  const tries = reply.tries.length > 1 ? ` (tries ${reply.tries.join(",")})` : "";
  console.log(`- ${label} -> ${reply.status}${tries} ${show(reply.body).slice(0, 700)}`);
}

async function createNdr(reason = "CUSTOMER_NOT_REACHABLE"): Promise<string> {
  // Unkeyed, but a duplicate NDR in our own sandbox is harmless, so retrying is fine here.
  const body = { reason_code: reason, language: "en", customer_name: "Probe Customer" };
  const reply = await call("POST", "/v1/sandbox/ndr", { body, retry: true });
  if (reply.status !== 201) throw new Error(`could not create an NDR: ${reply.status}`);
  return (reply.body as Json).awb as string;
}

async function write(label: string, awb: string, action: string, body: unknown, key: string | undefined = randomUUID()) {
  const reply = await call("POST", `/v1/shipments/${awb}/${action}`, { body, key });
  log(label, reply);
  return reply;
}

async function writeWithoutKey(label: string, awb: string, action: string, body: unknown) {
  const reply = await call("POST", `/v1/shipments/${awb}/${action}`, { body });
  log(label, reply);
  return reply;
}

async function showShipment(awb: string, label = "shipment") {
  log(label, await call("GET", `/v1/shipments/${awb}`));
}

/** `?awb=` ignores `status`, so look for the AWBs in the closed list instead. */
async function showClosed(awbs: Record<string, string>) {
  const reply = await call("GET", "/v1/ndr?status=closed&page=1&per_page=50");
  const body = (reply.body ?? {}) as Json;
  const events = (Object.values(body).find(Array.isArray) ?? []) as Json[];
  console.log(`- closed list -> ${reply.status}, ${events.length} events, next_page ${body.next_page}`);
  for (const [label, awb] of Object.entries(awbs)) {
    console.log(`- after ${label}: ${events.some((event) => event.awb === awb) ? "closed" : "not in closed list"}`);
  }
}

const reattempt = (date: string, slot = "evening") => ({ date, slot, note: "probe" });
const goodAddress = { line1: "Flat 1, Probe House", landmark: "Probe Temple", city: "Mumbai", pincode: "400021" };

const probes: Record<string, [string, () => Promise<void>]> = {
  1: ["Same key, same body twice", async () => {
    const awb = await createNdr();
    const key = randomUUID();
    await showShipment(awb, "before");
    await write("first", awb, "reattempt", reattempt(validDates()[0]), key);
    await write("second", awb, "reattempt", reattempt(validDates()[0]), key);
    await showShipment(awb);
  }],
  2: ["Same key, different body or action", async () => {
    const awb = await createNdr();
    const key = randomUUID();
    await write("day A", awb, "reattempt", reattempt(validDates()[0]), key);
    await write("day B, same key", awb, "reattempt", reattempt(validDates()[1]), key);
    await write("other action, same key", awb, "payment-mode", { mode: "prepaid" }, key);
    const other = await createNdr();
    await write("other shipment, same key", other, "reattempt", reattempt(validDates()[1]), key);
    await showShipment(awb);
    await showShipment(other, "other shipment");
    const retryKey = randomUUID();
    await write("invalid body", other, "reattempt", reattempt(validDates()[0], "night"), retryKey);
    await write("valid body, key of the failed call", other, "reattempt", reattempt(validDates()[0]), retryKey);
  }],
  3: ["Different keys, then no key, same body", async () => {
    const awb = await createNdr();
    await write("key 1", awb, "reattempt", reattempt(validDates()[0]));
    await write("key 2", awb, "reattempt", reattempt(validDates()[0]));
    await showShipment(awb);
    const other = await createNdr();
    await writeWithoutKey("no key, first", other, "reattempt", reattempt(validDates()[0]));
    await writeWithoutKey("no key, second", other, "reattempt", reattempt(validDates()[0]));
    await showShipment(other, "no-key shipment");
  }],
  4: ["Second re-attempt with a new date", async () => {
    const awb = await createNdr();
    await write("day A", awb, "reattempt", reattempt(validDates()[0]));
    await write("day B", awb, "reattempt", reattempt(validDates()[1], "morning"));
    await showShipment(awb);
  }],
  5: ["Conflicting writes: re-attempt, RTO, opt-out", async () => {
    const a = await createNdr();
    await write("rto", a, "rto", { reason: "probe" });
    await write("reattempt after rto", a, "reattempt", reattempt(validDates()[0]));
    await write("address after rto", a, "address", goodAddress);
    await showShipment(a);
    const b = await createNdr();
    await write("reattempt", b, "reattempt", reattempt(validDates()[0]));
    await write("rto after reattempt", b, "rto", { reason: "probe" });
    await showShipment(b);
    const c = await createNdr();
    await write("opt-out", c, "opt-out", {});
    await write("opt-out again", c, "opt-out", {});
    await write("reattempt after opt-out", c, "reattempt", reattempt(validDates()[0]));
    await write("rto after opt-out", c, "rto", {});
    await showShipment(c);
    log("feed, ?awb= with status=open", await call("GET", `/v1/ndr?awb=${c}&status=open`));
    log("feed, ?awb= with status=closed", await call("GET", `/v1/ndr?awb=${c}&status=closed`));
  }],
  6: ["Address validation", async () => {
    const awb = await createNdr("ADDRESS_ISSUE");
    const { line1, landmark, city, pincode } = goodAddress;
    await write("no line1", awb, "address", { landmark, city, pincode });
    await write("no pincode", awb, "address", { line1, landmark, city });
    await write("5-digit pincode", awb, "address", { ...goodAddress, pincode: "40002" });
    await write("unserviceable pincode", awb, "address", { ...goodAddress, pincode: "999999" });
    await write("no landmark", awb, "address", { line1, city, pincode });
    await write("no city", awb, "address", { line1, landmark, pincode });
    await write("Delhi pincode, city Mumbai", awb, "address", { ...goodAddress, pincode: "110016" });
    await showShipment(awb);
    for (const pin of ["110016", "226010", "302001", "411021", "500032", "560038", "600020", "641012", "800012", "781001", "744101", "012345", "abc"]) {
      log(`pincode ${pin}`, await call("GET", `/v1/pincodes/${pin}`));
    }
  }],
  7: ["Which writes close the NDR", async () => {
    const actions: [string, unknown][] = [
      ["address", goodAddress],
      ["payment-mode", { mode: "prepaid" }],
      ["reattempt", reattempt(validDates()[0])],
      ["rto", { reason: "probe" }],
      ["opt-out", {}],
    ];
    const awbs: Record<string, string> = {};
    for (const [action, body] of actions) {
      const awb = await createNdr("ADDRESS_ISSUE");
      await write(action, awb, action, body);
      awbs[action] = awb;
    }
    await showClosed(awbs);
  }],
  8: ["Payment mode", async () => {
    const awb = await createNdr("COD_NOT_READY");
    await write("prepaid", awb, "payment-mode", { mode: "prepaid" });
    await write("prepaid again", awb, "payment-mode", { mode: "prepaid" });
    await write("back to COD", awb, "payment-mode", { mode: "COD" });
    await showShipment(awb);
  }],
  9: ["Date and slot validation", async () => {
    const awb = await createNdr();
    for (const offset of [-1, 0, 1, 2, 3, 4]) {
      const date = istDate(offset);
      await write(`today${offset < 0 ? "" : "+"}${offset} (${date}, weekday ${weekday(date)})`, awb, "reattempt", reattempt(date));
    }
    const nextSunday = [1, 2, 3, 4, 5, 6, 7].map(istDate).find((date) => weekday(date) === 0)!;
    await write(`next Sunday ${nextSunday}`, awb, "reattempt", reattempt(nextSunday));
    await write("bad slot", awb, "reattempt", reattempt(validDates()[0], "night"));
    await write("bad date format", awb, "reattempt", reattempt("28/12/2026"));
    await write("no slot", awb, "reattempt", { date: validDates()[0] });
    await write("no note", awb, "reattempt", { date: validDates()[0], slot: "evening" });
    await showShipment(awb);
  }],
  10: ["Feed paging", async () => {
    const page = async (query: string) => {
      const reply = await call("GET", `/v1/ndr?${query}`);
      const body = (reply.body ?? {}) as Json;
      const events = (Object.values(body).find(Array.isArray) ?? []) as Json[];
      const rest = Object.fromEntries(Object.entries(body).filter(([, v]) => !Array.isArray(v)));
      console.log(`- ${query} -> ${reply.status}, ${events.length} events, ${show(rest)}, first ${events[0]?.ndr_id}, last ${events.at(-1)?.ndr_id}`);
      return events.map((event) => event.ndr_id as string);
    };
    const before = await page("status=open&page=1&per_page=50");
    await page("status=open&page=1&per_page=500");
    await page("status=open&page=1");
    await createNdr();
    const after = await page("status=open&page=1&per_page=50");
    const second = await page("status=open&page=2&per_page=50");
    console.log(`- page 1 IDs unchanged after a new NDR: ${before.join() === after.join()}`);
    console.log(`- old page 1 IDs that moved to page 2: ${before.filter((id) => second.includes(id)).length}`);
    await page("status=open&page=9999");
    await page("status=closed&page=1");
    await page("page=1");
  }],
  11: ["Valid reason_code and language values", async () => {
    const make = async (body: Json) =>
      log(`create ${JSON.stringify(body)}`, await call("POST", "/v1/sandbox/ndr", { body, retry: true }));
    await make({ reason_code: "NOPE", language: "en", customer_name: "Probe Customer" });
    await make({ reason_code: "ADDRESS_ISSUE", language: "hinglish", customer_name: "Probe Customer" });
    await make({ reason_code: "ADDRESS_ISSUE", language: "xx", customer_name: "Probe Customer" });
    await make({});
  }],
  12: ["Webhook registration", async () => {
    // .invalid never resolves, so no customer data leaves the TMS. Payload, signature, retries and
    // duplicates need a public receiver: test those against our own deployed endpoint.
    log("invalid url", await call("POST", "/v1/webhooks", { body: { url: "not-a-url" }, retry: true }));
    log("no url", await call("POST", "/v1/webhooks", { body: {}, retry: true }));
    log("register", await call("POST", "/v1/webhooks", { body: { url: "https://ndr-probe.invalid/hook" }, retry: true }));
    log("list", await call("GET", "/v1/webhooks"));
  }],
  13: ["Unknown AWB and wrong key", async () => {
    log("unknown AWB, read", await call("GET", "/v1/shipments/DLVNOPE"));
    await write("unknown AWB, write", "DLVNOPE", "reattempt", reattempt(validDates()[0]));
    log("unknown AWB in feed", await call("GET", "/v1/ndr?awb=DLVNOPE"));
    log("wrong key", await call("GET", "/v1/shipments/DLVNOPE", { auth: "not-a-real-key" }));
    log("pack AWB, our key", await call("GET", "/v1/shipments/DLVSAMPLE100000"));
  }],
};

async function loadKey(): Promise<string> {
  const saved = existsSync(ENV_FILE) && /^TMS_API_KEY=(\S+)/m.exec(readFileSync(ENV_FILE, "utf8"))?.[1];
  if (saved) return saved;
  const res = await fetch(`${BASE}/v1/sandbox/tenants`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ndr-sandbox-probe" }),
  });
  const key = res.ok ? ((await res.json()) as Json).api_key : undefined;
  if (typeof key !== "string") throw new Error(`tenant creation failed: ${res.status}`);
  appendFileSync(ENV_FILE, `\nTMS_API_KEY=${key}\n`);
  console.log(`Created a sandbox tenant; key saved to ${ENV_FILE}`);
  return key;
}

apiKey = await loadKey();
const chosen = process.argv.slice(2);
const unknown = chosen.filter((id) => !probes[id]);
if (unknown.length) throw new Error(`unknown probe: ${unknown.join(", ")}`);
console.log(`IST today: ${istDate(0)}`);
for (const id of chosen.length ? chosen : Object.keys(probes)) {
  const [title, run] = probes[id];
  console.log(`\n## ${id}. ${title}`);
  try {
    await run();
  } catch (error) {
    console.log(`- PROBE FAILED: ${redact(String(error))}`);
    process.exitCode = 1;
  }
}
console.log(`\n${requestCount} requests. By status: ${JSON.stringify(statusCounts)}`);
