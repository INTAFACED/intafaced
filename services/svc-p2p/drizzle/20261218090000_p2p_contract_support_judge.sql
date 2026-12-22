-- svc-p2p: the whole database as of 50 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

-- A function here names a table made further down.
SET LOCAL check_function_bodies = false;

CREATE TYPE p2p.block_quote_capacity AS ENUM (
    'principal',
    'matched_principal',
    'agency'
);

CREATE TYPE p2p.block_quote_firmness AS ENUM (
    'firm'
);

CREATE TYPE p2p.block_quote_lifecycle AS ENUM (
    'open',
    'bound',
    'expired'
);

CREATE TYPE p2p.dispute_resolution AS ENUM (
    'release',
    'refund'
);

CREATE TYPE p2p.dispute_status AS ENUM (
    'open',
    'resolved'
);

CREATE TYPE p2p.merchant_status AS ENUM (
    'applied',
    'approved',
    'rejected',
    'suspended',
    'withdrawn'
);

CREATE TYPE p2p.offer_side AS ENUM (
    'buy',
    'sell'
);

CREATE TYPE p2p.offer_status AS ENUM (
    'active',
    'paused',
    'closed'
);

CREATE TYPE p2p.price_type AS ENUM (
    'fixed',
    'float'
);

CREATE TYPE p2p.trade_resolution AS ENUM (
    'released',
    'refunded',
    'voided'
);

CREATE TYPE p2p.trade_status AS ENUM (
    'created',
    'escrowed',
    'fiat_sent',
    'released',
    'cancelled',
    'disputed'
);

CREATE FUNCTION p2p.instrument_access_log_is_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'p2p.instrument_access_log is append-only (% attempted)', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION p2p.is_natural_person_id(id text) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $_$
  -- Lowercase canonical UUID and nothing else. See section C of the header for
  -- why this is an allowlist, and svc-ledger 0005 for the identifier space it
  -- belongs to.
  SELECT "id" IS NOT NULL
     AND "id" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$_$;

CREATE FUNCTION p2p.maker_on_board(maker text, at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT COALESCE(
    (SELECT CASE mp."mode" WHEN 'online' THEN true WHEN 'offline' THEN false
                           ELSE "p2p"."presence_open"(mp."timezone", mp."windows", at) END
       FROM "p2p"."merchant_presence" mp WHERE mp."user_id" = maker),
    true)
$$;

CREATE FUNCTION p2p.offers_status_since() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    NEW."status_since" := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION p2p.p2p_disputes_evidence_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  kept jsonb;
BEGIN
  IF NEW."evidence" IS NOT DISTINCT FROM OLD."evidence" THEN
    RETURN NEW;
  END IF;

  IF jsonb_array_length(NEW."evidence") < jsonb_array_length(OLD."evidence") THEN
    RAISE EXCEPTION 'p2p: dispute evidence is append-only — % entries cannot become %',
      jsonb_array_length(OLD."evidence"), jsonb_array_length(NEW."evidence")
      USING ERRCODE = 'check_violation';
  END IF;

  -- The prefix of the new array, of the old array's length, must BE the old
  -- array. `COALESCE` because jsonb_agg over zero rows is NULL, and the very
  -- first append is exactly that case.
  SELECT COALESCE(jsonb_agg(e ORDER BY ord), '[]'::jsonb) INTO kept
    FROM jsonb_array_elements(NEW."evidence") WITH ORDINALITY AS t(e, ord)
   WHERE ord <= jsonb_array_length(OLD."evidence");

  IF kept IS DISTINCT FROM OLD."evidence" THEN
    RAISE EXCEPTION 'p2p: dispute evidence is append-only — entry % or earlier was altered', 1
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;

CREATE FUNCTION p2p.p2p_disputes_no_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION
    'p2p: a dispute record cannot be deleted — dispute % on trade % is the account two people gave of a '
    'disagreement, and the evidence inside it is already append-only. Deleting it would also be the last way '
    'to make a disputed trade stop being under dispute', OLD."id", OLD."trade_id"
    USING ERRCODE = 'check_violation';
END $$;

CREATE FUNCTION p2p.p2p_disputes_resolved_ruling_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."status" = 'resolved'
     AND ROW(NEW."status", NEW."resolution", NEW."moderator_id", NEW."resolved_at", NEW."resolution_notes", NEW."trade_id", NEW."opened_by", NEW."four_eyes")
       IS DISTINCT FROM ROW(OLD."status", OLD."resolution", OLD."moderator_id", OLD."resolved_at", OLD."resolution_notes", OLD."trade_id", OLD."opened_by", OLD."four_eyes") THEN
    RAISE EXCEPTION
      'p2p: a resolved dispute ruling cannot change — p2p_disputes_resolved_ruling_frozen dispute % stays %',
      OLD."id", OLD."resolution"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION p2p.p2p_merchant_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'p2p.p2p_merchant_events is append-only: % is not permitted. Reinstate with a new row, do not edit the old one.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION p2p.p2p_trades_contract_escrow_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

CREATE FUNCTION p2p.p2p_trades_disputed_needs_ruling() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

CREATE FUNCTION p2p.p2p_trades_lock_attempts_monotonic() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW."escrow_lock_attempts" := 0;
    NEW."escrow_lock_attempted_at" := NULL;
    RETURN NEW;
  END IF;
  IF NEW."escrow_lock_attempts" IS DISTINCT FROM OLD."escrow_lock_attempts" THEN
    IF OLD."escrow_lock_attempts" IS NULL OR NEW."escrow_lock_attempts" IS NULL
       OR NEW."escrow_lock_attempts" <> OLD."escrow_lock_attempts" + 1
       OR OLD."status" <> 'created' OR NEW."status" <> 'created' THEN
      RAISE EXCEPTION 'p2p: escrow lock attempt history cannot reset, decrease, jump or fabricate unknown history'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW."escrow_lock_attempted_at" := COALESCE(NEW."escrow_lock_attempted_at", now());
  END IF;
  IF OLD."escrow_lock_attempted_at" IS NOT NULL AND NEW."escrow_lock_attempted_at" IS NULL THEN
    RAISE EXCEPTION 'p2p: escrow lock attempt timestamp cannot be cleared'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."resolution" IS NULL AND NEW."resolution" = 'voided'
     AND OLD."escrow_lock_attempts" IS DISTINCT FROM 1::bigint
     -- RC-p2p-02: a contract order never attempts a ledger lock (p2p_trades_contract_no_ledger_ck), so its void of an
     -- unfunded order needs none; it holds nothing in the ledger to strand.
     AND NOT (OLD."escrow_kind" = 'contract' AND OLD."escrow_lock_attempts" = 0::bigint)
     -- #12415: after POST_IN_FLIGHT_BOUND_SECONDS (420 s) since the last potentially in-flight attempt, an absent
     -- ledger key proves no earlier attempt can still book, so voiding is safe.
     AND NOT (
       OLD."escrow_kind" = 'ledger'
       AND (OLD."escrow_lock_attempts" > 1::bigint OR OLD."escrow_lock_attempts" IS NULL)
       AND OLD."escrow_lock_attempted_at" IS NOT NULL
       AND OLD."escrow_lock_attempted_at" <= now() - interval '420 seconds'
     ) THEN
    RAISE EXCEPTION 'p2p: unresolved escrow lock attempts cannot be voided'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION p2p.p2p_trades_original_terms_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'p2p: immutable original terms cannot be deleted — trade %', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW."original_terms_claimed_at" := clock_timestamp();
    RETURN NEW;
  END IF;
  IF ROW(NEW."id", NEW."offer_id", NEW."maker_id", NEW."taker_id", NEW."seller_id", NEW."buyer_id",
         NEW."asset", NEW."fiat_currency", NEW."amount", NEW."price", NEW."fiat_amount", NEW."method", NEW."fee_bps",
         NEW."original_terms_claimed_at", NEW."terms_snapshot")
     IS DISTINCT FROM
     ROW(OLD."id", OLD."offer_id", OLD."maker_id", OLD."taker_id", OLD."seller_id", OLD."buyer_id",
         OLD."asset", OLD."fiat_currency", OLD."amount", OLD."price", OLD."fiat_amount", OLD."method", OLD."fee_bps",
         OLD."original_terms_claimed_at", OLD."terms_snapshot") THEN
    RAISE EXCEPTION 'p2p: immutable original terms cannot change or be claimed after insert — trade %', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."escrowed_at" IS NOT NULL AND NEW."escrowed_at" IS DISTINCT FROM OLD."escrowed_at" THEN
    RAISE EXCEPTION 'p2p: escrow stamp cannot change or be cleared — trade %', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."resolution" IS NOT NULL AND ROW(NEW."status", NEW."resolution", NEW."resolution_reason", NEW."resolved_at")
     IS DISTINCT FROM ROW(OLD."status", OLD."resolution", OLD."resolution_reason", OLD."resolved_at") THEN
    RAISE EXCEPTION 'p2p: terminal decision and original recipe reason cannot change — trade %', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."settled_at" IS NOT NULL AND NEW."settled_at" IS DISTINCT FROM OLD."settled_at" THEN
    RAISE EXCEPTION 'p2p: settlement stamp cannot change or be cleared — trade %', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION p2p.p2p_trades_release_window_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."release_window_seconds" IS DISTINCT FROM OLD."release_window_seconds" THEN
    RAISE EXCEPTION 'p2p_trades.release_window_seconds is written once at take';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION p2p.p2p_trades_shared_from_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."shared_from" IS DISTINCT FROM OLD."shared_from" THEN
    RAISE EXCEPTION 'p2p_trades.shared_from is written once at take';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION p2p.payment_method_fields_are_well_formed(fields jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $_$
  SELECT
    -- A schema with no fields accepts an instrument with no details — an
    -- instrument the buyer cannot pay, which is the exact bug this table
    -- exists to make impossible. The upper bound is MAX_FIELDS.
    jsonb_typeof("fields") = 'array'
    AND jsonb_array_length("fields") BETWEEN 1 AND 24

    -- Every entry, against the same bounds parseFieldSpecs() applies.
    --
    -- COALESCE(…, false) is load-bearing, not defensive noise. An ABSENT key
    -- makes `jsonb_typeof(f -> 'label') = 'string'` evaluate to NULL rather than
    -- false; NULL propagates through the AND chain, `NOT NULL` is NULL, and a
    -- WHERE of NULL selects no row — so a field with no label at all passed a
    -- constraint written to require one. (It was caught in testing only because
    -- a missing `key` happened to also break the DISTINCT count below.) Treating
    -- "we could not evaluate this" as "not well formed" is the only reading of
    -- three-valued logic a constraint like this can safely have.
    AND NOT EXISTS (
      SELECT 1
        FROM jsonb_array_elements("fields") AS f
       WHERE NOT COALESCE(
             jsonb_typeof(f) = 'object'
         -- key: KEY_RE in instruments.ts
         AND jsonb_typeof(f -> 'key') = 'string'
         AND (f ->> 'key') ~ '^[a-z][a-z0-9_]{0,39}$'
         -- label: 1..MAX_LABEL_LENGTH, and not just whitespace
         AND jsonb_typeof(f -> 'label') = 'string'
         AND length(btrim(f ->> 'label')) BETWEEN 1 AND 120
         -- pattern: optional, but if present it is a bounded string.
         -- Whether it is SAFE TO RUN is not decidable here — see the note above.
         AND (f -> 'pattern' IS NULL
              OR (jsonb_typeof(f -> 'pattern') = 'string' AND length(f ->> 'pattern') BETWEEN 1 AND 200))
         -- lengths: optional integers within 1..MAX_VALUE_LENGTH, min <= max
         AND (f -> 'minLength' IS NULL
              OR (jsonb_typeof(f -> 'minLength') = 'number'
                  AND (f ->> 'minLength')::numeric BETWEEN 1 AND 512
                  AND (f ->> 'minLength')::numeric = trunc((f ->> 'minLength')::numeric)))
         AND (f -> 'maxLength' IS NULL
              OR (jsonb_typeof(f -> 'maxLength') = 'number'
                  AND (f ->> 'maxLength')::numeric BETWEEN 1 AND 512
                  AND (f ->> 'maxLength')::numeric = trunc((f ->> 'maxLength')::numeric)))
         AND (f -> 'minLength' IS NULL OR f -> 'maxLength' IS NULL
              OR (f ->> 'minLength')::numeric <= (f ->> 'maxLength')::numeric)
         -- flags are flags
         AND (f -> 'required'  IS NULL OR jsonb_typeof(f -> 'required')  = 'boolean')
         AND (f -> 'sensitive' IS NULL OR jsonb_typeof(f -> 'sensitive') = 'boolean')
         AND (f -> 'help'      IS NULL OR jsonb_typeof(f -> 'help')      = 'string')
       , false)
    )

    -- A duplicate key means one of the two field definitions silently wins, and
    -- which one is decided by iteration order.
    AND (SELECT count(DISTINCT f ->> 'key') FROM jsonb_array_elements("fields") AS f)
        = jsonb_array_length("fields");
$_$;

CREATE FUNCTION p2p.presence_open(tz text, wins jsonb, at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM jsonb_array_elements(wins) w
     WHERE (w->>'day')::int = extract(isodow FROM at AT TIME ZONE tz)::int
       AND (at AT TIME ZONE tz)::time >= (w->>'start')::time
       AND (at AT TIME ZONE tz)::time < (w->>'end')::time
  )
$$;

CREATE FUNCTION p2p.trade_payment_instruments_destination_is_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'p2p: pay-to account frozen — snapshot cannot be deleted; purge its details' USING ERRCODE = 'check_violation';
  END IF;
  IF ROW(NEW."trade_id", NEW."instrument_id", NEW."owner_id", NEW."method_id", NEW."country", NEW."fiat_currency", NEW."label", NEW."fingerprint")
     IS DISTINCT FROM ROW(OLD."trade_id", OLD."instrument_id", OLD."owner_id", OLD."method_id", OLD."country", OLD."fiat_currency", OLD."label", OLD."fingerprint") THEN
    RAISE EXCEPTION 'p2p: pay-to account frozen — snapshot ownership and terms cannot change' USING ERRCODE = 'check_violation';
  END IF;
  -- Retention and erasure. Any other change to the account, including a purge
  -- that also rewrites the fingerprint, falls through and is refused.
  IF OLD."purged_at" IS NULL
     AND NEW."details" IS NULL
     AND NEW."purged_at" IS NOT NULL
     AND NEW."fingerprint" IS NOT DISTINCT FROM OLD."fingerprint" THEN
    RETURN NEW;
  END IF;

  IF NEW."details" IS DISTINCT FROM OLD."details"
     OR NEW."purged_at" IS DISTINCT FROM OLD."purged_at" THEN
    RAISE EXCEPTION
      'p2p: trade_payment_instruments is the pay-to account frozen when the trade opens — trade % cannot swap details or fingerprint',
      OLD."trade_id"
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TABLE p2p.advertiser_terms_acceptances (
    user_id text NOT NULL,
    version text NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT advertiser_terms_acceptances_version_ck CHECK (((length(btrim(version)) >= 1) AND (length(btrim(version)) <= 64)))
);

CREATE TABLE p2p.affiliate_accruals (
    fee_event_id text NOT NULL,
    trade_id uuid NOT NULL,
    user_id text NOT NULL,
    fee_amount numeric(38,18) NOT NULL,
    fee_asset text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    accrued_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    last_error text,
    CONSTRAINT p2p_affiliate_accruals_attempts_nonneg_ck CHECK ((attempts >= 0)),
    CONSTRAINT p2p_affiliate_accruals_fee_positive_ck CHECK ((fee_amount > (0)::numeric)),
    CONSTRAINT p2p_affiliate_accruals_order_ck CHECK (((accrued_at IS NULL) OR (accrued_at >= created_at)))
);

CREATE TABLE p2p.block_quotes (
    quote_id uuid NOT NULL,
    maker_id text NOT NULL,
    taker_id text NOT NULL,
    side p2p.offer_side NOT NULL,
    asset text NOT NULL,
    fiat_currency text NOT NULL,
    size numeric(38,18) NOT NULL,
    price numeric(38,18) NOT NULL,
    notional numeric(38,18) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    lifecycle p2p.block_quote_lifecycle DEFAULT 'open'::p2p.block_quote_lifecycle NOT NULL,
    accepted_at timestamp with time zone,
    fill_price numeric(38,18),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    capacity p2p.block_quote_capacity NOT NULL,
    firmness p2p.block_quote_firmness NOT NULL,
    CONSTRAINT block_quotes_lifecycle_ck CHECK ((((lifecycle = 'bound'::p2p.block_quote_lifecycle) AND (accepted_at IS NOT NULL) AND (fill_price IS NOT NULL) AND (fill_price = price)) OR ((lifecycle <> 'bound'::p2p.block_quote_lifecycle) AND (accepted_at IS NULL) AND (fill_price IS NULL)))),
    CONSTRAINT block_quotes_notional_positive_ck CHECK ((notional > (0)::numeric)),
    CONSTRAINT block_quotes_parties_distinct_ck CHECK ((maker_id <> taker_id)),
    CONSTRAINT block_quotes_price_positive_ck CHECK ((price > (0)::numeric)),
    CONSTRAINT block_quotes_size_positive_ck CHECK ((size > (0)::numeric))
);

CREATE TABLE p2p.chat_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    trade_id uuid NOT NULL,
    sender_id text NOT NULL,
    client_id text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chat_messages_body_ck CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000))),
    CONSTRAINT chat_messages_client_ck CHECK (((char_length(client_id) >= 1) AND (char_length(client_id) <= 128)))
);

CREATE TABLE p2p.chat_reads (
    trade_id uuid NOT NULL,
    user_id text NOT NULL,
    read_at timestamp with time zone NOT NULL
);

CREATE TABLE p2p.completion_appeals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    trade_id uuid NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    review_due_at timestamp with time zone NOT NULL,
    decided_by text,
    decided_at timestamp with time zone,
    decision_reason text,
    CONSTRAINT completion_appeals_decided_ck CHECK ((((status = 'submitted'::text) AND (decided_by IS NULL) AND (decided_at IS NULL)) OR ((status <> 'submitted'::text) AND (decided_by IS NOT NULL) AND (decided_at IS NOT NULL) AND (length(btrim(COALESCE(decision_reason, ''::text))) > 0)))),
    CONSTRAINT completion_appeals_reason_ck CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT completion_appeals_status_ck CHECK ((status = ANY (ARRAY['submitted'::text, 'accepted'::text, 'rejected'::text])))
);

CREATE TABLE p2p.contacts (
    owner_id text NOT NULL,
    peer_id text NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contacts_kind_ck CHECK ((kind = ANY (ARRAY['follow'::text, 'block'::text]))),
    CONSTRAINT contacts_not_self_ck CHECK ((owner_id <> peer_id))
);

CREATE TABLE p2p.export_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    kind text NOT NULL,
    format text,
    trade_id uuid,
    range_from timestamp with time zone,
    range_to timestamp with time zone,
    row_count integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT export_audit_kind_ck CHECK ((kind = ANY (ARRAY['export'::text, 'receipt'::text]))),
    CONSTRAINT export_audit_receipt_trade_ck CHECK (((kind <> 'receipt'::text) OR (trade_id IS NOT NULL))),
    CONSTRAINT export_audit_rows_ck CHECK (((row_count IS NULL) OR (row_count >= 0)))
);

CREATE TABLE p2p.fiat_sent_notices (
    trade_id uuid NOT NULL,
    buyer_id text NOT NULL,
    seller_id text NOT NULL,
    marked_at timestamp with time zone NOT NULL,
    handed_at timestamp with time zone,
    dropped_at timestamp with time zone,
    CONSTRAINT fiat_sent_notices_one_end_ck CHECK (((handed_at IS NULL) OR (dropped_at IS NULL))),
    CONSTRAINT fiat_sent_notices_order_ck CHECK (((handed_at IS NULL) OR (handed_at >= marked_at))),
    CONSTRAINT fiat_sent_notices_parties_ck CHECK ((buyer_id <> seller_id))
);

CREATE TABLE p2p.follower_notices (
    offer_id uuid NOT NULL,
    follower_id text NOT NULL,
    trader_id text NOT NULL,
    posted_at timestamp with time zone NOT NULL,
    handed_at timestamp with time zone,
    dropped_at timestamp with time zone,
    CONSTRAINT follower_notices_order_ck CHECK (((handed_at IS NULL) OR (handed_at >= posted_at))),
    CONSTRAINT follower_notices_self_ck CHECK ((follower_id <> trader_id))
);

CREATE TABLE p2p.instrument_access_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    instrument_id uuid,
    owner_id text,
    viewer_id text NOT NULL,
    viewer_role text NOT NULL,
    trade_id uuid,
    outcome text NOT NULL,
    deny_reason text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT instrument_access_log_outcome_ck CHECK ((((outcome = 'revealed'::text) AND (deny_reason IS NULL)) OR ((outcome = 'denied'::text) AND (deny_reason IS NOT NULL)))),
    CONSTRAINT instrument_access_log_role_ck CHECK ((viewer_role = ANY (ARRAY['owner'::text, 'counterparty'::text, 'moderator'::text, 'other'::text])))
);

CREATE TABLE p2p.instrument_step_ups (
    approval_id text NOT NULL,
    user_id text NOT NULL,
    session_id text NOT NULL,
    instrument_id uuid NOT NULL,
    change text NOT NULL,
    payload_hash text NOT NULL,
    confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT instrument_step_ups_change_ck CHECK ((change = ANY (ARRAY['create'::text, 'update'::text, 'remove'::text]))),
    CONSTRAINT instrument_step_ups_retry_ck CHECK ((expires_at > confirmed_at))
);

CREATE TABLE p2p.merchant_presence (
    user_id text NOT NULL,
    mode text NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    windows jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_presence_mode_ck CHECK ((mode = ANY (ARRAY['online'::text, 'offline'::text, 'scheduled'::text]))),
    CONSTRAINT merchant_presence_windows_ck CHECK ((jsonb_typeof(windows) = 'array'::text))
);

CREATE TABLE p2p.method_removal_pauses (
    instrument_id uuid NOT NULL,
    maker_id text NOT NULL,
    method_id text NOT NULL,
    offer_ids uuid[] NOT NULL,
    removed_at timestamp with time zone NOT NULL,
    handed_at timestamp with time zone,
    CONSTRAINT method_removal_pauses_offers_ck CHECK ((cardinality(offer_ids) > 0)),
    CONSTRAINT method_removal_pauses_order_ck CHECK (((handed_at IS NULL) OR (handed_at >= removed_at)))
);

CREATE TABLE p2p.offer_bulk_runs (
    maker_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    action text NOT NULL,
    results jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT offer_bulk_runs_action_ck CHECK ((action = ANY (ARRAY['pause'::text, 'resume'::text, 'remove'::text])))
);

CREATE TABLE p2p.offer_edits (
    maker_id text NOT NULL,
    idempotency_key text NOT NULL,
    offer_id uuid NOT NULL,
    edit_day date NOT NULL,
    edited_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE p2p.offer_share_links (
    id uuid NOT NULL,
    offer_id uuid NOT NULL,
    maker_id text NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT offer_share_links_order_ck CHECK ((expires_at > created_at)),
    CONSTRAINT offer_share_links_revoked_ck CHECK (((revoked_at IS NULL) OR (revoked_at >= created_at)))
);

CREATE TABLE p2p.offers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    maker_id text NOT NULL,
    side p2p.offer_side NOT NULL,
    asset text NOT NULL,
    fiat_currency text NOT NULL,
    price_type p2p.price_type NOT NULL,
    price numeric(38,18) NOT NULL,
    min_amt numeric(38,18) NOT NULL,
    max_amt numeric(38,18) NOT NULL,
    total_amt numeric(38,18) NOT NULL,
    remaining_amt numeric(38,18) NOT NULL,
    methods jsonb DEFAULT '[]'::jsonb NOT NULL,
    terms text DEFAULT ''::text NOT NULL,
    status p2p.offer_status DEFAULT 'active'::p2p.offer_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    maker_tier text,
    accepts_non_instant boolean DEFAULT false NOT NULL,
    pause_reason text,
    close_reason text,
    status_since timestamp with time zone DEFAULT now() NOT NULL,
    relisted_from uuid,
    visibility text DEFAULT 'public'::text NOT NULL,
    release_window_seconds integer,
    taker_requirements jsonb,
    auto_reply text DEFAULT ''::text NOT NULL,
    CONSTRAINT offers_bounds_ordered_ck CHECK (((min_amt > (0)::numeric) AND (min_amt <= max_amt) AND (max_amt <= total_amt))),
    CONSTRAINT offers_close_reason_ck CHECK (((close_reason IS NULL) OR ((close_reason = ANY (ARRAY['by_you'::text, 'sold_out'::text])) AND (status = 'closed'::p2p.offer_status)))),
    CONSTRAINT offers_fiat_code_ck CHECK ((fiat_currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT offers_maker_tier_ck CHECK (((maker_tier IS NULL) OR (maker_tier = ANY (ARRAY['none'::text, 'basic'::text, 'full'::text, 'institutional'::text])))),
    CONSTRAINT offers_pause_reason_ck CHECK (((pause_reason IS NULL) OR ((pause_reason = ANY (ARRAY['method_removed'::text, 'price_out_of_range'::text])) AND (status = 'paused'::p2p.offer_status)))),
    CONSTRAINT offers_price_positive_ck CHECK ((price > (0)::numeric)),
    CONSTRAINT offers_release_window_ck CHECK (((release_window_seconds IS NULL) OR (release_window_seconds >= 60))),
    CONSTRAINT offers_remaining_in_range_ck CHECK (((remaining_amt >= (0)::numeric) AND (remaining_amt <= total_amt))),
    CONSTRAINT offers_taker_requirements_ck CHECK (((taker_requirements IS NULL) OR (jsonb_typeof(taker_requirements) = 'object'::text))),
    CONSTRAINT offers_visibility_ck CHECK ((visibility = ANY (ARRAY['public'::text, 'private'::text])))
);

CREATE TABLE p2p.order_review_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    review_id uuid NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    before_hidden boolean NOT NULL,
    after_hidden boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_review_audit_change_ck CHECK ((before_hidden IS DISTINCT FROM after_hidden)),
    CONSTRAINT order_review_audit_reason_ck CHECK ((length(btrim(reason)) > 0))
);

CREATE TABLE p2p.order_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    trade_id uuid NOT NULL,
    author_id text NOT NULL,
    subject_id text NOT NULL,
    rating text NOT NULL,
    comment text DEFAULT ''::text NOT NULL,
    explanation text,
    reply text,
    replied_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    hidden boolean DEFAULT false NOT NULL,
    hidden_reason text,
    hidden_at timestamp with time zone,
    hidden_by text,
    CONSTRAINT order_reviews_bad_explanation_ck CHECK (((rating <> 'bad'::text) OR (length(btrim(COALESCE(explanation, ''::text))) > 0))),
    CONSTRAINT order_reviews_hidden_ck CHECK ((((hidden = false) AND (hidden_reason IS NULL) AND (hidden_at IS NULL) AND (hidden_by IS NULL)) OR ((hidden = true) AND (length(btrim(COALESCE(hidden_reason, ''::text))) > 0) AND (hidden_at IS NOT NULL) AND (hidden_by IS NOT NULL)))),
    CONSTRAINT order_reviews_parties_ck CHECK ((author_id <> subject_id)),
    CONSTRAINT order_reviews_rating_ck CHECK ((rating = ANY (ARRAY['good'::text, 'bad'::text]))),
    CONSTRAINT order_reviews_reply_ck CHECK ((((reply IS NULL) AND (replied_at IS NULL)) OR ((length(btrim(COALESCE(reply, ''::text))) > 0) AND (replied_at IS NOT NULL))))
);

CREATE TABLE p2p.p2p_disputes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    trade_id uuid NOT NULL,
    opened_by text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    evidence jsonb DEFAULT '[]'::jsonb NOT NULL,
    moderator_id text,
    resolution p2p.dispute_resolution,
    resolution_notes text,
    status p2p.dispute_status DEFAULT 'open'::p2p.dispute_status NOT NULL,
    deadline_at timestamp with time zone NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    last_seen_by_moderator_at timestamp with time zone,
    moderator_views integer DEFAULT 0 NOT NULL,
    escalated_at timestamp with time zone,
    escalations integer DEFAULT 0 NOT NULL,
    opened_via text DEFAULT 'party'::text NOT NULL,
    chat_thread_id uuid,
    escalated_by text,
    escalation_reason text,
    four_eyes boolean,
    CONSTRAINT p2p_disputes_escalated_by_person_ck CHECK (((escalated_by IS NULL) OR p2p.is_natural_person_id(escalated_by))),
    CONSTRAINT p2p_disputes_escalation_reason_ck CHECK (((escalation_reason IS NULL) OR ((char_length(escalation_reason) >= 1) AND (char_length(escalation_reason) <= 2000)))),
    CONSTRAINT p2p_disputes_evidence_bounded_ck CHECK ((pg_column_size(evidence) <= 262144)),
    CONSTRAINT p2p_disputes_evidence_is_array_ck CHECK (((jsonb_typeof(evidence) = 'array'::text) AND (jsonb_array_length(evidence) <= 200))),
    CONSTRAINT p2p_disputes_four_eyes_when_open_ck CHECK (((status <> 'open'::p2p.dispute_status) OR (four_eyes IS NULL))),
    CONSTRAINT p2p_disputes_moderator_is_a_person_ck CHECK (((moderator_id IS NULL) OR p2p.is_natural_person_id(moderator_id))),
    CONSTRAINT p2p_disputes_opened_via_ck CHECK ((opened_via = ANY (ARRAY['party'::text, 'timeout'::text]))),
    CONSTRAINT p2p_disputes_resolved_is_attributed_ck CHECK ((((status = 'open'::p2p.dispute_status) AND (resolution IS NULL) AND (resolved_at IS NULL)) OR ((status = 'resolved'::p2p.dispute_status) AND (resolution IS NOT NULL) AND (moderator_id IS NOT NULL) AND (resolved_at IS NOT NULL))))
);

CREATE TABLE p2p.p2p_merchant_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    user_id text NOT NULL,
    from_status p2p.merchant_status NOT NULL,
    to_status p2p.merchant_status NOT NULL,
    reason text NOT NULL,
    actor_id text NOT NULL,
    actor_scope text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT p2p_merchant_events_reason_not_blank CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE p2p.p2p_merchant_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE p2p.p2p_merchant_events_seq_seq OWNED BY p2p.p2p_merchant_events.seq;

CREATE TABLE p2p.p2p_merchants (
    user_id text NOT NULL,
    status p2p.merchant_status DEFAULT 'applied'::p2p.merchant_status NOT NULL,
    applied_completion_rate numeric(5,4) NOT NULL,
    applied_trades_total integer NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT p2p_merchants_applied_rate_range CHECK (((applied_completion_rate >= (0)::numeric) AND (applied_completion_rate <= (1)::numeric))),
    CONSTRAINT p2p_merchants_applied_trades_nonneg CHECK ((applied_trades_total >= 0)),
    CONSTRAINT p2p_merchants_decided_at_present CHECK ((((status = 'applied'::p2p.merchant_status) AND (decided_at IS NULL)) OR ((status <> 'applied'::p2p.merchant_status) AND (decided_at IS NOT NULL))))
);

CREATE TABLE p2p.p2p_reputation (
    user_id text NOT NULL,
    trades_total integer DEFAULT 0 NOT NULL,
    completed integer DEFAULT 0 NOT NULL,
    cancelled integer DEFAULT 0 NOT NULL,
    disputed integer DEFAULT 0 NOT NULL,
    disputes_lost integer DEFAULT 0 NOT NULL,
    completion_rate numeric(6,4) DEFAULT 0 NOT NULL,
    total_release_secs bigint DEFAULT 0 NOT NULL,
    release_samples integer DEFAULT 0 NOT NULL,
    avg_release_secs integer DEFAULT 0 NOT NULL,
    badges text[] DEFAULT '{}'::text[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT p2p_reputation_counters_conserved_ck CHECK ((((completed + cancelled) <= trades_total) AND (disputes_lost <= disputed))),
    CONSTRAINT p2p_reputation_counters_non_negative_ck CHECK (((trades_total >= 0) AND (completed >= 0) AND (cancelled >= 0) AND (disputed >= 0) AND (disputes_lost >= 0) AND (release_samples >= 0) AND (total_release_secs >= 0) AND (avg_release_secs >= 0))),
    CONSTRAINT p2p_reputation_rate_in_range_ck CHECK (((completion_rate >= (0)::numeric) AND (completion_rate <= (1)::numeric)))
);

CREATE TABLE p2p.p2p_trades (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    offer_id uuid NOT NULL,
    taker_id text NOT NULL,
    maker_id text NOT NULL,
    seller_id text NOT NULL,
    buyer_id text NOT NULL,
    asset text NOT NULL,
    fiat_currency text NOT NULL,
    amount numeric(38,18) NOT NULL,
    price numeric(38,18) NOT NULL,
    fiat_amount numeric(38,18) NOT NULL,
    method text NOT NULL,
    fee_bps numeric(8,0) DEFAULT 0 NOT NULL,
    status p2p.trade_status DEFAULT 'created'::p2p.trade_status NOT NULL,
    resolution p2p.trade_resolution,
    resolution_reason text,
    chat_thread_id uuid,
    deadlines jsonb DEFAULT '{}'::jsonb NOT NULL,
    deadline_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    escrowed_at timestamp with time zone,
    fiat_sent_at timestamp with time zone,
    resolved_at timestamp with time zone,
    settled_at timestamp with time zone,
    last_settle_error text,
    last_settle_error_at timestamp with time zone,
    original_terms_claimed_at timestamp with time zone,
    escrow_lock_attempts bigint,
    terms_snapshot text,
    non_instant boolean DEFAULT false NOT NULL,
    settlement_window_seconds integer,
    cash_release_seconds integer,
    shared_from boolean DEFAULT false NOT NULL,
    release_window_seconds integer,
    escrow_kind text DEFAULT 'ledger'::text NOT NULL,
    contract_chain_id integer,
    contract_token text,
    contract_units numeric(78,0),
    contract_buyer_wallet text,
    contract_dispute_window_seconds integer,
    contract_deal_id numeric(78,0),
    contract_seller_wallet text,
    escrow_lock_attempted_at timestamp with time zone,
    contract_payment_window_seconds integer,
    contract_escrow text,
    contract_judge text,
    CONSTRAINT p2p_trades_amounts_positive_ck CHECK (((amount > (0)::numeric) AND (price > (0)::numeric) AND (fiat_amount > (0)::numeric))),
    CONSTRAINT p2p_trades_cash_release_ck CHECK (((cash_release_seconds IS NULL) OR ((cash_release_seconds >= 300) AND (cash_release_seconds <= 86400)))),
    CONSTRAINT p2p_trades_contract_deal_ck CHECK (((escrow_kind = 'ledger'::text) OR (status = 'created'::p2p.trade_status) OR (contract_deal_id IS NOT NULL) OR (NOT (resolution IS DISTINCT FROM 'voided'::p2p.trade_resolution)))),
    CONSTRAINT p2p_trades_contract_judge_ck CHECK (((contract_judge IS NULL) OR ((escrow_kind = 'contract'::text) AND (contract_judge ~ '^0x[0-9a-fA-F]{40}$'::text)))),
    CONSTRAINT p2p_trades_contract_no_ledger_attempt_at_ck CHECK (((escrow_kind = 'ledger'::text) OR (escrow_lock_attempted_at IS NULL))),
    CONSTRAINT p2p_trades_contract_no_ledger_ck CHECK (((escrow_kind = 'ledger'::text) OR (escrow_lock_attempts IS NULL) OR (escrow_lock_attempts = 0))),
    CONSTRAINT p2p_trades_contract_terms_ck CHECK ((((escrow_kind = 'ledger'::text) AND (contract_chain_id IS NULL) AND (contract_token IS NULL) AND (contract_units IS NULL) AND (contract_buyer_wallet IS NULL) AND (contract_dispute_window_seconds IS NULL) AND (contract_payment_window_seconds IS NULL) AND (contract_escrow IS NULL) AND (contract_deal_id IS NULL) AND (contract_seller_wallet IS NULL)) OR ((escrow_kind = 'contract'::text) AND (contract_chain_id IS NOT NULL) AND (contract_token IS NOT NULL) AND (contract_units IS NOT NULL) AND (contract_buyer_wallet IS NOT NULL) AND (contract_chain_id > 0) AND (contract_token ~ '^0x[0-9a-fA-F]{40}$'::text) AND (contract_units > (0)::numeric) AND (contract_buyer_wallet ~ '^0x[0-9a-fA-F]{40}$'::text) AND ((contract_dispute_window_seconds IS NULL) OR (contract_dispute_window_seconds > 0)) AND ((contract_payment_window_seconds IS NULL) OR (contract_payment_window_seconds > 0)) AND ((contract_escrow IS NOT NULL) OR (contract_dispute_window_seconds IS NOT NULL)) AND ((contract_escrow IS NULL) OR (contract_escrow ~ '^0x[0-9a-fA-F]{40}$'::text)) AND ((contract_deal_id IS NULL) = (contract_seller_wallet IS NULL)) AND ((contract_deal_id IS NULL) OR (contract_payment_window_seconds IS NOT NULL) OR (contract_dispute_window_seconds IS NOT NULL))))),
    CONSTRAINT p2p_trades_distinct_parties_ck CHECK ((seller_id <> buyer_id)),
    CONSTRAINT p2p_trades_escrow_kind_ck CHECK ((escrow_kind = ANY (ARRAY['ledger'::text, 'contract'::text]))),
    CONSTRAINT p2p_trades_escrow_timestamp_ck CHECK (((status = 'created'::p2p.trade_status) OR (escrowed_at IS NOT NULL) OR (NOT (resolution IS DISTINCT FROM 'voided'::p2p.trade_resolution)))),
    CONSTRAINT p2p_trades_fee_bps_ck CHECK (((fee_bps >= (0)::numeric) AND (fee_bps < (10000)::numeric))),
    CONSTRAINT p2p_trades_live_has_deadline_ck CHECK (((resolution IS NOT NULL) OR (deadline_at IS NOT NULL))),
    CONSTRAINT p2p_trades_lock_attempts_nonnegative_ck CHECK ((escrow_lock_attempts >= 0)),
    CONSTRAINT p2p_trades_release_window_ck CHECK (((release_window_seconds IS NULL) OR (release_window_seconds >= 60))),
    CONSTRAINT p2p_trades_resolution_matches_status_ck CHECK ((((status = 'released'::p2p.trade_status) AND (resolution = 'released'::p2p.trade_resolution)) OR ((status = 'cancelled'::p2p.trade_status) AND (resolution = ANY (ARRAY['refunded'::p2p.trade_resolution, 'voided'::p2p.trade_resolution]))) OR ((status = ANY (ARRAY['created'::p2p.trade_status, 'escrowed'::p2p.trade_status, 'fiat_sent'::p2p.trade_status, 'disputed'::p2p.trade_status])) AND (resolution IS NULL)))),
    CONSTRAINT p2p_trades_resolved_at_paired_ck CHECK (((resolution IS NULL) = (resolved_at IS NULL))),
    CONSTRAINT p2p_trades_settled_implies_resolved_ck CHECK (((settled_at IS NULL) OR ((resolved_at IS NOT NULL) AND (resolution IS NOT NULL)))),
    CONSTRAINT p2p_trades_settlement_ck CHECK ((((NOT non_instant) AND (settlement_window_seconds IS NULL)) OR (non_instant AND ((settlement_window_seconds IS NULL) OR ((settlement_window_seconds >= 60) AND (settlement_window_seconds <= 2592000)))))),
    CONSTRAINT p2p_trades_terminal_has_no_deadline_ck CHECK (((resolution IS NULL) OR (deadline_at IS NULL))),
    CONSTRAINT p2p_trades_voided_requires_no_escrow_ck CHECK (((resolution IS DISTINCT FROM 'voided'::p2p.trade_resolution) OR (escrowed_at IS NULL)))
);

CREATE TABLE p2p.payment_instruments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id text NOT NULL,
    method_id text NOT NULL,
    country text NOT NULL,
    fiat_currency text NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    details jsonb,
    fingerprint text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    CONSTRAINT payment_instruments_country_ck CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT payment_instruments_details_ck CHECK (
CASE status
    WHEN 'removed'::text THEN (details IS NULL)
    ELSE ((details IS NOT NULL) AND (jsonb_typeof(details) = 'object'::text) AND (details <> '{}'::jsonb))
END),
    CONSTRAINT payment_instruments_fiat_code_ck CHECK ((fiat_currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT payment_instruments_removed_paired_ck CHECK (((status = 'removed'::text) = (removed_at IS NOT NULL))),
    CONSTRAINT payment_instruments_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'removed'::text])))
);

CREATE TABLE p2p.payment_method_schemas (
    method_id text NOT NULL,
    country text NOT NULL,
    label text NOT NULL,
    fields jsonb NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    delist_reason text,
    delisted_at timestamp with time zone,
    instant boolean DEFAULT true NOT NULL,
    settlement_window_seconds integer,
    note_rules jsonb,
    cash_rules jsonb,
    CONSTRAINT payment_method_schemas_cash_rules_ck CHECK (((cash_rules IS NULL) OR ((jsonb_typeof((cash_rules -> 'meetingGuidance'::text)) = 'string'::text) AND (jsonb_typeof((cash_rules -> 'proof'::text)) = 'string'::text) AND
CASE
    WHEN (jsonb_typeof((cash_rules -> 'releaseWindowSeconds'::text)) = 'number'::text) THEN (((((cash_rules ->> 'releaseWindowSeconds'::text))::numeric >= (300)::numeric) AND (((cash_rules ->> 'releaseWindowSeconds'::text))::numeric <= (86400)::numeric)) AND (((cash_rules ->> 'releaseWindowSeconds'::text))::numeric = trunc(((cash_rules ->> 'releaseWindowSeconds'::text))::numeric)))
    ELSE false
END))),
    CONSTRAINT payment_method_schemas_country_ck CHECK (((country = '*'::text) OR (country ~ '^[A-Z]{2}$'::text))),
    CONSTRAINT payment_method_schemas_delist_reason_ck CHECK (((delist_reason IS NULL) OR (delist_reason = ANY (ARRAY['regulation'::text, 'provider_withdrawn'::text, 'fraud_risk'::text, 'low_demand'::text])))),
    CONSTRAINT payment_method_schemas_fields_ck CHECK (p2p.payment_method_fields_are_well_formed(fields)),
    CONSTRAINT payment_method_schemas_note_rules_ck CHECK (((note_rules IS NULL) OR ((jsonb_typeof((note_rules -> 'guidance'::text)) = 'string'::text) AND (jsonb_typeof((note_rules -> 'forbidden'::text)) = 'array'::text)))),
    CONSTRAINT payment_method_schemas_settlement_ck CHECK (((instant AND (settlement_window_seconds IS NULL)) OR ((NOT instant) AND ((settlement_window_seconds IS NULL) OR ((settlement_window_seconds >= 60) AND (settlement_window_seconds <= 2592000))))))
);

CREATE TABLE p2p.rail_exceptions (
    confirmation_id text NOT NULL,
    trade_id uuid NOT NULL,
    reason text NOT NULL,
    expected_currency text NOT NULL,
    expected_amount numeric(38,18) NOT NULL,
    received_currency text NOT NULL,
    received_amount numeric(38,18) NOT NULL,
    received_reference text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT rail_exceptions_reason_ck CHECK ((reason = ANY (ARRAY['currency'::text, 'amount'::text, 'reference'::text])))
);

CREATE TABLE p2p.release_step_ups (
    approval_id text NOT NULL,
    user_id text NOT NULL,
    session_id text NOT NULL,
    trade_id uuid NOT NULL,
    payload_hash text NOT NULL,
    confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT release_step_ups_window_ck CHECK ((expires_at > confirmed_at))
);

CREATE TABLE p2p.remark_cases (
    id uuid NOT NULL,
    trade_id uuid NOT NULL,
    reporter_id text NOT NULL,
    reported_id text NOT NULL,
    reporter_role text NOT NULL,
    remark text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    opened_at timestamp with time zone NOT NULL,
    handed_at timestamp with time zone,
    CONSTRAINT remark_cases_parties_ck CHECK ((reporter_id <> reported_id)),
    CONSTRAINT remark_cases_remark_ck CHECK (((char_length(remark) >= 1) AND (char_length(remark) <= 280))),
    CONSTRAINT remark_cases_role_ck CHECK ((reporter_role = ANY (ARRAY['buyer'::text, 'seller'::text]))),
    CONSTRAINT remark_cases_status_ck CHECK ((status = 'open'::text))
);

CREATE TABLE p2p.risk_acceptances (
    user_id text NOT NULL,
    version text NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT risk_acceptances_version_ck CHECK (((length(btrim(version)) >= 1) AND (length(btrim(version)) <= 64)))
);

CREATE TABLE p2p.take_quotes (
    quote_id uuid NOT NULL,
    taker_id text NOT NULL,
    offer_id uuid NOT NULL,
    method text NOT NULL,
    offer_price numeric(38,18) NOT NULL,
    amount numeric(38,18) NOT NULL,
    price numeric(38,18) NOT NULL,
    fiat_amount numeric(38,18) NOT NULL,
    fee_bps integer NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT take_quotes_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT take_quotes_fee_bps_check CHECK ((fee_bps >= 0)),
    CONSTRAINT take_quotes_fiat_amount_check CHECK ((fiat_amount > (0)::numeric)),
    CONSTRAINT take_quotes_offer_price_check CHECK ((offer_price > (0)::numeric)),
    CONSTRAINT take_quotes_price_check CHECK ((price > (0)::numeric)),
    CONSTRAINT take_quotes_window_ck CHECK ((expires_at > created_at))
);

CREATE TABLE p2p.take_step_ups (
    approval_id text NOT NULL,
    user_id text NOT NULL,
    session_id text NOT NULL,
    trade_id uuid NOT NULL,
    payload_hash text NOT NULL,
    confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT take_step_ups_window_ck CHECK ((expires_at > confirmed_at))
);

CREATE TABLE p2p.trade_mismatches (
    trade_id uuid NOT NULL,
    seller_id text NOT NULL,
    kind text NOT NULL,
    amount_received numeric(38,18) NOT NULL,
    expected numeric(38,18) NOT NULL,
    classification text NOT NULL,
    tolerance_bps integer,
    reported_at timestamp with time zone NOT NULL,
    CONSTRAINT trade_mismatches_amounts_ck CHECK (((amount_received > (0)::numeric) AND (expected > (0)::numeric))),
    CONSTRAINT trade_mismatches_classification_ck CHECK ((((classification = 'reported'::text) AND (tolerance_bps IS NULL)) OR ((classification = ANY (ARRAY['within_tolerance'::text, 'outside_tolerance'::text])) AND ((tolerance_bps >= 0) AND (tolerance_bps <= 10000))))),
    CONSTRAINT trade_mismatches_kind_ck CHECK ((kind = ANY (ARRAY['under'::text, 'over'::text, 'partial'::text])))
);

CREATE TABLE p2p.trade_payment_instruments (
    trade_id uuid NOT NULL,
    instrument_id uuid NOT NULL,
    owner_id text NOT NULL,
    method_id text NOT NULL,
    country text NOT NULL,
    fiat_currency text NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    details jsonb,
    fingerprint text NOT NULL,
    attached_at timestamp with time zone DEFAULT now() NOT NULL,
    purged_at timestamp with time zone,
    CONSTRAINT trade_payment_instruments_purge_paired_ck CHECK (((details IS NULL) = (purged_at IS NOT NULL)))
);

CREATE TABLE p2p.trade_reminders (
    trade_id uuid NOT NULL,
    n integer NOT NULL,
    buyer_id text NOT NULL,
    seller_id text NOT NULL,
    reminded_at timestamp with time zone NOT NULL,
    handed_at timestamp with time zone,
    dropped_at timestamp with time zone,
    CONSTRAINT trade_reminders_n_ck CHECK ((n >= 1)),
    CONSTRAINT trade_reminders_one_end_ck CHECK (((handed_at IS NULL) OR (dropped_at IS NULL))),
    CONSTRAINT trade_reminders_order_ck CHECK (((handed_at IS NULL) OR (handed_at >= reminded_at))),
    CONSTRAINT trade_reminders_parties_ck CHECK ((buyer_id <> seller_id))
);

CREATE TABLE p2p.write_keys (
    actor_id text NOT NULL,
    scope text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    subject_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY p2p.p2p_merchant_events ALTER COLUMN seq SET DEFAULT nextval('p2p.p2p_merchant_events_seq_seq'::regclass);

ALTER TABLE ONLY p2p.advertiser_terms_acceptances
    ADD CONSTRAINT advertiser_terms_acceptances_pk PRIMARY KEY (user_id, version);

ALTER TABLE ONLY p2p.affiliate_accruals
    ADD CONSTRAINT affiliate_accruals_pkey PRIMARY KEY (fee_event_id);

ALTER TABLE ONLY p2p.affiliate_accruals
    ADD CONSTRAINT affiliate_accruals_trade_id_key UNIQUE (trade_id);

ALTER TABLE ONLY p2p.block_quotes
    ADD CONSTRAINT block_quotes_pkey PRIMARY KEY (quote_id);

ALTER TABLE ONLY p2p.chat_messages
    ADD CONSTRAINT chat_messages_client_uq UNIQUE (trade_id, sender_id, client_id);

ALTER TABLE ONLY p2p.chat_messages
    ADD CONSTRAINT chat_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.chat_reads
    ADD CONSTRAINT chat_reads_pkey PRIMARY KEY (trade_id, user_id);

ALTER TABLE ONLY p2p.completion_appeals
    ADD CONSTRAINT completion_appeals_one_per_user UNIQUE (user_id);

ALTER TABLE ONLY p2p.completion_appeals
    ADD CONSTRAINT completion_appeals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.contacts
    ADD CONSTRAINT contacts_pkey PRIMARY KEY (owner_id, peer_id, kind);

ALTER TABLE ONLY p2p.export_audit
    ADD CONSTRAINT export_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.fiat_sent_notices
    ADD CONSTRAINT fiat_sent_notices_pkey PRIMARY KEY (trade_id);

ALTER TABLE ONLY p2p.follower_notices
    ADD CONSTRAINT follower_notices_pk PRIMARY KEY (offer_id, follower_id);

ALTER TABLE ONLY p2p.instrument_access_log
    ADD CONSTRAINT instrument_access_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.instrument_step_ups
    ADD CONSTRAINT instrument_step_ups_pkey PRIMARY KEY (approval_id);

ALTER TABLE ONLY p2p.merchant_presence
    ADD CONSTRAINT merchant_presence_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY p2p.method_removal_pauses
    ADD CONSTRAINT method_removal_pauses_pkey PRIMARY KEY (instrument_id);

ALTER TABLE ONLY p2p.offer_bulk_runs
    ADD CONSTRAINT offer_bulk_runs_pkey PRIMARY KEY (maker_id, idempotency_key);

ALTER TABLE ONLY p2p.offer_edits
    ADD CONSTRAINT offer_edits_pkey PRIMARY KEY (maker_id, idempotency_key);

ALTER TABLE ONLY p2p.offer_share_links
    ADD CONSTRAINT offer_share_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.offer_share_links
    ADD CONSTRAINT offer_share_links_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY p2p.offers
    ADD CONSTRAINT offers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.order_review_audit
    ADD CONSTRAINT order_review_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.order_reviews
    ADD CONSTRAINT order_reviews_one_per_party UNIQUE (trade_id, author_id);

ALTER TABLE ONLY p2p.order_reviews
    ADD CONSTRAINT order_reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.p2p_disputes
    ADD CONSTRAINT p2p_disputes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.p2p_merchant_events
    ADD CONSTRAINT p2p_merchant_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.p2p_merchants
    ADD CONSTRAINT p2p_merchants_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY p2p.p2p_reputation
    ADD CONSTRAINT p2p_reputation_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY p2p.p2p_trades
    ADD CONSTRAINT p2p_trades_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.payment_instruments
    ADD CONSTRAINT payment_instruments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.payment_method_schemas
    ADD CONSTRAINT payment_method_schemas_pkey PRIMARY KEY (method_id, country);

ALTER TABLE ONLY p2p.rail_exceptions
    ADD CONSTRAINT rail_exceptions_pkey PRIMARY KEY (trade_id, confirmation_id);

ALTER TABLE ONLY p2p.release_step_ups
    ADD CONSTRAINT release_step_ups_pkey PRIMARY KEY (approval_id);

ALTER TABLE ONLY p2p.remark_cases
    ADD CONSTRAINT remark_cases_one_per_reporter UNIQUE (trade_id, reporter_id);

ALTER TABLE ONLY p2p.remark_cases
    ADD CONSTRAINT remark_cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY p2p.risk_acceptances
    ADD CONSTRAINT risk_acceptances_pk PRIMARY KEY (user_id, version);

ALTER TABLE ONLY p2p.take_quotes
    ADD CONSTRAINT take_quotes_pkey PRIMARY KEY (quote_id);

ALTER TABLE ONLY p2p.take_step_ups
    ADD CONSTRAINT take_step_ups_pkey PRIMARY KEY (approval_id);

ALTER TABLE ONLY p2p.trade_mismatches
    ADD CONSTRAINT trade_mismatches_pkey PRIMARY KEY (trade_id);

ALTER TABLE ONLY p2p.trade_payment_instruments
    ADD CONSTRAINT trade_payment_instruments_pkey PRIMARY KEY (trade_id);

ALTER TABLE ONLY p2p.trade_reminders
    ADD CONSTRAINT trade_reminders_pkey PRIMARY KEY (trade_id, n);

ALTER TABLE ONLY p2p.write_keys
    ADD CONSTRAINT write_keys_pkey PRIMARY KEY (actor_id, scope, idempotency_key);

CREATE INDEX block_quotes_maker_idx ON p2p.block_quotes USING btree (maker_id, lifecycle);

CREATE INDEX block_quotes_taker_idx ON p2p.block_quotes USING btree (taker_id, lifecycle);

CREATE INDEX chat_messages_trade_idx ON p2p.chat_messages USING btree (trade_id, created_at, id);

CREATE INDEX contacts_peer_block_idx ON p2p.contacts USING btree (peer_id, kind);

CREATE INDEX export_audit_user_kind_idx ON p2p.export_audit USING btree (user_id, kind, created_at);

CREATE INDEX fiat_sent_notices_owed_idx ON p2p.fiat_sent_notices USING btree (marked_at) WHERE ((handed_at IS NULL) AND (dropped_at IS NULL));

CREATE INDEX follower_notices_owed_idx ON p2p.follower_notices USING btree (posted_at) WHERE ((handed_at IS NULL) AND (dropped_at IS NULL));

CREATE INDEX follower_notices_trader_idx ON p2p.follower_notices USING btree (trader_id, posted_at);

CREATE INDEX instrument_access_log_owner_idx ON p2p.instrument_access_log USING btree (owner_id, at DESC);

CREATE INDEX instrument_access_log_trade_idx ON p2p.instrument_access_log USING btree (trade_id);

CREATE INDEX instrument_access_log_viewer_idx ON p2p.instrument_access_log USING btree (viewer_id, at DESC);

CREATE INDEX method_removal_pauses_owed_idx ON p2p.method_removal_pauses USING btree (removed_at) WHERE (handed_at IS NULL);

CREATE INDEX offer_edits_day_idx ON p2p.offer_edits USING btree (maker_id, edit_day);

CREATE INDEX offer_share_links_offer_idx ON p2p.offer_share_links USING btree (offer_id, created_at);

CREATE INDEX offers_book_idx ON p2p.offers USING btree (asset, fiat_currency, side, status);

CREATE INDEX offers_maker_idx ON p2p.offers USING btree (maker_id, status);

CREATE UNIQUE INDEX offers_relisted_from_uq ON p2p.offers USING btree (relisted_from) WHERE (relisted_from IS NOT NULL);

CREATE INDEX order_reviews_subject_idx ON p2p.order_reviews USING btree (subject_id, created_at DESC, id DESC);

CREATE INDEX p2p_affiliate_accruals_owed_idx ON p2p.affiliate_accruals USING btree (created_at, fee_event_id) WHERE (accrued_at IS NULL);

CREATE INDEX p2p_disputes_open_idx ON p2p.p2p_disputes USING btree (status, deadline_at);

CREATE UNIQUE INDEX p2p_disputes_trade_idx ON p2p.p2p_disputes USING btree (trade_id);

CREATE UNIQUE INDEX p2p_merchant_events_seq_idx ON p2p.p2p_merchant_events USING btree (seq);

CREATE INDEX p2p_merchant_events_user_idx ON p2p.p2p_merchant_events USING btree (user_id, seq DESC);

CREATE INDEX p2p_merchants_status_idx ON p2p.p2p_merchants USING btree (status);

CREATE INDEX p2p_reputation_completed_idx ON p2p.p2p_reputation USING btree (completed);

CREATE INDEX p2p_trades_buyer_idx ON p2p.p2p_trades USING btree (buyer_id, status);

CREATE UNIQUE INDEX p2p_trades_contract_deal_uq ON p2p.p2p_trades USING btree (contract_chain_id, lower(COALESCE(contract_escrow, ''::text)), contract_deal_id) WHERE (contract_deal_id IS NOT NULL);

CREATE INDEX p2p_trades_deadline_idx ON p2p.p2p_trades USING btree (deadline_at);

CREATE INDEX p2p_trades_offer_idx ON p2p.p2p_trades USING btree (offer_id);

CREATE INDEX p2p_trades_seller_idx ON p2p.p2p_trades USING btree (seller_id, status);

CREATE INDEX p2p_trades_unsettled_idx ON p2p.p2p_trades USING btree (resolved_at, settled_at);

CREATE UNIQUE INDEX payment_instruments_active_slot_idx ON p2p.payment_instruments USING btree (owner_id, method_id, fiat_currency) WHERE (status = 'active'::text);

CREATE INDEX payment_instruments_owner_idx ON p2p.payment_instruments USING btree (owner_id, status);

CREATE INDEX release_step_ups_session_idx ON p2p.release_step_ups USING btree (user_id, session_id, expires_at DESC);

CREATE INDEX remark_cases_open_idx ON p2p.remark_cases USING btree (opened_at) WHERE (status = 'open'::text);

CREATE INDEX remark_cases_owed_idx ON p2p.remark_cases USING btree (opened_at) WHERE (handed_at IS NULL);

CREATE INDEX take_quotes_taker_idx ON p2p.take_quotes USING btree (taker_id, created_at);

CREATE INDEX take_step_ups_session_idx ON p2p.take_step_ups USING btree (user_id, session_id, expires_at DESC);

CREATE INDEX trade_payment_instruments_owner_idx ON p2p.trade_payment_instruments USING btree (owner_id);

CREATE INDEX trade_payment_instruments_unpurged_idx ON p2p.trade_payment_instruments USING btree (attached_at) WHERE (purged_at IS NULL);

CREATE INDEX trade_reminders_owed_idx ON p2p.trade_reminders USING btree (reminded_at) WHERE ((handed_at IS NULL) AND (dropped_at IS NULL));

CREATE TRIGGER instrument_access_log_append_only BEFORE DELETE OR UPDATE ON p2p.instrument_access_log FOR EACH ROW EXECUTE FUNCTION p2p.instrument_access_log_is_append_only();

CREATE TRIGGER offers_status_since_trg BEFORE UPDATE OF status ON p2p.offers FOR EACH ROW EXECUTE FUNCTION p2p.offers_status_since();

CREATE TRIGGER p2p_disputes_evidence_append_only_trg BEFORE UPDATE ON p2p.p2p_disputes FOR EACH ROW EXECUTE FUNCTION p2p.p2p_disputes_evidence_append_only();

CREATE TRIGGER p2p_disputes_no_delete_trg BEFORE DELETE ON p2p.p2p_disputes FOR EACH ROW EXECUTE FUNCTION p2p.p2p_disputes_no_delete();

CREATE TRIGGER p2p_disputes_resolved_ruling_frozen_trg BEFORE UPDATE ON p2p.p2p_disputes FOR EACH ROW EXECUTE FUNCTION p2p.p2p_disputes_resolved_ruling_frozen();

CREATE TRIGGER p2p_merchant_events_append_only_trg BEFORE DELETE OR UPDATE ON p2p.p2p_merchant_events FOR EACH ROW EXECUTE FUNCTION p2p.p2p_merchant_events_append_only();

CREATE TRIGGER p2p_trades_contract_escrow_fixed_trg BEFORE UPDATE ON p2p.p2p_trades FOR EACH ROW EXECUTE FUNCTION p2p.p2p_trades_contract_escrow_fixed();

CREATE TRIGGER p2p_trades_disputed_needs_ruling_trg BEFORE UPDATE ON p2p.p2p_trades FOR EACH ROW EXECUTE FUNCTION p2p.p2p_trades_disputed_needs_ruling();

CREATE TRIGGER p2p_trades_lock_attempts_monotonic_trg BEFORE INSERT OR UPDATE ON p2p.p2p_trades FOR EACH ROW EXECUTE FUNCTION p2p.p2p_trades_lock_attempts_monotonic();

CREATE TRIGGER p2p_trades_original_terms_frozen_trg BEFORE INSERT OR DELETE OR UPDATE ON p2p.p2p_trades FOR EACH ROW EXECUTE FUNCTION p2p.p2p_trades_original_terms_frozen();

CREATE TRIGGER p2p_trades_release_window_fixed_trg BEFORE UPDATE OF release_window_seconds ON p2p.p2p_trades FOR EACH ROW EXECUTE FUNCTION p2p.p2p_trades_release_window_fixed();

CREATE TRIGGER p2p_trades_shared_from_fixed_trg BEFORE UPDATE OF shared_from ON p2p.p2p_trades FOR EACH ROW EXECUTE FUNCTION p2p.p2p_trades_shared_from_fixed();

CREATE TRIGGER trade_payment_instruments_destination_frozen_trg BEFORE DELETE OR UPDATE ON p2p.trade_payment_instruments FOR EACH ROW EXECUTE FUNCTION p2p.trade_payment_instruments_destination_is_frozen();

ALTER TABLE ONLY p2p.affiliate_accruals
    ADD CONSTRAINT affiliate_accruals_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.chat_messages
    ADD CONSTRAINT chat_messages_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.chat_reads
    ADD CONSTRAINT chat_reads_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.completion_appeals
    ADD CONSTRAINT completion_appeals_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.fiat_sent_notices
    ADD CONSTRAINT fiat_sent_notices_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.follower_notices
    ADD CONSTRAINT follower_notices_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES p2p.offers(id) ON DELETE CASCADE;

ALTER TABLE ONLY p2p.instrument_access_log
    ADD CONSTRAINT instrument_access_log_instrument_id_fkey FOREIGN KEY (instrument_id) REFERENCES p2p.payment_instruments(id);

ALTER TABLE ONLY p2p.instrument_access_log
    ADD CONSTRAINT instrument_access_log_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.method_removal_pauses
    ADD CONSTRAINT method_removal_pauses_instrument_id_fkey FOREIGN KEY (instrument_id) REFERENCES p2p.payment_instruments(id);

ALTER TABLE ONLY p2p.offer_edits
    ADD CONSTRAINT offer_edits_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES p2p.offers(id) ON DELETE CASCADE;

ALTER TABLE ONLY p2p.offer_share_links
    ADD CONSTRAINT offer_share_links_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES p2p.offers(id) ON DELETE CASCADE;

ALTER TABLE ONLY p2p.offers
    ADD CONSTRAINT offers_relisted_from_fkey FOREIGN KEY (relisted_from) REFERENCES p2p.offers(id) ON DELETE SET NULL;

ALTER TABLE ONLY p2p.order_review_audit
    ADD CONSTRAINT order_review_audit_review_id_fkey FOREIGN KEY (review_id) REFERENCES p2p.order_reviews(id);

ALTER TABLE ONLY p2p.order_reviews
    ADD CONSTRAINT order_reviews_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.p2p_disputes
    ADD CONSTRAINT p2p_disputes_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.p2p_merchant_events
    ADD CONSTRAINT p2p_merchant_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES p2p.p2p_merchants(user_id) ON DELETE CASCADE;

ALTER TABLE ONLY p2p.p2p_trades
    ADD CONSTRAINT p2p_trades_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES p2p.offers(id);

ALTER TABLE ONLY p2p.rail_exceptions
    ADD CONSTRAINT rail_exceptions_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.remark_cases
    ADD CONSTRAINT remark_cases_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.trade_mismatches
    ADD CONSTRAINT trade_mismatches_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.trade_payment_instruments
    ADD CONSTRAINT trade_payment_instruments_instrument_id_fkey FOREIGN KEY (instrument_id) REFERENCES p2p.payment_instruments(id);

ALTER TABLE ONLY p2p.trade_payment_instruments
    ADD CONSTRAINT trade_payment_instruments_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);

ALTER TABLE ONLY p2p.trade_reminders
    ADD CONSTRAINT trade_reminders_trade_id_fkey FOREIGN KEY (trade_id) REFERENCES p2p.p2p_trades(id);
