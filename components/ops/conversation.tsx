"use client";
import { Bot, Hand, MessageSquareOff, SendHorizontal, Undo2, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CaseDetail } from "@/lib/console";
import { ATTENTION, showDayTime, showMasked, STATES } from "@/lib/view";
import { Badge, Button, Empty, ErrorNote, fieldClass, ICON, IconButton, ToneIcon } from "../ui";
import { send } from "../use-poll";

export function Conversation({ detail, onChange }: { detail: CaseDetail; onChange: (next: CaseDetail) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const state = STATES[detail.state] ?? { label: detail.state, tone: "neutral" as const };
  const last = detail.messages.at(-1)?.id;
  // Braces matter: scrollIntoView returns a promise in new browsers, and React would call it as a cleanup.
  useEffect(() => { void end.current?.scrollIntoView({ block: "nearest" }); }, [last]);

  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    const answer = await send<CaseDetail>(`/api/ops/cases/${detail.id}`, body);
    setBusy(false);
    setError(answer.error);
    if (answer.data) onChange(answer.data);
    return !answer.error;
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="font-semibold tabular-nums">{detail.awb}</h2>
          <Badge tone={state.tone}>{state.label}</Badge>
          {detail.busy && !detail.bot_paused && <span role="status" className="text-xs text-muted">Bot is answering</span>}
        </div>
        {detail.contacted && !detail.opted_out && (detail.bot_paused
          ? <Button disabled={busy} onClick={() => act({ action: "hand_back" })}><Undo2 {...ICON} />Hand back</Button>
          : <Button kind="primary" disabled={busy} onClick={() => act({ action: "take_over" })}><Hand {...ICON} />Take over</Button>)}
      </div>
      {detail.attention_reason && (
        <p className="flex shrink-0 items-center gap-2 border-b border-line bg-amber-soft px-4 py-2 text-sm text-amber"><ToneIcon tone="amber" />{ATTENTION[detail.attention_reason] ?? detail.attention_reason}</p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto bg-background p-4" tabIndex={0} role="log" aria-label="Conversation">
        {!detail.messages.length && (
          <Empty icon={MessageSquareOff} title={detail.contacted ? "No messages" : "Not contacted"}>
            {detail.opted_out ? "This customer opted out earlier." : detail.contacted ? null : "This NDR was already old when we first saw it, so it is listed but not messaged."}
          </Empty>
        )}
        <ol className="flex flex-col gap-3">
          {detail.messages.map((m) => (
            <li key={m.id} className={`flex max-w-[85%] flex-col gap-1 ${m.sender === "customer" ? "self-start" : "items-end self-end"}`}>
              <span className="flex items-center gap-1 text-xs text-muted">
                {m.sender === "bot" ? <Bot {...ICON} /> : <UserRound {...ICON} />}
                {m.sender === "customer" ? "Customer" : m.sender === "bot" ? "Bot" : "Person"}
                <time dateTime={m.at} className="tabular-nums">{showDayTime(m.at)}</time>
              </span>
              <p className={`whitespace-pre-wrap break-words rounded-card border border-line px-3 py-2 leading-6 ${m.sender === "customer" ? "bg-surface" : m.sender === "bot" ? "bg-primary-soft" : "bg-blue-soft"}`}>{showMasked(m.text)}</p>
            </li>
          ))}
        </ol>
        <div ref={end} />
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t border-line p-3">
        {error && <ErrorNote>{error}</ErrorNote>}
        {detail.opted_out ? <p className="text-sm text-muted">The customer opted out. Nobody may message them.</p>
          : !detail.contacted ? <p className="text-sm text-muted">There is no conversation to join.</p>
          : (
            <form className="flex items-center gap-2" onSubmit={async (e) => {
              e.preventDefault();
              if (text.trim() && (await act({ action: "send", text }))) setText("");
            }}>
              <input aria-label="Message to the customer" maxLength={1000} className={fieldClass} disabled={!detail.bot_paused} value={text} onChange={(e) => setText(e.target.value)}
                placeholder={detail.bot_paused ? "Write as a person" : "Take over to write"} />
              <IconButton type="submit" side="top" label="Send" icon={SendHorizontal} disabled={!detail.bot_paused || busy || !text.trim()} />
            </form>
          )}
      </div>
    </>
  );
}
