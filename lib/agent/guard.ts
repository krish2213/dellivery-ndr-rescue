/** Checks AI-written text before a customer sees it. Templates do not need it, but are tested against it. */
const PROMISE =
  /refund|discount|cash\s?back|waive|waiver|compensat|guarantee|free\s+(?:delivery|shipping|of\s+cost)|\bfree\b|% ?off|coupon|voucher|paisa\s+wapas|paise\s+wapas|\bmuft\b|रिफंड|छूट|डिस्काउंट|कैशबैक|मुफ्त|मुफ़्त|गारंटी|पैसे\s+वापस|தள்ளுபடி|ரீஃபண்ட்|பணம்\s+திரும்ப|இலவச|கேஷ்பேக்|உத்தரவாத/i;
const NEGATION = /\b(?:can'?t|cannot|can\s+not|not|no|unable|never|don'?t|nahi|nahin|mudiyaathu|illa|illai)\b|नहीं|नही|முடியாது|இல்லை|இயலாது/i;
const DONE =
  /\b(?:booked|rescheduled|scheduled|updated|cancelled|canceled|returned|confirmed|completed|done|processed|delivered|dispatched|ho\s+gaya|ho\s+gayi|kar\s+diya|kar\s+di|pann(?:i)?tten|aayiduchu)\b|हो\s+गया|हो\s+गई|कर\s+दिया|कर\s+दी|செய்யப்பட்டது|மாற்றப்பட்டது|பதிவாகி/i;

export function makesPromise(text: string): boolean {
  return text.split(/[.!?।\n]|,\s*(?:but|lekin|par)\b|\bbut\b|\blekin\b|लेकिन|ஆனால்/i).some((part) => PROMISE.test(part) && !NEGATION.test(part));
}

export function isSafeReply(text: string): boolean {
  return (
    text.length > 0 && text.length <= 300 &&
    !makesPromise(text) && !DONE.test(text) &&
    !/<[A-Z]+_?\d*>|https?:|www\.|\d{5,}|\d\s*(?:am|pm|baje|बजे|மணி)\b/i.test(text) // placeholders, links, phone numbers, clock times
  );
}
