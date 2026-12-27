import type { Queryable } from "../db/types.ts";

/** Live conversations go first; polling must leave room for them. */
export type Lane = "live" | "poll";

export interface RateLimiter {
  /** 0 = send now (the request is counted). Otherwise the milliseconds to wait before asking again. */
  take(lane: Lane): Promise<number>;
  /** Stops every lane after a 429. */
  block(ms: number): Promise<void>;
}

// The TMS allows 30 per minute. Two are kept spare for network delay between our count and theirs.
export const LANE_LIMITS: Record<Lane, number> = { live: 28, poll: 18 };

export function postgresRateLimiter(db: Queryable, keyHash: string, windowMs = 60_000, limits = LANE_LIMITS): RateLimiter {
  return {
    async take(lane) {
      const [row] = await db.query<{ wait: number }>("SELECT take_tms_slot($1, $2, $3) AS wait", [keyHash, limits[lane], windowMs]);
      return row.wait;
    },
    async block(ms) {
      await db.query(
        `INSERT INTO rate_buckets (key_hash, blocked_until) VALUES ($1, clock_timestamp() + $2::int * interval '1 millisecond')
         ON CONFLICT (key_hash) DO UPDATE SET blocked_until = greatest(rate_buckets.blocked_until, excluded.blocked_until)`,
        [keyHash, Math.ceil(ms)],
      );
    },
  };
}
