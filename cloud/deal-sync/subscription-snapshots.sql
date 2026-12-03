-- Staging only. The subscription and transaction must be independently bound.
CREATE TABLE subscription_snapshots (
 subscription_id TEXT NOT NULL, provider_subscription_id TEXT NOT NULL, transaction_id TEXT NOT NULL,
 deal_id TEXT NOT NULL, contact_id TEXT NOT NULL, package_type TEXT NOT NULL,
 amount_cents INTEGER NOT NULL, live_mode INTEGER NOT NULL CHECK(live_mode IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'unknown' CHECK(status IN ('unknown','confirmed','not_confirmed')),
 checked_at INTEGER, next_check_at INTEGER NOT NULL DEFAULT 0, lock_until INTEGER NOT NULL DEFAULT 0, last_attempt INTEGER, last_error TEXT,
 PRIMARY KEY(subscription_id,live_mode), UNIQUE(transaction_id,live_mode)
);
CREATE INDEX subscription_snapshots_deal ON subscription_snapshots(deal_id,contact_id,live_mode);
