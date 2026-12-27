"use client";
import { SlidersHorizontal, X } from "lucide-react";
import { useRef } from "react";
import { BRANDS } from "@/lib/brands";
import { ACTIONS, LANGUAGE_NAMES, showMinutes } from "@/lib/view";
import { Button, ICON, IconButton } from "../ui";

export function BrandRules() {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Button aria-label="Brand rules" title="Brand rules" onClick={() => dialog.current?.showModal()}><SlidersHorizontal {...ICON} /><span className="hidden sm:inline">Brand rules</span></Button>
      <dialog ref={dialog} aria-labelledby="brand-rules" className="m-auto max-h-[85dvh] w-[calc(100%-32px)] max-w-4xl rounded-card border border-line bg-surface text-ink backdrop:bg-ink/40">
        <div className="sticky top-0 flex items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2">
          <div>
            <h2 id="brand-rules" className="font-semibold">Brand rules</h2>
            <p className="text-xs text-muted">Read-only. The agent follows config/brands.json; anything not allowed goes to a person.</p>
          </div>
          <IconButton label="Close" icon={X} onClick={() => dialog.current?.close()} />
        </div>
        <ul className="divide-y divide-line">
          {Object.entries(BRANDS).map(([name, r]) => (
            <li key={name} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[160px_72px_88px_minmax(0,1fr)]">
              <span className="font-medium">{name === "default" ? "All other brands" : name}</span>
              <span className="capitalize text-muted">{r.tone}</span>
              <span className="tabular-nums text-muted">{showMinutes(r.reminderMinutes)}<span className="sr-only sm:hidden"> reminder delay</span></span>
              <span className="text-muted">{r.allowedActions.map((a) => ACTIONS[a]).join(", ")}<br />{r.languages.map((l) => LANGUAGE_NAMES[l]).join(", ")}</span>
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-4 py-2 text-xs text-muted">Columns: tone, reminder delay, allowed actions and languages.</p>
      </dialog>
    </>
  );
}
