-- svc-identity · authoritative Blueprint lifecycle ordering (#4546).
-- Records per-(user_id, blueprint_id) create/delete evidence and the profile's
-- latest Blueprint lifecycle watermark so delayed create/delete replays cannot
-- resurrect erased Blueprints or overwrite newer replacements, while legitimate
-- replacements still link.
-- Reversal: 20261203052254_blueprint_lifecycle_ordering.down.sql

ALTER TABLE "identity"."profiles"
  ADD COLUMN IF NOT EXISTS "blueprint_event_at" timestamptz;

CREATE TABLE IF NOT EXISTS "identity"."blueprint_lifecycle" (
  "user_id"       uuid NOT NULL REFERENCES "identity"."users" ("id") ON DELETE CASCADE,
  "blueprint_id"  uuid NOT NULL,
  "created_at"    timestamptz,
  "deleted_at"    timestamptz,
  "updated_at"    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "blueprint_id")
);

CREATE INDEX IF NOT EXISTS "blueprint_lifecycle_user_idx"
  ON "identity"."blueprint_lifecycle" ("user_id");

INSERT INTO "identity"."blueprint_lifecycle" ("user_id", "blueprint_id", "created_at", "updated_at")
SELECT "user_id", "blueprint_id", "updated_at", "updated_at"
  FROM "identity"."profiles"
 WHERE "blueprint_id" IS NOT NULL
ON CONFLICT ("user_id", "blueprint_id") DO NOTHING;

UPDATE "identity"."profiles"
   SET "blueprint_event_at" = "updated_at"
 WHERE "blueprint_id" IS NOT NULL
   AND "blueprint_event_at" IS NULL;
