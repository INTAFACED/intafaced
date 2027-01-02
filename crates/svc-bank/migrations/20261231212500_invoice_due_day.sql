-- A day printed on the invoice stays the same in every time zone.
-- Earlier receipts keep it unknown. The transfer clock remains on the order.
ALTER TABLE bank.received_invoices ADD COLUMN invoice_due_day date;
