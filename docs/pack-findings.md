# Pack findings

Check of BATTLE_PLAN.md section 0 against `pack/` (brief, transcript, 2,000 events) and `evals/` (300 samples, rules baseline).

**Result: every count in section 0 is right.** One default is weaker than it looks, and several traps were missed.

## Confirmed

| Claim | Checked |
|---|---|
| Gold outcome counts (97 / 55 / 31 / 26 / 21 / 20 / 18 / 17 / 15) | Exact, total 300 |
| Reattempt, address, prepaid and RTO samples end in one confirmation | True for all 209 |
| 11 of 55 addresses first give a 5-digit pincode | 11 |
| "stop wasting my time" is abuse | 4 samples |
| 613 of 2,000 events have no language | 613 (30.7%) |
| Events never say "hinglish"; 88 samples are | True |
| No `landmark` field in the events | True for all 2,000 |
| 8 courier remarks against 5 reason codes | True; each remark belongs to one code |
| All COD, attempt 1 or 2 | 985 on attempt 1, 1,015 on attempt 2 |
| Half of the attempts fall between 21:00 and 09:00 IST | 1,002 of 2,000 |
| Rules baseline scores 300/300 | Reproduced |
| About 130 templates | 136 distinct language + conversation pairs |

## Weaker than stated: city language

The city fallback matches every event that has a language. The samples show customers do not reply that way:

| City | Fallback | Sample languages |
|---|---|---|
| Pune | English | Hinglish 24, English 21 |
| Mumbai | Hindi | Hinglish 26, English 20, Hindi 12 |
| Delhi | Hindi | Hinglish 26, Hindi 11 |
| Lucknow | Hindi | Hindi 18, Hinglish 12 |

Use the fallback for the opener only, then mirror the first reply. Chennai, Coimbatore, Bengaluru, Hyderabad, Patna and Jaipur each use one language in the samples.

## Missed

**These can cause a wrong write or reply**

1. **49 first messages start with "yes".** "Yes I want it. tomorrow morning works", "Haan chahiye…", "ஆம் வேண்டும்…". These are requests, not confirmations. Only treat "yes" as a confirmation when an action is pending and the message holds no new request.
2. **Some abuse asks us to stop.** "तुम लोग बेकार हो, परेशान मत करो" (6), "தொல்லை செய்யாதீர்கள்" (2) and "baar baar message kyun" (3) all have gold `close_politely`, not `opt_out`. This is wider than the 4 English samples in the plan. We send nothing more either way, but it is a question for Legal.
3. **"STOP" and addresses are Latin script in every language.** 7 of the 14 bare "STOP" samples are Hindi, Hinglish or Tamil conversations. Hindi and Tamil customers also type the address in English. Don't switch language on such a message; keep the conversation's language.
4. **The baseline misses "बंद करो" and "நிறுத்து"** as opt-outs, though the plan's own edge-case table requires them. No sample covers them. Add them when porting it.
5. **The confirmation "Haan sahi hai" / "ஆம், சரி" is a phrase, not one word.** Match variants, not only the exact sample text.

**These affect the design**

6. **Gold pincodes always match the city** (55 of 55). Asking "which one is right?" when they disagree will not break the sample flows.
7. **The samples are narrow.** Address samples use 4 streets and 4 landmarks. Nothing covers a missing slot, a Sunday, +3 days, two requests in one message, a change of mind, or abuse with a real request. Our own hard set must.
8. **Outcome follows reason code** in the samples: every `address_update` is `ADDRESS_ISSUE`, and every `rto` is `CUSTOMER_REFUSED`. Don't use this as a shortcut; real customers will cross over.
9. **5 of the 10 brands never appear in the samples:** The Souled Store, Bombay Shaving Co, Lenskart Lite, Sugar Cosmetics, Wakefit. Brand config needs a default.
10. **"Pincode mismatch" events have a pincode that fits the city** (176 of 176). The data can't show what is wrong, so ask the customer.
11. **The events are old:** 12 to 17 Dec 2026 IST, and not sorted by time. Time since the attempt is meaningless for them. Measure "reached within 30 minutes" on fresh sandbox NDRs only.
12. **Each event has one item, quantity 1, COD ₹199 to ₹1,649, and a unique phone.** Opting out per customer cannot be tested across shipments with this data.

## Transcript points to carry forward

- Karan: without an `Idempotency-Key` the TMS does not dedupe. Confirmed by probe 3 in [tms-findings.md](tms-findings.md).
- Fatima: the TMS rejects pincodes it doesn't serve. Check with the pincode endpoint before writing.
- Ritu: no reply means one reminder, then the ops desk.
- Ritu: above ₹10 per rescued shipment she needs a story for finance.
