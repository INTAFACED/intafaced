-- The original instruction and its reserve never change hands during a pause.
ALTER TABLE bank.dated_bills ADD COLUMN reviewed_ms bigint;
UPDATE bank.dated_bills SET payee='practice-bill:'||lower(trim(label)) WHERE NOT bank_routed AND payee='practice-biller';
ALTER TABLE bank.pay_yourself_moves ADD COLUMN skipped_at timestamptz;
