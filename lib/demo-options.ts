/** Choices on the demo page. Safe to use in the browser. */
import type { Language } from "./agent/types.ts";

export const SCENARIOS = [
  { id: "unreachable", reason: "CUSTOMER_NOT_REACHABLE", label: "Missed delivery", first: "tomorrow" },
  { id: "address", reason: "ADDRESS_ISSUE", label: "Address problem", first: "address" },
  { id: "cash", reason: "COD_NOT_READY", label: "Cash not ready", first: "online" },
  { id: "refused", reason: "CUSTOMER_REFUSED", label: "Refused at the door", first: "cancel" },
  { id: "later", reason: "FUTURE_DELIVERY_REQUESTED", label: "Asked for later", first: "tomorrow" },
] as const;
export type ScenarioId = (typeof SCENARIOS)[number]["id"];

type Replies = { yes: string; no: string; tomorrow: string; morning: string; address: string; online: string; cancel: string; person: string };
export const QUICK: Record<Language, Replies> = {
  en: { yes: "Yes, correct", no: "No, change it", tomorrow: "Tomorrow evening please", morning: "Make it morning", address: "Flat 302, Shanti Apartments, near SBI ATM, Mumbai 400021", online: "Can I pay online?", cancel: "I never ordered this", person: "I want to talk to a person" },
  hinglish: { yes: "Haan sahi hai", no: "Nahi, badal do", tomorrow: "Kal shaam ko bhej do", morning: "Subah kar do", address: "Flat 302, Shanti Apartments, SBI ATM ke paas, Mumbai 400021", online: "Kya main online pay kar sakta hoon?", cancel: "Maine yeh order nahi kiya", person: "Kisi insaan se baat karni hai" },
  hi: { yes: "हाँ, सही है", no: "नहीं, बदल दो", tomorrow: "कल शाम को भेज दो", morning: "सुबह कर दो", address: "फ्लैट 302, शांति अपार्टमेंट, SBI ATM के पास, मुंबई 400021", online: "क्या मैं ऑनलाइन भुगतान कर सकता हूँ?", cancel: "मैंने यह ऑर्डर नहीं किया", person: "मुझे किसी इंसान से बात करनी है" },
  ta: { yes: "ஆம், சரி", no: "இல்லை, மாற்றுங்கள்", tomorrow: "நாளை மாலை அனுப்புங்கள்", morning: "காலையில் வாருங்கள்", address: "Flat 302, Shanti Apartments, SBI ATM அருகில், Mumbai 400021", online: "ஆன்லைனில் பணம் செலுத்தலாமா?", cancel: "நான் இதை ஆர்டர் செய்யவில்லை", person: "ஒரு நபரிடம் பேச வேண்டும்" },
  tanglish: { yes: "Aama, correct", no: "Illa, maathunga", tomorrow: "Naalaikku evening anuppunga", morning: "Kaalaila vaanga", address: "Flat 302, Shanti Apartments, SBI ATM pakkathula, Mumbai 400021", online: "Online la pay pannalama?", cancel: "Naan idha order pannala", person: "Oru aal kitta pesanum" },
};
