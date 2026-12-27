# TMS sandbox findings

Observed on Sunday 27 Dec 2026 (IST) with `npm run probe:tms`: 127 requests, kept under 30 per minute. The script never prints the key.

## What changes our design

1. **An idempotency key is global to the tenant, and the TMS ignores what it is attached to.** Reusing a key with a different date, action or even shipment returns **200 with the first response** and writes nothing. A key bug therefore looks like success. Use one key per decision *and* action, and check that the response has the AWB and values we sent.
2. **The TMS does not stop double bookings.** The same re-attempt with two keys, or with no key, adds two `REATTEMPT_SCHEDULED` events. Our own duplicate guard is essential.
3. **Address and prepaid writes do not close the NDR.** Only a re-attempt or RTO does. After either, the case still needs a delivery slot, so offer one. "Resolved" must not count them alone.
4. **An RTO can be undone by a late write.** A re-attempt after an RTO is accepted and changes the status back. The TMS won't protect us, so our state machine must.
5. **After opt-out, re-attempt and RTO return 409 `OPTED_OUT`.** Finish or cancel pending writes first, and treat this 409 as final. The NDR stays open, so polling will return it: check our opt-out list before every opener.
6. **`courier_remark` is wrong on NDRs created through the sandbox.** It is always "Phone switched off, no answer at door", even for `ADDRESS_ISSUE`. The plan says to use the remark for the opener; do so only when it belongs to the `reason_code`, otherwise use the `reason_code`. This affects our one-click demo and possibly graders.
7. **The TMS accepts a pincode from another city** (Delhi pincode with Mumbai). We must check this ourselves.
8. **Timelines contain the customer's address** in the `ADDRESS_UPDATED` detail. Redact it in logs.

## Results by probe

| # | Probe | Result |
|---|---|---|
| 1 | Same key, same body | One timeline event; same response |
| 2 | Same key, different body, action or shipment | 200 with the **first** response; nothing written. A key whose first call failed with 422 can be reused |
| 3 | Different key or no key, same body | Double-books: two events |
| 4 | Second re-attempt, new date | `next_attempt` is replaced; the timeline keeps both |
| 5 | Conflicting writes | Re-attempt and address after RTO: accepted. RTO after re-attempt: accepted, but the old `next_attempt` stays. Re-attempt or RTO after opt-out: 409 `OPTED_OUT`. Second opt-out with a new key: 200 and a second event |
| 6 | Address | `line1` and a 6-digit `pincode` are required. Landmark and city are optional; a missing landmark is stored as null. Unserviceable: 422 `NOT_SERVICEABLE` |
| 7 | What closes the NDR | Re-attempt and RTO. Not address, payment-mode or opt-out |
| 8 | Payment mode | Becomes `PREPAID_PENDING` with a `payment_link`. A repeat with a new key logs `PAYMENT_LINK_SENT` again. Any mode but prepaid: 422 `BAD_MODE` |
| 9 | Dates and slots | today+1 to today+3 accepted. Yesterday, +4 and bad formats: 422 `BAD_DATE`. Sunday in range: 422 `SUNDAY`. Bad or missing slot: 422 `BAD_SLOT`. `note` is optional |
| 10 | Paging | `per_page` is capped at 50. New NDRs did not move page 1. A page past the end is empty, with `next_page: null`. No `status` returned the same total as `open`. `?awb=` ignores `status` |
| 11 | Reason codes and languages | Not validated: "NOPE", "xx" and an empty body all return 201. Handle unknown values |
| 12 | Webhook | URL not validated ("not-a-url" and no URL both return 200). No secret returned. No GET route to list webhooks |
| 13 | Unknown AWB, wrong key | 404 `NOT_FOUND`; 401 `UNAUTHORIZED`. `?awb=` for an unknown AWB returns 200 with an empty list |

Errors look like `{"error":{"code","message"}}`. Validation errors are **422**, not 400.

## Webhook

Seen on our deployed endpoint: `POST` with `{"event": "...", "data": {NDR fields, as in the feed}}` and the header `x-dellivery-event`. There is **no signature**, so our URL holds a secret token and we read the NDR again from the TMS instead of trusting the body.

## Pincodes

`GET /v1/pincodes/{pin}` returns `valid` and `serviceable`. `valid` only means six digits (012345 is "valid"); non-numeric input returns 404. Decide on `serviceable`.

- Serviceable: all nine pincodes used in the samples (110016, 226010, 400021, 411021, 500032, 560038, 600020, 641012, 800012).
- Not serviceable: 302001 (Jaipur), 744101, 781001, 012345, 999999. Useful for tests.

AWBs in `pack/ndr_events.jsonl` do not exist in our tenant, which has its own 2,000 events. Test with AWBs from the feed or `POST /v1/sandbox/ndr`.

## Not verified

- **Webhook retries and duplicates.** One delivery was seen per NDR. We remove duplicates by `ndr_id`.
- **Whether a write that returns 5xx was saved.** The only 5xx responses were on reads. Assume it may have been saved, and retry with the same key.
- **429 responses.** We stayed under the limit on purpose.
- **Booking for today.** Today was a Sunday, so it was rejected. The error text says today is in range. Rerun `npm run probe:tms -- 9` on another day.
