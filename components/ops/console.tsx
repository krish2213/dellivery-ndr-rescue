"use client";
import { ExternalLink, LogOut, MousePointerClick } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import type { CaseDetail, CaseList as ListData } from "@/lib/console";
import { BrandMark } from "../brand-mark";
import { buttonClass, Empty, ErrorNote, ICON, IconButton, Skeletons } from "../ui";
import { send, usePoll } from "../use-poll";
import { BrandRules } from "./brand-rules";
import { CaseList, NO_FILTERS, type FilterState } from "./case-list";
import { Conversation } from "./conversation";
import { Details } from "./details";
import { MetricStrip } from "./metrics";
import { SignIn } from "./sign-in";

const REFRESH_MS = 3_000;
type Pane = "cases" | "chat" | "details";

export function Console() {
  const wanted = useSearchParams().get("case");
  const [filters, setFilters] = useState<FilterState>(NO_FILTERS);
  const [attention, setAttention] = useState(false);
  const [limit, setLimit] = useState(50);
  const [selected, setSelected] = useState<string | null>(wanted);
  const [pane, setPane] = useState<Pane>(wanted ? "chat" : "cases");

  const query = new URLSearchParams({ ...filters, attention: attention ? "1" : "", limit: String(limit) });
  const list = usePoll<ListData>(`/api/ops/cases?${query}`, REFRESH_MS);
  const signedOut = list.status === 401;
  const open = usePoll<CaseDetail>(selected && !signedOut ? `/api/ops/cases/${selected}` : null, REFRESH_MS);
  // Keep the numbers on screen while a filter changes.
  const [metrics, setMetrics] = useState(list.data?.metrics);
  if (list.data && list.data.metrics !== metrics) setMetrics(list.data.metrics);

  if (signedOut || open.status === 401) return <SignIn onDone={() => { list.reload(); open.reload(); }} />;

  const views = [{ on: false, label: "All cases" }, { on: true, label: `Needs attention${list.data ? ` (${list.data.attention})` : ""}` }];
  const paneClass = (name: Pane) => `${pane === name ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col bg-surface lg:flex`;
  const waiting = (what: string) =>
    !selected ? <Empty icon={MousePointerClick} title={what}>Choose a case from the list.</Empty>
    : open.error ? <div className="p-4"><ErrorNote onRetry={open.reload}>{open.error}</ErrorNote></div>
    : <Skeletons label="Loading the case" />;

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2">
        <BrandMark title="Ops console" />
        <div className="order-last flex w-full gap-1 lg:order-none lg:w-auto" role="group" aria-label="View">
          {views.map((v) => (
            <button key={v.label} type="button" aria-pressed={attention === v.on} onClick={() => { setAttention(v.on); setPane("cases"); }}
              className={`h-10 flex-1 whitespace-nowrap rounded-card border px-3 text-sm font-medium tabular-nums lg:h-8 ${attention === v.on ? "border-primary bg-primary-soft text-primary" : "border-line text-muted hover:text-ink"}`}>{v.label}</button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <BrandRules />
          <Link href="/" className={buttonClass()}><ExternalLink {...ICON} />Demo</Link>
          <IconButton label="Sign out" icon={LogOut} onClick={async () => { await send("/api/ops/session", undefined, "DELETE"); list.reload(); }} />
        </div>
      </header>
      <MetricStrip metrics={metrics} />
      <nav className="flex shrink-0 border-b border-line bg-surface lg:hidden" aria-label="Panes">
        {(["cases", "chat", "details"] as const).map((p) => (
          <button key={p} type="button" aria-pressed={pane === p} disabled={p !== "cases" && !selected} onClick={() => setPane(p)}
            className={`h-10 flex-1 border-b-2 text-sm font-medium capitalize disabled:opacity-50 ${pane === p ? "border-primary text-primary" : "border-transparent text-muted"}`}>{p}</button>
        ))}
      </nav>
      <main className="flex min-h-0 flex-1 lg:grid lg:grid-cols-[320px_minmax(0,1fr)_380px] lg:divide-x lg:divide-line xl:grid-cols-[360px_minmax(0,1fr)_440px]">
        <section aria-label="Case list" className={paneClass("cases")}>
          <CaseList data={list.data} error={list.error} reload={list.reload} filters={filters} setFilters={(f) => { setFilters(f); setLimit(50); }}
            selected={selected} onSelect={(id) => { setSelected(id); setPane("chat"); }} onMore={() => setLimit(limit + 100)} />
        </section>
        <section aria-label="Conversation" className={paneClass("chat")}>
          {open.data ? <Conversation key={open.data.id} detail={open.data} onChange={open.show} /> : waiting("No case open")}
        </section>
        <section aria-label="Case details" className={paneClass("details")}>
          {open.data ? <Details key={open.data.id} detail={open.data} /> : waiting("No details to show")}
        </section>
      </main>
    </div>
  );
}
