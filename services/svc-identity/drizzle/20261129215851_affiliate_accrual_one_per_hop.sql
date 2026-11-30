-- svc-identity · one commission per fee event per hop (#9938)
-- Reversal: 20261129215851_affiliate_accrual_one_per_hop.down.sql
--
-- A fee event earns one commission at each hop. The older key (fee event, beneficiary, hop) let a fee reported again
-- after a referrer rebind accrue a second hop-0 row to the new referrer: a rebind changes the relationship from now on
-- and never re-attributes a fee that has already accrued. This key holds that for every writer, concurrent ones too.

CREATE UNIQUE INDEX IF NOT EXISTS "affiliate_commission_accruals_fee_event_hop_uq"
  ON "identity"."affiliate_commission_accruals" ("fee_event_id", "hop");
