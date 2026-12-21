-- intafaced:destructive — reversal of 20261220140000_pay_payout_approval_binding_frozen.sql
--
-- Drops the trigger that refuses a change to what a payout approval is bound to, and the function it calls. The
-- approvals table and its rows stay; the payout guard still matches approvals by payload hash and refuses a row whose
-- own columns do not hash to it.

DROP TRIGGER IF EXISTS "control_payout_approvals_binding_frozen_trg" ON "pay"."control_payout_approvals";
DROP FUNCTION IF EXISTS "pay"."control_payout_approvals_binding_frozen"();
