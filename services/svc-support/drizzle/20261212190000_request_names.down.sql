-- Reverse 20261212190000_request_names.sql
-- intafaced:destructive the public names and the file names set since are dropped; the requests, replies and files stay.

ALTER TABLE "support"."ticket_attachments" DROP CONSTRAINT IF EXISTS "ticket_attachments_file_name_len_ck";
ALTER TABLE "support"."ticket_attachments" DROP COLUMN IF EXISTS "file_name";
ALTER TABLE "support"."staff_signatures" DROP CONSTRAINT IF EXISTS "staff_signatures_public_name_len_ck";
ALTER TABLE "support"."staff_signatures" DROP COLUMN IF EXISTS "public_name";
