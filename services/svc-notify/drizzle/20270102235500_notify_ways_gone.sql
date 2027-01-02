-- intafaced:destructive no row of before goes: the one new table forgets what is older than four days
-- svc-notify · when a way that somebody had confirmed went
--
-- Something that waits so that the owner of an account hears of it first has to know whether a device, an address or a chat went just before. The tables
-- keep that themselves, so no way of ending one has to remember it. Only whose it was and when, never which one, and nothing older than four days.

CREATE TABLE IF NOT EXISTS "notify"."ways_gone" (
  "user_id" text NOT NULL,
  "gone_at" timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS "ways_gone_user_idx" ON "notify"."ways_gone" ("user_id", "gone_at");
CREATE INDEX IF NOT EXISTS "ways_gone_at_idx" ON "notify"."ways_gone" ("gone_at");

CREATE OR REPLACE FUNCTION "notify"."keep_way_gone"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "notify"."ways_gone" WHERE "gone_at" < now() - interval '4 days';
  INSERT INTO "notify"."ways_gone" ("user_id") VALUES (OLD."user_id"::text);
  RETURN NULL;
END $$;

-- A device that never said which sign-in it is in heard nothing.
CREATE OR REPLACE TRIGGER "push_devices_gone" AFTER DELETE ON "notify"."push_devices"
  FOR EACH ROW WHEN (OLD."sign_in" IS NOT NULL) EXECUTE FUNCTION "notify"."keep_way_gone"();
CREATE OR REPLACE TRIGGER "telegram_links_gone" AFTER DELETE ON "notify"."telegram_links"
  FOR EACH ROW EXECUTE FUNCTION "notify"."keep_way_gone"();
-- Of push that table only holds which one was asked last.
CREATE OR REPLACE TRIGGER "channel_targets_gone" AFTER DELETE ON "notify"."channel_targets"
  FOR EACH ROW WHEN (OLD."channel" <> 'push' AND OLD."verified_at" IS NOT NULL) EXECUTE FUNCTION "notify"."keep_way_gone"();
CREATE OR REPLACE TRIGGER "channel_targets_replaced" AFTER UPDATE ON "notify"."channel_targets"
  FOR EACH ROW WHEN (OLD."channel" <> 'push' AND OLD."verified_at" IS NOT NULL AND (OLD."address" <> NEW."address" OR NEW."verified_at" IS NULL))
  EXECUTE FUNCTION "notify"."keep_way_gone"();
