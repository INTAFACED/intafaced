-- svc-identity · organization seat invitations (#12781)
-- Reversal: 20261203161210_organization_member_invites.down.sql
--
-- A seat takes effect only once the invited person accepts it.
-- Pending offers live here; active seats live solely in organization_members.

CREATE TABLE IF NOT EXISTS "identity"."organization_member_invites" (
  "org_id"             uuid NOT NULL REFERENCES "identity"."organizations"("id") ON DELETE CASCADE,
  "user_id"            uuid NOT NULL REFERENCES "identity"."users"("id") ON DELETE CASCADE,
  "role"               text NOT NULL,
  "invited_by"         uuid NOT NULL REFERENCES "identity"."users"("id"),
  "second_approver_id" uuid REFERENCES "identity"."users"("id"),
  "created_at"         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE "identity"."organization_member_invites" DROP CONSTRAINT IF EXISTS "organization_member_invites_role_ck";
ALTER TABLE "identity"."organization_member_invites" ADD CONSTRAINT "organization_member_invites_role_ck"
  CHECK ("role" IN ('admin', 'trader', 'auditor', 'risk-manager'));

ALTER TABLE "identity"."organization_member_invites" DROP CONSTRAINT IF EXISTS "organization_member_invites_admin_approver_ck";
ALTER TABLE "identity"."organization_member_invites" ADD CONSTRAINT "organization_member_invites_admin_approver_ck"
  CHECK ("role" <> 'admin' OR ("second_approver_id" IS NOT NULL AND "second_approver_id" <> "invited_by"));

CREATE UNIQUE INDEX IF NOT EXISTS "organization_member_invites_pk"
  ON "identity"."organization_member_invites" ("org_id", "user_id");

CREATE INDEX IF NOT EXISTS "organization_member_invites_user_idx"
  ON "identity"."organization_member_invites" ("user_id");
