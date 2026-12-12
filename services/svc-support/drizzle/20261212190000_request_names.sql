-- svc-support · a request shows the support person's public name and each file's name (#15409)
-- Reversal: 20261212190000_request_names.down.sql
--
-- Both are optional, so every row already stored stays as it is: a person who set no public name is "Support" to the
-- customer, and a file sent before this has its kind for a name.

ALTER TABLE "support"."staff_signatures" ADD COLUMN IF NOT EXISTS "public_name" text;
ALTER TABLE "support"."staff_signatures" DROP CONSTRAINT IF EXISTS "staff_signatures_public_name_len_ck";
ALTER TABLE "support"."staff_signatures" ADD CONSTRAINT "staff_signatures_public_name_len_ck"
  CHECK ("public_name" IS NULL OR char_length("public_name") BETWEEN 1 AND 40);

ALTER TABLE "support"."ticket_attachments" ADD COLUMN IF NOT EXISTS "file_name" text;
ALTER TABLE "support"."ticket_attachments" DROP CONSTRAINT IF EXISTS "ticket_attachments_file_name_len_ck";
ALTER TABLE "support"."ticket_attachments" ADD CONSTRAINT "ticket_attachments_file_name_len_ck"
  CHECK ("file_name" IS NULL OR char_length("file_name") BETWEEN 1 AND 200);
