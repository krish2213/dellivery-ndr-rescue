"use client";
import { LoaderCircle, Workflow } from "lucide-react";
import { useEffect, useRef } from "react";
import type { DemoCase } from "@/lib/demo";
import { showTime, type Stage } from "@/lib/view";
import { STAGE_ICONS } from "../stage-icons";
import { Empty, ICON, Skeletons, ToneIcon } from "../ui";

const STAGES: Record<Stage, string> = { case: "Case", understood: "Understood", decided: "Decided", written: "Wrote to TMS", ops: "Ops" };

export function Steps({ demo, loading, working }: { demo: DemoCase | null; loading: boolean; working: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const count = demo?.steps.length ?? 0;
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [count]);
  if (!demo) return loading ? <Skeletons rows={5} label="Loading the steps" /> : (
    <Empty icon={Workflow} title="Nothing yet">Each step appears here as it happens: what was understood, what was decided, and what the TMS confirmed.</Empty>
  );
  return (
    <div ref={box} role="log" aria-label="Steps" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto -outline-offset-2">
      <ol>
        {demo.steps.map((s) => (
          <li key={s.key} className="flex gap-3 border-b border-line px-4 py-2">
            <time dateTime={s.at} className="hidden w-10 shrink-0 text-xs leading-5 text-muted tabular-nums sm:block">{showTime(s.at)}</time>
            <span className="mt-0.5"><ToneIcon tone={s.tone} icon={s.tone === "blue" || s.tone === "neutral" ? STAGE_ICONS[s.stage] : undefined} /></span>
            <div className="min-w-0 flex-1 sm:flex sm:gap-3">
              <p className="shrink-0 text-xs leading-5 text-muted sm:w-24">{STAGES[s.stage]}</p>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.label}</p>
                {s.note && <p className="break-words text-muted">{s.note}</p>}
              </div>
            </div>
          </li>
        ))}
        {working && <li role="status" className="flex items-center gap-3 px-4 py-2 text-muted"><LoaderCircle {...ICON} className="animate-spin" />Working</li>}
      </ol>
    </div>
  );
}
