-- Staging design only. Do not apply to a live D1 before end-to-end verification.
CREATE TABLE deal_sync_events (
 source TEXT NOT NULL, event_id TEXT NOT NULL, deal_id TEXT NOT NULL, contact_id TEXT NOT NULL,
 event TEXT NOT NULL, occurred_at TEXT NOT NULL, payload_hash TEXT NOT NULL,
 received_at INTEGER NOT NULL,
 PRIMARY KEY(source,event_id)
);
CREATE INDEX deal_sync_contact ON deal_sync_events(deal_id,contact_id,occurred_at,event_id);
