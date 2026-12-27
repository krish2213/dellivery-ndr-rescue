import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { Db, Row, Tx } from "../lib/db/types.ts";
import { migrate } from "../lib/db/migrate.ts";
import { clientForAccount, saveAccount } from "../lib/tms/accounts.ts";
import type { TmsClientOptions } from "../lib/tms/client.ts";
import type { RateLimiter } from "../lib/tms/rate-limiter.ts";
import type { Action } from "../lib/writes/actions.ts";
import { confirmAndWrite, type RunOptions } from "../lib/writes/execute.ts";
import { FakeTms } from "./fake-tms.ts";

export const noLimit: RateLimiter = { take: async () => 0, block: async () => {} };

/** Real Postgres in this process. It has one connection, so transactions run one after another. */
export async function testDb(): Promise<Db> {
  const pglite = await PGlite.create();
  const db: Db = {
    query: async <T = Row>(sql: string, params?: unknown[]) => (await pglite.query<T>(sql, params)).rows,
    tx: <T>(fn: (tx: Tx) => Promise<T>) =>
      pglite.transaction((tx) =>
        fn({
          query: async <R = Row>(sql: string, params?: unknown[]) => (await tx.query<R>(sql, params)).rows,
          exec: async (sql) => void (await tx.exec(sql)),
        }),
      ) as Promise<T>,
  };
  await migrate(db);
  return db;
}

/** A fake TMS with one shipment, an open conversation, and a shortcut to confirm actions on it. */
export async function scenario(db: Db, options: Partial<TmsClientOptions> = {}) {
  const tms = new FakeTms();
  const awb = `AWB${randomUUID().slice(0, 8)}`;
  const shipment = tms.add(awb);
  const accountId = await saveAccount(db, `key-${randomUUID()}`);
  const client = await clientForAccount(db, accountId, { limiter: noLimit, sleep: async () => {}, ...options, fetch: tms.fetch });
  const [{ id: shipmentId }] = await db.query<{ id: string }>(
    "INSERT INTO shipments (account_id, awb, customer_hash) VALUES ($1, $2, $3) RETURNING id", [accountId, awb, randomUUID()]);
  const [{ id: conversationId }] = await db.query<{ id: string }>(
    "INSERT INTO conversations (shipment_id) VALUES ($1) RETURNING id", [shipmentId]);
  const confirm = (actions: Action[], run: RunOptions = {}) =>
    confirmAndWrite(db, client, { shipmentId, conversationId, actions }, run);
  const timeline = async () =>
    (await db.query<{ type: string }>("SELECT type FROM timeline_events WHERE shipment_id = $1 ORDER BY id", [shipmentId])).map((e) => e.type);
  /** Pretends the back-off has passed, so the sweep picks the write up. */
  const makeDue = () => db.query("UPDATE outbox SET next_run_at = now() - interval '1 second' WHERE shipment_id = $1", [shipmentId]);
  return { tms, awb, shipment, accountId, client, shipmentId, conversationId, confirm, timeline, makeDue };
}

export const mon: Action = { action: "reattempt", date: "2026-12-28", slot: "evening" };
export const tue: Action = { action: "reattempt", date: "2026-12-29", slot: "evening" };
export const address: Action = { action: "address", line1: "Flat 1, New House", landmark: "Temple", pincode: "400021" };
export const prepaid: Action = { action: "payment-mode" };
export const rto: Action = { action: "rto", reason: "Customer asked" };
export const optOut: Action = { action: "opt-out" };
