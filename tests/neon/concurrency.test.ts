import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../../lib/db/migrate.ts";
import { createPool, fromPool } from "../../lib/db/postgres.ts";
import type { Db } from "../../lib/db/types.ts";
import { postgresRateLimiter } from "../../lib/tms/rate-limiter.ts";
import { address, mon, scenario, tue } from "../helpers.ts";

const schema = `test_${randomUUID().replaceAll("-", "")}`;
let pool: pg.Pool;
let db: Db;

beforeAll(async () => {
  if (!process.env.DATABASE_URL) process.loadEnvFile(".env.local");
  // search_path needs a session, so use the direct host, not the pooler.
  const url = new URL(process.env.DATABASE_URL!.replace("-pooler.", "."));
  url.searchParams.set("options", `-c search_path=${schema}`);
  pool = createPool(url.toString(), 8);
  await pool.query(`CREATE SCHEMA ${schema}`);
  db = fromPool(pool);
  // Never touch the real tables, even if the search_path option is ignored.
  const [{ current }] = await db.query<{ current: string }>("SELECT current_schema() AS current");
  if (current !== schema) throw new Error("Tests are not in their own schema");
  await migrate(db);
});
afterAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
});

describe.concurrent("with real parallel connections", () => {
  it("5 confirmations at once, with a lost response: one booking", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = ["lost", "500-after"];
    const results = await Promise.all(Array.from({ length: 5 }, () => s.confirm([mon])));
    expect(results.map((r) => r.outcome)).toEqual(Array(5).fill("confirmed"));
    expect(s.tms.events(s.awb)).toEqual(["REATTEMPT_SCHEDULED 2026-12-28 evening"]);
  });

  it("different days at once: the TMS ends on the last saved choice", async () => {
    const s = await scenario(db);
    await Promise.all([s.confirm([mon]), s.confirm([tue]), s.confirm([mon, address])]);
    const [last] = await db.query<{ date: string }>(
      "SELECT payload->>'date' AS date FROM outbox WHERE shipment_id = $1 AND action = 'reattempt' ORDER BY created_at DESC LIMIT 1", [s.shipmentId]);
    expect(s.shipment.next_attempt?.date).toBe(last.date);
  });

  it("60 instances asking at once: exactly 28 requests", async () => {
    const waits = await Promise.all(Array.from({ length: 60 }, () => postgresRateLimiter(db, "shared").take("live")));
    expect(waits.filter((wait) => wait === 0)).toHaveLength(28);
  });
});
