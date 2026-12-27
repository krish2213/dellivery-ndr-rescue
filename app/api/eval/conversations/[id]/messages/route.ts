import { after } from "next/server";
import { finish, reply } from "@/lib/agent/runtime";

export const maxDuration = 300;

const error = (status: number, message: string) => Response.json({ error: message }, { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (process.env.EVAL_HOOKS_ENABLED !== "true") return error(404, "Not found");
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.text !== "string" || !body.text.trim()) return error(400, "text is required");
  if (!UUID.test(id)) return error(404, "Unknown conversation");
  const started = Date.now();
  after(() => finish(id, started + 285_000).catch((cause) => console.error("Finishing writes failed:", (cause as Error)?.name)));
  try {
    const messages = await reply(id, body.text.trim().slice(0, 2000), started + 230_000);
    if (!messages) return error(404, "Unknown conversation");
    return Response.json({ messages: messages.map((text) => ({ text })) });
  } catch (cause) {
    console.error("Handling a message failed:", (cause as Error)?.name);
    // Never claim success and never fail the chat: the customer gets a hand-off.
    return Response.json({ messages: [{ text: "Sorry, something went wrong on our side. Our team will contact you." }] });
  }
}
