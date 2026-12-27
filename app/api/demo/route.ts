import { StartError } from "@/lib/agent/engine";
import { engineDeps, ownAccount } from "@/lib/agent/runtime";
import { LANGUAGES } from "@/lib/agent/types";
import { getDb } from "@/lib/db/postgres";
import { readDemo, startDemo } from "@/lib/demo";
import { SCENARIOS } from "@/lib/demo-options";
import { tooMany, visitorWait } from "@/lib/visitor-limit";

export const maxDuration = 90;

const error = (status: number, message: string) => Response.json({ error: message }, { status });

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const scenario = SCENARIOS.find((s) => s.id === body?.scenario)?.id;
  const language = LANGUAGES.find((l) => l === body?.language);
  if (!scenario || !language) return error(400, "Choose a scenario and a language");
  const db = getDb();
  // The second limit protects the TMS key, which live conversations share.
  const wait = (await visitorWait(db, request, "demo-start", 8, 10)) || (await visitorWait(db, null, "demo-start", 6, 1));
  if (wait) return tooMany(wait);
  try {
    const account = await ownAccount();
    if (!account) return error(503, "The demo is not set up on this server.");
    const id = await startDemo(engineDeps(Date.now() + 60_000), account, scenario, language);
    return Response.json(await readDemo(db, id));
  } catch (cause) {
    if (cause instanceof StartError) return error(503, cause.message);
    console.error("Starting a demo failed:", (cause as Error)?.name);
    return error(503, "The demo could not start. Please try again.");
  }
}
