-- Read-only observations. The CRM remains authoritative for its own fields.
CREATE TABLE IF NOT EXISTS contact_sync_snapshots (
 client_id TEXT PRIMARY KEY,
 contact_id TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending',
 tags_json TEXT NOT NULL DEFAULT '[]',
 checked_at INTEGER,
 next_check_at INTEGER NOT NULL DEFAULT 0,
 lease_until INTEGER NOT NULL DEFAULT 0,
 lease_token TEXT,
 revision INTEGER NOT NULL DEFAULT 0,
 last_error TEXT
);
CREATE INDEX IF NOT EXISTS contact_sync_due ON contact_sync_snapshots(next_check_at, lease_until);
