-- One row per TMS API key. The key itself is encrypted; key_hash is a keyed hash used for lookups.
CREATE TABLE tms_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash text NOT NULL UNIQUE,
  key_enc text NOT NULL,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES tms_accounts(id),
  awb text NOT NULL,
  brand text,
  customer jsonb NOT NULL DEFAULT '{}',
  customer_hash text NOT NULL,          -- keyed hash of the phone, for per-customer opt-out
  cod_amount numeric,
  items jsonb NOT NULL DEFAULT '[]',
  -- Last state seen in the TMS
  status text NOT NULL DEFAULT 'NDR',
  payment_mode text,
  address jsonb NOT NULL DEFAULT '{}',
  next_attempt jsonb,
  payment_link text,
  opted_out boolean NOT NULL DEFAULT false,
  synced_at timestamptz,
  -- Only the holder of an unexpired lease may write this shipment to the TMS
  lease_token uuid,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, awb)
);

CREATE TABLE ndr_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES tms_accounts(id),
  shipment_id uuid NOT NULL REFERENCES shipments(id),
  ndr_id text NOT NULL,
  reason_code text NOT NULL,
  courier_remark text,
  attempt_no int,
  attempted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, ndr_id)
);

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES shipments(id),
  ndr_event_id uuid REFERENCES ndr_events(id),
  state text NOT NULL DEFAULT 'opened' CHECK (state IN
    ('opened','collecting','confirming','writing','resolved','rto_confirmed','opted_out','closed_abuse','needs_human','no_response')),
  language text,
  draft jsonb NOT NULL DEFAULT '{}',    -- details collected, not yet confirmed
  bot_paused boolean NOT NULL DEFAULT false,
  attention_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_shipment ON conversations (shipment_id);

-- Raw customer text. Restricted: never log it or send it to an LLM.
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  sender text NOT NULL CHECK (sender IN ('customer','bot','ops')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX messages_conversation ON messages (conversation_id, created_at);

CREATE TABLE llm_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid REFERENCES conversations(id),
  message_id uuid REFERENCES messages(id),
  model text NOT NULL,
  masked_prompt text NOT NULL,
  response jsonb,
  tokens_in int,
  tokens_out int,
  cost_inr numeric,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One confirmed customer choice, saved before any network call.
CREATE TABLE decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES shipments(id),
  conversation_id uuid REFERENCES conversations(id),
  message_id uuid REFERENCES messages(id),
  source text NOT NULL DEFAULT 'customer' CHECK (source IN ('customer','ops')),
  evidence jsonb NOT NULL DEFAULT '{}', -- extracted fields and the rule used, for the Decision Receipt
  joined_outbox_ids uuid[] NOT NULL DEFAULT '{}', -- same writes, already under way for an earlier decision
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX decisions_shipment ON decisions (shipment_id, created_at);

-- One TMS write per decision and action. idem_key never changes.
CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL REFERENCES decisions(id),
  shipment_id uuid NOT NULL REFERENCES shipments(id),
  action text NOT NULL CHECK (action IN ('opt-out','address','payment-mode','reattempt','rto')),
  payload jsonb NOT NULL,
  idem_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN
    ('pending','sending','unknown','succeeded','succeeded_reconciled','already_done','failed','blocked','superseded','cancelled')),
  attempts int NOT NULL DEFAULT 0,      -- requests started
  runs int NOT NULL DEFAULT 0,
  last_error text,
  next_run_at timestamptz NOT NULL DEFAULT now() + interval '1 minute',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  UNIQUE (decision_id, action)
);
-- At most one unfinished write per action, so an old choice can never be retried over a newer one.
CREATE UNIQUE INDEX outbox_one_live ON outbox (shipment_id, action) WHERE status IN ('pending','sending','unknown');
CREATE INDEX outbox_due ON outbox (next_run_at) WHERE status IN ('pending','sending','unknown');

CREATE TABLE timeline_events (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shipment_id uuid NOT NULL REFERENCES shipments(id),
  conversation_id uuid REFERENCES conversations(id),
  decision_id uuid REFERENCES decisions(id),
  type text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',   -- no names, phones or addresses
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX timeline_shipment ON timeline_events (shipment_id, id);

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER timeline_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON timeline_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

CREATE TABLE opt_outs (
  account_id uuid NOT NULL REFERENCES tms_accounts(id),
  customer_hash text NOT NULL,
  shipment_id uuid NOT NULL REFERENCES shipments(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, customer_hash)
);

CREATE TABLE reminders (
  conversation_id uuid PRIMARY KEY REFERENCES conversations(id),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','sent','cancelled')),
  sent_at timestamptz
);

CREATE TABLE brand_configs (
  brand text PRIMARY KEY,
  tone text NOT NULL DEFAULT 'friendly',
  allowed_actions text[] NOT NULL DEFAULT '{address,payment-mode,reattempt,rto}',
  languages text[] NOT NULL DEFAULT '{en,hinglish,hi,ta}',
  reminder_after interval NOT NULL DEFAULT '2 hours'
);

CREATE TABLE sync_cursor (
  account_id uuid PRIMARY KEY REFERENCES tms_accounts(id),
  next_page int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Requests sent per TMS key in the last window. Shared by all server instances.
CREATE TABLE rate_buckets (
  key_hash text PRIMARY KEY,
  hits timestamptz[] NOT NULL DEFAULT '{}',
  blocked_until timestamptz
);

-- Returns 0 and records a request if one may be sent now; otherwise the milliseconds to wait.
-- Uses the database clock, so instances with different clocks agree.
CREATE FUNCTION take_tms_slot(p_key_hash text, p_limit int, p_window_ms int) RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  bucket rate_buckets%ROWTYPE;
  t timestamptz;
  recent timestamptz[];
BEGIN
  INSERT INTO rate_buckets (key_hash) VALUES (p_key_hash) ON CONFLICT DO NOTHING;
  SELECT * INTO bucket FROM rate_buckets WHERE key_hash = p_key_hash FOR UPDATE;
  t := clock_timestamp();
  IF bucket.blocked_until > t THEN
    RETURN ceil(extract(epoch FROM bucket.blocked_until - t) * 1000)::int;
  END IF;
  SELECT coalesce(array_agg(h ORDER BY h), '{}') INTO recent
    FROM unnest(bucket.hits) h WHERE h > t - p_window_ms * interval '1 millisecond';
  IF cardinality(recent) >= p_limit THEN
    -- Wait until enough old requests leave the window.
    RETURN greatest(1, ceil(extract(epoch FROM
      recent[cardinality(recent) - p_limit + 1] + p_window_ms * interval '1 millisecond' - t) * 1000)::int);
  END IF;
  UPDATE rate_buckets SET hits = recent || t WHERE key_hash = p_key_hash;
  RETURN 0;
END $$;
