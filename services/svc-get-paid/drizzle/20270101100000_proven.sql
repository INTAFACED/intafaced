-- Whoever buys without an account only names a wallet at first, and anybody can name any. From here on its owner has signed with it in this browser, so what
-- that wallet has bought here before is theirs to hear.
ALTER TABLE get_paid.members ADD COLUMN proven_at timestamptz;
CREATE INDEX members_buyer ON get_paid.members (buyer, created_at DESC) WHERE buyer IS NOT NULL;
UPDATE get_paid.members m SET proven_at = now() WHERE EXISTS (SELECT 1 FROM get_paid.payments p WHERE p.member_id = m.id AND p.signature IS NOT NULL);
