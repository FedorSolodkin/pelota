CREATE TABLE evidence_binding_audit (
 id TEXT PRIMARY KEY, actor TEXT NOT NULL, created_at INTEGER NOT NULL,
 deal_id TEXT NOT NULL, contact_id TEXT NOT NULL, package_type TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('document','invoice','subscription')), record_id TEXT NOT NULL,
 related_id TEXT, purpose TEXT NOT NULL, live_mode INTEGER NOT NULL CHECK(live_mode IN (0,1))
);
CREATE INDEX evidence_binding_audit_deal ON evidence_binding_audit(deal_id,created_at);
