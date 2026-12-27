/** Points our TMS tenant's webhook at a deployment: npm run webhook:register -- https://your-app.vercel.app */
import { TMS_BASE_URL } from "../lib/tms/client.ts";
import { webhookToken } from "../lib/secrets.ts";

const site = process.argv[2]?.replace(/\/$/, "");
if (!site || !process.env.TMS_API_KEY || !process.env.CRON_SECRET) throw new Error("Needs a site URL, TMS_API_KEY and CRON_SECRET");
for (let attempt = 1; attempt <= 5; attempt++) {
  const res = await fetch(`${TMS_BASE_URL}/v1/webhooks`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.TMS_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ url: `${site}/api/webhooks/tms/${webhookToken()}` }),
  });
  console.log(`Registering the webhook: ${res.status}`);
  if (res.ok) break;
}
