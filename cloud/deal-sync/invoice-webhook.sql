-- A signed notification is a wake-up signal only, never proof of payment.
CREATE TABLE IF NOT EXISTS invoice_webhook_notifications (
 webhook_id TEXT PRIMARY KEY,
 invoice_id TEXT NOT NULL,
 received_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS invoice_webhook_wakeup AFTER INSERT ON invoice_webhook_notifications
BEGIN
 UPDATE payment_snapshots SET status='unknown', checked_at=NULL,
   revision=revision+1, next_check_at=0
 WHERE invoice_id=NEW.invoice_id AND live_mode=1;
END;
