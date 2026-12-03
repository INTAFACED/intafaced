-- svc-support · record the consumed second-person action approval on every desk settings audit log (issue #6509)
-- Reversal: 20261203033413_settings_approval_audit.down.sql
--
-- Until `support:admin` exists, every lead-only desk settings write consumes a second-person identity action approval
-- (matching `support.survey_log`). Existing rows written before this migration keep (NULL, NULL); every row written
-- with an approval must name both the approver (never the same person as the writer) and the approval id.

ALTER TABLE "support"."contact_channel_log"
  ADD COLUMN IF NOT EXISTS "approved_by" text,
  ADD COLUMN IF NOT EXISTS "approval_id" text;
ALTER TABLE "support"."contact_channel_log" DROP CONSTRAINT IF EXISTS "contact_channel_log_approval_ck";
ALTER TABLE "support"."contact_channel_log" ADD CONSTRAINT "contact_channel_log_approval_ck" CHECK (
  ("approved_by" IS NULL AND "approval_id" IS NULL)
  OR ("approved_by" IS NOT NULL AND "approval_id" IS NOT NULL AND char_length("approved_by") >= 1 AND "approved_by" <> "set_by" AND char_length("approval_id") >= 1)
);

ALTER TABLE "support"."attachment_settings_log"
  ADD COLUMN IF NOT EXISTS "approved_by" text,
  ADD COLUMN IF NOT EXISTS "approval_id" text;
ALTER TABLE "support"."attachment_settings_log" DROP CONSTRAINT IF EXISTS "attachment_settings_log_approval_ck";
ALTER TABLE "support"."attachment_settings_log" ADD CONSTRAINT "attachment_settings_log_approval_ck" CHECK (
  ("approved_by" IS NULL AND "approval_id" IS NULL)
  OR ("approved_by" IS NOT NULL AND "approval_id" IS NOT NULL AND char_length("approved_by") >= 1 AND "approved_by" <> "set_by" AND char_length("approval_id") >= 1)
);

ALTER TABLE "support"."help_centre_log"
  ADD COLUMN IF NOT EXISTS "approved_by" text,
  ADD COLUMN IF NOT EXISTS "approval_id" text;
ALTER TABLE "support"."help_centre_log" DROP CONSTRAINT IF EXISTS "help_centre_log_approval_ck";
ALTER TABLE "support"."help_centre_log" ADD CONSTRAINT "help_centre_log_approval_ck" CHECK (
  ("approved_by" IS NULL AND "approval_id" IS NULL)
  OR ("approved_by" IS NOT NULL AND "approval_id" IS NOT NULL AND char_length("approved_by") >= 1 AND "approved_by" <> "set_by" AND char_length("approval_id") >= 1)
);

ALTER TABLE "support"."help_centre_translation_log"
  ADD COLUMN IF NOT EXISTS "approved_by" text,
  ADD COLUMN IF NOT EXISTS "approval_id" text;
ALTER TABLE "support"."help_centre_translation_log" DROP CONSTRAINT IF EXISTS "help_centre_translation_log_approval_ck";
ALTER TABLE "support"."help_centre_translation_log" ADD CONSTRAINT "help_centre_translation_log_approval_ck" CHECK (
  ("approved_by" IS NULL AND "approval_id" IS NULL)
  OR ("approved_by" IS NOT NULL AND "approval_id" IS NOT NULL AND char_length("approved_by") >= 1 AND "approved_by" <> "set_by" AND char_length("approval_id") >= 1)
);

ALTER TABLE "support"."request_definition_log"
  ADD COLUMN IF NOT EXISTS "approved_by" text,
  ADD COLUMN IF NOT EXISTS "approval_id" text;
ALTER TABLE "support"."request_definition_log" DROP CONSTRAINT IF EXISTS "request_definition_log_approval_ck";
ALTER TABLE "support"."request_definition_log" ADD CONSTRAINT "request_definition_log_approval_ck" CHECK (
  ("approved_by" IS NULL AND "approval_id" IS NULL)
  OR ("approved_by" IS NOT NULL AND "approval_id" IS NOT NULL AND char_length("approved_by") >= 1 AND "approved_by" <> "actor_id" AND char_length("approval_id") >= 1)
);

ALTER TABLE "support"."sla_policy_log"
  ADD COLUMN IF NOT EXISTS "approved_by" text,
  ADD COLUMN IF NOT EXISTS "approval_id" text;
ALTER TABLE "support"."sla_policy_log" DROP CONSTRAINT IF EXISTS "sla_policy_log_approval_ck";
ALTER TABLE "support"."sla_policy_log" ADD CONSTRAINT "sla_policy_log_approval_ck" CHECK (
  ("approved_by" IS NULL AND "approval_id" IS NULL)
  OR ("approved_by" IS NOT NULL AND "approval_id" IS NOT NULL AND char_length("approved_by") >= 1 AND "approved_by" <> "set_by" AND char_length("approval_id") >= 1)
);

ALTER TABLE "support"."desk_macro_log"
  ADD COLUMN IF NOT EXISTS "approved_by" text,
  ADD COLUMN IF NOT EXISTS "approval_id" text;
ALTER TABLE "support"."desk_macro_log" DROP CONSTRAINT IF EXISTS "desk_macro_log_approval_ck";
ALTER TABLE "support"."desk_macro_log" ADD CONSTRAINT "desk_macro_log_approval_ck" CHECK (
  ("approved_by" IS NULL AND "approval_id" IS NULL)
  OR ("approved_by" IS NOT NULL AND "approval_id" IS NOT NULL AND char_length("approved_by") >= 1 AND "approved_by" <> "actor_id" AND char_length("approval_id") >= 1)
);
