-- Reverses 20261202102441_pay_affiliate_accruals.sql. Unaccrued affiliate outbox rows are dropped; nothing else changes.
DROP TABLE IF EXISTS "pay"."affiliate_accruals";
