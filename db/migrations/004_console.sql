-- The message with phones, names and addresses hidden, for the console and the receipt.
ALTER TABLE messages ADD COLUMN masked text;

-- Conversations started from the public demo page. The demo API serves only these.
CREATE TABLE demo_cases (
  conversation_id uuid PRIMARY KEY REFERENCES conversations(id),
  scenario text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Replaced by config/brands.json. It was never filled.
DROP TABLE brand_configs;

CREATE INDEX conversations_updated ON conversations (updated_at DESC);
CREATE INDEX decisions_conversation ON decisions (conversation_id);
CREATE INDEX llm_calls_conversation ON llm_calls (conversation_id);
