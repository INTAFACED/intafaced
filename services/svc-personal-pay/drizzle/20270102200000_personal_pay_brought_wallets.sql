-- It leaves a wallet that they brought. Right before it goes, svc-protocol is asked whether that wallet is still theirs, connected and allowed. `brought_since`:
-- the connection that stood when they got its words. Under another one it never goes, because in between they may have paid in another way.
ALTER TABLE personal_pay.payments ADD COLUMN brought boolean NOT NULL DEFAULT false;
ALTER TABLE personal_pay.payments ADD COLUMN brought_since timestamptz;
ALTER TABLE personal_pay.spends ADD COLUMN brought boolean NOT NULL DEFAULT false;
ALTER TABLE personal_pay.spends ADD COLUMN brought_since timestamptz;
-- Why it was kept back (`held_at`). Empty: their account was frozen. 'wallet': not that wallet, or not that connection, any more. Then it is over for us.
ALTER TABLE personal_pay.payments ADD COLUMN kept_back_why text CHECK (kept_back_why = 'wallet');
ALTER TABLE personal_pay.spends ADD COLUMN kept_back_why text CHECK (kept_back_why = 'wallet');
-- The token takes a number once from each wallet. So from the first signature on a payment stays with the wallet that gave it, whatever became of that signature.
ALTER TABLE personal_pay.payments ADD COLUMN signed_once boolean NOT NULL DEFAULT false;
UPDATE personal_pay.payments SET signed_once = true WHERE is_signed OR held_at IS NOT NULL OR said_no IS NOT NULL OR seen IS NOT NULL OR outcome IS NOT NULL;
-- Out of a wallet they brought to an address: that is possible already, and nothing said so. Of these it is asked too, and no connection is known.
UPDATE personal_pay.payments p SET brought = true FROM personal_pay.people w
  WHERE w.user_id = p.from_user AND p.kind = 'send' AND p.outcome IS NULL AND w.wallet IS DISTINCT FROM p.from_wallet;
