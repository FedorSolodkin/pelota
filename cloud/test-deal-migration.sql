-- Apply BEFORE deploying the Worker version that reads clients.test_deal.
-- Existing cards stay live (0). Only the owner can mark a card as a test deal.
ALTER TABLE clients ADD COLUMN test_deal INTEGER NOT NULL DEFAULT 0 CHECK(test_deal IN (0,1));
