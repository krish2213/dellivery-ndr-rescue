import { beforeAll, describe, expect, it } from "vitest";
import { decrypt, encrypt } from "../lib/crypto.ts";
import type { Db } from "../lib/db/types.ts";
import { migrate } from "../lib/db/migrate.ts";
import { saveAccount } from "../lib/tms/accounts.ts";
import { TmsClient } from "../lib/tms/client.ts";
import { postgresRateLimiter } from "../lib/tms/rate-limiter.ts";
import { mon, noLimit, scenario, testDb } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

describe("TMS client", () => {
  const hang: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));

  it("times out, retries, and marks the write as possibly saved", async () => {
    const results: string[] = [];
    const client = new TmsClient({ apiKey: "k", limiter: noLimit, fetch: hang, sleep: async () => {}, timeoutMs: 20, maxTries: 3 });
    const reply = await client.write("A", "rto", {}, { idempotencyKey: "x", afterAttempt: async (r) => void results.push(r) });
    expect(reply).toMatchObject({ kind: "no_answer", reason: "timeout", maybeSaved: true });
    expect(results).toEqual(["timeout", "timeout", "timeout"]);
  });

  it("backs off longer each time", async () => {
    const waits: number[] = [];
    const client = new TmsClient({
      apiKey: "k", limiter: noLimit, random: () => 1, maxTries: 4,
      fetch: async () => new Response("", { status: 503 }), sleep: async (ms) => void waits.push(ms),
    });
    await client.getShipment("A");
    expect(waits).toEqual([300, 600, 1200]);
  });

  it("does not wait past the deadline for Retry-After, and a 429 is not possibly saved", async () => {
    const client = new TmsClient({
      apiKey: "k", limiter: noLimit, fetch: async () => new Response("", { status: 429, headers: { "retry-after": "60" } }),
    });
    const reply = await client.write("A", "rto", {}, { idempotencyKey: "x", deadline: Date.now() + 1000 });
    expect(reply).toEqual({ kind: "no_answer", reason: "429", retryAfterMs: 60_000, maybeSaved: false });
  });

  it("does not retry a 4xx", async () => {
    let calls = 0;
    const fetch = async () => (calls++, new Response('{"error":{"code":"BAD_DATE"}}', { status: 422 }));
    const reply = await new TmsClient({ apiKey: "k", limiter: noLimit, fetch }).write("A", "reattempt", {}, { idempotencyKey: "x" });
    expect(reply).toEqual({ kind: "rejected", status: 422, code: "BAD_DATE", maybeSaved: false });
    expect(calls).toBe(1);
  });

  it("refuses a write without a key", async () => {
    await expect(new TmsClient({ apiKey: "k", limiter: noLimit }).request("POST", "/x")).rejects.toThrow("idempotency key");
  });
});

describe("rate limiter", () => {
  it("stops at the limit, per key, and frees up after the window", async () => {
    const limiter = postgresRateLimiter(db, "a", 1000, { live: 3, poll: 2 });
    expect([await limiter.take("live"), await limiter.take("poll"), await limiter.take("live")]).toEqual([0, 0, 0]);
    const wait = await limiter.take("live");
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(1000);
    expect(await postgresRateLimiter(db, "b", 1000).take("live")).toBe(0);
    await new Promise((done) => setTimeout(done, wait + 20));
    expect(await limiter.take("live")).toBe(0);
  });

  it("polling leaves room for live conversations", async () => {
    const limiter = postgresRateLimiter(db, "c", 60_000, { live: 3, poll: 1 });
    expect(await limiter.take("poll")).toBe(0);
    expect(await limiter.take("poll")).toBeGreaterThan(0);
    expect(await limiter.take("live")).toBe(0);
  });

  it("a 429 stops every lane until Retry-After, then the write goes through", async () => {
    const limiter = postgresRateLimiter(db, "d");
    const s = await scenario(db, { limiter, sleep: (ms) => new Promise((done) => setTimeout(done, ms)) });
    s.tms.writeFaults = ["429"];
    const started = Date.now();
    expect((await s.confirm([mon])).outcome).toBe("confirmed");
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
    await limiter.block(5000);
    expect(await limiter.take("live")).toBeGreaterThan(4000);
  });
});

describe("storage", () => {
  it("encrypts TMS keys; the same key gives the same account", async () => {
    const id = await saveAccount(db, "secret-key");
    expect(await saveAccount(db, "secret-key")).toBe(id);
    const [row] = await db.query<{ key_enc: string }>("SELECT * FROM tms_accounts WHERE id = $1", [id]);
    expect(JSON.stringify(row)).not.toContain("secret-key");
    expect(decrypt(row.key_enc)).toBe("secret-key");
    expect(encrypt("x")).not.toBe(encrypt("x"));
  });

  it("migrations run once", async () => {
    expect(await migrate(db)).toEqual([]);
  });
});
