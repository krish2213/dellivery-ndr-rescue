-- What a webhook call looked like: header names and field names only, never values.
CREATE TABLE webhook_log (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shape jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE job_runs (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  result jsonb NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX reminders_due ON reminders (due_at) WHERE status = 'scheduled';
CREATE INDEX conversations_ndr ON conversations (ndr_event_id);
