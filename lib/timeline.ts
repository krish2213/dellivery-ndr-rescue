import type { Queryable } from "./db/types.ts";

export type TimelineEvent = {
  shipmentId: string;
  type: string;
  conversationId?: string | null;
  decisionId?: string | null;
  /** Never put names, phones or addresses here. */
  detail?: Record<string, unknown>;
};

export async function addTimeline(db: Queryable, event: TimelineEvent): Promise<void> {
  await db.query(
    `INSERT INTO timeline_events (shipment_id, conversation_id, decision_id, type, detail)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [event.shipmentId, event.conversationId ?? null, event.decisionId ?? null, event.type, JSON.stringify(event.detail ?? {})],
  );
}
