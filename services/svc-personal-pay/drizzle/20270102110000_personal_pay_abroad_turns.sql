-- When the partner was asked last about a payment at a shop abroad. Whoever waited longest since then comes first.
ALTER TABLE personal_pay.abroad_payments ADD COLUMN asked_at timestamptz;
