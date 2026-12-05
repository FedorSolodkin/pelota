-- Client chat and in-cabinet notifications.
-- Production D1: take a fresh private backup, verify it by restoring it into a
-- scratch database and running PRAGMA integrity_check, then apply this file
-- BEFORE deploying the Worker version that uses these tables.
-- Only creates new tables; existing data is not changed. Safe to re-run.
CREATE TABLE IF NOT EXISTS client_messages (
 id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id), author TEXT NOT NULL,
 topic TEXT NOT NULL CHECK(topic IN ('general','before_demo','demo_feedback','site_feedback')),
 body TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS client_messages_client ON client_messages(client_id,created_at);
CREATE TABLE IF NOT EXISTS notifications (
 id TEXT PRIMARY KEY, recipient TEXT NOT NULL, client_id TEXT REFERENCES clients(id),
 kind TEXT NOT NULL CHECK(kind IN ('message','demo_updated','site_updated')),
 actor TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, read_at INTEGER
);
CREATE INDEX IF NOT EXISTS notifications_recipient ON notifications(recipient,read_at,created_at);
