import { engineDeps, ownAccount } from "@/lib/agent/runtime";
import { runJobs } from "@/lib/jobs";
import { isScheduler } from "@/lib/secrets";

export const maxDuration = 300;

/** Called every 15 minutes by Vercel Schedules (vercel.json) with "Authorization: Bearer <CRON_SECRET>". */
async function tick(request: Request) {
  if (!isScheduler(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return Response.json(await runJobs(engineDeps(Date.now() + 240_000), await ownAccount()));
  } catch (error) {
    console.error("The scheduled job failed:", (error as Error)?.name);
    return Response.json({ error: "Job failed" }, { status: 500 });
  }
}

export { tick as GET, tick as POST };
