-- The payment that this money is for, by its number at the dollars. svc-money and the network know a payment by the same number, so nobody has to guess any
-- more from times, blocks and amounts which of two was paid. `block` and `laid` were there for that, and nothing reads them now. Empty: whoever asked
-- didn't say it.
ALTER TABLE savings.fills ADD COLUMN pays text CHECK (pays ~ '^0x[0-9a-f]{64}$');
-- When we first saw that its money had come, by our own clock. From then on it is kept for this payment for a while. Empty again when the network takes the
-- block back.
ALTER TABLE savings.fills ADD COLUMN came_at timestamptz;
UPDATE savings.fills SET came_at = created_at WHERE move_id IS NOT NULL;
CREATE INDEX fills_move ON savings.fills (move_id) WHERE move_id IS NOT NULL;
-- The highest number that a transaction with this move ever had in our own name. Once the network is past it and doesn't have the move, it can't happen any
-- more.
ALTER TABLE savings.moves ADD COLUMN sent_nonce bigint;
-- Given up, and the network is past it: it holds nothing any more.
ALTER TABLE savings.moves ADD COLUMN dead_at timestamptz;
