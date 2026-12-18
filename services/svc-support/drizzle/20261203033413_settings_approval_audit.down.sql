-- Reverse 20261203033413_settings_approval_audit.sql
-- intafaced:destructive drops approval audit columns added by 20261203033413_settings_approval_audit.sql.

ALTER TABLE "support"."desk_macro_log" DROP CONSTRAINT IF EXISTS "desk_macro_log_approval_ck";
ALTER TABLE "support"."desk_macro_log" DROP COLUMN IF EXISTS "approval_id", DROP COLUMN IF EXISTS "approved_by";

ALTER TABLE "support"."sla_policy_log" DROP CONSTRAINT IF EXISTS "sla_policy_log_approval_ck";
ALTER TABLE "support"."sla_policy_log" DROP COLUMN IF EXISTS "approval_id", DROP COLUMN IF EXISTS "approved_by";

ALTER TABLE "support"."request_definition_log" DROP CONSTRAINT IF EXISTS "request_definition_log_approval_ck";
ALTER TABLE "support"."request_definition_log" DROP COLUMN IF EXISTS "approval_id", DROP COLUMN IF EXISTS "approved_by";

ALTER TABLE "support"."help_centre_translation_log" DROP CONSTRAINT IF EXISTS "help_centre_translation_log_approval_ck";
ALTER TABLE "support"."help_centre_translation_log" DROP COLUMN IF EXISTS "approval_id", DROP COLUMN IF EXISTS "approved_by";

ALTER TABLE "support"."help_centre_log" DROP CONSTRAINT IF EXISTS "help_centre_log_approval_ck";
ALTER TABLE "support"."help_centre_log" DROP COLUMN IF EXISTS "approval_id", DROP COLUMN IF EXISTS "approved_by";

ALTER TABLE "support"."attachment_settings_log" DROP CONSTRAINT IF EXISTS "attachment_settings_log_approval_ck";
ALTER TABLE "support"."attachment_settings_log" DROP COLUMN IF EXISTS "approval_id", DROP COLUMN IF EXISTS "approved_by";

ALTER TABLE "support"."contact_channel_log" DROP CONSTRAINT IF EXISTS "contact_channel_log_approval_ck";
ALTER TABLE "support"."contact_channel_log" DROP COLUMN IF EXISTS "approval_id", DROP COLUMN IF EXISTS "approved_by";
