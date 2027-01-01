-- Which language the app spoke when somebody asked for a code, so that the mail speaks it too. NULL: English, as every mail before this.

ALTER TABLE "identity"."mail_outbox" ADD COLUMN IF NOT EXISTS "lang" text;
ALTER TABLE "identity"."mail_outbox" DROP CONSTRAINT IF EXISTS "mail_outbox_lang_check";
ALTER TABLE "identity"."mail_outbox" ADD CONSTRAINT "mail_outbox_lang_check" CHECK ("lang" IN ('en', 'es'));
