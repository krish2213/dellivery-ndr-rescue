/**
 * Runs the real write path against the TMS sandbox: npm run check:live
 * Uses fresh sandbox shipments and a temporary in-process database. About 20 requests.
 */
import { randomUUID } from "node:crypto";
import { clientForAccount, saveAccount } from "../lib/tms/accounts.ts";
import { TMS_BASE_URL } from "../lib/tms/client.ts";
import type { Action } from "../lib/writes/actions.ts";
import { confirmAndWrite } from "../lib/writes/execute.ts";
import { testDb } from "../tests/helpers.ts";

const apiKey = process.env.TMS_API_KEY;
if (!apiKey) throw new Error("TMS_API_KEY is not set");
const headers = { authorization: `Bearer ${apiKey}`, "content-type": "application/json" };

let dropResponses = 0;
const lossyFetch: typeof fetch = async (url, init) => {
  const res = await fetch(url, init);
  if (init?.method === "POST" && dropResponses > 0) {
    dropResponses--;
    await res.arrayBuffer();
    throw new TypeError("simulated lost response");
  }
  return res;
};

const db = await testDb();
const accountId = await saveAccount(db, apiKey);
const client = await clientForAccount(db, accountId, { fetch: lossyFetch });

async function newShipment() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const body = JSON.stringify({ reason_code: "CUSTOMER_NOT_REACHABLE", language: "en", customer_name: "Live Check" });
    const res = await fetch(`${TMS_BASE_URL}/v1/sandbox/ndr`, { method: "POST", headers, body });
    if (!res.ok) continue;
    const { awb } = (await res.json()) as { awb: string };
    const [{ id }] = await db.query<{ id: string }>(
      "INSERT INTO shipments (account_id, awb, customer_hash) VALUES ($1, $2, $3) RETURNING id", [accountId, awb, randomUUID()]);
    return { awb, confirm: (...actions: Action[]) => confirmAndWrite(db, client, { shipmentId: id, actions }) };
  }
  throw new Error("Could not create a sandbox NDR");
}

async function eventsOf(awb: string): Promise<string[]> {
  const reply = await client.getShipment(awb);
  if (reply.kind !== "ok") throw new Error("Could not read the shipment");
  const { timeline } = reply.body as { timeline: { event: string; detail: string }[] };
  return timeline.slice(1).map((e) => (e.event === "REATTEMPT_SCHEDULED" ? e.detail.slice(0, 10) : e.event));
}

function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`);
  if (!ok) process.exitCode = 1;
}

const [dayA, dayB] = [1, 2, 3]
  .map((offset) => new Date(Date.now() + (330 + offset * 1440) * 60_000).toISOString().slice(0, 10)) // IST
  .filter((date) => new Date(date).getUTCDay() !== 0);
const book = (date: string): Action => ({ action: "reattempt", date, slot: "evening" });

const a = await newShipment();
dropResponses = 3;
check("response lost 3 times: outcome", (await a.confirm(book(dayA))).outcome, "confirmed");
check("response lost 3 times: one booking", await eventsOf(a.awb), [dayA]);
await a.confirm(book(dayB));
await a.confirm(book(dayA));
check("A, B, A ends on A", await eventsOf(a.awb), [dayA, dayB, dayA]);

const b = await newShipment();
const address: Action = { action: "address", line1: "Flat 1, Check House", landmark: "Check Temple", pincode: "400021" };
check("address with booking: outcome", (await b.confirm(book(dayA), address)).outcome, "confirmed");
check("RTO: outcome", (await b.confirm({ action: "rto", reason: "Live check" })).outcome, "confirmed");
check("re-attempt after RTO", (await b.confirm(book(dayB))).outcome, "blocked");
check("order in the TMS", await eventsOf(b.awb), ["ADDRESS_UPDATED", dayA, "RTO_CONFIRMED"]);
process.exit();
