ALTER TABLE clients ADD COLUMN assigned_operator TEXT;
UPDATE clients SET assigned_operator=lower(COALESCE(NULLIF(trim(owner),''),
 (SELECT actor FROM client_events WHERE client_id=clients.id AND kind='status' AND body='interested' ORDER BY created_at,rowid LIMIT 1)))
WHERE test_deal=0;
CREATE INDEX clients_assigned_operator ON clients(assigned_operator);
