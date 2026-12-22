-- Reverses 20261222090000_auto_invest_starts_at.sql.

ALTER TABLE "bank"."auto_invest_rules" DROP COLUMN IF EXISTS "starts_at";
