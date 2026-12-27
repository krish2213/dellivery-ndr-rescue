import { ADDRESS_HINT, findAddress, type Awaiting } from "./address.ts";
import type { AddressParts } from "./types.ts";

export type Masked = { masked: string; address: AddressParts | null };

const NOT_NAMES = new Set(
  ("I Monday Tuesday Wednesday Thursday Friday Saturday Sunday Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec January February March April June July August September October November December " +
    "Ok Okay Yes No Haan Nahi Please Sorry Thanks Stop Cancel Online Cash Google Pay Paytm Phonepe Hindi Tamil English Dellivery Tomorrow Today Morning Afternoon Evening Kal Parso Naalai").split(" "));

const westernDigits = (text: string) =>
  text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0xbe6));

/**
 * Replaces phones, emails, names, addresses and long numbers with placeholders. Only `masked` may leave this server.
 * If something looks like an address but cannot be parsed, the whole sentence is hidden.
 */
export function maskMessage(raw: string, options: { names?: string[]; keep?: string[]; expecting?: Awaiting } = {}): Masked {
  let n = 0;
  const token = (kind: string) => `<${kind}_${++n}>`;
  let text = westernDigits(raw.normalize("NFC"))
    .replace(/[\w.+-]+@[\w.-]+/g, () => token("EMAIL"))
    .replace(/(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, () => token("PHONE"))
    .replace(/(?<!\d)\d(?:[\s-]?\d){7,}(?!\d)/g, () => token("NUM"));

  const found = findAddress(text, options.expecting);
  let address: AddressParts | null = null;
  if (found) {
    address = found.parts;
    const tokens = [address.line1 && token("ADDR"), address.landmark && token("LMK"), address.pincode && token("PIN")].filter(Boolean).join(", ");
    text = `${text.slice(0, found.start)}${tokens} ${text.slice(found.end)}`;
  }
  // Anything left that still looks like part of an address.
  text = text
    .split(/(?<=[.!?;,\n।])/)
    .map((piece) => (ADDRESS_HINT.test(piece) || /\b[a-z]{1,2}\s?[-/]\s?\d+|\d+\s?[-/]\s?[a-z]\b/i.test(piece) ? `${token("ADDR")} ` : piece))
    .join("")
    .replace(/(?<!\d)\d{3,}(?!\d)/g, () => token("NUM"));

  text = text.replace(
    /((?:my\s+name\s+is|mera\s+naam|en\s+peyar|मेरा\s+नाम|என்\s+பெயர்)\s+)([\p{L}\p{M}]+(?:\s+\p{Lu}[\p{L}\p{M}]+)?)/giu,
    (_m, lead: string) => lead + token("NAME"));
  const names = (options.names ?? []).flatMap((name) => name.normalize("NFC").split(/\s+/)).filter((part) => part.length >= 3);
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{M}<_])${escaped}(?![\\p{L}\\p{M}_])`, "giu"), () => token("NAME"));
  }
  // A capitalised word in the middle of a sentence is probably a name.
  const keep = new Set((options.keep ?? []).flatMap((value) => value.split(/\s+/)));
  text = text.replace(/(?<=[\p{L}\p{N},>]\s+)[A-Z][a-z]{2,}\b/gu, (word) => (NOT_NAMES.has(word) || keep.has(word) ? word : token("NAME")));
  return { masked: text.replace(/\s+/g, " ").trim(), address };
}
