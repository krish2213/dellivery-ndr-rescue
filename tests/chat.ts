import { randomUUID } from "node:crypto";
import type { Db } from "../lib/db/types.ts";
import { finishWrites, handleMessage, startConversation, type EngineDeps } from "../lib/agent/engine.ts";
import type { Llm } from "../lib/agent/llm.ts";
import type { Draft } from "../lib/agent/types.ts";
import { clientForAccount, saveAccount } from "../lib/tms/accounts.ts";
import { FakeTms } from "./fake-tms.ts";
import { noLimit } from "./helpers.ts";

/** Tuesday 29 Dec 2026, 08:00 IST: +1 to +3 are Wednesday to Friday, so no Sunday is in range. */
export const TUESDAY = new Date("2026-12-29T02:30:00Z");

export type ChatOptions = {
  now?: Date; language?: string | null; reason?: string; remark?: string; city?: string; pincode?: string;
  llm?: Llm | null; attempt?: number; awb?: string; phone?: string; name?: string; accountId?: string; range?: [string, string];
};

export async function openChat(db: Db, options: ChatOptions = {}) {
  const now = options.now ?? TUESDAY;
  const day = (n: number) => new Date(now.getTime() + (330 + n * 1440) * 60_000).toISOString().slice(0, 10);
  const tms = new FakeTms(options.range ?? [day(0), day(3)]);
  const awb = options.awb ?? `AWB${randomUUID().slice(0, 8)}`;
  const address = { line1: "204, Old Street", city: options.city ?? "Mumbai", pincode: options.pincode ?? "400013" };
  const shipment = tms.add(awb);
  shipment.address = { ...address };
  tms.ndrs.push({
    ndr_id: `NDR-${awb}`, awb, brand: "Plum", reason_code: options.reason ?? "CUSTOMER_NOT_REACHABLE",
    courier_remark: options.remark ?? "Phone switched off, no answer at door", attempt_no: options.attempt ?? 1, attempted_at: now.toISOString(),
    payment_mode: "COD", cod_amount: 749, address, items: [{ name: "Kurta" }],
    customer: { name: options.name ?? "Kavya Sharma", phone: options.phone ?? `9${Math.floor(1e8 + Math.random() * 9e8)}`, preferred_language: options.language === undefined ? "en" : options.language },
  });
  const accountId = options.accountId ?? (await saveAccount(db, `key-${randomUUID()}`));
  const clientFor = (id: string) => clientForAccount(db, id, { fetch: tms.fetch, limiter: noLimit, sleep: async () => {} });
  const deps: EngineDeps = { db, llm: options.llm ?? null, now: () => now, clientFor };
  const started = await startConversation(deps, { awb, client: await clientFor(accountId), accountId: async () => accountId });
  const id = started.conversationId;
  return {
    deps, finish: () => finishWrites(deps, id),
    id, awb, tms, shipment, accountId, day, opener: started.messages,
    say: async (text: string) => (await handleMessage(deps, id, text))!,
    all: async (...texts: string[]) => {
      let last: string[] = [];
      for (const text of texts) last = (await handleMessage(deps, id, text))!;
      return last.join(" ");
    },
    /** What was written, e.g. ["REATTEMPT_SCHEDULED 2026-12-30 evening"]. */
    events: () => tms.events(awb),
    row: async () => (await db.query<{ state: string; language: string; attention_reason: string | null; draft: Draft }>("SELECT * FROM conversations WHERE id = $1", [id]))[0],
  };
}
