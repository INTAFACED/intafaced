-- intafaced:destructive — reversal of 20261204021634_pay_link_overpayments.sql
--
-- Drops every recorded link overpayment. The payments stay captured; nothing says they were taken past their link.

DROP TRIGGER IF EXISTS "link_overpayments_kept_trg" ON "pay"."link_overpayments";
DROP FUNCTION IF EXISTS "pay"."link_overpayments_kept"();
DROP TABLE IF EXISTS "pay"."link_overpayments";
