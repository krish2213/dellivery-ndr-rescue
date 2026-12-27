import { after } from "next/server";
import { sendReminder } from "@/lib/agent/engine";
import { finish, reply } from "@/lib/agent/runtime";
import { getDb } from "@/lib/db/postgres";
import { isDemoCase, readDemo } from "@/lib/demo";
import { tooMany, visitorWait } from "@/lib/visitor-limit";

export const maxDuration = 300;

const error = (status: number, message: string) => Response.json({ error: message }, { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const found = UUID.test(id) ? await readDemo(getDb(), id) : null;
  return found ? Response.json(found) : error(404, "This demo case does not exist");
}

/** { text } sends a message as the customer; { action: "remind" } sends the reminder now. */
export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const db = getDb();
  if (!UUID.test(id) || !(await isDemoCase(db, id))) return error(404, "This demo case does not exist");
  const wait = await visitorWait(db, request, "demo-message", 40, 10);
  if (wait) return tooMany(wait);
  const body = await request.json().catch(() => null);
  try {
    if (body?.action === "remind") {
      if (!(await sendReminder(db, id, new Date(), true))) return error(409, "No reminder is due: it was already sent, or the customer has replied.");
    } else if (typeof body?.text === "string" && body.text.trim()) {
      const started = Date.now();
      after(() => finish(id, started + 285_000).catch((cause) => console.error("Finishing writes failed:", (cause as Error)?.name)));
      await reply(id, body.text.trim().slice(0, 500), started + 230_000);
    } else return error(400, "Write a message first");
  } catch (cause) {
    console.error("A demo message failed:", (cause as Error)?.name);
    return error(503, "Something went wrong on our side. Please try again.");
  }
  return Response.json(await readDemo(db, id));
}
