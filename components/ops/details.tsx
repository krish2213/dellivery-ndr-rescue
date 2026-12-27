"use client";
import { EyeOff, FileCheck2, Gavel, MessageSquare, UserRound, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { AiCall, CaseDetail, Receipt, Write } from "@/lib/console";
import { ACTIONS, describeEvent, intentList, REASONS, showDate, showDay, showDayTime, showIssue, showMasked, showTime, showTms, sourceName, WRITE_STATUS, type Stage } from "@/lib/view";
import { Badge, Empty, Row, Tabs, ToneIcon } from "../ui";

type Tab = "timeline" | "receipt" | "ai";
export const STAGE_ICONS: Record<Stage, LucideIcon> = { case: MessageSquare, understood: EyeOff, decided: Gavel, written: FileCheck2, ops: UserRound };

export function Details({ detail }: { detail: CaseDetail }) {
  const [tab, setTab] = useState<Tab>("timeline");
  const next = detail.next_attempt;
  return (
    <>
      <dl className="shrink-0 border-b border-line px-4 py-2 text-sm">
        <Row label="Order">{[detail.brand, detail.item].filter(Boolean).join(", ") || "Unknown"}</Row>
        <Row label="Payment">{detail.cod_amount === null ? "" : `₹${detail.cod_amount} · `}{detail.payment_mode ?? "Unknown"}</Row>
        <Row label="Failed because">{REASONS[detail.reason_code] ?? detail.reason_code}{detail.attempt_no ? `, attempt ${detail.attempt_no}` : ""}</Row>
        <Row label="TMS status">{detail.status}{next && detail.status === "REATTEMPT_SCHEDULED" ? `, ${showDate(next.date)}, ${next.slot}` : ""}</Row>
        <Row label="Phone">{detail.phone}</Row>
        <Row label="Address">{detail.address}</Row>
        {detail.reminder && <Row label="Reminder">{detail.reminder.status === "sent" ? `Sent ${showDayTime(detail.reminder.sent_at!)}` : detail.reminder.status === "cancelled" ? "Not needed" : `Due ${showDayTime(detail.reminder.due_at)}`}</Row>}
      </dl>
      <Tabs<Tab> label="Case details" value={tab} onChange={setTab} tabs={[{ id: "timeline", label: "Timeline" }, { id: "receipt", label: "Decision Receipt" }, { id: "ai", label: "What the AI saw" }]} />
      <div role="tabpanel" tabIndex={0} aria-label={tab} className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "timeline" && <Timeline detail={detail} />}
        {tab === "receipt" && (detail.receipts.length ? <ul className="flex flex-col gap-4">{detail.receipts.map((r) => <ReceiptCard key={r.id} r={r} />)}</ul>
          : <Empty icon={FileCheck2} title="No decisions yet">A receipt appears when the customer confirms a choice or sends STOP.</Empty>)}
        {tab === "ai" && (detail.ai.length ? <ul className="flex flex-col gap-4">{detail.ai.map((c) => <AiCard key={c.id} c={c} />)}</ul>
          : <Empty icon={EyeOff} title="The AI saw nothing">Plain replies such as yes and STOP are handled by local rules.</Empty>)}
      </div>
    </>
  );
}

function Timeline({ detail }: { detail: CaseDetail }) {
  if (!detail.timeline.length) return <Empty icon={MessageSquare} title="Nothing has happened yet" />;
  return (
    <ol className="flex flex-col">
      {detail.timeline.map((e) => {
        const v = describeEvent(e.type, e.detail);
        return (
          <li key={e.id} className="flex gap-3 border-l border-line pb-3 pl-3 last:pb-0">
            <span className="-ml-[21px] mt-0.5 bg-surface py-0.5"><ToneIcon tone={v.tone} icon={v.tone === "blue" || v.tone === "neutral" ? STAGE_ICONS[v.stage] : undefined} /></span>
            <div className="min-w-0 flex-1">
              <p className="flex justify-between gap-2"><span className="font-medium">{v.label}</span><time dateTime={e.at} className="shrink-0 text-xs text-muted tabular-nums">{showTime(e.at)}</time></p>
              {v.note && <p className="break-words text-muted">{v.note}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ReceiptCard({ r }: { r: Receipt }) {
  const { evidence: e } = r;
  const rule = e.dateRule;
  return (
    <li className="rounded-card border border-line">
      <h3 className="flex justify-between gap-2 border-b border-line px-3 py-2 font-semibold">{r.writes.map((w) => ACTIONS[w.action] ?? w.action).join(" and ")}<time dateTime={r.at} className="text-xs font-normal text-muted tabular-nums">{showDayTime(r.at)}</time></h3>
      <dl className="px-3 py-2">
        <Row label="Customer said">{r.request ? `"${showMasked(r.request)}"` : "Not recorded"}</Row>
        {r.confirmation && <Row label="Then confirmed">&quot;{showMasked(r.confirmation)}&quot;</Row>}
        <Row label="Extracted">{e.intents ? [intentList(e.intents), e.day && `day: ${showDay(e.day)}`, e.slot && `slot: ${e.slot}`].filter(Boolean).join("; ") : "Not recorded"}{e.source && <span className="text-muted"> by {sourceName(e.source)}</span>}</Row>
        {rule && <Row label="Date rule">Today is {showDate(rule.today)}. {rule.asked ? `Asked for ${showDate(rule.asked)}` : "No day given"}{rule.issue ? ` (${showIssue(rule.issue)})` : ""}, so {showDate(rule.booked)}. Slot {rule.slot}: {rule.slotFrom === "customer" ? "customer's choice" : rule.slotFrom}.</Row>}
      </dl>
      {r.writes.map((w) => <WriteRow key={w.key} w={w} />)}
    </li>
  );
}

function WriteRow({ w }: { w: Write }) {
  const status = WRITE_STATUS[w.status] ?? { label: w.status, tone: "neutral" as const };
  const sent = Object.entries(w.payload).filter(([, v]) => v !== null && v !== "");
  return (
    <dl className="border-t border-line px-3 py-2">
      <div className="flex items-center justify-between gap-2 pb-1"><dt className="font-medium">{ACTIONS[w.action] ?? w.action}</dt><dd><Badge tone={status.tone}>{status.label}</Badge></dd></div>
      {sent.length > 0 && <Row label="Sent">{sent.map(([k, v]) => `${k}: ${v}`).join("; ")}</Row>}
      <Row label="Idempotency key"><code className="break-all text-xs">{w.key}</code></Row>
      <Row label="Attempts">{w.attempts}{w.attempts > 1 ? ", all with the same key" : ""}</Row>
      <Row label="TMS read-back">{w.readBack ? `${w.readBack.awb}: ${showTms(w.action, w.readBack)}` : "Not recorded"}</Row>
      {w.error && <Row label="Last problem">{w.error}</Row>}
    </dl>
  );
}

function AiCard({ c }: { c: AiCall }) {
  const cached = c.provider === "cache";
  return (
    <li className="rounded-card border border-line">
      <h3 className="flex flex-wrap justify-between gap-2 border-b border-line px-3 py-2 font-semibold">{cached ? `${sourceName(c.model)}, saved answer` : c.model}<time dateTime={c.at} className="text-xs font-normal text-muted tabular-nums">{showDayTime(c.at)}</time></h3>
      <div className="flex flex-col gap-2 px-3 py-2">
        <p className="text-xs text-muted">Exactly what was sent</p>
        <pre className="whitespace-pre-wrap break-words rounded-card bg-background p-2 text-xs leading-5">{c.seen}</pre>
        <p className="text-xs text-muted">What it answered</p>
        {c.answer ? <pre className="whitespace-pre-wrap break-words rounded-card bg-background p-2 text-xs leading-5">{JSON.stringify(c.answer, null, 1)}</pre> : <p className="flex items-center gap-2 text-red"><ToneIcon tone="red" />{c.error ?? "No answer"}</p>}
        <p className="text-xs text-muted tabular-nums">{cached ? "No new AI call, no cost" : `${c.tokens_in} tokens in, ${c.tokens_out} out, ₹${c.cost_inr.toFixed(4)}, ${(c.latency_ms / 1000).toFixed(1)} s`}</p>
      </div>
    </li>
  );
}
