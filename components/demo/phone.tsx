"use client";
import { FastForward, PackageCheck, SendHorizontal, Smartphone, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DemoCase } from "@/lib/demo";
import { QUICK, SCENARIOS } from "@/lib/demo-options";
import { showTime } from "@/lib/view";
import { Button, Empty, ErrorNote, fieldClass, ICON, IconButton, Skeletons } from "../ui";
import { send } from "../use-poll";

/** The few replies that make sense now. */
function quickReplies(demo: DemoCase): string[] {
  const t = QUICK[demo.language] ?? QUICK.en;
  if (demo.confirming) return [t.yes, t.no, "STOP"];
  const first = t[SCENARIOS.find((s) => s.id === demo.scenario)?.first ?? "tomorrow"];
  if (demo.state === "opened") return [...new Set([first, t.tomorrow, t.person, "STOP"])];
  if (demo.state === "resolved") return [t.morning, "STOP"];
  if (demo.state === "rto_confirmed") return [t.tomorrow, "STOP"];
  return [t.tomorrow, t.address, t.online, "STOP"];
}

export function Phone({ demo, loading, error, onRetry, onChange, onWorking }: {
  demo: DemoCase | null; loading: boolean; error: string | null; onRetry: () => void; onChange: (d: DemoCase) => void; onWorking: (on: boolean) => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState<{ text: string | null; before: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const count = demo?.messages.length ?? 0;
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [count, sending]);

  const fromCustomer = demo?.messages.filter((m) => m.sender === "customer").length ?? 0;
  const act = async (body: { text: string } | { action: "remind" }) => {
    if (!demo || sending) return;
    setSending({ text: "text" in body ? body.text : null, before: fromCustomer });
    setProblem(null);
    onWorking(true);
    const answer = await send<DemoCase>(`/api/demo/${demo.id}`, body);
    onWorking(false);
    setSending(null);
    setProblem(answer.error);
    if (answer.data) onChange(answer.data);
  };
  const sendText = (value: string) => { if (value.trim()) void act({ text: value.trim() }); };
  const silent = demo?.opted_out || demo?.bot_paused;

  return (
    <section aria-label="Customer's phone" className="flex min-h-0 min-w-0 flex-col gap-2">
      <div className="mx-auto flex h-[600px] w-full max-w-[400px] flex-col overflow-hidden rounded-3xl border-[6px] border-ink bg-background lg:h-auto lg:min-h-0 lg:flex-1">
        <div className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-4 py-2">
          <span className="flex size-8 items-center justify-center rounded-full bg-primary text-white"><PackageCheck {...ICON} /></span>
          <div className="min-w-0">
            <p className="truncate font-semibold">Dellivery</p>
            <p className="truncate text-xs text-muted">{demo?.bot_paused ? "A person from the team" : `Automated assistant${demo?.brand ? ` for ${demo.brand}` : ""}`}</p>
          </div>
        </div>

        <div ref={log} role="log" aria-label="Chat" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto p-3 -outline-offset-2">
          {!demo && loading && <Skeletons rows={3} label="Creating the case" />}
          {!demo && error && <ErrorNote onRetry={onRetry}>{error}</ErrorNote>}
          {!demo && !loading && !error && <Empty icon={Smartphone} title="The customer's phone">Start a case, and our first message arrives here.</Empty>}
          <ol className="flex flex-col gap-2">
            {demo?.messages.map((m) => (
              <li key={m.id} className={`max-w-[85%] rounded-card border border-line px-3 py-2 ${m.sender === "customer" ? "self-end bg-primary-soft" : "self-start bg-surface"}`}>
                {m.sender === "ops" && <p className="flex items-center gap-1 text-xs text-muted"><UserRound {...ICON} />Person</p>}
                <p className="whitespace-pre-wrap break-words leading-6">{m.text}</p>
                <time dateTime={m.at} className="block text-right text-xs text-muted tabular-nums">{showTime(m.at)}</time>
              </li>
            ))}
            {sending?.text && fromCustomer <= sending.before && <li className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-card border border-line bg-primary-soft px-3 py-2 leading-6 opacity-70">{sending.text}</li>}
            {sending && !silent && (
              <li role="status" aria-label="The assistant is typing" className="flex gap-1 self-start rounded-card border border-line bg-surface px-3 py-3">
                {[0, 150, 300].map((delay) => <span key={delay} className="size-2 animate-pulse rounded-full bg-muted" style={{ animationDelay: `${delay}ms` }} />)}
              </li>
            )}
          </ol>
        </div>

        {demo && (
          <div className="flex shrink-0 flex-col gap-2 border-t border-line bg-surface p-3">
            {(problem || error) && <ErrorNote>{problem ?? error}</ErrorNote>}
            {silent ? <p className="text-xs text-muted">{demo.opted_out ? "The customer opted out. The agent stays silent from now on." : "A person has taken over, so the bot stays silent."}</p> : (
              <div className="flex flex-wrap gap-2" aria-label="Quick replies" role="group">
                {quickReplies(demo).map((q) => (
                  <button key={q} type="button" disabled={Boolean(sending)} onClick={() => sendText(q)} title={q}
                    className="h-10 max-w-full truncate rounded-card border border-line px-3 text-sm text-primary hover:bg-primary-soft disabled:opacity-50 lg:h-8">{q}</button>
                ))}
              </div>
            )}
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); sendText(text); setText(""); }}>
              <input aria-label="Message" placeholder="Write as the customer" maxLength={500} className={fieldClass} value={text} onChange={(e) => setText(e.target.value)} />
              <IconButton type="submit" side="top" label="Send" icon={SendHorizontal} disabled={Boolean(sending) || !text.trim()} />
            </form>
          </div>
        )}
      </div>
      <div className="mx-auto flex w-full max-w-[400px] items-center gap-3">
        <Button disabled={!demo?.can_remind || Boolean(sending)} onClick={() => act({ action: "remind" })}><FastForward {...ICON} />Skip to reminder</Button>
        <p className="text-xs leading-4 text-muted">Demo only. The one reminder normally waits for the brand&apos;s delay, and never follows a reply.</p>
      </div>
    </section>
  );
}
