-- The same statement position can be reused after restoring an older book.
ALTER TABLE bank.receiving_accounts ADD COLUMN last_mark text;

-- A prior handoff may already have reached the bank, even without a receipt.
ALTER TABLE bank.bank_orders ADD COLUMN attempted boolean NOT NULL DEFAULT false;
UPDATE bank.bank_orders o SET attempted=true
FROM bank.dated_bills b WHERE b.id=o.id AND (b.sent_at IS NOT NULL OR o.book_id IS NOT NULL);
