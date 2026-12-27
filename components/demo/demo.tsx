"use client";
import { LayoutDashboard, ListChecks, Play, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import type { Language } from "@/lib/agent/types";
import type { DemoCase } from "@/lib/demo";
import { SCENARIOS, type ScenarioId } from "@/lib/demo-options";
import { LANGUAGE_NAMES } from "@/lib/view";
import { BrandMark } from "../brand-mark";
import { Button, buttonClass, ErrorNote, ICON } from "../ui";
import { send, usePoll } from "../use-poll";
import { Phone } from "./phone";
import { Steps } from "./steps";

export function Demo() {
  const id = useSearchParams().get("case");
  const [scenario, setScenario] = useState<ScenarioId>("unreachable");
  const [language, setLanguage] = useState<Language>("en");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  // Faster while the agent works, so each step shows as it happens.
  const poll = usePoll<DemoCase>(id ? `/api/demo/${id}` : null, working ? 700 : 3_000);

  const start = async () => {
    setStarting(true);
    setError(null);
    const answer = await send<DemoCase>("/api/demo", { scenario, language });
    setStarting(false);
    setError(answer.error);
    if (!answer.data) return;
    window.history.replaceState(null, "", `?case=${answer.data.id}`);
    // On a small screen the phone is below the choices.
    document.getElementById("demo-main")?.scrollIntoView({ block: "start" });
  };

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2">
        <BrandMark title="Dellivery NDR Rescue" />
        <Link href={id ? `/ops?case=${id}` : "/ops"} className={buttonClass()}><LayoutDashboard {...ICON} />Ops console</Link>
      </header>

      <form className="flex shrink-0 flex-col gap-3 border-b border-line bg-surface px-4 py-3" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <p className="text-muted">A delivery failed. Answer as the customer, and see what the agent understands, decides and writes to a real sandbox TMS.</p>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:gap-6">
          <Choice legend="What went wrong" name="scenario" value={scenario} onChange={setScenario} options={SCENARIOS.map((s) => ({ id: s.id, label: s.label }))} />
          <Choice legend="Customer's language" name="language" value={language} onChange={setLanguage} options={(Object.keys(LANGUAGE_NAMES) as Language[]).map((l) => ({ id: l, label: LANGUAGE_NAMES[l] }))} />
          <Button type="submit" kind="primary" disabled={starting} className="lg:ml-auto">
            {id ? <RotateCcw {...ICON} /> : <Play {...ICON} />}{starting ? "Creating the case" : id ? "Start another case" : "Start a real case"}
          </Button>
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>

      <main id="demo-main" className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-4 p-4 lg:grid-cols-[400px_minmax(0,1fr)] lg:gap-6">
        <Phone key={id ?? "none"} demo={poll.data} loading={starting || (Boolean(id) && !poll.data && !poll.error)} error={poll.error} onRetry={poll.reload} onChange={poll.show} onWorking={setWorking} />
        <section aria-label="What the agent does" className="flex min-h-96 min-w-0 flex-col rounded-card border border-line bg-surface lg:min-h-0">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2">
            <h2 className="flex items-center gap-2 font-semibold"><ListChecks {...ICON} />What the agent does</h2>
            {poll.data && <span className="truncate text-xs text-muted tabular-nums">Shipment {poll.data.awb}</span>}
          </div>
          <Steps demo={poll.data} loading={starting || (Boolean(id) && !poll.data && !poll.error)} working={working} />
        </section>
      </main>
    </div>
  );
}

function Choice<T extends string>({ legend, name, value, onChange, options }: { legend: string; name: string; value: T; onChange: (v: T) => void; options: { id: T; label: string }[] }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-muted">{legend}</legend>
      <div className="flex flex-wrap gap-2 lg:gap-1">
        {options.map((o) => (
          <label key={o.id} className="inline-flex h-10 cursor-pointer items-center rounded-card border border-line px-3 text-sm font-medium text-muted hover:text-ink has-checked:border-primary has-checked:bg-primary-soft has-checked:text-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary lg:h-8 lg:px-2.5">
            <input type="radio" className="sr-only" name={name} value={o.id} checked={o.id === value} onChange={() => onChange(o.id)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
