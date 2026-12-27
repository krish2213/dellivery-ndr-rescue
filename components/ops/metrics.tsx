import type { Metrics } from "@/lib/console";
import { showMinutes } from "@/lib/view";
import { Skeleton } from "../ui";

const DEFINITIONS: { label: string; note: string; value: (m: Metrics) => string }[] = [
  { label: "Contacted", note: "Shipments we sent a message about", value: (m) => String(m.contacted) },
  { label: "Resolved", note: "Delivery booked or return confirmed, proven in the TMS", value: (m) => String(m.resolved) },
  { label: "Rescued", note: "New delivery booked, out of contacted. Not yet delivered", value: (m) => (m.rescuedPct === null ? "No data" : `${m.rescuedPct.toFixed(0)}%`) },
  { label: "Median time to resolve", note: "From our first message to the proven TMS write", value: (m) => (m.medianMinutes === null ? "No data" : showMinutes(m.medianMinutes)) },
  { label: "AI cost per rescue", note: "All AI use at list price, divided by rescued shipments", value: (m) => (m.costPerRescue === null ? "No data" : `₹${m.costPerRescue.toFixed(2)}`) },
];

export function MetricStrip({ metrics }: { metrics?: Metrics }) {
  return (
    <dl tabIndex={0} aria-label="Metrics" className="flex shrink-0 overflow-x-auto border-b border-line bg-surface lg:grid lg:grid-cols-5">
      {DEFINITIONS.map((d) => (
        <div key={d.label} className="flex w-44 shrink-0 flex-col border-r border-line px-4 py-2 last:border-r-0 lg:w-auto">
          <dt className="text-xs text-muted">{d.label}</dt>
          <dd className="text-xl font-semibold leading-7 tabular-nums">{metrics ? d.value(metrics) : <Skeleton className="my-1 h-5 w-16" />}</dd>
          <dd className="text-xs leading-4 text-muted">{d.note}</dd>
        </div>
      ))}
    </dl>
  );
}
