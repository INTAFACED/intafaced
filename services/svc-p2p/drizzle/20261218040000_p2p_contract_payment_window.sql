-- svc-p2p · a contract-escrow order fixes the payment window and the escrow contract its deal must carry (J-p2p-21).
-- Reversal: 20261218040000_p2p_contract_payment_window.down.sql
--
-- The escrow contract holds the seller's coins for the buyer's payment window and returns them to the seller alone only
-- after it, so the order records that window and the deal must match it. It is written once, like the deal id.
-- Deal ids start at 1 on every contract, so the order also records which contract its deal is on, fixed at take, and one
-- deal backs one order per contract.
-- An order taken before this migration carries the old dispute window and neither of these: it stays readable, and no deal
-- of any contract can be attached to it or move it.
ALTER TABLE "p2p"."p2p_trades" ADD COLUMN IF NOT EXISTS "contract_payment_window_seconds" integer;
ALTER TABLE "p2p"."p2p_trades" ADD COLUMN IF NOT EXISTS "contract_escrow" text;

ALTER TABLE "p2p"."p2p_trades" DROP CONSTRAINT IF EXISTS "p2p_trades_contract_terms_ck";
ALTER TABLE "p2p"."p2p_trades" ADD CONSTRAINT "p2p_trades_contract_terms_ck"
  CHECK (
    ("escrow_kind" = 'ledger'
      AND "contract_chain_id" IS NULL AND "contract_token" IS NULL AND "contract_units" IS NULL
      AND "contract_buyer_wallet" IS NULL AND "contract_dispute_window_seconds" IS NULL
      AND "contract_payment_window_seconds" IS NULL AND "contract_escrow" IS NULL
      AND "contract_deal_id" IS NULL AND "contract_seller_wallet" IS NULL)
    OR ("escrow_kind" = 'contract'
      AND "contract_chain_id" IS NOT NULL AND "contract_token" IS NOT NULL AND "contract_units" IS NOT NULL
      AND "contract_buyer_wallet" IS NOT NULL
      AND "contract_chain_id" > 0 AND "contract_token" ~ '^0x[0-9a-fA-F]{40}$' AND "contract_units" > 0
      AND "contract_buyer_wallet" ~ '^0x[0-9a-fA-F]{40}$'
      AND ("contract_dispute_window_seconds" IS NULL OR "contract_dispute_window_seconds" > 0)
      AND ("contract_payment_window_seconds" IS NULL OR "contract_payment_window_seconds" > 0)
      AND ("contract_escrow" IS NOT NULL OR "contract_dispute_window_seconds" IS NOT NULL)
      AND ("contract_escrow" IS NULL OR "contract_escrow" ~ '^0x[0-9a-fA-F]{40}$')
      AND ("contract_deal_id" IS NULL) = ("contract_seller_wallet" IS NULL)
      AND ("contract_deal_id" IS NULL OR "contract_payment_window_seconds" IS NOT NULL
           OR "contract_dispute_window_seconds" IS NOT NULL))
  );

DROP INDEX IF EXISTS "p2p"."p2p_trades_contract_deal_uq";
CREATE UNIQUE INDEX "p2p_trades_contract_deal_uq"
  ON "p2p"."p2p_trades" ("contract_chain_id", lower(coalesce("contract_escrow", '')), "contract_deal_id")
  WHERE "contract_deal_id" IS NOT NULL;

CREATE OR REPLACE FUNCTION "p2p"."p2p_trades_contract_escrow_fixed"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."escrow_kind", NEW."contract_chain_id", NEW."contract_token", NEW."contract_units",
         NEW."contract_buyer_wallet", NEW."contract_dispute_window_seconds", NEW."contract_escrow")
     IS DISTINCT FROM
     ROW(OLD."escrow_kind", OLD."contract_chain_id", OLD."contract_token", OLD."contract_units",
         OLD."contract_buyer_wallet", OLD."contract_dispute_window_seconds", OLD."contract_escrow")
     OR (OLD."contract_payment_window_seconds" IS NOT NULL
         AND NEW."contract_payment_window_seconds" IS DISTINCT FROM OLD."contract_payment_window_seconds") THEN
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
$$;
