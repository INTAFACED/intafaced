-- svc-notify · a chat that stops taking our messages counts as gone from then on
--
-- Its row stays, so that the app can say that it isn't reached. Whoever asks whether a way of somebody went has to hear of it all the same.

CREATE OR REPLACE TRIGGER "telegram_links_lost" AFTER UPDATE ON "notify"."telegram_links"
  FOR EACH ROW WHEN (OLD."lost_at" IS NULL AND NEW."lost_at" IS NOT NULL) EXECUTE FUNCTION "notify"."keep_way_gone"();
