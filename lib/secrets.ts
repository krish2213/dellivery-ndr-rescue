import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();
/** Compares without leaking, through timing, how much of a guess is right. */
export const sameSecret = (given: string, expected: string | undefined) => Boolean(expected) && timingSafeEqual(digest(given), digest(expected!));

export const isScheduler = (request: Request) =>
  sameSecret(request.headers.get("authorization") ?? "", process.env.CRON_SECRET ? `Bearer ${process.env.CRON_SECRET}` : undefined);

/** Part of the webhook URL, because the TMS does not sign its calls. */
export const webhookToken = () => createHmac("sha256", process.env.CRON_SECRET ?? "").update("tms-webhook").digest("hex").slice(0, 32);
