import { after } from "next/server";
import { engineDeps, ownAccount } from "@/lib/agent/runtime";
import { getDb } from "@/lib/db/postgres";
import { awbIn, shapeOf, takeInByAwb } from "@/lib/jobs";
import { sameSecret, webhookToken } from "@/lib/secrets";

export const maxDuration = 300;

/** Receives ndr.created. Answers at once, then works; if anything is lost, the poll finds the NDR. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!process.env.CRON_SECRET || !sameSecret((await params).token, webhookToken())) return Response.json({ error: "Not found" }, { status: 404 });
  const body: unknown = await request.json().catch(() => null);
  const awb = awbIn(body);
  const headers = [...request.headers.keys()].filter((name) => !name.startsWith("x-vercel") && !name.startsWith("x-forwarded"));
  after(async () => {
    try {
      await getDb().query("INSERT INTO webhook_log (shape) VALUES ($1::jsonb)", [JSON.stringify({ headers, body: shapeOf(body) })]);
      if (!awb) return;
      // The demo page opens its own conversation right after creating an NDR. Give it time to be first.
      await new Promise((done) => setTimeout(done, 15_000));
      const account = await ownAccount();
      if (account) await takeInByAwb(engineDeps(Date.now() + 200_000), account, awb);
    } catch (error) {
      console.error("Webhook intake failed:", (error as Error)?.name);
    }
  });
  return Response.json({ received: true }, { status: awb ? 202 : 400 });
}
