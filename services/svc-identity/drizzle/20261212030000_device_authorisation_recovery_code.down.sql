-- Reversal of 20261212030000_device_authorisation_recovery_code.sql
ALTER TABLE "identity"."device_authorisations" DROP COLUMN IF EXISTS "recovery_code";
