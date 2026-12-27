"use client";
import { SearchX, SlidersHorizontal, UserRound } from "lucide-react";
import { useState } from "react";
import type { CaseList as Data, CaseRow } from "@/lib/console";
import { ATTENTION, LANGUAGE_NAMES, REASONS, showDayTime, showMasked, STATES } from "@/lib/view";
import { Badge, Button, Empty, ErrorNote, ICON, Select, Skeletons, ToneIcon } from "../ui";

export type FilterState = { status: string; reason: string; language: string; brand: string };
export const NO_FILTERS: FilterState = { status: "contacted", reason: "", language: "", brand: "" };

const options = (names: Record<string, string>) => [{ value: "", label: "All" }, ...Object.entries(names).map(([value, label]) => ({ value, label }))];
const STATUS_OPTIONS = [
  { value: "contacted", label: "All contacted" }, { value: "all", label: "All, with not contacted" },
  ...Object.entries(STATES).filter(([id]) => id !== "writing").map(([value, s]) => ({ value, label: s.label })),
];

export function CaseList({ data, error, reload, filters, setFilters, selected, onSelect, onMore }: {
  data: Data | null; error: string | null; reload: () => void; filters: FilterState; setFilters: (f: FilterState) => void;
  selected: string | null; onSelect: (id: string) => void; onMore: () => void;
}) {
  const [open, setOpen] = useState(false);
  const set = (key: keyof FilterState) => (value: string) => setFilters({ ...filters, [key]: value });
  const active = (Object.keys(NO_FILTERS) as (keyof FilterState)[]).filter((key) => filters[key] !== NO_FILTERS[key]).length;
  return (
    <>
      <div className="shrink-0 border-b border-line p-2 lg:p-3">
        <Button className="w-full lg:hidden" aria-expanded={open} onClick={() => setOpen(!open)}><SlidersHorizontal {...ICON} />Filters{active ? ` (${active})` : ""}</Button>
        <div className={`${open ? "mt-2 grid" : "hidden"} grid-cols-2 gap-2 lg:mt-0 lg:grid`}>
          <Select label="Status" value={filters.status} onChange={set("status")} options={STATUS_OPTIONS} />
          <Select label="Reason" value={filters.reason} onChange={set("reason")} options={options(REASONS)} />
          <Select label="Language" value={filters.language} onChange={set("language")} options={options(LANGUAGE_NAMES)} />
          <Select label="Brand" value={filters.brand} onChange={set("brand")} options={[{ value: "", label: "All" }, ...[...new Set([...(data?.brands ?? []), ...(filters.brand ? [filters.brand] : [])])].map((b) => ({ value: b, label: b }))]} />
        </div>
      </div>
      {error && <div className="p-3"><ErrorNote onRetry={reload}>{error}</ErrorNote></div>}
      {!data && !error && <Skeletons rows={8} label="Loading cases" />}
      {data && !data.cases.length && (
        <Empty icon={SearchX} title="No cases here">
          {active ? <Button className="mt-2" onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button> : "Cases appear as soon as we message a customer."}
        </Empty>
      )}
      {data && data.cases.length > 0 && (
        <ul className="min-h-0 flex-1 overflow-y-auto" aria-label="Cases"
          onKeyDown={(e) => {
            const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-case]")];
            buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + step]?.focus();
          }}>
          {data.cases.map((c) => <Item key={c.id} c={c} selected={c.id === selected} onSelect={() => onSelect(c.id)} />)}
          <li className="flex items-center justify-between gap-2 p-3 text-xs text-muted tabular-nums">
            {data.cases.length} of {data.total}
            {data.cases.length < data.total && data.cases.length < 500 && <Button onClick={onMore}>Show more</Button>}
          </li>
        </ul>
      )}
    </>
  );
}

function Item({ c, selected, onSelect }: { c: CaseRow; selected: boolean; onSelect: () => void }) {
  const state = STATES[c.state] ?? { label: c.state, tone: "neutral" as const };
  return (
    <li>
      <button type="button" data-case aria-current={selected || undefined} onClick={onSelect}
        className={`flex w-full flex-col gap-1 border-b border-l-2 border-b-line px-3 py-2 text-left -outline-offset-2 ${selected ? "border-l-primary bg-primary-soft" : "border-l-transparent hover:bg-background"}`}>
        <span className="flex items-center justify-between gap-2">
          <span className="truncate font-medium tabular-nums">{c.awb}</span>
          <span className="shrink-0 text-xs text-muted tabular-nums">{showDayTime(c.updated_at)}</span>
        </span>
        <span className="truncate text-xs text-muted">{[c.brand, REASONS[c.reason_code] ?? c.reason_code, c.language && LANGUAGE_NAMES[c.language]].filter(Boolean).join(" · ")}</span>
        {c.last_text && <span className="truncate text-sm">{c.last_sender === "customer" ? "" : c.last_sender === "ops" ? "Person: " : "Bot: "}{showMasked(c.last_text)}</span>}
        <span className="flex flex-wrap items-center gap-1">
          <Badge tone={state.tone}>{state.label}</Badge>
          {c.bot_paused && <Badge tone="blue" icon={UserRound}>Person in chat</Badge>}
        </span>
        {c.attention_reason && c.attention_reason !== "no_response" && (
          <span className="flex items-center gap-1 text-xs text-amber"><ToneIcon tone="amber" /><span className="truncate">{ATTENTION[c.attention_reason] ?? c.attention_reason}</span></span>
        )}
      </button>
    </li>
  );
}
