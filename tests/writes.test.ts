import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/types.ts";
import { saveDecision } from "../lib/writes/decide.ts";
import { getResult, MAX_RUNS, runShipment, sweepWrites } from "../lib/writes/execute.ts";
import type { Fault } from "./fake-tms.ts";
import { address, mon, optOut, prepaid, rto, scenario, testDb, tue } from "./helpers.ts";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

const MON = "REATTEMPT_SCHEDULED 2026-12-28 evening";
const TUE = "REATTEMPT_SCHEDULED 2026-12-29 evening";
const times = (fault: Fault, n: number) => Array<Fault>(n).fill(fault);

describe("retries", () => {
  it("books once when the response is lost 3 times", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("lost", 3);
    expect((await s.confirm([mon])).outcome).toBe("confirmed");
    expect(s.tms.writes).toHaveLength(4);
    expect(new Set(s.tms.writes.map((w) => w.key)).size).toBe(1);
    expect(s.tms.events(s.awb)).toEqual([MON]);
  });

  it.each<Fault>(["500-before", "500-after", "dropped", "garbled"])("books once after %s", async (fault) => {
    const s = await scenario(db);
    s.tms.writeFaults = [fault];
    expect((await s.confirm([mon])).outcome).toBe("confirmed");
    expect(s.tms.events(s.awb)).toEqual([MON]);
  });

  it("books once after a 429, and does not treat it as possibly saved", async () => {
    const waits: number[] = [];
    const s = await scenario(db, { sleep: async (ms) => void waits.push(ms) });
    s.tms.writeFaults = ["429"];
    s.tms.retryAfter = 7;
    const result = await s.confirm([mon]);
    expect(result.writes).toEqual([{ action: "reattempt", status: "succeeded", error: null }]);
    expect(waits).toEqual([7000]);
    expect(s.tms.events(s.awb)).toEqual([MON]);
  });
});

describe("uncertain writes never report success", () => {
  it("not saved and no answer: uncertain, then the sweep finishes it with the same key", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("500-before", 5);
    const result = await s.confirm([mon]);
    expect(result.outcome).toBe("uncertain");
    expect(result.writes[0].status).toBe("unknown");
    expect(s.tms.events(s.awb)).toEqual([]);

    await s.makeDue();
    await sweepWrites(db, async () => s.client);
    expect((await getResult(db, result.decisionId!)).outcome).toBe("confirmed");
    expect(new Set(s.tms.writes.map((w) => w.key)).size).toBe(1);
    expect(s.tms.events(s.awb)).toEqual([MON]);
  });

  it("saved but never answered: proven by reading the shipment", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("lost", 5);
    const result = await s.confirm([mon]);
    expect(result.writes[0].status).toBe("succeeded_reconciled");
    expect(result.outcome).toBe("confirmed");
  });

  it("saved, never answered, and unreadable: uncertain", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("lost", 5);
    s.tms.onRequest = () => {
      if (s.tms.writes.length === 5) s.tms.readFaults = times("500-before", 5);
    };
    expect((await s.confirm([mon])).outcome).toBe("uncertain");
  });

  it("the shipment cannot be read first: nothing is sent, not confirmed", async () => {
    const s = await scenario(db);
    s.tms.readFaults = times("500-before", 5);
    expect((await s.confirm([mon])).outcome).toBe("uncertain");
    expect(s.tms.writes).toHaveLength(0);
  });

  it("a 200 for another shipment is not success until our shipment proves it", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = ["wrong-awb"];
    s.tms.onRequest = (r) => {
      if (r.method === "GET" && s.tms.writes.length) s.shipment.next_attempt = { date: "2026-12-30", slot: "morning" };
    };
    const result = await s.confirm([mon]);
    expect(result.outcome).toBe("uncertain");
    expect(result.writes[0].error).toBe("response did not match the request");
  });

  it("an old cached 200 is not success when the shipment has since changed", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("lost", 5);
    s.tms.onRequest = () => {
      if (s.tms.writes.length === 5) s.tms.readFaults = times("500-before", 5);
    };
    const result = await s.confirm([mon]);
    s.tms.onRequest = () => {};
    s.tms.readFaults = [];
    s.shipment.next_attempt = { date: "2026-12-30", slot: "morning" }; // changed by the desk
    await runShipment(db, s.client, s.shipmentId);
    expect((await getResult(db, result.decisionId!)).outcome).toBe("uncertain");
  });

  it("the sweep stops after the last run and asks for a person", async () => {
    const s = await scenario(db, { maxTries: 1 });
    await saveDecision(db, { shipmentId: s.shipmentId, conversationId: s.conversationId, actions: [mon] });
    for (let i = 0; i < MAX_RUNS + 2; i++) {
      s.tms.writeFaults = ["500-before"];
      await s.makeDue();
      await sweepWrites(db, async () => s.client);
    }
    expect(s.tms.writes).toHaveLength(MAX_RUNS);
    expect(await s.timeline()).toContain("write_needs_ops");
  });
});

describe("changes of mind and repeats", () => {
  it("Mon, Tue, Mon ends on Mon", async () => {
    const s = await scenario(db);
    for (const day of [mon, tue, mon]) expect((await s.confirm([day])).outcome).toBe("confirmed");
    expect(s.tms.events(s.awb)).toEqual([MON, TUE, MON]);
    expect(s.shipment.next_attempt?.date).toBe("2026-12-28");
    expect(new Set(s.tms.writes.map((w) => w.key)).size).toBe(3);
  });

  it("an uncertain Mon is never retried after Tue", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("500-before", 5);
    const first = await s.confirm([mon]);
    await s.confirm([tue]);
    await s.makeDue();
    await sweepWrites(db, async () => s.client);
    expect((await getResult(db, first.decisionId!)).outcome).toBe("superseded");
    expect(s.tms.events(s.awb)).toEqual([TUE]);
  });

  it("Tue chosen while Mon is being retried: Mon stops, Tue is booked", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = ["500-before"];
    let second: ReturnType<typeof s.confirm> | undefined;
    s.tms.onRequest = async (r) => {
      if (r.method !== "POST" || second) return;
      second = s.confirm([tue]);
      while (!(await db.query("SELECT 1 FROM outbox WHERE shipment_id = $1 AND status = 'superseded'", [s.shipmentId])).length);
    };
    const first = await s.confirm([mon]);
    expect(first.outcome).toBe("superseded");
    expect((await second!).outcome).toBe("confirmed");
    expect(s.tms.events(s.awb)).toEqual([TUE]);
  });

  it("two confirmations one after the other: one write", async () => {
    const s = await scenario(db);
    await s.confirm([mon]);
    expect((await s.confirm([mon])).outcome).toBe("confirmed");
    expect(s.tms.writes).toHaveLength(1);
  });

  it("two confirmations at the same time, from two conversations: one write", async () => {
    const s = await scenario(db);
    const [{ id: other }] = await db.query<{ id: string }>("INSERT INTO conversations (shipment_id) VALUES ($1) RETURNING id", [s.shipmentId]);
    const a = saveDecision(db, { shipmentId: s.shipmentId, conversationId: s.conversationId, actions: [mon] });
    const b = saveDecision(db, { shipmentId: s.shipmentId, conversationId: other, actions: [mon] });
    expect(await a).toEqual(await b);
    await Promise.all([1, 2].map(() => runShipment(db, s.client, s.shipmentId)));
    expect(s.tms.writes).toHaveLength(1);
  });

  it("a repeated choice plus a new one keeps the first write's key", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("lost", 5);
    s.tms.onRequest = () => {
      if (s.tms.writes.length === 5) s.tms.readFaults = times("500-before", 5);
    };
    await s.confirm([prepaid]);
    s.tms.onRequest = () => {};
    s.tms.readFaults = [];
    const result = await s.confirm([prepaid, mon]);
    expect(result.outcome).toBe("confirmed");
    expect(result.writes.map((w) => w.action)).toEqual(["payment-mode", "reattempt"]);
    expect(s.tms.events(s.awb)).toEqual(["PAYMENT_LINK_SENT", MON]);
  });
});

describe("order", () => {
  it("writes address, payment mode, then re-attempt, each with its own key", async () => {
    const s = await scenario(db);
    expect((await s.confirm([mon, prepaid, address])).outcome).toBe("confirmed");
    expect(s.tms.writes.map((w) => w.action)).toEqual(["address", "payment-mode", "reattempt"]);
    expect(new Set(s.tms.writes.map((w) => w.key)).size).toBe(3);
  });

  it("does not book while the address is uncertain", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("500-before", 5);
    expect((await s.confirm([mon, address])).outcome).toBe("uncertain");
    expect(s.tms.writes.every((w) => w.action === "address")).toBe(true);
    await runShipment(db, s.client, s.shipmentId);
    expect(s.tms.events(s.awb)).toEqual(["ADDRESS_UPDATED", MON]);
  });

  it("cancels the booking when the address is refused", async () => {
    const s = await scenario(db);
    const result = await s.confirm([mon, { ...address, pincode: "999999" } as typeof address]);
    expect(result.outcome).toBe("rejected");
    expect(result.writes.map((w) => w.status)).toEqual(["failed", "cancelled"]);
    expect(s.tms.events(s.awb)).toEqual([]);
  });
});

describe("after RTO and opt-out", () => {
  it("blocks a re-attempt after our RTO, even an uncertain one", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("500-before", 5);
    expect((await s.confirm([rto])).outcome).toBe("uncertain");
    expect(await s.confirm([mon])).toMatchObject({ outcome: "blocked", blockedBy: "rto" });
    await runShipment(db, s.client, s.shipmentId);
    expect(await s.confirm([mon])).toMatchObject({ outcome: "blocked", blockedBy: "rto" });
    expect(s.tms.events(s.awb)).toEqual(["RTO_CONFIRMED"]);
  });

  it("blocks a re-attempt after an RTO made directly in the TMS", async () => {
    const s = await scenario(db);
    s.shipment.status = "RTO_CONFIRMED";
    expect((await s.confirm([mon])).outcome).toBe("blocked");
    expect(s.tms.writes).toHaveLength(0);
  });

  it("an RTO replaces an uncertain booking", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("500-before", 5);
    await s.confirm([mon]);
    expect((await s.confirm([rto])).outcome).toBe("confirmed");
    await s.makeDue();
    await sweepWrites(db, async () => s.client);
    expect(s.tms.events(s.awb)).toEqual(["RTO_CONFIRMED"]);
  });

  it("opt-out cancels unfinished writes, takes effect here at once, and blocks later ones", async () => {
    const s = await scenario(db);
    s.tms.writeFaults = times("500-before", 10);
    await s.confirm([mon]);
    expect((await s.confirm([optOut])).outcome).toBe("uncertain");
    expect(await s.confirm([mon])).toMatchObject({ outcome: "blocked", blockedBy: "opt_out" });
    await runShipment(db, s.client, s.shipmentId);
    expect(s.tms.events(s.awb)).toEqual(["CUSTOMER_OPTED_OUT"]);
    expect(await db.query("SELECT 1 FROM opt_outs WHERE shipment_id = $1", [s.shipmentId])).toHaveLength(1);
  });

  it("treats OPTED_OUT from the TMS as final", async () => {
    const s = await scenario(db);
    s.tms.onRequest = (r) => {
      if (r.method === "POST") s.shipment.opted_out = true;
    };
    expect((await s.confirm([mon])).outcome).toBe("blocked");
  });
});

describe("records", () => {
  it("the timeline is append-only and holds no address", async () => {
    const s = await scenario(db);
    await s.confirm([address]);
    expect(await s.timeline()).toEqual(["decision_saved", "write_attempt", "write_succeeded"]);
    for (const sql of ["UPDATE timeline_events SET type = 'x'", "DELETE FROM timeline_events", "TRUNCATE timeline_events"]) {
      await expect(db.query(sql)).rejects.toThrow("append-only");
    }
    expect(JSON.stringify(await db.query("SELECT * FROM timeline_events"))).not.toMatch(/New House|400021/);
  });

  it("the decision and key are saved before the first request", async () => {
    const s = await scenario(db);
    let saved: unknown[] = [];
    s.tms.onRequest = async () => {
      if (s.tms.requests.length === 1) saved = await db.query("SELECT idem_key FROM outbox WHERE shipment_id = $1", [s.shipmentId]);
    };
    await s.confirm([mon]);
    expect(saved).toEqual([{ idem_key: s.tms.writes[0].key }]);
  });

  it("a crash while sending is recovered without a second booking", async () => {
    const s = await scenario(db);
    await saveDecision(db, { shipmentId: s.shipmentId, actions: [mon] });
    await db.query("UPDATE outbox SET status = 'sending', attempts = 1 WHERE shipment_id = $1", [s.shipmentId]);
    s.shipment.status = "REATTEMPT_SCHEDULED";
    s.shipment.next_attempt = { date: "2026-12-28", slot: "evening" };
    await s.makeDue();
    await sweepWrites(db, async () => s.client);
    expect(s.tms.writes).toHaveLength(0);
    expect(await s.timeline()).toContain("write_succeeded_reconciled");
  });
});
