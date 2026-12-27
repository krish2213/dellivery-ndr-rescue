import { decrypt, encrypt, keyedHash } from "../crypto.ts";
import type { Db } from "../db/types.ts";
import { TmsClient, type TmsClientOptions } from "./client.ts";
import { postgresRateLimiter } from "./rate-limiter.ts";

/** Stores the API key encrypted and returns the account ID. The same key always gives the same account. */
export async function saveAccount(db: Db, apiKey: string): Promise<string> {
  const [row] = await db.query<{ id: string }>(
    `INSERT INTO tms_accounts (key_hash, key_enc) VALUES ($1, $2)
     ON CONFLICT (key_hash) DO UPDATE SET key_hash = excluded.key_hash RETURNING id`,
    [keyedHash("tms-key", apiKey), encrypt(apiKey)],
  );
  return row.id;
}

export async function clientForAccount(db: Db, accountId: string, options: Partial<TmsClientOptions> = {}): Promise<TmsClient> {
  const [row] = await db.query<{ key_hash: string; key_enc: string }>("SELECT key_hash, key_enc FROM tms_accounts WHERE id = $1", [accountId]);
  if (!row) throw new Error("Unknown TMS account");
  return new TmsClient({ apiKey: decrypt(row.key_enc), limiter: postgresRateLimiter(db, row.key_hash), ...options });
}
