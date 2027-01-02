-- svc-notify · a way that somebody confirmed and that is gone since
--
-- That their limit for a day goes up is told on every way they had confirmed in the last seven days, also on one that was removed, replaced, pushed out or
-- signed out since. Nothing else goes there. It is kept by the tables themselves, so no way of ending one has to remember it, and it is gone after the
-- seven days. A device that somebody else confirms is theirs from then on. Of a chat in Telegram the same holds.

CREATE TABLE IF NOT EXISTS "notify"."left_ways" (
  "user_id" text NOT NULL,
  "channel" text NOT NULL,
  "way" text NOT NULL,
  "address" text NOT NULL,
  "locale" text NOT NULL,
  "left_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "channel", "way")
);
CREATE INDEX IF NOT EXISTS "left_ways_way_idx" ON "notify"."left_ways" ("channel", "way");
CREATE INDEX IF NOT EXISTS "left_ways_left_at_idx" ON "notify"."left_ways" ("left_at");

CREATE OR REPLACE FUNCTION "notify"."keep_left_way"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  "its" "notify"."left_ways";
BEGIN
  "its"."user_id" := OLD."user_id"::text;
  "its"."left_at" := now();
  IF TG_TABLE_NAME = 'push_devices' THEN
    "its"."channel" := 'push'; "its"."way" := OLD."device"; "its"."address" := OLD."address"; "its"."locale" := OLD."locale";
  ELSIF TG_TABLE_NAME = 'telegram_links' THEN
    "its"."channel" := 'telegram'; "its"."way" := OLD."chat_id"; "its"."address" := OLD."chat_id"; "its"."locale" := 'en';
  ELSE
    "its"."channel" := OLD."channel"; "its"."way" := OLD."address"; "its"."address" := OLD."address"; "its"."locale" := OLD."locale";
  END IF;
  DELETE FROM "notify"."left_ways" WHERE "left_at" < now() - interval '7 days';
  INSERT INTO "notify"."left_ways" VALUES ("its".*)
    ON CONFLICT ("user_id", "channel", "way") DO UPDATE SET "address" = EXCLUDED."address", "locale" = EXCLUDED."locale", "left_at" = EXCLUDED."left_at";
  RETURN NULL;
END $$;

-- One that never said which sign-in it is in hears nothing, so nothing is kept of it.
CREATE OR REPLACE TRIGGER "push_devices_left" AFTER DELETE ON "notify"."push_devices"
  FOR EACH ROW WHEN (OLD."sign_in" IS NOT NULL) EXECUTE FUNCTION "notify"."keep_left_way"();
CREATE OR REPLACE TRIGGER "telegram_links_left" AFTER DELETE ON "notify"."telegram_links"
  FOR EACH ROW EXECUTE FUNCTION "notify"."keep_left_way"();
CREATE OR REPLACE TRIGGER "channel_targets_left" AFTER DELETE ON "notify"."channel_targets"
  FOR EACH ROW WHEN (OLD."channel" <> 'push' AND OLD."verified_at" IS NOT NULL) EXECUTE FUNCTION "notify"."keep_left_way"();
CREATE OR REPLACE TRIGGER "channel_targets_replaced" AFTER UPDATE OF "address" ON "notify"."channel_targets"
  FOR EACH ROW WHEN (OLD."channel" <> 'push' AND OLD."verified_at" IS NOT NULL AND OLD."address" <> NEW."address")
  EXECUTE FUNCTION "notify"."keep_left_way"();

CREATE OR REPLACE FUNCTION "notify"."take_left_way"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'push_devices' THEN
    DELETE FROM "notify"."left_ways" WHERE "channel" = 'push' AND "way" = NEW."device";
  ELSE
    DELETE FROM "notify"."left_ways" WHERE "channel" = 'telegram' AND "way" = NEW."chat_id";
  END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER "push_devices_taken" AFTER INSERT ON "notify"."push_devices"
  FOR EACH ROW EXECUTE FUNCTION "notify"."take_left_way"();
CREATE OR REPLACE TRIGGER "telegram_links_taken" AFTER INSERT ON "notify"."telegram_links"
  FOR EACH ROW EXECUTE FUNCTION "notify"."take_left_way"();

-- Which chat a message is for, where it doesn't simply go to the one that is linked when it goes out.
ALTER TABLE "notify"."telegram_alerts" ADD COLUMN IF NOT EXISTS "chat_id" text;
