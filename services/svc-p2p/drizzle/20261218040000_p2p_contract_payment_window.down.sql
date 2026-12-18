-- Reverses 20261218040000_p2p_contract_payment_window.sql. Refuses while an order carries its terms: dropping them
-- would lose what its deal is checked against, and the older constraint cannot hold such an order.
-- The runner applies every down in reverse on each `--down`, so this file is a no-op once its columns are gone.
DO $outer$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'p2p' AND table_name = 'p2p_trades' AND column_name = 'contract_payment_window_seconds') THEN
    IF EXISTS (SELECT 1 FROM "p2p"."p2p_trades" WHERE "escrow_kind" = 'contract' AND "contract_dispute_window_seconds" IS NULL) THEN
      RAISE EXCEPTION 'p2p: contract-escrow orders carry a payment window and a contract; their terms cannot be dropped';
    END IF;
    EXECUTE $ddl$
ALTER TABLE "p2p"."p2p_trades" DROP CONSTRAINT IF EXISTS "p2p_trades_contract_terms_ck";
$ddl$;
    EXECUTE $ddl$
ALTER TABLE "p2p"."p2p_trades" ADD CONSTRAINT "p2p_trades_contract_terms_ck"
  CHECK (
    ("escrow_kind" = 'ledger'
      AND "contract_chain_id" IS NULL AND "contract_token" IS NULL AND "contract_units" IS NULL
      AND "contract_buyer_wallet" IS NULL AND "contract_dispute_window_seconds" IS NULL
      AND "contract_deal_id" IS NULL AND "contract_seller_wallet" IS NULL)
    OR ("escrow_kind" = 'contract'
      AND "contract_chain_id" > 0 AND "contract_token" ~ '^0x[0-9a-fA-F]{40}$' AND "contract_units" > 0
      AND "contract_buyer_wallet" ~ '^0x[0-9a-fA-F]{40}$' AND "contract_dispute_window_seconds" > 0
      AND ("contract_deal_id" IS NULL) = ("contract_seller_wallet" IS NULL))
  );
$ddl$;
    EXECUTE $ddl$
CREATE OR REPLACE FUNCTION "p2p"."p2p_trades_contract_escrow_fixed"() RETURNS trigger
  LANGUAGE plpgsql AS $fn$
BEGIN
  IF ROW(NEW."escrow_kind", NEW."contract_chain_id", NEW."contract_token", NEW."contract_units",
         NEW."contract_buyer_wallet", NEW."contract_dispute_window_seconds")
     IS DISTINCT FROM
     ROW(OLD."escrow_kind", OLD."contract_chain_id", OLD."contract_token", OLD."contract_units",
         OLD."contract_buyer_wallet", OLD."contract_dispute_window_seconds") THEN
    RAISE EXCEPTION 'p2p.escrow_kind_immutable: an order''s escrow kind and contract terms are fixed at take — trade %', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."contract_deal_id" IS NOT NULL
     AND ROW(NEW."contract_deal_id", NEW."contract_seller_wallet") IS DISTINCT FROM ROW(OLD."contract_deal_id", OLD."contract_seller_wallet") THEN
    RAISE EXCEPTION 'p2p.escrow_kind_immutable: an order''s contract deal is written once — trade %', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$fn$;
$ddl$;
    EXECUTE $ddl$
DROP INDEX IF EXISTS "p2p"."p2p_trades_contract_deal_uq";
CREATE UNIQUE INDEX "p2p_trades_contract_deal_uq"
  ON "p2p"."p2p_trades" ("contract_chain_id", "contract_deal_id") WHERE "contract_deal_id" IS NOT NULL;
ALTER TABLE "p2p"."p2p_trades" DROP COLUMN "contract_payment_window_seconds";
ALTER TABLE "p2p"."p2p_trades" DROP COLUMN IF EXISTS "contract_escrow";
$ddl$;
  END IF;
END;
$outer$;
