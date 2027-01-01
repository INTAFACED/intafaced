-- A bill or an invoice paid straight from somebody's own wallet, beside a shop: word for word what was offered them, and how many payments the bank had
-- and which day it was there before this one went, so that a lost answer is settled and never paid again.
ALTER TABLE bank.bank_orders ADD COLUMN offer text, ADD COLUMN head bigint, ADD COLUMN sent_day text;
