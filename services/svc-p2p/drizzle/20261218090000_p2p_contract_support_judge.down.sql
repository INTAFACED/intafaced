-- Reverses 20261218090000_p2p_contract_support_judge.sql. Refuses while an order names a judge: dropping it would lose what
-- its deal is checked against, and the older ruling guard cannot close an order that has a dispute record.
-- The runner applies every down in reverse on each `--down`, so this file is a no-op once its column is gone.
DO $outer$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'p2p' AND table_name = 'p2p_trades' AND column_name = 'contract_judge') THEN
    IF EXISTS (SELECT 1 FROM "p2p"."p2p_trades" WHERE "contract_judge" IS NOT NULL) THEN
      RAISE EXCEPTION 'p2p: contract-escrow orders name a support judge; their terms cannot be dropped';
    END IF;
    EXECUTE $ddl$
CREATE OR REPLACE FUNCTION "p2p"."p2p_trades_contract_escrow_fixed"() RETURNS trigger
  LANGUAGE plpgsql AS $fn$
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
$fn$;
$ddl$;
    EXECUTE $ddl$
CREATE OR REPLACE FUNCTION "p2p"."p2p_trades_disputed_needs_ruling"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  d_exists boolean;
  d_status text;
  d_moderator text;
  d_resolution text;
BEGIN
  -- `SELECT true, …` rather than testing FOUND afterwards: FOUND is set by the
  -- last statement that touched rows, and a guard whose correctness depends on
  -- no other statement having run since is a guard waiting for an edit.
  SELECT true, "status"::text, "moderator_id", "resolution"::text
    INTO d_exists, d_status, d_moderator, d_resolution
    FROM "p2p"."p2p_disputes" WHERE "trade_id" = NEW."id";

  -- A contract-escrow order is disputed on the contract, never here: openDispute refuses it, so it has no dispute
  -- record and no human ruling to match. The contract already moved the coins (released to the buyer, refunded to the
  -- seller), and syncContractDeal only records that outcome; settleOnce refuses a contract order, so nothing posts. The
  -- escrow kind is fixed at take (p2p_trades_contract_escrow_fixed), so a ledger order cannot claim this branch.
  IF OLD."escrow_kind" = 'contract' AND NEW."escrow_kind" = 'contract' AND NOT coalesce(d_exists, false) THEN
    RETURN NEW;
  END IF;

  -- UNDER DISPUTE — three ways to be, so that changing status first does not
  -- change the answer. See 0003 section A.
  IF NOT (OLD."status" = 'disputed' OR NEW."status" = 'disputed' OR coalesce(d_exists, false)) THEN
    RETURN NEW;
  END IF;

  -- (B) A disputed trade may not quietly stop being disputed.
  IF OLD."status" = 'disputed' AND NEW."status" <> 'disputed' AND NEW."resolution" IS NULL THEN
    RAISE EXCEPTION
      'p2p: trade % is disputed and cannot return to a live state — the only edges out of `disputed` are '
      'released and cancelled, and both require an attributed human ruling. Un-disputing first was how a '
      'backstop timer terminated an escrow in two statements instead of one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- (C) The first terminal write must be an attributed human ruling.
  IF OLD."resolution" IS NULL AND NEW."resolution" IS NOT NULL THEN
    IF NOT coalesce(d_exists, false) THEN
      RAISE EXCEPTION
        'p2p: trade % was disputed and its dispute record is missing — an escrow cannot terminate on a ruling '
        'that no longer exists', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;

    IF d_status IS DISTINCT FROM 'resolved'
       OR NOT "p2p"."is_natural_person_id"(d_moderator) THEN
      RAISE EXCEPTION
        'p2p: a disputed escrow terminates only on a human ruling — trade % has no attributed moderator '
        'decision (dispute is %, ruled by %). The moderator must be a natural-person id: a lowercase '
        'canonical UUID, the same identifier space as the two parties. A machine principal is not one, '
        'whatever it is called', NEW."id", coalesce(d_status, 'absent'), coalesce(d_moderator, 'nobody')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- (D) The ruling match, including a later rewrite. dispute_resolution and
  -- trade_resolution are different enums. release → released. refund → refunded.
  -- voided is not a ruling. A write that keeps the matching pair still passes,
  -- so stamping settled_at is not a second resolution.
  IF NEW."resolution" IS NOT NULL THEN
    IF NOT (
         (d_resolution = 'release' AND NEW."resolution"::text = 'released')
      OR (d_resolution = 'refund' AND NEW."resolution"::text = 'refunded')
    ) THEN
      RAISE EXCEPTION
        'p2p: trade % terminal resolution % does not match the human ruling %. A disputed escrow settles only '
        'as that ruling — a mismatched release posts escrowRelease to the buyer, and voided posts nothing',
        NEW."id", NEW."resolution", coalesce(d_resolution, 'none')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END $fn$;
$ddl$;
    EXECUTE $ddl$
ALTER TABLE "p2p"."p2p_trades" DROP CONSTRAINT IF EXISTS "p2p_trades_contract_judge_ck";
ALTER TABLE "p2p"."p2p_trades" DROP COLUMN "contract_judge";
$ddl$;
  END IF;
END;
$outer$;
