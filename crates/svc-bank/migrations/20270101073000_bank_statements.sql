-- A cursor belongs to one test bank. A shorter history needs reconciliation.
ALTER TABLE bank.receiving_accounts ADD COLUMN book_id uuid;
ALTER TABLE bank.bank_orders ADD COLUMN book_id uuid;
