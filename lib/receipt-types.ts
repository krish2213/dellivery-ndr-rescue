import type { Basis } from "./agent/types.ts";

/** What a decision was based on. Older decisions hold less. */
export type Evidence = Partial<Basis> & { confirmedBy?: string };
