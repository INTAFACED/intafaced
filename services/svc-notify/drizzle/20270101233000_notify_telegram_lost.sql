-- svc-notify · a chat that no longer takes our messages
--
-- Since when Telegram refuses them: the person blocked the bot, or the account is gone. Nothing waits for such a chat and the app says that it isn't
-- reached. It is empty again as soon as they write to the bot or let it back in.

ALTER TABLE "notify"."telegram_links" ADD COLUMN IF NOT EXISTS "lost_at" timestamp with time zone;
