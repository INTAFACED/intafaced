-- Reversal of 20261203161210_organization_member_invites.sql

DROP INDEX IF EXISTS "identity"."organization_member_invites_user_idx";
DROP INDEX IF EXISTS "identity"."organization_member_invites_pk";
DROP TABLE IF EXISTS "identity"."organization_member_invites";
