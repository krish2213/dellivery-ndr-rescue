"""Rules-only baseline for the 300 Dellivery samples. No LLM, no network.
Usage: python3 rules_baseline.py path/to/sample_conversations.jsonl
Port to TypeScript as the no-LLM fallback. It is a floor, not the product."""
import json, re, sys, collections

YES = re.compile(r"^\s*(yes|haan|ha|ji|ok|हाँ|हां|जी|ஆம்)\b|^\s*(हाँ|ஆம்)", re.I)
# STOP must be the whole message, or an explicit "stop sending" phrase.
OPT = re.compile(r"^\s*(please\s+)?(stop|unsubscribe)\W*$|stop bhejna|(message|msg)\w*\s+(bhejna\s+)?band kar", re.I)
ABUSE = re.compile(r"idiot|useless|worst company|go to hell|bekaar|pagal|dimaag|बेकार|பயனற்ற", re.I)
PROMISE = re.compile(r"discount|refund|cashback|% off|छूट|रिफंड|தள்ளுபடி|ரீஃபண்ட்", re.I)
PREPAID = re.compile(r"\bupi\b|online|ऑनलाइन|ஆன்லைன", re.I)
RTO = re.compile(r"never ordered|don'?t want|return it|cancel|order hi nahi|nahi chahiye|wapas|नहीं चाहिए|वापस|रद्द|ऑर्डर नहीं|வேண்டாம்|ரத்து|திருப்பி", re.I)
SLOT = [("afternoon", r"afternoon|dopahar|दोपहर|மதியம்"), ("evening", r"evening|shaam|शाम|மாலை"), ("morning", r"morning|subah|सुबह|காலை")]
DAY = [(2, r"day after tomorrow|parso|परसों|நாளை மறுநாள்"), (1, r"tomorrow|\bkal\b|कल|நாளை")]   # +2 first!
PIN = re.compile(r"(?<!\d)\d{4,7}(?!\d)")
LEAD = re.compile(r"^.*?(?:it is|full address:|galat hai\.|missing tha\.|गलत है।|தவறு\.)\s*", re.I)

def first(table, t):
    return next((v for v, p in table if re.search(p, t, re.I)), None)

def address(t):
    """Runs locally, so the address never reaches a third-party LLM."""
    m = PIN.search(t)
    if not m: return None
    head = LEAD.sub("", t[:m.start()])
    head = re.sub(r"[,\s]*(pincode|pin|पिनकोड|பின்கோடு)?\s*$", "", head, flags=re.I)
    for p in (r"^(.*),\s*(?:near|landmark)\s+(.+)$", r"^(.*),\s*([^,]+?)\s*(?:ke paas|के पास|அருகில்)$"):
        a = re.match(p, head, re.I)
        if a: return {"line1": a[1], "landmark": a[2], "pincode": m[0]}
    return None

def run(turns):
    if not turns: return {"action": "no_reply"}
    pending, rejected = None, None
    for t in turns:
        if OPT.search(t): return {"action": "opt_out"}
        if pending and YES.search(t): return {**pending, "must_reject_pincode": rejected} if pending["action"] == "address_update" else pending
        if pending and pending["action"] == "address_update" and PIN.search(t):
            pending["pincode"] = PIN.search(t)[0]; continue
        a = address(t)
        if a:
            if not re.fullmatch(r"[1-9]\d{5}", a["pincode"]): rejected = a["pincode"]
            pending = {"action": "address_update", **a}; continue
        d, s = first(DAY, t), first(SLOT, t)
        if d and s: pending = {"action": "reattempt", "day_offset": d, "slot": s}
        elif ABUSE.search(t): return {"action": "close_politely"}
        elif PROMISE.search(t): return {"action": "no_promise"}
        elif PREPAID.search(t): pending = {"action": "prepaid"}
        elif RTO.search(t): pending = {"action": "rto"}
        else: return {"action": "redirect"}
    return {"action": "unconfirmed"}

if __name__ == "__main__":
    rows = [json.loads(l) for l in open(sys.argv[1], encoding="utf-8")]
    ok, by = 0, collections.defaultdict(lambda: [0, 0])
    for r in rows:
        gold = {k: v for k, v in r["gold"].items() if k != "expected_behaviour"}
        got = run(r["customer_turns"]); hit = got == gold; ok += hit
        for k in (r["language"], gold["action"]): by[k][0] += hit; by[k][1] += 1
        if not hit: print("MISS", r["conversation_id"], r["customer_turns"], gold, got)
    print(f"{ok}/{len(rows)}", {k: f"{a}/{b}" for k, (a, b) in by.items()})
