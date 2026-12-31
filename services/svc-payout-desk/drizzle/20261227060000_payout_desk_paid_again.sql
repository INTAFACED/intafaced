-- What people are paid for who already got the same amount before, in the firm's own words: "January 2027". Null when nobody of the list did.
ALTER TABLE payout_desk.payout_versions ADD COLUMN pays_again_for text;
