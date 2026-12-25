-- Robot Voice Generator — first schema.
-- Matches the column layouts lib/shipsite-auth.mjs expects (it only ever runs
-- CREATE TABLE IF NOT EXISTS, so these definitions are authoritative).

CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shipsite_auth_identities (
  sub TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  name TEXT,
  picture TEXT,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsites_auth_identities_email ON shipsite_auth_identities(email);

CREATE TABLE IF NOT EXISTS shipsite_auth_attempts (
  state_hash TEXT PRIMARY KEY,
  proof_hash TEXT NOT NULL,
  return_to TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  used_at_ms INTEGER
);

-- Entitlements: one row per granted purchase/pass.
-- client_ref is the shipsite_sessions.id of the buyer session (guest or signed in).
CREATE TABLE IF NOT EXISTS shipsite_plans (
  client_ref TEXT NOT NULL,
  tier TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  current_period_end TEXT,
  order_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plans_client_ref ON shipsite_plans (client_ref);

-- Orders: one row per checkout, before the redirect to Stripe.
CREATE TABLE IF NOT EXISTS shipsite_orders (
  id TEXT PRIMARY KEY,               -- ord_ + 16 hex (metadata.order_id)
  session_id TEXT,                   -- shipsite_sessions.id of the buyer/guest
  email TEXT,
  tier_id TEXT NOT NULL,             -- starter-pass | studio-pass
  period TEXT NOT NULL DEFAULT 'one_time',
  amount_usd TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  provider TEXT NOT NULL DEFAULT 'stripe',
  provider_order_id TEXT,            -- Stripe checkout session id
  provider_customer_id TEXT,
  mode TEXT NOT NULL,                -- test | live
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | paid | refunded
  granted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT '',
  UNIQUE (provider, provider_order_id)
);
CREATE INDEX IF NOT EXISTS idx_orders_session ON shipsite_orders (session_id);
CREATE INDEX IF NOT EXISTS idx_orders_email ON shipsite_orders (email);

-- Stripe event ids already applied (webhook + relay dedupe).
CREATE TABLE IF NOT EXISTS shipsite_applied_events (
  event_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- shipsite_relay_events is created by lib/shipsite-relay.mjs at runtime;
-- keeping the same shape here makes the dependency explicit.
CREATE TABLE IF NOT EXISTS shipsite_relay_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at_ms INTEGER NOT NULL
);

-- Contact form inbox.
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  email TEXT,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Server-side funnel events (checkout_started etc.).
CREATE TABLE IF NOT EXISTS shipsite_events (
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  created_at TEXT NOT NULL
);
