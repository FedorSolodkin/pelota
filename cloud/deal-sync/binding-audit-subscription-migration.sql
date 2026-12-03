-- Allows subscription bindings in the evidence audit log.
-- SQLite cannot alter a CHECK constraint, so the table is rebuilt in place.
-- Production D1: take a fresh private backup, verify it by restoring it into a
-- scratch database and running PRAGMA integrity_check, then apply this file.
-- Apply only once, and only where evidence_binding_audit already exists.
CREATE TABLE evidence_binding_audit_v2 (
 id TEXT PRIMARY KEY, actor TEXT NOT NULL, created_at INTEGER NOT NULL,
 deal_id TEXT NOT NULL, contact_id TEXT NOT NULL, package_type TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('document','invoice','subscription')), record_id TEXT NOT NULL,
 related_id TEXT, purpose TEXT NOT NULL, live_mode INTEGER NOT NULL CHECK(live_mode IN (0,1))
);
INSERT INTO evidence_binding_audit_v2(id,actor,created_at,deal_id,contact_id,package_type,kind,record_id,related_id,purpose,live_mode)
 SELECT id,actor,created_at,deal_id,contact_id,package_type,kind,record_id,related_id,purpose,live_mode FROM evidence_binding_audit;
DROP TABLE evidence_binding_audit;
ALTER TABLE evidence_binding_audit_v2 RENAME TO evidence_binding_audit;
CREATE INDEX evidence_binding_audit_deal ON evidence_binding_audit(deal_id,created_at);
