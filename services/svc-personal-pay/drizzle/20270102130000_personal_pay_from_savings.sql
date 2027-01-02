-- So much of a payment comes out of its person's savings, in the same transaction that pays (PayTogether.sol, which then is its guard). Null: the wallet pays
-- all of it. The pool, the most shares that part may cost, and what the pool calls itself stand as the person was given them to sign.
ALTER TABLE personal_pay.spends
  ADD COLUMN from_savings numeric(38, 0) CHECK (from_savings > 0 AND from_savings <= units),
  ADD COLUMN savings_pool text CHECK (savings_pool ~ '^0x[0-9a-f]{40}$'),
  ADD COLUMN savings_pool_name text,
  ADD COLUMN savings_pool_version text,
  ADD COLUMN savings_most numeric(78, 0) CHECK (savings_most > 0),
  -- The pool's next number for a permit. Null: our contract may take shares already.
  ADD COLUMN shares_nonce numeric(78, 0),
  ADD COLUMN savings_signature text,
  ADD COLUMN shares_signature text,
  ADD CONSTRAINT spends_from_savings CHECK (from_savings IS NULL OR (
    savings_pool IS NOT NULL AND savings_pool_name IS NOT NULL AND savings_pool_version IS NOT NULL AND savings_most IS NOT NULL
    AND spend_id IS NOT NULL AND (signature IS NULL OR savings_signature IS NOT NULL) AND (asked_signature IS NULL OR savings_signature IS NOT NULL)));
