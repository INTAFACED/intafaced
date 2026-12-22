-- svc-pay: the whole database as of 154 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

-- A function here names a table made further down.
SET LOCAL check_function_bodies = false;

CREATE TYPE pay.checkout_session_status AS ENUM (
    'open',
    'completed',
    'expired',
    'cancelled'
);

CREATE TYPE pay.deposit_status AS ENUM (
    'pending',
    'credited'
);

CREATE TYPE pay.kyb_status AS ENUM (
    'none',
    'pending',
    'approved',
    'rejected'
);

CREATE TYPE pay.mandate_status AS ENUM (
    'active',
    'cancelled',
    'expired'
);

CREATE TYPE pay.merchant_mode AS ENUM (
    'gateway',
    'psp',
    'payfac'
);

CREATE TYPE pay.merchant_status AS ENUM (
    'pending',
    'active',
    'suspended',
    'closed'
);

CREATE TYPE pay.payment_status AS ENUM (
    'created',
    'authorized',
    'captured',
    'settled',
    'refunded',
    'disputed',
    'failed'
);

CREATE TYPE pay.settlement_status AS ENUM (
    'pending',
    'posted',
    'paid_out',
    'failed'
);

CREATE TYPE pay.subscription_cadence AS ENUM (
    'daily',
    'weekly',
    'monthly'
);

CREATE TYPE pay.subscription_execution_status AS ENUM (
    'pending',
    'settled',
    'rejected',
    'skipped',
    'invoiced'
);

CREATE TYPE pay.subscription_status AS ENUM (
    'active',
    'paused',
    'cancelled',
    'completed'
);

CREATE TYPE pay.withdrawal_status AS ENUM (
    'pending',
    'held',
    'sent',
    'failed'
);

CREATE FUNCTION pay.allowlist_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.b2b_ramp_bank_lines_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.b2b_ramp_bank_lines is append-only: % is not permitted', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.b2b_ramp_credits_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.b2b_ramp_credits is append-only: % is not permitted', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.business_categories_versioned() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay.business_categories rows are kept: DELETE is not permitted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."key" IS DISTINCT FROM OLD."key" OR NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'pay.business_categories: a category keeps its key and each edit raises its version by one.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.business_category_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.catalog_prices_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."merchant_id" IS DISTINCT FROM OLD."merchant_id" OR NEW."product_id" IS DISTINCT FROM OLD."product_id"
     OR NEW."request_id" IS DISTINCT FROM OLD."request_id" OR NEW."request_hash" IS DISTINCT FROM OLD."request_hash"
     OR NEW."billing" IS DISTINCT FROM OLD."billing" OR NEW."kind" IS DISTINCT FROM OLD."kind"
     OR NEW."asset_id" IS DISTINCT FROM OLD."asset_id" OR NEW."amount" IS DISTINCT FROM OLD."amount"
     OR NEW."min_amount" IS DISTINCT FROM OLD."min_amount" OR NEW."max_amount" IS DISTINCT FROM OLD."max_amount"
     OR NEW."replaces_id" IS DISTINCT FROM OLD."replaces_id"
     OR NEW."created_by" IS DISTINCT FROM OLD."created_by" OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR (OLD."status" = 'archived' AND NEW."status" <> 'archived') THEN
    RAISE EXCEPTION 'pay.catalog_prices: a price is never edited; only its default mark and archiving change, and archiving is final.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.catalog_product_images_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.catalog_product_images is kept as uploaded: % is not permitted.', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.catalog_product_imports_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.catalog_product_imports is kept as written: % is not permitted.', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.catalog_products_versioned() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."merchant_id" IS DISTINCT FROM OLD."merchant_id" OR NEW."mode" IS DISTINCT FROM OLD."mode"
     OR NEW."product_key" IS DISTINCT FROM OLD."product_key" OR NEW."request_id" IS DISTINCT FROM OLD."request_id"
     OR NEW."request_hash" IS DISTINCT FROM OLD."request_hash" OR NEW."copied_from" IS DISTINCT FROM OLD."copied_from"
     OR NEW."created_by" IS DISTINCT FROM OLD."created_by" OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'pay.catalog_products: a product keeps its business, mode, key and maker, and each edit raises its version by one.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.checkout_branding_saves_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.checkout_branding_saves: the save log is append-only.' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.checkout_method_saves_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.checkout_method_saves: the save log is append-only.' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.checkout_sessions_merchant_match() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM "pay"."payment_links"
     WHERE "id" = NEW."link_id"
       AND "merchant_id" = NEW."merchant_id"
  ) THEN
    RAISE EXCEPTION 'pay.checkout_sessions.merchant_id must equal the payment link merchant'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW."payment_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM "pay"."payments"
     WHERE "id" = NEW."payment_id"
       AND "merchant_id" = NEW."merchant_id"
  ) THEN
    RAISE EXCEPTION 'pay.checkout_sessions.merchant_id must equal the payment merchant'
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.control_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not permitted. Record a new row, do not edit the old one.', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.control_limit_requests_close_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."status" = 'pending'
     AND NEW."status" IN ('withdrawn', 'closed')
     AND (to_jsonb(NEW) - 'status' - 'closed_at' - 'closed_by' - 'close_reason')
         = (to_jsonb(OLD) - 'status' - 'closed_at' - 'closed_by' - 'close_reason')
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'pay.control_limit_requests is immutable: % is not permitted. A pending ask may move to withdrawn or closed once.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.control_payout_approvals_binding_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."merchant_id" IS DISTINCT FROM OLD."merchant_id"
     OR NEW."settlement_id" IS DISTINCT FROM OLD."settlement_id"
     OR NEW."asset_code" IS DISTINCT FROM OLD."asset_code"
     OR NEW."amount" IS DISTINCT FROM OLD."amount"
     OR NEW."rail_id" IS DISTINCT FROM OLD."rail_id"
     OR NEW."destination_kind" IS DISTINCT FROM OLD."destination_kind"
     OR NEW."destination_ref" IS DISTINCT FROM OLD."destination_ref"
     OR NEW."payload_hash" IS DISTINCT FROM OLD."payload_hash" THEN
    RAISE EXCEPTION 'control_approvals_binding_frozen: a payout approval keeps the merchant, settlement, asset, amount, rail, destination and payload hash it was requested for'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.control_pricing_rules_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."superseded_at" IS NULL AND NEW."superseded_at" IS NOT NULL
     AND (to_jsonb(NEW) - 'superseded_at') = (to_jsonb(OLD) - 'superseded_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'pay.control_pricing_rules is immutable: % is not permitted. Supersede the rule with a new row.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.crypto_deposit_addresses_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay.crypto_deposit_addresses rows cannot be deleted'
      USING ERRCODE = '23001';
  END IF;

  IF NEW.chain_id IS DISTINCT FROM OLD.chain_id
     OR NEW.payment_id IS DISTINCT FROM OLD.payment_id
     OR NEW.asset_id IS DISTINCT FROM OLD.asset_id THEN
    RAISE EXCEPTION 'pay.crypto_deposit_addresses key is immutable'
      USING ERRCODE = '23001';
  END IF;

  IF OLD.status = 'assigned' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.origin IS DISTINCT FROM OLD.origin
       OR NEW.address IS DISTINCT FROM OLD.address
       OR NEW.derivation_index IS DISTINCT FROM OLD.derivation_index
       OR NEW.derivation_path IS DISTINCT FROM OLD.derivation_path THEN
      RAISE EXCEPTION 'pay.crypto_deposit_addresses assigned identity is immutable'
        USING ERRCODE = '23001';
    END IF;
    RETURN NEW;
  END IF;

  -- OLD.status = 'unavailable': may only keep its recorded address (or fill from NULL)
  -- or upgrade to a verified imported assignment matching any recorded address.
  IF OLD.address IS NOT NULL AND (NEW.address IS NULL OR lower(NEW.address) <> lower(OLD.address)) THEN
    RAISE EXCEPTION 'pay.crypto_deposit_addresses recorded address cannot be changed'
      USING ERRCODE = '23001';
  END IF;

  IF NEW.status = 'assigned' AND NEW.origin <> 'imported' THEN
    RAISE EXCEPTION 'pay.crypto_deposit_addresses unavailable row may only upgrade via verified import'
      USING ERRCODE = '23001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.custody_deposit_setting_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.custody_deposit_setting_events is append-only';
END;
$$;

CREATE FUNCTION pay.custody_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.custody_events is append-only: % is not permitted. Record a new event instead.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.custody_fees_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% on pay.% is not permitted: fee settings, gas policy and refuels are never edited or deleted. Record a new row instead.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.custody_policy_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'draft' THEN RAISE EXCEPTION 'custody policy version % is published and immutable', OLD."version"; END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" <> 'draft' THEN
    IF NEW."rules" IS DISTINCT FROM OLD."rules" OR NEW."edited_by" IS DISTINCT FROM OLD."edited_by"
       OR NEW."published_by" IS DISTINCT FROM OLD."published_by" OR NEW."published_at" IS DISTINCT FROM OLD."published_at"
       OR NEW."approval_task_id" IS DISTINCT FROM OLD."approval_task_id" OR NEW."approved_by" IS DISTINCT FROM OLD."approved_by"
       OR NEW."note" IS DISTINCT FROM OLD."note" OR NOT (OLD."status" = 'published' AND NEW."status" = 'superseded') THEN
      RAISE EXCEPTION 'custody policy version % is published and immutable', OLD."version";
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION pay.custody_stuck_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% on pay.% is not permitted: links, thresholds, stuck-transaction actions, their outcomes and reverse requests are never edited or deleted.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.custody_tasks_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.custody_tx_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% on pay.% is not permitted: notes, timeouts, confirmation overrides and their approvals are never edited or deleted.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.custody_utxo_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% on pay.% is not permitted: label history, triggers, consolidation intents and their outcomes are never edited or deleted.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.custody_vaults_no_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.custody_vaults rows are never deleted: hide the vault instead.'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.deposit_unsupported_cases_ok(cases text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $_$
  SELECT cardinality(cases) <= 20
     AND NOT EXISTS (
           SELECT 1 FROM unnest(cases) AS c
            WHERE c IS NULL OR c ~ '^\s|\s$' OR length(c) NOT BETWEEN 1 AND 280)
     AND (SELECT count(DISTINCT c) FROM unnest(cases) AS c) = cardinality(cases)
$_$;

CREATE FUNCTION pay.dispute_case_rail_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.dispute_cases_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'dispute_cases cannot be deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.dispute_id IS DISTINCT FROM OLD.dispute_id
     OR NEW.payment_id IS DISTINCT FROM OLD.payment_id
     OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.asset_id IS DISTINCT FROM OLD.asset_id
     OR NEW.reason_code IS DISTINCT FROM OLD.reason_code
     OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
     OR NEW.payment_marked_disputed IS DISTINCT FROM OLD.payment_marked_disputed
     OR NEW.ledger_wire IS DISTINCT FROM OLD.ledger_wire
     OR NEW.ledger_tx_id IS DISTINCT FROM OLD.ledger_tx_id
     OR NEW.ledger_refuse IS DISTINCT FROM OLD.ledger_refuse
  THEN
    RAISE EXCEPTION 'dispute case identity and opening ledger result are immutable'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.contested_at IS NOT NULL AND NEW.contested_at IS DISTINCT FROM OLD.contested_at THEN
    RAISE EXCEPTION 'a recorded contest time cannot be replaced'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.closed_at IS NOT NULL AND NEW.closed_at IS DISTINCT FROM OLD.closed_at THEN
    RAISE EXCEPTION 'a recorded close time cannot be replaced'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;
  IF OLD.status IN ('accepted', 'won', 'lost') THEN
    RAISE EXCEPTION 'a closed dispute case cannot change status'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'open' AND NEW.status IN ('contested', 'accepted', 'won', 'lost') THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'contested' AND NEW.status IN ('accepted', 'won', 'lost') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'dispute case status cannot move from % to %', OLD.status, NEW.status
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.dispute_response_deadline_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'dispute_response_deadlines cannot be deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id OR NEW.dispute_id IS DISTINCT FROM OLD.dispute_id THEN
    RAISE EXCEPTION 'dispute deadline identity is immutable'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.response_due_at IS NOT NULL THEN
    RAISE EXCEPTION 'a recorded rail due date cannot be replaced'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.response_due_at IS NULL THEN
    RAISE EXCEPTION 'a missing rail due date cannot be rewritten without a date'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.founder_control_records_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'pay.control_record_immutable'; END; $$;

CREATE FUNCTION pay.fraud_review_decisions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.halt_rows_not_deletable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'pay.halt_record_not_deletable'; END; $$;

CREATE FUNCTION pay.kyb_all_match(items text[], re text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT coalesce(bool_and(item ~ re), true) FROM unnest(items) AS item
$$;

CREATE FUNCTION pay.kyb_application_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.kyb_application_events is append-only: % is not permitted.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.kyb_document_review_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.kyb_documents_verdict_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay.kyb_documents rows are kept: DELETE is not permitted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."state" <> 'provided' OR NEW."state" NOT IN ('accepted', 'rejected')
     OR (NEW."id", NEW."seq", NEW."application_id", NEW."document_key", NEW."content_type", NEW."byte_length", NEW."sha256",
         NEW."ciphertext", NEW."nonce", NEW."uploaded_by", NEW."created_at")
        IS DISTINCT FROM
        (OLD."id", OLD."seq", OLD."application_id", OLD."document_key", OLD."content_type", OLD."byte_length", OLD."sha256",
         OLD."ciphertext", OLD."nonce", OLD."uploaded_by", OLD."created_at") THEN
    RAISE EXCEPTION 'pay.kyb_documents: only a waiting upload takes a verdict, and only its state and reason change.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.kyb_information_requests_forward_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay.kyb_information_requests rows are kept: DELETE is not permitted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."id", NEW."merchant_id", NEW."request_key", NEW."text", NEW."due_at", NEW."created_by", NEW."created_at")
       IS DISTINCT FROM (OLD."id", OLD."merchant_id", OLD."request_key", OLD."text", OLD."due_at", OLD."created_by", OLD."created_at")
     OR NOT ((OLD."state" = 'open' AND NEW."state" IN ('answered', 'closed'))
             OR (OLD."state" = 'answered' AND NEW."state" = 'closed')) THEN
    RAISE EXCEPTION 'pay.kyb_information_requests: a request only moves open -> answered -> closed, and its words never change.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.kyb_request_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.link_overpayments_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.link_overpayments: an overpayment record is never removed.' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchant_dispute_evidence_content_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM "pay"."merchant_dispute_evidence" e
     WHERE e.id = NEW.evidence_id
       AND e.merchant_id = NEW.merchant_id
  ) THEN
    RAISE EXCEPTION 'evidence content merchant does not match the evidence row'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.merchant_dispute_ops_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchant_invoice_actions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchant_invoice_lines_match_total() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  inv uuid;
  header numeric;
  summed numeric;
  n integer;
BEGIN
  inv := COALESCE(NEW.invoice_id, OLD.invoice_id);
  SELECT amount INTO header FROM pay.merchant_invoices WHERE id = inv;
  SELECT COALESCE(sum(line_amount), 0), count(*)::int INTO summed, n
    FROM pay.merchant_invoice_lines WHERE invoice_id = inv;
  IF n > 0 AND summed <= 0 THEN
    RAISE EXCEPTION 'pay.invoice_total_not_positive' USING ERRCODE = 'check_violation';
  END IF;
  IF n > 0 AND summed IS DISTINCT FROM header THEN
    RAISE EXCEPTION 'pay.invoice_total_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION pay.merchant_kyb_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.merchant_kyb_events is append-only: % is not permitted. Reverse with a new row, do not edit the old one.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchant_notification_preference_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.merchant_notification_preference_events is append-only: % is not permitted. Record a new event instead.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchant_permission_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.merchant_permission_events is append-only: % is not permitted. Revoke with a new row, do not edit the old one.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchant_permission_events_commit_order() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  seq_name text := pg_get_serial_sequence(format('%I.%I', TG_TABLE_SCHEMA, TG_TABLE_NAME), 'seq');
  max_seq bigint;
  next_seq bigint;
BEGIN
  PERFORM 1
    FROM "pay"."merchants"
   WHERE "id" = NEW."subject_merchant_id"
     FOR UPDATE;

  SELECT MAX("seq")
    INTO max_seq
    FROM "pay"."merchant_permission_events";

  next_seq := nextval(seq_name);
  IF max_seq IS NOT NULL AND next_seq <= max_seq THEN
    PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_SCHEMA || '.merchant_permission_events.seq_bump'));
    SELECT MAX("seq")
      INTO max_seq
      FROM "pay"."merchant_permission_events";
    next_seq := nextval(seq_name);
    IF max_seq IS NOT NULL AND next_seq <= max_seq THEN
      next_seq := setval(seq_name, max_seq + 1, true);
    END IF;
  END IF;

  IF next_seq <= 0 THEN
    RAISE EXCEPTION 'merchant_permission_events_commit_order: sequence must be positive'
      USING ERRCODE = '23514';
  END IF;

  NEW."seq" := next_seq;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.merchant_pricing_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.merchant_pricing_events is append-only: % is not permitted. Change pricing with a new row, do not edit the old one.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchant_status_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.merchant_status_events is append-only: % is not permitted. Reinstate with a new row, do not edit the old one.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchant_team_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.merchant_team_events is append-only: % is not permitted. Record a new event instead.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchant_terms_acceptances_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.merchant_terms_acceptances is append-only: % is not permitted. Record a new acceptance instead.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.merchants_parent_no_cycle() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  walked uuid;
  next_id uuid;
  seen uuid[] := ARRAY[]::uuid[];
  steps integer := 0;
  -- Spin guard. Not MAX_SUBMERCHANT_DEPTH (4). A 2-cycle fails by identity.
  parent_walk_cap constant integer := 32;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_SCHEMA || '.merchant_parent_tree'));
  IF NEW.parent_merchant_id IS NULL THEN
    RETURN NEW;
  END IF;

  walked := NEW.parent_merchant_id;

  WHILE walked IS NOT NULL LOOP
    IF walked = NEW.id THEN
      RAISE EXCEPTION 'merchants_parent_no_cycle: walk reached this merchant'
        USING ERRCODE = '23514';
    END IF;

    IF walked = ANY (seen) THEN
      RAISE EXCEPTION 'merchants_parent_no_cycle: walk repeated an id'
        USING ERRCODE = '23514';
    END IF;

    seen := array_append(seen, walked);
    steps := steps + 1;

    IF steps > parent_walk_cap THEN
      RAISE EXCEPTION 'merchants_parent_no_cycle: walk passed the cap without a null parent'
        USING ERRCODE = '23514';
    END IF;

    SELECT m.parent_merchant_id
      INTO next_id
      FROM "pay"."merchants" AS m
     WHERE m.id = walked;

    walked := next_id;
  END LOOP;

  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.metrics_events_trg() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  p RECORD;
  first_capture timestamptz;
BEGIN
  SELECT merchant_id, created_at INTO p FROM "pay"."payments" WHERE id = NEW.payment_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  PERFORM "pay"."metrics_mark"(p.merchant_id, NEW.ts);
  PERFORM "pay"."metrics_mark"(p.merchant_id, p.created_at);
  IF NEW.event = 'refunded' THEN
    SELECT min(ts) INTO first_capture FROM "pay"."payment_events" WHERE payment_id = NEW.payment_id AND event = 'captured';
    IF first_capture IS NOT NULL THEN
      PERFORM "pay"."metrics_mark"(p.merchant_id, first_capture);
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION pay.metrics_mark(p_merchant uuid, p_ts timestamp with time zone) RETURNS void
    LANGUAGE sql
    AS $$
  INSERT INTO "pay"."metrics_dirty" ("merchant_id", "day") VALUES (p_merchant, (p_ts AT TIME ZONE 'UTC')::date)
$$;

CREATE FUNCTION pay.metrics_payments_trg() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM "pay"."metrics_mark"(OLD.merchant_id, OLD.created_at);
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IS NOT DISTINCT FROM NEW.status
       AND OLD.currency IS NOT DISTINCT FROM NEW.currency
       AND OLD.merchant_id IS NOT DISTINCT FROM NEW.merchant_id
       AND OLD.created_at IS NOT DISTINCT FROM NEW.created_at THEN
      RETURN NEW;
    END IF;
    PERFORM "pay"."metrics_mark"(OLD.merchant_id, OLD.created_at);
  END IF;
  PERFORM "pay"."metrics_mark"(NEW.merchant_id, NEW.created_at);
  RETURN NEW;
END $$;

CREATE FUNCTION pay.metrics_sessions_trg() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  p RECORD;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.payment_id IS NOT DISTINCT FROM NEW.payment_id AND OLD.link_id IS NOT DISTINCT FROM NEW.link_id THEN
    RETURN NEW;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.payment_id IS NOT NULL THEN
    SELECT merchant_id, created_at INTO p FROM "pay"."payments" WHERE id = OLD.payment_id;
    IF FOUND THEN PERFORM "pay"."metrics_mark"(p.merchant_id, p.created_at); END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.payment_id IS NOT NULL THEN
    SELECT merchant_id, created_at INTO p FROM "pay"."payments" WHERE id = NEW.payment_id;
    IF FOUND THEN PERFORM "pay"."metrics_mark"(p.merchant_id, p.created_at); END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE FUNCTION pay.metrics_settlements_trg() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM "pay"."metrics_mark"(OLD.merchant_id, OLD.created_at);
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IS NOT DISTINCT FROM NEW.status
       AND OLD.asset_id IS NOT DISTINCT FROM NEW.asset_id
       AND OLD.gross IS NOT DISTINCT FROM NEW.gross
       AND OLD.fees IS NOT DISTINCT FROM NEW.fees
       AND OLD.net IS NOT DISTINCT FROM NEW.net
       AND OLD.merchant_id IS NOT DISTINCT FROM NEW.merchant_id
       AND OLD.created_at IS NOT DISTINCT FROM NEW.created_at THEN
      RETURN NEW;
    END IF;
    PERFORM "pay"."metrics_mark"(OLD.merchant_id, OLD.created_at);
  END IF;
  PERFORM "pay"."metrics_mark"(NEW.merchant_id, NEW.created_at);
  RETURN NEW;
END $$;

CREATE FUNCTION pay.operator_merchant_notes_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay.operator_merchant_notes rows are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF ROW(NEW.id, NEW.seq, NEW.merchant_id, NEW.body, NEW.tags, NEW.flagged, NEW.author_id, NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id, OLD.seq, OLD.merchant_id, OLD.body, OLD.tags, OLD.flagged, OLD.author_id, OLD.created_at) THEN
    RAISE EXCEPTION 'pay.operator_merchant_notes text is immutable; retract and add a new note' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.retracted_at IS NOT NULL THEN
    RAISE EXCEPTION 'pay.operator_merchant_notes note is already retracted' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.payer_name_holds_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.payer_name_holds: a hold is never removed.' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.payer_names_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.payer_names: a payer''s given name is never changed or removed.' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.payment_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.payment_events is append-only (§6.1 full state history): % is not permitted', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.payment_links_price_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."price_id" IS DISTINCT FROM OLD."price_id" THEN
    RAISE EXCEPTION 'pay.payment_links: a link keeps the price it was made from.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.payment_unmask_reads_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'pay.payment_unmask_read_immutable'; END; $$;

CREATE FUNCTION pay.payments_amount_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."amount" IS DISTINCT FROM OLD."amount" THEN
    RAISE EXCEPTION 'pay.payments.amount is the authorized amount and never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."currency" IS DISTINCT FROM OLD."currency" THEN
    RAISE EXCEPTION 'pay.payments.currency is the authorized currency and never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."rail_adapter" IS DISTINCT FROM OLD."rail_adapter" THEN
    RAISE EXCEPTION 'pay.payments.rail_adapter is the authorized rail and never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.provider_terms_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.provider_terms_versioned() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay.provider_terms rows are kept: DELETE is not permitted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."provider_id" IS DISTINCT FROM OLD."provider_id" OR NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'pay.provider_terms: a provider keeps its id and each edit raises its version by one.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.purchase_holds_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% on pay.% is not permitted: a purchase hold, its release and the period history are never edited or deleted.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.receipt_branding_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not permitted. Record a new version instead.', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.registry_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.registry_events is append-only: % is not permitted. Correct with a new change, do not edit the old one.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.screening_case_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.screening_case_events is append-only: % is not permitted. Record a new event instead.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.stores_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."merchant_id" IS DISTINCT FROM OLD."merchant_id" OR NEW."request_id" IS DISTINCT FROM OLD."request_id"
     OR NEW."request_hash" IS DISTINCT FROM OLD."request_hash" OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'pay.stores: a store keeps its business, key and maker.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.stores_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.stores: a store is archived, never deleted.' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.subscription_create_idempotency_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.subscription_id IS NOT NULL THEN
      RAISE EXCEPTION 'bound subscription creation key cannot be deleted'
        USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.request_fingerprint IS DISTINCT FROM OLD.request_fingerprint THEN
    RAISE EXCEPTION 'subscription creation key and fingerprint are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.subscription_id IS NOT NULL AND NEW.subscription_id IS DISTINCT FROM OLD.subscription_id THEN
    RAISE EXCEPTION 'bound subscription_id cannot be changed'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.subscription_executions_identity_on_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  expected_key text;
BEGIN
  expected_key := 'pay' || '.subscription:' || NEW.subscription_id::text || ':' || NEW.occurrence::text;
  IF NEW.idempotency_key IS NULL OR NEW.idempotency_key <> expected_key THEN
    RAISE EXCEPTION 'new subscription execution must bind its original period business key (% expected)', expected_key
      USING ERRCODE = '23514';
  END IF;

  IF NEW.last_attempt_at IS NULL THEN
    RAISE EXCEPTION 'new subscription execution must record its real attempt time (last_attempt_at)'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.subscription_executions_identity_on_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Never mutate an existing key and never fabricate a key onto a legacy NULL row.
  IF NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key THEN
    RAISE EXCEPTION 'subscription execution idempotency_key is immutable (legacy NULL cannot be fabricated)'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.attempted_at IS DISTINCT FROM OLD.attempted_at THEN
    RAISE EXCEPTION 'subscription execution attempted_at is immutable'
      USING ERRCODE = '23514';
  END IF;

  -- Never fabricate a timestamp onto a legacy NULL row or erase an existing one.
  IF (OLD.last_attempt_at IS NULL) <> (NEW.last_attempt_at IS NULL) THEN
    RAISE EXCEPTION 'subscription execution last_attempt_at nullability is immutable (legacy NULL cannot be fabricated)'
      USING ERRCODE = '23514';
  END IF;

  -- Legacy rows with unknown business key or attempt time cannot be retried/reused.
  IF (OLD.idempotency_key IS NULL OR OLD.last_attempt_at IS NULL)
     AND (NEW.attempt_count > OLD.attempt_count OR NEW.status = 'pending') THEN
    RAISE EXCEPTION 'legacy subscription execution with NULL identity proof cannot be retried or reused'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.subscription_executions_within_mandate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  mandate_amount numeric;
  mandate_ceiling numeric;
BEGIN
  SELECT m.amount, m.ceiling
    INTO mandate_amount, mandate_ceiling
    FROM "pay"."subscriptions" AS s
    JOIN "pay"."subscription_mandates" AS m
      ON m.id = s.mandate_id
   WHERE s.id = NEW.subscription_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'subscription_executions_within_mandate: parent mandate was not found'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.amount > mandate_amount THEN
    RAISE EXCEPTION 'subscription_executions_within_mandate: amount exceeds the mandate amount'
      USING ERRCODE = '23514';
  END IF;

  IF mandate_ceiling IS NOT NULL AND NEW.amount > mandate_ceiling THEN
    RAISE EXCEPTION 'subscription_executions_within_mandate: amount exceeds the mandate ceiling'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.subscriptions_price_kept() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."price_id" IS DISTINCT FROM OLD."price_id" THEN
    RAISE EXCEPTION 'pay.subscriptions: a subscription keeps the price it was started on.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pay.travel_rule_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% on pay.% is not permitted: travel-rule rules, limits, transfers, transitions and messages are never edited or deleted.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.utxo_records_no_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.utxo_records rows are never deleted: a spent output stays as a record.'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.withdrawal_approvals_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.withdrawal_limit_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.withdrawal_limit_events is append-only: % is not permitted. Correct with a new change, do not edit the old one.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.withdrawal_network_rule_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'pay.withdrawal_network_rule_events is append-only';
END;
$$;

CREATE FUNCTION pay.withdrawal_quotes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% on pay.% is not permitted: a quote, its acceptance and the quote policy history are never edited or deleted.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.withdrawal_returns_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% on pay.% is not permitted: a recorded return is never edited or deleted. Record a new event instead.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION pay.withdrawal_terms_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF ROW(NEW.user_id, NEW.asset_id, NEW.amount, NEW.rail, NEW.destination, NEW.client_ref)
    IS DISTINCT FROM ROW(OLD.user_id, OLD.asset_id, OLD.amount, OLD.rail, OLD.destination, OLD.client_ref) THEN
   RAISE EXCEPTION 'Original withdrawal terms are immutable' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TABLE pay.account_control_audit (
    id uuid NOT NULL,
    sequence bigint NOT NULL,
    request_id uuid NOT NULL,
    actor_user_id uuid,
    merchant_id uuid NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE pay.account_control_audit_sequence_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.account_control_audit_sequence_seq OWNED BY pay.account_control_audit.sequence;

CREATE TABLE pay.account_control_requests (
    request_id uuid NOT NULL,
    actor_key text NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL
);

CREATE TABLE pay.affiliate_accruals (
    fee_event_id text NOT NULL,
    settlement_id uuid NOT NULL,
    user_id text NOT NULL,
    fee_amount numeric(38,18) NOT NULL,
    fee_asset text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    accrued_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    last_error text,
    CONSTRAINT pay_affiliate_accruals_attempts_nonneg_ck CHECK ((attempts >= 0)),
    CONSTRAINT pay_affiliate_accruals_fee_positive_ck CHECK ((fee_amount > (0)::numeric)),
    CONSTRAINT pay_affiliate_accruals_order_ck CHECK (((accrued_at IS NULL) OR (accrued_at >= created_at)))
);

CREATE TABLE pay.allowlist_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    client_ref text NOT NULL,
    op text NOT NULL,
    entry_id uuid,
    payload jsonb NOT NULL,
    request_hash text NOT NULL,
    team_account_id uuid NOT NULL,
    required_approvals integer NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    failure_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT allowlist_changes_op_ck CHECK ((op = ANY (ARRAY['add'::text, 'delete'::text, 'mode_off'::text, 'onetime_policy'::text]))),
    CONSTRAINT allowlist_changes_ref_ck CHECK ((length(btrim(client_ref)) > 0)),
    CONSTRAINT allowlist_changes_required_positive CHECK ((required_approvals >= 1)),
    CONSTRAINT allowlist_changes_status_ck CHECK ((status = ANY (ARRAY['waiting'::text, 'approved'::text, 'cancelled'::text, 'rejected'::text, 'failed'::text])))
);

CREATE TABLE pay.allowlist_decisions (
    change_id uuid NOT NULL,
    approver_id text NOT NULL,
    decision text NOT NULL,
    request_hash text NOT NULL,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT allowlist_decisions_ck CHECK (((decision = ANY (ARRAY['approve'::text, 'reject'::text])) AND (length(btrim(approver_id)) > 0)))
);

CREATE TABLE pay.allowlist_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    group_kind text NOT NULL,
    asset_id text NOT NULL,
    address text NOT NULL,
    address_norm text NOT NULL,
    label text NOT NULL,
    state text DEFAULT 'active'::text NOT NULL,
    created_by text NOT NULL,
    change_id uuid,
    suspended_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    removed_at timestamp with time zone,
    CONSTRAINT allowlist_entries_group_ck CHECK ((group_kind = ANY (ARRAY['internal_wallet'::text, 'external_wallet'::text, 'contract'::text]))),
    CONSTRAINT allowlist_entries_state_ck CHECK ((state = ANY (ARRAY['active'::text, 'suspended'::text, 'removed'::text]))),
    CONSTRAINT allowlist_entries_text_ck CHECK (((length(btrim(address)) > 0) AND (length(btrim(label)) > 0) AND (length(btrim(asset_id)) > 0)))
);

CREATE TABLE pay.allowlist_events (
    seq bigint NOT NULL,
    user_id text NOT NULL,
    change_id uuid,
    entry_id uuid,
    kind text NOT NULL,
    actor_id text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT allowlist_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0))
);

CREATE SEQUENCE pay.allowlist_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.allowlist_events_seq_seq OWNED BY pay.allowlist_events.seq;

CREATE TABLE pay.allowlist_mode_events (
    seq bigint NOT NULL,
    user_id text NOT NULL,
    enabled boolean NOT NULL,
    set_by text NOT NULL,
    change_id uuid,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT allowlist_mode_set_by_ck CHECK ((length(btrim(set_by)) > 0))
);

CREATE SEQUENCE pay.allowlist_mode_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.allowlist_mode_events_seq_seq OWNED BY pay.allowlist_mode_events.seq;

CREATE TABLE pay.allowlist_onetime_policy_events (
    seq bigint NOT NULL,
    user_id text NOT NULL,
    enabled boolean NOT NULL,
    asset_id text NOT NULL,
    max_amount numeric(38,18) NOT NULL,
    set_by text NOT NULL,
    change_id uuid,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT allowlist_onetime_max_positive CHECK ((max_amount > (0)::numeric)),
    CONSTRAINT allowlist_onetime_text_ck CHECK (((length(btrim(asset_id)) > 0) AND (length(btrim(set_by)) > 0)))
);

CREATE SEQUENCE pay.allowlist_onetime_policy_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.allowlist_onetime_policy_events_seq_seq OWNED BY pay.allowlist_onetime_policy_events.seq;

CREATE TABLE pay.allowlist_quorum_events (
    seq bigint NOT NULL,
    user_id text NOT NULL,
    team_account_id uuid NOT NULL,
    required_approvals integer NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT allowlist_quorum_required_positive CHECK ((required_approvals >= 1)),
    CONSTRAINT allowlist_quorum_set_by_ck CHECK ((length(btrim(set_by)) > 0))
);

CREATE SEQUENCE pay.allowlist_quorum_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.allowlist_quorum_events_seq_seq OWNED BY pay.allowlist_quorum_events.seq;

CREATE TABLE pay.b2b_ramp_bank_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    line_id text NOT NULL,
    merchant_id uuid NOT NULL,
    amount numeric(38,18) NOT NULL,
    asset text NOT NULL,
    reference text NOT NULL,
    posted_at timestamp with time zone NOT NULL,
    source text DEFAULT 'bank_statement'::text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT b2b_ramp_bank_lines_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT b2b_ramp_bank_lines_asset_ck CHECK ((char_length(btrim(asset)) > 0)),
    CONSTRAINT b2b_ramp_bank_lines_line_id_ck CHECK ((char_length(btrim(line_id)) > 0)),
    CONSTRAINT b2b_ramp_bank_lines_reference_ck CHECK ((char_length(btrim(reference)) > 0)),
    CONSTRAINT b2b_ramp_bank_lines_source_ck CHECK ((source = 'bank_statement'::text))
);

CREATE TABLE pay.b2b_ramp_credits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bank_line_pk uuid NOT NULL,
    merchant_id uuid NOT NULL,
    amount numeric(38,18) NOT NULL,
    asset text NOT NULL,
    ledger_posted boolean DEFAULT false NOT NULL,
    admitted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT b2b_ramp_credits_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT b2b_ramp_credits_asset_ck CHECK ((char_length(btrim(asset)) > 0)),
    CONSTRAINT b2b_ramp_credits_not_a_ledger_post_ck CHECK ((ledger_posted = false))
);

CREATE TABLE pay.business_categories (
    key text NOT NULL,
    label text NOT NULL,
    class text NOT NULL,
    reserve_percent numeric(5,2),
    reserve_hold_days integer,
    extra_documents text[] DEFAULT '{}'::text[] NOT NULL,
    version integer NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text NOT NULL,
    approved_by text NOT NULL,
    CONSTRAINT business_categories_actor_not_blank CHECK ((length(btrim(updated_by)) > 0)),
    CONSTRAINT business_categories_approver_not_blank CHECK ((length(btrim(approved_by)) > 0)),
    CONSTRAINT business_categories_class_known CHECK ((class = ANY (ARRAY['standard'::text, 'permissionless'::text, 'restricted'::text, 'prohibited'::text]))),
    CONSTRAINT business_categories_documents_count CHECK ((cardinality(extra_documents) <= 20)),
    CONSTRAINT business_categories_hold_range CHECK (((reserve_hold_days IS NULL) OR ((reserve_hold_days >= 1) AND (reserve_hold_days <= 3650)))),
    CONSTRAINT business_categories_key_format CHECK ((key ~ '^[a-z][a-z0-9-]{1,62}$'::text)),
    CONSTRAINT business_categories_label_len CHECK (((length(btrim(label)) >= 2) AND (length(btrim(label)) <= 120))),
    CONSTRAINT business_categories_reserve_range CHECK (((reserve_percent IS NULL) OR ((reserve_percent > (0)::numeric) AND (reserve_percent <= (100)::numeric)))),
    CONSTRAINT business_categories_reserve_whole CHECK (((reserve_percent IS NULL) = (reserve_hold_days IS NULL))),
    CONSTRAINT business_categories_restricted_only CHECK (((class = 'restricted'::text) OR ((reserve_percent IS NULL) AND (cardinality(extra_documents) = 0)))),
    CONSTRAINT business_categories_two_people CHECK ((lower(updated_by) <> lower(approved_by))),
    CONSTRAINT business_categories_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.business_category_events (
    seq bigint NOT NULL,
    key text NOT NULL,
    actor_id text NOT NULL,
    approver_id text NOT NULL,
    before jsonb,
    after jsonb NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_category_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT business_category_events_approver_not_blank CHECK ((length(btrim(approver_id)) > 0)),
    CONSTRAINT business_category_events_reason_len CHECK (((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 500))),
    CONSTRAINT business_category_events_two_people CHECK ((lower(actor_id) <> lower(approver_id)))
);

CREATE SEQUENCE pay.business_category_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.business_category_events_seq_seq OWNED BY pay.business_category_events.seq;

CREATE TABLE pay.catalog_prices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    product_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_hash text NOT NULL,
    billing text NOT NULL,
    kind text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18),
    min_amount numeric(38,18),
    max_amount numeric(38,18),
    is_default boolean DEFAULT false NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    replaces_id uuid,
    CONSTRAINT catalog_prices_actor_not_blank CHECK ((length(btrim(created_by)) > 0)),
    CONSTRAINT catalog_prices_amounts_whole CHECK ((((kind = 'fixed'::text) AND (amount > (0)::numeric) AND (min_amount IS NULL) AND (max_amount IS NULL)) OR ((kind = 'customer_chosen'::text) AND (billing = 'one_time'::text) AND (amount IS NULL) AND (min_amount > (0)::numeric) AND (max_amount >= min_amount)))),
    CONSTRAINT catalog_prices_asset_format CHECK ((asset_id ~ '^[A-Z0-9]{1,16}$'::text)),
    CONSTRAINT catalog_prices_billing_known CHECK ((billing = ANY (ARRAY['one_time'::text, 'monthly'::text]))),
    CONSTRAINT catalog_prices_default_active CHECK (((NOT is_default) OR (status = 'active'::text))),
    CONSTRAINT catalog_prices_kind_known CHECK ((kind = ANY (ARRAY['fixed'::text, 'customer_chosen'::text]))),
    CONSTRAINT catalog_prices_request_hash_format CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT catalog_prices_status_known CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);

CREATE TABLE pay.catalog_product_images (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    content_type text NOT NULL,
    byte_size integer NOT NULL,
    sha256 text NOT NULL,
    bytes bytea NOT NULL,
    uploaded_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_product_images_actor_not_blank CHECK ((length(btrim(uploaded_by)) > 0)),
    CONSTRAINT catalog_product_images_sha256_format CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT catalog_product_images_size_matches CHECK ((octet_length(bytes) = byte_size)),
    CONSTRAINT catalog_product_images_size_positive CHECK ((byte_size > 0)),
    CONSTRAINT catalog_product_images_type_known CHECK ((content_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text])))
);

CREATE TABLE pay.catalog_product_imports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    mode text NOT NULL,
    file_sha256 text NOT NULL,
    row_count integer NOT NULL,
    product_ids uuid[] NOT NULL,
    imported_by text NOT NULL,
    imported_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_product_imports_actor_not_blank CHECK ((length(btrim(imported_by)) > 0)),
    CONSTRAINT catalog_product_imports_ids_match CHECK ((cardinality(product_ids) = row_count)),
    CONSTRAINT catalog_product_imports_mode_known CHECK ((mode = ANY (ARRAY['live'::text, 'test'::text]))),
    CONSTRAINT catalog_product_imports_rows_positive CHECK ((row_count > 0)),
    CONSTRAINT catalog_product_imports_sha256_format CHECK ((file_sha256 ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE pay.catalog_product_tombstones (
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_hash text NOT NULL,
    product_id uuid NOT NULL,
    deleted_by text NOT NULL,
    deleted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_product_tombstones_actor_not_blank CHECK ((length(btrim(deleted_by)) > 0)),
    CONSTRAINT catalog_product_tombstones_hash_format CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE pay.catalog_product_unavailable (
    product_id uuid NOT NULL,
    store_id uuid NOT NULL,
    channel text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_product_unavailable_actor_not_blank CHECK ((length(btrim(set_by)) > 0)),
    CONSTRAINT catalog_product_unavailable_channel_known CHECK ((channel = ANY (ARRAY['online'::text, 'in_person'::text, 'invoice'::text])))
);

CREATE TABLE pay.catalog_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    mode text NOT NULL,
    product_key text NOT NULL,
    request_id uuid NOT NULL,
    request_hash text NOT NULL,
    name text NOT NULL,
    type text NOT NULL,
    unit_label text,
    statement_descriptor text,
    event_starts_at timestamp with time zone,
    event_location text,
    image_id uuid,
    status text DEFAULT 'active'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    copied_from uuid,
    CONSTRAINT catalog_products_actor_not_blank CHECK ((length(btrim(created_by)) > 0)),
    CONSTRAINT catalog_products_descriptor_len CHECK (((statement_descriptor IS NULL) OR ((length(statement_descriptor) >= 5) AND (length(statement_descriptor) <= 22)))),
    CONSTRAINT catalog_products_event_whole CHECK ((((type = 'event'::text) = (event_starts_at IS NOT NULL)) AND ((type = 'event'::text) = (event_location IS NOT NULL)))),
    CONSTRAINT catalog_products_key_format CHECK ((product_key ~ '^[a-z0-9][a-z0-9_-]{2,63}$'::text)),
    CONSTRAINT catalog_products_location_len CHECK (((event_location IS NULL) OR ((length(btrim(event_location)) >= 1) AND (length(btrim(event_location)) <= 200)))),
    CONSTRAINT catalog_products_mode_known CHECK ((mode = ANY (ARRAY['live'::text, 'test'::text]))),
    CONSTRAINT catalog_products_name_len CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 250))),
    CONSTRAINT catalog_products_request_hash_format CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT catalog_products_status_known CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text]))),
    CONSTRAINT catalog_products_type_known CHECK ((type = ANY (ARRAY['physical'::text, 'digital'::text, 'service'::text, 'event'::text]))),
    CONSTRAINT catalog_products_unit_len CHECK (((unit_label IS NULL) OR ((length(btrim(unit_label)) >= 1) AND (length(btrim(unit_label)) <= 40)))),
    CONSTRAINT catalog_products_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.chain_watcher_cursors (
    watcher_id text NOT NULL,
    last_block text NOT NULL,
    last_tx_hash text NOT NULL,
    last_log_index integer NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE pay.chain_watcher_dead_letters (
    delivery_id text NOT NULL,
    watcher_id text NOT NULL,
    address text NOT NULL,
    tx_hash text NOT NULL,
    log_index integer NOT NULL,
    block_number text NOT NULL,
    attempts integer NOT NULL,
    last_status integer,
    last_error text,
    dead_lettered_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chain_watcher_dead_letters_attempts_check CHECK ((attempts >= 1))
);

CREATE TABLE pay.checkout_branding (
    merchant_id uuid NOT NULL,
    brand_color text NOT NULL,
    logo_type text,
    logo_bytes bytea,
    logo_sha256 text,
    version integer DEFAULT 1 NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT checkout_branding_actor_not_blank CHECK ((length(btrim(updated_by)) > 0)),
    CONSTRAINT checkout_branding_color_format CHECK ((brand_color ~ '^#[0-9a-f]{6}$'::text)),
    CONSTRAINT checkout_branding_logo_sha_format CHECK ((logo_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT checkout_branding_logo_type_known CHECK ((logo_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text]))),
    CONSTRAINT checkout_branding_logo_whole CHECK ((((logo_type IS NULL) AND (logo_bytes IS NULL) AND (logo_sha256 IS NULL)) OR ((logo_type IS NOT NULL) AND (logo_bytes IS NOT NULL) AND (logo_sha256 IS NOT NULL) AND (octet_length(logo_bytes) > 0)))),
    CONSTRAINT checkout_branding_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.checkout_branding_saves (
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_hash text NOT NULL,
    version integer NOT NULL,
    saved_by text NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT checkout_branding_saves_actor_not_blank CHECK ((length(btrim(saved_by)) > 0)),
    CONSTRAINT checkout_branding_saves_hash_format CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT checkout_branding_saves_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.checkout_method_saves (
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_hash text NOT NULL,
    version integer NOT NULL,
    saved_by text NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT checkout_method_saves_actor_not_blank CHECK ((length(btrim(saved_by)) > 0)),
    CONSTRAINT checkout_method_saves_hash_format CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT checkout_method_saves_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.checkout_methods (
    merchant_id uuid NOT NULL,
    methods jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT checkout_methods_actor_not_blank CHECK ((length(btrim(updated_by)) > 0)),
    CONSTRAINT checkout_methods_is_list CHECK (((jsonb_typeof(methods) = 'array'::text) AND (jsonb_array_length(methods) > 0))),
    CONSTRAINT checkout_methods_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.checkout_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    link_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    payment_id uuid,
    token_hash text NOT NULL,
    token_prefix text NOT NULL,
    amount numeric(38,18) NOT NULL,
    currency text NOT NULL,
    rail_adapter text NOT NULL,
    instruction jsonb DEFAULT '{}'::jsonb NOT NULL,
    status pay.checkout_session_status DEFAULT 'open'::pay.checkout_session_status NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT checkout_sessions_amount_positive CHECK ((amount > (0)::numeric))
);

CREATE TABLE pay.confirmation_override_approvals (
    seq bigint NOT NULL,
    request_id uuid NOT NULL,
    approver text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT confirmation_override_approver_ck CHECK ((length(btrim(approver)) > 0))
);

CREATE SEQUENCE pay.confirmation_override_approvals_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.confirmation_override_approvals_seq_seq OWNED BY pay.confirmation_override_approvals.seq;

CREATE TABLE pay.confirmation_override_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scope text NOT NULL,
    network_id text NOT NULL,
    withdrawal_id uuid,
    confirmations integer NOT NULL,
    default_at_request integer NOT NULL,
    reason text NOT NULL,
    requested_by text NOT NULL,
    expires_at timestamp with time zone,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT confirmation_override_count_ck CHECK (((confirmations >= 0) AND (default_at_request >= 0))),
    CONSTRAINT confirmation_override_expiry_ck CHECK (((confirmations >= default_at_request) OR (expires_at IS NOT NULL))),
    CONSTRAINT confirmation_override_scope_ck CHECK ((((scope = 'network'::text) AND (withdrawal_id IS NULL)) OR ((scope = 'transaction'::text) AND (withdrawal_id IS NOT NULL)))),
    CONSTRAINT confirmation_override_text_ck CHECK (((length(btrim(reason)) > 0) AND (length(btrim(requested_by)) > 0))),
    CONSTRAINT confirmation_override_zero_ck CHECK (((confirmations > 0) OR (scope = 'transaction'::text)))
);

CREATE TABLE pay.control_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    scope text NOT NULL,
    scope_id text NOT NULL,
    merchant_id uuid,
    kind text NOT NULL,
    outcome text NOT NULL,
    actor_id text NOT NULL,
    second_actor_id text,
    request_id uuid,
    reason text NOT NULL,
    before jsonb,
    after jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_audit_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT control_audit_reason_not_blank CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT control_audit_scope_known CHECK ((scope = ANY (ARRAY['merchant'::text, 'tier'::text, 'pricing'::text, 'approval'::text])))
);

CREATE SEQUENCE pay.control_audit_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.control_audit_seq_seq OWNED BY pay.control_audit.seq;

CREATE TABLE pay.control_beneficiaries (
    merchant_id uuid NOT NULL,
    period_key text NOT NULL,
    destination text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE pay.control_cap_events (
    event_key text NOT NULL,
    cap_kind text NOT NULL,
    merchant_id uuid NOT NULL,
    asset_code text NOT NULL,
    period_key text NOT NULL,
    amount numeric(60,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_cap_events_key_not_blank CHECK ((length(btrim(event_key)) > 0))
);

CREATE TABLE pay.control_cap_usage (
    merchant_id uuid NOT NULL,
    cap_kind text NOT NULL,
    asset_code text NOT NULL,
    period_key text NOT NULL,
    used numeric(60,18) DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_cap_usage_kind_known CHECK ((cap_kind = ANY (ARRAY['daily_intake'::text, 'monthly_intake'::text, 'daily_payout'::text, 'beneficiaries_per_day'::text]))),
    CONSTRAINT control_cap_usage_nonneg CHECK ((used >= (0)::numeric))
);

CREATE TABLE pay.control_changes (
    request_id uuid NOT NULL,
    seq bigint NOT NULL,
    scope text NOT NULL,
    scope_id text NOT NULL,
    merchant_id uuid,
    change jsonb NOT NULL,
    change_hash text NOT NULL,
    reason text NOT NULL,
    expected_version bigint NOT NULL,
    maker_id text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    checker_id text,
    checker_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT control_changes_maker_not_blank CHECK ((length(btrim(maker_id)) > 0)),
    CONSTRAINT control_changes_maker_not_checker CHECK (((checker_id IS NULL) OR (checker_id <> maker_id))),
    CONSTRAINT control_changes_reason_not_blank CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT control_changes_scope_known CHECK ((scope = ANY (ARRAY['merchant'::text, 'tier'::text, 'pricing'::text]))),
    CONSTRAINT control_changes_status_known CHECK ((status = ANY (ARRAY['pending'::text, 'applied'::text, 'rejected'::text, 'conflict'::text])))
);

CREATE SEQUENCE pay.control_changes_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.control_changes_seq_seq OWNED BY pay.control_changes.seq;

CREATE TABLE pay.control_limit_requests (
    request_id uuid NOT NULL,
    seq bigint NOT NULL,
    merchant_id uuid NOT NULL,
    caps jsonb NOT NULL,
    reason text NOT NULL,
    status text NOT NULL,
    requested_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    closed_by text,
    close_reason text,
    CONSTRAINT control_limit_requests_caps_array CHECK (((jsonb_typeof(caps) = 'array'::text) AND (jsonb_array_length(caps) > 0))),
    CONSTRAINT control_limit_requests_reason_bounds CHECK (((length(btrim(reason)) >= 3) AND (length(reason) <= 500))),
    CONSTRAINT control_limit_requests_requested_by_present CHECK (((requested_by IS NOT NULL) AND (length(btrim(requested_by)) > 0))),
    CONSTRAINT control_limit_requests_status_known CHECK ((status = ANY (ARRAY['pending'::text, 'withdrawn'::text, 'closed'::text]))),
    CONSTRAINT control_limit_requests_terminal_fields CHECK ((((status = 'pending'::text) AND (closed_at IS NULL) AND (closed_by IS NULL) AND (close_reason IS NULL)) OR ((status = ANY (ARRAY['withdrawn'::text, 'closed'::text])) AND (closed_at IS NOT NULL) AND (closed_by IS NOT NULL) AND (length(btrim(closed_by)) > 0) AND (close_reason IS NOT NULL) AND (length(btrim(close_reason)) >= 3) AND (length(close_reason) <= 500))))
);

CREATE SEQUENCE pay.control_limit_requests_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.control_limit_requests_seq_seq OWNED BY pay.control_limit_requests.seq;

CREATE TABLE pay.control_merchant_profiles (
    merchant_id uuid NOT NULL,
    tier_id text,
    archetype_id text,
    caps_override jsonb,
    reserve_override jsonb,
    version bigint DEFAULT 0 NOT NULL,
    updated_by text,
    updated_at timestamp with time zone,
    CONSTRAINT control_profiles_archetype_known CHECK (((archetype_id IS NULL) OR (archetype_id = ANY (ARRAY['psp'::text, 'broker'::text, 'gaming'::text, 'standard'::text])))),
    CONSTRAINT control_profiles_caps_array CHECK (((caps_override IS NULL) OR (jsonb_typeof(caps_override) = 'array'::text)))
);

CREATE TABLE pay.control_payout_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    merchant_id uuid NOT NULL,
    settlement_id uuid NOT NULL,
    asset_code text NOT NULL,
    amount numeric(60,18) NOT NULL,
    rail_id text NOT NULL,
    destination_kind text NOT NULL,
    destination_ref text NOT NULL,
    payload_hash text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    founder_required boolean NOT NULL,
    maker_user_id text NOT NULL,
    checker_user_id text,
    checker_reason text,
    checker_decided_at timestamp with time zone,
    founder_first_user_id text,
    founder_second_user_id text,
    void_reason text,
    consumed_attempt integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT control_approvals_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT control_approvals_approved_complete CHECK (((status <> ALL (ARRAY['approved'::text, 'consumed'::text])) OR ((checker_user_id IS NOT NULL) AND ((NOT founder_required) OR (founder_second_user_id IS NOT NULL))))),
    CONSTRAINT control_approvals_founders_distinct CHECK (((founder_second_user_id IS NULL) OR ((founder_first_user_id IS NOT NULL) AND (founder_second_user_id <> founder_first_user_id)))),
    CONSTRAINT control_approvals_hash_shape CHECK ((payload_hash ~ '^sha256:[a-f0-9]{64}$'::text)),
    CONSTRAINT control_approvals_maker_not_checker CHECK (((checker_user_id IS NULL) OR (checker_user_id <> maker_user_id))),
    CONSTRAINT control_approvals_status_known CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'voided'::text, 'expired'::text, 'consumed'::text])))
);

CREATE SEQUENCE pay.control_payout_approvals_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.control_payout_approvals_seq_seq OWNED BY pay.control_payout_approvals.seq;

CREATE TABLE pay.control_pricing_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    layer text NOT NULL,
    scope_id text NOT NULL,
    asset_code text NOT NULL,
    bands jsonb NOT NULL,
    spread_bps integer,
    rounding_beneficiary text NOT NULL,
    min_fee numeric(60,18),
    max_fee numeric(60,18),
    version bigint NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    superseded_at timestamp with time zone,
    CONSTRAINT control_pricing_asset_not_blank CHECK ((length(btrim(asset_code)) > 0)),
    CONSTRAINT control_pricing_bands_array CHECK (((jsonb_typeof(bands) = 'array'::text) AND (jsonb_array_length(bands) > 0))),
    CONSTRAINT control_pricing_layer_known CHECK ((layer = ANY (ARRAY['global'::text, 'tier'::text, 'merchant'::text]))),
    CONSTRAINT control_pricing_max_fee_nonneg CHECK (((max_fee IS NULL) OR (max_fee >= (0)::numeric))),
    CONSTRAINT control_pricing_min_fee_nonneg CHECK (((min_fee IS NULL) OR (min_fee >= (0)::numeric))),
    CONSTRAINT control_pricing_min_le_max CHECK (((min_fee IS NULL) OR (max_fee IS NULL) OR (min_fee <= max_fee))),
    CONSTRAINT control_pricing_rounding_known CHECK ((rounding_beneficiary = ANY (ARRAY['platform'::text, 'merchant'::text]))),
    CONSTRAINT control_pricing_scope_matches_layer CHECK (((layer = 'global'::text) = (scope_id = ''::text))),
    CONSTRAINT control_pricing_spread_range CHECK (((spread_bps IS NULL) OR ((spread_bps >= 0) AND (spread_bps <= 10000))))
);

CREATE TABLE pay.control_pricing_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subject_kind text NOT NULL,
    subject_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    asset_code text NOT NULL,
    applied_layer text NOT NULL,
    rule_id uuid NOT NULL,
    rule_chain jsonb NOT NULL,
    base_amount numeric(60,18) NOT NULL,
    monthly_volume_before numeric(60,18) NOT NULL,
    band_from numeric(60,18) NOT NULL,
    fee_bps integer NOT NULL,
    flat_fee numeric(60,18),
    spread_bps integer,
    rounding_beneficiary text NOT NULL,
    rounding_mode text NOT NULL,
    bps_fee numeric(60,18) NOT NULL,
    fee_before_clamp numeric(60,18) NOT NULL,
    fee numeric(60,18) NOT NULL,
    spread numeric(60,18),
    booked_fee numeric(60,18),
    reserve_bps integer,
    reserve_hold_days integer,
    reserve_amount numeric(60,18),
    reserve_release_at timestamp with time zone,
    reserve_ledger_status text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT control_snapshots_reserve_status CHECK (((reserve_ledger_status IS NULL) OR (reserve_ledger_status = ANY (ARRAY['unwired'::text, 'booked'::text])))),
    CONSTRAINT control_snapshots_rounding_mode CHECK ((rounding_mode = ANY (ARRAY['ceil'::text, 'floor'::text]))),
    CONSTRAINT control_snapshots_subject_known CHECK ((subject_kind = ANY (ARRAY['payment'::text, 'settlement'::text])))
);

CREATE TABLE pay.control_tiers (
    id text NOT NULL,
    name text NOT NULL,
    archetype text NOT NULL,
    caps jsonb NOT NULL,
    reserve_bps integer,
    reserve_hold_days integer,
    approval_thresholds jsonb NOT NULL,
    founder_thresholds jsonb NOT NULL,
    approval_ttl_seconds integer NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    updated_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    merchant_visible boolean DEFAULT false NOT NULL,
    payout_fee jsonb,
    CONSTRAINT control_tiers_approval_array CHECK ((jsonb_typeof(approval_thresholds) = 'array'::text)),
    CONSTRAINT control_tiers_archetype_known CHECK ((archetype = ANY (ARRAY['psp'::text, 'broker'::text, 'gaming'::text, 'standard'::text]))),
    CONSTRAINT control_tiers_caps_array CHECK ((jsonb_typeof(caps) = 'array'::text)),
    CONSTRAINT control_tiers_founder_array CHECK ((jsonb_typeof(founder_thresholds) = 'array'::text)),
    CONSTRAINT control_tiers_id_slug CHECK ((id ~ '^[a-z][a-z0-9_-]{1,31}$'::text)),
    CONSTRAINT control_tiers_name_not_blank CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT control_tiers_payout_fee_known CHECK (((payout_fee IS NULL) OR (payout_fee = '{"kind": "not_charged"}'::jsonb))),
    CONSTRAINT control_tiers_reserve_bps_range CHECK (((reserve_bps IS NULL) OR ((reserve_bps >= 0) AND (reserve_bps <= 10000)))),
    CONSTRAINT control_tiers_reserve_days_range CHECK (((reserve_hold_days IS NULL) OR ((reserve_hold_days >= 0) AND (reserve_hold_days <= 365)))),
    CONSTRAINT control_tiers_reserve_pair CHECK (((reserve_bps IS NULL) = (reserve_hold_days IS NULL))),
    CONSTRAINT control_tiers_ttl_positive CHECK ((approval_ttl_seconds > 0))
);

CREATE TABLE pay.conversion_audit (
    id uuid NOT NULL,
    conversion_id uuid,
    action text NOT NULL,
    actor_id text NOT NULL,
    approver_id text,
    detail jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT conversion_audit_action CHECK ((length(btrim(action)) > 0)),
    CONSTRAINT conversion_audit_actor CHECK ((length(btrim(actor_id)) > 0))
);

CREATE TABLE pay.conversion_late_fill_acks (
    request_id uuid NOT NULL,
    audit_id uuid NOT NULL,
    conversion_id uuid NOT NULL,
    change_hash text NOT NULL,
    settlement text NOT NULL,
    reason text NOT NULL,
    proposed_by text NOT NULL,
    status text NOT NULL,
    confirmed_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT conversion_late_fill_ack_actor CHECK ((length(btrim(proposed_by)) > 0)),
    CONSTRAINT conversion_late_fill_ack_hash CHECK ((change_hash ~ '^sha256:[0-9a-f]{64}$'::text)),
    CONSTRAINT conversion_late_fill_ack_reason CHECK (((length(btrim(reason)) > 0) AND (length(reason) <= 500))),
    CONSTRAINT conversion_late_fill_ack_settlement CHECK (((length(btrim(settlement)) > 0) AND (length(settlement) <= 500))),
    CONSTRAINT conversion_late_fill_ack_status CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'rejected'::text])))
);

CREATE TABLE pay.conversion_late_fill_books (
    request_id uuid NOT NULL,
    audit_id uuid NOT NULL,
    conversion_id uuid NOT NULL,
    change_hash text NOT NULL,
    reason text NOT NULL,
    evidence jsonb NOT NULL,
    proposed_by text NOT NULL,
    status text NOT NULL,
    funding text,
    confirmed_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT conversion_late_fill_book_actor CHECK ((length(btrim(proposed_by)) > 0)),
    CONSTRAINT conversion_late_fill_book_evidence CHECK ((jsonb_typeof(evidence) = 'object'::text)),
    CONSTRAINT conversion_late_fill_book_funding CHECK (((funding IS NULL) OR (funding = ANY (ARRAY['merchant'::text, 'inventory'::text])))),
    CONSTRAINT conversion_late_fill_book_hash CHECK ((change_hash ~ '^sha256:[0-9a-f]{64}$'::text)),
    CONSTRAINT conversion_late_fill_book_reason CHECK (((length(btrim(reason)) > 0) AND (length(reason) <= 500))),
    CONSTRAINT conversion_late_fill_book_status CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'rejected'::text])))
);

CREATE TABLE pay.conversion_orders (
    id uuid NOT NULL,
    request_id uuid NOT NULL,
    quote_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    settlement_id uuid NOT NULL,
    attempt integer NOT NULL,
    client_order_id text NOT NULL,
    venue_id text NOT NULL,
    symbol text NOT NULL,
    status text NOT NULL,
    from_asset text NOT NULL,
    to_asset text NOT NULL,
    from_amount numeric(60,18) NOT NULL,
    filled_from_amount numeric(60,18) DEFAULT 0 NOT NULL,
    filled_to_amount numeric(60,18) DEFAULT 0 NOT NULL,
    fee_amount numeric(60,18) NOT NULL,
    spread_amount numeric(60,18) NOT NULL,
    minimum_output numeric(60,18) NOT NULL,
    failure_code text,
    venue_order_id text,
    placing_at timestamp with time zone,
    last_checked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    late_fill_check_count integer DEFAULT 0 NOT NULL,
    late_fill_next_check_at timestamp with time zone,
    late_fill_check_final_at timestamp with time zone,
    CONSTRAINT conversion_orders_amounts CHECK (((from_amount > (0)::numeric) AND (filled_from_amount >= (0)::numeric) AND (filled_to_amount >= (0)::numeric) AND (fee_amount >= (0)::numeric) AND (spread_amount >= (0)::numeric) AND (minimum_output > (0)::numeric) AND (filled_from_amount <= from_amount))),
    CONSTRAINT conversion_orders_attempt CHECK ((attempt >= 1)),
    CONSTRAINT conversion_orders_client_id CHECK (((length(btrim(client_order_id)) > 0) AND (length(client_order_id) <= 36))),
    CONSTRAINT conversion_orders_late_fill_checks CHECK ((late_fill_check_count >= 0)),
    CONSTRAINT conversion_orders_pair CHECK (((from_asset = 'USD'::text) AND (to_asset = 'USDT'::text))),
    CONSTRAINT conversion_orders_status CHECK ((status = ANY (ARRAY['intent_committed'::text, 'placing'::text, 'placed'::text, 'partially_filled'::text, 'filled'::text, 'failed'::text, 'reversed'::text, 'expired'::text])))
);

CREATE TABLE pay.conversion_quotes (
    id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    settlement_id uuid NOT NULL,
    from_asset text NOT NULL,
    to_asset text NOT NULL,
    from_amount numeric(60,18) NOT NULL,
    rate numeric(60,18) NOT NULL,
    fee_amount numeric(60,18) NOT NULL,
    spread_amount numeric(60,18) NOT NULL,
    minimum_output numeric(60,18) NOT NULL,
    expected_output numeric(60,18) NOT NULL,
    gross_output numeric(60,18) NOT NULL,
    commission_rate numeric(60,18) NOT NULL,
    venue_id text NOT NULL,
    symbol text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT conversion_quotes_amounts CHECK (((from_amount > (0)::numeric) AND (rate > (0)::numeric) AND (fee_amount >= (0)::numeric) AND (spread_amount >= (0)::numeric) AND (minimum_output > (0)::numeric) AND (expected_output > (0)::numeric) AND (gross_output > (0)::numeric) AND (commission_rate >= (0)::numeric) AND (commission_rate < (1)::numeric))),
    CONSTRAINT conversion_quotes_pair CHECK (((from_asset = 'USD'::text) AND (to_asset = 'USDT'::text)))
);

CREATE TABLE pay.conversion_resolve_proposals (
    request_id uuid NOT NULL,
    conversion_id uuid NOT NULL,
    change_hash text NOT NULL,
    reason text NOT NULL,
    proposed_by text NOT NULL,
    status text NOT NULL,
    venue_lookup text NOT NULL,
    venue_lookup_at timestamp with time zone NOT NULL,
    confirmed_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT conversion_resolve_hash CHECK ((change_hash ~ '^sha256:[0-9a-f]{64}$'::text)),
    CONSTRAINT conversion_resolve_lookup CHECK ((venue_lookup = ANY (ARRAY['absent'::text, 'present'::text]))),
    CONSTRAINT conversion_resolve_reason CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT conversion_resolve_status CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'rejected'::text])))
);

CREATE TABLE pay.crypto_broadcasts (
    idempotency_key text NOT NULL,
    tx_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    signed_raw text
);

CREATE TABLE pay.crypto_deposit_addresses (
    chain_id integer NOT NULL,
    payment_id text NOT NULL,
    asset_id text NOT NULL,
    address text,
    derivation_index bigint,
    derivation_path text,
    status text NOT NULL,
    origin text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT crypto_deposit_addresses_asset_id_ck CHECK ((length(btrim(asset_id)) > 0)),
    CONSTRAINT crypto_deposit_addresses_chain_id_pos CHECK ((chain_id > 0)),
    CONSTRAINT crypto_deposit_addresses_origin_ck CHECK ((origin = ANY (ARRAY['derived'::text, 'imported'::text, 'unverifiable'::text]))),
    CONSTRAINT crypto_deposit_addresses_payment_id_ck CHECK ((length(btrim(payment_id)) > 0)),
    CONSTRAINT crypto_deposit_addresses_state_ck CHECK ((((status = 'assigned'::text) AND (origin = ANY (ARRAY['derived'::text, 'imported'::text])) AND (address IS NOT NULL) AND (length(btrim(address)) > 0) AND (derivation_index IS NOT NULL) AND (derivation_index >= 0) AND (derivation_path IS NOT NULL) AND (length(btrim(derivation_path)) > 0)) OR ((status = 'unavailable'::text) AND (origin = 'unverifiable'::text) AND (derivation_index IS NULL) AND (derivation_path IS NULL) AND ((address IS NULL) OR (length(btrim(address)) > 0))))),
    CONSTRAINT crypto_deposit_addresses_status_ck CHECK ((status = ANY (ARRAY['assigned'::text, 'unavailable'::text])))
);

CREATE TABLE pay.crypto_deposit_scans (
    chain_id integer NOT NULL,
    address text NOT NULL,
    scanned_from bigint NOT NULL,
    scanned_from_time timestamp with time zone NOT NULL,
    scanned_to bigint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT crypto_deposit_scans_lowercase_ck CHECK ((address = lower(address))),
    CONSTRAINT crypto_deposit_scans_range_ck CHECK (((scanned_from >= 0) AND (scanned_to >= scanned_from)))
);

CREATE TABLE pay.crypto_inbound_transfers (
    chain_id integer NOT NULL,
    address text NOT NULL,
    tx_hash text NOT NULL,
    log_index integer NOT NULL,
    from_address text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    block_number bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT crypto_inbound_transfers_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT crypto_inbound_transfers_lowercase_ck CHECK (((address = lower(address)) AND (tx_hash = lower(tx_hash)))),
    CONSTRAINT crypto_inbound_transfers_position_ck CHECK (((block_number >= 0) AND (log_index >= 0)))
);

CREATE TABLE pay.custody_approver_events (
    seq bigint NOT NULL,
    user_id text NOT NULL,
    label text NOT NULL,
    role text NOT NULL,
    active boolean NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_approver_role_ck CHECK ((role = ANY (ARRAY['founder'::text, 'keyless'::text]))),
    CONSTRAINT custody_approver_text_ck CHECK (((length(btrim(user_id)) > 0) AND (length(btrim(label)) > 0) AND (length(btrim(set_by)) > 0)))
);

CREATE SEQUENCE pay.custody_approver_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_approver_events_seq_seq OWNED BY pay.custody_approver_events.seq;

CREATE TABLE pay.custody_deposit_address_freezes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    network_id text NOT NULL,
    address text NOT NULL,
    reason text NOT NULL,
    frozen_by text NOT NULL,
    frozen_at timestamp with time zone DEFAULT now() NOT NULL,
    unfrozen_by text,
    unfreeze_approver text,
    unfreeze_reason text,
    unfrozen_at timestamp with time zone,
    CONSTRAINT custody_deposit_address_freezes_address_ck CHECK (((address = lower(address)) AND ((length(address) >= 1) AND (length(address) <= 256)))),
    CONSTRAINT custody_deposit_address_freezes_reason_ck CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500))),
    CONSTRAINT custody_deposit_address_freezes_unfreeze_ck CHECK ((((unfrozen_at IS NULL) AND (unfrozen_by IS NULL) AND (unfreeze_approver IS NULL) AND (unfreeze_reason IS NULL)) OR ((unfrozen_at IS NOT NULL) AND (unfrozen_by IS NOT NULL) AND (unfreeze_approver IS NOT NULL) AND ((length(btrim(unfreeze_reason)) >= 1) AND (length(btrim(unfreeze_reason)) <= 500)) AND (lower(unfreeze_approver) <> lower(unfrozen_by)))))
);

CREATE TABLE pay.custody_deposit_addresses (
    user_id text NOT NULL,
    asset_id text NOT NULL,
    network_id text NOT NULL,
    address text NOT NULL,
    memo text,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    address_index integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone,
    CONSTRAINT custody_deposit_addresses_address_ck CHECK ((((length(address) >= 1) AND (length(address) <= 256)) AND (address !~ '\s'::text))),
    CONSTRAINT custody_deposit_addresses_index_ck CHECK ((((address_index >= 0) AND (address_index <= 9999)) AND ((address_index = 0) = (expires_at IS NULL)))),
    CONSTRAINT custody_deposit_addresses_memo_ck CHECK (((memo IS NULL) OR ((length(btrim(memo)) >= 1) AND (length(btrim(memo)) <= 128))))
);

CREATE TABLE pay.custody_deposit_reorgs (
    network_id text NOT NULL,
    address text NOT NULL,
    tx_hash text NOT NULL,
    output_index integer NOT NULL,
    reported_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_deposit_reorgs_ck CHECK (((output_index >= 0) AND (address = lower(address)) AND (tx_hash = lower(tx_hash)) AND (network_id ~ '^[A-Za-z0-9_-]{1,32}$'::text)))
);

CREATE TABLE pay.custody_deposit_setting_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    asset_id text NOT NULL,
    network_id text NOT NULL,
    action text NOT NULL,
    actor_id text NOT NULL,
    approver_id text,
    dual_control boolean NOT NULL,
    before jsonb,
    after jsonb NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_deposit_setting_events_action_ck CHECK ((action = ANY (ARRAY['create'::text, 'update'::text]))),
    CONSTRAINT custody_deposit_setting_events_actor_ck CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT custody_deposit_setting_events_create_ck CHECK (((action = 'create'::text) = (before IS NULL))),
    CONSTRAINT custody_deposit_setting_events_dual_ck CHECK (((NOT dual_control) OR ((approver_id IS NOT NULL) AND (length(btrim(approver_id)) > 0) AND (lower(approver_id) <> lower(actor_id))))),
    CONSTRAINT custody_deposit_setting_events_reason_ck CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE pay.custody_deposit_setting_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_deposit_setting_events_seq_seq OWNED BY pay.custody_deposit_setting_events.seq;

CREATE TABLE pay.custody_deposit_settings (
    asset_id text NOT NULL,
    network_id text NOT NULL,
    label text NOT NULL,
    minimum_deposit text NOT NULL,
    estimated_arrival_minutes integer NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    halt_note text,
    unsupported_cases text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT custody_deposit_settings_arrival_ck CHECK ((estimated_arrival_minutes >= 1)),
    CONSTRAINT custody_deposit_settings_halt_note_ck CHECK (((halt_note IS NULL) OR ((length(btrim(halt_note)) >= 1) AND (length(btrim(halt_note)) <= 280)))),
    CONSTRAINT custody_deposit_settings_ids_ck CHECK (((asset_id ~ '^[A-Za-z0-9]{1,16}$'::text) AND (network_id ~ '^[A-Za-z0-9_-]{1,32}$'::text))),
    CONSTRAINT custody_deposit_settings_label_ck CHECK (((length(btrim(label)) >= 1) AND (length(btrim(label)) <= 64))),
    CONSTRAINT custody_deposit_settings_minimum_ck CHECK (((minimum_deposit ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'::text) AND ((minimum_deposit)::numeric > (0)::numeric))),
    CONSTRAINT custody_deposit_settings_set_by_ck CHECK ((length(btrim(set_by)) > 0)),
    CONSTRAINT custody_deposit_settings_unsupported_cases_ck CHECK (pay.deposit_unsupported_cases_ok(unsupported_cases))
);

CREATE TABLE pay.custody_deposit_travel_rule (
    deposit_id uuid NOT NULL,
    user_id text NOT NULL,
    rule_seq bigint NOT NULL,
    threshold numeric(38,18) NOT NULL,
    required_fields jsonb NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    wallet_type text,
    declaration_key_id text,
    declaration_iv bytea,
    declaration_auth_tag bytea,
    declaration_ciphertext bytea,
    declared_at timestamp with time zone,
    CONSTRAINT custody_deposit_travel_rule_declared_ck CHECK ((((declared_at IS NULL) AND (wallet_type IS NULL) AND (declaration_key_id IS NULL) AND (declaration_iv IS NULL) AND (declaration_auth_tag IS NULL) AND (declaration_ciphertext IS NULL)) OR ((declared_at IS NOT NULL) AND (wallet_type IS NOT NULL) AND (declaration_key_id IS NOT NULL) AND (declaration_iv IS NOT NULL) AND (declaration_auth_tag IS NOT NULL) AND (declaration_ciphertext IS NOT NULL)))),
    CONSTRAINT custody_deposit_travel_rule_wallet_ck CHECK (((wallet_type IS NULL) OR (wallet_type = ANY (ARRAY['exchange'::text, 'self_hosted'::text]))))
);

CREATE TABLE pay.custody_deposit_travel_rule_events (
    seq bigint NOT NULL,
    deposit_id uuid NOT NULL,
    state text NOT NULL,
    source text NOT NULL,
    actor text NOT NULL,
    reason text,
    wait_deadline timestamp with time zone,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_deposit_travel_rule_events_reason_ck CHECK (((reason IS NULL) OR ((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))),
    CONSTRAINT custody_deposit_travel_rule_events_source_ck CHECK ((source = ANY (ARRAY['system'::text, 'customer'::text, 'operator'::text]))),
    CONSTRAINT custody_deposit_travel_rule_events_state_ck CHECK ((state = ANY (ARRAY['awaiting_declaration'::text, 'under_review'::text, 'counterparty_pending'::text, 'blocking_time_expired'::text, 'released'::text]))),
    CONSTRAINT custody_deposit_travel_rule_events_wait_ck CHECK (((state = 'counterparty_pending'::text) = (wait_deadline IS NOT NULL)))
);

CREATE SEQUENCE pay.custody_deposit_travel_rule_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_deposit_travel_rule_events_seq_seq OWNED BY pay.custody_deposit_travel_rule_events.seq;

CREATE TABLE pay.custody_deposits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    network_id text NOT NULL,
    address text NOT NULL,
    tx_hash text NOT NULL,
    output_index integer NOT NULL,
    amount text NOT NULL,
    confirmations integer DEFAULT 0 NOT NULL,
    confirmations_required integer,
    minimum_deposit text,
    status text DEFAULT 'detected'::text NOT NULL,
    reason text,
    ledger_tx_id text,
    detected_at timestamp with time zone DEFAULT now() NOT NULL,
    credit_started_at timestamp with time zone,
    credited_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    credit_notified_at timestamp with time zone,
    reversal_started_at timestamp with time zone,
    reversal_ledger_tx_id text,
    reversed_at timestamp with time zone,
    reversal_attempted_at timestamp with time zone,
    CONSTRAINT custody_deposits_amount_ck CHECK (((amount ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'::text) AND ((amount)::numeric > (0)::numeric))),
    CONSTRAINT custody_deposits_credited_ck CHECK ((((credited_at IS NULL) = (ledger_tx_id IS NULL)) AND ((status <> 'credited'::text) OR (credited_at IS NOT NULL)) AND ((credited_at IS NULL) OR (status = ANY (ARRAY['credited'::text, 'reversed'::text, 'needs_review'::text]))))),
    CONSTRAINT custody_deposits_ids_ck CHECK (((asset_id ~ '^[A-Za-z0-9]{1,16}$'::text) AND (network_id ~ '^[A-Za-z0-9_-]{1,32}$'::text))),
    CONSTRAINT custody_deposits_index_ck CHECK (((output_index >= 0) AND (confirmations >= 0))),
    CONSTRAINT custody_deposits_on_hold_ck CHECK (((status <> 'on_hold'::text) OR ((reason = 'address_frozen'::text) AND (credited_at IS NULL) AND (credit_started_at IS NULL)))),
    CONSTRAINT custody_deposits_reason_ck CHECK (((reason IS NULL) OR (reason = ANY (ARRAY['below_minimum'::text, 'amount_mismatch'::text, 'unknown_asset'::text, 'minimum_unset'::text, 'confirmations_unset'::text, 'address_expired'::text, 'chain_reorg'::text, 'reversal_unfunded'::text, 'address_frozen'::text, 'travel_rule_unset'::text, 'travel_rule_declaration'::text, 'travel_rule_review'::text, 'travel_rule_counterparty'::text, 'travel_rule_expired'::text])))),
    CONSTRAINT custody_deposits_required_ck CHECK (((confirmations_required IS NULL) OR (confirmations_required >= 1))),
    CONSTRAINT custody_deposits_reversed_ck CHECK ((((reversed_at IS NULL) = (reversal_ledger_tx_id IS NULL)) AND ((reversed_at IS NULL) OR ((status = 'reversed'::text) AND (credited_at IS NOT NULL))) AND ((reversal_started_at IS NULL) OR (credited_at IS NOT NULL)))),
    CONSTRAINT custody_deposits_status_ck CHECK ((status = ANY (ARRAY['detected'::text, 'confirming'::text, 'credited'::text, 'below_minimum'::text, 'held_for_screening'::text, 'held_for_release'::text, 'on_hold'::text, 'held_travel_rule'::text, 'rejected'::text, 'reversed'::text, 'needs_review'::text]))),
    CONSTRAINT custody_deposits_travel_rule_ck CHECK (((status <> 'held_travel_rule'::text) OR ((reason = ANY (ARRAY['travel_rule_declaration'::text, 'travel_rule_review'::text, 'travel_rule_counterparty'::text, 'travel_rule_expired'::text])) AND (credited_at IS NULL) AND (credit_started_at IS NULL))))
);

CREATE TABLE pay.custody_entities (
    entity_id text NOT NULL,
    display_name text NOT NULL,
    ownership text NOT NULL,
    environment text NOT NULL,
    customer_ref text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by text NOT NULL,
    CONSTRAINT custody_entities_created_by_not_blank CHECK ((length(btrim(created_by)) > 0)),
    CONSTRAINT custody_entities_customer_ref_ck CHECK ((((ownership = 'customer_attributed'::text) AND (customer_ref IS NOT NULL) AND (length(btrim(customer_ref)) > 0)) OR ((ownership = 'entity_owned'::text) AND (customer_ref IS NULL)))),
    CONSTRAINT custody_entities_environment_known CHECK ((environment = ANY (ARRAY['sandbox'::text, 'testnet'::text, 'mainnet'::text]))),
    CONSTRAINT custody_entities_id_shape CHECK (((entity_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND (length(entity_id) <= 64))),
    CONSTRAINT custody_entities_name_not_blank CHECK ((length(btrim(display_name)) > 0)),
    CONSTRAINT custody_entities_ownership_known CHECK ((ownership = ANY (ARRAY['entity_owned'::text, 'customer_attributed'::text])))
);

CREATE TABLE pay.custody_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    subject_kind text NOT NULL,
    subject_id text NOT NULL,
    action text NOT NULL,
    actor_id text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_events_action_known CHECK ((action = ANY (ARRAY['create'::text, 'rename'::text, 'hide'::text, 'unhide'::text]))),
    CONSTRAINT custody_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT custody_events_kind_known CHECK ((subject_kind = ANY (ARRAY['entity'::text, 'vault'::text, 'wallet'::text])))
);

CREATE SEQUENCE pay.custody_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_events_seq_seq OWNED BY pay.custody_events.seq;

CREATE TABLE pay.custody_lifecycle_timeout_events (
    seq bigint NOT NULL,
    state text NOT NULL,
    seconds integer NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_lifecycle_timeout_seconds_ck CHECK ((seconds > 0)),
    CONSTRAINT custody_lifecycle_timeout_text_ck CHECK (((length(btrim(reason)) > 0) AND (length(btrim(set_by)) > 0) AND (length(btrim(state)) > 0)))
);

CREATE SEQUENCE pay.custody_lifecycle_timeout_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_lifecycle_timeout_events_seq_seq OWNED BY pay.custody_lifecycle_timeout_events.seq;

CREATE TABLE pay.custody_policy_versions (
    version integer NOT NULL,
    rules jsonb NOT NULL,
    status text NOT NULL,
    edited_by text NOT NULL,
    edited_at timestamp with time zone DEFAULT now() NOT NULL,
    published_by text,
    published_at timestamp with time zone,
    approval_task_id uuid,
    approved_by text[],
    note text NOT NULL,
    CONSTRAINT custody_policy_versions_published_ck CHECK ((((status = 'draft'::text) AND (published_by IS NULL) AND (published_at IS NULL) AND (approval_task_id IS NULL) AND (approved_by IS NULL)) OR ((status <> 'draft'::text) AND (published_by IS NOT NULL) AND (published_at IS NOT NULL) AND (approval_task_id IS NOT NULL) AND (cardinality(approved_by) > 0) AND (NOT (published_by = ANY (approved_by)))))),
    CONSTRAINT custody_policy_versions_rules_ck CHECK ((jsonb_typeof(rules) = 'array'::text)),
    CONSTRAINT custody_policy_versions_status_ck CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'superseded'::text]))),
    CONSTRAINT custody_policy_versions_text_ck CHECK (((length(btrim(edited_by)) > 0) AND (length(btrim(note)) > 0))),
    CONSTRAINT custody_policy_versions_version_ck CHECK ((version > 0))
);

CREATE TABLE pay.custody_reverse_approvals (
    seq bigint NOT NULL,
    request_id uuid NOT NULL,
    approver text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_reverse_approver_ck CHECK ((length(btrim(approver)) > 0))
);

CREATE SEQUENCE pay.custody_reverse_approvals_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_reverse_approvals_seq_seq OWNED BY pay.custody_reverse_approvals.seq;

CREATE TABLE pay.custody_reverse_outcomes (
    request_id uuid NOT NULL,
    executed_by text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_reverse_outcome_by_ck CHECK ((length(btrim(executed_by)) > 0))
);

CREATE TABLE pay.custody_reverse_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    withdrawal_id uuid NOT NULL,
    action_id uuid NOT NULL,
    attempt integer NOT NULL,
    evidence_tx_hash text NOT NULL,
    evidence_nonce bigint NOT NULL,
    reason text NOT NULL,
    requested_by text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_reverse_nonce_ck CHECK ((evidence_nonce >= 0)),
    CONSTRAINT custody_reverse_text_ck CHECK (((length(btrim(evidence_tx_hash)) > 0) AND (length(btrim(reason)) > 0) AND (length(btrim(requested_by)) > 0)))
);

CREATE TABLE pay.custody_stuck_threshold_events (
    seq bigint NOT NULL,
    network_id text NOT NULL,
    seconds integer NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_stuck_threshold_seconds_ck CHECK ((seconds > 0)),
    CONSTRAINT custody_stuck_threshold_text_ck CHECK (((length(btrim(network_id)) > 0) AND (length(btrim(reason)) > 0) AND (length(btrim(set_by)) > 0)))
);

CREATE SEQUENCE pay.custody_stuck_threshold_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_stuck_threshold_events_seq_seq OWNED BY pay.custody_stuck_threshold_events.seq;

CREATE TABLE pay.custody_sweep_policy_events (
    seq bigint NOT NULL,
    network_id text NOT NULL,
    asset_id text NOT NULL,
    trigger text NOT NULL,
    threshold_amount numeric(38,18),
    threshold_count integer,
    schedule_minutes integer,
    treasury_address text NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    approval_task_id uuid NOT NULL,
    approved_by text[] NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_sweep_policy_amount_ck CHECK (((threshold_amount IS NULL) OR (threshold_amount > (0)::numeric))),
    CONSTRAINT custody_sweep_policy_dual_ck CHECK (((cardinality(approved_by) > 0) AND (NOT (set_by = ANY (approved_by))))),
    CONSTRAINT custody_sweep_policy_text_ck CHECK (((length(btrim(network_id)) > 0) AND (length(btrim(asset_id)) > 0) AND (length(btrim(treasury_address)) > 0) AND (treasury_address !~ '\s'::text) AND (length(btrim(reason)) > 0) AND (length(btrim(set_by)) > 0))),
    CONSTRAINT custody_sweep_policy_trigger_ck CHECK ((((trigger = 'immediate'::text) AND (threshold_amount IS NULL) AND (threshold_count IS NULL) AND (schedule_minutes IS NULL)) OR ((trigger = 'amount'::text) AND (threshold_amount IS NOT NULL) AND (threshold_count IS NULL) AND (schedule_minutes IS NULL)) OR ((trigger = 'count'::text) AND (threshold_count >= 1) AND (threshold_amount IS NULL) AND (schedule_minutes IS NULL)) OR ((trigger = 'schedule'::text) AND (schedule_minutes >= 1) AND (threshold_amount IS NULL) AND (threshold_count IS NULL))))
);

CREATE SEQUENCE pay.custody_sweep_policy_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_sweep_policy_events_seq_seq OWNED BY pay.custody_sweep_policy_events.seq;

CREATE TABLE pay.custody_sweeps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    deposit_id uuid NOT NULL,
    tier text NOT NULL,
    intent_no integer DEFAULT 1 NOT NULL,
    network_id text NOT NULL,
    asset_id text NOT NULL,
    from_address text NOT NULL,
    to_address text NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    tx_hash text,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    created_by text NOT NULL,
    last_executed_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_sweeps_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT custody_sweeps_intent_ck CHECK ((intent_no >= 1)),
    CONSTRAINT custody_sweeps_key_ck CHECK ((idempotency_key = (((('sweep:'::text || (deposit_id)::text) || ':'::text) || tier) ||
CASE
    WHEN (intent_no = 1) THEN ''::text
    ELSE (':'::text || (intent_no)::text)
END))),
    CONSTRAINT custody_sweeps_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'broadcasting'::text, 'unknown'::text, 'failed'::text, 'canceled'::text, 'broadcast'::text]))),
    CONSTRAINT custody_sweeps_tier_ck CHECK ((tier = 'treasury'::text)),
    CONSTRAINT custody_sweeps_tx_ck CHECK (((status = 'broadcast'::text) = (tx_hash IS NOT NULL)))
);

CREATE TABLE pay.custody_task_decisions (
    task_id uuid NOT NULL,
    approver_id text NOT NULL,
    decision text NOT NULL,
    payload_hash text NOT NULL,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_task_decisions_ck CHECK (((decision = ANY (ARRAY['approve'::text, 'reject'::text])) AND (length(btrim(approver_id)) > 0)))
);

CREATE TABLE pay.custody_task_events (
    seq bigint NOT NULL,
    task_id uuid NOT NULL,
    kind text NOT NULL,
    actor_id text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_task_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0))
);

CREATE SEQUENCE pay.custody_task_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_task_events_seq_seq OWNED BY pay.custody_task_events.seq;

CREATE TABLE pay.custody_task_quorum_events (
    seq bigint NOT NULL,
    kind text NOT NULL,
    required_approvals integer NOT NULL,
    expiry_seconds integer NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_task_quorum_expiry_positive CHECK ((expiry_seconds > 0)),
    CONSTRAINT custody_task_quorum_kind_ck CHECK ((kind = ANY (ARRAY['custody_transaction'::text, 'config'::text]))),
    CONSTRAINT custody_task_quorum_required_positive CHECK ((required_approvals >= 1)),
    CONSTRAINT custody_task_quorum_set_by_ck CHECK ((length(btrim(set_by)) > 0))
);

CREATE SEQUENCE pay.custody_task_quorum_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_task_quorum_events_seq_seq OWNED BY pay.custody_task_quorum_events.seq;

CREATE TABLE pay.custody_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_ref text NOT NULL,
    kind text NOT NULL,
    scope text,
    title text NOT NULL,
    payload jsonb NOT NULL,
    payload_hash text NOT NULL,
    initiator text NOT NULL,
    required_approvals integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    failure_code text,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    executed_at timestamp with time zone,
    CONSTRAINT custody_tasks_kind_ck CHECK ((kind = ANY (ARRAY['custody_transaction'::text, 'config'::text]))),
    CONSTRAINT custody_tasks_required_positive CHECK ((required_approvals >= 1)),
    CONSTRAINT custody_tasks_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'canceled'::text, 'expired'::text, 'failed'::text, 'executed'::text]))),
    CONSTRAINT custody_tasks_text_ck CHECK (((length(btrim(client_ref)) > 0) AND (length(btrim(initiator)) > 0) AND (length(btrim(title)) > 0)))
);

CREATE TABLE pay.custody_tx_action_outcomes (
    seq bigint NOT NULL,
    action_id uuid NOT NULL,
    outcome text NOT NULL,
    tx_hash text,
    failure_code text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_tx_action_outcome_ck CHECK ((outcome = ANY (ARRAY['submitted'::text, 'failed'::text, 'replaced'::text, 'dropped'::text, 'original_mined'::text]))),
    CONSTRAINT custody_tx_action_outcome_failure_ck CHECK (((outcome = 'failed'::text) = (failure_code IS NOT NULL))),
    CONSTRAINT custody_tx_action_outcome_hash_ck CHECK ((((outcome = ANY (ARRAY['submitted'::text, 'replaced'::text])) AND (tx_hash IS NOT NULL)) OR (outcome <> ALL (ARRAY['submitted'::text, 'replaced'::text]))))
);

CREATE SEQUENCE pay.custody_tx_action_outcomes_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_tx_action_outcomes_seq_seq OWNED BY pay.custody_tx_action_outcomes.seq;

CREATE TABLE pay.custody_tx_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action_key text NOT NULL,
    kind text NOT NULL,
    withdrawal_id uuid NOT NULL,
    withdrawal_attempt integer NOT NULL,
    original_tx_hash text NOT NULL,
    nonce bigint NOT NULL,
    max_fee numeric(38,18),
    max_fee_unit text,
    reason text NOT NULL,
    requested_by text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_tx_actions_fee_ck CHECK ((((max_fee IS NULL) = (max_fee_unit IS NULL)) AND ((max_fee IS NULL) OR (max_fee > (0)::numeric)))),
    CONSTRAINT custody_tx_actions_kind_ck CHECK ((kind = ANY (ARRAY['boost'::text, 'replace'::text, 'drop'::text]))),
    CONSTRAINT custody_tx_actions_nonce_ck CHECK (((nonce >= 0) AND (withdrawal_attempt >= 0))),
    CONSTRAINT custody_tx_actions_text_ck CHECK (((length(btrim(action_key)) > 0) AND (length(btrim(original_tx_hash)) > 0) AND (length(btrim(reason)) > 0) AND (length(btrim(requested_by)) > 0)))
);

CREATE TABLE pay.custody_tx_notes (
    seq bigint NOT NULL,
    withdrawal_id uuid NOT NULL,
    note text NOT NULL,
    author text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_tx_notes_text_ck CHECK (((length(btrim(note)) > 0) AND (length(note) <= 2000) AND (length(btrim(author)) > 0)))
);

CREATE SEQUENCE pay.custody_tx_notes_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.custody_tx_notes_seq_seq OWNED BY pay.custody_tx_notes.seq;

CREATE TABLE pay.custody_tx_wallet_links (
    withdrawal_id uuid NOT NULL,
    attempt integer NOT NULL,
    wallet_id uuid NOT NULL,
    nonce bigint,
    linked_by text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT custody_tx_wallet_links_by_ck CHECK ((length(btrim(linked_by)) > 0)),
    CONSTRAINT custody_tx_wallet_links_nonce_ck CHECK (((attempt >= 0) AND ((nonce IS NULL) OR (nonce >= 0))))
);

CREATE TABLE pay.custody_vaults (
    vault_id uuid DEFAULT gen_random_uuid() NOT NULL,
    entity_id text NOT NULL,
    client_ref text NOT NULL,
    name text NOT NULL,
    hidden boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text NOT NULL,
    CONSTRAINT custody_vaults_actor_not_blank CHECK (((length(btrim(created_by)) > 0) AND (length(btrim(updated_by)) > 0))),
    CONSTRAINT custody_vaults_client_ref_shape CHECK ((client_ref ~ '^[A-Za-z0-9:_.-]{1,128}$'::text)),
    CONSTRAINT custody_vaults_name_not_blank CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT custody_vaults_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.custody_wallets (
    wallet_id uuid DEFAULT gen_random_uuid() NOT NULL,
    vault_id uuid NOT NULL,
    network_id text NOT NULL,
    asset_code text NOT NULL,
    address text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by text NOT NULL,
    CONSTRAINT custody_wallets_address_not_blank CHECK (((address IS NULL) OR (length(btrim(address)) > 0))),
    CONSTRAINT custody_wallets_asset_shape CHECK ((asset_code ~ '^[A-Z0-9]{1,16}$'::text)),
    CONSTRAINT custody_wallets_created_by_not_blank CHECK ((length(btrim(created_by)) > 0))
);

CREATE TABLE pay.deposits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    rail text NOT NULL,
    rail_ref text NOT NULL,
    credited_by text NOT NULL,
    status pay.deposit_status DEFAULT 'pending'::pay.deposit_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT deposits_amount_positive_ck CHECK ((amount > (0)::numeric))
);

CREATE TABLE pay.dispute_case_rail_events (
    rail_event_id text NOT NULL,
    dispute_id text NOT NULL,
    outcome text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dispute_case_rail_events_id_ck CHECK (((char_length(btrim(rail_event_id)) >= 1) AND (char_length(btrim(rail_event_id)) <= 300))),
    CONSTRAINT dispute_case_rail_events_outcome_ck CHECK ((outcome = ANY (ARRAY['won'::text, 'lost'::text, 'closed'::text])))
);

CREATE TABLE pay.dispute_cases (
    dispute_id text NOT NULL,
    payment_id text NOT NULL,
    merchant_id uuid NOT NULL,
    amount text NOT NULL,
    asset_id text NOT NULL,
    reason_code text,
    status text NOT NULL,
    opened_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    contested_at timestamp with time zone,
    closed_at timestamp with time zone,
    payment_marked_disputed boolean NOT NULL,
    ledger_wire text NOT NULL,
    ledger_tx_id text,
    ledger_refuse jsonb,
    CONSTRAINT dispute_cases_amount_ck CHECK ((amount ~ '^[0-9]+(\.[0-9]{1,18})?$'::text)),
    CONSTRAINT dispute_cases_asset_ck CHECK (((char_length(btrim(asset_id)) >= 1) AND (char_length(btrim(asset_id)) <= 32))),
    CONSTRAINT dispute_cases_id_ck CHECK (((char_length(btrim(dispute_id)) >= 1) AND (char_length(btrim(dispute_id)) <= 500))),
    CONSTRAINT dispute_cases_payment_ck CHECK (((char_length(btrim(payment_id)) >= 1) AND (char_length(btrim(payment_id)) <= 80))),
    CONSTRAINT dispute_cases_reason_ck CHECK (((reason_code IS NULL) OR ((char_length(btrim(reason_code)) >= 1) AND (char_length(btrim(reason_code)) <= 200)))),
    CONSTRAINT dispute_cases_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'contested'::text, 'accepted'::text, 'won'::text, 'lost'::text]))),
    CONSTRAINT dispute_cases_wire_ck CHECK ((((ledger_wire = 'posted'::text) AND (ledger_tx_id IS NOT NULL) AND (char_length(btrim(ledger_tx_id)) > 0) AND (ledger_refuse IS NULL)) OR ((ledger_wire = 'refused'::text) AND (ledger_tx_id IS NULL))))
);

CREATE TABLE pay.dispute_response_deadlines (
    merchant_id uuid NOT NULL,
    dispute_id text NOT NULL,
    response_due_at timestamp with time zone,
    rail_event_id text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dispute_response_deadlines_dispute_ck CHECK ((char_length(btrim(dispute_id)) > 0)),
    CONSTRAINT dispute_response_deadlines_event_ck CHECK ((char_length(btrim(rail_event_id)) > 0))
);

CREATE TABLE pay.fraud_review_cases (
    id text NOT NULL,
    merchant_id text NOT NULL,
    payment_ref text,
    amount numeric(38,18) NOT NULL,
    asset_id text NOT NULL,
    status text NOT NULL,
    reason text NOT NULL,
    reasons jsonb NOT NULL,
    source text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    claimed_by text,
    claimed_at timestamp with time zone,
    decided_by text,
    decided_at timestamp with time zone,
    resolution_note text,
    CONSTRAINT fraud_review_cases_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT fraud_review_cases_asset_ck CHECK ((length(btrim(asset_id)) > 0)),
    CONSTRAINT fraud_review_cases_created_by_ck CHECK ((length(btrim(created_by)) > 0)),
    CONSTRAINT fraud_review_cases_decided_ck CHECK ((((status = ANY (ARRAY['open'::text, 'claimed'::text])) AND (decided_by IS NULL) AND (decided_at IS NULL)) OR ((status = ANY (ARRAY['allowed'::text, 'declined'::text])) AND (decided_by IS NOT NULL) AND (decided_at IS NOT NULL)))),
    CONSTRAINT fraud_review_cases_payment_ref_ck CHECK (((payment_ref IS NULL) OR (length(btrim(payment_ref)) > 0))),
    CONSTRAINT fraud_review_cases_reason_ck CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT fraud_review_cases_reasons_ck CHECK ((jsonb_typeof(reasons) = 'array'::text)),
    CONSTRAINT fraud_review_cases_source_ck CHECK ((source = ANY (ARRAY['screening.review'::text, 'control.captured_over_cap'::text, 'fraud.review'::text]))),
    CONSTRAINT fraud_review_cases_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'claimed'::text, 'allowed'::text, 'declined'::text])))
);

CREATE TABLE pay.fraud_review_decisions (
    decision_id bigint NOT NULL,
    case_id text NOT NULL,
    effect text NOT NULL,
    actor_id text NOT NULL,
    note text,
    decided_at timestamp with time zone NOT NULL,
    CONSTRAINT fraud_review_decisions_actor_ck CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT fraud_review_decisions_effect_ck CHECK ((effect = ANY (ARRAY['enqueue'::text, 'claim'::text, 'allow'::text, 'decline'::text])))
);

CREATE SEQUENCE pay.fraud_review_decisions_decision_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.fraud_review_decisions_decision_id_seq OWNED BY pay.fraud_review_decisions.decision_id;

CREATE TABLE pay.gas_policy_events (
    seq bigint NOT NULL,
    network_id text NOT NULL,
    fee_payer text NOT NULL,
    gas_threshold numeric(38,18) NOT NULL,
    gas_cap numeric(38,18) NOT NULL,
    max_gas_price numeric(38,18) NOT NULL,
    auto_top_up boolean NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT gas_policy_amounts_positive CHECK (((gas_threshold > (0)::numeric) AND (gas_cap > (0)::numeric) AND (max_gas_price > (0)::numeric))),
    CONSTRAINT gas_policy_payer_ck CHECK ((fee_payer = ANY (ARRAY['self'::text, 'station'::text, 'relay'::text]))),
    CONSTRAINT gas_policy_text_ck CHECK (((length(btrim(network_id)) > 0) AND (length(btrim(reason)) > 0) AND (length(btrim(set_by)) > 0)))
);

CREATE SEQUENCE pay.gas_policy_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.gas_policy_events_seq_seq OWNED BY pay.gas_policy_events.seq;

CREATE TABLE pay.gas_refuels (
    seq bigint NOT NULL,
    refuel_ref text NOT NULL,
    network_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    tx_ref text NOT NULL,
    reason text NOT NULL,
    recorded_by text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT gas_refuels_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT gas_refuels_text_ck CHECK (((length(btrim(refuel_ref)) > 0) AND (length(btrim(network_id)) > 0) AND (length(btrim(tx_ref)) > 0) AND (length(btrim(reason)) > 0) AND (length(btrim(recorded_by)) > 0)))
);

CREATE SEQUENCE pay.gas_refuels_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.gas_refuels_seq_seq OWNED BY pay.gas_refuels.seq;

CREATE TABLE pay.halt_autotrip_counted (
    event_key text NOT NULL,
    counted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT halt_autotrip_counted_event_key_check CHECK ((length(btrim(event_key)) > 0))
);

CREATE TABLE pay.halt_autotrip_window (
    singleton text NOT NULL,
    failures bigint,
    effective_at timestamp with time zone,
    disarmed_at timestamp with time zone,
    rail_failures bigint,
    rail_effective_at timestamp with time zone,
    rail_disarmed_at timestamp with time zone,
    CONSTRAINT halt_autotrip_window_check CHECK ((((failures IS NULL) AND (effective_at IS NULL)) OR ((failures IS NOT NULL) AND (effective_at IS NOT NULL) AND (disarmed_at IS NULL)))),
    CONSTRAINT halt_autotrip_window_check1 CHECK ((((rail_failures IS NULL) AND (rail_effective_at IS NULL)) OR ((rail_failures IS NOT NULL) AND (rail_effective_at IS NOT NULL) AND (rail_disarmed_at IS NULL)))),
    CONSTRAINT halt_autotrip_window_failures_check CHECK (((failures IS NULL) OR (failures >= 1))),
    CONSTRAINT halt_autotrip_window_rail_failures_check CHECK (((rail_failures IS NULL) OR (rail_failures >= 1))),
    CONSTRAINT halt_autotrip_window_singleton_check CHECK ((singleton = 'autotrip'::text))
);

CREATE TABLE pay.halt_clear_requests (
    request_id uuid NOT NULL,
    scope text NOT NULL,
    target text NOT NULL,
    expected_version bigint NOT NULL,
    reason text NOT NULL,
    requested_by_user_id uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    CONSTRAINT halt_clear_requests_expected_version_check CHECK ((expected_version >= 0)),
    CONSTRAINT halt_clear_requests_reason_check CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT halt_clear_requests_scope_check CHECK ((scope = ANY (ARRAY['intake'::text, 'conversion'::text, 'payout'::text, 'settlement'::text]))),
    CONSTRAINT halt_clear_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'applied'::text])))
);

CREATE TABLE pay.halt_events (
    id bigint NOT NULL,
    scope text NOT NULL,
    target text NOT NULL,
    halted boolean NOT NULL,
    reason text NOT NULL,
    source text NOT NULL,
    actor_user_id uuid,
    confirmed_by_user_id uuid,
    request_id uuid,
    version bigint NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT halt_events_check CHECK (((source <> 'operator'::text) OR (actor_user_id IS NOT NULL))),
    CONSTRAINT halt_events_check1 CHECK (((confirmed_by_user_id IS NULL) OR ((actor_user_id IS NOT NULL) AND (confirmed_by_user_id <> actor_user_id)))),
    CONSTRAINT halt_events_reason_check CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT halt_events_scope_check CHECK ((scope = ANY (ARRAY['intake'::text, 'conversion'::text, 'payout'::text, 'settlement'::text]))),
    CONSTRAINT halt_events_source_check CHECK ((source = ANY (ARRAY['operator'::text, 'auto_trip'::text]))),
    CONSTRAINT halt_events_version_check CHECK ((version >= 1))
);

CREATE SEQUENCE pay.halt_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.halt_events_id_seq OWNED BY pay.halt_events.id;

CREATE TABLE pay.halt_failure_streaks (
    scope text NOT NULL,
    target text NOT NULL,
    source_key text NOT NULL,
    consecutive_failures bigint NOT NULL,
    last_failure_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT halt_failure_streaks_consecutive_failures_check CHECK ((consecutive_failures >= 0)),
    CONSTRAINT halt_failure_streaks_scope_check CHECK ((scope = ANY (ARRAY['intake'::text, 'conversion'::text, 'payout'::text, 'settlement'::text]))),
    CONSTRAINT halt_failure_streaks_source_key_check CHECK ((length(btrim(source_key)) > 0))
);

CREATE TABLE pay.halts (
    scope text NOT NULL,
    target text NOT NULL,
    halted boolean NOT NULL,
    reason text,
    source text NOT NULL,
    actor_user_id uuid,
    version bigint NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT halts_check CHECK (((source <> 'operator'::text) OR (actor_user_id IS NOT NULL))),
    CONSTRAINT halts_reason_check CHECK (((reason IS NOT NULL) AND (length(btrim(reason)) > 0))),
    CONSTRAINT halts_scope_check CHECK ((scope = ANY (ARRAY['intake'::text, 'conversion'::text, 'payout'::text, 'settlement'::text]))),
    CONSTRAINT halts_source_check CHECK ((source = ANY (ARRAY['operator'::text, 'auto_trip'::text]))),
    CONSTRAINT halts_version_check CHECK ((version >= 1)),
    CONSTRAINT pay_halts_target_kind_check CHECK (((target = 'global'::text) OR (target ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) OR (target ~ '^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) OR (target ~ '^rail:[a-z0-9][a-z0-9._-]{0,63}$'::text)))
);

CREATE TABLE pay.kyb_application_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    application_id uuid NOT NULL,
    kind text NOT NULL,
    section text,
    version integer,
    actor_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    entity_type text,
    country text,
    CONSTRAINT kyb_application_events_kind_known CHECK ((kind = ANY (ARRAY['started'::text, 'section_saved'::text, 'restarted'::text, 'submitted'::text, 'type_changed'::text]))),
    CONSTRAINT kyb_application_events_type_change_named CHECK (((kind = 'type_changed'::text) = ((entity_type IS NOT NULL) AND (country IS NOT NULL))))
);

CREATE SEQUENCE pay.kyb_application_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.kyb_application_events_seq_seq OWNED BY pay.kyb_application_events.seq;

CREATE TABLE pay.kyb_application_sections (
    application_id uuid NOT NULL,
    section text NOT NULL,
    version integer NOT NULL,
    complete boolean NOT NULL,
    data jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyb_application_sections_data_check CHECK ((jsonb_typeof(data) = 'object'::text)),
    CONSTRAINT kyb_application_sections_section_known CHECK ((section = ANY (ARRAY['company_details'::text, 'people'::text, 'owners'::text, 'documents'::text, 'questionnaires'::text]))),
    CONSTRAINT kyb_application_sections_version_check CHECK ((version >= 1))
);

CREATE TABLE pay.kyb_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    entity_type text NOT NULL,
    country text NOT NULL,
    required_sections text[] NOT NULL,
    state text DEFAULT 'draft'::text NOT NULL,
    kyb_ref text,
    submitted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    documents_after_seq bigint DEFAULT 0 NOT NULL,
    CONSTRAINT kyb_applications_country_format CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT kyb_applications_documents_after_seq_ck CHECK ((documents_after_seq >= 0)),
    CONSTRAINT kyb_applications_required_sections_known CHECK (((cardinality(required_sections) >= 1) AND (required_sections <@ ARRAY['company_details'::text, 'people'::text, 'owners'::text, 'documents'::text, 'questionnaires'::text]))),
    CONSTRAINT kyb_applications_state_known CHECK ((state = ANY (ARRAY['draft'::text, 'submitted'::text]))),
    CONSTRAINT kyb_applications_submitted_has_ref CHECK (((state = 'submitted'::text) = ((kyb_ref IS NOT NULL) AND (submitted_at IS NOT NULL))))
);

CREATE TABLE pay.kyb_document_reads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    actor_id text NOT NULL,
    actor_scope text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyb_document_reads_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT kyb_document_reads_scope_ck CHECK ((actor_scope = 'admin:compliance'::text))
);

CREATE TABLE pay.kyb_document_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    application_id uuid NOT NULL,
    verdict text NOT NULL,
    reason text,
    actor_id text NOT NULL,
    actor_scope text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyb_document_reviews_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT kyb_document_reviews_reason_len CHECK (((reason IS NULL) OR ((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 1000)))),
    CONSTRAINT kyb_document_reviews_reason_only_when_rejected CHECK (((verdict = 'rejected'::text) = (reason IS NOT NULL))),
    CONSTRAINT kyb_document_reviews_scope_ck CHECK ((actor_scope = 'admin:compliance'::text)),
    CONSTRAINT kyb_document_reviews_verdict_ck CHECK ((verdict = ANY (ARRAY['accepted'::text, 'rejected'::text])))
);

CREATE TABLE pay.kyb_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    application_id uuid NOT NULL,
    document_key text NOT NULL,
    content_type text NOT NULL,
    byte_length integer NOT NULL,
    sha256 text NOT NULL,
    ciphertext bytea NOT NULL,
    nonce bytea NOT NULL,
    state text DEFAULT 'provided'::text NOT NULL,
    rejection_reason text,
    uploaded_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyb_documents_byte_length_check CHECK ((byte_length >= 1)),
    CONSTRAINT kyb_documents_key_format CHECK ((document_key ~ '^[a-z][a-z0-9_]{1,63}$'::text)),
    CONSTRAINT kyb_documents_nonce_len CHECK ((octet_length(nonce) = 12)),
    CONSTRAINT kyb_documents_reason_only_when_rejected CHECK (((state = 'rejected'::text) = (rejection_reason IS NOT NULL))),
    CONSTRAINT kyb_documents_sha256_format CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT kyb_documents_state_known CHECK ((state = ANY (ARRAY['provided'::text, 'accepted'::text, 'rejected'::text])))
);

CREATE SEQUENCE pay.kyb_documents_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.kyb_documents_seq_seq OWNED BY pay.kyb_documents.seq;

CREATE TABLE pay.kyb_entity_types (
    entity_type text NOT NULL,
    document_keys text[] DEFAULT '{}'::text[] NOT NULL,
    people_roles text[] DEFAULT '{}'::text[] NOT NULL,
    questionnaire_keys text[] DEFAULT '{}'::text[] NOT NULL,
    countries text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyb_entity_types_countries_format CHECK (((cardinality(countries) >= 1) AND pay.kyb_all_match(countries, '^[A-Z]{2}$'::text))),
    CONSTRAINT kyb_entity_types_document_keys_format CHECK (pay.kyb_all_match(document_keys, '^[a-z][a-z0-9_]{1,63}$'::text)),
    CONSTRAINT kyb_entity_types_people_roles_format CHECK (pay.kyb_all_match(people_roles, '^[a-z][a-z0-9_]{1,63}$'::text)),
    CONSTRAINT kyb_entity_types_questionnaire_keys_format CHECK (pay.kyb_all_match(questionnaire_keys, '^[a-z][a-z0-9_]{1,63}$'::text)),
    CONSTRAINT kyb_entity_types_requirements_published CHECK ((((cardinality(document_keys) + cardinality(people_roles)) + cardinality(questionnaire_keys)) >= 1)),
    CONSTRAINT kyb_entity_types_type_known CHECK ((entity_type = ANY (ARRAY['private_company'::text, 'listed_company'::text, 'financial_institution'::text, 'fund'::text, 'trust'::text, 'non_profit'::text, 'government_owned'::text, 'family_office'::text, 'partnership'::text, 'sole_proprietorship'::text])))
);

CREATE TABLE pay.kyb_information_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    request_key text NOT NULL,
    text text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    state text DEFAULT 'open'::text NOT NULL,
    closed_by text,
    closed_at timestamp with time zone,
    close_note text,
    CONSTRAINT kyb_information_requests_close_note_len CHECK (((close_note IS NULL) OR ((length(btrim(close_note)) >= 3) AND (length(btrim(close_note)) <= 1000)))),
    CONSTRAINT kyb_information_requests_closed_has_who CHECK (((state = 'closed'::text) = ((closed_by IS NOT NULL) AND (closed_at IS NOT NULL) AND (close_note IS NOT NULL)))),
    CONSTRAINT kyb_information_requests_creator_not_blank CHECK ((length(btrim(created_by)) > 0)),
    CONSTRAINT kyb_information_requests_due_after_created CHECK ((due_at > created_at)),
    CONSTRAINT kyb_information_requests_key_format CHECK ((request_key ~ '^[A-Za-z0-9:._-]{8,128}$'::text)),
    CONSTRAINT kyb_information_requests_state_known CHECK ((state = ANY (ARRAY['open'::text, 'answered'::text, 'closed'::text]))),
    CONSTRAINT kyb_information_requests_text_len CHECK (((length(btrim(text)) >= 3) AND (length(btrim(text)) <= 2000)))
);

CREATE TABLE pay.kyb_request_answers (
    request_id uuid NOT NULL,
    note text,
    file_id uuid,
    content_type text,
    byte_length integer,
    sha256 text,
    ciphertext bytea,
    nonce bytea,
    answered_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyb_request_answers_actor_not_blank CHECK ((length(btrim(answered_by)) > 0)),
    CONSTRAINT kyb_request_answers_bytes_positive CHECK (((byte_length IS NULL) OR (byte_length > 0))),
    CONSTRAINT kyb_request_answers_file_whole CHECK ((((file_id IS NULL) = (content_type IS NULL)) AND ((file_id IS NULL) = (byte_length IS NULL)) AND ((file_id IS NULL) = (sha256 IS NULL)) AND ((file_id IS NULL) = (ciphertext IS NULL)) AND ((file_id IS NULL) = (nonce IS NULL)))),
    CONSTRAINT kyb_request_answers_not_empty CHECK (((note IS NOT NULL) OR (file_id IS NOT NULL))),
    CONSTRAINT kyb_request_answers_note_len CHECK (((note IS NULL) OR ((length(btrim(note)) >= 1) AND (length(btrim(note)) <= 2000)))),
    CONSTRAINT kyb_request_answers_sha_format CHECK (((sha256 IS NULL) OR (sha256 ~ '^[0-9a-f]{64}$'::text)))
);

CREATE TABLE pay.kyb_request_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    kind text NOT NULL,
    actor_id text NOT NULL,
    actor_scope text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyb_request_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT kyb_request_events_kind_known CHECK ((kind = ANY (ARRAY['created'::text, 'answered'::text, 'file_refused'::text, 'closed'::text, 'file_read'::text]))),
    CONSTRAINT kyb_request_events_scope_ck CHECK ((actor_scope = ANY (ARRAY['admin:compliance'::text, 'pay:onboard'::text])))
);

CREATE TABLE pay.kyb_upload_rules (
    singleton boolean DEFAULT true NOT NULL,
    max_bytes integer NOT NULL,
    content_types text[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyb_upload_rules_content_types_set CHECK ((cardinality(content_types) >= 1)),
    CONSTRAINT kyb_upload_rules_max_bytes_fits_transport CHECK ((max_bytes <= 716800)),
    CONSTRAINT kyb_upload_rules_max_bytes_positive CHECK ((max_bytes >= 1)),
    CONSTRAINT kyb_upload_rules_singleton CHECK (singleton)
);

CREATE TABLE pay.link_overpayments (
    payment_id uuid NOT NULL,
    link_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    reason text NOT NULL,
    uses_before integer NOT NULL,
    max_uses integer,
    amount numeric(38,18) NOT NULL,
    currency text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT link_overpayments_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT link_overpayments_reason CHECK ((reason = ANY (ARRAY['invoice_void'::text, 'invoice_paid'::text, 'link_inactive'::text, 'link_used_up'::text, 'invoice_link_expired'::text]))),
    CONSTRAINT link_overpayments_status CHECK ((status = 'open'::text)),
    CONSTRAINT link_overpayments_uses_before CHECK ((uses_before >= 0))
);

CREATE TABLE pay.merchant_categories (
    merchant_id uuid NOT NULL,
    category_key text NOT NULL,
    table_version bigint NOT NULL,
    chosen_by text NOT NULL,
    chosen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_categories_actor_not_blank CHECK ((length(btrim(chosen_by)) > 0)),
    CONSTRAINT merchant_categories_version_positive CHECK ((table_version >= 1))
);

CREATE TABLE pay.merchant_category_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    category_key text NOT NULL,
    table_version bigint NOT NULL,
    actor_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_category_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0))
);

CREATE TABLE pay.merchant_customer_email_settings (
    merchant_id uuid NOT NULL,
    receipts boolean,
    refunds boolean,
    invoices boolean,
    updated_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_customer_email_settings_actor_not_blank CHECK ((length(btrim(updated_by)) > 0))
);

CREATE TABLE pay.merchant_dispute_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    dispute_id text NOT NULL,
    kind text NOT NULL,
    file_name text NOT NULL,
    content_type text NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 text NOT NULL,
    note text,
    added_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_dispute_evidence_by_not_blank CHECK ((length(btrim(added_by)) > 0)),
    CONSTRAINT merchant_dispute_evidence_dispute_not_blank CHECK ((length(btrim(dispute_id)) > 0)),
    CONSTRAINT merchant_dispute_evidence_file_not_blank CHECK ((length(btrim(file_name)) > 0)),
    CONSTRAINT merchant_dispute_evidence_kind_ck CHECK ((kind = ANY (ARRAY['receipt'::text, 'shipping_proof'::text, 'customer_communication'::text, 'terms_accepted'::text, 'identity_check'::text, 'other'::text]))),
    CONSTRAINT merchant_dispute_evidence_sha_ck CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT merchant_dispute_evidence_size_ck CHECK ((size_bytes >= 0))
);

CREATE TABLE pay.merchant_dispute_evidence_content (
    evidence_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    content bytea NOT NULL,
    CONSTRAINT merchant_dispute_evidence_content_size_ck CHECK (((octet_length(content) >= 1) AND (octet_length(content) <= 1048576)))
);

CREATE TABLE pay.merchant_dispute_responses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    dispute_id text NOT NULL,
    request_id uuid NOT NULL,
    action text NOT NULL,
    note text,
    resulting_status text NOT NULL,
    evidence_count integer DEFAULT 0 NOT NULL,
    responded_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_dispute_responses_action_ck CHECK ((action = ANY (ARRAY['contest'::text, 'accept_liability'::text]))),
    CONSTRAINT merchant_dispute_responses_by_not_blank CHECK ((length(btrim(responded_by)) > 0)),
    CONSTRAINT merchant_dispute_responses_dispute_not_blank CHECK ((length(btrim(dispute_id)) > 0))
);

CREATE TABLE pay.merchant_export_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    requested_by text NOT NULL,
    kind text NOT NULL,
    filters jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    failure_code text,
    file_name text,
    content_type text,
    content text,
    size_bytes bigint,
    row_count integer,
    sha256 text,
    as_of timestamp with time zone,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    generated_at timestamp with time zone,
    columns jsonb,
    CONSTRAINT merchant_export_jobs_by_not_blank CHECK ((length(btrim(requested_by)) > 0)),
    CONSTRAINT merchant_export_jobs_kind_ck CHECK ((kind = ANY (ARRAY['payments'::text, 'settlements'::text, 'payouts'::text, 'refunds'::text, 'ledger_statement'::text, 'disputes'::text, 'fees'::text]))),
    CONSTRAINT merchant_export_jobs_ready_has_file_ck CHECK (((status <> 'ready'::text) OR ((content IS NOT NULL) AND (row_count IS NOT NULL)))),
    CONSTRAINT merchant_export_jobs_status_ck CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'ready'::text, 'failed'::text, 'expired'::text])))
);

CREATE TABLE pay.merchant_invoice_actions (
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    action text NOT NULL,
    fingerprint text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_invoice_actions_action_ck CHECK ((action = ANY (ARRAY['create'::text, 'send'::text, 'void'::text, 'mark_paid'::text, 'reissue_link'::text, 'duplicate'::text]))),
    CONSTRAINT merchant_invoice_actions_fingerprint_ck CHECK ((fingerprint ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE pay.merchant_invoice_lines (
    invoice_id uuid NOT NULL,
    line_no integer NOT NULL,
    description text NOT NULL,
    quantity numeric(38,18) NOT NULL,
    unit_amount numeric(38,18) NOT NULL,
    line_amount numeric(38,18) NOT NULL,
    kind text DEFAULT 'charge'::text NOT NULL,
    CONSTRAINT merchant_invoice_lines_description_ck CHECK (((char_length(btrim(description)) >= 1) AND (char_length(btrim(description)) <= 500))),
    CONSTRAINT merchant_invoice_lines_kind_ck CHECK ((kind = ANY (ARRAY['charge'::text, 'credit'::text]))),
    CONSTRAINT merchant_invoice_lines_no_ck CHECK (((line_no >= 1) AND (line_no <= 40))),
    CONSTRAINT merchant_invoice_lines_quantity_ck CHECK ((quantity > (0)::numeric)),
    CONSTRAINT merchant_invoice_lines_sign_ck CHECK ((((kind = 'charge'::text) AND (unit_amount >= (0)::numeric) AND (line_amount >= (0)::numeric)) OR ((kind = 'credit'::text) AND (line_amount < (0)::numeric))))
);

CREATE TABLE pay.merchant_invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    status text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    customer_ref text,
    description text,
    payment_link_id uuid,
    payment_id uuid,
    sent_at timestamp with time zone,
    voided_at timestamp with time zone,
    paid_at timestamp with time zone,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    due_at timestamp with time zone,
    customer_email text,
    CONSTRAINT merchant_invoices_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT merchant_invoices_asset_ck CHECK ((asset_id ~ '^[A-Za-z0-9._-]{1,16}$'::text)),
    CONSTRAINT merchant_invoices_created_by_ck CHECK ((char_length(btrim(created_by)) > 0)),
    CONSTRAINT merchant_invoices_customer_ck CHECK (((customer_ref IS NULL) OR ((char_length(btrim(customer_ref)) >= 1) AND (char_length(btrim(customer_ref)) <= 200)))),
    CONSTRAINT merchant_invoices_description_ck CHECK (((description IS NULL) OR ((char_length(btrim(description)) >= 1) AND (char_length(btrim(description)) <= 2000)))),
    CONSTRAINT merchant_invoices_email_ck CHECK (((customer_email IS NULL) OR (((char_length(customer_email) >= 3) AND (char_length(customer_email) <= 254)) AND (customer_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'::text)))),
    CONSTRAINT merchant_invoices_paid_ck CHECK ((((status = 'paid'::text) AND (paid_at IS NOT NULL) AND (payment_id IS NOT NULL)) OR (status <> 'paid'::text))),
    CONSTRAINT merchant_invoices_sent_ck CHECK ((((status = 'sent'::text) AND (sent_at IS NOT NULL) AND (payment_link_id IS NOT NULL)) OR (status <> 'sent'::text))),
    CONSTRAINT merchant_invoices_status_ck CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'void'::text, 'paid'::text]))),
    CONSTRAINT merchant_invoices_void_ck CHECK ((((status = 'void'::text) AND (voided_at IS NOT NULL)) OR (status <> 'void'::text)))
);

CREATE TABLE pay.merchant_kyb_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    merchant_id uuid NOT NULL,
    from_status pay.kyb_status NOT NULL,
    to_status pay.kyb_status NOT NULL,
    kyb_ref text,
    reason text NOT NULL,
    actor_id text NOT NULL,
    actor_scope text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_kyb_events_actor_id_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT merchant_kyb_events_actor_scope_not_blank CHECK ((length(btrim(actor_scope)) > 0)),
    CONSTRAINT merchant_kyb_events_reason_not_blank CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE pay.merchant_kyb_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.merchant_kyb_events_seq_seq OWNED BY pay.merchant_kyb_events.seq;

CREATE TABLE pay.merchant_notification_preference_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    merchant_id uuid NOT NULL,
    kind text NOT NULL,
    in_app boolean NOT NULL,
    threshold text,
    actor_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_notification_preference_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT merchant_notification_preference_events_threshold_ck CHECK (((threshold IS NULL) OR (threshold ~ '^[0-9]+(\.[0-9]{1,18})?$'::text)))
);

CREATE SEQUENCE pay.merchant_notification_preference_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.merchant_notification_preference_events_seq_seq OWNED BY pay.merchant_notification_preference_events.seq;

CREATE TABLE pay.merchant_notification_preferences (
    merchant_id uuid NOT NULL,
    kind text NOT NULL,
    in_app boolean DEFAULT true NOT NULL,
    threshold text,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id text NOT NULL,
    CONSTRAINT merchant_notification_preferences_by_not_blank CHECK ((length(btrim(updated_by)) > 0)),
    CONSTRAINT merchant_notification_preferences_threshold_ck CHECK (((threshold IS NULL) OR (threshold ~ '^[0-9]+(\.[0-9]{1,18})?$'::text))),
    CONSTRAINT merchant_notification_preferences_user_not_blank CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE pay.merchant_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    body text,
    subject_type text,
    subject_id text,
    dedupe_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    read_at timestamp with time zone,
    read_by text,
    CONSTRAINT merchant_notifications_kind_ck CHECK ((kind = ANY (ARRAY['payout_awaiting_approval'::text, 'settlement_failed'::text, 'payout_failed'::text, 'limit_threshold'::text, 'dispute_opened'::text, 'dispute_due'::text, 'webhook_failing'::text, 'operator_pause'::text, 'export_ready'::text, 'team_change'::text, 'payout_destination'::text]))),
    CONSTRAINT merchant_notifications_title_not_blank CHECK ((length(btrim(title)) > 0))
);

CREATE TABLE pay.merchant_onboarding_drafts (
    user_id uuid NOT NULL,
    fields jsonb NOT NULL,
    client_seq bigint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE pay.merchant_payout_destinations (
    merchant_id uuid NOT NULL,
    rail_id text NOT NULL,
    kind text NOT NULL,
    ref text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    verified boolean DEFAULT false NOT NULL,
    verified_at timestamp with time zone,
    pending_kind text,
    pending_ref text,
    pending_activates_at timestamp with time zone,
    activates_at timestamp with time zone,
    CONSTRAINT merchant_payout_destinations_kind_not_blank CHECK ((length(btrim(kind)) > 0)),
    CONSTRAINT merchant_payout_destinations_pending_complete CHECK ((((pending_kind IS NULL) AND (pending_ref IS NULL) AND (pending_activates_at IS NULL)) OR ((pending_kind IS NOT NULL) AND (pending_ref IS NOT NULL) AND (pending_activates_at IS NOT NULL) AND (length(btrim(pending_kind)) > 0) AND (length(btrim(pending_ref)) > 0)))),
    CONSTRAINT merchant_payout_destinations_rail_id_not_blank CHECK ((length(btrim(rail_id)) > 0)),
    CONSTRAINT merchant_payout_destinations_ref_not_blank CHECK ((length(btrim(ref)) > 0))
);

CREATE TABLE pay.merchant_permission_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint DEFAULT 0 NOT NULL,
    grantee_merchant_id uuid NOT NULL,
    subject_merchant_id uuid NOT NULL,
    area text NOT NULL,
    action text NOT NULL,
    reason text NOT NULL,
    actor_id text NOT NULL,
    actor_merchant_id uuid NOT NULL,
    actor_scope text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_permission_events_action_known CHECK ((action = ANY (ARRAY['grant'::text, 'revoke'::text]))),
    CONSTRAINT merchant_permission_events_actor_id_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT merchant_permission_events_actor_scope_not_blank CHECK ((length(btrim(actor_scope)) > 0)),
    CONSTRAINT merchant_permission_events_area_not_blank CHECK ((length(btrim(area)) > 0)),
    CONSTRAINT merchant_permission_events_not_self CHECK ((grantee_merchant_id <> subject_merchant_id)),
    CONSTRAINT merchant_permission_events_reason_not_blank CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE pay.merchant_permission_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.merchant_permission_events_seq_seq OWNED BY pay.merchant_permission_events.seq;

CREATE TABLE pay.merchant_pricing_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    merchant_id uuid NOT NULL,
    from_fee_bps integer NOT NULL,
    to_fee_bps integer NOT NULL,
    reason text NOT NULL,
    actor_id text NOT NULL,
    actor_scope text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_pricing_events_actor_id_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT merchant_pricing_events_actor_scope_not_blank CHECK ((length(btrim(actor_scope)) > 0)),
    CONSTRAINT merchant_pricing_events_fee_bps_range CHECK (((from_fee_bps >= 0) AND (from_fee_bps <= 10000) AND (to_fee_bps >= 0) AND (to_fee_bps <= 10000))),
    CONSTRAINT merchant_pricing_events_reason_not_blank CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE pay.merchant_pricing_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.merchant_pricing_events_seq_seq OWNED BY pay.merchant_pricing_events.seq;

CREATE TABLE pay.merchant_profile_changes (
    request_id uuid NOT NULL,
    seq bigint NOT NULL,
    merchant_id uuid NOT NULL,
    status text NOT NULL,
    before_profile jsonb NOT NULL,
    after_profile jsonb NOT NULL,
    sensitive_keys jsonb NOT NULL,
    change_hash text NOT NULL,
    expected_version bigint NOT NULL,
    maker_id text NOT NULL,
    checker_id text,
    second_approver_id text,
    reason text NOT NULL,
    checker_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT merchant_profile_changes_hash_not_blank CHECK ((length(btrim(change_hash)) > 0)),
    CONSTRAINT merchant_profile_changes_maker_not_blank CHECK ((length(btrim(maker_id)) > 0)),
    CONSTRAINT merchant_profile_changes_maker_not_checker CHECK (((checker_id IS NULL) OR (checker_id <> maker_id))),
    CONSTRAINT merchant_profile_changes_maker_not_second CHECK (((second_approver_id IS NULL) OR ((length(btrim(second_approver_id)) > 0) AND (second_approver_id <> maker_id)))),
    CONSTRAINT merchant_profile_changes_reason_not_blank CHECK ((length(btrim(reason)) >= 3)),
    CONSTRAINT merchant_profile_changes_status_known CHECK ((status = ANY (ARRAY['applied'::text, 'applied_pre_kyb'::text, 'pending'::text, 'pending_review'::text, 'rejected'::text, 'conflict'::text])))
);

CREATE SEQUENCE pay.merchant_profile_changes_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.merchant_profile_changes_seq_seq OWNED BY pay.merchant_profile_changes.seq;

CREATE TABLE pay.merchant_receive_addresses (
    merchant_id uuid NOT NULL,
    extended_public_key text NOT NULL,
    child_index integer NOT NULL,
    address text NOT NULL,
    payment_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_receive_addresses_index_ck CHECK ((child_index >= 0))
);

CREATE TABLE pay.merchant_receiving_wallets (
    merchant_id uuid NOT NULL,
    network_family text NOT NULL,
    extended_public_key text NOT NULL,
    first_address text NOT NULL,
    saved_by uuid NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    request_id uuid NOT NULL,
    request_hash text NOT NULL,
    pending_network_family text,
    pending_extended_public_key text,
    pending_first_address text,
    pending_saved_by uuid,
    pending_activates_at timestamp with time zone,
    CONSTRAINT merchant_receiving_wallets_family_ck CHECK ((network_family = 'evm'::text)),
    CONSTRAINT merchant_receiving_wallets_pending_complete CHECK ((((pending_network_family IS NULL) AND (pending_extended_public_key IS NULL) AND (pending_first_address IS NULL) AND (pending_saved_by IS NULL) AND (pending_activates_at IS NULL)) OR ((pending_network_family = 'evm'::text) AND (pending_extended_public_key IS NOT NULL) AND (pending_first_address IS NOT NULL) AND (pending_saved_by IS NOT NULL) AND (pending_activates_at IS NOT NULL) AND (length(btrim(pending_extended_public_key)) > 0) AND (length(btrim(pending_first_address)) > 0))))
);

CREATE TABLE pay.merchant_statement_leases (
    merchant_id uuid NOT NULL,
    lease_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE pay.merchant_status_email_settings (
    merchant_id uuid NOT NULL,
    succeeded boolean,
    failed boolean,
    refunded boolean,
    updated_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_status_email_settings_actor_ck CHECK ((length(btrim(updated_by)) > 0))
);

CREATE TABLE pay.merchant_status_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    merchant_id uuid NOT NULL,
    from_status pay.merchant_status NOT NULL,
    to_status pay.merchant_status NOT NULL,
    reason text NOT NULL,
    actor_id text NOT NULL,
    actor_scope text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_status_events_actor_id_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT merchant_status_events_actor_scope_not_blank CHECK ((length(btrim(actor_scope)) > 0)),
    CONSTRAINT merchant_status_events_reason_not_blank CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE pay.merchant_status_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.merchant_status_events_seq_seq OWNED BY pay.merchant_status_events.seq;

CREATE TABLE pay.merchant_team_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    merchant_id uuid NOT NULL,
    member_user_id text NOT NULL,
    action text NOT NULL,
    from_role text,
    to_role text,
    actor_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_team_events_action_ck CHECK ((action = ANY (ARRAY['invited'::text, 'accepted'::text, 'role_changed'::text, 'removed'::text, 'declined'::text]))),
    CONSTRAINT merchant_team_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0))
);

CREATE SEQUENCE pay.merchant_team_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.merchant_team_events_seq_seq OWNED BY pay.merchant_team_events.seq;

CREATE TABLE pay.merchant_team_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    user_id text NOT NULL,
    role text NOT NULL,
    status text DEFAULT 'invited'::text NOT NULL,
    label text,
    invited_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    activated_at timestamp with time zone,
    removed_at timestamp with time zone,
    CONSTRAINT merchant_team_members_invited_by_not_blank CHECK ((length(btrim(invited_by)) > 0)),
    CONSTRAINT merchant_team_members_role_ck CHECK ((role = ANY (ARRAY['admin'::text, 'finance'::text, 'developer'::text, 'viewer'::text]))),
    CONSTRAINT merchant_team_members_status_ck CHECK ((status = ANY (ARRAY['invited'::text, 'active'::text, 'removed'::text]))),
    CONSTRAINT merchant_team_members_user_not_blank CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE pay.merchant_terms_acceptances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    version text NOT NULL,
    terms_url text NOT NULL,
    accepted_by text NOT NULL,
    actor_scope text NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_terms_acceptances_by_not_blank CHECK ((length(btrim(accepted_by)) > 0)),
    CONSTRAINT merchant_terms_acceptances_scope_ck CHECK ((actor_scope = ANY (ARRAY['pay:write'::text, 'pay:onboard'::text]))),
    CONSTRAINT merchant_terms_acceptances_url_ck CHECK ((terms_url ~ '^https://'::text)),
    CONSTRAINT merchant_terms_acceptances_version_ck CHECK ((version ~ '^[A-Za-z0-9._-]{1,64}$'::text))
);

CREATE TABLE pay.merchant_watch_metrics (
    rail_id text NOT NULL,
    approval_rate text,
    attempts integer,
    as_of timestamp with time zone NOT NULL,
    max_age_ms integer NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE pay.merchant_webhook_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    delivery_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    attempt_no integer NOT NULL,
    started_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone NOT NULL,
    outcome text NOT NULL,
    status_code integer,
    error text,
    resend_request_id uuid,
    CONSTRAINT merchant_webhook_attempts_no_ck CHECK ((attempt_no > 0)),
    CONSTRAINT merchant_webhook_attempts_outcome_ck CHECK ((outcome = ANY (ARRAY['delivered'::text, 'failed'::text, 'unknown'::text])))
);

CREATE TABLE pay.merchant_webhook_deliveries (
    id uuid NOT NULL,
    endpoint_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    event_id text NOT NULL,
    event_type text NOT NULL,
    payload jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_status_code integer,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    delivered_at timestamp with time zone,
    resend_request_id uuid,
    claimed_at timestamp with time zone,
    lost_claims integer DEFAULT 0 NOT NULL,
    CONSTRAINT merchant_webhook_deliveries_lost_claims_ck CHECK ((lost_claims >= 0))
);

CREATE TABLE pay.merchant_webhook_endpoints (
    id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    url text NOT NULL,
    secret_hash text NOT NULL,
    signing_secret text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    disabled_reason text,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    event_types text[] DEFAULT ARRAY['payment.authorized'::text, 'payment.captured'::text, 'payment.refunded'::text, 'payment.failed'::text] NOT NULL,
    previous_signing_secret text,
    previous_secret_until timestamp with time zone,
    failing_since timestamp with time zone,
    CONSTRAINT merchant_webhook_endpoints_event_types_ck CHECK (((cardinality(event_types) > 0) AND (event_types <@ ARRAY['payment.authorized'::text, 'payment.captured'::text, 'payment.refunded'::text, 'payment.failed'::text]))),
    CONSTRAINT merchant_webhook_endpoints_overlap_pair_ck CHECK (((previous_signing_secret IS NULL) = (previous_secret_until IS NULL))),
    CONSTRAINT merchant_webhook_endpoints_secret_hash_not_blank CHECK ((length(btrim(secret_hash)) > 0)),
    CONSTRAINT merchant_webhook_endpoints_signing_secret_not_blank CHECK ((length(btrim(signing_secret)) > 0))
);

CREATE TABLE pay.merchant_webhook_recoveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    endpoint_id uuid NOT NULL,
    since timestamp with time zone NOT NULL,
    queued integer NOT NULL,
    requested_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_webhook_recoveries_by_not_blank CHECK ((length(btrim(requested_by)) > 0)),
    CONSTRAINT merchant_webhook_recoveries_queued_ck CHECK ((queued >= 0))
);

CREATE TABLE pay.merchant_webhook_retries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    delivery_id uuid NOT NULL,
    requested_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_webhook_retries_by_not_blank CHECK ((length(btrim(requested_by)) > 0))
);

CREATE TABLE pay.merchant_webhook_rotations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    endpoint_id uuid NOT NULL,
    request_id uuid NOT NULL,
    requested_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    overlap_seconds integer DEFAULT 0 NOT NULL,
    CONSTRAINT merchant_webhook_rotations_by_not_blank CHECK ((length(btrim(requested_by)) > 0)),
    CONSTRAINT merchant_webhook_rotations_overlap_ck CHECK ((overlap_seconds >= 0))
);

CREATE TABLE pay.merchants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    kyb_status pay.kyb_status DEFAULT 'none'::pay.kyb_status NOT NULL,
    tier integer DEFAULT 0 NOT NULL,
    mode pay.merchant_mode DEFAULT 'gateway'::pay.merchant_mode NOT NULL,
    pricing jsonb DEFAULT '{}'::jsonb NOT NULL,
    settlement_prefs jsonb DEFAULT '{}'::jsonb NOT NULL,
    status pay.merchant_status DEFAULT 'pending'::pay.merchant_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    kyb_ref text,
    parent_merchant_id uuid,
    settling_party text DEFAULT 'self'::text NOT NULL,
    operations_control_version bigint DEFAULT 0 NOT NULL,
    operations_restricted boolean DEFAULT false NOT NULL,
    operations_restore_status pay.merchant_status,
    display_name text,
    legal_name text,
    profile_version bigint DEFAULT 0 NOT NULL,
    website text,
    support_email text,
    support_phone text,
    statement_descriptor text,
    industry text,
    address_line1 text,
    address_line2 text,
    address_city text,
    address_region text,
    address_postal_code text,
    address_country text,
    profile_second_approval boolean DEFAULT false NOT NULL,
    require_mfa boolean,
    require_mfa_revision integer DEFAULT 0 NOT NULL,
    require_mfa_changed_by uuid,
    require_mfa_changed_at timestamp with time zone,
    CONSTRAINT merchants_address_ck CHECK ((((address_line1 IS NULL) AND (address_line2 IS NULL) AND (address_city IS NULL) AND (address_region IS NULL) AND (address_postal_code IS NULL) AND (address_country IS NULL)) OR ((address_line1 IS NOT NULL) AND (address_city IS NOT NULL) AND (address_postal_code IS NOT NULL) AND (address_country IS NOT NULL) AND (address_country ~ '^[A-Z]{2}$'::text)))),
    CONSTRAINT merchants_display_name_ck CHECK (((display_name IS NULL) OR ((display_name = btrim(display_name)) AND ((char_length(display_name) >= 1) AND (char_length(display_name) <= 120)) AND (display_name !~ '[\x01-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]'::text)))),
    CONSTRAINT merchants_industry_ck CHECK (((industry IS NULL) OR ((industry = btrim(industry)) AND ((char_length(industry) >= 1) AND (char_length(industry) <= 120)) AND (industry !~ '[\x00-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]'::text)))),
    CONSTRAINT merchants_legal_name_ck CHECK (((legal_name IS NULL) OR ((legal_name = btrim(legal_name)) AND ((char_length(legal_name) >= 1) AND (char_length(legal_name) <= 120)) AND (legal_name !~ '[\x01-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]'::text)))),
    CONSTRAINT merchants_parent_not_self CHECK (((parent_merchant_id IS NULL) OR (parent_merchant_id <> id))),
    CONSTRAINT merchants_profile_version_ck CHECK ((profile_version >= 0)),
    CONSTRAINT merchants_require_mfa_revision_nonneg CHECK ((require_mfa_revision >= 0)),
    CONSTRAINT merchants_settling_party_not_blank CHECK ((length(btrim(settling_party)) > 0)),
    CONSTRAINT merchants_statement_descriptor_ck CHECK (((statement_descriptor IS NULL) OR ((statement_descriptor = btrim(statement_descriptor)) AND ((char_length(statement_descriptor) >= 1) AND (char_length(statement_descriptor) <= 120)) AND (statement_descriptor !~ '[\x00-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]'::text)))),
    CONSTRAINT merchants_support_email_ck CHECK (((support_email IS NULL) OR ((support_email = btrim(support_email)) AND ((char_length(support_email) >= 3) AND (char_length(support_email) <= 200)) AND (POSITION(('@'::text) IN (support_email)) > 1) AND (support_email !~ '[[:space:]]'::text) AND (support_email !~ '[\x00-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]'::text)))),
    CONSTRAINT merchants_support_phone_ck CHECK (((support_phone IS NULL) OR ((support_phone = btrim(support_phone)) AND (support_phone ~ '^\+?[0-9][0-9 .\-]{6,31}$'::text)))),
    CONSTRAINT merchants_tier_non_negative_ck CHECK ((tier >= 0)),
    CONSTRAINT merchants_website_ck CHECK (((website IS NULL) OR ((website = btrim(website)) AND ((char_length(website) >= 1) AND (char_length(website) <= 200)) AND (website ~~ 'https://%'::text) AND (POSITION(('@'::text) IN (website)) = 0) AND (website !~ '[\x00-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]'::text))))
);

CREATE TABLE pay.metrics_dirty (
    id bigint NOT NULL,
    merchant_id uuid NOT NULL,
    day date NOT NULL,
    marked_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE pay.metrics_dirty_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.metrics_dirty_id_seq OWNED BY pay.metrics_dirty.id;

CREATE TABLE pay.metrics_merchant_day (
    merchant_id uuid NOT NULL,
    day date NOT NULL,
    asset_code text NOT NULL,
    payments_created integer DEFAULT 0 NOT NULL,
    captured numeric(38,18) DEFAULT 0 NOT NULL,
    captured_count integer DEFAULT 0 NOT NULL,
    largest_captured numeric(38,18) DEFAULT 0 NOT NULL,
    refunded numeric(38,18) DEFAULT 0 NOT NULL,
    refunded_count integer DEFAULT 0 NOT NULL,
    settle_gross numeric(38,18) DEFAULT 0 NOT NULL,
    settle_fees numeric(38,18) DEFAULT 0 NOT NULL,
    settle_net numeric(38,18) DEFAULT 0 NOT NULL,
    settle_count integer DEFAULT 0 NOT NULL,
    unsettled_net numeric(38,18) DEFAULT 0 NOT NULL,
    CONSTRAINT metrics_merchant_day_captured_check CHECK ((captured >= (0)::numeric)),
    CONSTRAINT metrics_merchant_day_captured_count_check CHECK ((captured_count >= 0)),
    CONSTRAINT metrics_merchant_day_largest_captured_check CHECK ((largest_captured >= (0)::numeric)),
    CONSTRAINT metrics_merchant_day_payments_created_check CHECK ((payments_created >= 0)),
    CONSTRAINT metrics_merchant_day_refunded_check CHECK ((refunded >= (0)::numeric)),
    CONSTRAINT metrics_merchant_day_refunded_count_check CHECK ((refunded_count >= 0)),
    CONSTRAINT metrics_merchant_day_settle_count_check CHECK ((settle_count >= 0)),
    CONSTRAINT metrics_merchant_day_settle_fees_check CHECK ((settle_fees >= (0)::numeric)),
    CONSTRAINT metrics_merchant_day_settle_gross_check CHECK ((settle_gross >= (0)::numeric)),
    CONSTRAINT metrics_merchant_day_settle_net_check CHECK ((settle_net >= (0)::numeric)),
    CONSTRAINT metrics_merchant_day_unsettled_net_check CHECK ((unsettled_net >= (0)::numeric))
);

CREATE TABLE pay.metrics_merchant_day_link (
    merchant_id uuid NOT NULL,
    day date NOT NULL,
    link_id uuid NOT NULL,
    payments integer NOT NULL,
    CONSTRAINT metrics_merchant_day_link_payments_check CHECK ((payments > 0))
);

CREATE TABLE pay.metrics_merchant_day_status (
    merchant_id uuid NOT NULL,
    day date NOT NULL,
    status pay.payment_status NOT NULL,
    payments integer NOT NULL,
    CONSTRAINT metrics_merchant_day_status_payments_check CHECK ((payments > 0))
);

CREATE TABLE pay.network_fee_settings_events (
    seq bigint NOT NULL,
    network_id text NOT NULL,
    fee_level text NOT NULL,
    fee_cap numeric(38,18) NOT NULL,
    fee_unit text NOT NULL,
    managed_nonce boolean NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT network_fee_settings_cap_positive CHECK ((fee_cap > (0)::numeric)),
    CONSTRAINT network_fee_settings_level_ck CHECK ((fee_level = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text]))),
    CONSTRAINT network_fee_settings_text_ck CHECK (((length(btrim(network_id)) > 0) AND (length(btrim(fee_unit)) > 0) AND (length(btrim(reason)) > 0) AND (length(btrim(set_by)) > 0)))
);

CREATE SEQUENCE pay.network_fee_settings_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.network_fee_settings_events_seq_seq OWNED BY pay.network_fee_settings_events.seq;

CREATE TABLE pay.network_registry (
    network_id text NOT NULL,
    display_name text NOT NULL,
    asset_codes jsonb DEFAULT '[]'::jsonb NOT NULL,
    confirmations_required integer,
    enabled boolean DEFAULT false NOT NULL,
    fee_estimate_source text,
    fee_estimate_amount text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text NOT NULL,
    CONSTRAINT network_registry_assets_array CHECK ((jsonb_typeof(asset_codes) = 'array'::text)),
    CONSTRAINT network_registry_confirmations_positive CHECK (((confirmations_required IS NULL) OR (confirmations_required >= 1))),
    CONSTRAINT network_registry_fee_amount_decimal CHECK (((fee_estimate_amount IS NULL) OR (fee_estimate_amount ~ '^[0-9]+(\.[0-9]{1,18})?$'::text))),
    CONSTRAINT network_registry_fee_source_known CHECK (((fee_estimate_source IS NULL) OR (fee_estimate_source = ANY (ARRAY['fixed'::text, 'venue_quote'::text, 'chain_estimate'::text])))),
    CONSTRAINT network_registry_fixed_fee_has_amount CHECK (((fee_estimate_source IS DISTINCT FROM 'fixed'::text) OR (fee_estimate_amount IS NOT NULL))),
    CONSTRAINT network_registry_id_shape CHECK ((network_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text)),
    CONSTRAINT network_registry_name_not_blank CHECK ((length(btrim(display_name)) > 0)),
    CONSTRAINT network_registry_updated_by_not_blank CHECK ((length(btrim(updated_by)) > 0)),
    CONSTRAINT network_registry_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.operator_merchant_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    merchant_id uuid NOT NULL,
    body text NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    flagged boolean DEFAULT false NOT NULL,
    author_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    retracted_at timestamp with time zone,
    retracted_by text,
    retract_reason text,
    CONSTRAINT operator_merchant_notes_author_not_blank CHECK ((length(btrim(author_id)) > 0)),
    CONSTRAINT operator_merchant_notes_body_not_blank CHECK ((length(btrim(body)) > 0)),
    CONSTRAINT operator_merchant_notes_retract_all_or_none_ck CHECK (((retracted_at IS NULL) = (retracted_by IS NULL)))
);

CREATE SEQUENCE pay.operator_merchant_notes_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.operator_merchant_notes_seq_seq OWNED BY pay.operator_merchant_notes.seq;

CREATE TABLE pay.payer_name_holds (
    payment_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    reason text NOT NULL,
    rule text,
    received_names text[] NOT NULL,
    amount numeric(38,18) NOT NULL,
    currency text NOT NULL,
    status text DEFAULT 'held'::text NOT NULL,
    held_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payer_name_holds_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT payer_name_holds_reason CHECK ((reason = ANY (ARRAY['pay.payer_name_mismatch'::text, 'pay.payer_name_missing'::text, 'pay.name_match_rule_unset'::text]))),
    CONSTRAINT payer_name_holds_received_names CHECK ((cardinality(received_names) > 0)),
    CONSTRAINT payer_name_holds_rule CHECK (((rule IS NULL) OR (rule = 'exact_normalised'::text))),
    CONSTRAINT payer_name_holds_status CHECK ((status = 'held'::text))
);

CREATE TABLE pay.payer_names (
    payment_id uuid NOT NULL,
    given_name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payer_names_given_name_length CHECK (((length(btrim(given_name)) >= 1) AND (length(btrim(given_name)) <= 140)))
);

CREATE TABLE pay.payment_admission_outcomes (
    id bigint NOT NULL,
    business_id text NOT NULL,
    kind text NOT NULL,
    payload jsonb NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_admission_outcomes_kind_check CHECK ((kind = ANY (ARRAY['identity_requested'::text, 'identity_granted'::text, 'identity_cancelled'::text])))
);

CREATE SEQUENCE pay.payment_admission_outcomes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.payment_admission_outcomes_id_seq OWNED BY pay.payment_admission_outcomes.id;

CREATE TABLE pay.payment_admissions (
    business_id text NOT NULL,
    payment_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    merchant_control_version bigint NOT NULL,
    intent jsonb NOT NULL,
    payload jsonb NOT NULL,
    prepared_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE pay.payment_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    payment_id uuid NOT NULL,
    event text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    rail_event_id text,
    ts timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE pay.payment_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.payment_events_seq_seq OWNED BY pay.payment_events.seq;

CREATE TABLE pay.payment_link_create_idempotency (
    merchant_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    request_fingerprint text NOT NULL,
    link_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_link_create_idempotency_fingerprint_ck CHECK ((char_length(btrim(request_fingerprint)) > 0)),
    CONSTRAINT payment_link_create_idempotency_key_len_ck CHECK ((((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 255)) AND (idempotency_key = btrim(idempotency_key))))
);

CREATE TABLE pay.payment_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    profile_id uuid,
    token_hash text NOT NULL,
    token_prefix text NOT NULL,
    label text NOT NULL,
    amount numeric(38,18),
    currency text,
    active boolean DEFAULT true NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    max_uses integer,
    uses integer DEFAULT 0 NOT NULL,
    checkout_token text,
    inactive_message text,
    confirmation_message text,
    confirmation_url text,
    price_id uuid,
    CONSTRAINT payment_links_checkout_token_ck CHECK (((checkout_token IS NULL) OR (((char_length(checkout_token) >= 8) AND (char_length(checkout_token) <= 200)) AND (checkout_token = btrim(checkout_token)) AND (checkout_token ~~ like_escape('pl|_%'::text, '|'::text))))),
    CONSTRAINT payment_links_confirmation_ck CHECK ((((confirmation_message IS NULL) AND (confirmation_url IS NULL)) OR ((confirmation_url IS NULL) AND (confirmation_message IS NOT NULL) AND (char_length(btrim(confirmation_message)) > 0) AND (char_length(confirmation_message) <= 500)) OR ((confirmation_message IS NULL) AND (confirmation_url IS NOT NULL) AND (char_length(confirmation_url) <= 2048) AND (confirmation_url ~ '^https://[^[:space:]/]+'::text)))),
    CONSTRAINT payment_links_inactive_message_ck CHECK (((inactive_message IS NULL) OR ((char_length(btrim(inactive_message)) > 0) AND (char_length(inactive_message) <= 500)))),
    CONSTRAINT payment_links_max_uses_positive CHECK (((max_uses IS NULL) OR (max_uses > 0))),
    CONSTRAINT payment_links_uses_non_negative CHECK ((uses >= 0))
);

CREATE TABLE pay.payment_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    checkout_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    fee_routing jsonb DEFAULT '{}'::jsonb NOT NULL,
    domains text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE pay.payment_status_email_queue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    kind text NOT NULL,
    template_version_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_status_email_queue_kind_ck CHECK ((kind = ANY (ARRAY['succeeded'::text, 'failed'::text, 'refunded'::text])))
);

CREATE TABLE pay.payment_unmask_reads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    payment_id uuid NOT NULL,
    field text NOT NULL,
    actor_id text NOT NULL,
    actor_role text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_unmask_reads_field_known CHECK ((field = 'customerEmail'::text)),
    CONSTRAINT payment_unmask_reads_reason_given CHECK (((length(btrim(reason)) >= 8) AND (length(btrim(reason)) <= 500)))
);

CREATE TABLE pay.payment_views (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    owner_user_id text NOT NULL,
    name text NOT NULL,
    visibility text NOT NULL,
    filters jsonb NOT NULL,
    columns text[] NOT NULL,
    revision integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_views_columns_some CHECK (((cardinality(columns) >= 1) AND (cardinality(columns) <= 12))),
    CONSTRAINT payment_views_name_plain CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 60))),
    CONSTRAINT payment_views_visibility_known CHECK ((visibility = ANY (ARRAY['private'::text, 'shared'::text])))
);

CREATE TABLE pay.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    profile_id uuid,
    amount numeric(38,18) NOT NULL,
    currency text NOT NULL,
    method text NOT NULL,
    rail_adapter text NOT NULL,
    rail_ref text,
    status pay.payment_status DEFAULT 'created'::pay.payment_status NOT NULL,
    risk_score integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    custody text DEFAULT 'platform'::text NOT NULL,
    CONSTRAINT payments_amount_positive_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT payments_custody_ck CHECK ((custody = ANY (ARRAY['platform'::text, 'merchant_wallet'::text, 'partner'::text]))),
    CONSTRAINT payments_rail_ref_required_ck CHECK (((status = ANY (ARRAY['created'::pay.payment_status, 'failed'::pay.payment_status])) OR (rail_ref IS NOT NULL))),
    CONSTRAINT payments_risk_score_band_ck CHECK (((risk_score IS NULL) OR ((risk_score >= 0) AND (risk_score <= 100))))
);

CREATE TABLE pay.payout_admissions (
    id uuid NOT NULL,
    settlement_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    merchant_user_id uuid NOT NULL,
    attempt integer NOT NULL,
    business_id text NOT NULL,
    net numeric(38,18) NOT NULL,
    asset_id text NOT NULL,
    rail_id text NOT NULL,
    destination_kind text NOT NULL,
    destination_ref text NOT NULL,
    "window" text NOT NULL,
    admitted_at timestamp with time zone DEFAULT now() NOT NULL,
    merchant_control_version bigint NOT NULL,
    identity_intent jsonb,
    CONSTRAINT payout_admissions_attempt_check CHECK ((attempt >= 0)),
    CONSTRAINT payout_admissions_net_check CHECK ((net > (0)::numeric))
);

CREATE TABLE pay.payout_late_sends (
    id bigint NOT NULL,
    admission_id uuid NOT NULL,
    settlement_id uuid NOT NULL,
    attempt integer NOT NULL,
    rail_id text NOT NULL,
    idempotency_key text NOT NULL,
    rail_ref text NOT NULL,
    amount numeric(38,18),
    asset_id text,
    found_by text NOT NULL,
    found_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payout_late_sends_amount_ck CHECK (((amount IS NULL) OR (amount > (0)::numeric))),
    CONSTRAINT payout_late_sends_attempt_ck CHECK ((attempt >= 0)),
    CONSTRAINT payout_late_sends_found_by_ck CHECK ((found_by = 'failover_guard'::text)),
    CONSTRAINT payout_late_sends_ref_ck CHECK (((btrim(rail_ref) <> ''::text) AND (btrim(idempotency_key) <> ''::text) AND (btrim(rail_id) <> ''::text)))
);

CREATE SEQUENCE pay.payout_late_sends_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.payout_late_sends_id_seq OWNED BY pay.payout_late_sends.id;

CREATE TABLE pay.payout_outcomes (
    id bigint NOT NULL,
    admission_id uuid NOT NULL,
    kind text NOT NULL,
    payload jsonb NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payout_outcomes_kind_check CHECK ((kind = ANY (ARRAY['rail_accepted'::text, 'rail_refused'::text, 'settled'::text, 'reversed'::text, 'identity_requested'::text, 'identity_granted'::text, 'identity_cancelled'::text, 'dispatched'::text])))
);

CREATE SEQUENCE pay.payout_outcomes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.payout_outcomes_id_seq OWNED BY pay.payout_outcomes.id;

CREATE TABLE pay.provider_fee_lines (
    provider_id text NOT NULL,
    version integer NOT NULL,
    asset_code text NOT NULL,
    decimals integer NOT NULL,
    percent numeric(6,4) NOT NULL,
    fixed numeric(38,18) NOT NULL,
    CONSTRAINT provider_fee_lines_asset_format CHECK ((asset_code ~ '^[A-Z0-9]{1,16}$'::text)),
    CONSTRAINT provider_fee_lines_decimals_range CHECK (((decimals >= 0) AND (decimals <= 18))),
    CONSTRAINT provider_fee_lines_fixed_precision CHECK ((fixed = round(fixed, decimals))),
    CONSTRAINT provider_fee_lines_fixed_range CHECK ((fixed >= (0)::numeric)),
    CONSTRAINT provider_fee_lines_percent_range CHECK (((percent >= (0)::numeric) AND (percent < (100)::numeric))),
    CONSTRAINT provider_fee_lines_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.provider_terms (
    provider_id text NOT NULL,
    rounding text,
    reserve_kind text,
    reserve_percent numeric(5,2),
    reserve_hold_days integer,
    reserve_basis text,
    version integer NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text NOT NULL,
    CONSTRAINT provider_terms_actor_not_blank CHECK ((length(btrim(updated_by)) > 0)),
    CONSTRAINT provider_terms_hold_range CHECK (((reserve_hold_days IS NULL) OR ((reserve_hold_days >= 1) AND (reserve_hold_days <= 3650)))),
    CONSTRAINT provider_terms_id_format CHECK ((provider_id ~ '^[a-z][a-z0-9-]{1,39}$'::text)),
    CONSTRAINT provider_terms_reserve_basis_known CHECK (((reserve_basis IS NULL) OR (reserve_basis = ANY (ARRAY['gross'::text, 'net'::text])))),
    CONSTRAINT provider_terms_reserve_kind_known CHECK (((reserve_kind IS NULL) OR (reserve_kind = ANY (ARRAY['none'::text, 'rolling'::text])))),
    CONSTRAINT provider_terms_reserve_range CHECK (((reserve_percent IS NULL) OR ((reserve_percent > (0)::numeric) AND (reserve_percent <= (100)::numeric)))),
    CONSTRAINT provider_terms_reserve_whole CHECK ((((reserve_kind = 'rolling'::text) AND (reserve_percent IS NOT NULL) AND (reserve_hold_days IS NOT NULL) AND (reserve_basis IS NOT NULL)) OR ((reserve_kind IS DISTINCT FROM 'rolling'::text) AND (reserve_percent IS NULL) AND (reserve_hold_days IS NULL) AND (reserve_basis IS NULL)))),
    CONSTRAINT provider_terms_rounding_known CHECK (((rounding IS NULL) OR (rounding = ANY (ARRAY['half_up'::text, 'half_even'::text, 'down'::text, 'up'::text])))),
    CONSTRAINT provider_terms_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.provider_terms_events (
    seq bigint NOT NULL,
    provider_id text NOT NULL,
    version integer NOT NULL,
    actor_id text NOT NULL,
    before jsonb,
    after jsonb NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT provider_terms_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT provider_terms_events_reason_len CHECK (((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 500))),
    CONSTRAINT provider_terms_events_version_positive CHECK ((version >= 1))
);

CREATE SEQUENCE pay.provider_terms_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.provider_terms_events_seq_seq OWNED BY pay.provider_terms_events.seq;

CREATE TABLE pay.purchase_hold_policy_events (
    seq bigint NOT NULL,
    hold_seconds integer NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT purchase_hold_policy_actor_not_blank CHECK ((length(btrim(set_by)) > 0)),
    CONSTRAINT purchase_hold_policy_seconds_positive CHECK ((hold_seconds > 0))
);

CREATE SEQUENCE pay.purchase_hold_policy_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.purchase_hold_policy_events_seq_seq OWNED BY pay.purchase_hold_policy_events.seq;

CREATE TABLE pay.purchase_hold_releases (
    hold_id uuid NOT NULL,
    released_at timestamp with time zone DEFAULT now() NOT NULL,
    released_by text NOT NULL,
    basis text NOT NULL,
    CONSTRAINT purchase_hold_releases_actor_not_blank CHECK ((length(btrim(released_by)) > 0)),
    CONSTRAINT purchase_hold_releases_basis_ck CHECK ((basis = ANY (ARRAY['period_elapsed'::text, 'operator'::text])))
);

CREATE TABLE pay.purchase_holds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    hold_ref text NOT NULL,
    user_id uuid NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    rail text NOT NULL,
    purchased_at timestamp with time zone NOT NULL,
    recorded_by text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT purchase_holds_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT purchase_holds_rail_ck CHECK ((rail = ANY (ARRAY['card'::text, 'ach'::text, 'paypal'::text]))),
    CONSTRAINT purchase_holds_text_ck CHECK (((length(btrim(hold_ref)) > 0) AND (length(btrim(asset_id)) > 0) AND (length(btrim(recorded_by)) > 0)))
);

CREATE TABLE pay.receipt_issues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    template_version_id uuid NOT NULL,
    actor_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT receipt_issues_actor_ck CHECK ((length(btrim(actor_id)) > 0))
);

CREATE TABLE pay.receipt_template_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid,
    request_id uuid NOT NULL,
    body_hash text NOT NULL,
    version_id uuid NOT NULL,
    actor_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT receipt_template_requests_actor_ck CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT receipt_template_requests_hash_ck CHECK ((body_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE pay.receipt_template_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid,
    version integer NOT NULL,
    logo_ref text,
    accent text,
    footer text NOT NULL,
    language text NOT NULL,
    body_hash text NOT NULL,
    actor_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT receipt_template_versions_accent_ck CHECK (((accent IS NULL) OR (accent ~ '^#[0-9A-F]{6}$'::text))),
    CONSTRAINT receipt_template_versions_actor_ck CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT receipt_template_versions_footer_ck CHECK ((char_length(footer) <= 500)),
    CONSTRAINT receipt_template_versions_hash_ck CHECK ((body_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT receipt_template_versions_language_ck CHECK (((char_length(btrim(language)) >= 1) AND (char_length(btrim(language)) <= 35))),
    CONSTRAINT receipt_template_versions_logo_ck CHECK (((logo_ref IS NULL) OR ((logo_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'::text) AND (logo_ref !~ '\.\.'::text) AND (logo_ref !~ '://'::text)))),
    CONSTRAINT receipt_template_versions_version_ck CHECK ((version > 0))
);

CREATE TABLE pay.registry_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    registry text NOT NULL,
    entry_key text NOT NULL,
    action text NOT NULL,
    actor_id text NOT NULL,
    approver_id text,
    dual_control boolean NOT NULL,
    before jsonb,
    after jsonb NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT registry_events_action_known CHECK ((action = ANY (ARRAY['create'::text, 'update'::text]))),
    CONSTRAINT registry_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT registry_events_create_has_no_before CHECK (((action = 'create'::text) = (before IS NULL))),
    CONSTRAINT registry_events_dual_has_approver CHECK (((NOT dual_control) OR ((approver_id IS NOT NULL) AND (length(btrim(approver_id)) > 0) AND (lower(approver_id) <> lower(actor_id))))),
    CONSTRAINT registry_events_key_not_blank CHECK ((length(btrim(entry_key)) > 0)),
    CONSTRAINT registry_events_reason_not_blank CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT registry_events_registry_known CHECK ((registry = ANY (ARRAY['venue'::text, 'network'::text, 'wallet_route'::text])))
);

CREATE SEQUENCE pay.registry_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.registry_events_seq_seq OWNED BY pay.registry_events.seq;

CREATE TABLE pay.rest_idempotency (
    owner_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_fingerprint text NOT NULL,
    status_code integer DEFAULT 0 NOT NULL,
    response_body jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE pay.sandbox_balances (
    user_id uuid NOT NULL,
    sandbox_id uuid NOT NULL,
    asset text NOT NULL,
    amount numeric(38,18) DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sandbox_balances_amount_not_negative CHECK ((amount >= (0)::numeric))
);

CREATE TABLE pay.sandbox_events (
    id bigint NOT NULL,
    request_id text NOT NULL,
    user_id uuid NOT NULL,
    sandbox_id uuid NOT NULL,
    kind text NOT NULL,
    asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sandbox_events_amount_not_negative CHECK ((amount >= (0)::numeric)),
    CONSTRAINT sandbox_events_kind_known CHECK ((kind = ANY (ARRAY['fund'::text, 'reset'::text])))
);

CREATE SEQUENCE pay.sandbox_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.sandbox_events_id_seq OWNED BY pay.sandbox_events.id;

CREATE TABLE pay.screening_case_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    subject_kind text NOT NULL,
    subject_key text NOT NULL,
    action text NOT NULL,
    actor_id text NOT NULL,
    approver_id text,
    from_status text NOT NULL,
    to_status text NOT NULL,
    decision text,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT screening_case_events_action_known CHECK ((action = ANY (ARRAY['release'::text, 'uphold'::text, 'rescreen'::text, 'release_spent'::text]))),
    CONSTRAINT screening_case_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT screening_case_events_key_ck CHECK ((subject_key ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT screening_case_events_reason_not_blank CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE pay.screening_case_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.screening_case_events_seq_seq OWNED BY pay.screening_case_events.seq;

CREATE TABLE pay.screening_cases (
    subject_kind text NOT NULL,
    subject_key text NOT NULL,
    status text NOT NULL,
    factors jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    party_ref text,
    amount text,
    asset_id text,
    provider text,
    decision text,
    decided_by text,
    approver_id text,
    decision_reason text,
    decided_at timestamp with time zone,
    release_expires_at timestamp with time zone,
    release_consumed_at timestamp with time zone,
    release_spent_for text,
    CONSTRAINT screening_cases_amount_ck CHECK (((amount IS NULL) OR (amount ~ '^[0-9]+(\.[0-9]{1,18})?$'::text))),
    CONSTRAINT screening_cases_decision_ck CHECK ((((decision IS NULL) AND (decided_by IS NULL) AND (decided_at IS NULL) AND (decision_reason IS NULL) AND (approver_id IS NULL) AND (release_expires_at IS NULL) AND (release_consumed_at IS NULL)) OR ((decision = ANY (ARRAY['released'::text, 'upheld'::text])) AND (decided_by IS NOT NULL) AND (length(btrim(decided_by)) > 0) AND (decided_at IS NOT NULL) AND (decision_reason IS NOT NULL) AND (length(btrim(decision_reason)) > 0)))),
    CONSTRAINT screening_cases_factors_ck CHECK ((jsonb_typeof(factors) = 'array'::text)),
    CONSTRAINT screening_cases_key_ck CHECK ((subject_key ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT screening_cases_kind_ck CHECK ((subject_kind = ANY (ARRAY['payout'::text, 'withdrawal'::text]))),
    CONSTRAINT screening_cases_release_ck CHECK (((decision IS DISTINCT FROM 'released'::text) OR ((status = ANY (ARRAY['review'::text, 'unavailable'::text])) AND (approver_id IS NOT NULL) AND (lower(approver_id) <> lower(decided_by)) AND (release_expires_at IS NOT NULL) AND (party_ref IS NOT NULL) AND (amount IS NOT NULL) AND (asset_id IS NOT NULL)))),
    CONSTRAINT screening_cases_status_ck CHECK ((status = ANY (ARRAY['clear'::text, 'review'::text, 'refuse'::text, 'unavailable'::text]))),
    CONSTRAINT screening_cases_upheld_no_grant_ck CHECK (((decision IS DISTINCT FROM 'upheld'::text) OR ((release_expires_at IS NULL) AND (release_consumed_at IS NULL))))
);

CREATE TABLE pay.settlements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    "window" text NOT NULL,
    asset_id text NOT NULL,
    gross numeric(38,18) NOT NULL,
    fees numeric(38,18) NOT NULL,
    net numeric(38,18) NOT NULL,
    payout_method text,
    payout_ref text,
    payout_attempts integer DEFAULT 0 NOT NULL,
    status pay.settlement_status DEFAULT 'pending'::pay.settlement_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    settled_at timestamp with time zone,
    failed_at timestamp with time zone,
    failure_code text,
    CONSTRAINT settlements_attempts_non_negative_ck CHECK ((payout_attempts >= 0)),
    CONSTRAINT settlements_conserved_ck CHECK (((gross >= (0)::numeric) AND (fees >= (0)::numeric) AND (net >= (0)::numeric) AND ((fees + net) = gross))),
    CONSTRAINT settlements_failure_code_ck CHECK (((failure_code IS NULL) OR (failure_code ~ '^[a-z][a-z0-9._]{0,63}$'::text))),
    CONSTRAINT settlements_net_positive_ck CHECK ((net > (0)::numeric)),
    CONSTRAINT settlements_payout_paired_ck CHECK (((status <> 'paid_out'::pay.settlement_status) OR ((payout_method IS NOT NULL) AND (payout_ref IS NOT NULL))))
);

CREATE TABLE pay.stores (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_hash text NOT NULL,
    name text NOT NULL,
    address text,
    timezone text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT stores_actor_not_blank CHECK ((length(btrim(created_by)) > 0)),
    CONSTRAINT stores_address_length CHECK (((address IS NULL) OR ((length(btrim(address)) >= 1) AND (length(btrim(address)) <= 300)))),
    CONSTRAINT stores_name_length CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 80))),
    CONSTRAINT stores_request_hash_format CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT stores_status_known CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text]))),
    CONSTRAINT stores_timezone_length CHECK (((length(timezone) >= 1) AND (length(timezone) <= 64)))
);

CREATE TABLE pay.subscription_create_idempotency (
    merchant_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    request_fingerprint text NOT NULL,
    subscription_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT subscription_create_idempotency_fingerprint_ck CHECK ((char_length(btrim(request_fingerprint)) > 0)),
    CONSTRAINT subscription_create_idempotency_key_len_ck CHECK ((((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 255)) AND (idempotency_key = btrim(idempotency_key))))
);

CREATE TABLE pay.subscription_executions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subscription_id uuid NOT NULL,
    occurrence integer NOT NULL,
    amount numeric(38,18) NOT NULL,
    status pay.subscription_execution_status DEFAULT 'pending'::pay.subscription_execution_status NOT NULL,
    payment_id uuid,
    ledger_tx_id text,
    rejection_code text,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    attempt_count integer DEFAULT 1 NOT NULL,
    exhausted_at timestamp with time zone,
    last_attempt_at timestamp with time zone,
    idempotency_key text,
    notify_status text,
    notify_code text,
    notified_at timestamp with time zone,
    CONSTRAINT subscription_executions_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT subscription_executions_attempts_positive CHECK ((attempt_count >= 1)),
    CONSTRAINT subscription_executions_not_both_settled_and_exhausted CHECK (((settled_at IS NULL) OR (exhausted_at IS NULL))),
    CONSTRAINT subscription_executions_notify_status_named CHECK (((notify_status IS NULL) OR (notify_status = ANY (ARRAY['attempted'::text, 'skipped_unwired'::text, 'failed'::text])))),
    CONSTRAINT subscription_executions_occurrence_nonneg CHECK ((occurrence >= 0))
);

CREATE TABLE pay.subscription_mandates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    customer_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    ceiling numeric(38,18),
    cadence pay.subscription_cadence NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    rail_adapter text,
    rail_mandate_ref text,
    status pay.mandate_status DEFAULT 'active'::pay.mandate_status NOT NULL,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT subscription_mandates_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT subscription_mandates_asset_id_not_blank CHECK ((length(btrim(asset_id)) > 0)),
    CONSTRAINT subscription_mandates_ceiling_ok CHECK (((ceiling IS NULL) OR (ceiling >= amount))),
    CONSTRAINT subscription_mandates_customer_id_not_blank CHECK ((length(btrim(customer_id)) > 0)),
    CONSTRAINT subscription_mandates_ends_after_starts CHECK (((ends_at IS NULL) OR (ends_at > starts_at)))
);

CREATE TABLE pay.subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    mandate_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    customer_id text NOT NULL,
    next_run_at timestamp with time zone NOT NULL,
    status pay.subscription_status DEFAULT 'active'::pay.subscription_status NOT NULL,
    cancelled_at timestamp with time zone,
    path text DEFAULT 'crypto_invoice'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    anchor_at timestamp with time zone,
    anchor_occurrence integer DEFAULT 0 NOT NULL,
    paused_at timestamp with time zone,
    resumed_at timestamp with time zone,
    stalled_at timestamp with time zone,
    stall_reason text,
    price_id uuid,
    CONSTRAINT subscriptions_anchor_occurrence_nonneg CHECK ((anchor_occurrence >= 0)),
    CONSTRAINT subscriptions_path_not_blank CHECK ((length(btrim(path)) > 0)),
    CONSTRAINT subscriptions_stall_is_complete CHECK (((stall_reason IS NULL) = (stalled_at IS NULL))),
    CONSTRAINT subscriptions_stall_reason_named CHECK (((stall_reason IS NULL) OR (length(btrim(stall_reason)) > 0)))
);

CREATE TABLE pay.travel_rule_inbound_rule_events (
    seq bigint NOT NULL,
    asset_id text NOT NULL,
    applies boolean NOT NULL,
    threshold numeric(38,18),
    fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT travel_rule_inbound_rule_fields_ck CHECK ((jsonb_typeof(fields) = 'array'::text)),
    CONSTRAINT travel_rule_inbound_rule_reason_ck CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500))),
    CONSTRAINT travel_rule_inbound_rule_threshold_ck CHECK (((applies AND (threshold IS NOT NULL) AND (threshold > (0)::numeric)) OR ((NOT applies) AND (threshold IS NULL))))
);

CREATE SEQUENCE pay.travel_rule_inbound_rule_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.travel_rule_inbound_rule_events_seq_seq OWNED BY pay.travel_rule_inbound_rule_events.seq;

CREATE TABLE pay.travel_rule_messages (
    seq bigint NOT NULL,
    transfer_id uuid NOT NULL,
    direction text DEFAULT 'outgoing'::text NOT NULL,
    key_id text NOT NULL,
    iv bytea NOT NULL,
    auth_tag bytea NOT NULL,
    ciphertext bytea NOT NULL,
    missing_fields jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT travel_rule_messages_direction_ck CHECK ((direction = 'outgoing'::text)),
    CONSTRAINT travel_rule_messages_shape_ck CHECK (((length(iv) = 12) AND (length(auth_tag) = 16) AND (length(ciphertext) > 0)))
);

CREATE SEQUENCE pay.travel_rule_messages_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.travel_rule_messages_seq_seq OWNED BY pay.travel_rule_messages.seq;

CREATE TABLE pay.travel_rule_rule_events (
    seq bigint NOT NULL,
    region text NOT NULL,
    entity text NOT NULL,
    asset_id text NOT NULL,
    applies boolean NOT NULL,
    threshold numeric(38,18),
    fields jsonb NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT travel_rule_rule_entity_ck CHECK ((entity = ANY (ARRAY['individual'::text, 'business'::text]))),
    CONSTRAINT travel_rule_rule_fields_array CHECK ((jsonb_typeof(fields) = 'array'::text)),
    CONSTRAINT travel_rule_rule_fields_when_applies CHECK (((NOT applies) OR (jsonb_array_length(fields) > 0))),
    CONSTRAINT travel_rule_rule_region_ck CHECK (((region = '*'::text) OR (region ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'::text))),
    CONSTRAINT travel_rule_rule_text_ck CHECK (((length(btrim(asset_id)) > 0) AND (length(btrim(reason)) > 0) AND (length(btrim(set_by)) > 0))),
    CONSTRAINT travel_rule_rule_threshold_ck CHECK (((applies AND (threshold IS NOT NULL) AND (threshold >= (0)::numeric)) OR ((NOT applies) AND (threshold IS NULL))))
);

CREATE SEQUENCE pay.travel_rule_rule_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.travel_rule_rule_events_seq_seq OWNED BY pay.travel_rule_rule_events.seq;

CREATE TABLE pay.travel_rule_transfers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    withdrawal_id uuid NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    network_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    region text NOT NULL,
    entity text NOT NULL,
    assessment text NOT NULL,
    rule_seq bigint NOT NULL,
    required_fields jsonb NOT NULL,
    opened_by text NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT travel_rule_transfers_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT travel_rule_transfers_assessment_ck CHECK ((assessment = ANY (ARRAY['required'::text, 'not_required'::text]))),
    CONSTRAINT travel_rule_transfers_entity_ck CHECK ((entity = ANY (ARRAY['individual'::text, 'business'::text])))
);

CREATE TABLE pay.travel_rule_transitions (
    seq bigint NOT NULL,
    transfer_id uuid NOT NULL,
    from_status text,
    to_status text NOT NULL,
    source text NOT NULL,
    actor text NOT NULL,
    reason text,
    wait_deadline timestamp with time zone,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT travel_rule_transitions_actor_not_blank CHECK ((length(btrim(actor)) > 0)),
    CONSTRAINT travel_rule_transitions_source_ck CHECK ((source = ANY (ARRAY['system'::text, 'counterparty'::text, 'operator'::text]))),
    CONSTRAINT travel_rule_transitions_status_ck CHECK ((to_status = ANY (ARRAY['started'::text, 'pending'::text, 'review'::text, 'repair'::text, 'accepted'::text, 'completed'::text, 'rejected'::text, 'not_required'::text, 'provider_unavailable'::text, 'blocking_time_expired'::text, 'canceled'::text, 'failed'::text])))
);

CREATE SEQUENCE pay.travel_rule_transitions_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.travel_rule_transitions_seq_seq OWNED BY pay.travel_rule_transitions.seq;

CREATE TABLE pay.travel_rule_wait_limit_events (
    seq bigint NOT NULL,
    pending_seconds integer NOT NULL,
    repair_seconds integer NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT travel_rule_wait_actor_not_blank CHECK ((length(btrim(set_by)) > 0)),
    CONSTRAINT travel_rule_wait_pending_positive CHECK ((pending_seconds > 0)),
    CONSTRAINT travel_rule_wait_repair_positive CHECK ((repair_seconds > 0))
);

CREATE SEQUENCE pay.travel_rule_wait_limit_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.travel_rule_wait_limit_events_seq_seq OWNED BY pay.travel_rule_wait_limit_events.seq;

CREATE TABLE pay.utxo_consolidation_outcomes (
    consolidation_id uuid NOT NULL,
    outcome text NOT NULL,
    txid text,
    failure_code text,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT utxo_outcomes_outcome_ck CHECK ((((outcome = 'broadcast'::text) AND (txid IS NOT NULL) AND (failure_code IS NULL)) OR ((outcome = 'failed'::text) AND (txid IS NULL) AND (failure_code IS NOT NULL))))
);

CREATE TABLE pay.utxo_consolidations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    intent_ref text NOT NULL,
    wallet_id uuid NOT NULL,
    inputs jsonb NOT NULL,
    input_count integer NOT NULL,
    total_amount numeric(38,18) NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT utxo_consolidations_actor_not_blank CHECK ((length(btrim(created_by)) > 0)),
    CONSTRAINT utxo_consolidations_count_ck CHECK (((input_count >= 2) AND (total_amount > (0)::numeric))),
    CONSTRAINT utxo_consolidations_inputs_array CHECK ((jsonb_typeof(inputs) = 'array'::text)),
    CONSTRAINT utxo_consolidations_ref_shape CHECK ((intent_ref ~ '^[A-Za-z0-9:_.-]{1,128}$'::text))
);

CREATE TABLE pay.utxo_label_events (
    seq bigint NOT NULL,
    utxo_id uuid NOT NULL,
    label text,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT utxo_label_events_actor_not_blank CHECK ((length(btrim(set_by)) > 0))
);

CREATE SEQUENCE pay.utxo_label_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.utxo_label_events_seq_seq OWNED BY pay.utxo_label_events.seq;

CREATE TABLE pay.utxo_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    wallet_id uuid NOT NULL,
    txid text NOT NULL,
    vout integer NOT NULL,
    amount numeric(38,18) NOT NULL,
    confirmations integer NOT NULL,
    state text NOT NULL,
    label text,
    first_seen_at timestamp with time zone NOT NULL,
    last_seen_at timestamp with time zone NOT NULL,
    CONSTRAINT utxo_records_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT utxo_records_label_ck CHECK (((label IS NULL) OR (length(btrim(label)) > 0))),
    CONSTRAINT utxo_records_state_ck CHECK ((state = ANY (ARRAY['available'::text, 'reserved'::text, 'spent'::text]))),
    CONSTRAINT utxo_records_vout_ck CHECK (((vout >= 0) AND (confirmations >= 0)))
);

CREATE TABLE pay.utxo_trigger_events (
    seq bigint NOT NULL,
    network_id text NOT NULL,
    min_utxo_count integer,
    fee_below numeric(38,18),
    fee_unit text,
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT utxo_trigger_count_ck CHECK (((min_utxo_count IS NULL) OR (min_utxo_count >= 2))),
    CONSTRAINT utxo_trigger_fee_ck CHECK ((((fee_below IS NULL) AND (fee_unit IS NULL)) OR ((fee_below > (0)::numeric) AND (fee_unit IS NOT NULL) AND (length(btrim(fee_unit)) > 0)))),
    CONSTRAINT utxo_trigger_one_set_ck CHECK (((min_utxo_count IS NOT NULL) OR (fee_below IS NOT NULL))),
    CONSTRAINT utxo_trigger_text_ck CHECK (((length(btrim(reason)) > 0) AND (length(btrim(set_by)) > 0)))
);

CREATE SEQUENCE pay.utxo_trigger_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.utxo_trigger_events_seq_seq OWNED BY pay.utxo_trigger_events.seq;

CREATE TABLE pay.venue_registry (
    venue_id text NOT NULL,
    display_name text NOT NULL,
    mode text DEFAULT 'disabled'::text NOT NULL,
    priority integer NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    min_order text,
    max_order text,
    supported_pairs jsonb DEFAULT '[]'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text NOT NULL,
    CONSTRAINT venue_registry_enabled_needs_testnet CHECK (((NOT enabled) OR (mode = 'testnet'::text))),
    CONSTRAINT venue_registry_id_shape CHECK ((venue_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text)),
    CONSTRAINT venue_registry_max_order_decimal CHECK (((max_order IS NULL) OR (max_order ~ '^[0-9]+(\.[0-9]{1,18})?$'::text))),
    CONSTRAINT venue_registry_min_order_decimal CHECK (((min_order IS NULL) OR (min_order ~ '^[0-9]+(\.[0-9]{1,18})?$'::text))),
    CONSTRAINT venue_registry_mode_no_live CHECK ((mode = ANY (ARRAY['disabled'::text, 'testnet'::text]))),
    CONSTRAINT venue_registry_name_not_blank CHECK ((length(btrim(display_name)) > 0)),
    CONSTRAINT venue_registry_pairs_array CHECK ((jsonb_typeof(supported_pairs) = 'array'::text)),
    CONSTRAINT venue_registry_priority_range CHECK ((priority >= 0)),
    CONSTRAINT venue_registry_updated_by_not_blank CHECK ((length(btrim(updated_by)) > 0)),
    CONSTRAINT venue_registry_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.wallet_routes (
    route_id uuid DEFAULT gen_random_uuid() NOT NULL,
    asset_code text NOT NULL,
    network_id text NOT NULL,
    payout_allowed boolean DEFAULT false NOT NULL,
    merchant_allow jsonb DEFAULT '[]'::jsonb NOT NULL,
    merchant_deny jsonb DEFAULT '[]'::jsonb NOT NULL,
    max_single_payout text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text NOT NULL,
    CONSTRAINT wallet_routes_allow_array CHECK ((jsonb_typeof(merchant_allow) = 'array'::text)),
    CONSTRAINT wallet_routes_asset_shape CHECK ((asset_code ~ '^[A-Z0-9]{1,16}$'::text)),
    CONSTRAINT wallet_routes_deny_array CHECK ((jsonb_typeof(merchant_deny) = 'array'::text)),
    CONSTRAINT wallet_routes_max_payout_decimal CHECK (((max_single_payout IS NULL) OR (max_single_payout ~ '^[0-9]+(\.[0-9]{1,18})?$'::text))),
    CONSTRAINT wallet_routes_updated_by_not_blank CHECK ((length(btrim(updated_by)) > 0)),
    CONSTRAINT wallet_routes_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.withdrawal_approval_decisions (
    request_id uuid NOT NULL,
    approver_id text NOT NULL,
    decision text NOT NULL,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_approval_decisions_ck CHECK (((decision = ANY (ARRAY['approve'::text, 'reject'::text])) AND (length(btrim(approver_id)) > 0)))
);

CREATE TABLE pay.withdrawal_approval_events (
    seq bigint NOT NULL,
    request_id uuid NOT NULL,
    kind text NOT NULL,
    actor_id text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_approval_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0))
);

CREATE SEQUENCE pay.withdrawal_approval_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.withdrawal_approval_events_seq_seq OWNED BY pay.withdrawal_approval_events.seq;

CREATE TABLE pay.withdrawal_approval_policy_events (
    seq bigint NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    active boolean NOT NULL,
    team_account_id uuid NOT NULL,
    required_approvals integer NOT NULL,
    threshold numeric(38,18) NOT NULL,
    window_seconds integer NOT NULL,
    expiry_seconds integer NOT NULL,
    hold_at_submit boolean NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_approval_policy_expiry_positive CHECK ((expiry_seconds > 0)),
    CONSTRAINT withdrawal_approval_policy_required_positive CHECK ((required_approvals >= 1)),
    CONSTRAINT withdrawal_approval_policy_text_ck CHECK (((length(btrim(asset_id)) > 0) AND (length(btrim(set_by)) > 0))),
    CONSTRAINT withdrawal_approval_policy_threshold_positive CHECK ((threshold > (0)::numeric)),
    CONSTRAINT withdrawal_approval_policy_window_positive CHECK ((window_seconds > 0))
);

CREATE SEQUENCE pay.withdrawal_approval_policy_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.withdrawal_approval_policy_events_seq_seq OWNED BY pay.withdrawal_approval_policy_events.seq;

CREATE TABLE pay.withdrawal_approval_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    client_ref text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    rail text NOT NULL,
    destination jsonb NOT NULL,
    team_account_id uuid NOT NULL,
    required_approvals integer NOT NULL,
    hold_at_submit boolean NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    failure_code text,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    network_id text,
    quote_ref text,
    CONSTRAINT withdrawal_approval_requests_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT withdrawal_approval_requests_ref_ck CHECK ((length(btrim(client_ref)) > 0)),
    CONSTRAINT withdrawal_approval_requests_required_positive CHECK ((required_approvals >= 1)),
    CONSTRAINT withdrawal_approval_requests_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'executed'::text, 'rejected'::text, 'expired'::text, 'canceled'::text, 'failed'::text])))
);

CREATE TABLE pay.withdrawal_limit_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    tier text NOT NULL,
    asset_id text NOT NULL,
    action text NOT NULL,
    actor_id text NOT NULL,
    approver_id text,
    dual_control boolean NOT NULL,
    before jsonb,
    after jsonb,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_limit_events_action_known CHECK ((action = ANY (ARRAY['set'::text, 'clear'::text]))),
    CONSTRAINT withdrawal_limit_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT withdrawal_limit_events_clear_has_no_after CHECK (((action = 'clear'::text) = (after IS NULL))),
    CONSTRAINT withdrawal_limit_events_dual_has_approver CHECK (((NOT dual_control) OR ((approver_id IS NOT NULL) AND (length(btrim(approver_id)) > 0) AND (lower(approver_id) <> lower(actor_id))))),
    CONSTRAINT withdrawal_limit_events_reason_not_blank CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE pay.withdrawal_limit_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.withdrawal_limit_events_seq_seq OWNED BY pay.withdrawal_limit_events.seq;

CREATE TABLE pay.withdrawal_limits (
    tier text NOT NULL,
    asset_id text NOT NULL,
    per_tx text,
    rolling_24h text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text NOT NULL,
    CONSTRAINT withdrawal_limits_asset_not_blank CHECK ((length(btrim(asset_id)) > 0)),
    CONSTRAINT withdrawal_limits_both_or_neither CHECK (((per_tx IS NULL) = (rolling_24h IS NULL))),
    CONSTRAINT withdrawal_limits_per_tx_decimal CHECK (((per_tx IS NULL) OR ((per_tx ~ '^[0-9]+(\.[0-9]{1,18})?$'::text) AND ((per_tx)::numeric > (0)::numeric)))),
    CONSTRAINT withdrawal_limits_per_tx_within_rolling CHECK (((per_tx IS NULL) OR ((per_tx)::numeric <= (rolling_24h)::numeric))),
    CONSTRAINT withdrawal_limits_rolling_decimal CHECK (((rolling_24h IS NULL) OR ((rolling_24h ~ '^[0-9]+(\.[0-9]{1,18})?$'::text) AND ((rolling_24h)::numeric > (0)::numeric)))),
    CONSTRAINT withdrawal_limits_tier_known CHECK ((tier = ANY (ARRAY['none'::text, 'basic'::text, 'full'::text, 'institutional'::text]))),
    CONSTRAINT withdrawal_limits_updated_by_not_blank CHECK ((length(btrim(updated_by)) > 0)),
    CONSTRAINT withdrawal_limits_version_positive CHECK ((version >= 1))
);

CREATE TABLE pay.withdrawal_network_rule_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    asset_id text NOT NULL,
    network_id text NOT NULL,
    action text NOT NULL,
    actor_id text NOT NULL,
    approver_id text,
    dual_control boolean NOT NULL,
    before jsonb,
    after jsonb NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_network_rule_events_action_ck CHECK ((action = ANY (ARRAY['create'::text, 'update'::text]))),
    CONSTRAINT withdrawal_network_rule_events_actor_ck CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT withdrawal_network_rule_events_create_ck CHECK (((action = 'create'::text) = (before IS NULL))),
    CONSTRAINT withdrawal_network_rule_events_dual_ck CHECK (((NOT dual_control) OR ((approver_id IS NOT NULL) AND (length(btrim(approver_id)) > 0) AND (lower(approver_id) <> lower(actor_id))))),
    CONSTRAINT withdrawal_network_rule_events_reason_ck CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE pay.withdrawal_network_rule_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.withdrawal_network_rule_events_seq_seq OWNED BY pay.withdrawal_network_rule_events.seq;

CREATE TABLE pay.withdrawal_network_rules (
    asset_id text NOT NULL,
    network_id text NOT NULL,
    minimum text NOT NULL,
    maximum text NOT NULL,
    step text NOT NULL,
    tag text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_network_rules_amounts_ck CHECK (((minimum ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'::text) AND (maximum ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'::text) AND (step ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'::text) AND ((step)::numeric > (0)::numeric) AND ((minimum)::numeric >= (step)::numeric) AND ((maximum)::numeric >= (minimum)::numeric) AND (((minimum)::numeric % (step)::numeric) = (0)::numeric) AND (((maximum)::numeric % (step)::numeric) = (0)::numeric))),
    CONSTRAINT withdrawal_network_rules_ids_ck CHECK (((asset_id ~ '^[A-Za-z0-9]{1,16}$'::text) AND (network_id ~ '^[A-Za-z0-9_-]{1,32}$'::text))),
    CONSTRAINT withdrawal_network_rules_set_by_ck CHECK ((length(btrim(set_by)) > 0)),
    CONSTRAINT withdrawal_network_rules_tag_ck CHECK ((tag = ANY (ARRAY['none'::text, 'required'::text]))),
    CONSTRAINT withdrawal_network_rules_version_ck CHECK ((version >= 1))
);

CREATE TABLE pay.withdrawal_quote_acceptances (
    quote_id uuid NOT NULL,
    user_id uuid NOT NULL,
    client_ref text NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_quote_acceptances_ref_not_blank CHECK ((length(btrim(client_ref)) > 0))
);

CREATE TABLE pay.withdrawal_quote_policy_events (
    seq bigint NOT NULL,
    fee_mode text NOT NULL,
    ttl_seconds integer NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_quote_policy_actor_not_blank CHECK ((length(btrim(set_by)) > 0)),
    CONSTRAINT withdrawal_quote_policy_mode_ck CHECK ((fee_mode = ANY (ARRAY['on_top'::text, 'deducted'::text]))),
    CONSTRAINT withdrawal_quote_policy_ttl_positive CHECK ((ttl_seconds > 0))
);

CREATE SEQUENCE pay.withdrawal_quote_policy_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.withdrawal_quote_policy_events_seq_seq OWNED BY pay.withdrawal_quote_policy_events.seq;

CREATE TABLE pay.withdrawal_quotes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    quote_ref text NOT NULL,
    asset_id text NOT NULL,
    network_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    fee_mode text NOT NULL,
    fee_components jsonb NOT NULL,
    fee_total numeric(38,18) NOT NULL,
    net_amount numeric(38,18) NOT NULL,
    total_debit numeric(38,18) NOT NULL,
    fee_source text NOT NULL,
    registry_version integer NOT NULL,
    quoted_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT withdrawal_quotes_amount_positive CHECK (((amount > (0)::numeric) AND (net_amount > (0)::numeric) AND (fee_total >= (0)::numeric))),
    CONSTRAINT withdrawal_quotes_components_array CHECK ((jsonb_typeof(fee_components) = 'array'::text)),
    CONSTRAINT withdrawal_quotes_expiry_after_quote CHECK ((expires_at > quoted_at)),
    CONSTRAINT withdrawal_quotes_mode_ck CHECK ((fee_mode = ANY (ARRAY['on_top'::text, 'deducted'::text]))),
    CONSTRAINT withdrawal_quotes_text_ck CHECK (((length(btrim(quote_ref)) > 0) AND (length(btrim(asset_id)) > 0) AND (length(btrim(fee_source)) > 0)))
);

CREATE TABLE pay.withdrawal_rail_attempts (
    withdrawal_id uuid NOT NULL,
    attempt integer NOT NULL,
    outcome text NOT NULL,
    rail_ref text,
    confirmations integer,
    CONSTRAINT withdrawal_rail_attempts_attempt_check CHECK ((attempt >= 0)),
    CONSTRAINT withdrawal_rail_attempts_check CHECK (((outcome = 'accepted'::text) = ((rail_ref IS NOT NULL) AND (length(btrim(rail_ref)) > 0)))),
    CONSTRAINT withdrawal_rail_attempts_confirmations_check CHECK ((confirmations >= 0)),
    CONSTRAINT withdrawal_rail_attempts_outcome_check CHECK ((outcome = ANY (ARRAY['requested'::text, 'accepted'::text, 'refused'::text])))
);

CREATE TABLE pay.withdrawal_return_credits (
    withdrawal_id uuid NOT NULL,
    approved_by text NOT NULL,
    note text NOT NULL,
    ledger_withdrawal_id text NOT NULL,
    approved_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_return_credits_text_ck CHECK (((length(btrim(approved_by)) > 0) AND (length(btrim(note)) > 0) AND (length(btrim(ledger_withdrawal_id)) > 0)))
);

CREATE TABLE pay.withdrawal_return_events (
    seq bigint NOT NULL,
    withdrawal_id uuid NOT NULL,
    kind text NOT NULL,
    actor_id text NOT NULL,
    detail jsonb NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_return_events_actor_not_blank CHECK ((length(btrim(actor_id)) > 0))
);

CREATE SEQUENCE pay.withdrawal_return_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE pay.withdrawal_return_events_seq_seq OWNED BY pay.withdrawal_return_events.seq;

CREATE TABLE pay.withdrawal_return_postings (
    withdrawal_id uuid NOT NULL,
    ledger_tx_id text NOT NULL,
    posted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_return_postings_tx_ck CHECK ((length(btrim(ledger_tx_id)) > 0))
);

CREATE TABLE pay.withdrawal_returns (
    withdrawal_id uuid NOT NULL,
    return_ref text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    reason text NOT NULL,
    state text DEFAULT 'parked'::text NOT NULL,
    blocker text NOT NULL,
    recorded_by text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    reason_code text,
    CONSTRAINT withdrawal_returns_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT withdrawal_returns_reason_code_ck CHECK (((reason_code IS NULL) OR (reason_code = ANY (ARRAY['destination_rejected'::text, 'network_returned'::text, 'other'::text])))),
    CONSTRAINT withdrawal_returns_state_ck CHECK ((state = 'parked'::text)),
    CONSTRAINT withdrawal_returns_text_ck CHECK (((length(btrim(return_ref)) > 0) AND (length(btrim(reason)) > 0) AND (length(btrim(blocker)) > 0) AND (length(btrim(recorded_by)) > 0)))
);

CREATE TABLE pay.withdrawals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    rail text NOT NULL,
    destination jsonb NOT NULL,
    client_ref text NOT NULL,
    rail_ref text,
    attempts integer DEFAULT 0 NOT NULL,
    failure_code text,
    status pay.withdrawal_status DEFAULT 'pending'::pay.withdrawal_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    dispatch_journaled boolean,
    network_id text,
    quote_ref text,
    fee numeric(38,18),
    hold_attempted_at timestamp with time zone,
    CONSTRAINT withdrawals_amount_positive_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT withdrawals_attempts_non_negative_ck CHECK ((attempts >= 0)),
    CONSTRAINT withdrawals_quoted_send_ck CHECK ((((quote_ref IS NULL) AND (fee IS NULL) AND (network_id IS NULL)) OR ((quote_ref IS NOT NULL) AND (fee IS NOT NULL) AND (network_id IS NOT NULL) AND (fee >= (0)::numeric) AND (length(btrim(quote_ref)) > 0) AND (length(btrim(network_id)) > 0)))),
    CONSTRAINT withdrawals_sent_ref_ck CHECK (((status <> 'sent'::pay.withdrawal_status) OR (rail_ref IS NOT NULL)))
);

ALTER TABLE ONLY pay.account_control_audit ALTER COLUMN sequence SET DEFAULT nextval('pay.account_control_audit_sequence_seq'::regclass);

ALTER TABLE ONLY pay.allowlist_events ALTER COLUMN seq SET DEFAULT nextval('pay.allowlist_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.allowlist_mode_events ALTER COLUMN seq SET DEFAULT nextval('pay.allowlist_mode_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.allowlist_onetime_policy_events ALTER COLUMN seq SET DEFAULT nextval('pay.allowlist_onetime_policy_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.allowlist_quorum_events ALTER COLUMN seq SET DEFAULT nextval('pay.allowlist_quorum_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.business_category_events ALTER COLUMN seq SET DEFAULT nextval('pay.business_category_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.confirmation_override_approvals ALTER COLUMN seq SET DEFAULT nextval('pay.confirmation_override_approvals_seq_seq'::regclass);

ALTER TABLE ONLY pay.control_audit ALTER COLUMN seq SET DEFAULT nextval('pay.control_audit_seq_seq'::regclass);

ALTER TABLE ONLY pay.control_changes ALTER COLUMN seq SET DEFAULT nextval('pay.control_changes_seq_seq'::regclass);

ALTER TABLE ONLY pay.control_limit_requests ALTER COLUMN seq SET DEFAULT nextval('pay.control_limit_requests_seq_seq'::regclass);

ALTER TABLE ONLY pay.control_payout_approvals ALTER COLUMN seq SET DEFAULT nextval('pay.control_payout_approvals_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_approver_events ALTER COLUMN seq SET DEFAULT nextval('pay.custody_approver_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_deposit_setting_events ALTER COLUMN seq SET DEFAULT nextval('pay.custody_deposit_setting_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_deposit_travel_rule_events ALTER COLUMN seq SET DEFAULT nextval('pay.custody_deposit_travel_rule_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_events ALTER COLUMN seq SET DEFAULT nextval('pay.custody_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_lifecycle_timeout_events ALTER COLUMN seq SET DEFAULT nextval('pay.custody_lifecycle_timeout_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_reverse_approvals ALTER COLUMN seq SET DEFAULT nextval('pay.custody_reverse_approvals_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_stuck_threshold_events ALTER COLUMN seq SET DEFAULT nextval('pay.custody_stuck_threshold_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_sweep_policy_events ALTER COLUMN seq SET DEFAULT nextval('pay.custody_sweep_policy_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_task_events ALTER COLUMN seq SET DEFAULT nextval('pay.custody_task_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_task_quorum_events ALTER COLUMN seq SET DEFAULT nextval('pay.custody_task_quorum_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_tx_action_outcomes ALTER COLUMN seq SET DEFAULT nextval('pay.custody_tx_action_outcomes_seq_seq'::regclass);

ALTER TABLE ONLY pay.custody_tx_notes ALTER COLUMN seq SET DEFAULT nextval('pay.custody_tx_notes_seq_seq'::regclass);

ALTER TABLE ONLY pay.fraud_review_decisions ALTER COLUMN decision_id SET DEFAULT nextval('pay.fraud_review_decisions_decision_id_seq'::regclass);

ALTER TABLE ONLY pay.gas_policy_events ALTER COLUMN seq SET DEFAULT nextval('pay.gas_policy_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.gas_refuels ALTER COLUMN seq SET DEFAULT nextval('pay.gas_refuels_seq_seq'::regclass);

ALTER TABLE ONLY pay.halt_events ALTER COLUMN id SET DEFAULT nextval('pay.halt_events_id_seq'::regclass);

ALTER TABLE ONLY pay.kyb_application_events ALTER COLUMN seq SET DEFAULT nextval('pay.kyb_application_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.kyb_documents ALTER COLUMN seq SET DEFAULT nextval('pay.kyb_documents_seq_seq'::regclass);

ALTER TABLE ONLY pay.merchant_kyb_events ALTER COLUMN seq SET DEFAULT nextval('pay.merchant_kyb_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.merchant_notification_preference_events ALTER COLUMN seq SET DEFAULT nextval('pay.merchant_notification_preference_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.merchant_pricing_events ALTER COLUMN seq SET DEFAULT nextval('pay.merchant_pricing_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.merchant_profile_changes ALTER COLUMN seq SET DEFAULT nextval('pay.merchant_profile_changes_seq_seq'::regclass);

ALTER TABLE ONLY pay.merchant_status_events ALTER COLUMN seq SET DEFAULT nextval('pay.merchant_status_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.merchant_team_events ALTER COLUMN seq SET DEFAULT nextval('pay.merchant_team_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.metrics_dirty ALTER COLUMN id SET DEFAULT nextval('pay.metrics_dirty_id_seq'::regclass);

ALTER TABLE ONLY pay.network_fee_settings_events ALTER COLUMN seq SET DEFAULT nextval('pay.network_fee_settings_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.operator_merchant_notes ALTER COLUMN seq SET DEFAULT nextval('pay.operator_merchant_notes_seq_seq'::regclass);

ALTER TABLE ONLY pay.payment_admission_outcomes ALTER COLUMN id SET DEFAULT nextval('pay.payment_admission_outcomes_id_seq'::regclass);

ALTER TABLE ONLY pay.payment_events ALTER COLUMN seq SET DEFAULT nextval('pay.payment_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.payout_late_sends ALTER COLUMN id SET DEFAULT nextval('pay.payout_late_sends_id_seq'::regclass);

ALTER TABLE ONLY pay.payout_outcomes ALTER COLUMN id SET DEFAULT nextval('pay.payout_outcomes_id_seq'::regclass);

ALTER TABLE ONLY pay.provider_terms_events ALTER COLUMN seq SET DEFAULT nextval('pay.provider_terms_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.purchase_hold_policy_events ALTER COLUMN seq SET DEFAULT nextval('pay.purchase_hold_policy_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.registry_events ALTER COLUMN seq SET DEFAULT nextval('pay.registry_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.sandbox_events ALTER COLUMN id SET DEFAULT nextval('pay.sandbox_events_id_seq'::regclass);

ALTER TABLE ONLY pay.screening_case_events ALTER COLUMN seq SET DEFAULT nextval('pay.screening_case_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.travel_rule_inbound_rule_events ALTER COLUMN seq SET DEFAULT nextval('pay.travel_rule_inbound_rule_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.travel_rule_messages ALTER COLUMN seq SET DEFAULT nextval('pay.travel_rule_messages_seq_seq'::regclass);

ALTER TABLE ONLY pay.travel_rule_rule_events ALTER COLUMN seq SET DEFAULT nextval('pay.travel_rule_rule_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.travel_rule_transitions ALTER COLUMN seq SET DEFAULT nextval('pay.travel_rule_transitions_seq_seq'::regclass);

ALTER TABLE ONLY pay.travel_rule_wait_limit_events ALTER COLUMN seq SET DEFAULT nextval('pay.travel_rule_wait_limit_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.utxo_label_events ALTER COLUMN seq SET DEFAULT nextval('pay.utxo_label_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.utxo_trigger_events ALTER COLUMN seq SET DEFAULT nextval('pay.utxo_trigger_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.withdrawal_approval_events ALTER COLUMN seq SET DEFAULT nextval('pay.withdrawal_approval_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.withdrawal_approval_policy_events ALTER COLUMN seq SET DEFAULT nextval('pay.withdrawal_approval_policy_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.withdrawal_limit_events ALTER COLUMN seq SET DEFAULT nextval('pay.withdrawal_limit_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.withdrawal_network_rule_events ALTER COLUMN seq SET DEFAULT nextval('pay.withdrawal_network_rule_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.withdrawal_quote_policy_events ALTER COLUMN seq SET DEFAULT nextval('pay.withdrawal_quote_policy_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.withdrawal_return_events ALTER COLUMN seq SET DEFAULT nextval('pay.withdrawal_return_events_seq_seq'::regclass);

ALTER TABLE ONLY pay.account_control_audit
    ADD CONSTRAINT account_control_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.account_control_audit
    ADD CONSTRAINT account_control_audit_sequence_key UNIQUE (sequence);

ALTER TABLE ONLY pay.account_control_requests
    ADD CONSTRAINT account_control_requests_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.affiliate_accruals
    ADD CONSTRAINT affiliate_accruals_pkey PRIMARY KEY (fee_event_id);

ALTER TABLE ONLY pay.affiliate_accruals
    ADD CONSTRAINT affiliate_accruals_settlement_id_key UNIQUE (settlement_id);

ALTER TABLE ONLY pay.allowlist_changes
    ADD CONSTRAINT allowlist_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.allowlist_changes
    ADD CONSTRAINT allowlist_changes_ref_uq UNIQUE (user_id, client_ref);

ALTER TABLE ONLY pay.allowlist_decisions
    ADD CONSTRAINT allowlist_decisions_pkey PRIMARY KEY (change_id, approver_id);

ALTER TABLE ONLY pay.allowlist_entries
    ADD CONSTRAINT allowlist_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.allowlist_events
    ADD CONSTRAINT allowlist_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.allowlist_mode_events
    ADD CONSTRAINT allowlist_mode_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.allowlist_onetime_policy_events
    ADD CONSTRAINT allowlist_onetime_policy_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.allowlist_quorum_events
    ADD CONSTRAINT allowlist_quorum_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.b2b_ramp_bank_lines
    ADD CONSTRAINT b2b_ramp_bank_lines_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.b2b_ramp_credits
    ADD CONSTRAINT b2b_ramp_credits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.business_categories
    ADD CONSTRAINT business_categories_pkey PRIMARY KEY (key);

ALTER TABLE ONLY pay.business_category_events
    ADD CONSTRAINT business_category_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.catalog_prices
    ADD CONSTRAINT catalog_prices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.catalog_prices
    ADD CONSTRAINT catalog_prices_request_once UNIQUE (merchant_id, request_id);

ALTER TABLE ONLY pay.catalog_product_images
    ADD CONSTRAINT catalog_product_images_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.catalog_product_images
    ADD CONSTRAINT catalog_product_images_request_once UNIQUE (merchant_id, request_id);

ALTER TABLE ONLY pay.catalog_product_imports
    ADD CONSTRAINT catalog_product_imports_file_once UNIQUE (merchant_id, mode, file_sha256);

ALTER TABLE ONLY pay.catalog_product_imports
    ADD CONSTRAINT catalog_product_imports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.catalog_product_tombstones
    ADD CONSTRAINT catalog_product_tombstones_pkey PRIMARY KEY (merchant_id, request_id);

ALTER TABLE ONLY pay.catalog_product_unavailable
    ADD CONSTRAINT catalog_product_unavailable_pkey PRIMARY KEY (product_id, store_id, channel);

ALTER TABLE ONLY pay.catalog_products
    ADD CONSTRAINT catalog_products_key_once UNIQUE (merchant_id, mode, product_key);

ALTER TABLE ONLY pay.catalog_products
    ADD CONSTRAINT catalog_products_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.catalog_products
    ADD CONSTRAINT catalog_products_request_once UNIQUE (merchant_id, request_id);

ALTER TABLE ONLY pay.chain_watcher_cursors
    ADD CONSTRAINT chain_watcher_cursors_pkey PRIMARY KEY (watcher_id);

ALTER TABLE ONLY pay.chain_watcher_dead_letters
    ADD CONSTRAINT chain_watcher_dead_letters_pkey PRIMARY KEY (delivery_id);

ALTER TABLE ONLY pay.checkout_branding
    ADD CONSTRAINT checkout_branding_pkey PRIMARY KEY (merchant_id);

ALTER TABLE ONLY pay.checkout_branding_saves
    ADD CONSTRAINT checkout_branding_saves_pkey PRIMARY KEY (merchant_id, request_id);

ALTER TABLE ONLY pay.checkout_method_saves
    ADD CONSTRAINT checkout_method_saves_pkey PRIMARY KEY (merchant_id, request_id);

ALTER TABLE ONLY pay.checkout_methods
    ADD CONSTRAINT checkout_methods_pkey PRIMARY KEY (merchant_id);

ALTER TABLE ONLY pay.checkout_sessions
    ADD CONSTRAINT checkout_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.confirmation_override_approvals
    ADD CONSTRAINT confirmation_override_approval_uq UNIQUE (request_id, approver);

ALTER TABLE ONLY pay.confirmation_override_approvals
    ADD CONSTRAINT confirmation_override_approvals_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.confirmation_override_requests
    ADD CONSTRAINT confirmation_override_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.control_audit
    ADD CONSTRAINT control_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.control_beneficiaries
    ADD CONSTRAINT control_beneficiaries_pkey PRIMARY KEY (merchant_id, period_key, destination);

ALTER TABLE ONLY pay.control_cap_events
    ADD CONSTRAINT control_cap_events_pkey PRIMARY KEY (event_key, cap_kind);

ALTER TABLE ONLY pay.control_cap_usage
    ADD CONSTRAINT control_cap_usage_pkey PRIMARY KEY (merchant_id, cap_kind, asset_code, period_key);

ALTER TABLE ONLY pay.control_changes
    ADD CONSTRAINT control_changes_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.control_limit_requests
    ADD CONSTRAINT control_limit_requests_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.control_merchant_profiles
    ADD CONSTRAINT control_merchant_profiles_pkey PRIMARY KEY (merchant_id);

ALTER TABLE ONLY pay.control_payout_approvals
    ADD CONSTRAINT control_payout_approvals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.control_pricing_rules
    ADD CONSTRAINT control_pricing_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.control_pricing_snapshots
    ADD CONSTRAINT control_pricing_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.control_tiers
    ADD CONSTRAINT control_tiers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.conversion_audit
    ADD CONSTRAINT conversion_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.conversion_late_fill_acks
    ADD CONSTRAINT conversion_late_fill_acks_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.conversion_late_fill_books
    ADD CONSTRAINT conversion_late_fill_books_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.conversion_orders
    ADD CONSTRAINT conversion_orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.conversion_quotes
    ADD CONSTRAINT conversion_quotes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.conversion_resolve_proposals
    ADD CONSTRAINT conversion_resolve_proposals_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.crypto_broadcasts
    ADD CONSTRAINT crypto_broadcasts_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY pay.crypto_deposit_addresses
    ADD CONSTRAINT crypto_deposit_addresses_pkey PRIMARY KEY (chain_id, payment_id, asset_id);

ALTER TABLE ONLY pay.crypto_deposit_scans
    ADD CONSTRAINT crypto_deposit_scans_pkey PRIMARY KEY (chain_id, address);

ALTER TABLE ONLY pay.crypto_inbound_transfers
    ADD CONSTRAINT crypto_inbound_transfers_pkey PRIMARY KEY (chain_id, address, tx_hash, log_index);

ALTER TABLE ONLY pay.custody_approver_events
    ADD CONSTRAINT custody_approver_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_deposit_address_freezes
    ADD CONSTRAINT custody_deposit_address_freezes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.custody_deposit_addresses
    ADD CONSTRAINT custody_deposit_addresses_pkey PRIMARY KEY (user_id, asset_id, network_id, address_index);

ALTER TABLE ONLY pay.custody_deposit_reorgs
    ADD CONSTRAINT custody_deposit_reorgs_pkey PRIMARY KEY (network_id, address, tx_hash, output_index);

ALTER TABLE ONLY pay.custody_deposit_setting_events
    ADD CONSTRAINT custody_deposit_setting_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.custody_deposit_settings
    ADD CONSTRAINT custody_deposit_settings_pkey PRIMARY KEY (asset_id, network_id);

ALTER TABLE ONLY pay.custody_deposit_travel_rule_events
    ADD CONSTRAINT custody_deposit_travel_rule_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_deposit_travel_rule
    ADD CONSTRAINT custody_deposit_travel_rule_pkey PRIMARY KEY (deposit_id);

ALTER TABLE ONLY pay.custody_deposits
    ADD CONSTRAINT custody_deposits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.custody_entities
    ADD CONSTRAINT custody_entities_pkey PRIMARY KEY (entity_id);

ALTER TABLE ONLY pay.custody_events
    ADD CONSTRAINT custody_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.custody_lifecycle_timeout_events
    ADD CONSTRAINT custody_lifecycle_timeout_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_policy_versions
    ADD CONSTRAINT custody_policy_versions_pkey PRIMARY KEY (version);

ALTER TABLE ONLY pay.custody_reverse_approvals
    ADD CONSTRAINT custody_reverse_approval_uq UNIQUE (request_id, approver);

ALTER TABLE ONLY pay.custody_reverse_approvals
    ADD CONSTRAINT custody_reverse_approvals_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_reverse_outcomes
    ADD CONSTRAINT custody_reverse_outcomes_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.custody_reverse_requests
    ADD CONSTRAINT custody_reverse_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.custody_stuck_threshold_events
    ADD CONSTRAINT custody_stuck_threshold_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_sweep_policy_events
    ADD CONSTRAINT custody_sweep_policy_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_sweeps
    ADD CONSTRAINT custody_sweeps_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.custody_task_decisions
    ADD CONSTRAINT custody_task_decisions_pkey PRIMARY KEY (task_id, approver_id);

ALTER TABLE ONLY pay.custody_task_events
    ADD CONSTRAINT custody_task_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_task_quorum_events
    ADD CONSTRAINT custody_task_quorum_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_tasks
    ADD CONSTRAINT custody_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.custody_tasks
    ADD CONSTRAINT custody_tasks_ref_uq UNIQUE (client_ref);

ALTER TABLE ONLY pay.custody_tx_action_outcomes
    ADD CONSTRAINT custody_tx_action_outcome_uq UNIQUE (action_id, outcome);

ALTER TABLE ONLY pay.custody_tx_action_outcomes
    ADD CONSTRAINT custody_tx_action_outcomes_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_tx_actions
    ADD CONSTRAINT custody_tx_actions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.custody_tx_notes
    ADD CONSTRAINT custody_tx_notes_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.custody_tx_wallet_links
    ADD CONSTRAINT custody_tx_wallet_links_pk PRIMARY KEY (withdrawal_id, attempt);

ALTER TABLE ONLY pay.custody_vaults
    ADD CONSTRAINT custody_vaults_entity_ref_uq UNIQUE (entity_id, client_ref);

ALTER TABLE ONLY pay.custody_vaults
    ADD CONSTRAINT custody_vaults_pkey PRIMARY KEY (vault_id);

ALTER TABLE ONLY pay.custody_wallets
    ADD CONSTRAINT custody_wallets_pkey PRIMARY KEY (wallet_id);

ALTER TABLE ONLY pay.custody_wallets
    ADD CONSTRAINT custody_wallets_vault_asset_uq UNIQUE (vault_id, network_id, asset_code);

ALTER TABLE ONLY pay.deposits
    ADD CONSTRAINT deposits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.dispute_case_rail_events
    ADD CONSTRAINT dispute_case_rail_events_pkey PRIMARY KEY (rail_event_id);

ALTER TABLE ONLY pay.dispute_cases
    ADD CONSTRAINT dispute_cases_pkey PRIMARY KEY (dispute_id);

ALTER TABLE ONLY pay.dispute_response_deadlines
    ADD CONSTRAINT dispute_response_deadlines_pkey PRIMARY KEY (merchant_id, dispute_id);

ALTER TABLE ONLY pay.fraud_review_cases
    ADD CONSTRAINT fraud_review_cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.fraud_review_decisions
    ADD CONSTRAINT fraud_review_decisions_pkey PRIMARY KEY (decision_id);

ALTER TABLE ONLY pay.gas_policy_events
    ADD CONSTRAINT gas_policy_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.gas_refuels
    ADD CONSTRAINT gas_refuels_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.halt_autotrip_counted
    ADD CONSTRAINT halt_autotrip_counted_pkey PRIMARY KEY (event_key);

ALTER TABLE ONLY pay.halt_autotrip_window
    ADD CONSTRAINT halt_autotrip_window_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY pay.halt_clear_requests
    ADD CONSTRAINT halt_clear_requests_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.halt_events
    ADD CONSTRAINT halt_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.halt_failure_streaks
    ADD CONSTRAINT halt_failure_streaks_pkey PRIMARY KEY (scope, target, source_key);

ALTER TABLE ONLY pay.halts
    ADD CONSTRAINT halts_pkey PRIMARY KEY (scope, target);

ALTER TABLE ONLY pay.kyb_application_events
    ADD CONSTRAINT kyb_application_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.kyb_application_sections
    ADD CONSTRAINT kyb_application_sections_pkey PRIMARY KEY (application_id, section);

ALTER TABLE ONLY pay.kyb_applications
    ADD CONSTRAINT kyb_applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.kyb_document_reads
    ADD CONSTRAINT kyb_document_reads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.kyb_document_reviews
    ADD CONSTRAINT kyb_document_reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.kyb_documents
    ADD CONSTRAINT kyb_documents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.kyb_entity_types
    ADD CONSTRAINT kyb_entity_types_pkey PRIMARY KEY (entity_type);

ALTER TABLE ONLY pay.kyb_information_requests
    ADD CONSTRAINT kyb_information_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.kyb_request_answers
    ADD CONSTRAINT kyb_request_answers_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.kyb_request_events
    ADD CONSTRAINT kyb_request_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.kyb_upload_rules
    ADD CONSTRAINT kyb_upload_rules_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY pay.link_overpayments
    ADD CONSTRAINT link_overpayments_pkey PRIMARY KEY (payment_id);

ALTER TABLE ONLY pay.merchant_categories
    ADD CONSTRAINT merchant_categories_pkey PRIMARY KEY (merchant_id);

ALTER TABLE ONLY pay.merchant_category_events
    ADD CONSTRAINT merchant_category_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_customer_email_settings
    ADD CONSTRAINT merchant_customer_email_settings_pkey PRIMARY KEY (merchant_id);

ALTER TABLE ONLY pay.merchant_dispute_evidence_content
    ADD CONSTRAINT merchant_dispute_evidence_content_pkey PRIMARY KEY (evidence_id);

ALTER TABLE ONLY pay.merchant_dispute_evidence
    ADD CONSTRAINT merchant_dispute_evidence_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_dispute_responses
    ADD CONSTRAINT merchant_dispute_responses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_export_jobs
    ADD CONSTRAINT merchant_export_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_invoice_actions
    ADD CONSTRAINT merchant_invoice_actions_pkey PRIMARY KEY (merchant_id, request_id);

ALTER TABLE ONLY pay.merchant_invoice_lines
    ADD CONSTRAINT merchant_invoice_lines_pkey PRIMARY KEY (invoice_id, line_no);

ALTER TABLE ONLY pay.merchant_invoices
    ADD CONSTRAINT merchant_invoices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_kyb_events
    ADD CONSTRAINT merchant_kyb_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_notification_preference_events
    ADD CONSTRAINT merchant_notification_preference_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_notification_preferences
    ADD CONSTRAINT merchant_notification_preferences_pkey PRIMARY KEY (merchant_id, user_id, kind);

ALTER TABLE ONLY pay.merchant_notifications
    ADD CONSTRAINT merchant_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_onboarding_drafts
    ADD CONSTRAINT merchant_onboarding_drafts_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY pay.merchant_payout_destinations
    ADD CONSTRAINT merchant_payout_destinations_pkey PRIMARY KEY (merchant_id, rail_id);

ALTER TABLE ONLY pay.merchant_permission_events
    ADD CONSTRAINT merchant_permission_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_pricing_events
    ADD CONSTRAINT merchant_pricing_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_profile_changes
    ADD CONSTRAINT merchant_profile_changes_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY pay.merchant_receive_addresses
    ADD CONSTRAINT merchant_receive_addresses_pkey PRIMARY KEY (extended_public_key, child_index);

ALTER TABLE ONLY pay.merchant_receiving_wallets
    ADD CONSTRAINT merchant_receiving_wallets_pkey PRIMARY KEY (merchant_id);

ALTER TABLE ONLY pay.merchant_statement_leases
    ADD CONSTRAINT merchant_statement_leases_pkey PRIMARY KEY (merchant_id);

ALTER TABLE ONLY pay.merchant_status_email_settings
    ADD CONSTRAINT merchant_status_email_settings_pkey PRIMARY KEY (merchant_id);

ALTER TABLE ONLY pay.merchant_status_events
    ADD CONSTRAINT merchant_status_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_team_events
    ADD CONSTRAINT merchant_team_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_team_members
    ADD CONSTRAINT merchant_team_members_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_terms_acceptances
    ADD CONSTRAINT merchant_terms_acceptances_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_watch_metrics
    ADD CONSTRAINT merchant_watch_metrics_pkey PRIMARY KEY (rail_id);

ALTER TABLE ONLY pay.merchant_webhook_attempts
    ADD CONSTRAINT merchant_webhook_attempts_no_uq UNIQUE (delivery_id, attempt_no);

ALTER TABLE ONLY pay.merchant_webhook_attempts
    ADD CONSTRAINT merchant_webhook_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_webhook_deliveries
    ADD CONSTRAINT merchant_webhook_deliveries_endpoint_event_uq UNIQUE (endpoint_id, event_id);

ALTER TABLE ONLY pay.merchant_webhook_deliveries
    ADD CONSTRAINT merchant_webhook_deliveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_webhook_endpoints
    ADD CONSTRAINT merchant_webhook_endpoints_id_merchant_uq UNIQUE (id, merchant_id);

ALTER TABLE ONLY pay.merchant_webhook_endpoints
    ADD CONSTRAINT merchant_webhook_endpoints_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_webhook_recoveries
    ADD CONSTRAINT merchant_webhook_recoveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_webhook_recoveries
    ADD CONSTRAINT merchant_webhook_recoveries_request_uq UNIQUE (merchant_id, request_id);

ALTER TABLE ONLY pay.merchant_webhook_retries
    ADD CONSTRAINT merchant_webhook_retries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_webhook_retries
    ADD CONSTRAINT merchant_webhook_retries_request_uq UNIQUE (merchant_id, request_id);

ALTER TABLE ONLY pay.merchant_webhook_rotations
    ADD CONSTRAINT merchant_webhook_rotations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.merchant_webhook_rotations
    ADD CONSTRAINT merchant_webhook_rotations_request_uq UNIQUE (merchant_id, request_id);

ALTER TABLE ONLY pay.merchants
    ADD CONSTRAINT merchants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.metrics_dirty
    ADD CONSTRAINT metrics_dirty_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.metrics_merchant_day_link
    ADD CONSTRAINT metrics_merchant_day_link_pkey PRIMARY KEY (merchant_id, day, link_id);

ALTER TABLE ONLY pay.metrics_merchant_day
    ADD CONSTRAINT metrics_merchant_day_pkey PRIMARY KEY (merchant_id, day, asset_code);

ALTER TABLE ONLY pay.metrics_merchant_day_status
    ADD CONSTRAINT metrics_merchant_day_status_pkey PRIMARY KEY (merchant_id, day, status);

ALTER TABLE ONLY pay.network_fee_settings_events
    ADD CONSTRAINT network_fee_settings_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.network_registry
    ADD CONSTRAINT network_registry_pkey PRIMARY KEY (network_id);

ALTER TABLE ONLY pay.operator_merchant_notes
    ADD CONSTRAINT operator_merchant_notes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payer_name_holds
    ADD CONSTRAINT payer_name_holds_pkey PRIMARY KEY (payment_id);

ALTER TABLE ONLY pay.payer_names
    ADD CONSTRAINT payer_names_pkey PRIMARY KEY (payment_id);

ALTER TABLE ONLY pay.payment_admission_outcomes
    ADD CONSTRAINT payment_admission_outcomes_business_id_kind_key UNIQUE (business_id, kind);

ALTER TABLE ONLY pay.payment_admission_outcomes
    ADD CONSTRAINT payment_admission_outcomes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payment_admissions
    ADD CONSTRAINT payment_admissions_pkey PRIMARY KEY (business_id);

ALTER TABLE ONLY pay.payment_events
    ADD CONSTRAINT payment_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payment_link_create_idempotency
    ADD CONSTRAINT payment_link_create_idempotency_pkey PRIMARY KEY (merchant_id, idempotency_key);

ALTER TABLE pay.payment_links
    ADD CONSTRAINT payment_links_amount_price_ck CHECK (((amount IS NULL) OR ((amount > (0)::numeric) AND (currency IS NOT NULL)))) NOT VALID;

ALTER TABLE ONLY pay.payment_links
    ADD CONSTRAINT payment_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payment_profiles
    ADD CONSTRAINT payment_profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payment_status_email_queue
    ADD CONSTRAINT payment_status_email_queue_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payment_unmask_reads
    ADD CONSTRAINT payment_unmask_reads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payment_views
    ADD CONSTRAINT payment_views_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payout_admissions
    ADD CONSTRAINT payout_admissions_business_id_key UNIQUE (business_id);

ALTER TABLE ONLY pay.payout_admissions
    ADD CONSTRAINT payout_admissions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payout_admissions
    ADD CONSTRAINT payout_admissions_settlement_id_attempt_key UNIQUE (settlement_id, attempt);

ALTER TABLE ONLY pay.payout_late_sends
    ADD CONSTRAINT payout_late_sends_admission_uq UNIQUE (admission_id);

ALTER TABLE ONLY pay.payout_late_sends
    ADD CONSTRAINT payout_late_sends_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.payout_outcomes
    ADD CONSTRAINT payout_outcomes_admission_id_kind_key UNIQUE (admission_id, kind);

ALTER TABLE ONLY pay.payout_outcomes
    ADD CONSTRAINT payout_outcomes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.provider_fee_lines
    ADD CONSTRAINT provider_fee_lines_pkey PRIMARY KEY (provider_id, version, asset_code);

ALTER TABLE ONLY pay.provider_terms_events
    ADD CONSTRAINT provider_terms_events_one_per_version UNIQUE (provider_id, version);

ALTER TABLE ONLY pay.provider_terms_events
    ADD CONSTRAINT provider_terms_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.provider_terms
    ADD CONSTRAINT provider_terms_pkey PRIMARY KEY (provider_id);

ALTER TABLE ONLY pay.purchase_hold_policy_events
    ADD CONSTRAINT purchase_hold_policy_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.purchase_hold_releases
    ADD CONSTRAINT purchase_hold_releases_pkey PRIMARY KEY (hold_id);

ALTER TABLE ONLY pay.purchase_holds
    ADD CONSTRAINT purchase_holds_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.receipt_issues
    ADD CONSTRAINT receipt_issues_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.receipt_template_requests
    ADD CONSTRAINT receipt_template_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.receipt_template_versions
    ADD CONSTRAINT receipt_template_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.registry_events
    ADD CONSTRAINT registry_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.rest_idempotency
    ADD CONSTRAINT rest_idempotency_pkey PRIMARY KEY (owner_id, idempotency_key);

ALTER TABLE ONLY pay.sandbox_balances
    ADD CONSTRAINT sandbox_balances_pkey PRIMARY KEY (user_id, sandbox_id, asset);

ALTER TABLE ONLY pay.sandbox_events
    ADD CONSTRAINT sandbox_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.sandbox_events
    ADD CONSTRAINT sandbox_events_request_once UNIQUE (user_id, request_id);

ALTER TABLE ONLY pay.screening_case_events
    ADD CONSTRAINT screening_case_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.screening_cases
    ADD CONSTRAINT screening_cases_pkey PRIMARY KEY (subject_kind, subject_key);

ALTER TABLE ONLY pay.settlements
    ADD CONSTRAINT settlements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.stores
    ADD CONSTRAINT stores_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.stores
    ADD CONSTRAINT stores_request_once UNIQUE (merchant_id, request_id);

ALTER TABLE ONLY pay.subscription_create_idempotency
    ADD CONSTRAINT subscription_create_idempotency_pkey PRIMARY KEY (merchant_id, idempotency_key);

ALTER TABLE ONLY pay.subscription_executions
    ADD CONSTRAINT subscription_executions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.subscription_mandates
    ADD CONSTRAINT subscription_mandates_id_merchant_customer_uq UNIQUE (id, merchant_id, customer_id);

ALTER TABLE ONLY pay.subscription_mandates
    ADD CONSTRAINT subscription_mandates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.travel_rule_inbound_rule_events
    ADD CONSTRAINT travel_rule_inbound_rule_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.travel_rule_messages
    ADD CONSTRAINT travel_rule_messages_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.travel_rule_rule_events
    ADD CONSTRAINT travel_rule_rule_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.travel_rule_transfers
    ADD CONSTRAINT travel_rule_transfers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.travel_rule_transitions
    ADD CONSTRAINT travel_rule_transitions_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.travel_rule_wait_limit_events
    ADD CONSTRAINT travel_rule_wait_limit_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.utxo_consolidation_outcomes
    ADD CONSTRAINT utxo_consolidation_outcomes_pkey PRIMARY KEY (consolidation_id);

ALTER TABLE ONLY pay.utxo_consolidations
    ADD CONSTRAINT utxo_consolidations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.utxo_label_events
    ADD CONSTRAINT utxo_label_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.utxo_records
    ADD CONSTRAINT utxo_records_outpoint_uq UNIQUE (wallet_id, txid, vout);

ALTER TABLE ONLY pay.utxo_records
    ADD CONSTRAINT utxo_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.utxo_trigger_events
    ADD CONSTRAINT utxo_trigger_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.venue_registry
    ADD CONSTRAINT venue_registry_pkey PRIMARY KEY (venue_id);

ALTER TABLE ONLY pay.wallet_routes
    ADD CONSTRAINT wallet_routes_asset_network_unique UNIQUE (asset_code, network_id);

ALTER TABLE ONLY pay.wallet_routes
    ADD CONSTRAINT wallet_routes_pkey PRIMARY KEY (route_id);

ALTER TABLE ONLY pay.withdrawal_approval_decisions
    ADD CONSTRAINT withdrawal_approval_decisions_pkey PRIMARY KEY (request_id, approver_id);

ALTER TABLE ONLY pay.withdrawal_approval_events
    ADD CONSTRAINT withdrawal_approval_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.withdrawal_approval_policy_events
    ADD CONSTRAINT withdrawal_approval_policy_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.withdrawal_approval_requests
    ADD CONSTRAINT withdrawal_approval_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.withdrawal_approval_requests
    ADD CONSTRAINT withdrawal_approval_requests_ref_uq UNIQUE (user_id, client_ref);

ALTER TABLE ONLY pay.withdrawal_limit_events
    ADD CONSTRAINT withdrawal_limit_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.withdrawal_limits
    ADD CONSTRAINT withdrawal_limits_pkey PRIMARY KEY (tier, asset_id);

ALTER TABLE ONLY pay.withdrawal_network_rule_events
    ADD CONSTRAINT withdrawal_network_rule_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.withdrawal_network_rules
    ADD CONSTRAINT withdrawal_network_rules_pkey PRIMARY KEY (asset_id, network_id);

ALTER TABLE ONLY pay.withdrawal_quote_acceptances
    ADD CONSTRAINT withdrawal_quote_acceptances_pkey PRIMARY KEY (quote_id);

ALTER TABLE ONLY pay.withdrawal_quote_policy_events
    ADD CONSTRAINT withdrawal_quote_policy_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.withdrawal_quotes
    ADD CONSTRAINT withdrawal_quotes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY pay.withdrawal_rail_attempts
    ADD CONSTRAINT withdrawal_rail_attempts_pkey PRIMARY KEY (withdrawal_id, attempt);

ALTER TABLE ONLY pay.withdrawal_return_credits
    ADD CONSTRAINT withdrawal_return_credits_pkey PRIMARY KEY (withdrawal_id);

ALTER TABLE ONLY pay.withdrawal_return_events
    ADD CONSTRAINT withdrawal_return_events_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY pay.withdrawal_return_postings
    ADD CONSTRAINT withdrawal_return_postings_pkey PRIMARY KEY (withdrawal_id);

ALTER TABLE ONLY pay.withdrawal_returns
    ADD CONSTRAINT withdrawal_returns_pkey PRIMARY KEY (withdrawal_id);

ALTER TABLE ONLY pay.withdrawals
    ADD CONSTRAINT withdrawals_pkey PRIMARY KEY (id);

CREATE INDEX allowlist_changes_team_idx ON pay.allowlist_changes USING btree (team_account_id, status, created_at DESC);

CREATE INDEX allowlist_changes_user_idx ON pay.allowlist_changes USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX allowlist_entries_address_uq ON pay.allowlist_entries USING btree (user_id, asset_id, address_norm) WHERE (state <> 'removed'::text);

CREATE UNIQUE INDEX allowlist_entries_label_uq ON pay.allowlist_entries USING btree (user_id, lower(label)) WHERE (state <> 'removed'::text);

CREATE INDEX allowlist_entries_user_idx ON pay.allowlist_entries USING btree (user_id, created_at DESC);

CREATE INDEX allowlist_events_user_idx ON pay.allowlist_events USING btree (user_id, seq);

CREATE INDEX allowlist_mode_latest_idx ON pay.allowlist_mode_events USING btree (user_id, seq DESC);

CREATE INDEX allowlist_onetime_latest_idx ON pay.allowlist_onetime_policy_events USING btree (user_id, seq DESC);

CREATE INDEX allowlist_quorum_latest_idx ON pay.allowlist_quorum_events USING btree (user_id, seq DESC);

CREATE UNIQUE INDEX b2b_ramp_bank_lines_line_id_idx ON pay.b2b_ramp_bank_lines USING btree (line_id);

CREATE INDEX b2b_ramp_bank_lines_merchant_idx ON pay.b2b_ramp_bank_lines USING btree (merchant_id);

CREATE INDEX b2b_ramp_credits_merchant_idx ON pay.b2b_ramp_credits USING btree (merchant_id);

CREATE UNIQUE INDEX b2b_ramp_credits_one_line_idx ON pay.b2b_ramp_credits USING btree (bank_line_pk);

CREATE INDEX business_category_events_key_idx ON pay.business_category_events USING btree (key, seq DESC);

CREATE INDEX catalog_prices_choices_idx ON pay.catalog_prices USING btree (merchant_id, created_at DESC, id DESC) WHERE (status = 'active'::text);

CREATE UNIQUE INDEX catalog_prices_one_default ON pay.catalog_prices USING btree (product_id) WHERE is_default;

CREATE INDEX catalog_prices_product_idx ON pay.catalog_prices USING btree (product_id, created_at, id);

CREATE UNIQUE INDEX catalog_prices_replaced_once ON pay.catalog_prices USING btree (replaces_id) WHERE (replaces_id IS NOT NULL);

CREATE INDEX catalog_product_unavailable_store_idx ON pay.catalog_product_unavailable USING btree (store_id);

CREATE UNIQUE INDEX catalog_products_copied_once ON pay.catalog_products USING btree (merchant_id, mode, copied_from) WHERE (copied_from IS NOT NULL);

CREATE INDEX catalog_products_list_idx ON pay.catalog_products USING btree (merchant_id, mode, created_at DESC, id DESC);

CREATE INDEX checkout_sessions_expiry_idx ON pay.checkout_sessions USING btree (status, expires_at);

CREATE INDEX checkout_sessions_link_status_idx ON pay.checkout_sessions USING btree (link_id, status);

CREATE UNIQUE INDEX checkout_sessions_payment_idx ON pay.checkout_sessions USING btree (payment_id) WHERE (payment_id IS NOT NULL);

CREATE UNIQUE INDEX checkout_sessions_token_hash_idx ON pay.checkout_sessions USING btree (token_hash);

CREATE INDEX confirmation_override_network_idx ON pay.confirmation_override_requests USING btree (network_id, requested_at DESC);

CREATE INDEX confirmation_override_withdrawal_idx ON pay.confirmation_override_requests USING btree (withdrawal_id, requested_at DESC);

CREATE UNIQUE INDEX control_approvals_live_payload_idx ON pay.control_payout_approvals USING btree (settlement_id, payload_hash) WHERE (status = ANY (ARRAY['pending'::text, 'approved'::text]));

CREATE INDEX control_approvals_merchant_idx ON pay.control_payout_approvals USING btree (merchant_id, seq DESC);

CREATE UNIQUE INDEX control_approvals_seq_idx ON pay.control_payout_approvals USING btree (seq);

CREATE INDEX control_approvals_settlement_idx ON pay.control_payout_approvals USING btree (settlement_id);

CREATE INDEX control_audit_merchant_idx ON pay.control_audit USING btree (merchant_id, seq DESC);

CREATE INDEX control_audit_scope_idx ON pay.control_audit USING btree (scope, scope_id, seq DESC);

CREATE UNIQUE INDEX control_audit_seq_idx ON pay.control_audit USING btree (seq);

CREATE INDEX control_cap_events_merchant_idx ON pay.control_cap_events USING btree (merchant_id, created_at DESC);

CREATE INDEX control_changes_pending_idx ON pay.control_changes USING btree (status, seq);

CREATE UNIQUE INDEX control_changes_seq_idx ON pay.control_changes USING btree (seq);

CREATE UNIQUE INDEX control_limit_requests_one_open_idx ON pay.control_limit_requests USING btree (merchant_id) WHERE (status = 'pending'::text);

CREATE UNIQUE INDEX control_limit_requests_seq_idx ON pay.control_limit_requests USING btree (seq);

CREATE INDEX control_merchant_profiles_tier_idx ON pay.control_merchant_profiles USING btree (tier_id);

CREATE UNIQUE INDEX control_pricing_live_idx ON pay.control_pricing_rules USING btree (layer, scope_id, asset_code) WHERE (superseded_at IS NULL);

CREATE INDEX control_pricing_scope_idx ON pay.control_pricing_rules USING btree (layer, scope_id, version DESC);

CREATE INDEX control_snapshots_merchant_idx ON pay.control_pricing_snapshots USING btree (merchant_id, created_at DESC);

CREATE UNIQUE INDEX control_snapshots_subject_idx ON pay.control_pricing_snapshots USING btree (subject_kind, subject_id);

CREATE INDEX conversion_audit_late_fill_idx ON pay.conversion_audit USING btree (id) WHERE (action = 'pay.conversion_late_fill'::text);

CREATE INDEX conversion_audit_order_idx ON pay.conversion_audit USING btree (conversion_id, created_at DESC);

CREATE UNIQUE INDEX conversion_late_fill_acks_open_idx ON pay.conversion_late_fill_acks USING btree (audit_id) WHERE (status = ANY (ARRAY['pending'::text, 'confirmed'::text]));

CREATE UNIQUE INDEX conversion_late_fill_books_open_idx ON pay.conversion_late_fill_books USING btree (audit_id) WHERE (status = ANY (ARRAY['pending'::text, 'confirmed'::text]));

CREATE UNIQUE INDEX conversion_orders_attempt_idx ON pay.conversion_orders USING btree (settlement_id, attempt);

CREATE UNIQUE INDEX conversion_orders_client_idx ON pay.conversion_orders USING btree (client_order_id);

CREATE INDEX conversion_orders_late_fill_due_idx ON pay.conversion_orders USING btree (late_fill_next_check_at NULLS FIRST, id) WHERE ((failure_code = 'pay.conversion_resolve_absent'::text) AND (late_fill_check_final_at IS NULL));

CREATE INDEX conversion_orders_merchant_idx ON pay.conversion_orders USING btree (merchant_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX conversion_orders_one_live_idx ON pay.conversion_orders USING btree (settlement_id) WHERE (status = ANY (ARRAY['intent_committed'::text, 'placing'::text, 'placed'::text]));

CREATE INDEX conversion_orders_open_idx ON pay.conversion_orders USING btree (from_asset, status);

CREATE UNIQUE INDEX conversion_orders_quote_idx ON pay.conversion_orders USING btree (quote_id);

CREATE UNIQUE INDEX conversion_orders_request_idx ON pay.conversion_orders USING btree (request_id);

CREATE INDEX conversion_orders_resolve_absent_idx ON pay.conversion_orders USING btree (last_checked_at NULLS FIRST, id) WHERE (failure_code = 'pay.conversion_resolve_absent'::text);

CREATE INDEX conversion_quotes_merchant_idx ON pay.conversion_quotes USING btree (merchant_id, created_at DESC);

CREATE INDEX conversion_resolve_order_idx ON pay.conversion_resolve_proposals USING btree (conversion_id, created_at DESC);

CREATE INDEX crypto_broadcasts_updated_idx ON pay.crypto_broadcasts USING btree (updated_at);

CREATE UNIQUE INDEX crypto_deposit_addresses_chain_address_uq ON pay.crypto_deposit_addresses USING btree (chain_id, lower(address)) WHERE (address IS NOT NULL);

CREATE UNIQUE INDEX crypto_deposit_addresses_chain_path_uq ON pay.crypto_deposit_addresses USING btree (chain_id, derivation_path) WHERE (derivation_path IS NOT NULL);

CREATE INDEX custody_approver_latest_idx ON pay.custody_approver_events USING btree (user_id, seq DESC);

CREATE UNIQUE INDEX custody_deposit_address_freezes_open_uq ON pay.custody_deposit_address_freezes USING btree (network_id, address) WHERE (unfrozen_at IS NULL);

CREATE INDEX custody_deposit_address_freezes_user_idx ON pay.custody_deposit_address_freezes USING btree (user_id, frozen_at DESC);

CREATE INDEX custody_deposit_addresses_address_lookup_idx ON pay.custody_deposit_addresses USING btree (lower(address));

CREATE UNIQUE INDEX custody_deposit_addresses_network_address_uq ON pay.custody_deposit_addresses USING btree (network_id, lower(address));

CREATE INDEX custody_deposit_setting_events_pair_idx ON pay.custody_deposit_setting_events USING btree (asset_id, network_id, seq DESC);

CREATE INDEX custody_deposit_travel_rule_events_deposit_idx ON pay.custody_deposit_travel_rule_events USING btree (deposit_id, seq DESC);

CREATE INDEX custody_deposit_travel_rule_user_idx ON pay.custody_deposit_travel_rule USING btree (user_id, opened_at DESC);

CREATE UNIQUE INDEX custody_deposits_chain_uq ON pay.custody_deposits USING btree (asset_id, network_id, tx_hash, output_index);

CREATE INDEX custody_deposits_on_hold_idx ON pay.custody_deposits USING btree (network_id, lower(address)) WHERE (status = 'on_hold'::text);

CREATE INDEX custody_deposits_open_idx ON pay.custody_deposits USING btree (status) WHERE (status = ANY (ARRAY['detected'::text, 'confirming'::text]));

CREATE INDEX custody_deposits_unannounced_idx ON pay.custody_deposits USING btree (credited_at) WHERE ((status = 'credited'::text) AND (credit_notified_at IS NULL));

CREATE INDEX custody_deposits_user_idx ON pay.custody_deposits USING btree (user_id, detected_at DESC);

CREATE UNIQUE INDEX custody_entities_customer_env_uq ON pay.custody_entities USING btree (customer_ref, environment) WHERE (customer_ref IS NOT NULL);

CREATE INDEX custody_events_subject_idx ON pay.custody_events USING btree (subject_kind, subject_id, seq DESC);

CREATE INDEX custody_lifecycle_timeout_state_idx ON pay.custody_lifecycle_timeout_events USING btree (state, seq DESC);

CREATE UNIQUE INDEX custody_policy_one_draft_uq ON pay.custody_policy_versions USING btree (status) WHERE (status = 'draft'::text);

CREATE UNIQUE INDEX custody_policy_one_published_uq ON pay.custody_policy_versions USING btree (status) WHERE (status = 'published'::text);

CREATE UNIQUE INDEX custody_reverse_withdrawal_attempt_uq ON pay.custody_reverse_requests USING btree (withdrawal_id, attempt);

CREATE INDEX custody_stuck_threshold_network_idx ON pay.custody_stuck_threshold_events USING btree (network_id, seq DESC);

CREATE INDEX custody_sweep_policy_pair_idx ON pay.custody_sweep_policy_events USING btree (network_id, asset_id, seq DESC);

CREATE UNIQUE INDEX custody_sweep_policy_task_uq ON pay.custody_sweep_policy_events USING btree (approval_task_id);

CREATE UNIQUE INDEX custody_sweeps_intent_uq ON pay.custody_sweeps USING btree (deposit_id, tier, intent_no);

CREATE UNIQUE INDEX custody_sweeps_key_uq ON pay.custody_sweeps USING btree (idempotency_key);

CREATE UNIQUE INDEX custody_sweeps_live_uq ON pay.custody_sweeps USING btree (deposit_id, tier) WHERE (status <> ALL (ARRAY['failed'::text, 'canceled'::text]));

CREATE INDEX custody_sweeps_pair_idx ON pay.custody_sweeps USING btree (network_id, asset_id, created_at DESC);

CREATE INDEX custody_task_events_task_idx ON pay.custody_task_events USING btree (task_id, seq);

CREATE INDEX custody_task_quorum_latest_idx ON pay.custody_task_quorum_events USING btree (kind, seq DESC);

CREATE INDEX custody_tasks_due_idx ON pay.custody_tasks USING btree (status, expires_at);

CREATE INDEX custody_tasks_status_idx ON pay.custody_tasks USING btree (status, created_at DESC);

CREATE UNIQUE INDEX custody_tx_actions_key_uq ON pay.custody_tx_actions USING btree (action_key);

CREATE INDEX custody_tx_actions_withdrawal_idx ON pay.custody_tx_actions USING btree (withdrawal_id, at);

CREATE INDEX custody_tx_notes_subject_idx ON pay.custody_tx_notes USING btree (withdrawal_id, seq);

CREATE INDEX custody_tx_wallet_links_wallet_idx ON pay.custody_tx_wallet_links USING btree (wallet_id, nonce);

CREATE INDEX custody_vaults_entity_idx ON pay.custody_vaults USING btree (entity_id, vault_id);

CREATE UNIQUE INDEX custody_vaults_entity_name_uq ON pay.custody_vaults USING btree (entity_id, lower(btrim(name)));

CREATE UNIQUE INDEX custody_wallets_address_uq ON pay.custody_wallets USING btree (network_id, address) WHERE (address IS NOT NULL);

CREATE UNIQUE INDEX deposits_rail_ref_idx ON pay.deposits USING btree (rail, rail_ref);

CREATE INDEX deposits_status_idx ON pay.deposits USING btree (status);

CREATE INDEX deposits_user_idx ON pay.deposits USING btree (user_id, created_at);

CREATE INDEX dispute_case_rail_events_dispute_idx ON pay.dispute_case_rail_events USING btree (dispute_id, applied_at);

CREATE INDEX dispute_cases_merchant_idx ON pay.dispute_cases USING btree (merchant_id, opened_at, dispute_id);

CREATE INDEX dispute_cases_payment_idx ON pay.dispute_cases USING btree (payment_id, opened_at);

CREATE INDEX dispute_response_deadlines_due_idx ON pay.dispute_response_deadlines USING btree (merchant_id, response_due_at) WHERE (response_due_at IS NOT NULL);

CREATE INDEX fraud_review_cases_open_idx ON pay.fraud_review_cases USING btree (created_at, id) WHERE (status = ANY (ARRAY['open'::text, 'claimed'::text]));

CREATE UNIQUE INDEX fraud_review_cases_source_payment_ref_uidx ON pay.fraud_review_cases USING btree (source, payment_ref) WHERE (payment_ref IS NOT NULL);

CREATE INDEX fraud_review_decisions_case_idx ON pay.fraud_review_decisions USING btree (case_id, decision_id);

CREATE INDEX gas_policy_network_idx ON pay.gas_policy_events USING btree (network_id, seq DESC);

CREATE INDEX gas_refuels_network_idx ON pay.gas_refuels USING btree (network_id, seq DESC);

CREATE UNIQUE INDEX gas_refuels_ref_uq ON pay.gas_refuels USING btree (refuel_ref);

CREATE INDEX kyb_application_events_application_idx ON pay.kyb_application_events USING btree (application_id, seq DESC);

CREATE UNIQUE INDEX kyb_application_events_seq_idx ON pay.kyb_application_events USING btree (seq);

CREATE UNIQUE INDEX kyb_applications_one_draft_idx ON pay.kyb_applications USING btree (merchant_id) WHERE (state = 'draft'::text);

CREATE INDEX kyb_document_reads_document_idx ON pay.kyb_document_reads USING btree (document_id, created_at);

CREATE UNIQUE INDEX kyb_document_reviews_once_idx ON pay.kyb_document_reviews USING btree (document_id);

CREATE INDEX kyb_documents_application_key_idx ON pay.kyb_documents USING btree (application_id, document_key, seq DESC);

CREATE UNIQUE INDEX kyb_documents_seq_idx ON pay.kyb_documents USING btree (seq);

CREATE UNIQUE INDEX kyb_information_requests_key_idx ON pay.kyb_information_requests USING btree (request_key);

CREATE INDEX kyb_information_requests_merchant_idx ON pay.kyb_information_requests USING btree (merchant_id, created_at DESC);

CREATE INDEX kyb_request_events_request_idx ON pay.kyb_request_events USING btree (request_id, created_at);

CREATE INDEX link_overpayments_queue_idx ON pay.link_overpayments USING btree (status, recorded_at);

CREATE INDEX merchant_category_events_merchant_idx ON pay.merchant_category_events USING btree (merchant_id, created_at);

CREATE INDEX merchant_dispute_evidence_content_merchant_idx ON pay.merchant_dispute_evidence_content USING btree (merchant_id, evidence_id);

CREATE INDEX merchant_dispute_evidence_dispute_idx ON pay.merchant_dispute_evidence USING btree (merchant_id, dispute_id, created_at, id);

CREATE INDEX merchant_dispute_responses_dispute_idx ON pay.merchant_dispute_responses USING btree (merchant_id, dispute_id, created_at);

CREATE UNIQUE INDEX merchant_dispute_responses_request_idx ON pay.merchant_dispute_responses USING btree (merchant_id, request_id);

CREATE INDEX merchant_export_jobs_merchant_idx ON pay.merchant_export_jobs USING btree (merchant_id, created_at DESC, id DESC);

CREATE INDEX merchant_export_jobs_queue_idx ON pay.merchant_export_jobs USING btree (status, created_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]));

CREATE UNIQUE INDEX merchant_export_jobs_request_idx ON pay.merchant_export_jobs USING btree (merchant_id, request_id);

CREATE INDEX merchant_invoice_actions_invoice_idx ON pay.merchant_invoice_actions USING btree (merchant_id, invoice_id);

CREATE INDEX merchant_invoices_list_idx ON pay.merchant_invoices USING btree (merchant_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX merchant_invoices_payment_uq ON pay.merchant_invoices USING btree (payment_id) WHERE (payment_id IS NOT NULL);

CREATE INDEX merchant_kyb_events_merchant_idx ON pay.merchant_kyb_events USING btree (merchant_id, seq DESC);

CREATE UNIQUE INDEX merchant_kyb_events_seq_idx ON pay.merchant_kyb_events USING btree (seq);

CREATE INDEX merchant_notification_preference_events_actor_idx ON pay.merchant_notification_preference_events USING btree (merchant_id, actor_id, seq DESC);

CREATE INDEX merchant_notification_preference_events_merchant_idx ON pay.merchant_notification_preference_events USING btree (merchant_id, seq DESC);

CREATE UNIQUE INDEX merchant_notification_preference_events_seq_idx ON pay.merchant_notification_preference_events USING btree (seq);

CREATE UNIQUE INDEX merchant_notifications_dedupe_idx ON pay.merchant_notifications USING btree (merchant_id, dedupe_key) WHERE (dedupe_key IS NOT NULL);

CREATE INDEX merchant_notifications_feed_idx ON pay.merchant_notifications USING btree (merchant_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX merchant_payout_destinations_id_idx ON pay.merchant_payout_destinations USING btree (id);

CREATE INDEX merchant_payout_destinations_merchant_idx ON pay.merchant_payout_destinations USING btree (merchant_id);

CREATE UNIQUE INDEX merchant_payout_destinations_one_default_idx ON pay.merchant_payout_destinations USING btree (merchant_id) WHERE is_default;

CREATE UNIQUE INDEX merchant_permission_events_seq_idx ON pay.merchant_permission_events USING btree (seq);

CREATE INDEX merchant_permission_events_subject_idx ON pay.merchant_permission_events USING btree (subject_merchant_id, seq DESC);

CREATE INDEX merchant_permission_events_triple_idx ON pay.merchant_permission_events USING btree (grantee_merchant_id, subject_merchant_id, area, seq DESC);

CREATE INDEX merchant_pricing_events_merchant_idx ON pay.merchant_pricing_events USING btree (merchant_id, seq DESC);

CREATE UNIQUE INDEX merchant_pricing_events_seq_idx ON pay.merchant_pricing_events USING btree (seq);

CREATE INDEX merchant_profile_changes_merchant_idx ON pay.merchant_profile_changes USING btree (merchant_id, created_at DESC, request_id DESC);

CREATE UNIQUE INDEX merchant_profile_changes_one_open ON pay.merchant_profile_changes USING btree (merchant_id) WHERE (status = ANY (ARRAY['pending'::text, 'pending_review'::text]));

CREATE UNIQUE INDEX merchant_profile_changes_seq_idx ON pay.merchant_profile_changes USING btree (seq);

CREATE UNIQUE INDEX merchant_receive_addresses_address_idx ON pay.merchant_receive_addresses USING btree (lower(address));

CREATE INDEX merchant_receive_addresses_merchant_idx ON pay.merchant_receive_addresses USING btree (merchant_id);

CREATE UNIQUE INDEX merchant_receive_addresses_payment_idx ON pay.merchant_receive_addresses USING btree (payment_id);

CREATE INDEX merchant_status_events_merchant_idx ON pay.merchant_status_events USING btree (merchant_id, seq DESC);

CREATE UNIQUE INDEX merchant_status_events_seq_idx ON pay.merchant_status_events USING btree (seq);

CREATE INDEX merchant_team_events_merchant_idx ON pay.merchant_team_events USING btree (merchant_id, seq DESC);

CREATE UNIQUE INDEX merchant_team_events_seq_idx ON pay.merchant_team_events USING btree (seq);

CREATE INDEX merchant_team_members_merchant_idx ON pay.merchant_team_members USING btree (merchant_id, created_at, id);

CREATE UNIQUE INDEX merchant_team_members_merchant_user_idx ON pay.merchant_team_members USING btree (merchant_id, user_id);

CREATE UNIQUE INDEX merchant_team_members_one_active_idx ON pay.merchant_team_members USING btree (user_id) WHERE (status = 'active'::text);

CREATE UNIQUE INDEX merchant_terms_acceptances_once_idx ON pay.merchant_terms_acceptances USING btree (merchant_id, version);

CREATE INDEX merchant_webhook_attempts_merchant_idx ON pay.merchant_webhook_attempts USING btree (merchant_id, delivery_id);

CREATE UNIQUE INDEX merchant_webhook_attempts_resend_uq ON pay.merchant_webhook_attempts USING btree (delivery_id, resend_request_id) WHERE (resend_request_id IS NOT NULL);

CREATE INDEX merchant_webhook_deliveries_due_idx ON pay.merchant_webhook_deliveries USING btree (status, next_attempt_at);

CREATE INDEX merchant_webhook_deliveries_merchant_idx ON pay.merchant_webhook_deliveries USING btree (merchant_id, created_at);

CREATE INDEX merchant_webhook_endpoints_merchant_idx ON pay.merchant_webhook_endpoints USING btree (merchant_id);

CREATE INDEX merchant_webhook_recoveries_window_idx ON pay.merchant_webhook_recoveries USING btree (merchant_id, created_at DESC);

CREATE INDEX merchant_webhook_retries_window_idx ON pay.merchant_webhook_retries USING btree (merchant_id, created_at DESC);

CREATE INDEX merchant_webhook_rotations_endpoint_idx ON pay.merchant_webhook_rotations USING btree (merchant_id, endpoint_id);

CREATE INDEX merchants_parent_idx ON pay.merchants USING btree (parent_merchant_id);

CREATE INDEX merchants_status_idx ON pay.merchants USING btree (status);

CREATE UNIQUE INDEX merchants_user_idx ON pay.merchants USING btree (user_id);

CREATE INDEX metrics_dirty_key_idx ON pay.metrics_dirty USING btree (merchant_id, day);

CREATE INDEX metrics_dirty_marked_idx ON pay.metrics_dirty USING btree (marked_at);

CREATE INDEX metrics_merchant_day_day_idx ON pay.metrics_merchant_day USING btree (day, merchant_id);

CREATE INDEX network_fee_settings_network_idx ON pay.network_fee_settings_events USING btree (network_id, seq DESC);

CREATE INDEX operator_merchant_notes_merchant_idx ON pay.operator_merchant_notes USING btree (merchant_id, seq DESC);

CREATE UNIQUE INDEX operator_merchant_notes_seq_idx ON pay.operator_merchant_notes USING btree (seq);

CREATE INDEX pay_account_control_history ON pay.account_control_audit USING btree (merchant_id, sequence DESC);

CREATE INDEX pay_account_control_history_authorized ON pay.account_control_audit USING btree (merchant_id, sequence DESC) WHERE ((((result ->> 'outcome'::text) = 'refused'::text) AND ((result ->> 'code'::text) = ANY (ARRAY['operator.denied'::text, 'mfa.required'::text, 'authority.unavailable'::text])) AND ((result -> 'current'::text) = 'null'::jsonb)) IS NOT TRUE);

CREATE INDEX pay_account_control_history_unauthorized ON pay.account_control_audit USING btree (merchant_id, sequence DESC) WHERE ((((result ->> 'outcome'::text) = 'refused'::text) AND ((result ->> 'code'::text) = ANY (ARRAY['operator.denied'::text, 'mfa.required'::text, 'authority.unavailable'::text])) AND ((result -> 'current'::text) = 'null'::jsonb)) IS TRUE);

CREATE INDEX pay_affiliate_accruals_owed_idx ON pay.affiliate_accruals USING btree (created_at, fee_event_id) WHERE (accrued_at IS NULL);

CREATE UNIQUE INDEX pay_halt_events_request_idx ON pay.halt_events USING btree (request_id) WHERE (request_id IS NOT NULL);

CREATE INDEX pay_halt_events_scope_idx ON pay.halt_events USING btree (scope, target, id DESC);

CREATE UNIQUE INDEX pay_payment_identity_terminal ON pay.payment_admission_outcomes USING btree (business_id) WHERE (kind = ANY (ARRAY['identity_granted'::text, 'identity_cancelled'::text]));

CREATE INDEX pay_payout_admissions_asset_idx ON pay.payout_admissions USING btree (asset_id);

CREATE INDEX pay_payout_admissions_rail_idx ON pay.payout_admissions USING btree (rail_id);

CREATE UNIQUE INDEX pay_payout_identity_terminal ON pay.payout_outcomes USING btree (admission_id) WHERE (kind = ANY (ARRAY['identity_granted'::text, 'identity_cancelled'::text]));

CREATE UNIQUE INDEX pay_payout_rail_terminal ON pay.payout_outcomes USING btree (admission_id) WHERE (kind = ANY (ARRAY['rail_accepted'::text, 'rail_refused'::text]));

CREATE INDEX payer_name_holds_queue_idx ON pay.payer_name_holds USING btree (status, held_at);

CREATE INDEX payment_events_kind_idx ON pay.payment_events USING btree (payment_id, event);

CREATE INDEX payment_events_metrics_ts_idx ON pay.payment_events USING btree (ts) WHERE (event = ANY (ARRAY['captured'::text, 'refunded'::text]));

CREATE INDEX payment_events_payment_idx ON pay.payment_events USING btree (payment_id, seq);

CREATE UNIQUE INDEX payment_events_rail_event_idx ON pay.payment_events USING btree (rail_event_id) WHERE (rail_event_id IS NOT NULL);

CREATE UNIQUE INDEX payment_events_seq_idx ON pay.payment_events USING btree (seq);

CREATE INDEX payment_events_settlement_included_idx ON pay.payment_events USING btree (((payload ->> 'settlementId'::text))) WHERE (event = 'settlement.included'::text);

CREATE UNIQUE INDEX payment_links_checkout_token_uq ON pay.payment_links USING btree (checkout_token) WHERE (checkout_token IS NOT NULL);

CREATE INDEX payment_links_merchant_idx ON pay.payment_links USING btree (merchant_id);

CREATE INDEX payment_links_price_idx ON pay.payment_links USING btree (price_id) WHERE (price_id IS NOT NULL);

CREATE UNIQUE INDEX payment_links_token_hash_idx ON pay.payment_links USING btree (token_hash);

CREATE INDEX payment_profiles_merchant_idx ON pay.payment_profiles USING btree (merchant_id);

CREATE INDEX payment_unmask_reads_merchant ON pay.payment_unmask_reads USING btree (merchant_id, created_at DESC, id DESC);

CREATE INDEX payment_views_merchant ON pay.payment_views USING btree (merchant_id, visibility, created_at DESC);

CREATE UNIQUE INDEX payment_views_owner_name ON pay.payment_views USING btree (merchant_id, owner_user_id, lower(name));

CREATE INDEX payments_merchant_created_idx ON pay.payments USING btree (merchant_id, created_at);

CREATE INDEX payments_merchant_list_idx ON pay.payments USING btree (merchant_id, created_at DESC, id DESC);

CREATE INDEX payments_merchant_status_idx ON pay.payments USING btree (merchant_id, status);

CREATE UNIQUE INDEX payments_rail_ref_idx ON pay.payments USING btree (rail_adapter, rail_ref);

CREATE INDEX payout_late_sends_settlement_idx ON pay.payout_late_sends USING btree (settlement_id, attempt);

CREATE INDEX provider_terms_events_provider_idx ON pay.provider_terms_events USING btree (provider_id, seq DESC);

CREATE UNIQUE INDEX purchase_holds_ref_uq ON pay.purchase_holds USING btree (hold_ref);

CREATE INDEX purchase_holds_user_asset_idx ON pay.purchase_holds USING btree (user_id, asset_id);

CREATE UNIQUE INDEX receipt_issues_request_idx ON pay.receipt_issues USING btree (merchant_id, request_id);

CREATE UNIQUE INDEX receipt_template_requests_merchant_idx ON pay.receipt_template_requests USING btree (merchant_id, request_id) WHERE (merchant_id IS NOT NULL);

CREATE UNIQUE INDEX receipt_template_requests_ops_idx ON pay.receipt_template_requests USING btree (request_id) WHERE (merchant_id IS NULL);

CREATE INDEX receipt_template_versions_latest_idx ON pay.receipt_template_versions USING btree (merchant_id, version DESC);

CREATE UNIQUE INDEX receipt_template_versions_merchant_version_idx ON pay.receipt_template_versions USING btree (merchant_id, version) WHERE (merchant_id IS NOT NULL);

CREATE UNIQUE INDEX receipt_template_versions_ops_version_idx ON pay.receipt_template_versions USING btree (version) WHERE (merchant_id IS NULL);

CREATE INDEX registry_events_entry_idx ON pay.registry_events USING btree (registry, entry_key, seq DESC);

CREATE INDEX rest_idempotency_updated_idx ON pay.rest_idempotency USING btree (updated_at);

CREATE INDEX sandbox_events_sandbox_day ON pay.sandbox_events USING btree (user_id, sandbox_id, kind, created_at);

CREATE INDEX screening_case_events_case_idx ON pay.screening_case_events USING btree (subject_kind, subject_key, seq DESC);

CREATE INDEX screening_cases_desk_idx ON pay.screening_cases USING btree (updated_at DESC, subject_key);

CREATE INDEX screening_cases_grant_idx ON pay.screening_cases USING btree (subject_kind, party_ref, asset_id) WHERE ((decision = 'released'::text) AND (release_consumed_at IS NULL));

CREATE UNIQUE INDEX screening_cases_spent_for_uq ON pay.screening_cases USING btree (release_spent_for) WHERE (release_spent_for IS NOT NULL);

CREATE INDEX settlements_merchant_list_idx ON pay.settlements USING btree (merchant_id, created_at DESC, id DESC);

CREATE INDEX settlements_metrics_created_idx ON pay.settlements USING btree (created_at);

CREATE INDEX settlements_status_idx ON pay.settlements USING btree (status);

CREATE UNIQUE INDEX settlements_window_idx ON pay.settlements USING btree (merchant_id, "window", asset_id);

CREATE INDEX stores_merchant_idx ON pay.stores USING btree (merchant_id, status, created_at, id);

CREATE UNIQUE INDEX stores_name_once ON pay.stores USING btree (merchant_id, lower(name));

CREATE UNIQUE INDEX subscription_create_idempotency_subscription_uq ON pay.subscription_create_idempotency USING btree (subscription_id) WHERE (subscription_id IS NOT NULL);

CREATE UNIQUE INDEX subscription_executions_idempotency_key_idx ON pay.subscription_executions USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE UNIQUE INDEX subscription_executions_ledger_tx_id_uq ON pay.subscription_executions USING btree (ledger_tx_id) WHERE (ledger_tx_id IS NOT NULL);

CREATE UNIQUE INDEX subscription_executions_occurrence_idx ON pay.subscription_executions USING btree (subscription_id, occurrence);

CREATE UNIQUE INDEX subscription_executions_payment_id_uq ON pay.subscription_executions USING btree (payment_id) WHERE (payment_id IS NOT NULL);

CREATE INDEX subscription_executions_payment_idx ON pay.subscription_executions USING btree (payment_id) WHERE (payment_id IS NOT NULL);

CREATE INDEX subscription_executions_retry_idx ON pay.subscription_executions USING btree (status, last_attempt_at) WHERE (exhausted_at IS NULL);

CREATE INDEX subscription_executions_status_idx ON pay.subscription_executions USING btree (status);

CREATE INDEX subscription_mandates_customer_idx ON pay.subscription_mandates USING btree (customer_id);

CREATE INDEX subscription_mandates_merchant_idx ON pay.subscription_mandates USING btree (merchant_id);

CREATE INDEX subscriptions_due_idx ON pay.subscriptions USING btree (status, next_run_at);

CREATE INDEX subscriptions_mandate_idx ON pay.subscriptions USING btree (mandate_id);

CREATE INDEX subscriptions_merchant_idx ON pay.subscriptions USING btree (merchant_id);

CREATE UNIQUE INDEX subscriptions_one_open_per_mandate_uq ON pay.subscriptions USING btree (mandate_id) WHERE (status = ANY (ARRAY['active'::pay.subscription_status, 'paused'::pay.subscription_status]));

CREATE INDEX subscriptions_price_idx ON pay.subscriptions USING btree (price_id) WHERE (price_id IS NOT NULL);

CREATE INDEX subscriptions_stalled_idx ON pay.subscriptions USING btree (stall_reason) WHERE (stall_reason IS NOT NULL);

CREATE INDEX travel_rule_inbound_rule_asset_idx ON pay.travel_rule_inbound_rule_events USING btree (asset_id, seq DESC);

CREATE INDEX travel_rule_messages_transfer_idx ON pay.travel_rule_messages USING btree (transfer_id, seq DESC);

CREATE INDEX travel_rule_rule_key_idx ON pay.travel_rule_rule_events USING btree (region, entity, asset_id, seq DESC);

CREATE UNIQUE INDEX travel_rule_transfers_withdrawal_uq ON pay.travel_rule_transfers USING btree (withdrawal_id);

CREATE INDEX travel_rule_transitions_transfer_idx ON pay.travel_rule_transitions USING btree (transfer_id, seq DESC);

CREATE UNIQUE INDEX utxo_consolidations_ref_uq ON pay.utxo_consolidations USING btree (intent_ref);

CREATE INDEX utxo_records_wallet_state_idx ON pay.utxo_records USING btree (wallet_id, state);

CREATE INDEX utxo_trigger_network_idx ON pay.utxo_trigger_events USING btree (network_id, seq DESC);

CREATE INDEX withdrawal_approval_events_request_idx ON pay.withdrawal_approval_events USING btree (request_id, seq);

CREATE INDEX withdrawal_approval_policy_latest_idx ON pay.withdrawal_approval_policy_events USING btree (user_id, asset_id, seq DESC);

CREATE INDEX withdrawal_approval_requests_due_idx ON pay.withdrawal_approval_requests USING btree (status, expires_at);

CREATE INDEX withdrawal_approval_requests_team_idx ON pay.withdrawal_approval_requests USING btree (team_account_id, status, created_at DESC);

CREATE INDEX withdrawal_limit_events_entry_idx ON pay.withdrawal_limit_events USING btree (tier, asset_id, seq DESC);

CREATE INDEX withdrawal_network_rule_events_pair_idx ON pay.withdrawal_network_rule_events USING btree (asset_id, network_id, seq DESC);

CREATE UNIQUE INDEX withdrawal_quote_acceptances_user_ref_uq ON pay.withdrawal_quote_acceptances USING btree (user_id, client_ref);

CREATE UNIQUE INDEX withdrawal_quotes_user_ref_uq ON pay.withdrawal_quotes USING btree (user_id, quote_ref);

CREATE INDEX withdrawal_return_events_subject_idx ON pay.withdrawal_return_events USING btree (withdrawal_id, seq DESC);

CREATE INDEX withdrawal_returns_recorded_idx ON pay.withdrawal_returns USING btree (recorded_at DESC, withdrawal_id DESC);

CREATE UNIQUE INDEX withdrawal_returns_ref_uq ON pay.withdrawal_returns USING btree (return_ref);

CREATE UNIQUE INDEX withdrawals_client_ref_idx ON pay.withdrawals USING btree (user_id, client_ref);

CREATE UNIQUE INDEX withdrawals_quote_ref_idx ON pay.withdrawals USING btree (user_id, quote_ref) WHERE (quote_ref IS NOT NULL);

CREATE INDEX withdrawals_status_idx ON pay.withdrawals USING btree (status);

CREATE INDEX withdrawals_user_idx ON pay.withdrawals USING btree (user_id, created_at);

CREATE TRIGGER allowlist_decisions_append_only_trg BEFORE DELETE OR UPDATE ON pay.allowlist_decisions FOR EACH ROW EXECUTE FUNCTION pay.allowlist_append_only();

CREATE TRIGGER allowlist_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.allowlist_events FOR EACH ROW EXECUTE FUNCTION pay.allowlist_append_only();

CREATE TRIGGER allowlist_mode_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.allowlist_mode_events FOR EACH ROW EXECUTE FUNCTION pay.allowlist_append_only();

CREATE TRIGGER allowlist_onetime_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.allowlist_onetime_policy_events FOR EACH ROW EXECUTE FUNCTION pay.allowlist_append_only();

CREATE TRIGGER allowlist_quorum_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.allowlist_quorum_events FOR EACH ROW EXECUTE FUNCTION pay.allowlist_append_only();

CREATE TRIGGER b2b_ramp_bank_lines_append_only_trg BEFORE DELETE OR UPDATE ON pay.b2b_ramp_bank_lines FOR EACH ROW EXECUTE FUNCTION pay.b2b_ramp_bank_lines_append_only();

CREATE TRIGGER b2b_ramp_credits_append_only_trg BEFORE DELETE OR UPDATE ON pay.b2b_ramp_credits FOR EACH ROW EXECUTE FUNCTION pay.b2b_ramp_credits_append_only();

CREATE TRIGGER business_categories_versioned_trg BEFORE DELETE OR UPDATE ON pay.business_categories FOR EACH ROW EXECUTE FUNCTION pay.business_categories_versioned();

CREATE TRIGGER business_category_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.business_category_events FOR EACH ROW EXECUTE FUNCTION pay.business_category_append_only();

CREATE TRIGGER catalog_prices_fixed_trg BEFORE UPDATE ON pay.catalog_prices FOR EACH ROW EXECUTE FUNCTION pay.catalog_prices_fixed();

CREATE TRIGGER catalog_product_images_kept_trg BEFORE UPDATE ON pay.catalog_product_images FOR EACH ROW EXECUTE FUNCTION pay.catalog_product_images_kept();

CREATE TRIGGER catalog_product_imports_kept_trg BEFORE DELETE OR UPDATE ON pay.catalog_product_imports FOR EACH ROW EXECUTE FUNCTION pay.catalog_product_imports_kept();

CREATE TRIGGER catalog_products_versioned_trg BEFORE UPDATE ON pay.catalog_products FOR EACH ROW EXECUTE FUNCTION pay.catalog_products_versioned();

CREATE TRIGGER checkout_branding_saves_kept_trg BEFORE DELETE OR UPDATE ON pay.checkout_branding_saves FOR EACH ROW EXECUTE FUNCTION pay.checkout_branding_saves_kept();

CREATE TRIGGER checkout_method_saves_kept_trg BEFORE DELETE OR UPDATE ON pay.checkout_method_saves FOR EACH ROW EXECUTE FUNCTION pay.checkout_method_saves_kept();

CREATE TRIGGER checkout_sessions_merchant_match_trg BEFORE INSERT OR UPDATE ON pay.checkout_sessions FOR EACH ROW EXECUTE FUNCTION pay.checkout_sessions_merchant_match();

CREATE TRIGGER checkout_sessions_metrics_dirty_trg AFTER INSERT OR DELETE OR UPDATE ON pay.checkout_sessions FOR EACH ROW EXECUTE FUNCTION pay.metrics_sessions_trg();

CREATE TRIGGER confirmation_override_approvals_append_only_trg BEFORE DELETE OR UPDATE ON pay.confirmation_override_approvals FOR EACH ROW EXECUTE FUNCTION pay.custody_tx_append_only();

CREATE TRIGGER confirmation_override_requests_append_only_trg BEFORE DELETE OR UPDATE ON pay.confirmation_override_requests FOR EACH ROW EXECUTE FUNCTION pay.custody_tx_append_only();

CREATE TRIGGER control_audit_append_only_trg BEFORE DELETE OR UPDATE ON pay.control_audit FOR EACH ROW EXECUTE FUNCTION pay.control_append_only();

CREATE TRIGGER control_limit_requests_close_once_trg BEFORE DELETE OR UPDATE ON pay.control_limit_requests FOR EACH ROW EXECUTE FUNCTION pay.control_limit_requests_close_once();

CREATE TRIGGER control_payout_approvals_binding_frozen_trg BEFORE UPDATE ON pay.control_payout_approvals FOR EACH ROW EXECUTE FUNCTION pay.control_payout_approvals_binding_frozen();

CREATE TRIGGER control_pricing_rules_immutable_trg BEFORE DELETE OR UPDATE ON pay.control_pricing_rules FOR EACH ROW EXECUTE FUNCTION pay.control_pricing_rules_immutable();

CREATE TRIGGER control_snapshots_append_only_trg BEFORE DELETE OR UPDATE ON pay.control_pricing_snapshots FOR EACH ROW EXECUTE FUNCTION pay.control_append_only();

CREATE TRIGGER crypto_deposit_addresses_immutable_trg BEFORE DELETE OR UPDATE ON pay.crypto_deposit_addresses FOR EACH ROW EXECUTE FUNCTION pay.crypto_deposit_addresses_immutable();

CREATE TRIGGER custody_approver_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_approver_events FOR EACH ROW EXECUTE FUNCTION pay.custody_tasks_append_only();

CREATE TRIGGER custody_deposit_setting_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_deposit_setting_events FOR EACH ROW EXECUTE FUNCTION pay.custody_deposit_setting_events_append_only();

CREATE TRIGGER custody_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_events FOR EACH ROW EXECUTE FUNCTION pay.custody_events_append_only();

CREATE TRIGGER custody_lifecycle_timeout_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_lifecycle_timeout_events FOR EACH ROW EXECUTE FUNCTION pay.custody_tx_append_only();

CREATE TRIGGER custody_policy_immutable_trg BEFORE DELETE OR UPDATE ON pay.custody_policy_versions FOR EACH ROW EXECUTE FUNCTION pay.custody_policy_immutable();

CREATE TRIGGER custody_reverse_approvals_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_reverse_approvals FOR EACH ROW EXECUTE FUNCTION pay.custody_stuck_append_only();

CREATE TRIGGER custody_reverse_outcomes_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_reverse_outcomes FOR EACH ROW EXECUTE FUNCTION pay.custody_stuck_append_only();

CREATE TRIGGER custody_reverse_requests_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_reverse_requests FOR EACH ROW EXECUTE FUNCTION pay.custody_stuck_append_only();

CREATE TRIGGER custody_stuck_threshold_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_stuck_threshold_events FOR EACH ROW EXECUTE FUNCTION pay.custody_stuck_append_only();

CREATE TRIGGER custody_task_decisions_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_task_decisions FOR EACH ROW EXECUTE FUNCTION pay.custody_tasks_append_only();

CREATE TRIGGER custody_task_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_task_events FOR EACH ROW EXECUTE FUNCTION pay.custody_tasks_append_only();

CREATE TRIGGER custody_task_quorum_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_task_quorum_events FOR EACH ROW EXECUTE FUNCTION pay.custody_tasks_append_only();

CREATE TRIGGER custody_tx_action_outcomes_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_tx_action_outcomes FOR EACH ROW EXECUTE FUNCTION pay.custody_stuck_append_only();

CREATE TRIGGER custody_tx_actions_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_tx_actions FOR EACH ROW EXECUTE FUNCTION pay.custody_stuck_append_only();

CREATE TRIGGER custody_tx_notes_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_tx_notes FOR EACH ROW EXECUTE FUNCTION pay.custody_tx_append_only();

CREATE TRIGGER custody_tx_wallet_links_append_only_trg BEFORE DELETE OR UPDATE ON pay.custody_tx_wallet_links FOR EACH ROW EXECUTE FUNCTION pay.custody_stuck_append_only();

CREATE TRIGGER custody_vaults_no_delete_trg BEFORE DELETE ON pay.custody_vaults FOR EACH ROW EXECUTE FUNCTION pay.custody_vaults_no_delete();

CREATE TRIGGER dispute_case_rail_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.dispute_case_rail_events FOR EACH ROW EXECUTE FUNCTION pay.dispute_case_rail_events_append_only();

CREATE TRIGGER dispute_cases_guard_trg BEFORE DELETE OR UPDATE ON pay.dispute_cases FOR EACH ROW EXECUTE FUNCTION pay.dispute_cases_guard();

CREATE TRIGGER dispute_response_deadlines_guard_trg BEFORE DELETE OR UPDATE ON pay.dispute_response_deadlines FOR EACH ROW EXECUTE FUNCTION pay.dispute_response_deadline_guard();

CREATE TRIGGER fraud_review_decisions_append_only_trg BEFORE DELETE OR UPDATE ON pay.fraud_review_decisions FOR EACH ROW EXECUTE FUNCTION pay.fraud_review_decisions_append_only();

CREATE TRIGGER fraud_review_decisions_append_only_truncate_trg BEFORE TRUNCATE ON pay.fraud_review_decisions FOR EACH STATEMENT EXECUTE FUNCTION pay.fraud_review_decisions_append_only();

CREATE TRIGGER gas_policy_append_only_trg BEFORE DELETE OR UPDATE ON pay.gas_policy_events FOR EACH ROW EXECUTE FUNCTION pay.custody_fees_append_only();

CREATE TRIGGER gas_refuels_append_only_trg BEFORE DELETE OR UPDATE ON pay.gas_refuels FOR EACH ROW EXECUTE FUNCTION pay.custody_fees_append_only();

CREATE TRIGGER kyb_application_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.kyb_application_events FOR EACH ROW EXECUTE FUNCTION pay.kyb_application_events_append_only();

CREATE TRIGGER kyb_document_reads_append_only_trg BEFORE DELETE OR UPDATE ON pay.kyb_document_reads FOR EACH ROW EXECUTE FUNCTION pay.kyb_document_review_append_only();

CREATE TRIGGER kyb_document_reviews_append_only_trg BEFORE DELETE OR UPDATE ON pay.kyb_document_reviews FOR EACH ROW EXECUTE FUNCTION pay.kyb_document_review_append_only();

CREATE TRIGGER kyb_documents_verdict_only_trg BEFORE DELETE OR UPDATE ON pay.kyb_documents FOR EACH ROW EXECUTE FUNCTION pay.kyb_documents_verdict_only();

CREATE TRIGGER kyb_information_requests_forward_only_trg BEFORE DELETE OR UPDATE ON pay.kyb_information_requests FOR EACH ROW EXECUTE FUNCTION pay.kyb_information_requests_forward_only();

CREATE TRIGGER kyb_request_answers_append_only_trg BEFORE DELETE OR UPDATE ON pay.kyb_request_answers FOR EACH ROW EXECUTE FUNCTION pay.kyb_request_append_only();

CREATE TRIGGER kyb_request_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.kyb_request_events FOR EACH ROW EXECUTE FUNCTION pay.kyb_request_append_only();

CREATE TRIGGER link_overpayments_kept_trg BEFORE DELETE ON pay.link_overpayments FOR EACH ROW EXECUTE FUNCTION pay.link_overpayments_kept();

CREATE TRIGGER merchant_category_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_category_events FOR EACH ROW EXECUTE FUNCTION pay.business_category_append_only();

CREATE TRIGGER merchant_dispute_evidence_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_dispute_evidence FOR EACH ROW EXECUTE FUNCTION pay.merchant_dispute_ops_append_only();

CREATE TRIGGER merchant_dispute_evidence_content_guard_trg BEFORE INSERT OR DELETE OR UPDATE ON pay.merchant_dispute_evidence_content FOR EACH ROW EXECUTE FUNCTION pay.merchant_dispute_evidence_content_guard();

CREATE TRIGGER merchant_dispute_responses_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_dispute_responses FOR EACH ROW EXECUTE FUNCTION pay.merchant_dispute_ops_append_only();

CREATE TRIGGER merchant_invoice_actions_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_invoice_actions FOR EACH ROW EXECUTE FUNCTION pay.merchant_invoice_actions_append_only();

CREATE CONSTRAINT TRIGGER merchant_invoice_lines_match_total_trg AFTER INSERT OR DELETE OR UPDATE ON pay.merchant_invoice_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pay.merchant_invoice_lines_match_total();

CREATE TRIGGER merchant_kyb_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_kyb_events FOR EACH ROW EXECUTE FUNCTION pay.merchant_kyb_events_append_only();

CREATE TRIGGER merchant_notification_preference_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_notification_preference_events FOR EACH ROW EXECUTE FUNCTION pay.merchant_notification_preference_events_append_only();

CREATE TRIGGER merchant_permission_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_permission_events FOR EACH ROW EXECUTE FUNCTION pay.merchant_permission_events_append_only();

CREATE TRIGGER merchant_permission_events_commit_order_trg BEFORE INSERT ON pay.merchant_permission_events FOR EACH ROW EXECUTE FUNCTION pay.merchant_permission_events_commit_order();

CREATE TRIGGER merchant_pricing_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_pricing_events FOR EACH ROW EXECUTE FUNCTION pay.merchant_pricing_events_append_only();

CREATE TRIGGER merchant_status_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_status_events FOR EACH ROW EXECUTE FUNCTION pay.merchant_status_events_append_only();

CREATE TRIGGER merchant_team_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_team_events FOR EACH ROW EXECUTE FUNCTION pay.merchant_team_events_append_only();

CREATE TRIGGER merchant_terms_acceptances_append_only_trg BEFORE DELETE OR UPDATE ON pay.merchant_terms_acceptances FOR EACH ROW EXECUTE FUNCTION pay.merchant_terms_acceptances_append_only();

CREATE TRIGGER merchants_parent_no_cycle_trg BEFORE INSERT OR UPDATE OF parent_merchant_id ON pay.merchants FOR EACH ROW EXECUTE FUNCTION pay.merchants_parent_no_cycle();

CREATE TRIGGER network_fee_settings_append_only_trg BEFORE DELETE OR UPDATE ON pay.network_fee_settings_events FOR EACH ROW EXECUTE FUNCTION pay.custody_fees_append_only();

CREATE TRIGGER operator_merchant_notes_guard_trg BEFORE DELETE OR UPDATE ON pay.operator_merchant_notes FOR EACH ROW EXECUTE FUNCTION pay.operator_merchant_notes_guard();

CREATE TRIGGER pay_control_audit_immutable BEFORE DELETE OR UPDATE ON pay.account_control_audit FOR EACH ROW EXECUTE FUNCTION pay.founder_control_records_immutable();

CREATE TRIGGER pay_control_requests_immutable BEFORE DELETE OR UPDATE ON pay.account_control_requests FOR EACH ROW EXECUTE FUNCTION pay.founder_control_records_immutable();

CREATE TRIGGER pay_halt_autotrip_window_no_delete BEFORE DELETE ON pay.halt_autotrip_window FOR EACH ROW EXECUTE FUNCTION pay.halt_rows_not_deletable();

CREATE TRIGGER pay_halt_clear_requests_no_delete BEFORE DELETE ON pay.halt_clear_requests FOR EACH ROW EXECUTE FUNCTION pay.halt_rows_not_deletable();

CREATE TRIGGER pay_halt_events_immutable BEFORE DELETE OR UPDATE ON pay.halt_events FOR EACH ROW EXECUTE FUNCTION pay.founder_control_records_immutable();

CREATE TRIGGER pay_halts_no_delete BEFORE DELETE ON pay.halts FOR EACH ROW EXECUTE FUNCTION pay.halt_rows_not_deletable();

CREATE TRIGGER pay_payment_admission_outcomes_immutable BEFORE DELETE OR UPDATE ON pay.payment_admission_outcomes FOR EACH ROW EXECUTE FUNCTION pay.founder_control_records_immutable();

CREATE TRIGGER pay_payment_admissions_immutable BEFORE DELETE OR UPDATE ON pay.payment_admissions FOR EACH ROW EXECUTE FUNCTION pay.founder_control_records_immutable();

CREATE TRIGGER pay_payout_admission_immutable BEFORE DELETE OR UPDATE ON pay.payout_admissions FOR EACH ROW EXECUTE FUNCTION pay.founder_control_records_immutable();

CREATE TRIGGER pay_payout_late_sends_immutable BEFORE DELETE OR UPDATE ON pay.payout_late_sends FOR EACH ROW EXECUTE FUNCTION pay.founder_control_records_immutable();

CREATE TRIGGER pay_payout_outcomes_immutable BEFORE DELETE OR UPDATE ON pay.payout_outcomes FOR EACH ROW EXECUTE FUNCTION pay.founder_control_records_immutable();

CREATE TRIGGER payer_name_holds_kept_trg BEFORE DELETE ON pay.payer_name_holds FOR EACH ROW EXECUTE FUNCTION pay.payer_name_holds_kept();

CREATE TRIGGER payer_names_kept_trg BEFORE DELETE OR UPDATE ON pay.payer_names FOR EACH ROW EXECUTE FUNCTION pay.payer_names_kept();

CREATE TRIGGER payment_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.payment_events FOR EACH ROW EXECUTE FUNCTION pay.payment_events_append_only();

CREATE TRIGGER payment_events_append_only_truncate_trg BEFORE TRUNCATE ON pay.payment_events FOR EACH STATEMENT EXECUTE FUNCTION pay.payment_events_append_only();

CREATE TRIGGER payment_events_metrics_dirty_trg AFTER INSERT ON pay.payment_events FOR EACH ROW WHEN ((new.event = ANY (ARRAY['captured'::text, 'refunded'::text]))) EXECUTE FUNCTION pay.metrics_events_trg();

CREATE TRIGGER payment_links_price_kept_trg BEFORE UPDATE OF price_id ON pay.payment_links FOR EACH ROW EXECUTE FUNCTION pay.payment_links_price_kept();

CREATE TRIGGER payment_status_email_queue_append_only_trg BEFORE DELETE OR UPDATE ON pay.payment_status_email_queue FOR EACH ROW EXECUTE FUNCTION pay.receipt_branding_append_only();

CREATE TRIGGER payment_unmask_reads_immutable BEFORE DELETE OR UPDATE ON pay.payment_unmask_reads FOR EACH ROW EXECUTE FUNCTION pay.payment_unmask_reads_immutable();

CREATE TRIGGER payments_amount_frozen_trg BEFORE UPDATE ON pay.payments FOR EACH ROW EXECUTE FUNCTION pay.payments_amount_frozen();

CREATE TRIGGER payments_metrics_dirty_trg AFTER INSERT OR DELETE OR UPDATE ON pay.payments FOR EACH ROW EXECUTE FUNCTION pay.metrics_payments_trg();

CREATE TRIGGER provider_fee_lines_append_only_trg BEFORE DELETE OR UPDATE ON pay.provider_fee_lines FOR EACH ROW EXECUTE FUNCTION pay.provider_terms_append_only();

CREATE TRIGGER provider_terms_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.provider_terms_events FOR EACH ROW EXECUTE FUNCTION pay.provider_terms_append_only();

CREATE TRIGGER provider_terms_versioned_trg BEFORE DELETE OR UPDATE ON pay.provider_terms FOR EACH ROW EXECUTE FUNCTION pay.provider_terms_versioned();

CREATE TRIGGER purchase_hold_policy_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.purchase_hold_policy_events FOR EACH ROW EXECUTE FUNCTION pay.purchase_holds_append_only();

CREATE TRIGGER purchase_hold_releases_append_only_trg BEFORE DELETE OR UPDATE ON pay.purchase_hold_releases FOR EACH ROW EXECUTE FUNCTION pay.purchase_holds_append_only();

CREATE TRIGGER purchase_holds_append_only_trg BEFORE DELETE OR UPDATE ON pay.purchase_holds FOR EACH ROW EXECUTE FUNCTION pay.purchase_holds_append_only();

CREATE TRIGGER receipt_issues_append_only_trg BEFORE DELETE OR UPDATE ON pay.receipt_issues FOR EACH ROW EXECUTE FUNCTION pay.receipt_branding_append_only();

CREATE TRIGGER receipt_template_requests_append_only_trg BEFORE DELETE OR UPDATE ON pay.receipt_template_requests FOR EACH ROW EXECUTE FUNCTION pay.receipt_branding_append_only();

CREATE TRIGGER receipt_template_versions_append_only_trg BEFORE DELETE OR UPDATE ON pay.receipt_template_versions FOR EACH ROW EXECUTE FUNCTION pay.receipt_branding_append_only();

CREATE TRIGGER registry_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.registry_events FOR EACH ROW EXECUTE FUNCTION pay.registry_events_append_only();

CREATE TRIGGER screening_case_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.screening_case_events FOR EACH ROW EXECUTE FUNCTION pay.screening_case_events_append_only();

CREATE TRIGGER settlements_metrics_dirty_trg AFTER INSERT OR DELETE OR UPDATE ON pay.settlements FOR EACH ROW EXECUTE FUNCTION pay.metrics_settlements_trg();

CREATE TRIGGER stores_fixed_trg BEFORE UPDATE ON pay.stores FOR EACH ROW EXECUTE FUNCTION pay.stores_fixed();

CREATE TRIGGER stores_kept_trg BEFORE DELETE ON pay.stores FOR EACH ROW EXECUTE FUNCTION pay.stores_kept();

CREATE TRIGGER subscription_create_idempotency_immutable_trg BEFORE DELETE OR UPDATE ON pay.subscription_create_idempotency FOR EACH ROW EXECUTE FUNCTION pay.subscription_create_idempotency_immutable();

CREATE TRIGGER subscription_executions_identity_insert_trg AFTER INSERT ON pay.subscription_executions FOR EACH ROW EXECUTE FUNCTION pay.subscription_executions_identity_on_insert();

CREATE TRIGGER subscription_executions_identity_update_trg BEFORE UPDATE ON pay.subscription_executions FOR EACH ROW EXECUTE FUNCTION pay.subscription_executions_identity_on_update();

CREATE TRIGGER subscription_executions_within_mandate_trg BEFORE INSERT OR UPDATE OF amount, subscription_id ON pay.subscription_executions FOR EACH ROW EXECUTE FUNCTION pay.subscription_executions_within_mandate();

CREATE TRIGGER subscriptions_price_kept_trg BEFORE UPDATE OF price_id ON pay.subscriptions FOR EACH ROW EXECUTE FUNCTION pay.subscriptions_price_kept();

CREATE TRIGGER travel_rule_messages_append_only_trg BEFORE DELETE OR UPDATE ON pay.travel_rule_messages FOR EACH ROW EXECUTE FUNCTION pay.travel_rule_append_only();

CREATE TRIGGER travel_rule_rule_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.travel_rule_rule_events FOR EACH ROW EXECUTE FUNCTION pay.travel_rule_append_only();

CREATE TRIGGER travel_rule_transfers_append_only_trg BEFORE DELETE OR UPDATE ON pay.travel_rule_transfers FOR EACH ROW EXECUTE FUNCTION pay.travel_rule_append_only();

CREATE TRIGGER travel_rule_transitions_append_only_trg BEFORE DELETE OR UPDATE ON pay.travel_rule_transitions FOR EACH ROW EXECUTE FUNCTION pay.travel_rule_append_only();

CREATE TRIGGER travel_rule_wait_limit_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.travel_rule_wait_limit_events FOR EACH ROW EXECUTE FUNCTION pay.travel_rule_append_only();

CREATE TRIGGER utxo_consolidation_outcomes_append_only_trg BEFORE DELETE OR UPDATE ON pay.utxo_consolidation_outcomes FOR EACH ROW EXECUTE FUNCTION pay.custody_utxo_append_only();

CREATE TRIGGER utxo_consolidations_append_only_trg BEFORE DELETE OR UPDATE ON pay.utxo_consolidations FOR EACH ROW EXECUTE FUNCTION pay.custody_utxo_append_only();

CREATE TRIGGER utxo_label_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.utxo_label_events FOR EACH ROW EXECUTE FUNCTION pay.custody_utxo_append_only();

CREATE TRIGGER utxo_records_no_delete_trg BEFORE DELETE ON pay.utxo_records FOR EACH ROW EXECUTE FUNCTION pay.utxo_records_no_delete();

CREATE TRIGGER utxo_trigger_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.utxo_trigger_events FOR EACH ROW EXECUTE FUNCTION pay.custody_utxo_append_only();

CREATE TRIGGER withdrawal_approval_decisions_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_approval_decisions FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_approvals_append_only();

CREATE TRIGGER withdrawal_approval_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_approval_events FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_approvals_append_only();

CREATE TRIGGER withdrawal_approval_policy_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_approval_policy_events FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_approvals_append_only();

CREATE TRIGGER withdrawal_limit_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_limit_events FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_limit_events_append_only();

CREATE TRIGGER withdrawal_network_rule_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_network_rule_events FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_network_rule_events_append_only();

CREATE TRIGGER withdrawal_quote_acceptances_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_quote_acceptances FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_quotes_append_only();

CREATE TRIGGER withdrawal_quote_policy_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_quote_policy_events FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_quotes_append_only();

CREATE TRIGGER withdrawal_quotes_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_quotes FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_quotes_append_only();

CREATE TRIGGER withdrawal_return_credits_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_return_credits FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_returns_append_only();

CREATE TRIGGER withdrawal_return_events_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_return_events FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_returns_append_only();

CREATE TRIGGER withdrawal_return_postings_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_return_postings FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_returns_append_only();

CREATE TRIGGER withdrawal_returns_append_only_trg BEFORE DELETE OR UPDATE ON pay.withdrawal_returns FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_returns_append_only();

CREATE TRIGGER withdrawal_terms_frozen_trg BEFORE UPDATE ON pay.withdrawals FOR EACH ROW EXECUTE FUNCTION pay.withdrawal_terms_frozen();

ALTER TABLE ONLY pay.affiliate_accruals
    ADD CONSTRAINT affiliate_accruals_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES pay.settlements(id);

ALTER TABLE ONLY pay.allowlist_decisions
    ADD CONSTRAINT allowlist_decisions_change_id_fkey FOREIGN KEY (change_id) REFERENCES pay.allowlist_changes(id);

ALTER TABLE ONLY pay.allowlist_entries
    ADD CONSTRAINT allowlist_entries_change_id_fkey FOREIGN KEY (change_id) REFERENCES pay.allowlist_changes(id);

ALTER TABLE ONLY pay.allowlist_events
    ADD CONSTRAINT allowlist_events_change_id_fkey FOREIGN KEY (change_id) REFERENCES pay.allowlist_changes(id);

ALTER TABLE ONLY pay.allowlist_events
    ADD CONSTRAINT allowlist_events_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES pay.allowlist_entries(id);

ALTER TABLE ONLY pay.b2b_ramp_bank_lines
    ADD CONSTRAINT b2b_ramp_bank_lines_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.b2b_ramp_credits
    ADD CONSTRAINT b2b_ramp_credits_bank_line_pk_fkey FOREIGN KEY (bank_line_pk) REFERENCES pay.b2b_ramp_bank_lines(id);

ALTER TABLE ONLY pay.b2b_ramp_credits
    ADD CONSTRAINT b2b_ramp_credits_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.business_category_events
    ADD CONSTRAINT business_category_events_key_fkey FOREIGN KEY (key) REFERENCES pay.business_categories(key);

ALTER TABLE ONLY pay.catalog_prices
    ADD CONSTRAINT catalog_prices_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.catalog_prices
    ADD CONSTRAINT catalog_prices_product_id_fkey FOREIGN KEY (product_id) REFERENCES pay.catalog_products(id);

ALTER TABLE ONLY pay.catalog_prices
    ADD CONSTRAINT catalog_prices_replaces_id_fkey FOREIGN KEY (replaces_id) REFERENCES pay.catalog_prices(id);

ALTER TABLE ONLY pay.catalog_product_images
    ADD CONSTRAINT catalog_product_images_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.catalog_product_imports
    ADD CONSTRAINT catalog_product_imports_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.catalog_product_tombstones
    ADD CONSTRAINT catalog_product_tombstones_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.catalog_product_unavailable
    ADD CONSTRAINT catalog_product_unavailable_product_id_fkey FOREIGN KEY (product_id) REFERENCES pay.catalog_products(id) ON DELETE CASCADE;

ALTER TABLE ONLY pay.catalog_product_unavailable
    ADD CONSTRAINT catalog_product_unavailable_store_id_fkey FOREIGN KEY (store_id) REFERENCES pay.stores(id);

ALTER TABLE ONLY pay.catalog_products
    ADD CONSTRAINT catalog_products_image_id_fkey FOREIGN KEY (image_id) REFERENCES pay.catalog_product_images(id);

ALTER TABLE ONLY pay.catalog_products
    ADD CONSTRAINT catalog_products_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.checkout_branding
    ADD CONSTRAINT checkout_branding_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.checkout_branding_saves
    ADD CONSTRAINT checkout_branding_saves_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.checkout_method_saves
    ADD CONSTRAINT checkout_method_saves_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.checkout_methods
    ADD CONSTRAINT checkout_methods_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.checkout_sessions
    ADD CONSTRAINT checkout_sessions_link_id_fkey FOREIGN KEY (link_id) REFERENCES pay.payment_links(id);

ALTER TABLE ONLY pay.checkout_sessions
    ADD CONSTRAINT checkout_sessions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.checkout_sessions
    ADD CONSTRAINT checkout_sessions_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES pay.payments(id);

ALTER TABLE ONLY pay.confirmation_override_approvals
    ADD CONSTRAINT confirmation_override_approvals_request_id_fkey FOREIGN KEY (request_id) REFERENCES pay.confirmation_override_requests(id);

ALTER TABLE ONLY pay.confirmation_override_requests
    ADD CONSTRAINT confirmation_override_requests_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawals(id);

ALTER TABLE ONLY pay.control_beneficiaries
    ADD CONSTRAINT control_beneficiaries_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.control_cap_events
    ADD CONSTRAINT control_cap_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.control_cap_usage
    ADD CONSTRAINT control_cap_usage_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.control_limit_requests
    ADD CONSTRAINT control_limit_requests_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.control_merchant_profiles
    ADD CONSTRAINT control_merchant_profiles_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.control_merchant_profiles
    ADD CONSTRAINT control_merchant_profiles_tier_id_fkey FOREIGN KEY (tier_id) REFERENCES pay.control_tiers(id);

ALTER TABLE ONLY pay.control_payout_approvals
    ADD CONSTRAINT control_payout_approvals_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.control_payout_approvals
    ADD CONSTRAINT control_payout_approvals_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES pay.settlements(id);

ALTER TABLE ONLY pay.control_pricing_snapshots
    ADD CONSTRAINT control_pricing_snapshots_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.control_pricing_snapshots
    ADD CONSTRAINT control_pricing_snapshots_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES pay.control_pricing_rules(id);

ALTER TABLE ONLY pay.conversion_late_fill_acks
    ADD CONSTRAINT conversion_late_fill_acks_audit_id_fkey FOREIGN KEY (audit_id) REFERENCES pay.conversion_audit(id);

ALTER TABLE ONLY pay.conversion_late_fill_acks
    ADD CONSTRAINT conversion_late_fill_acks_conversion_id_fkey FOREIGN KEY (conversion_id) REFERENCES pay.conversion_orders(id);

ALTER TABLE ONLY pay.conversion_late_fill_books
    ADD CONSTRAINT conversion_late_fill_books_audit_id_fkey FOREIGN KEY (audit_id) REFERENCES pay.conversion_audit(id);

ALTER TABLE ONLY pay.conversion_late_fill_books
    ADD CONSTRAINT conversion_late_fill_books_conversion_id_fkey FOREIGN KEY (conversion_id) REFERENCES pay.conversion_orders(id);

ALTER TABLE ONLY pay.conversion_orders
    ADD CONSTRAINT conversion_orders_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.conversion_orders
    ADD CONSTRAINT conversion_orders_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES pay.conversion_quotes(id);

ALTER TABLE ONLY pay.conversion_orders
    ADD CONSTRAINT conversion_orders_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES pay.settlements(id);

ALTER TABLE ONLY pay.conversion_quotes
    ADD CONSTRAINT conversion_quotes_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.conversion_quotes
    ADD CONSTRAINT conversion_quotes_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES pay.settlements(id);

ALTER TABLE ONLY pay.conversion_resolve_proposals
    ADD CONSTRAINT conversion_resolve_proposals_conversion_id_fkey FOREIGN KEY (conversion_id) REFERENCES pay.conversion_orders(id);

ALTER TABLE ONLY pay.custody_deposit_travel_rule
    ADD CONSTRAINT custody_deposit_travel_rule_deposit_id_fkey FOREIGN KEY (deposit_id) REFERENCES pay.custody_deposits(id);

ALTER TABLE ONLY pay.custody_deposit_travel_rule_events
    ADD CONSTRAINT custody_deposit_travel_rule_events_deposit_id_fkey FOREIGN KEY (deposit_id) REFERENCES pay.custody_deposit_travel_rule(deposit_id);

ALTER TABLE ONLY pay.custody_deposit_travel_rule
    ADD CONSTRAINT custody_deposit_travel_rule_rule_seq_fkey FOREIGN KEY (rule_seq) REFERENCES pay.travel_rule_inbound_rule_events(seq);

ALTER TABLE ONLY pay.custody_reverse_approvals
    ADD CONSTRAINT custody_reverse_approvals_request_id_fkey FOREIGN KEY (request_id) REFERENCES pay.custody_reverse_requests(id);

ALTER TABLE ONLY pay.custody_reverse_outcomes
    ADD CONSTRAINT custody_reverse_outcomes_request_id_fkey FOREIGN KEY (request_id) REFERENCES pay.custody_reverse_requests(id);

ALTER TABLE ONLY pay.custody_reverse_requests
    ADD CONSTRAINT custody_reverse_requests_action_id_fkey FOREIGN KEY (action_id) REFERENCES pay.custody_tx_actions(id);

ALTER TABLE ONLY pay.custody_reverse_requests
    ADD CONSTRAINT custody_reverse_requests_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawals(id);

ALTER TABLE ONLY pay.custody_task_decisions
    ADD CONSTRAINT custody_task_decisions_task_id_fkey FOREIGN KEY (task_id) REFERENCES pay.custody_tasks(id);

ALTER TABLE ONLY pay.custody_task_events
    ADD CONSTRAINT custody_task_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES pay.custody_tasks(id);

ALTER TABLE ONLY pay.custody_tx_action_outcomes
    ADD CONSTRAINT custody_tx_action_outcomes_action_id_fkey FOREIGN KEY (action_id) REFERENCES pay.custody_tx_actions(id);

ALTER TABLE ONLY pay.custody_tx_actions
    ADD CONSTRAINT custody_tx_actions_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawals(id);

ALTER TABLE ONLY pay.custody_tx_notes
    ADD CONSTRAINT custody_tx_notes_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawals(id);

ALTER TABLE ONLY pay.custody_tx_wallet_links
    ADD CONSTRAINT custody_tx_wallet_links_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES pay.custody_wallets(wallet_id);

ALTER TABLE ONLY pay.custody_tx_wallet_links
    ADD CONSTRAINT custody_tx_wallet_links_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawals(id);

ALTER TABLE ONLY pay.custody_vaults
    ADD CONSTRAINT custody_vaults_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES pay.custody_entities(entity_id);

ALTER TABLE ONLY pay.custody_wallets
    ADD CONSTRAINT custody_wallets_network_id_fkey FOREIGN KEY (network_id) REFERENCES pay.network_registry(network_id);

ALTER TABLE ONLY pay.custody_wallets
    ADD CONSTRAINT custody_wallets_vault_id_fkey FOREIGN KEY (vault_id) REFERENCES pay.custody_vaults(vault_id);

ALTER TABLE ONLY pay.dispute_case_rail_events
    ADD CONSTRAINT dispute_case_rail_events_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES pay.dispute_cases(dispute_id);

ALTER TABLE ONLY pay.dispute_cases
    ADD CONSTRAINT dispute_cases_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.dispute_response_deadlines
    ADD CONSTRAINT dispute_response_deadlines_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.fraud_review_decisions
    ADD CONSTRAINT fraud_review_decisions_case_id_fkey FOREIGN KEY (case_id) REFERENCES pay.fraud_review_cases(id);

ALTER TABLE ONLY pay.kyb_application_events
    ADD CONSTRAINT kyb_application_events_application_id_fkey FOREIGN KEY (application_id) REFERENCES pay.kyb_applications(id);

ALTER TABLE ONLY pay.kyb_application_sections
    ADD CONSTRAINT kyb_application_sections_application_id_fkey FOREIGN KEY (application_id) REFERENCES pay.kyb_applications(id);

ALTER TABLE ONLY pay.kyb_applications
    ADD CONSTRAINT kyb_applications_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.kyb_document_reads
    ADD CONSTRAINT kyb_document_reads_document_id_fkey FOREIGN KEY (document_id) REFERENCES pay.kyb_documents(id);

ALTER TABLE ONLY pay.kyb_document_reviews
    ADD CONSTRAINT kyb_document_reviews_application_id_fkey FOREIGN KEY (application_id) REFERENCES pay.kyb_applications(id);

ALTER TABLE ONLY pay.kyb_document_reviews
    ADD CONSTRAINT kyb_document_reviews_document_id_fkey FOREIGN KEY (document_id) REFERENCES pay.kyb_documents(id);

ALTER TABLE ONLY pay.kyb_documents
    ADD CONSTRAINT kyb_documents_application_id_fkey FOREIGN KEY (application_id) REFERENCES pay.kyb_applications(id);

ALTER TABLE ONLY pay.kyb_information_requests
    ADD CONSTRAINT kyb_information_requests_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.kyb_request_answers
    ADD CONSTRAINT kyb_request_answers_request_id_fkey FOREIGN KEY (request_id) REFERENCES pay.kyb_information_requests(id);

ALTER TABLE ONLY pay.kyb_request_events
    ADD CONSTRAINT kyb_request_events_request_id_fkey FOREIGN KEY (request_id) REFERENCES pay.kyb_information_requests(id);

ALTER TABLE ONLY pay.link_overpayments
    ADD CONSTRAINT link_overpayments_link_id_fkey FOREIGN KEY (link_id) REFERENCES pay.payment_links(id);

ALTER TABLE ONLY pay.link_overpayments
    ADD CONSTRAINT link_overpayments_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.link_overpayments
    ADD CONSTRAINT link_overpayments_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES pay.payments(id);

ALTER TABLE ONLY pay.merchant_categories
    ADD CONSTRAINT merchant_categories_category_key_fkey FOREIGN KEY (category_key) REFERENCES pay.business_categories(key);

ALTER TABLE ONLY pay.merchant_categories
    ADD CONSTRAINT merchant_categories_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_category_events
    ADD CONSTRAINT merchant_category_events_category_key_fkey FOREIGN KEY (category_key) REFERENCES pay.business_categories(key);

ALTER TABLE ONLY pay.merchant_category_events
    ADD CONSTRAINT merchant_category_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_customer_email_settings
    ADD CONSTRAINT merchant_customer_email_settings_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_dispute_evidence_content
    ADD CONSTRAINT merchant_dispute_evidence_content_evidence_id_fkey FOREIGN KEY (evidence_id) REFERENCES pay.merchant_dispute_evidence(id);

ALTER TABLE ONLY pay.merchant_dispute_evidence_content
    ADD CONSTRAINT merchant_dispute_evidence_content_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_dispute_evidence
    ADD CONSTRAINT merchant_dispute_evidence_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_dispute_responses
    ADD CONSTRAINT merchant_dispute_responses_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_export_jobs
    ADD CONSTRAINT merchant_export_jobs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_invoice_actions
    ADD CONSTRAINT merchant_invoice_actions_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES pay.merchant_invoices(id);

ALTER TABLE ONLY pay.merchant_invoice_actions
    ADD CONSTRAINT merchant_invoice_actions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_invoice_lines
    ADD CONSTRAINT merchant_invoice_lines_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES pay.merchant_invoices(id) ON DELETE CASCADE;

ALTER TABLE ONLY pay.merchant_invoices
    ADD CONSTRAINT merchant_invoices_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_invoices
    ADD CONSTRAINT merchant_invoices_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES pay.payments(id);

ALTER TABLE ONLY pay.merchant_invoices
    ADD CONSTRAINT merchant_invoices_payment_link_id_fkey FOREIGN KEY (payment_link_id) REFERENCES pay.payment_links(id);

ALTER TABLE ONLY pay.merchant_kyb_events
    ADD CONSTRAINT merchant_kyb_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_notification_preference_events
    ADD CONSTRAINT merchant_notification_preference_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_notification_preferences
    ADD CONSTRAINT merchant_notification_preferences_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_notifications
    ADD CONSTRAINT merchant_notifications_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_payout_destinations
    ADD CONSTRAINT merchant_payout_destinations_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_permission_events
    ADD CONSTRAINT merchant_permission_events_actor_merchant_id_fkey FOREIGN KEY (actor_merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_permission_events
    ADD CONSTRAINT merchant_permission_events_grantee_merchant_id_fkey FOREIGN KEY (grantee_merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_permission_events
    ADD CONSTRAINT merchant_permission_events_subject_merchant_id_fkey FOREIGN KEY (subject_merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_pricing_events
    ADD CONSTRAINT merchant_pricing_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_profile_changes
    ADD CONSTRAINT merchant_profile_changes_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_receive_addresses
    ADD CONSTRAINT merchant_receive_addresses_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_receive_addresses
    ADD CONSTRAINT merchant_receive_addresses_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES pay.payments(id);

ALTER TABLE ONLY pay.merchant_receiving_wallets
    ADD CONSTRAINT merchant_receiving_wallets_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_statement_leases
    ADD CONSTRAINT merchant_statement_leases_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id) ON DELETE CASCADE;

ALTER TABLE ONLY pay.merchant_status_email_settings
    ADD CONSTRAINT merchant_status_email_settings_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_status_events
    ADD CONSTRAINT merchant_status_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_team_events
    ADD CONSTRAINT merchant_team_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_team_members
    ADD CONSTRAINT merchant_team_members_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_terms_acceptances
    ADD CONSTRAINT merchant_terms_acceptances_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_webhook_attempts
    ADD CONSTRAINT merchant_webhook_attempts_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES pay.merchant_webhook_deliveries(id) ON DELETE CASCADE;

ALTER TABLE ONLY pay.merchant_webhook_attempts
    ADD CONSTRAINT merchant_webhook_attempts_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_webhook_deliveries
    ADD CONSTRAINT merchant_webhook_deliveries_endpoint_id_fkey FOREIGN KEY (endpoint_id) REFERENCES pay.merchant_webhook_endpoints(id);

ALTER TABLE ONLY pay.merchant_webhook_deliveries
    ADD CONSTRAINT merchant_webhook_deliveries_endpoint_merchant_fk FOREIGN KEY (endpoint_id, merchant_id) REFERENCES pay.merchant_webhook_endpoints(id, merchant_id);

ALTER TABLE ONLY pay.merchant_webhook_deliveries
    ADD CONSTRAINT merchant_webhook_deliveries_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_webhook_endpoints
    ADD CONSTRAINT merchant_webhook_endpoints_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_webhook_recoveries
    ADD CONSTRAINT merchant_webhook_recoveries_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_webhook_retries
    ADD CONSTRAINT merchant_webhook_retries_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchant_webhook_rotations
    ADD CONSTRAINT merchant_webhook_rotations_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.merchants
    ADD CONSTRAINT merchants_parent_merchant_id_fkey FOREIGN KEY (parent_merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.metrics_merchant_day_link
    ADD CONSTRAINT metrics_merchant_day_link_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.metrics_merchant_day
    ADD CONSTRAINT metrics_merchant_day_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.metrics_merchant_day_status
    ADD CONSTRAINT metrics_merchant_day_status_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.operator_merchant_notes
    ADD CONSTRAINT operator_merchant_notes_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payer_name_holds
    ADD CONSTRAINT payer_name_holds_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payer_name_holds
    ADD CONSTRAINT payer_name_holds_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES pay.payments(id);

ALTER TABLE ONLY pay.payer_names
    ADD CONSTRAINT payer_names_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES pay.payments(id);

ALTER TABLE ONLY pay.payment_admission_outcomes
    ADD CONSTRAINT payment_admission_outcomes_business_id_fkey FOREIGN KEY (business_id) REFERENCES pay.payment_admissions(business_id);

ALTER TABLE ONLY pay.payment_admissions
    ADD CONSTRAINT payment_admissions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payment_events
    ADD CONSTRAINT payment_events_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES pay.payments(id);

ALTER TABLE ONLY pay.payment_link_create_idempotency
    ADD CONSTRAINT payment_link_create_idempotency_link_id_fkey FOREIGN KEY (link_id) REFERENCES pay.payment_links(id);

ALTER TABLE ONLY pay.payment_link_create_idempotency
    ADD CONSTRAINT payment_link_create_idempotency_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payment_links
    ADD CONSTRAINT payment_links_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payment_links
    ADD CONSTRAINT payment_links_price_id_fkey FOREIGN KEY (price_id) REFERENCES pay.catalog_prices(id);

ALTER TABLE ONLY pay.payment_links
    ADD CONSTRAINT payment_links_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES pay.payment_profiles(id);

ALTER TABLE ONLY pay.payment_profiles
    ADD CONSTRAINT payment_profiles_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payment_status_email_queue
    ADD CONSTRAINT payment_status_email_queue_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payment_status_email_queue
    ADD CONSTRAINT payment_status_email_queue_template_version_id_fkey FOREIGN KEY (template_version_id) REFERENCES pay.receipt_template_versions(id);

ALTER TABLE ONLY pay.payment_unmask_reads
    ADD CONSTRAINT payment_unmask_reads_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payment_unmask_reads
    ADD CONSTRAINT payment_unmask_reads_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES pay.payments(id);

ALTER TABLE ONLY pay.payment_views
    ADD CONSTRAINT payment_views_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payments
    ADD CONSTRAINT payments_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payments
    ADD CONSTRAINT payments_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES pay.payment_profiles(id);

ALTER TABLE ONLY pay.payout_admissions
    ADD CONSTRAINT payout_admissions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.payout_admissions
    ADD CONSTRAINT payout_admissions_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES pay.settlements(id);

ALTER TABLE ONLY pay.payout_late_sends
    ADD CONSTRAINT payout_late_sends_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES pay.payout_admissions(id);

ALTER TABLE ONLY pay.payout_outcomes
    ADD CONSTRAINT payout_outcomes_admission_id_fkey FOREIGN KEY (admission_id) REFERENCES pay.payout_admissions(id);

ALTER TABLE ONLY pay.provider_fee_lines
    ADD CONSTRAINT provider_fee_lines_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES pay.provider_terms(provider_id);

ALTER TABLE ONLY pay.provider_terms_events
    ADD CONSTRAINT provider_terms_events_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES pay.provider_terms(provider_id);

ALTER TABLE ONLY pay.purchase_hold_releases
    ADD CONSTRAINT purchase_hold_releases_hold_id_fkey FOREIGN KEY (hold_id) REFERENCES pay.purchase_holds(id);

ALTER TABLE ONLY pay.receipt_issues
    ADD CONSTRAINT receipt_issues_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.receipt_issues
    ADD CONSTRAINT receipt_issues_template_version_id_fkey FOREIGN KEY (template_version_id) REFERENCES pay.receipt_template_versions(id);

ALTER TABLE ONLY pay.receipt_template_requests
    ADD CONSTRAINT receipt_template_requests_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.receipt_template_requests
    ADD CONSTRAINT receipt_template_requests_version_id_fkey FOREIGN KEY (version_id) REFERENCES pay.receipt_template_versions(id);

ALTER TABLE ONLY pay.receipt_template_versions
    ADD CONSTRAINT receipt_template_versions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.settlements
    ADD CONSTRAINT settlements_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.stores
    ADD CONSTRAINT stores_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.subscription_create_idempotency
    ADD CONSTRAINT subscription_create_idempotency_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.subscription_create_idempotency
    ADD CONSTRAINT subscription_create_idempotency_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES pay.subscriptions(id);

ALTER TABLE ONLY pay.subscription_executions
    ADD CONSTRAINT subscription_executions_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES pay.payments(id);

ALTER TABLE ONLY pay.subscription_executions
    ADD CONSTRAINT subscription_executions_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES pay.subscriptions(id);

ALTER TABLE ONLY pay.subscription_mandates
    ADD CONSTRAINT subscription_mandates_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.subscriptions
    ADD CONSTRAINT subscriptions_mandate_id_fkey FOREIGN KEY (mandate_id) REFERENCES pay.subscription_mandates(id);

ALTER TABLE ONLY pay.subscriptions
    ADD CONSTRAINT subscriptions_mandate_merchant_customer_fk FOREIGN KEY (mandate_id, merchant_id, customer_id) REFERENCES pay.subscription_mandates(id, merchant_id, customer_id);

ALTER TABLE ONLY pay.subscriptions
    ADD CONSTRAINT subscriptions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES pay.merchants(id);

ALTER TABLE ONLY pay.subscriptions
    ADD CONSTRAINT subscriptions_price_id_fkey FOREIGN KEY (price_id) REFERENCES pay.catalog_prices(id);

ALTER TABLE ONLY pay.travel_rule_messages
    ADD CONSTRAINT travel_rule_messages_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES pay.travel_rule_transfers(id);

ALTER TABLE ONLY pay.travel_rule_transfers
    ADD CONSTRAINT travel_rule_transfers_rule_seq_fkey FOREIGN KEY (rule_seq) REFERENCES pay.travel_rule_rule_events(seq);

ALTER TABLE ONLY pay.travel_rule_transfers
    ADD CONSTRAINT travel_rule_transfers_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawals(id);

ALTER TABLE ONLY pay.travel_rule_transitions
    ADD CONSTRAINT travel_rule_transitions_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES pay.travel_rule_transfers(id);

ALTER TABLE ONLY pay.utxo_consolidation_outcomes
    ADD CONSTRAINT utxo_consolidation_outcomes_consolidation_id_fkey FOREIGN KEY (consolidation_id) REFERENCES pay.utxo_consolidations(id);

ALTER TABLE ONLY pay.utxo_consolidations
    ADD CONSTRAINT utxo_consolidations_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES pay.custody_wallets(wallet_id);

ALTER TABLE ONLY pay.utxo_label_events
    ADD CONSTRAINT utxo_label_events_utxo_id_fkey FOREIGN KEY (utxo_id) REFERENCES pay.utxo_records(id);

ALTER TABLE ONLY pay.utxo_records
    ADD CONSTRAINT utxo_records_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES pay.custody_wallets(wallet_id);

ALTER TABLE ONLY pay.utxo_trigger_events
    ADD CONSTRAINT utxo_trigger_events_network_id_fkey FOREIGN KEY (network_id) REFERENCES pay.network_registry(network_id);

ALTER TABLE ONLY pay.wallet_routes
    ADD CONSTRAINT wallet_routes_network_id_fkey FOREIGN KEY (network_id) REFERENCES pay.network_registry(network_id);

ALTER TABLE ONLY pay.withdrawal_approval_decisions
    ADD CONSTRAINT withdrawal_approval_decisions_request_id_fkey FOREIGN KEY (request_id) REFERENCES pay.withdrawal_approval_requests(id);

ALTER TABLE ONLY pay.withdrawal_approval_events
    ADD CONSTRAINT withdrawal_approval_events_request_id_fkey FOREIGN KEY (request_id) REFERENCES pay.withdrawal_approval_requests(id);

ALTER TABLE ONLY pay.withdrawal_quote_acceptances
    ADD CONSTRAINT withdrawal_quote_acceptances_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES pay.withdrawal_quotes(id);

ALTER TABLE ONLY pay.withdrawal_quotes
    ADD CONSTRAINT withdrawal_quotes_network_id_fkey FOREIGN KEY (network_id) REFERENCES pay.network_registry(network_id);

ALTER TABLE ONLY pay.withdrawal_rail_attempts
    ADD CONSTRAINT withdrawal_rail_attempts_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawals(id);

ALTER TABLE ONLY pay.withdrawal_return_credits
    ADD CONSTRAINT withdrawal_return_credits_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawal_returns(withdrawal_id);

ALTER TABLE ONLY pay.withdrawal_return_events
    ADD CONSTRAINT withdrawal_return_events_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawals(id);

ALTER TABLE ONLY pay.withdrawal_return_postings
    ADD CONSTRAINT withdrawal_return_postings_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawal_return_credits(withdrawal_id);

ALTER TABLE ONLY pay.withdrawal_returns
    ADD CONSTRAINT withdrawal_returns_withdrawal_id_fkey FOREIGN KEY (withdrawal_id) REFERENCES pay.withdrawals(id);
