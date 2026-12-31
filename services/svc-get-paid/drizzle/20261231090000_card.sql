-- intafaced:destructive no row and no column goes: a payment by card has no wallet, so three rules about wallets are written anew
-- A sale can be paid by card as well. It is the same payment in the same list: only, no wallet signs it and no network carries it, so whoever keeps
-- the cards says what became of it, under one `ref`.
ALTER TABLE get_paid.payments ADD COLUMN how text NOT NULL DEFAULT 'wallet' CHECK (how IN ('wallet', 'card'));
ALTER TABLE get_paid.payments ADD COLUMN ref text;
ALTER TABLE get_paid.payments ALTER COLUMN from_wallet DROP NOT NULL;
ALTER TABLE get_paid.payments ALTER COLUMN to_wallet DROP NOT NULL;
ALTER TABLE get_paid.payments ADD CONSTRAINT payments_how CHECK (
  (how = 'wallet') = (from_wallet IS NOT NULL) AND (how = 'wallet') = (to_wallet IS NOT NULL) AND (how = 'card') = (ref IS NOT NULL)
  AND (how = 'wallet' OR (signature IS NULL AND stop_signature IS NULL AND seen_tx IS NULL)));
CREATE UNIQUE INDEX payments_ref ON get_paid.payments (kind, ref) WHERE ref IS NOT NULL;
-- Somebody who pays by card has an account and needs no wallet.
ALTER TABLE get_paid.members DROP CONSTRAINT members_check;
ALTER TABLE get_paid.members ADD CONSTRAINT members_wallet CHECK (
  CASE WHEN buyer IS NULL THEN wallet IS NULL ELSE wallet IS NOT NULL OR user_id IS NOT NULL END);
