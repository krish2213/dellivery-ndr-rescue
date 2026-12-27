"use client";
import { useEffect, useState } from "react";

type State<T> = { url: string | null; data: T | null; error: string | null; status: number };
const EMPTY = { data: null, error: null, status: 0 };

/** Fetches `url` now and every `everyMs`, but only while the tab is visible. Stops on 401. */
export function usePoll<T>(url: string | null, everyMs: number) {
  const [state, setState] = useState<State<T>>({ url: null, ...EMPTY });
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!url) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    const fail = (error: string, status: number) =>
      setState((old) => ({ url, error, status, data: old.url === url && status !== 401 ? old.data : null }));
    const tick = async () => {
      clearTimeout(timer);
      if (running || document.visibilityState !== "visible") return;
      running = true;
      let status = 0;
      try {
        const res = await fetch(url, { cache: "no-store", signal: AbortSignal.any([stop.signal, AbortSignal.timeout(20_000)]) });
        const body = await res.json().catch(() => null);
        if (stop.signal.aborted) return;
        status = res.status;
        if (res.ok && body) setState({ url, data: body as T, error: null, status });
        else fail(body?.error ?? "The server did not answer.", status);
      } catch {
        if (stop.signal.aborted) return;
        fail("No connection.", 0);
      }
      running = false;
      if (status !== 401) timer = setTimeout(tick, everyMs);
    };
    void tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      stop.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [url, everyMs, round]);

  const current = state.url === url ? state : { url, ...EMPTY };
  return {
    ...current,
    reload: () => setRound((n) => n + 1),
    /** Shows a newer answer that we already have. */
    show: (data: T) => setState({ url, data, error: null, status: 200 }),
  };
}

/** Sends JSON and returns the answer, or a message to show. */
export async function send<T>(url: string, body?: unknown, method = "POST"): Promise<{ data: T; error: null } | { data: null; error: string }> {
  try {
    const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const answer = await res.json().catch(() => null);
    return res.ok ? { data: answer as T, error: null } : { data: null, error: answer?.error ?? "The server did not answer. Please try again." };
  } catch {
    return { data: null, error: "No connection. Please try again." };
  }
}
