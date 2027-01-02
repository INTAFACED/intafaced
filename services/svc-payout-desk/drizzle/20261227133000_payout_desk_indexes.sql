-- Each of these is for one question that read its whole table. Nothing else changes.

-- The open sign-in of a message. The message is long and is only ever compared whole, so a hash of it is enough.
CREATE INDEX sign_ins_open ON payout_desk.sign_ins USING hash (message) WHERE used_at IS NULL;

-- What a key that only prepares may see: the payouts it made, and every one made again from these. The question is quick only with both.
-- `payouts_one_retry` leaves out closed payouts, and a chain of retries goes through those too.
CREATE INDEX payouts_made_with ON payout_desk.payouts (made_with) WHERE made_with IS NOT NULL;
CREATE INDEX payouts_retry_of ON payout_desk.payouts (retry_of) WHERE retry_of IS NOT NULL;

-- A firm's keys, newest first.
CREATE INDEX firm_keys_by_firm ON payout_desk.firm_keys (firm_id, created_at DESC) WHERE revoked_at IS NULL;
