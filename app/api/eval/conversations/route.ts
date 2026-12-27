import { StartError } from "@/lib/agent/engine";
import { start } from "@/lib/agent/runtime";

export const maxDuration = 300;

const error = (status: number, message: string) => Response.json({ error: message }, { status });

export async function POST(request: Request) {
  if (process.env.EVAL_HOOKS_ENABLED !== "true") return error(404, "Not found");
  const body = await request.json().catch(() => null);
  const awb = typeof body?.awb === "string" ? body.awb.trim() : "";
  const key = typeof body?.tms_api_key === "string" ? body.tms_api_key.trim() : "";
  // A header value cannot hold spaces or line breaks.
  if (!/^[\w.-]{1,64}$/.test(awb) || !/^[\x21-\x7e]{1,512}$/.test(key)) return error(400, "awb and tms_api_key are required");
  try {
    const { conversationId, messages } = await start(awb, key, Date.now() + 80_000);
    return Response.json({ conversation_id: conversationId, messages: messages.map((text) => ({ text })) });
  } catch (cause) {
    if (cause instanceof StartError) return error(cause.status, cause.message);
    console.error("Starting a conversation failed:", (cause as Error)?.name); // the message could hold customer data
    return error(503, "Temporarily unavailable. Please try again.");
  }
}
