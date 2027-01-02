-- Dollars that came to the wallet of somebody who sells here, and that no payment of ours sent. Only they say what it was for.
CREATE TABLE get_paid.loose (
  tx text NOT NULL,
  -- Which one of this transaction's payments to this wallet. Its place in the block would be another one if the block is replaced.
  log int NOT NULL,
  block bigint NOT NULL,
  block_hash text NOT NULL,
  at bigint NOT NULL,
  from_wallet text NOT NULL,
  to_wallet text NOT NULL,
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  PRIMARY KEY (tx, to_wallet, log)
);
CREATE INDEX loose_to ON get_paid.loose (to_wallet, at DESC);
CREATE INDEX loose_block ON get_paid.loose (block);
-- The last block that was read for them and that nothing can take back.
CREATE TABLE get_paid.loose_until (one boolean PRIMARY KEY DEFAULT true CHECK (one), block bigint NOT NULL);
-- A payment that the seller took from there: which transfer it was. The same one never pays for two things.
ALTER TABLE get_paid.payments ADD COLUMN hand_tx text;
ALTER TABLE get_paid.payments ADD COLUMN hand_log int;
ALTER TABLE get_paid.payments ADD CONSTRAINT by_hand CHECK (
  (hand_tx IS NULL) = (hand_log IS NULL) AND (hand_tx IS NULL OR (kind = 'pay' AND how = 'wallet' AND signature IS NULL AND NOT own_send)));
CREATE UNIQUE INDEX payments_hand ON get_paid.payments (hand_tx, to_wallet, hand_log) WHERE hand_tx IS NOT NULL;
CREATE INDEX payments_seen_tx ON get_paid.payments (seen_tx) WHERE seen_tx IS NOT NULL;
