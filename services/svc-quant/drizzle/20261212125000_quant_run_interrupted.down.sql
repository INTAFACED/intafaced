-- Reverses the interrupted-run migration. An interrupted run whose key was used again is lost, with its label: the old
-- index allows one row per key.
ALTER TABLE "quant"."runs" DISABLE TRIGGER "runs_finish_once";
WITH superseded AS (
  SELECT r."id" FROM "quant"."runs" r
   WHERE r."outcome_code" = 'interrupted'
     AND EXISTS (
       SELECT 1 FROM "quant"."runs" later
        WHERE later."scope_key" = r."scope_key" AND later."idempotency_key" = r."idempotency_key"
          AND (later."started_at", later."id") > (r."started_at", r."id")
     )
), labels AS (
  DELETE FROM "quant"."run_labels" l USING superseded s WHERE l."run_id" = s."id"
)
DELETE FROM "quant"."runs" r USING superseded s WHERE r."id" = s."id";
ALTER TABLE "quant"."runs" ENABLE TRIGGER "runs_finish_once";

DROP INDEX IF EXISTS "quant"."runs_open_idx";
DROP INDEX IF EXISTS "quant"."runs_scope_key_idx";
CREATE UNIQUE INDEX "runs_scope_key_idx" ON "quant"."runs" ("scope_key", "idempotency_key");
