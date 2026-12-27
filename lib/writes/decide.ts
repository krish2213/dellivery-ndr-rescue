import { randomUUID } from "node:crypto";
import type { Db } from "../db/types.ts";
import { addTimeline } from "../timeline.ts";
import { toPayload, type Action } from "./actions.ts";

export type DecisionInput = {
  shipmentId: string;
  actions: Action[];
  conversationId?: string;
  messageId?: string;
  source?: "customer" | "ops";
  /** Extracted fields and the rule used, for the Decision Receipt. */
  evidence?: Record<string, unknown>;
};

export type SavedDecision =
  | { saved: true; decisionId: string }
  | { saved: false; blockedBy: "rto" | "opt_out" };

/**
 * Saves one confirmed choice with its writes and their idempotency keys. Makes no network call.
 * - The same choice while its write is unfinished ("yes", "haan ji") joins that write.
 * - A new choice replaces unfinished writes of the same action, so they are never retried over it.
 * - After an RTO nothing but an opt-out is accepted; after an opt-out, nothing.
 */
export async function saveDecision(db: Db, input: DecisionInput): Promise<SavedDecision> {
  const names = input.actions.map((a) => a.action);
  const final = names.find((name) => name === "rto" || name === "opt-out");
  if (!names.length || new Set(names).size !== names.length) throw new Error("A decision needs distinct actions");
  if (final && names.length > 1) throw new Error(`${final} cannot be combined with other actions`);
  const wanted = input.actions.map((a) => ({ action: a.action, payload: toPayload(a) }));

  return db.tx(async (tx) => {
    // The row lock makes decisions on one shipment happen one at a time, across conversations.
    const [shipment] = await tx.query<{ status: string; opted_out: boolean; account_id: string; customer_hash: string }>(
      "SELECT status, opted_out, account_id, customer_hash FROM shipments WHERE id = $1 FOR UPDATE",
      [input.shipmentId],
    );
    if (!shipment) throw new Error("Unknown shipment");
    const context = { shipmentId: input.shipmentId, conversationId: input.conversationId };

    const [rto] = await tx.query(
      `SELECT 1 FROM outbox WHERE shipment_id = $1 AND action = 'rto'
       AND status NOT IN ('failed','blocked','superseded','cancelled') LIMIT 1`,
      [input.shipmentId],
    );
    const blockedBy =
      final === "opt-out" ? null
      : shipment.opted_out ? "opt_out" as const
      : final !== "rto" && (rto || shipment.status === "RTO_CONFIRMED") ? "rto" as const
      : null;
    if (blockedBy) {
      await addTimeline(tx, { ...context, type: "decision_blocked", detail: { actions: names, blockedBy } });
      return { saved: false, blockedBy };
    }

    const live = await tx.query<{ id: string; decision_id: string; action: string; same: boolean }>(
      `SELECT o.id, o.decision_id, o.action, coalesce(o.payload - 'note' = w.payload - 'note', false) AS same
       FROM outbox o LEFT JOIN jsonb_to_recordset($2::jsonb) AS w(action text, payload jsonb) ON w.action = o.action
       WHERE o.shipment_id = $1 AND o.status IN ('pending','sending','unknown')`,
      [input.shipmentId, JSON.stringify(wanted)],
    );
    const joined = live.filter((row) => row.same);
    const added = wanted.filter((w) => !joined.some((row) => row.action === w.action));
    const replaced = live.filter((row) => !row.same && (final || names.some((name) => name === row.action)));

    if (replaced.length) {
      await tx.query("UPDATE outbox SET status = 'superseded', finished_at = now() WHERE id = ANY($1::uuid[])", [replaced.map((r) => r.id)]);
      await addTimeline(tx, { ...context, type: "writes_superseded", detail: { actions: replaced.map((r) => r.action), by: names } });
    }
    if (final === "opt-out") {
      // Takes effect here at once, whatever happens to the TMS call.
      await tx.query("UPDATE shipments SET opted_out = true WHERE id = $1", [input.shipmentId]);
      await tx.query("INSERT INTO opt_outs (account_id, customer_hash, shipment_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [
        shipment.account_id, shipment.customer_hash, input.shipmentId,
      ]);
    }
    if (!added.length && new Set(joined.map((row) => row.decision_id)).size === 1) {
      const decisionId = joined[0].decision_id;
      await addTimeline(tx, { ...context, decisionId, type: "decision_repeated", detail: { actions: names } });
      return { saved: true, decisionId };
    }

    const decisionId = randomUUID();
    await tx.query(
      `INSERT INTO decisions (id, shipment_id, conversation_id, message_id, source, evidence, joined_outbox_ids)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::uuid[])`,
      [decisionId, input.shipmentId, input.conversationId ?? null, input.messageId ?? null, input.source ?? "customer",
        JSON.stringify(input.evidence ?? {}), joined.map((row) => row.id)],
    );
    for (const { action, payload } of added) {
      await tx.query("INSERT INTO outbox (decision_id, shipment_id, action, payload, idem_key) VALUES ($1, $2, $3, $4::jsonb, $5)", [
        decisionId, input.shipmentId, action, JSON.stringify(payload), `dec_${decisionId}_${action}`,
      ]);
    }
    await addTimeline(tx, { ...context, decisionId, type: "decision_saved", detail: { actions: names, source: input.source ?? "customer" } });
    return { saved: true, decisionId };
  });
}
