-- One message at a time per conversation; the holder of an unexpired token is handling it.
ALTER TABLE conversations ADD COLUMN busy_token uuid, ADD COLUMN busy_until timestamptz;

ALTER TABLE llm_calls ADD COLUMN provider text, ADD COLUMN latency_ms int;

-- Validated AI answers, keyed by a hash of masked text, conversation state and prompt version.
CREATE TABLE llm_cache (
  key text PRIMARY KEY,
  response jsonb NOT NULL,
  provider text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
