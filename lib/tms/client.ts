import type { Lane, RateLimiter } from "./rate-limiter.ts";

export const TMS_BASE_URL = "https://d2fx6o52qv8n2b.cloudfront.net";

/**
 * maybeSaved: an attempt of this request timed out, was cut off or returned 5xx, so the TMS may have
 * saved it even though we never saw a success.
 */
export type TmsResult =
  | { kind: "ok"; body: unknown; maybeSaved: boolean }
  | { kind: "rejected"; status: number; code: string; maybeSaved: boolean }
  | { kind: "no_answer"; reason: string; retryAfterMs: number; maybeSaved: boolean };

export type RequestOptions = {
  body?: unknown;
  idempotencyKey?: string;
  lane?: Lane;
  /** Epoch ms. No attempt starts after it, and a running attempt is cut off at it. */
  deadline?: number;
  /** Called just before each attempt. Return false to stop without sending. */
  beforeAttempt?: () => Promise<boolean>;
  /** Called after each attempt, with a status code or a short reason. Never customer data. */
  afterAttempt?: (result: string) => Promise<void>;
};

export type TmsClientOptions = {
  apiKey: string;
  limiter: RateLimiter;
  baseUrl?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  timeoutMs?: number;
  maxTries?: number;
};

const DEFAULT_RETRY_AFTER_MS = 60_000;

function retryAfterMs(header: string | null): number {
  if (!header) return DEFAULT_RETRY_AFTER_MS;
  const ms = /^\d+$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 1000), 10 * 60_000) : DEFAULT_RETRY_AFTER_MS;
}

function errorCode(text: string): string {
  try {
    const code = JSON.parse(text)?.error?.code;
    if (typeof code === "string") return code.slice(0, 60);
  } catch {
    // Not JSON.
  }
  return "UNKNOWN";
}

export class TmsClient {
  private readonly o: Required<TmsClientOptions>;

  constructor(options: TmsClientOptions) {
    this.o = {
      baseUrl: TMS_BASE_URL,
      fetch: (...args) => fetch(...args),
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
      random: Math.random,
      timeoutMs: 8_000,
      maxTries: 5,
      ...options,
    };
  }

  getShipment(awb: string, opts: RequestOptions = {}): Promise<TmsResult> {
    return this.request("GET", `/v1/shipments/${encodeURIComponent(awb)}`, opts);
  }

  /** The key is required: without one, the TMS books twice when a retry follows a lost response. */
  write(awb: string, action: string, body: unknown, opts: RequestOptions & { idempotencyKey: string }): Promise<TmsResult> {
    return this.request("POST", `/v1/shipments/${encodeURIComponent(awb)}/${action}`, { ...opts, body });
  }

  async request(method: "GET" | "POST", path: string, opts: RequestOptions = {}): Promise<TmsResult> {
    if (method === "POST" && !opts.idempotencyKey) throw new Error("TMS writes need an idempotency key");
    const deadline = opts.deadline ?? Date.now() + 25_000;
    let maybeSaved = false;
    let reason = "no attempt was made";
    let wait = 0;

    for (let attempt = 1; attempt <= this.o.maxTries; attempt++) {
      // Wait first: back-off or Retry-After, then our own rate limit.
      for (;;) {
        if (Date.now() + wait >= deadline) return { kind: "no_answer", reason, retryAfterMs: wait, maybeSaved };
        if (wait > 0) await this.o.sleep(wait);
        wait = await this.o.limiter.take(opts.lane ?? "live");
        if (wait === 0) break;
        if (attempt === 1) reason = "rate limit";
      }
      if (opts.beforeAttempt && !(await opts.beforeAttempt())) {
        return { kind: "no_answer", reason: "stopped", retryAfterMs: 0, maybeSaved };
      }

      let res: Response;
      let text: string;
      try {
        const headers: Record<string, string> = { authorization: `Bearer ${this.o.apiKey}` };
        if (opts.body !== undefined) headers["content-type"] = "application/json";
        if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;
        res = await this.o.fetch(this.o.baseUrl + path, {
          method,
          headers,
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(Math.max(1, Math.min(this.o.timeoutMs, deadline - Date.now()))),
        });
        text = await res.text();
      } catch (error) {
        reason = (error as Error)?.name === "TimeoutError" ? "timeout" : "connection lost";
        maybeSaved = true;
        await opts.afterAttempt?.(reason);
        wait = this.backoff(attempt);
        continue;
      }

      if (res.status === 429) {
        reason = "429";
        await opts.afterAttempt?.(reason);
        wait = retryAfterMs(res.headers.get("retry-after"));
        await this.o.limiter.block(wait);
        continue;
      }
      if (res.ok) {
        try {
          const body: unknown = JSON.parse(text);
          await opts.afterAttempt?.(String(res.status));
          return { kind: "ok", body, maybeSaved };
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          reason = "unreadable response";
        }
      } else if (res.status < 500) {
        const code = errorCode(text);
        await opts.afterAttempt?.(`${res.status} ${code}`);
        return { kind: "rejected", status: res.status, code, maybeSaved };
      } else {
        reason = String(res.status);
      }
      maybeSaved = true;
      await opts.afterAttempt?.(reason);
      wait = this.backoff(attempt);
    }
    return { kind: "no_answer", reason, retryAfterMs: wait, maybeSaved };
  }

  /** 300 ms, 600 ms, 1.2 s … with half of it random. */
  private backoff(attempt: number): number {
    const full = Math.min(300 * 2 ** (attempt - 1), 5_000);
    return Math.round(full / 2 + (full / 2) * this.o.random());
  }
}
