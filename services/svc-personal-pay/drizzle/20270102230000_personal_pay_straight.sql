-- A payment that goes straight from somebody's wallet to an address that the partner gave for it alone, with no contract of ours in between. `partner` is that
-- address, `seen = 'held'` says that the dollars are there, and what the partner then says stands in `told`. Whether it was paid is their word, which
-- the service that offered it has proof of. That dollars came back is never their word: the transaction they name is looked at on the network.
ALTER TABLE personal_pay.spends
  ADD COLUMN straight_signature text,
  ADD COLUMN straight_until bigint,
  ADD COLUMN told text CHECK (told IN ('paid', 'returning', 'returned', 'kept')),
  -- Seconds. Until then the dollars are back, by the partner's word.
  ADD COLUMN back_by bigint,
  ADD COLUMN came_tx text CHECK (came_tx ~ '^0x[0-9a-f]{64}$'),
  ADD CONSTRAINT spends_straight CHECK (
    (straight_signature IS NULL) = (straight_until IS NULL)
    AND (straight_signature IS NOT NULL OR (told IS NULL AND back_by IS NULL AND came_tx IS NULL))
    AND (straight_signature IS NULL OR (ours = 0 AND card IS NULL AND from_savings IS NULL AND only_wallet IS NOT NULL AND put_in_before <= straight_until))
    AND (told IS DISTINCT FROM 'returned' OR came_tx IS NOT NULL)
  ),
  DROP CONSTRAINT spends_outcome_check,
  ADD CONSTRAINT spends_outcome_check CHECK (outcome IN ('paid', 'returned', 'missed', 'kept'));
-- One address is for one payment, and one transaction brings the dollars of one payment back to a wallet.
CREATE UNIQUE INDEX spends_straight_to ON personal_pay.spends (partner) WHERE straight_signature IS NOT NULL;
CREATE UNIQUE INDEX spends_came_back_by ON personal_pay.spends (came_tx, only_wallet) WHERE came_tx IS NOT NULL;
