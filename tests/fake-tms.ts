import type { TmsShipment } from "../lib/writes/actions.ts";

/**
 * What to do with the next request of a kind:
 * lost          save, then drop the connection        500-after   save, then return 500
 * 500-before    return 500 without saving             429         refuse, with Retry-After
 * dropped       never arrives                         garbled     save, then answer 200 with non-JSON
 * wrong-awb     save, then answer with another shipment
 */
export type Fault = "lost" | "500-before" | "500-after" | "429" | "dropped" | "garbled" | "wrong-awb";
export type Request = { method: string; path: string; action: string | null; key: string | null; body: Record<string, string> };

type Stored = TmsShipment & { timeline: { event: string; detail: string }[] };

const UNSERVICEABLE = ["999999", "302001", "781001"];

/** An in-memory TMS that behaves as recorded in docs/tms-findings.md. */
export class FakeTms {
  shipments = new Map<string, Stored>();
  ndrs: Record<string, unknown>[] = [];
  /** The whole feed, for paging. */
  feed: Record<string, unknown>[] = [];
  requests: Request[] = [];
  writeFaults: Fault[] = [];
  readFaults: Fault[] = [];
  retryAfter = 1;
  /** Runs before each request is handled. */
  onRequest: (request: Request) => Promise<void> | void = () => {};
  private keys = new Map<string, unknown>();
  private range: [string, string];

  constructor(range: [string, string] = ["2026-12-28", "2026-12-31"]) {
    this.range = range;
  }

  add(awb: string): Stored {
    const shipment: Stored = {
      awb, status: "NDR", payment_mode: "COD", payment_link: null, opted_out: false, next_attempt: null,
      address: { line1: "1, Old Street", city: "Mumbai", pincode: "400013" }, timeline: [],
    };
    this.shipments.set(awb, shipment);
    return shipment;
  }

  events(awb: string): string[] {
    return this.shipments.get(awb)!.timeline.map((e) => (e.detail ? `${e.event} ${e.detail}` : e.event));
  }
  get writes(): Request[] {
    return this.requests.filter((r) => r.method === "POST");
  }

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = init?.method ?? "GET";
    const [, awb, action = null] = /^\/v1\/shipments\/([^/]+)(?:\/(.+))?$/.exec(path) ?? [];
    const request: Request = {
      method, path, action,
      key: new Headers(init?.headers).get("idempotency-key"),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    };
    this.requests.push(request);
    await this.onRequest(request);

    const fault = (method === "POST" ? this.writeFaults : this.readFaults).shift();
    if (fault === "dropped") throw new TypeError("fetch failed");
    if (fault === "429") return json(429, { error: { code: "RATE_LIMITED" } }, { "retry-after": String(this.retryAfter) });
    if (fault === "500-before") return json(500, { error: { code: "INTERNAL" } });
    const response =
      method === "POST" ? this.write(awb, action!, request)
      : path === "/v1/ndr" && url.searchParams.has("page") ? this.page(Number(url.searchParams.get("page")))
      : path === "/v1/ndr" ? json(200, { data: this.ndrs.filter((e) => e.awb === url.searchParams.get("awb")), next_page: null })
      : path.startsWith("/v1/pincodes/") ? json(200, { valid: true, serviceable: !UNSERVICEABLE.includes(path.slice(-6)) })
      : this.read(awb);
    if (fault === "lost") throw new TypeError("fetch failed");
    if (fault === "500-after") return json(500, { error: { code: "INTERNAL" } });
    if (fault === "garbled") return new Response("<html>", { status: 200 });
    if (fault === "wrong-awb") return json(200, { ...(await response.json()), awb: "OTHER" });
    return response;
  };

  private page(page: number): Response {
    return json(200, { data: this.feed.slice((page - 1) * 50, page * 50), page, next_page: page * 50 < this.feed.length ? page + 1 : null });
  }

  private read(awb: string): Response {
    const s = this.shipments.get(awb);
    return s ? json(200, s) : json(404, { error: { code: "NOT_FOUND" } });
  }

  private write(awb: string, action: string, { key, body }: Request): Response {
    // A known key returns the first response, whatever it is sent with.
    if (key && this.keys.has(key)) return json(200, this.keys.get(key));
    const s = this.shipments.get(awb);
    if (!s) return json(404, { error: { code: "NOT_FOUND" } });
    const refuse = (status: number, code: string) => json(status, { error: { code } });
    const log = (event: string, detail = "") => s.timeline.push({ event, detail });
    if (s.opted_out && action !== "opt-out") return refuse(409, "OPTED_OUT");
    switch (action) {
      case "reattempt":
        if (body.date < this.range[0] || body.date > this.range[1]) return refuse(422, "BAD_DATE");
        s.status = "REATTEMPT_SCHEDULED";
        s.next_attempt = { date: body.date, slot: body.slot };
        log("REATTEMPT_SCHEDULED", `${body.date} ${body.slot}`);
        break;
      case "address":
        if (UNSERVICEABLE.includes(body.pincode)) return refuse(422, "NOT_SERVICEABLE");
        s.address = { line1: body.line1, landmark: body.landmark ?? null, city: body.city ?? s.address?.city, pincode: body.pincode };
        log("ADDRESS_UPDATED");
        break;
      case "payment-mode":
        s.payment_mode = "PREPAID_PENDING";
        s.payment_link = `https://pay.example/${awb}`;
        log("PAYMENT_LINK_SENT");
        break;
      case "rto":
        s.status = "RTO_CONFIRMED";
        log("RTO_CONFIRMED");
        break;
      case "opt-out":
        s.opted_out = true;
        log("CUSTOMER_OPTED_OUT");
        break;
    }
    const response = structuredClone({ ...s, timeline: undefined });
    if (key) this.keys.set(key, response);
    return json(200, response);
  }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
