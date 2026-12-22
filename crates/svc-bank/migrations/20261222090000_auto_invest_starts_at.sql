-- The date a recurring buy began on. Its later dates are counted from this one, as a standing order's are, so a buy on
-- the 31st returns to the 31st after a shorter month. A null reads as next_run_at.
-- Reversal: 20261222090000_auto_invest_starts_at.down.sql
--
-- Existing rules take the date of their first run, which its key holds (dca:<rule id>:<date>), or else their next one.

ALTER TABLE "bank"."auto_invest_rules" ADD COLUMN IF NOT EXISTS "starts_at" timestamptz;

UPDATE "bank"."auto_invest_rules" AS r
SET "starts_at" = COALESCE(
  (
    SELECT min(substr(n."client_run_id", 42)::timestamptz)
    FROM "bank"."auto_invest_runs" AS n
    WHERE n."rule_id" = r."id"
      AND n."client_run_id" ~ '^dca:[0-9a-f-]{36}:[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$'
  ),
  r."next_run_at"
)
WHERE r."kind" = 'dca' AND r."starts_at" IS NULL;
