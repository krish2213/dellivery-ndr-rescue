import { keyedHash } from "./crypto.ts";
import type { Db } from "./db/types.ts";

/** Counts one use of `name` by this visitor. Returns 0 if allowed, otherwise the seconds to wait. The address is stored only as a keyed hash. */
export async function visitorWait(db: Db, request: Request | null, name: string, limit: number, minutes: number): Promise<number> {
  const visitor = request ? (request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "local") : "everyone";
  const [row] = await db.query<{ wait: number }>("SELECT take_tms_slot($1, $2, $3) AS wait", [keyedHash("visitor", `${name}:${visitor}`), limit, minutes * 60_000]);
  return Math.ceil(row.wait / 1000);
}

export const tooMany = (seconds: number) =>
  Response.json({ error: `Too many tries. Please wait ${seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`}.` }, { status: 429, headers: { "retry-after": String(seconds) } });
