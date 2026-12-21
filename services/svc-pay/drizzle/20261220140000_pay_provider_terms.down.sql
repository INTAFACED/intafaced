-- intafaced:destructive — reversal of 20261220140000_pay_provider_terms.sql
--
-- Drops every provider's recorded fee schedule and reserve terms, and their history.

DROP TRIGGER IF EXISTS "provider_terms_versioned_trg" ON "pay"."provider_terms";
DROP FUNCTION IF EXISTS "pay"."provider_terms_versioned"();
DROP TRIGGER IF EXISTS "provider_fee_lines_append_only_trg" ON "pay"."provider_fee_lines";
DROP TRIGGER IF EXISTS "provider_terms_events_append_only_trg" ON "pay"."provider_terms_events";
DROP FUNCTION IF EXISTS "pay"."provider_terms_append_only"();
DROP TABLE IF EXISTS "pay"."provider_terms_events";
DROP TABLE IF EXISTS "pay"."provider_fee_lines";
DROP TABLE IF EXISTS "pay"."provider_terms";
