# Architecture

**The AI understands the customer. Code decides, writes and proves it.**

One Next.js app on Vercel, one Postgres database on Neon, and the client's TMS.

```mermaid
flowchart LR
  Demo["Demo chat"] --> Engine
  Hooks["Eval hooks"] --> Engine
  Webhook["TMS webhook"] --> Jobs
  Cron["Vercel schedule, 15 min"] --> Jobs["Jobs: reminders, hand-off, stuck writes, feed"]
  Jobs --> Engine["Conversation engine"]
  Engine --> Mask["Mask private details, parse address locally"]
  Mask --> AI["Gemini, then Groq, then local rules"]
  AI --> Policy["Code: dates, pincode, brand rules, confirmation"]
  Policy --> Outbox[("Decision and outbox")]
  Outbox --> Writer["Writer: lease, rate limit, retries, read-back"]
  Jobs --> Writer
  Writer <--> TMS["TMS"]
  Engine <--> DB[("Postgres")]
  Console["Ops console"] <--> DB
```

## Message flow

1. A message arrives. We lock the conversation, so only one message is handled at a time.
2. We save the message and cancel the reminder.
3. If the customer opted out or a person took over, the bot stops here.
4. Exact STOP and a plain yes to an open question are handled by code. No AI is used.
5. Otherwise we hide private details and parse the address locally. The AI gets the masked text and a few facts: brand, item, amount, payment, status, open question and tone.
6. The AI returns fixed fields: intents, day, slot, language, abuse, and a short answer for questions.
7. Code turns "parso" into a date, checks the rules and the pincode, and asks for one confirmation.
8. After the yes, code saves the decision and writes to the TMS. It says "done" only when the TMS shows the change.

Almost all replies are fixed templates in five languages. AI-written answers to general questions pass a filter that blocks promises and claims that something was done.

Main files: [engine.ts](lib/agent/engine.ts), [dates.ts](lib/agent/dates.ts), [privacy.ts](lib/agent/privacy.ts), [execute.ts](lib/writes/execute.ts), [client.ts](lib/tms/client.ts).

## Data model

| Table | Holds |
|---|---|
| `tms_accounts` | One row per TMS key. The key is encrypted with AES-256-GCM |
| `shipments` | Last known TMS state, and the write lease |
| `ndr_events` | One row per `ndr_id`, so repeats are ignored |
| `conversations` | State, language, open question, bot paused, reason for attention |
| `messages` | The raw text, and the masked text for the console |
| `decisions` | One confirmed choice and its evidence |
| `outbox` | One row per write: payload, unique key, status, attempts |
| `timeline_events` | What happened. A database trigger blocks changes and deletes |
| `opt_outs`, `reminders` | One per customer; one per conversation |
| `llm_calls`, `llm_cache` | Masked prompt, answer, tokens and cost; saved answers |
| `rate_buckets`, `sync_cursor`, `job_runs`, `webhook_log`, `demo_cases` | Operations |

Brand rules are in [config/brands.json](config/brands.json).

States: `opened`, `collecting`, `confirming`, `resolved`, `rto_confirmed`, `opted_out`, `closed_abuse`, `needs_human`, `no_response`. The schema also allows `writing`, which we do not use.

## Write path and idempotency

The TMS removes duplicates only if we send an `Idempotency-Key`. Our probes showed two traps. A key is shared across the whole tenant, so reusing it elsewhere returns 200 and writes nothing. Without the same key, a retry books twice.

1. **Save first.** The decision and its writes are saved in one transaction, before any network call.
2. **One key per decision and action:** `dec_<decision_id>_<action>`. Every retry reuses it. A new choice gets a new key, so Monday, Tuesday, Monday ends on Monday.
3. **One writer per shipment.** A lease in the database stops two servers writing at once.
4. **Look before writing.** If the TMS already has the value, we skip the write.
5. **Fixed order.** Address, then payment, then re-attempt. We stop if one is not proven.
6. **Prove it.** The answer must show the right AWB and values. After any doubt we read the shipment again.
7. **If unsure, say so.** The customer hears "noted", not "done". The write is retried with the same key after the reply, then by the 15-minute job, for up to 10 runs. Then ops takes it.

A return blocks later writes except opt-out. An opt-out takes effect in our database at once, even if the TMS is down.

## Rate limiting

The TMS allows 30 requests a minute per key. All servers share one counter in Postgres, using the database clock.

- Live chat may use 28 a minute. Feed polling stops at 18, which leaves room for customers.
- On a 429, we stop all requests for that key for the `Retry-After` time.
- A request is tried up to 5 times, with an 8-second limit each.
- A confirmed write can wait up to 75 seconds.
- The demo and the login page have their own limits per visitor.

## AI provider chain

1. Gemini 3.1 Flash-Lite
2. GPT-OSS 120B on Groq
3. Qwen 3.8 27B on Groq
4. Local rules, with no AI

Each provider gets 6 seconds. An answer that does not match the schema is rejected. A provider that returns 429 is paused. The same masked message in the same situation uses a saved answer. In our sample run, Gemini timed out 7 times in 88 calls and Groq answered all 7.

## Privacy

- Phones, emails, addresses, long numbers and known names become placeholders such as `<ADDR_1>` before the AI call.
- If something looks like an address but cannot be parsed, the whole sentence part is hidden.
- The AI log stores only the masked prompt. The console shows it.
- The console and the timeline show masked phones and addresses.
- Error logs hold no customer data.
- Webhook calls are logged as field names only. We read the NDR again from the TMS, so a fake call cannot invent one.

Masking is based on patterns, so it is not perfect. See [Known limits](#known-limits).

## Trade-offs

| Choice | Gain | Cost |
|---|---|---|
| Templates for almost all replies | No false promises | Less natural chat |
| One confirmation before each write | Fewer wrong bookings | One more message |
| Postgres as queue, lock and rate limiter | One system to run | More database load |
| Reply waits for the TMS | "Done" is true | A reply can take over a minute when the TMS is limited |
| Free hosting and AI | No cost for the pilot | 15-minute jobs and small quotas |
| One console password | Simple | No record of who did what |

## Known limits

**Channel and scope**
- The chat is simulated. Real WhatsApp, SMS and voice are not connected.
- There are no quiet hours yet, so messages can go out at night.
- Ops can reply to customers, but cannot edit a TMS value from the console.
- Failed attempts more than 2 hours old when first seen are listed but not messaged.

**Privacy and access**
- Masking is based on patterns. Other people's names in lowercase or in Indian scripts, and unusual addresses, may reach the AI.
- We use free AI tiers. Check the providers' data terms and move to paid plans before using real customers.
- Raw messages, phones and addresses are stored in our database without extra encryption by the app. No deletion schedule exists.
- The console has one shared password and no user accounts, so it does not record who took over. The reviewer password is public. Anyone can read and answer sandbox cases, including cases started through the hooks.

**TMS**
- The TMS does not sign its webhook calls. We use a secret URL and read each NDR again from the TMS.
- If a webhook is lost, the 15-minute job finds the NDR. With delays, that can miss the 30-minute target.
- One key allows 30 requests a minute, so many demos at once will be slow.
- We do not know if a write that returns a 5xx was saved. We assume it may have been, and retry with the same key.
- The TMS docs show no "delivered" event, so we can only report "booked".

**Measurement**
- Console metrics include our test chats. The median time to resolve is a few seconds because scripts answered.
- Cost per rescue covers AI only.
- There are no automatic alerts yet.

## At 100x volume

**The TMS limit breaks first.** One simple booking needs about 3 requests: read the NDR, read the shipment, write. At 28 a minute, one key can handle about 9 bookings a minute. We would ask the client for a higher limit, bulk reads and a signed webhook with retries.

Then we would change:

1. **Queue.** Move writes and reminders to a real queue with workers. Answer the customer at once, then confirm later.
2. **Jobs.** Poll every minute or less. Today one run reads up to 10 pages of 50.
3. **Database.** Move rate limits and locks to Redis. Split old messages and timelines by month. Store metrics instead of counting them on each refresh.
4. **Console.** Push updates instead of asking every 3 seconds. Add user accounts and an audit trail.
5. **AI.** Paid plans, quotas per provider and a circuit breaker shared by all servers. Today each server pauses a provider on its own.
6. **Safety.** Alerts on wrong or unproven writes, daily samples, and a deletion schedule.

The core would stay: save first, one key per decision, prove before saying "done".
