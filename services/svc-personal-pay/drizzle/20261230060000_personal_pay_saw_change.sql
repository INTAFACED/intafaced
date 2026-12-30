-- What whoever pays had seen of a changed name when they got the words to sign. Without it a payment to somebody else than they know isn't taken.
ALTER TABLE personal_pay.payments ADD COLUMN saw_change text;
