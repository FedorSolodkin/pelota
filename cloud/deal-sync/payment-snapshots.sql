-- Staging only. Bindings must be verified independently before use.
CREATE TABLE payment_snapshots (
 invoice_id TEXT NOT NULL, transaction_id TEXT NOT NULL, deal_id TEXT NOT NULL, contact_id TEXT NOT NULL,
 package_type TEXT NOT NULL, event TEXT NOT NULL, amount_cents INTEGER NOT NULL,
 live_mode INTEGER NOT NULL CHECK(live_mode IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'unknown' CHECK(status IN ('unknown','confirmed','not_confirmed')),
 checked_at INTEGER, next_check_at INTEGER NOT NULL DEFAULT 0, lock_until INTEGER NOT NULL DEFAULT 0, last_attempt INTEGER, last_error TEXT,
 PRIMARY KEY(invoice_id,live_mode), UNIQUE(transaction_id,live_mode)
);
CREATE INDEX payment_snapshots_contact ON payment_snapshots(deal_id,contact_id,live_mode);
