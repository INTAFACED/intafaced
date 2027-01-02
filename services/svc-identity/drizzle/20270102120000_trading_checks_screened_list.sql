-- Against which list a person was last screened. Null: against one from before this was kept, so they are screened again.
ALTER TABLE "identity"."trading_checks" ADD COLUMN IF NOT EXISTS "screened_list" text;
CREATE INDEX IF NOT EXISTS "trading_checks_cleared_idx" ON "identity"."trading_checks" ("screened_list") WHERE "outcome" = 'cleared';
