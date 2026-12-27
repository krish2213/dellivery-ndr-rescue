import type { Slot } from "../writes/actions.ts";
import { weekdayOf, type DateIssue } from "./dates.ts";
import type { Language } from "./types.ts";

export type Opener = "missed" | "later" | "no_cash" | "address" | "landmark" | "pincode" | "not_ordered" | "refused";

type Strings = {
  weekdays: string[];
  months: string[];
  slots: Record<Slot, string>;
  hello: (brand: string, item: string) => string;
  /** Added to the opener of brands with a warm tone. */
  warm: string;
  reminder: (brand: string, item: string) => string;
  opener: Record<Opener, string>;
  secondTry: string;
  stopHint: string;
  /** Joins read-back parts into a sentence that "Yes, correct" answers. */
  confirm: (parts: string[]) => string;
  toReattempt: (when: string) => string;
  toAddress: (address: string) => string;
  toPrepaid: string;
  toReturn: string;
  issue: Record<DateIssue, (last: string) => string>;
  cityMismatch: (pincode: string, city: string, other: string) => string;
  doneReattempt: (when: string) => string;
  doneAddress: string;
  donePrepaid: string;
  doneReturn: string;
  askSchedule: string;
  askAddress: string;
  askPincodeInvalid: string;
  askPincodeMissing: string;
  askPincodeUnserviceable: (pincode: string) => string;
  canAddLandmark: string;
  askChange: string;
  askChoice: string;
  noted: string;
  noPromise: string;
  paidRefund: string;
  disputed: string;
  abuse: string;
  optedOut: string;
  offTopic: string;
  unclear: string;
  handoff: string;
  wrongPerson: string;
  alreadyBooked: (when: string) => string;
  alreadyReturned: string;
};

const EN_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const STRINGS: Record<Language, Strings> = {
  en: {
    weekdays: EN_WEEKDAYS, months: EN_MONTHS,
    slots: { morning: "morning", afternoon: "afternoon", evening: "evening" },
    hello: (brand, item) => `Hello, this is Dellivery's automated assistant about your ${brand} order (${item}).`,
    warm: "Sorry about the trouble with this delivery.",
    reminder: (brand, item) => `A short reminder about your ${brand} order (${item}).`,
    opener: {
      missed: "We tried to deliver it but missed you. Which day and slot suit you: morning, afternoon or evening?",
      later: "You asked us to come later. Which day and slot suit you: morning, afternoon or evening?",
      no_cash: "The cash was not ready when we came. You can pay online instead, or tell us a day to come back for cash.",
      address: "We could not deliver because the house number is missing. Please send your house number, a landmark and the pincode.",
      landmark: "We could not find your address. Please send a landmark, with your house number and pincode.",
      pincode: "The pincode on your order does not match the address. Please send the correct pincode, with your house number and a landmark.",
      not_ordered: "We were told this order may not be yours. Should we deliver it again, or return it to the seller?",
      refused: "It was not accepted at the door. Should we deliver it again, or return it to the seller?",
    },
    secondTry: "This was our second attempt.",
    stopHint: "Reply STOP to get no more messages.",
    confirm: (parts) => `Please confirm: ${parts.join("; ")}. Correct?`,
    toReattempt: (when) => `deliver on ${when}`,
    toAddress: (address) => `change the address to ${address}`,
    toPrepaid: "switch to online payment, and you will get the payment link",
    toReturn: "return this order to the seller",
    issue: {
      sunday: () => "We do not deliver on Sundays.",
      too_far: (last) => `We can only book up to ${last}.`,
      past: () => "That day has already passed.",
      slot_passed: () => "It is too late for that slot today.",
    },
    cityMismatch: (pin, city, other) => `Pincode ${pin} is in ${city}, not ${other}.`,
    doneReattempt: (when) => `Done. Your delivery is booked for ${when}.`,
    doneAddress: "Done. Your address is updated.",
    donePrepaid: "Done. Your order is switched to online payment, and the payment link is on its way to you.",
    doneReturn: "Done. This order will be returned to the seller. You do not need to do anything.",
    askSchedule: "Which day and slot suit you for delivery: morning, afternoon or evening?",
    askAddress: "Please send your house number and street, a landmark and the 6-digit pincode.",
    askPincodeInvalid: "That pincode does not look right; it should have 6 digits. I have kept the rest of your address. What is the correct pincode?",
    askPincodeMissing: "Thank you. What is the 6-digit pincode for this address?",
    askPincodeUnserviceable: (pin) => `Sorry, we do not deliver to pincode ${pin}. Is there another address or pincode we can use?`,
    canAddLandmark: "You can also add a landmark.",
    askChange: "No problem. What should I change?",
    askChoice: "Should we deliver it again, or return it to the seller?",
    noted: "I have noted your request. Our team will confirm it with you.",
    noPromise: "Sorry, I cannot offer discounts or refunds.",
    paidRefund: "Thank you for telling us. I have passed your payment question to our team, who will check it and contact you.",
    disputed: "I am sorry about that. I have reported that nobody came.",
    abuse: "We are sorry for the trouble. I will not take more of your time. If you need help, our support team is here for you.",
    optedOut: "You will not get any more messages from us about this. Thank you.",
    offTopic: "Sorry, I can only help with this delivery.",
    unclear: "Sorry, I did not understand that.",
    handoff: "I have passed this to our team. They will contact you soon.",
    wrongPerson: "Sorry for the trouble. I have told our team that this number may be wrong.",
    alreadyBooked: (when) => `Your delivery is booked for ${when}. If you want a different day or slot, just tell me.`,
    alreadyReturned: "This order is already being returned to the seller, so I cannot book a delivery. Our team will contact you.",
  },
  hinglish: {
    weekdays: EN_WEEKDAYS, months: EN_MONTHS,
    slots: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
    hello: (brand, item) => `Namaste, main Dellivery ka automated assistant hoon, aapke ${brand} order (${item}) ke baare mein.`,
    warm: "Is delivery mein hui pareshani ke liye maaf kijiye.",
    reminder: (brand, item) => `Aapke ${brand} order (${item}) ke baare mein ek chhota sa reminder.`,
    opener: {
      missed: "Hum delivery ke liye aaye the, par aap mile nahi. Kaun sa din aur time theek rahega: subah, dopahar ya shaam?",
      later: "Aapne baad mein aane ko kaha tha. Kaun sa din aur time theek rahega: subah, dopahar ya shaam?",
      no_cash: "Jab hum aaye tab cash ready nahi tha. Aap online pay kar sakte hain, ya bataiye cash lene kis din aayein.",
      address: "Ghar ka number na hone se delivery nahi ho payi. Kripya ghar ka number, landmark aur pincode bhejiye.",
      landmark: "Hume aapka address nahi mila. Kripya landmark, ghar ka number aur pincode bhejiye.",
      pincode: "Order ka pincode address se match nahi karta. Kripya sahi pincode, ghar ka number aur landmark bhejiye.",
      not_ordered: "Hume bataya gaya ki shayad yeh order aapka nahi hai. Dobara deliver karein, ya seller ko return kar dein?",
      refused: "Order darwaze par liya nahi gaya. Dobara deliver karein, ya seller ko return kar dein?",
    },
    secondTry: "Yeh hamari doosri koshish thi.",
    stopHint: "Messages band karne ke liye STOP likhiye.",
    confirm: (parts) => `Confirm kijiye: ${parts.join("; ")}. Sahi hai?`,
    toReattempt: (when) => `delivery ${when} ko`,
    toAddress: (address) => `naya address ${address}`,
    toPrepaid: "online payment, aur payment link aapko mil jayega",
    toReturn: "yeh order seller ko return",
    issue: {
      sunday: () => "Sunday ko delivery nahi hoti.",
      too_far: (last) => `Hum sirf ${last} tak book kar sakte hain.`,
      past: () => "Woh din nikal chuka hai.",
      slot_passed: () => "Aaj us time ke liye der ho chuki hai.",
    },
    cityMismatch: (pin, city, other) => `Pincode ${pin} ${city} ka hai, ${other} ka nahi.`,
    doneReattempt: (when) => `Ho gaya. Aapki delivery ${when} ke liye book hai.`,
    doneAddress: "Ho gaya. Aapka address update ho gaya hai.",
    donePrepaid: "Ho gaya. Order online payment par kar diya hai, payment link aapko mil jayega.",
    doneReturn: "Ho gaya. Yeh order seller ko return ho jayega. Aapko kuch nahi karna hai.",
    askSchedule: "Delivery ke liye kaun sa din aur time theek rahega: subah, dopahar ya shaam?",
    askAddress: "Kripya ghar ka number aur street, landmark aur 6 digit ka pincode bhejiye.",
    askPincodeInvalid: "Yeh pincode sahi nahi lag raha, 6 digit hone chahiye. Baaki address maine rakh liya hai. Sahi pincode kya hai?",
    askPincodeMissing: "Dhanyavaad. Is address ka 6 digit ka pincode kya hai?",
    askPincodeUnserviceable: (pin) => `Maaf kijiye, pincode ${pin} par hum deliver nahi karte. Koi doosra address ya pincode hai?`,
    canAddLandmark: "Aap landmark bhi bata sakte hain.",
    askChange: "Koi baat nahi. Kya badalna hai?",
    askChoice: "Dobara deliver karein, ya seller ko return kar dein?",
    noted: "Maine aapki request note kar li hai. Hamari team aapko confirm karegi.",
    noPromise: "Maaf kijiye, main discount ya refund nahi de sakta.",
    paidRefund: "Batane ke liye dhanyavaad. Aapka payment ka sawaal team ko bhej diya hai. Woh check karke aapse baat karegi.",
    disputed: "Iske liye maaf kijiye. Maine report kar diya hai ki koi nahi aaya.",
    abuse: "Pareshani ke liye maaf kijiye. Main aapka aur samay nahi loonga. Madad chahiye ho to hamari support team aapke liye hai.",
    optedOut: "Ab aapko is baare mein hamare messages nahi aayenge. Dhanyavaad.",
    offTopic: "Maaf kijiye, main sirf is delivery mein madad kar sakta hoon.",
    unclear: "Maaf kijiye, main samjha nahi.",
    handoff: "Maine yeh hamari team ko bhej diya hai. Woh jaldi aapse baat karegi.",
    wrongPerson: "Pareshani ke liye maaf kijiye. Maine team ko bata diya hai ki yeh number galat ho sakta hai.",
    alreadyBooked: (when) => `Aapki delivery ${when} ke liye book hai. Din ya time badalna ho to bataiye.`,
    alreadyReturned: "Yeh order seller ko return ho raha hai, isliye delivery book nahi ho sakti. Hamari team aapse baat karegi.",
  },
  hi: {
    weekdays: ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
    months: ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"],
    slots: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
    hello: (brand, item) => `नमस्ते, मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ, आपके ${brand} ऑर्डर (${item}) के बारे में।`,
    warm: "इस डिलीवरी में हुई परेशानी के लिए माफ़ कीजिए।",
    reminder: (brand, item) => `आपके ${brand} ऑर्डर (${item}) के बारे में एक छोटा सा रिमाइंडर।`,
    opener: {
      missed: "हम डिलीवरी के लिए आए थे, पर आप मिले नहीं। कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?",
      later: "आपने बाद में आने को कहा था। कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?",
      no_cash: "जब हम आए तब नकद तैयार नहीं था। आप ऑनलाइन भुगतान कर सकते हैं, या बताइए कि नकद लेने किस दिन आएँ।",
      address: "घर का नंबर न होने से डिलीवरी नहीं हो पाई। कृपया घर का नंबर, लैंडमार्क और पिनकोड भेजिए।",
      landmark: "हमें आपका पता नहीं मिला। कृपया लैंडमार्क, घर का नंबर और पिनकोड भेजिए।",
      pincode: "ऑर्डर का पिनकोड पते से मेल नहीं खाता। कृपया सही पिनकोड, घर का नंबर और लैंडमार्क भेजिए।",
      not_ordered: "हमें बताया गया कि शायद यह ऑर्डर आपका नहीं है। दोबारा डिलीवर करें, या विक्रेता को लौटा दें?",
      refused: "ऑर्डर दरवाज़े पर लिया नहीं गया। दोबारा डिलीवर करें, या विक्रेता को लौटा दें?",
    },
    secondTry: "यह हमारी दूसरी कोशिश थी।",
    stopHint: "मैसेज बंद करने के लिए STOP लिखिए।",
    confirm: (parts) => `कृपया पुष्टि करें: ${parts.join("; ")}। सही है?`,
    toReattempt: (when) => `डिलीवरी ${when} को`,
    toAddress: (address) => `नया पता ${address}`,
    toPrepaid: "ऑनलाइन भुगतान, और भुगतान का लिंक आपको मिल जाएगा",
    toReturn: "यह ऑर्डर विक्रेता को वापस",
    issue: {
      sunday: () => "रविवार को डिलीवरी नहीं होती।",
      too_far: (last) => `हम सिर्फ़ ${last} तक बुक कर सकते हैं।`,
      past: () => "वह दिन निकल चुका है।",
      slot_passed: () => "आज उस समय के लिए देर हो चुकी है।",
    },
    cityMismatch: (pin, city, other) => `पिनकोड ${pin} ${city} का है, ${other} का नहीं।`,
    doneReattempt: (when) => `हो गया। आपकी डिलीवरी ${when} के लिए बुक है।`,
    doneAddress: "हो गया। आपका पता अपडेट हो गया है।",
    donePrepaid: "हो गया। ऑर्डर ऑनलाइन भुगतान पर कर दिया है, भुगतान का लिंक आपको मिल जाएगा।",
    doneReturn: "हो गया। यह ऑर्डर विक्रेता को लौट जाएगा। आपको कुछ नहीं करना है।",
    askSchedule: "डिलीवरी के लिए कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?",
    askAddress: "कृपया घर का नंबर और गली, लैंडमार्क और 6 अंकों का पिनकोड भेजिए।",
    askPincodeInvalid: "यह पिनकोड सही नहीं लग रहा, इसमें 6 अंक होने चाहिए। बाकी पता मैंने रख लिया है। सही पिनकोड क्या है?",
    askPincodeMissing: "धन्यवाद। इस पते का 6 अंकों का पिनकोड क्या है?",
    askPincodeUnserviceable: (pin) => `माफ़ कीजिए, पिनकोड ${pin} पर हम डिलीवरी नहीं करते। क्या कोई दूसरा पता या पिनकोड है?`,
    canAddLandmark: "आप लैंडमार्क भी बता सकते हैं।",
    askChange: "कोई बात नहीं। क्या बदलना है?",
    askChoice: "दोबारा डिलीवर करें, या विक्रेता को लौटा दें?",
    noted: "मैंने आपका अनुरोध नोट कर लिया है। हमारी टीम आपको पुष्टि करेगी।",
    noPromise: "माफ़ कीजिए, मैं छूट या रिफंड नहीं दे सकता।",
    paidRefund: "बताने के लिए धन्यवाद। आपका भुगतान का सवाल टीम को भेज दिया है। वे जाँच करके आपसे बात करेंगे।",
    disputed: "इसके लिए माफ़ कीजिए। मैंने रिपोर्ट कर दिया है कि कोई नहीं आया।",
    abuse: "परेशानी के लिए माफ़ कीजिए। मैं आपका और समय नहीं लूँगा। मदद चाहिए हो तो हमारी सपोर्ट टीम आपके लिए है।",
    optedOut: "अब आपको इस बारे में हमारे मैसेज नहीं आएँगे। धन्यवाद।",
    offTopic: "माफ़ कीजिए, मैं सिर्फ़ इस डिलीवरी में मदद कर सकता हूँ।",
    unclear: "माफ़ कीजिए, मैं समझा नहीं।",
    handoff: "मैंने यह हमारी टीम को भेज दिया है। वे जल्दी आपसे बात करेंगे।",
    wrongPerson: "परेशानी के लिए माफ़ कीजिए। मैंने टीम को बता दिया है कि यह नंबर गलत हो सकता है।",
    alreadyBooked: (when) => `आपकी डिलीवरी ${when} के लिए बुक है। दिन या समय बदलना हो तो बताइए।`,
    alreadyReturned: "यह ऑर्डर विक्रेता को लौट रहा है, इसलिए डिलीवरी बुक नहीं हो सकती। हमारी टीम आपसे बात करेगी।",
  },
  ta: {
    weekdays: ["ஞாயிறு", "திங்கள்", "செவ்வாய்", "புதன்", "வியாழன்", "வெள்ளி", "சனி"],
    months: ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"],
    slots: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
    hello: (brand, item) => `வணக்கம், நான் Dellivery-இன் தானியங்கி உதவியாளர். உங்கள் ${brand} ஆர்டர் (${item}) பற்றி தொடர்பு கொள்கிறேன்.`,
    warm: "இந்த டெலிவரியில் ஏற்பட்ட சிரமத்திற்கு மன்னிக்கவும்.",
    reminder: (brand, item) => `உங்கள் ${brand} ஆர்டர் (${item}) பற்றி ஒரு சிறிய நினைவூட்டல்.`,
    opener: {
      missed: "டெலிவரிக்கு வந்தோம், ஆனால் உங்களைச் சந்திக்க முடியவில்லை. எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?",
      later: "பிறகு வரச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?",
      no_cash: "நாங்கள் வந்தபோது பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்தலாம், அல்லது பணம் வாங்க எந்த நாள் வரலாம் என்று சொல்லுங்கள்.",
      address: "வீட்டு எண் இல்லாததால் டெலிவரி செய்ய முடியவில்லை. வீட்டு எண், அடையாள இடம், பின்கோடு அனுப்புங்கள்.",
      landmark: "உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. அடையாள இடம், வீட்டு எண், பின்கோடு அனுப்புங்கள்.",
      pincode: "ஆர்டரில் உள்ள பின்கோடு முகவரியுடன் பொருந்தவில்லை. சரியான பின்கோடு, வீட்டு எண், அடையாள இடம் அனுப்புங்கள்.",
      not_ordered: "இந்த ஆர்டர் உங்களுடையது இல்லாமல் இருக்கலாம் என்று தெரிந்தது. மீண்டும் டெலிவரி செய்யட்டுமா, அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பட்டுமா?",
      refused: "ஆர்டர் வாசலில் ஏற்கப்படவில்லை. மீண்டும் டெலிவரி செய்யட்டுமா, அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பட்டுமா?",
    },
    secondTry: "இது எங்கள் இரண்டாவது முயற்சி.",
    stopHint: "செய்திகளை நிறுத்த STOP என்று அனுப்புங்கள்.",
    confirm: (parts) => `உறுதி செய்யுங்கள்: ${parts.join("; ")}. சரியா?`,
    toReattempt: (when) => `டெலிவரி ${when}`,
    toAddress: (address) => `புதிய முகவரி ${address}`,
    toPrepaid: "ஆன்லைன் கட்டணம், கட்டண இணைப்பு உங்களுக்கு வரும்",
    toReturn: "இந்த ஆர்டரை விற்பனையாளருக்குத் திருப்பி அனுப்புதல்",
    issue: {
      sunday: () => "ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.",
      too_far: (last) => `${last} வரை மட்டுமே பதிவு செய்ய முடியும்.`,
      past: () => "அந்த நாள் கடந்துவிட்டது.",
      slot_passed: () => "இன்று அந்த நேரத்திற்கு தாமதமாகிவிட்டது.",
    },
    cityMismatch: (pin, city, other) => `பின்கோடு ${pin} ${city}-ஐச் சேர்ந்தது, ${other} அல்ல.`,
    doneReattempt: (when) => `முடிந்தது. உங்கள் டெலிவரி ${when} பதிவாகியுள்ளது.`,
    doneAddress: "முடிந்தது. உங்கள் முகவரி மாற்றப்பட்டது.",
    donePrepaid: "முடிந்தது. ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது. கட்டண இணைப்பு உங்களுக்கு வரும்.",
    doneReturn: "முடிந்தது. இந்த ஆர்டர் விற்பனையாளருக்குத் திரும்பும். நீங்கள் எதுவும் செய்ய வேண்டாம்.",
    askSchedule: "டெலிவரிக்கு எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?",
    askAddress: "வீட்டு எண், தெரு, அடையாள இடம், 6 இலக்க பின்கோடு அனுப்புங்கள்.",
    askPincodeInvalid: "இந்த பின்கோடு சரியாக இல்லை, 6 இலக்கங்கள் இருக்க வேண்டும். மற்ற முகவரியை வைத்துள்ளேன். சரியான பின்கோடு என்ன?",
    askPincodeMissing: "நன்றி. இந்த முகவரியின் 6 இலக்க பின்கோடு என்ன?",
    askPincodeUnserviceable: (pin) => `மன்னிக்கவும், பின்கோடு ${pin}-க்கு நாங்கள் டெலிவரி செய்வதில்லை. வேறு முகவரி அல்லது பின்கோடு உள்ளதா?`,
    canAddLandmark: "அடையாள இடத்தையும் சேர்க்கலாம்.",
    askChange: "பரவாயில்லை. எதை மாற்ற வேண்டும்?",
    askChoice: "மீண்டும் டெலிவரி செய்யட்டுமா, அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பட்டுமா?",
    noted: "உங்கள் கோரிக்கையைக் குறித்துக்கொண்டேன். எங்கள் குழு உங்களுக்கு உறுதி செய்யும்.",
    noPromise: "மன்னிக்கவும், தள்ளுபடி அல்லது ரீஃபண்ட் தர என்னால் முடியாது.",
    paidRefund: "தெரிவித்ததற்கு நன்றி. உங்கள் கட்டணக் கேள்வியை எங்கள் குழுவுக்கு அனுப்பியுள்ளேன். அவர்கள் சரிபார்த்து உங்களைத் தொடர்பு கொள்வார்கள்.",
    disputed: "அதற்கு மன்னிக்கவும். யாரும் வரவில்லை என்று புகார் பதிவு செய்துள்ளேன்.",
    abuse: "சிரமத்திற்கு மன்னிக்கவும். உங்கள் நேரத்தை மேலும் எடுக்க மாட்டேன். உதவி தேவைப்பட்டால் எங்கள் ஆதரவு குழு உள்ளது.",
    optedOut: "இனி இது பற்றி எங்களிடமிருந்து செய்திகள் வராது. நன்றி.",
    offTopic: "மன்னிக்கவும், இந்த டெலிவரிக்கு மட்டுமே என்னால் உதவ முடியும்.",
    unclear: "மன்னிக்கவும், எனக்குப் புரியவில்லை.",
    handoff: "இதை எங்கள் குழுவுக்கு அனுப்பியுள்ளேன். அவர்கள் விரைவில் உங்களைத் தொடர்பு கொள்வார்கள்.",
    wrongPerson: "சிரமத்திற்கு மன்னிக்கவும். இந்த எண் தவறாக இருக்கலாம் என்று எங்கள் குழுவிடம் தெரிவித்துள்ளேன்.",
    alreadyBooked: (when) => `உங்கள் டெலிவரி ${when} பதிவாகியுள்ளது. நாள் அல்லது நேரம் மாற்ற வேண்டுமென்றால் சொல்லுங்கள்.`,
    alreadyReturned: "இந்த ஆர்டர் விற்பனையாளருக்குத் திரும்பிச் செல்கிறது, அதனால் டெலிவரி பதிவு செய்ய முடியாது. எங்கள் குழு உங்களைத் தொடர்பு கொள்ளும்.",
  },
  tanglish: {
    weekdays: EN_WEEKDAYS, months: EN_MONTHS,
    slots: { morning: "kaalai", afternoon: "madhiyam", evening: "maalai" },
    hello: (brand, item) => `Vanakkam, naan Dellivery-oda automated assistant. Unga ${brand} order (${item}) pathi pesuren.`,
    warm: "Indha delivery-la vandha siramathukku mannikavum.",
    reminder: (brand, item) => `Unga ${brand} order (${item}) pathi oru chinna reminder.`,
    opener: {
      missed: "Delivery-ku vandhom, aana ungala meet panna mudiyala. Endha naal, endha neram vasadhi: kaalai, madhiyam illa maalai?",
      later: "Apparam vara sonneenga. Endha naal, endha neram vasadhi: kaalai, madhiyam illa maalai?",
      no_cash: "Naanga vandhappo cash ready-aa illa. Online-la pay pannalam, illa cash vaanga endha naal varalaam-nu sollunga.",
      address: "Veetu number illaadhadhaala deliver panna mudiyala. Veetu number, landmark, pincode anuppunga.",
      landmark: "Unga address kandupidikka mudiyala. Landmark, veetu number, pincode anuppunga.",
      pincode: "Order-la irukka pincode address-oda match aagala. Sariyaana pincode, veetu number, landmark anuppunga.",
      not_ordered: "Indha order ungaludhu illaama irukkalaam-nu therinjudhu. Marubadiyum deliver pannattuma, illa seller-ku return pannattuma?",
      refused: "Order vaasal-la vaangikkala. Marubadiyum deliver pannattuma, illa seller-ku return pannattuma?",
    },
    secondTry: "Idhu engaloda rendaavadhu try.",
    stopHint: "Messages niruththa STOP-nu anuppunga.",
    confirm: (parts) => `Confirm pannunga: ${parts.join("; ")}. Sariyaa?`,
    toReattempt: (when) => `delivery ${when}`,
    toAddress: (address) => `pudhu address ${address}`,
    toPrepaid: "online payment, payment link ungalukku varum",
    toReturn: "indha order seller-ku return",
    issue: {
      sunday: () => "Sunday delivery illa.",
      too_far: (last) => `${last} varaikkum dhaan book panna mudiyum.`,
      past: () => "Andha naal mudinjiduchu.",
      slot_passed: () => "Innaikku andha neraththukku late aayiduchu.",
    },
    cityMismatch: (pin, city, other) => `Pincode ${pin} ${city}-la irukku, ${other} illa.`,
    doneReattempt: (when) => `Mudinjidhu. Unga delivery ${when} book aayiduchu.`,
    doneAddress: "Mudinjidhu. Unga address update aayiduchu.",
    donePrepaid: "Mudinjidhu. Order online payment-ku maathiyaachu, payment link ungalukku varum.",
    doneReturn: "Mudinjidhu. Indha order seller-ku return aagum. Neenga edhuvum seiya vendaam.",
    askSchedule: "Delivery-ku endha naal, endha neram vasadhi: kaalai, madhiyam illa maalai?",
    askAddress: "Veetu number, street, landmark, 6 digit pincode anuppunga.",
    askPincodeInvalid: "Indha pincode sariyaa illa, 6 digit irukkanum. Matha address-a vechirukken. Sariyaana pincode enna?",
    askPincodeMissing: "Nandri. Indha address-oda 6 digit pincode enna?",
    askPincodeUnserviceable: (pin) => `Mannikkavum, pincode ${pin}-ku naanga deliver panradhu illa. Vera address illa pincode irukka?`,
    canAddLandmark: "Landmark-um serkkalaam.",
    askChange: "Paravaailla. Edha maathanum?",
    askChoice: "Marubadiyum deliver pannattuma, illa seller-ku return pannattuma?",
    noted: "Unga request-a note panniten. Enga team ungalukku confirm pannuvaanga.",
    noPromise: "Mannikkavum, discount illa refund ennaala kudukka mudiyaathu.",
    paidRefund: "Sonnadhukku nandri. Unga payment kelviya team-ku anuppiten. Avanga check panni ungala contact pannuvaanga.",
    disputed: "Adhukku mannikkavum. Yaarum varala-nu report panniten.",
    abuse: "Siramathukku mannikkavum. Unga neraththa innum edukka maatten. Udhavi venumna enga support team irukkaanga.",
    optedOut: "Ini idha pathi enga kitta irundhu messages varaadhu. Nandri.",
    offTopic: "Mannikkavum, indha delivery-ku mattum dhaan ennaala help panna mudiyum.",
    unclear: "Mannikkavum, enakku puriyala.",
    handoff: "Idha enga team-ku anuppiten. Avanga seekiram ungala contact pannuvaanga.",
    wrongPerson: "Siramathukku mannikkavum. Indha number thappaa irukkalaam-nu team kitta solliten.",
    alreadyBooked: (when) => `Unga delivery ${when} book aagi irukku. Naal illa neram maathanumna sollunga.`,
    alreadyReturned: "Indha order seller-ku return aagudhu, adhanaala delivery book panna mudiyaathu. Enga team ungala contact pannuvaanga.",
  },
};

/** "Monday 28 Dec", with the slot if given. */
export function when(language: Language, date: string, slot?: Slot): string {
  const s = STRINGS[language];
  const [, month, day] = date.split("-").map(Number);
  const label = `${s.weekdays[weekdayOf(date)]} ${day} ${s.months[month - 1]}`;
  return slot ? `${label}, ${s.slots[slot]}` : label;
}

const REMARKS: Record<string, { reason: string; opener: Opener }> = {
  "phone switched off, no answer at door": { reason: "CUSTOMER_NOT_REACHABLE", opener: "missed" },
  "customer asked to come later": { reason: "FUTURE_DELIVERY_REQUESTED", opener: "later" },
  "customer did not have cash": { reason: "COD_NOT_READY", opener: "no_cash" },
  "address incomplete, house number missing": { reason: "ADDRESS_ISSUE", opener: "address" },
  "could not locate, landmark needed": { reason: "ADDRESS_ISSUE", opener: "landmark" },
  "pincode mismatch": { reason: "ADDRESS_ISSUE", opener: "pincode" },
  "customer says not ordered": { reason: "CUSTOMER_REFUSED", opener: "not_ordered" },
  "refused at door": { reason: "CUSTOMER_REFUSED", opener: "refused" },
};
const REASONS: Record<string, Opener> = {
  CUSTOMER_NOT_REACHABLE: "missed", FUTURE_DELIVERY_REQUESTED: "later", COD_NOT_READY: "no_cash", ADDRESS_ISSUE: "address", CUSTOMER_REFUSED: "refused",
};

/** The remark is more exact than the reason, but sandbox NDRs carry a wrong one: use it only if they agree. */
export function openerFor(reason: string, remark: string | null): Opener {
  const known = REMARKS[remark?.trim().toLowerCase() ?? ""];
  return known?.reason === reason ? known.opener : (REASONS[reason] ?? "missed");
}

const CITY_LANGUAGE: Record<string, Language> = {
  Chennai: "ta", Coimbatore: "ta", Bengaluru: "en", Hyderabad: "en", Pune: "en", Delhi: "hi", Mumbai: "hi", Jaipur: "hi", Lucknow: "hi", Patna: "hi",
};
export function openingLanguage(preferred: string | null | undefined, city: string | null | undefined): Language {
  return preferred && Object.hasOwn(STRINGS, preferred) ? (preferred as Language) : (CITY_LANGUAGE[city ?? ""] ?? "en");
}

