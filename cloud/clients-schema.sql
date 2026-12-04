CREATE TABLE IF NOT EXISTS clients (
 id TEXT PRIMARY KEY, lead_id INTEGER UNIQUE REFERENCES leads(id), company TEXT NOT NULL, contact_name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '', highlevel_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'interested', package_type TEXT NOT NULL DEFAULT '', test_deal INTEGER NOT NULL DEFAULT 0 CHECK(test_deal IN (0,1)), owner TEXT, reserved_until INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS client_events (
 id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id), actor TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS clients_status ON clients(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS client_events_client ON client_events(client_id,created_at DESC);
