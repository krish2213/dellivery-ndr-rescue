import pg from "pg";
import type { Db, Row, Tx } from "./types.ts";

/** pg already treats sslmode=require as verify-full; naming it avoids a deprecation warning. */
function withVerifiedTls(url: string): string {
  const parsed = new URL(url);
  if (parsed.searchParams.get("sslmode") === "require") parsed.searchParams.set("sslmode", "verify-full");
  return parsed.toString();
}

export function createPool(url: string, max = 5): pg.Pool {
  const pool = new pg.Pool({
    connectionString: withVerifiedTls(url),
    max,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 10_000,
  });
  // Without a listener, an idle connection closed by the server would crash the process.
  pool.on("error", (error) => console.error("Idle database connection closed:", error.message));
  return pool;
}

export function fromPool(pool: pg.Pool): Db {
  return {
    async query<T = Row>(sql: string, params?: unknown[]) {
      return (await pool.query(sql, params)).rows as T[];
    },
    async tx<T>(fn: (tx: Tx) => Promise<T>) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query("BEGIN");
        const result = await fn({
          query: async <R = Row>(sql: string, params?: unknown[]) => (await client.query(sql, params)).rows as R[],
          exec: async (sql) => void (await client.query(sql)),
        });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch((rollbackError: Error) => {
          broken = rollbackError;
        });
        throw error;
      } finally {
        client.release(broken);
      }
    },
  };
}

const globalForDb = globalThis as unknown as { appDb?: Db };

/** The app's shared database, created on first use. */
export function getDb(): Db {
  if (!globalForDb.appDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalForDb.appDb = fromPool(createPool(url));
  }
  return globalForDb.appDb;
}
