# Dellivery NDR Rescue

An AI agent that rescues failed cash-on-delivery parcels by chat.

When a delivery fails, the agent messages the customer in their language. It books a new delivery, corrects the address, switches the order to online payment, or returns the parcel. It writes the result to the TMS (the courier's shipment system) and says "done" only after the TMS shows it.

**The AI understands the customer. Code decides, writes and proves it.**

Languages: English, Hinglish, Hindi, Tamil and Tanglish.

## Live links

| What | Link |
|---|---|
| Demo, no login | https://dellivery-ndr-rescue-henna-gamma.vercel.app |
| Ops console | https://dellivery-ndr-rescue-henna-gamma.vercel.app/ops |
| Eval hooks | `https://dellivery-ndr-rescue-henna-gamma.vercel.app/api/eval/conversations` |

**Reviewer login for /ops:** password `ndr-review-2026`. It is public on purpose. The console holds sandbox data only.

More detail: [ARCHITECTURE.md](ARCHITECTURE.md), [docs/discovery.md](docs/discovery.md), [docs/tms-findings.md](docs/tms-findings.md), [docs/pack-findings.md](docs/pack-findings.md).

## Test it in 2 minutes

1. Open the demo. Keep "Missed delivery", choose a language and press **Start a real case**. This creates a real NDR in the sandbox TMS.
2. Press **Skip to reminder**. One reminder arrives. The button then turns off.
3. Press the first quick reply ("Tomorrow evening please" in English), then "Yes, correct". The right side shows what the agent understood, decided and wrote. Look for "Re-attempt: proven".
4. Press **Ops console** and sign in. The same case opens. Read its **Decision Receipt** and **What the AI saw**.
5. Press **Take over** and send a message. It appears on the demo phone and the bot stays silent. Press **Hand back**.
6. Go back to the demo, start another case and send **STOP**. You get one last message, then silence.

If tomorrow is a Sunday, the agent offers another day. That is correct.

## Eval hook contract

Both hooks use the same engine as the web chat. They have no special cases.

Get a sandbox key and an AWB first:

```bash
TMS=https://d2fx6o52qv8n2b.cloudfront.net
APP=https://dellivery-ndr-rescue-henna-gamma.vercel.app

curl -s -X POST $TMS/v1/sandbox/tenants -H 'content-type: application/json' -d '{"name":"my-test"}'
KEY=<api_key from the answer>

curl -s -X POST $TMS/v1/sandbox/ndr -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"reason_code":"CUSTOMER_NOT_REACHABLE","language":"en","customer_name":"Test"}'
AWB=<awb from the answer>
```

Start a conversation:

```bash
curl -s -X POST $APP/api/eval/conversations -H 'content-type: application/json' \
  -d "{\"awb\":\"$AWB\",\"tms_api_key\":\"$KEY\"}"
# {"conversation_id":"...","messages":[{"text":"Hello, this is Dellivery's automated assistant ..."}]}
```

Send a customer message:

```bash
curl -s -X POST $APP/api/eval/conversations/<conversation_id>/messages -H 'content-type: application/json' \
  -d '{"text":"day after tomorrow evening"}'
# {"messages":[{"text":"Please confirm: deliver on Tuesday 29 Dec, evening. Correct?"}]}
```

- The reply to a confirmation returns after the TMS write is proven, or after we have waited as long as we can. In that case it says "noted", not "done".
- After STOP or abuse, further messages return `{"messages":[]}`.
- Errors look like `{"error":"..."}`: 400 for missing fields, 401 for a wrong TMS key, 404 for an unknown AWB or conversation, 503 if the TMS does not answer at the start.
- With your key we read one NDR by AWB. We never download your feed.

## Feature status

"Done" means it works on the live link.

| Feature | Status | Notes |
|---|---|---|
| Chat that understands the customer in 5 languages | Done | Web chat and hooks. The channel is simulated, not WhatsApp |
| New delivery slot, with date rules | Done | Today to 3 days ahead, no Sundays, Indian time |
| Address correction | Done | |
| Switch to online payment | Done | The TMS sends the payment link |
| Return to seller after one clear yes | Done | |
| Safe TMS writes: idempotency, retries, read-back | Done | Lost responses and repeated failures are proven in tests, not on the live link |
| STOP, abuse and "no promises" rules | Done | |
| Phones, names and addresses hidden from the AI | Partial | See known limits |
| One reminder, then ops | Done | Live: the reminder, through the demo button. The timed hand-off is proven in tests only |
| Feed polling every 15 minutes | Done | |
| Ops console: filters, conversation, timeline, metrics | Done | |
| Take over, send as a person, hand back | Done | |
| Eval hooks | Done | |
| Bonus: pincode check before an address write | Done | |
| Bonus: Hindi and Tamil script | Done | |
| Bonus: Decision Receipt | Done | |
| Bonus: "What the AI saw" | Done | |
| Bonus: one-click demo and skip to reminder | Done | |
| Bonus: brand rules in JSON | Done | Read-only in the console. All brands now allow every action and language; restrictions are proven in tests |
| Bonus: webhook intake | Partial | Works live. The TMS does not sign its calls |
| Bonus: "nobody came" reports | Partial | Flagged on the case. No summary by hub or area |
| Ops corrects a TMS value by hand | Not built | |
| Quiet hours at night | Not built | |
| Live eval page, reliability lab page | Not built | |
| Voice calls, real WhatsApp | Not built | |

## Setup

You need Node 22, a Postgres database (we use Neon) and a sandbox TMS key.

```bash
npm install
cp .env.example .env.local    # fill it in, see below
npm run db:migrate
npm run dev                   # http://localhost:3000
```

To deploy, import the repository in Vercel and add the same variables. `vercel.json` sets the 15-minute job. Then run `npm run webhook:register -- https://your-app.vercel.app`.

### Environment variables

| Variable | Purpose | Needed |
|---|---|---|
| `DATABASE_URL` | Postgres connection string | Yes |
| `ENCRYPTION_KEY` | 32 random bytes in base64: `openssl rand -base64 32`. Encrypts stored TMS keys. Changing it makes them unreadable | Yes |
| `CRON_SECRET` | Protects the scheduled job and makes the webhook URL secret | Yes |
| `OPS_PASSWORD` | Login for /ops. Changing it ends every session | For /ops |
| `TMS_API_KEY` | Our own sandbox key, for the demo, polling and scripts | For the demo and polling |
| `EVAL_HOOKS_ENABLED` | `true` turns the eval hooks on | For the hooks |
| `GEMINI_API_KEY` | First AI provider | No |
| `GROQ_API_KEY` | Second and third AI models | No |

Without an AI key, local rules answer alone.

## Tests

| Command | What it checks |
|---|---|
| `npm test` | Everything local, with a fake TMS and an in-memory Postgres |
| `npm run test:neon` | Concurrency on the real database in `DATABASE_URL` |
| `npm run check:hooks -- <url>` | A deployed site, with a new sandbox tenant and the real TMS |
| `npm run samples:ai` | Every distinct sample chat with the real AI and a fake TMS. Takes several minutes and uses AI quota |
| `npm run lint`, `npm run build` | Lint and types |

If the local tests time out while starting, run one file at a time: `npm test -- tests/writes.test.ts`.

## Eval results

Measured on 27 December 2026.

| Check | Result |
|---|---|
| Local tests | 557 of 557, including the 300 samples below |
| 300 sample conversations, rules only | 300 of 300 |
| 132 distinct sample chats, real AI, fake TMS | 132 of 132, with the right writes and language |
| Database concurrency on Neon | 3 of 3 |
| Live hooks, real AI and real sandbox TMS | All 6 conversations and all 4 error cases |
| Live browser test: demo, reminder, takeover, STOP, phone layout | 21 of 21 |

**Please read 300 of 300 with care.** The samples are repeated templates: only 136 are different. A simple baseline without AI ([evals/rules_baseline.py](evals/rules_baseline.py)) also scores 300. We fixed our rules after seeing these samples. A high score here does not predict real customers.

The first real-AI run scored 129 of 132. All three misses were about language, not wrong writes. Two were fixed in the code. The third was a check that was too strict, because STOP shows no language, and we relaxed it.

Harder cases, such as Sundays, two requests at once, a change of mind and abuse with a real request, are in [tests/edge-cases.test.ts](tests/edge-cases.test.ts) (77 tests). We wrote those ourselves, so they are not independent either.

## Cost

These are AI costs at list price, at an assumed ₹90 per US dollar. We use free tiers, so we paid nothing.

| Measure | Value | From |
|---|---|---|
| One AI call | about ₹0.03 | ₹2.46 for 88 answered calls in the sample run |
| One conversation | about ₹0.02 | ₹2.46 for 132 chats. 51 answers came from our cache |
| One conversation, no cache | about ₹0.03 | Estimate: 139 answers at ₹0.028 |
| One rescue | about ₹0.10 | Live database: ₹0.38 of AI use for 4 rescued shipments out of 25 contacted |

The rescue figure comes from our own test chats. It is not a forecast. "Rescued" means a new delivery is booked, not delivered. If 1 real conversation in 10 were rescued, AI would cost about ₹0.30 per rescue. The client's limit is ₹10. WhatsApp fees, hosting and ops time are **not** included, and WhatsApp may cost more than the AI.

## Known limits

- The chat is simulated. There is no real WhatsApp, SMS or voice.
- Other people's names in lowercase or in Indian scripts may reach the AI. Unusual addresses may be missed too.
- We use free AI tiers. Check the providers' data terms and move to paid plans before using real customers.
- Raw messages, phones and addresses are in our database unencrypted by the app. The console hides them.
- There are no quiet hours. Messages can go out at night.
- If a webhook is lost, the 15-minute job finds the NDR. With delays, that can miss the 30-minute target.
- One TMS key allows 30 requests a minute. Many demos at once will be slow.
- Failed attempts more than 2 hours old when first seen are listed but not messaged.
- The console has one shared password and no user names, so we cannot say who took over. The reviewer password is public, so anyone can read and answer sandbox cases, including cases started through the hooks.
- Console metrics include our test chats. The median time to resolve is a few seconds because scripts answered.

## Design decisions

- **The AI only extracts meaning.** It never picks a date, applies a rule or writes to the TMS.
- **Private details stay out of the AI.** Phones, names and addresses are hidden first, and addresses are parsed locally.
- **There is always a fallback.** Gemini 3.1 Flash-Lite comes first, then GPT-OSS 120B and Qwen on Groq, then local rules.
- **One clear yes before any write.** STOP is the only exception.
- **An insult is not an opt-out.** An opt-out cannot be undone, so the AI alone cannot trigger one from an insult.
- **Retries keep the same key.** A confirmed write waits up to 75 seconds on a rate limit, then continues in the background.
- **One reminder.** It goes out after 2 hours by default, and never after a reply, opt-out, closure or takeover.

[ARCHITECTURE.md](ARCHITECTURE.md) explains the trade-offs.

## AI usage log

- **Claude:** planning, research and code review.
- **Claude Code:** implementation support, refactoring, tests and first drafts of the documentation.
- **Me:** project direction, code adjustments, accounts and deployment, and testing of the live app.
- **Inside the product:** Gemini and Groq interpret customer messages. Code makes every decision.
