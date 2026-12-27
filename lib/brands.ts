import type { Language } from "./agent/types.ts";
import type { ActionName } from "./writes/actions.ts";
import config from "../config/brands.json" with { type: "json" };

export type BrandRules = {
  /** warm adds an apology to the first message; both guide how the AI words an answer. */
  tone: "warm" | "formal";
  /** Anything else goes to a person. Opt-out is always allowed. Every brand must allow reattempt. */
  allowedActions: Exclude<ActionName, "opt-out">[];
  languages: Language[];
  reminderMinutes: number;
};

export const BRANDS = config as unknown as Record<string, BrandRules>;

/** A brand without its own entry follows "default". */
export const brandRules = (brand: string | null | undefined): BrandRules => (brand && Object.hasOwn(BRANDS, brand) ? BRANDS[brand] : BRANDS.default);

export const allows = (brand: string | null | undefined, action: ActionName) => action === "opt-out" || brandRules(brand).allowedActions.includes(action);

const NEAREST: Record<Language, Language[]> = { en: ["en"], hi: ["hi", "hinglish", "en"], hinglish: ["hinglish", "hi", "en"], ta: ["ta", "tanglish", "en"], tanglish: ["tanglish", "ta", "en"] };
/** The wanted language, or the nearest one that the brand allows. */
export function allowedLanguage(brand: string | null | undefined, wanted: Language): Language {
  const { languages } = brandRules(brand);
  return NEAREST[wanted].find((l) => languages.includes(l)) ?? languages[0];
}
