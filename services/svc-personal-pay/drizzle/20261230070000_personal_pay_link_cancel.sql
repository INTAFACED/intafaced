-- Whoever takes a link back also takes away the number its money went in with, so that nobody can put it in again.
ALTER TABLE personal_pay.links ADD COLUMN cancel_signature text;
ALTER TABLE personal_pay.links ADD CHECK ((cancel_signature IS NULL) = (back_signature IS NULL));
