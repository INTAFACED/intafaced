-- svc-notify · saved scans that are watched with the app closed
--
-- `ask` is `scanAskSchema` in packages/contracts/src/notify-scan-procedures.ts, the scan's rules as they were when somebody began to watch it.
-- `state` is what the looks leave behind: which markets stood outside, and what was told of them.

CREATE TABLE IF NOT EXISTS "notify"."watched_scans" (
  "id" uuid PRIMARY KEY,
  "user_id" text NOT NULL,
  "scan_id" text NOT NULL,
  "name" text NOT NULL,
  "ask" jsonb NOT NULL,
  "active" boolean NOT NULL DEFAULT true,
  "state" jsonb NOT NULL,
  "rev" bigint NOT NULL DEFAULT 1,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "checked_at" timestamptz,
  CONSTRAINT "watched_scans_one_each_uq" UNIQUE ("user_id", "scan_id")
);
CREATE INDEX IF NOT EXISTS "watched_scans_active_idx" ON "notify"."watched_scans" ("created_at") WHERE "active";
