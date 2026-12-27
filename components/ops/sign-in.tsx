"use client";
import { Eye, LogIn } from "lucide-react";
import { useState } from "react";
import { BrandMark } from "../brand-mark";
import { Button, ErrorNote, fieldClass, ICON } from "../ui";
import { send } from "../use-poll";

/** Public on purpose: the console holds sandbox data only. */
const REVIEWER_PASSWORD = "ndr-review-2026";

export function SignIn({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signIn = async (value: string) => {
    setBusy(true);
    const { error } = await send("/api/ops/session", { password: value });
    setBusy(false);
    setError(error);
    if (!error) onDone();
  };
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <form className="flex w-full max-w-sm flex-col gap-4 rounded-card border border-line bg-surface p-6"
        onSubmit={(e) => {
          e.preventDefault();
          void signIn(password);
        }}>
        <BrandMark title="Ops console" />
        <div className="flex flex-col gap-2">
          <Button kind="primary" disabled={busy} onClick={() => void signIn(REVIEWER_PASSWORD)}><Eye {...ICON} />Continue as reviewer</Button>
          <p className="text-xs text-muted">Sandbox data only. Reviewer password: {REVIEWER_PASSWORD}</p>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          Password
          <input type="password" autoComplete="current-password" required autoFocus className={fieldClass} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button type="submit" kind="primary" disabled={busy}><LogIn {...ICON} />{busy ? "Signing in" : "Sign in"}</Button>
      </form>
    </main>
  );
}
