-- intafaced:destructive Replace unconditional reference uniqueness with active-only uniqueness, keeping all cancelled receipts.
-- A label is the person's own description, distinct from the bank's verified recipient.
ALTER TABLE bank.bank_plans ADD COLUMN bill_label text;
ALTER TABLE bank.bank_orders ADD COLUMN left_ms bigint, ADD COLUMN arrived_ms bigint;
-- The old review and its receipt survive cancellation. A new review may reuse a
-- cancelled reference, but it still has to name the latest account for this supplier.
ALTER TABLE bank.received_invoices ADD COLUMN cancelled boolean NOT NULL DEFAULT false;
UPDATE bank.received_invoices SET cancelled=true WHERE plan IN (SELECT plan FROM bank.bank_orders WHERE stage='cancelled');
ALTER TABLE bank.received_invoices DROP CONSTRAINT received_invoices_user_id_name_reference_key;
CREATE UNIQUE INDEX invoice_once ON bank.received_invoices(user_id,name,reference) WHERE NOT cancelled;
