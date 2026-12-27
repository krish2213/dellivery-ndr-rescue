/**
 * Rules-only parser, ported from evals/rules_baseline.py and extended. It runs beside the AI on every
 * message, catches STOP and plain yes without a call, and takes over when no AI provider answers.
 * JavaScript's \b only knows Latin letters, so Hindi and Tamil patterns do without it.
 */
import type { Slot } from "../writes/actions.ts";
import type { DayRef, Intent, Language, Understanding } from "./types.ts";

const words = (text: string) => text.toLowerCase().normalize("NFC").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

const YES = new Set("yes yeah yep yup ya correct right ok okay sure confirm confirmed haan han haa ha ji sahi theek thik bilkul aama aamaa aam amaam sari seri हाँ हां जी सही ठीक बिल्कुल ஆம் ஆமாம் ஆமா சரி".split(" "));
const YES_FILLER = new Set("hai he please bhai bhaiya sir madam it is that's thats that s thanks thank you है भाई अंகण ங்க".split(" "));

/** "Yes, correct", "Haan sahi hai", "ஆம், சரி": only agreement, no request. */
export function isPlainYes(text: string): boolean {
  const all = words(text);
  return all.length > 0 && all.length <= 6 && all.some((w) => YES.has(w)) && all.every((w) => YES.has(w) || YES_FILLER.has(w));
}
/** Only a thumbs-up, OK hand, tick or folded hands. Counts as yes only while a question waits for one. */
export const isYesEmoji = (text: string) => /^(?:(?:\u{1F44D}|\u{1F44C}|\u{2705}|\u{1F64F})[\u{1F3FB}-\u{1F3FF}\uFE0F]*\s*)+$/u.test(text.trim());
const startsWithYes = (text: string) => YES.has(words(text)[0] ?? "");

const STOP = new Set([
  "stop", "unsubscribe", "stop please", "please stop", "stop stop", "stop it", "band karo", "band kar do", "बंद करो", "बंद करें", "बंद कीजिए", "बंद कर दो",
  "रुको", "स्टॉप", "நிறுத்து", "நிறுத்துங்கள்", "ஸ்டாப்", "niruthu", "niruthunga",
]);
/** STOP as the whole message. */
export const isExactStop = (text: string) => STOP.has(words(text).join(" "));

const OPT_OUT =
  /\bstop\s+(?:sending|messag\w*|texting|contacting|these|the\s+messages|bhejna|msg\w*)|\bunsubscribe\b|\b(?:message|msg|sms)\w*\s+(?:bhejna\s+|karna\s+)?(?:band\s+kar|mat\s+(?:bhej|kar))|\b(?:don'?t|do\s+not|never)\s+(?:message|text|contact|msg)\b|(?:मैसेज|मेसेज|संदेश)\s*(?:भेजना\s*)?(?:बंद|मत)|(?:மெசேஜ்|செய்தி)\S*\s*(?:அனுப்பாதீர்கள்|அனுப்ப\s*வேண்டாம்|நிறுத்து)/i;
const ABUSE =
  /\b(?:idiots?|useless|stupid|morons?|bastards?|fuck\w*|shit|bullshit|worst\s+company|go\s+to\s+hell|bekaa?r|pagal|dimaa?g|saal[ae]|saalo|harami|chutiy\w*|kutt[ae]|kamin[ae]|gadh[ae]|bewakoof\s+(?:ho|log)|muttal|loosu)\b|बेकार|बेवकूफ|पागल|साले|कमीने|परेशान\s*मत|दिमाग|பயனற்ற|முட்டாள்|தொல்லை/i;
const MONEY = /discount|refund|cash\s?back|% ?off|\bfree\b|\bmuft\b|छूट|रिफंड|डिस्काउंट|मुफ्त|தள்ளுபடி|ரீஃபண்ட்|இலவச/i;
const ALREADY_PAID = /already\s+paid|paid\s+already|pehle\s+hi\s+pay|payment\s+(?:kar\s+diya|ho\s+gaya|already\s+done)|पैसे\s+दे\s+दिए|ஏற்கனவே\s+(?:பணம்|செலுத்தி)/i;
const PREPAID = /\bupi\b|\bonline\b|\bgpay\b|\bphonepe\b|\bpaytm\b|payment\s+link|ऑनलाइन|यूपीआई|ஆன்லைன|யுபிஐ/i;
const NOT_ORDERED = /never\s+ordered|did\s?n[o']?t\s+order|not\s+my\s+order|order\s+(?:hi\s+)?nahi|order\s+panna(?:la|vey)|ऑर्डर\s+नहीं|ऑर्डर\s+ही\s+नहीं|ஆர்டர்\s+செய்யவில்லை/i;
const REFUSE = /don'?t\s+(?:want|need)|do\s+not\s+want|return\s+(?:it|this|the|kar)|\bcancel|nahi\s+chahiye|nahin\s+chahiye|wapas\s+(?:le|kar|bhej)|\bvendam\b|\bvenda\b|नहीं\s+चाहिए|वापस|रद्द|வேண்டாம்|ரத்து|திருப்பி/i;
const DISPUTE = /(?:nobody|no\s?one|koi|कोई)\s+(?:\S+\s+)?(?:came|called|visited|(?:bhi\s+)?nahi\S*\s+aa?y\w*|नहीं\s+आया)|never\s+came|fake\s+(?:attempt|remark|update)|\bfake\b|jhoot|झूठ|யாரும்\s+வரவில்லை|yaarum\s+varal/i;
const HUMAN = /\b(?:human|agent|customer\s+care|real\s+person|call\s+me|manager|insaan)\b|talk\s+to\s+(?:someone|a\s+person)|baat\s+kara|बात\s+करा|कॉल\s+करो|பேச\s+வேண்டும்/i;
const WRONG_PERSON = /wrong\s+number|galat\s+number|not\s+my\s+number|गलत\s+नंबर|தவறான\s+(?:எண்|நம்பர்)|wrong\s+person/i;
const DENY = /^\s*(?:no|nope|nahi|nahin|na|wrong|galat|illa|illai|नहीं|नही|गलत|இல்லை|தவறு)(?![\p{L}\p{M}])/iu;
const WANTS_DELIVERY = /\b(?:deliver|redeliver|send|bring|bhej\w*|aa\s+ja\w*|aana|le\s+aa\w*|come|dobara|kondu|anupp\w*|vaanga|available|works|reschedule)\b|भेज|आ\s*जा|ले\s*आ|அனுப்ப|வாருங்கள்|வாங்க(?!ு)|கொண்டு/i;

const lastMatch = <T>(text: string, table: [T, RegExp][]): T | null => {
  let best: { at: number; value: T } | null = null;
  for (const [value, pattern] of table) {
    for (const m of text.matchAll(new RegExp(pattern.source, "gi"))) if (!best || m.index >= best.at) best = { at: m.index, value };
  }
  return best && best.value;
};

const SLOTS: [Slot, RegExp][] = [
  ["morning", /\bmorning|\bsubah|\bsaver[ae]|\bkaa?lai(?:la)?\b|सुबह|सवेरे|காலை/],
  ["afternoon", /\bafter\s?noon|\bnoon\b|\bdopa?ha?r|\bma[dt]h?iyam|दोपहर|மதியம்/],
  ["evening", /\bevening|\btonight|\bnight\b|\bshaa?m\b|\braat\b|\bmaalai|\bs[ay]+ang[ae]?lam|शाम|रात|மாலை|சாயங்காலம்|இரவு/],
];

function slotOf(text: string): Slot | null {
  const named = lastMatch(text.replace(/good\s+(?:morning|afternoon|evening|night)/gi, " "), SLOTS);
  if (named) return named;
  const clock = /(?<!\d)(\d{1,2})(?::\d\d)?\s*(am|pm|baje|o'?clock|mani|बजे|மணி)/i.exec(text) ?? /\b(?:after|by|before|around)\s+(\d{1,2})\b(?!\s*(?:days|dec|jan|\/))/i.exec(text);
  if (!clock) return null;
  let hour = Number(clock[1]);
  const unit = (clock[2] ?? "").toLowerCase();
  if (hour > 23) return null;
  if (unit === "pm" && hour < 12) hour += 12;
  else if (unit !== "am" && hour < 8) hour += 12; // "5 baje" is 5 pm
  return hour < 12 ? "morning" : hour < 16 ? "afternoon" : "evening";
}

const offset = (days: number): DayRef => ({ kind: "offset", days });
const weekday = (n: number): DayRef => ({ kind: "weekday", weekday: n });
// "Day after tomorrow" is removed from the text before "tomorrow" is looked for.
const DAY_AFTER = /day\s+after\s+tomm?orr?ow|day\s+after\s+tmrw|\bparso+n?\b|\bnaa?lai(?:kku)?\s*ma[rl]u\s*naa?l|परसों|நாளை\s*மறுநாள்|நாளை\s*மறுதினம்/;
const DAYS: [DayRef, RegExp][] = [
  [offset(2), DAY_AFTER],
  [offset(1), /\btomm?orr?ow\b|\btmrw?\b|\btmw\b|\bkal\b|\bnaa?lai(?:kku|ku)?\b|\bnaa?laiku\b|कल|நாளை/],
  [offset(3), /\b(?:in|after)\s+(?:3|three)\s+days|\b(?:3|teen)\s+din\s+(?:baad|ke)|तीन\s+दिन|மூன்று\s+நாள்/],
  [offset(4), /\b(?:in|after)\s+(?:4|four)\s+days|\b(?:4|chaa?r)\s+din\s+(?:baad|ke)/],
  [offset(7), /\bnext\s+week|\bagle\s+hafte|\b(?:a|one)\s+week\b|अगले\s+हफ्ते|அடுத்த\s+வாரம்/],
  [weekday(1), /\bmon(?:day)?\b|\bsomvaa?r|सोमवार|திங்கள்|திங்கட்/],
  [weekday(2), /\btue(?:s(?:day)?)?\b|\bmangalvaa?r|मंगलवार|செவ்வாய்/],
  [weekday(3), /\bwed(?:nesday)?\b|\bbudhvaa?r|बुधवार|புதன்/],
  [weekday(4), /\bthu(?:rs(?:day)?)?\b|\bguruvaa?r|\bbrihaspativaa?r|गुरुवार|வியாழன்/],
  [weekday(5), /\bfri(?:day)?\b|\bshukravaa?r|शुक्रवार|வெள்ளி/],
  [weekday(6), /\bsaturday\b|\bshanivaa?r|शनिवार|சனி/],
  [weekday(0), /\bsundays?\b|\bravivaa?r|\bitvaa?r|\bitwaa?r|रविवार|इतवार|ஞாயிறு|ஞாயிற்று/],
];
const TODAY: [DayRef, RegExp][] = [[offset(0), /\btoday\b|\baaj\b|\btonight\b|\binn?ikk?u\b|\bindru\b|आज|இன்று|இன்னைக்கு/]];
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

function dayOf(text: string, slot: Slot | null): DayRef | null {
  // "kal koi nahi aaya" is a complaint about yesterday, not a date.
  const future = text.replace(/(?:\bkal\b|कल|\bparso\b|परसों)[^.,!?।]*(?:nahi\S*\s+aa?y\w*|नहीं\s+आया|nobody|no\s?one)|yesterday/gi, " ");
  const named = future.match(/(?<!\d)(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/i)
    ?? future.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?!\d)/i);
  if (named) {
    const [d, m] = /^\d/.test(named[1]) ? [named[1], named[2]] : [named[2], named[1]];
    return date(Number(d), MONTHS.indexOf(m.toLowerCase()) + 1);
  }
  const numeric = future.match(/(?<![\d/])(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?(?![\d/])/);
  if (numeric) return date(Number(numeric[1]), Number(numeric[2]));
  const plain = future.match(/(?<!\d)(\d{1,2})\s*(?:tarikh|taareekh|तारीख|தேதி)|\bon\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b/i);
  if (plain) return date(Number(plain[1] ?? plain[2]), null);
  const afterPhrases = future.replace(new RegExp(DAY_AFTER.source, "gi"), (m) => "\u0001".padEnd(m.length));
  const found = lastMatch(afterPhrases, [[offset(2), /\u0001/], ...DAYS.slice(1)]);
  if (found) return found;
  return slot || WANTS_DELIVERY.test(text) ? lastMatch(future, TODAY) : null;
}
const date = (day: number, month: number | null): DayRef | null =>
  day >= 1 && day <= 31 && (month === null || (month >= 1 && month <= 12)) ? { kind: "date", day, month } : null;

const HINGLISH = new Set("hai hain ho hoon nahi nahin kya kyun kyu kaise kab kaun mein main mera meri mujhe aap tum tumhara karo kar karna kardo do de dena bhej bhejo bhejna bhejdo chahiye kal parso shaam subah dopahar ghar pe par ko ka ki ke se aur bhi abhi haan han theek thik sahi acha accha ek yeh ye woh wo bhai bhaiya paisa paise lunga lenge wapas aao aana jao raha rahi tha thi baar baje baad batao galat pata aaj hi mat le loge toh kitna kitne log sirf bas agar pehle phir jeeta kisne chalega milega".split(" "));
const TANGLISH = new Set("naalai nalaikku naalaiku nalaiku marunaal kaalai kaalaila maalai maalaila madhiyam vaanga vanga anuppunga anuppu venum vendam venda illa illai irukku panna pannunga panren pannalama enna eppo naan enaku enakku unga ungal sari seri aama aamaa inga veetla veedu kudunga mudiyuma romba thevai varala yaarum yaar innaiku innikku podhum kondu".split(" "));
const NEUTRAL = new Set("stop ok okay yes no hi hello hey upi sorry thanks please hmm num addr pin lmk phone name email cod".split(" "));

/** Also English words, so they only count next to a clear Hindi word. */
const ALSO_ENGLISH = new Set("do me main to log hi the are par bas teen".split(" "));
const hinglishWords = (all: string[]) => {
  const hits = all.filter((w) => HINGLISH.has(w));
  return hits.some((w) => !ALSO_ENGLISH.has(w)) ? hits.length : 0;
};

/** Null when the message does not show a language: "STOP", a pincode, an address. Expects masked text. */
export function languageOf(masked: string): Language | null {
  const text = masked.replace(/<[A-Z]+_\d+>/g, " ");
  if (/\p{Script=Tamil}/u.test(text)) return "ta";
  if (/\p{Script=Devanagari}/u.test(text)) return "hi";
  const all = words(text).filter((w) => /^[a-z]+$/.test(w) && !NEUTRAL.has(w));
  if (!all.length) return null;
  const [hindi, tamil] = [hinglishWords(all) / all.length, all.filter((w) => TANGLISH.has(w)).length / all.length];
  if (tamil > hindi && tamil >= 0.2) return "tanglish";
  if (hindi >= 0.25) return "hinglish";
  return all.some((w) => w.length > 2) ? "en" : null;
}

/** True if a Latin-script message has at least one common Hindi or Tamil word. */
export const hasRomanIndianWord = (masked: string) => {
  const all = words(masked);
  return hinglishWords(all) > 0 || all.some((w) => TANGLISH.has(w));
};

/** Only words that carry no place name, such as "theek nahi" or "hello". */
export const isSmallTalk = (text: string) => words(text).every((w) => HINGLISH.has(w) || TANGLISH.has(w) || NEUTRAL.has(w) || YES.has(w) || YES_FILLER.has(w));

/** `text` is the raw message: this runs locally. `masked` is only used to detect the language. */
export function parseRules(text: string, masked = text): Understanding & { explicitOptOut: boolean } {
  const intents: Intent[] = [];
  const has = (pattern: RegExp) => pattern.test(text);
  const slot = slotOf(text);
  const day = dayOf(text, slot);
  const explicitOptOut = isExactStop(text) || (has(OPT_OUT) && !/(?:don'?t|do\s+not|mat)\s+stop/i.test(text));
  const abusive = has(ABUSE);
  if (explicitOptOut) intents.push("opt_out");
  if (has(WRONG_PERSON)) intents.push("wrong_person");
  if (day || slot || (has(WANTS_DELIVERY) && !has(REFUSE) && !has(NOT_ORDERED) && !has(PREPAID))) intents.push("reschedule");
  if (has(ALREADY_PAID)) intents.push("already_paid");
  else if (has(PREPAID)) intents.push("go_prepaid");
  if (has(MONEY)) intents.push("wants_discount_or_refund");
  if (has(DISPUTE)) intents.push("dispute_attempt");
  if (has(HUMAN)) intents.push("wants_human");
  if (!day && !slot && !explicitOptOut) {
    if (has(NOT_ORDERED)) intents.push("not_ordered");
    else if (has(REFUSE)) intents.push("refuse");
  }
  if (isPlainYes(text) || startsWithYes(text)) intents.push("confirm");
  else if (has(DENY) && !has(REFUSE)) intents.push("deny");
  if (!intents.length && !abusive && words(text).filter((w) => /\p{L}/u.test(w)).length >= 3) intents.push("off_topic");
  return { source: "rules", language: languageOf(masked), intents, day, slot, abusive, reply: null, explicitOptOut };
}
