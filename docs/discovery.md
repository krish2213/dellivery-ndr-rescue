# Discovery note

Sources: the client brief, the kick-off call, 2,000 sample events, 300 sample chats and our tests of the sandbox TMS.

## Users

| Who | What they need |
|---|---|
| Ritu, Head of Last-Mile Operations | Fewer returns, the number rescued, the cost per rescue |
| Fatima, NDR desk lead, with a team of 40 | See every chat and step in |
| Karan, TMS engineer | No duplicate writes, no overload |
| Customers | A quick fix in their own language, and silence after STOP |
| Couriers | The right address and day. They are penalised for double bookings |
| Brands | Fewer returns, no costly promises |
| Legal | No phones or addresses in AI logs. STOP is final |

## Today's process

About 18% of cash-on-delivery shipments fail on the first attempt. The desk calls customers from a spreadsheet and reaches about 35%. Often the courier has already marked the parcel for return. Each return costs the brand ₹150 to ₹200.

## Success metrics

| Metric | Today | Client's target | Can we measure it now? |
|---|---|---|---|
| Return rate, pilot brands | 31% | Below 24% in 4 weeks | No. Needs client data |
| Re-attempt success | Unknown | Above 70% | No. The TMS docs show no "delivered" event |
| Median time to resolve | Unknown | Under 2 hours | Yes, from our first message. We should measure from the failed attempt |
| First message after a failed attempt | Often too late | Within 30 minutes | The times are stored. No report yet |
| Cost per rescue | Unknown | About ₹10 or less | AI cost only |

In our console, "rescued" means booked, not delivered. A fall from 31% to 24% is ambitious. Only a holdout can show how much is due to us.

## Scope

**In the pilot:** chat in five languages, new slot, address correction, online payment, return, STOP, one reminder, human takeover, and proven TMS writes.

**Not in the pilot:** real WhatsApp, voice calls, courier app changes, refunds, discounts, payment handling, and predicting which orders will fail.

**Suggested start:** 2 brands, only "not reachable" and "address issue" cases. A person approves returns in week 1. That approval step is not built yet.

## Risks

| Risk | What we do |
|---|---|
| Double booking | One key per decision, reused on every retry |
| Wrong date or address | One read-back and a clear yes before any write |
| Message after STOP | Blocked in our database first, then written to the TMS |
| Private data reaches the AI | Masking before each call. Not perfect, so sample the log each week |
| False promises | Fixed templates and a filter on AI text |
| TMS is slow or down | Retries, an honest "noted", then ops |
| Results look too good | Many failed deliveries may recover without us. Use a holdout |

## Contradictions and open questions

| What we heard | The problem | What we do now | Ask |
|---|---|---|---|
| "Reach everyone within 30 minutes" | 1,002 of 2,000 sample attempts are between 21:00 and 09:00 | We send at any hour | Ritu, Legal: quiet hours? |
| "Webhook or polling" | Karan says the webhook drops events | Both, with duplicates removed | Karan: signed calls and retries? |
| "Never message again after STOP" | The sample answers confirm the opt-out once | One last message, then silence | Legal: is one message allowed? |
| STOP is final | Some angry customers say "don't bother me". The samples treat this as abuse, not opt-out | Close politely, send nothing, no opt-out | Legal: should this count as STOP? |
| "If they insist, we mark RTO" | "Insist" is not defined | One clear yes | Ritu: is one yes enough? |
| "One reminder" | No time was given | 2 hours, set per brand | Ritu: right delay? |
| Morning, afternoon, evening | No clock times | We never quote hours | Karan: what are the cut-offs? |
| "The desk reaches 35%" | Reached is not rescued | Report both separately | Fatima: today's rescue rate? |
| "Re-attempt success above 70%" | We cannot see deliveries | Report "booked" | Karan: delivery status feed? |
| "We dedupe on your key" | A reused key returns 200 and writes nothing, even on another shipment | A new key per decision and action | Karan: is this intended? |
| An address fix resolves the case | The NDR stays open in the TMS | Offer a slot next | Karan: does the courier see the new address? |

## Week 1 measurements

**Holdout.** Before any message is sent, put 10% of eligible shipments, chosen at random, in a group that the desk handles as today. Compare the two groups by final outcome. Do not move shipments between groups.

To show a fall from 31% to 24%, we need roughly 375 shipments in the holdout and 3,750 in total (80% power, 5% significance). Treat week 1 as a first signal.

The app has no holdout switch yet. It must be added before the pilot.

Measure each day:

1. **Wrong writes.** A person checks a random sample against the chat. Stop the rollout if a pattern appears.
2. **Double bookings.** The target is 0.
3. **Return rate and deliveries**, pilot against holdout.
4. **First message within 30 minutes**, by hour of day.
5. **Reply rate and time to resolve**, by language and reason.
6. **STOP, abuse and hand-off rates.**
7. **Unproven writes** older than 1 hour.
8. **Full cost per extra delivery**, with messages, AI and staff time.
