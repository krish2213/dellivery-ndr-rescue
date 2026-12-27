/** The shared building blocks: thin borders, 8px corners, 16px icons, colour only for status. */
import { AlertTriangle, CheckCircle2, CircleDashed, Info, XCircle, type LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import type { Tone } from "@/lib/view";

export const ICON = { size: 16, strokeWidth: 1.75, "aria-hidden": true } as const;

const TONES: Record<Tone, { box: string; icon: LucideIcon; text: string }> = {
  green: { box: "bg-green-soft text-green", text: "text-green", icon: CheckCircle2 },
  amber: { box: "bg-amber-soft text-amber", text: "text-amber", icon: AlertTriangle },
  red: { box: "bg-red-soft text-red", text: "text-red", icon: XCircle },
  blue: { box: "bg-blue-soft text-blue", text: "text-blue", icon: Info },
  neutral: { box: "bg-background text-muted", text: "text-muted", icon: CircleDashed },
};

/** Status is never colour alone: always an icon and a label. */
export function Badge({ tone, icon, children }: { tone: Tone; icon?: LucideIcon; children: ReactNode }) {
  const Icon = icon ?? TONES[tone].icon;
  return (
    <span className={`inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-card px-2 text-xs font-medium ${TONES[tone].box}`}>
      <Icon {...ICON} />
      {children}
    </span>
  );
}

export function ToneIcon({ tone, icon }: { tone: Tone; icon?: LucideIcon }) {
  const Icon = icon ?? TONES[tone].icon;
  return <Icon {...ICON} className={`shrink-0 ${TONES[tone].text}`} />;
}

const BUTTONS = {
  primary: "border-primary bg-primary text-white hover:bg-primary-hover",
  secondary: "border-line bg-surface text-ink hover:bg-background",
};
const BUTTON = "inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-card border px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 lg:h-8";

export const buttonClass = (kind: keyof typeof BUTTONS = "secondary") => `${BUTTON} ${BUTTONS[kind]}`;

export function Button({ kind = "secondary", className = "", ...props }: ComponentProps<"button"> & { kind?: keyof typeof BUTTONS }) {
  return <button type="button" {...props} className={`${buttonClass(kind)} ${className}`} />;
}

/** An icon-only button. The label is both the tooltip and the accessible name. */
export function IconButton({ label, icon: Icon, side = "bottom", className = "", ...props }:
  Omit<ComponentProps<"button">, "children"> & { label: string; icon: LucideIcon; side?: "bottom" | "top" }) {
  return (
    <span className="group relative inline-flex shrink-0">
      <button type="button" aria-label={label} {...props}
        className={`inline-flex size-10 items-center justify-center rounded-card border border-line bg-surface text-muted transition-colors hover:bg-background hover:text-ink disabled:cursor-not-allowed disabled:opacity-50 lg:size-8 ${className}`}>
        <Icon {...ICON} />
      </button>
      <span aria-hidden
        className={`pointer-events-none absolute right-0 z-20 whitespace-nowrap rounded bg-ink px-2 py-1 text-xs text-white opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 ${side === "top" ? "bottom-full mb-1" : "top-full mt-1"}`}>
        {label}
      </span>
    </span>
  );
}

export const fieldClass = "h-10 w-full rounded-card border border-line bg-surface px-3 text-base text-ink placeholder:text-muted disabled:bg-background disabled:text-muted lg:h-8 lg:text-sm";

export function Select({ label, value, onChange, options }:
  { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[] }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
      {label}
      <select className={`${fieldClass} px-2 lg:px-1.5`} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, label }:
  { tabs: { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-4 border-b border-line px-4"
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        const next = (tabs.findIndex((t) => t.id === value) + step + tabs.length) % tabs.length;
        onChange(tabs[next].id);
        (e.currentTarget.children[next] as HTMLElement).focus();
      }}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} onClick={() => onChange(t.id)}
          className={`-mb-px h-10 whitespace-nowrap border-b-2 text-sm font-medium ${t.id === value ? "border-primary text-primary" : "border-transparent text-muted hover:text-ink"}`}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export const Skeleton = ({ className = "h-4 w-full" }: { className?: string }) => <div aria-hidden className={`animate-pulse rounded bg-line ${className}`} />;

export function Skeletons({ rows = 4, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-4 p-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-full" />
        </div>
      ))}
    </div>
  );
}

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 px-6 py-10 text-center">
      <Icon {...ICON} size={18} className="mb-1 text-muted" />
      <p className="font-medium">{title}</p>
      {children && <div className="max-w-xs text-sm text-muted">{children}</div>}
    </div>
  );
}

export function ErrorNote({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-2 rounded-card border border-line bg-red-soft px-3 py-2 text-sm text-red">
      <ToneIcon tone="red" />
      <span className="min-w-0 flex-1">{children}</span>
      {onRetry && <button type="button" onClick={onRetry} className="shrink-0 font-medium underline underline-offset-2">Try again</button>}
    </div>
  );
}

/** A label and its value on one line, for dense detail lists. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 py-1">
      <dt className="w-28 shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 break-words tabular-nums">{children}</dd>
    </div>
  );
}
