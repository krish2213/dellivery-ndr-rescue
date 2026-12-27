/** Connects the engine to the real database, TMS and AI providers. */
import { getDb } from "../db/postgres.ts";
import { keyedHash } from "../crypto.ts";
import { clientForAccount, saveAccount } from "../tms/accounts.ts";
import { TmsClient } from "../tms/client.ts";
import { postgresRateLimiter } from "../tms/rate-limiter.ts";
import { finishWrites, handleMessage, startConversation, type EngineDeps } from "./engine.ts";
import { createLlm, providersFromEnv, type Llm } from "./llm.ts";

let llm: Llm | null | undefined;

function deps(deadline: number): EngineDeps {
  const db = getDb();
  if (llm === undefined) {
    const providers = providersFromEnv();
    llm = providers.length ? createLlm(db, providers) : null;
  }
  return { db, llm, deadline, clientFor: (accountId) => clientForAccount(db, accountId) };
}

export function start(awb: string, apiKey: string, deadline: number) {
  const d = deps(deadline);
  const client = new TmsClient({ apiKey, limiter: postgresRateLimiter(d.db, keyedHash("tms-key", apiKey)) });
  return startConversation(d, { awb, client, accountId: () => saveAccount(d.db, apiKey) });
}

/** For after(): retries whatever the reply could not finish, with the same idempotency keys. */
export const finish = (conversationId: string, deadline: number) => finishWrites(deps(deadline), conversationId);

export const reply = (conversationId: string, text: string, deadline: number) => handleMessage(deps(deadline), conversationId, text);

/** The account for our own TMS key. */
export async function ownAccount(): Promise<string | null> {
  const key = process.env.TMS_API_KEY;
  return key ? saveAccount(getDb(), key) : null;
}

export { deps as engineDeps };
