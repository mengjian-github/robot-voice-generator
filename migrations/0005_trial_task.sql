-- Idempotent settlement rows: one trial_task row per logical job, keyed by
-- "evs_" + the first 16 lowercase hex of SHA-256 of
-- ["trial_task", <project id>, <stable job id>] (INSERT OR IGNORE).
-- 0001 created shipsite_events without an id column; existing rows keep NULL,
-- which a unique index allows more than once of.
ALTER TABLE shipsite_events ADD COLUMN id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_shipsite_events_id ON shipsite_events (id);
