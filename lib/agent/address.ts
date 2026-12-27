/** Finds addresses locally, so they never reach an LLM. */
import type { AddressParts } from "./types.ts";

export const CITY_PREFIX: Record<string, string> = {
  "110": "Delhi", "302": "Jaipur", "226": "Lucknow", "800": "Patna", "400": "Mumbai",
  "411": "Pune", "500": "Hyderabad", "560": "Bengaluru", "600": "Chennai", "641": "Coimbatore",
};
const CITY_NAMES: [string, RegExp][] = [
  ["Delhi", /^(?:new\s+)?delhi$|^(?:नई\s+)?दिल्ली$/i], ["Jaipur", /^jaipur$|^जयपुर$/i], ["Lucknow", /^lucknow$|^लखनऊ$/i],
  ["Patna", /^patna$|^पटना$/i], ["Mumbai", /^(?:navi\s+)?mumbai$|^bombay$|^मुंबई$/i], ["Pune", /^pune$|^पुणे$/i],
  ["Hyderabad", /^hyderabad$|^हैदराबाद$/i], ["Bengaluru", /^beng[ae]luru$|^bangalore$|^बेंगलुरु$/i],
  ["Chennai", /^chennai$|^சென்னை$/i], ["Coimbatore", /^coimbatore$|^kovai$|^கோயம்புத்தூர்$/i],
];
export const cityOfPincode = (pincode: string) => CITY_PREFIX[pincode.slice(0, 3)] ?? null;
const cityNamed = (text: string) => CITY_NAMES.find(([, pattern]) => pattern.test(text.trim()))?.[0] ?? null;

/** Words that mark a piece of text as an address. */
export const ADDRESS_HINT =
  /\b(?:flat|house|h\.?\s?no|plot|door|sector|street|road|rd|nagar|colony|lane|cross|apartments?|apts?|block|floor|gali|mohalla|layout|phase|extension|enclave|vihar|society|towers?|building|bldg|landmark|near|opposite|opp|behind|beside|next\s+to|ke\s+paas|ke\s+pass|ke\s+saa?mne|ke\s+peeche|mandir|temple|chowk|kitta|pakkathula|pakkathil|theru|makaan)\b|मकान|गली|नगर|कॉलोनी|सेक्टर|के\s+पास|के\s+सामने|के\s+पीछे|मंदिर|फ्लैट|रोड|தெரு|நகர்|வீட்டு\s*எண்|அருகில்|எதிரில்|சாலை|கோவில்|பிளாட்/i;
const PIN_WORD = "(?:pin\\s?code|pin|पिन\\s?कोड|पिन|பின்\\s?கோடு|பின்)";
const PIN_WORD_BEFORE = new RegExp(`${PIN_WORD}\\s*(?:is|hai|no\\.?|number|:|-|है)?\\s*$`, "i");
const LANDMARK_BEFORE = /(?:^|[,\s]+)(?:(near|landmark(?:\s+is)?)|(opposite|opp\.?|behind|beside|next\s+to))\s*:?\s+(?!\d)([^,.।]+)/i;
const LANDMARK_AFTER = /(?:^|[,.।]\s*)([^,.।]+?)\s*(?:ke\s+paas|ke\s+pass|ke\s+saa?mne|ke\s+peeche|kitta|pakkathula|pakkathil|के\s+पास|के\s+सामने|के\s+पीछे|அருகில்|எதிரில்)(?:\s+(?:hai|he|है))?/i;
const LANDMARK_LEAD = /^(?:(?:the|my|mera|ghar|house|home|is|it|it's|its|hai|we|are|am|i|live|मेरा|घर|वो|என்|வீடு)\s+)+/i;
const LINE_LEAD = /^(?:(?:sorry|yes|no|haan|nahi|please|it\s+is|it's|its|change|update|to|deliver|send|माफ़\s+कीजिए|है|हाँ|மன்னிக்கவும்)(?=[\s,:])[\s,:]*)+/i;
const ADDRESS_WORD_LEAD = /^.*?(?:\baddress|\bpata|पता|முகவரி)(?:\s+(?:is|hai|to|as|should\s+be|है))?\s*[:,-]?\s*/i;
const SCHEDULE = /[,\s]+(?:(?:and|aur|please|pls|then|और)\s+)*(?:deliver|bring|come|send|bhej|kal|parso|tomorrow|today|aaj|day\s+after|naalai|कल|परसों|நாளை)(?=[\s,.]|$).*$/i;

export type FoundAddress = { parts: AddressParts; start: number; end: number };

const tidy = (text: string) => text.replace(/^[\s,:;-]+|[\s,:;-]+$/g, "").replace(/\s+/g, " ");

/** `awaiting` is what we asked for. After asking for an address, free text counts as one. */
export function findAddress(text: string, awaiting?: "address" | "pincode"): FoundAddress | null {
  const expecting = awaiting === "address";
  const pin = findPincode(text, awaiting !== undefined);
  let end = pin ? pin.index : text.length;
  let start = 0;

  let area = text.slice(0, end);
  if (pin && !/\d/.test(area) && !ADDRESS_HINT.test(area)) {
    // Either only a pincode, or the address comes after it.
    const after = text.slice(pin.index + pin.raw.length);
    if (/\d/.test(after.replace(SCHEDULE, "")) && ADDRESS_HINT.test(after)) {
      const rest = findAddress(after);
      if (rest) return { parts: { ...rest.parts, pincode: pin.value }, start: pin.index, end: pin.index + pin.raw.length + rest.end };
    }
    if (!expecting || !tidy(area.replace(PIN_WORD_BEFORE, "")).includes(" ") || /^\W*(?:sorry|it|it's|its|pin|pincode|correct|sahi|माफ़|மன்னிக்கவும்)/i.test(area)) {
      return { parts: { pincode: pin.value }, start: pin.index, end: pin.index + pin.raw.length };
    }
  }
  if (!pin) {
    const landmark = LANDMARK_BEFORE.test(area) || LANDMARK_AFTER.test(area);
    const numbered = /\d/.test(area) && ADDRESS_HINT.test(area);
    if (!landmark && !numbered && !expecting) return null;
    if (expecting && !landmark && !numbered && !/\d/.test(area) && area.trim().split(/\s+/).length < 2) return null;
  }

  // Start at the sentence that holds the first number ("House no is missing. Full address: B-17, …").
  const firstDigit = area.search(/\d/);
  if (firstDigit > 0) {
    for (const m of area.slice(0, firstDigit).matchAll(/(?<!\bno)(?<!\bh)(?<!\bopp)[.।:!?]\s+/gi)) start = m.index + m[0].length;
  }
  area = area.slice(start);
  if (!pin) {
    const stop = /(?<!\bno)(?<!\bh)(?<!\bopp)[.।!?;\n](?:\s|$)/i.exec(area);
    if (stop) area = area.slice(0, stop.index);
    area = area.replace(SCHEDULE, "");
    end = start + area.length;
  }
  if (ADDRESS_WORD_LEAD.test(area)) {
    const lead = ADDRESS_WORD_LEAD.exec(area)![0];
    const digit = area.search(/\d/);
    if (digit < 0 || lead.length <= digit) area = area.slice(lead.length);
  }
  area = area.replace(PIN_WORD_BEFORE, "").replace(LINE_LEAD, "");

  const parts: AddressParts = {};
  const before = LANDMARK_BEFORE.exec(area);
  const after = before ? null : LANDMARK_AFTER.exec(area);
  const found = before ?? after;
  if (found) {
    const name = tidy((before ? before[3] : after![1]).replace(LANDMARK_LEAD, ""));
    if (name) parts.landmark = before?.[2] ? `${before[2].toLowerCase()} ${name}` : name;
    area = `${area.slice(0, found.index)}, ${area.slice(found.index + found[0].length)}`;
  }
  const pieces = area.split(",").map(tidy).filter(Boolean);
  const city = pieces.length ? cityNamed(pieces[pieces.length - 1]) : null;
  if (city) {
    parts.city = city;
    pieces.pop();
  }
  const line1 = pieces.join(", ");
  // Without a number or an address word, what is left is chat ("my house is"), not an address line.
  if (line1 && (/\d/.test(line1) || (expecting && !parts.landmark) || (pin && ADDRESS_HINT.test(line1)))) parts.line1 = line1;
  if (pin) {
    parts.pincode = pin.value;
    end = pin.index + pin.raw.length;
  }
  return Object.keys(parts).length ? { parts, start, end } : null;
}

function findPincode(text: string, expecting: boolean): { value: string; raw: string; index: number } | null {
  const runs = [...text.matchAll(/(?<![\d₹])(\d{3}\s\d{3}|\d{4,7})(?!\d)/g)].map((m) => ({ raw: m[0], value: m[0].replace(/\s/g, ""), index: m.index }));
  const named = runs.find((run) => PIN_WORD_BEFORE.test(text.slice(0, run.index)));
  if (named) return named;
  if (/\botp\b/i.test(text)) return null;
  const six = runs.filter((run) => run.value.length === 6).at(-1);
  if (six) return six;
  // A wrong length counts only at the end of something that looks like an address, or when we asked for it.
  const last = runs.at(-1);
  if (!last || (last.value.length === 4 && !expecting)) return null;
  const head = text.slice(0, last.index);
  return expecting || (ADDRESS_HINT.test(head) && /\d/.test(head)) ? last : null;
}

/** "flat 402, not 204" / "204 nahi, 402": swaps the number inside the address we have. Null if it does not apply. */
export function correctNumber(line1: string, text: string): string | null {
  const m = /(?<!\d)(\d+[a-z]?)\s*,?\s*(?:hai\s*,?\s*)?(?:not|nahi|nahin|नहीं|illa|illai|இல்லை)\s*,?\s*(\d+[a-z]?)(?![\da-z])/i.exec(text);
  if (!m) return null;
  const parts = line1.split(/(\d+[a-z]?)/i);
  for (const [wrong, right] of [[m[2], m[1]], [m[1], m[2]]]) {
    const at = parts.findIndex((part) => part.toLowerCase() === wrong.toLowerCase());
    if (at >= 0) return parts.with(at, right).join("");
  }
  return null;
}

/** Hides house numbers in an address the customer did not just type. */
export const maskLine = (line1: string) => line1.replace(/\d/g, "•");
