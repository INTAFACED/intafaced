-- svc-p2p · a contract-escrow order names the support judge its deal must carry (project-state#4984).
-- Reversal: 20261218090000_p2p_contract_support_judge.down.sql
--
-- The judge is recorded when the order is placed and fixed with its other contract terms, so a deal that names another
-- judge, or none, cannot hold the order. An order taken before this migration names none: no deal can be attached to it.
-- A dispute on the contract now has a dispute record too, for support to rule on, so the ruling guard can no longer tell a
-- contract order by the absence of one. It judges every ledger order exactly as before.
ALTER TABLE "p2p"."p2p_trades" ADD COLUMN IF NOT EXISTS "contract_judge" text;

ALTER TABLE "p2p"."p2p_trades" DROP CONSTRAINT IF EXISTS "p2p_trades_contract_judge_ck";
ALTER TABLE "p2p"."p2p_trades" ADD CONSTRAINT "p2p_trades_contract_judge_ck"
  CHECK ("contract_judge" IS NULL OR ("escrow_kind" = 'contract' AND "contract_judge" ~ '^0x[0-9a-fA-F]{40}$'));

CREATE OR REPLACE FUNCTION "p2p"."p2p_trades_contract_escrow_fixed"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."escrow_kind", NEW."contract_chain_id", NEW."contract_token", NEW."contract_units",
         NEW."contract_buyer_wallet", NEW."contract_dispute_window_seconds", NEW."contract_escrow",
         NEW."contract_judge")
     IS DISTINCT FROM
     ROW(OLD."escrow_kind", OLD."contract_chain_id", OLD."contract_token", OLD."contract_units",
         OLD."contract_buyer_wallet", OLD."contract_dispute_window_seconds", OLD."contract_escrow",
         OLD."contract_judge")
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

-- A contract order may close without matching the moderator's ruling: the chain decides where its coins went. That is safe
-- only while the deal's state is read by svc-protocol. Never close a contract order from a state a caller sent.
CREATE OR REPLACE FUNCTION "p2p"."p2p_trades_disputed_needs_ruling"() RETURNS trigger
LANGUAGE plpgsql AS $$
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

  -- A contract-escrow order's coins are the contract's: they move by its two people's wallets, or by two support judges
  -- on a disputed deal. The terminal write only records what the chain shows, so it is never refused here, with or
  -- without a ruling; settleOnce refuses a contract order, so nothing posts. Un-disputing is still refused. The escrow
  -- kind is fixed at take (p2p_trades_contract_escrow_fixed), so a ledger order cannot claim this branch.
  IF OLD."escrow_kind" = 'contract' AND NEW."escrow_kind" = 'contract' THEN
    IF OLD."status" = 'disputed' AND NEW."status" <> 'disputed' AND NEW."resolution" IS NULL THEN
      RAISE EXCEPTION 'p2p: trade % is disputed on its escrow contract and cannot return to a live state', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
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
END $$;
