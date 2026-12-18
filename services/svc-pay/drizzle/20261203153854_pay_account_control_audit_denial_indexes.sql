-- Partial indexes on pay.account_control_audit separating authorized founder actions
-- from unverified/unauthorized denials so history reads always prioritize founder
-- actions and denial bounds stay O(1) per merchant (#12772).
-- Reversal: 20261203153854_pay_account_control_audit_denial_indexes.down.sql

CREATE INDEX pay_account_control_history_authorized
  ON pay.account_control_audit (merchant_id, sequence DESC)
  WHERE (
    result->>'outcome' = 'refused'
    AND result->>'code' IN ('operator.denied', 'mfa.required', 'authority.unavailable')
    AND result->'current' = 'null'::jsonb
  ) IS NOT TRUE;

CREATE INDEX pay_account_control_history_unauthorized
  ON pay.account_control_audit (merchant_id, sequence DESC)
  WHERE (
    result->>'outcome' = 'refused'
    AND result->>'code' IN ('operator.denied', 'mfa.required', 'authority.unavailable')
    AND result->'current' = 'null'::jsonb
  ) IS TRUE;
