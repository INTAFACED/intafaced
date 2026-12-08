-- Lets a request be approved by the person who made it.
ALTER TABLE "identity"."action_approvals" DROP CONSTRAINT IF EXISTS "action_approvals_distinct_ck";
