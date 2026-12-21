-- Reverses 20261220130000_split_pay.sql.

DROP INDEX IF EXISTS "bank"."personal_transfers_group_reference_idx";
DROP TABLE IF EXISTS "bank"."pay_group_expense_parts";
DROP TABLE IF EXISTS "bank"."pay_group_expenses";
DROP TABLE IF EXISTS "bank"."pay_group_members";
DROP TABLE IF EXISTS "bank"."pay_groups";
DROP TABLE IF EXISTS "bank"."bill_split_parts";
DROP TABLE IF EXISTS "bank"."bill_splits";
DROP TABLE IF EXISTS "bank"."split_pay_terms";
