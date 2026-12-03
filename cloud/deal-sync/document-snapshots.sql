-- Staging only. A document binding must be verified independently.
CREATE TABLE document_snapshots (
 document_id TEXT NOT NULL, document_name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('csa','ai_authorization')),
 deal_id TEXT NOT NULL, contact_id TEXT NOT NULL, package_type TEXT NOT NULL, live_mode INTEGER NOT NULL CHECK(live_mode IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'unknown' CHECK(status IN ('unknown','confirmed','not_confirmed')),
 sent INTEGER NOT NULL DEFAULT 0 CHECK(sent IN (0,1)), checked_at INTEGER, next_check_at INTEGER NOT NULL DEFAULT 0, lock_until INTEGER NOT NULL DEFAULT 0, last_attempt INTEGER, last_error TEXT,
 PRIMARY KEY(document_id,live_mode), UNIQUE(deal_id,kind,live_mode)
);
CREATE INDEX document_snapshots_deal ON document_snapshots(deal_id,contact_id);
