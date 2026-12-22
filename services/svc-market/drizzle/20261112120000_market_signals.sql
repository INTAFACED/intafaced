-- svc-market: the whole database as of 14 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TYPE market.vendor_status AS ENUM (
    'applied',
    'approved',
    'rejected',
    'suspended'
);

CREATE FUNCTION market.listing_category_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'market.listing_category_events is append-only'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE FUNCTION market.listings_taken_down_terminal() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."status" = 'taken_down' AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'market.listing_taken_down'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION market.purchases_period_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."period_seconds" IS DISTINCT FROM OLD."period_seconds" THEN
    RAISE EXCEPTION 'market.purchases % period_seconds is the claim snapshot', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION market.purchases_status_lock() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."status" IN ('settled', 'rejected', 'released', 'refunded') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'market.purchases % status % is terminal (attempted %)', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."ledger_tx_id" IS NOT NULL AND NEW."ledger_tx_id" IS DISTINCT FROM OLD."ledger_tx_id" THEN
    RAISE EXCEPTION 'market.purchases % ledger_tx_id cannot be cleared or replaced', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."status" = 'pending'
     AND NEW."status" IS DISTINCT FROM OLD."status"
     AND NEW."status" NOT IN ('settled', 'rejected', 'held') THEN
    RAISE EXCEPTION 'market.purchases % illegal status transition pending → %', OLD."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."status" = 'held'
     AND NEW."status" IS DISTINCT FROM OLD."status"
     AND NOT (
       -- IS NOT DISTINCT FROM, not =: with no outcome claimed, = yields NULL and the IF would let the change through.
       (NEW."status" = 'released' AND OLD."outcome" IS NOT DISTINCT FROM 'release')
       OR (NEW."status" = 'refunded' AND OLD."outcome" IS NOT DISTINCT FROM 'refund')
     ) THEN
    RAISE EXCEPTION 'market.purchases % illegal status transition held → % (claimed outcome %)', OLD."id", NEW."status", OLD."outcome"
      USING ERRCODE = 'check_violation';
  END IF;

  -- One outcome per held purchase: once claimed it never changes, so a refund and a release cannot both win.
  IF OLD."outcome" IS NOT NULL AND NEW."outcome" IS DISTINCT FROM OLD."outcome" THEN
    RAISE EXCEPTION 'market.purchases % outcome % is claimed', OLD."id", OLD."outcome"
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."outcome_tx_id" IS NOT NULL AND NEW."outcome_tx_id" IS DISTINCT FROM OLD."outcome_tx_id" THEN
    RAISE EXCEPTION 'market.purchases % outcome_tx_id cannot be cleared or replaced', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- The flow, the window and its end are the claim's and the hold's snapshot.
  IF NEW."flow" IS DISTINCT FROM OLD."flow"
     OR NEW."refund_window_seconds" IS DISTINCT FROM OLD."refund_window_seconds"
     OR (OLD."hold_posted_at" IS NOT NULL AND NEW."hold_posted_at" IS DISTINCT FROM OLD."hold_posted_at")
     OR (OLD."refund_window_ends_at" IS NOT NULL AND NEW."refund_window_ends_at" IS DISTINCT FROM OLD."refund_window_ends_at") THEN
    RAISE EXCEPTION 'market.purchases % flow and refund window are the claim snapshot', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION market.purchases_terms_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW."id", NEW."listing_id", NEW."buyer_id", NEW."vendor_id", NEW."vendor_user_id", NEW."asset_id", NEW."price", NEW."commission_bps")
     IS DISTINCT FROM
     ROW(OLD."id", OLD."listing_id", OLD."buyer_id", OLD."vendor_id", OLD."vendor_user_id", OLD."asset_id", OLD."price", OLD."commission_bps") THEN
    RAISE EXCEPTION 'market.purchases % terms are the immutable claim snapshot', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION market.vendor_status_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'market.vendor_status_events is append-only: % is not permitted. Correct with a new row, do not edit the old one.', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TABLE market.listing_category_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_key text NOT NULL,
    listing_id uuid NOT NULL,
    category text NOT NULL,
    actor_id uuid NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT listing_category_events_business_key_ck CHECK (((length(btrim(business_key)) > 0) AND (length(business_key) <= 128))),
    CONSTRAINT listing_category_events_category_ck CHECK ((category = ANY (ARRAY['bots'::text, 'defi'::text, 'compliance'::text, 'payment_extensions'::text, 'security_custody'::text, 'data'::text, 'advisory'::text, 'partner_integrations'::text]))),
    CONSTRAINT listing_category_events_reason_ck CHECK (((length(btrim(reason)) >= 10) AND (length(reason) <= 2000)))
);

CREATE TABLE market.listing_takedowns (
    client_request_id text NOT NULL,
    listing_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    approval_id text NOT NULL,
    reason text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT listing_takedowns_client_id_ck CHECK (((length(btrim(client_request_id)) > 0) AND (length(client_request_id) <= 128)))
);

CREATE TABLE market.listings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    offer_type text NOT NULL,
    asset_id text NOT NULL,
    price numeric(38,18) NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    period_seconds integer,
    taken_down_reason text,
    taken_down_actor_id uuid,
    taken_down_at timestamp with time zone,
    category text,
    CONSTRAINT listings_asset_not_blank CHECK (((length(btrim(asset_id)) > 0) AND (length(asset_id) <= 32))),
    CONSTRAINT listings_category_slug_ck CHECK (((category IS NULL) OR (category = ANY (ARRAY['bots'::text, 'defi'::text, 'compliance'::text, 'payment_extensions'::text, 'security_custody'::text, 'data'::text, 'advisory'::text, 'partner_integrations'::text])))),
    CONSTRAINT listings_description_not_blank CHECK (((length(btrim(description)) > 0) AND (length(description) <= 4000))),
    CONSTRAINT listings_offer_type_ck CHECK ((offer_type = ANY (ARRAY['one_time'::text, 'subscription'::text]))),
    CONSTRAINT listings_period_seconds_positive CHECK (((period_seconds IS NULL) OR (period_seconds > 0))),
    CONSTRAINT listings_price_positive CHECK ((price > (0)::numeric)),
    CONSTRAINT listings_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text, 'taken_down'::text]))),
    CONSTRAINT listings_taken_down_audit_ck CHECK ((((status = 'taken_down'::text) AND (taken_down_reason IS NOT NULL) AND (length(btrim(taken_down_reason)) >= 10) AND (length(taken_down_reason) <= 2000) AND (taken_down_actor_id IS NOT NULL) AND (taken_down_at IS NOT NULL)) OR ((status <> 'taken_down'::text) AND (taken_down_reason IS NULL) AND (taken_down_actor_id IS NULL) AND (taken_down_at IS NULL)))),
    CONSTRAINT listings_title_not_blank CHECK (((length(btrim(title)) > 0) AND (length(title) <= 120)))
);

CREATE TABLE market.perp_proposal_status_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    proposal_id uuid NOT NULL,
    from_status text,
    to_status text NOT NULL,
    actor_id uuid NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT perp_proposal_status_events_from_status_check CHECK (((from_status IS NULL) OR (from_status = ANY (ARRAY['proposed'::text, 'listed_unorderable'::text, 'orderable'::text])))),
    CONSTRAINT perp_proposal_status_events_reason_check CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT perp_proposal_status_events_to_status_check CHECK ((to_status = ANY (ARRAY['proposed'::text, 'listed_unorderable'::text, 'orderable'::text])))
);

CREATE TABLE market.perp_proposals (
    id uuid NOT NULL,
    proposer_id uuid NOT NULL,
    symbol text NOT NULL,
    settle text NOT NULL,
    oracle_source text NOT NULL,
    leverage_cap numeric(38,18) NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT perp_proposals_leverage_cap_check CHECK ((leverage_cap > (0)::numeric)),
    CONSTRAINT perp_proposals_oracle_source_check CHECK (((length(btrim(oracle_source)) > 0) AND (length(oracle_source) <= 256))),
    CONSTRAINT perp_proposals_settle_check CHECK (((length(btrim(settle)) > 0) AND (length(settle) <= 128))),
    CONSTRAINT perp_proposals_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'listed_unorderable'::text, 'orderable'::text]))),
    CONSTRAINT perp_proposals_symbol_check CHECK (((length(btrim(symbol)) > 0) AND (length(symbol) <= 80)))
);

CREATE TABLE market.purchases (
    id uuid NOT NULL,
    listing_id uuid NOT NULL,
    buyer_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    vendor_user_id uuid NOT NULL,
    asset_id text NOT NULL,
    price numeric(38,18) NOT NULL,
    commission_bps integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    ledger_tx_id uuid,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    access_until timestamp with time zone,
    period_seconds integer,
    flow text DEFAULT 'pay'::text NOT NULL,
    refund_window_seconds integer,
    hold_posted_at timestamp with time zone,
    refund_window_ends_at timestamp with time zone,
    refund_requested_at timestamp with time zone,
    outcome text,
    outcome_tx_id uuid,
    outcome_at timestamp with time zone,
    CONSTRAINT purchases_access_until_settled_ck CHECK (((access_until IS NULL) OR ((status = ANY (ARRAY['settled'::text, 'held'::text, 'released'::text, 'refunded'::text])) AND (ledger_tx_id IS NOT NULL)))),
    CONSTRAINT purchases_asset_not_blank CHECK (((length(btrim(asset_id)) > 0) AND (length(asset_id) <= 32))),
    CONSTRAINT purchases_commission_bps_ck CHECK (((commission_bps >= 0) AND (commission_bps <= 9999))),
    CONSTRAINT purchases_flow_ck CHECK ((((flow = 'pay'::text) AND (refund_window_seconds IS NULL)) OR ((flow = 'hold'::text) AND (refund_window_seconds IS NOT NULL) AND (refund_window_seconds > 0)))),
    CONSTRAINT purchases_outcome_ck CHECK (((outcome IS NULL) OR (outcome = ANY (ARRAY['release'::text, 'refund'::text])))),
    CONSTRAINT purchases_period_seconds_positive CHECK (((period_seconds IS NULL) OR (period_seconds > 0))),
    CONSTRAINT purchases_price_positive CHECK ((price > (0)::numeric)),
    CONSTRAINT purchases_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'settled'::text, 'rejected'::text, 'held'::text, 'released'::text, 'refunded'::text]))),
    CONSTRAINT purchases_status_fields_ck CHECK ((((status = 'pending'::text) AND (ledger_tx_id IS NULL) AND (settled_at IS NULL) AND (rejection_code IS NULL) AND (hold_posted_at IS NULL) AND (refund_window_ends_at IS NULL) AND (outcome IS NULL) AND (outcome_tx_id IS NULL)) OR ((status = 'settled'::text) AND (flow = 'pay'::text) AND (ledger_tx_id IS NOT NULL) AND (settled_at IS NOT NULL) AND (rejection_code IS NULL) AND (hold_posted_at IS NULL) AND (outcome IS NULL) AND (outcome_tx_id IS NULL)) OR ((status = 'rejected'::text) AND (rejection_code IS NOT NULL) AND (ledger_tx_id IS NULL) AND (settled_at IS NULL) AND (hold_posted_at IS NULL) AND (outcome IS NULL) AND (outcome_tx_id IS NULL)) OR ((status = 'held'::text) AND (flow = 'hold'::text) AND (ledger_tx_id IS NOT NULL) AND (hold_posted_at IS NOT NULL) AND (refund_window_ends_at IS NOT NULL) AND (settled_at IS NULL) AND (rejection_code IS NULL) AND (outcome_tx_id IS NULL) AND (outcome_at IS NULL)) OR ((status = 'released'::text) AND (flow = 'hold'::text) AND (ledger_tx_id IS NOT NULL) AND (hold_posted_at IS NOT NULL) AND (refund_window_ends_at IS NOT NULL) AND (NOT (outcome IS DISTINCT FROM 'release'::text)) AND (outcome_tx_id IS NOT NULL) AND (outcome_at IS NOT NULL) AND (settled_at IS NOT NULL) AND (rejection_code IS NULL)) OR ((status = 'refunded'::text) AND (flow = 'hold'::text) AND (ledger_tx_id IS NOT NULL) AND (hold_posted_at IS NOT NULL) AND (refund_window_ends_at IS NOT NULL) AND (NOT (outcome IS DISTINCT FROM 'refund'::text)) AND (outcome_tx_id IS NOT NULL) AND (outcome_at IS NOT NULL) AND (settled_at IS NULL) AND (rejection_code IS NULL))))
);

CREATE TABLE market.reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purchase_id uuid NOT NULL,
    listing_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    buyer_id uuid NOT NULL,
    score integer NOT NULL,
    body text,
    client_request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reviews_body_ck CHECK (((body IS NULL) OR (length(body) <= 1000))),
    CONSTRAINT reviews_client_id_ck CHECK (((length(btrim(client_request_id)) > 0) AND (length(client_request_id) <= 128))),
    CONSTRAINT reviews_score_ck CHECK (((score >= 1) AND (score <= 5)))
);

CREATE TABLE market.signal_vettings (
    vendor_id uuid NOT NULL,
    user_id uuid NOT NULL,
    min_tier text NOT NULL,
    min_fills integer NOT NULL,
    tier_seen text NOT NULL,
    fills_seen integer NOT NULL,
    first_fill_at timestamp with time zone,
    passed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT signal_vettings_fills_seen_check CHECK ((fills_seen >= 0)),
    CONSTRAINT signal_vettings_min_fills_check CHECK ((min_fills > 0))
);

CREATE TABLE market.signals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    publish_key text NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    asset_id text NOT NULL,
    recommended_amount numeric(38,18),
    fee_model text NOT NULL,
    price numeric(38,18),
    period_seconds integer,
    listing_id uuid,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    CONSTRAINT signals_fee_ck CHECK ((((fee_model = 'free'::text) AND (price IS NULL) AND (period_seconds IS NULL) AND (listing_id IS NULL)) OR ((fee_model = 'monthly'::text) AND (price > (0)::numeric) AND (period_seconds > 0)))),
    CONSTRAINT signals_fee_model_ck CHECK ((fee_model = ANY (ARRAY['free'::text, 'monthly'::text]))),
    CONSTRAINT signals_listed_ck CHECK (((status = 'pending'::text) OR (fee_model = 'free'::text) OR (listing_id IS NOT NULL))),
    CONSTRAINT signals_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'published'::text, 'archived'::text])))
);

CREATE TABLE market.subscription_state (
    listing_id uuid NOT NULL,
    buyer_id uuid NOT NULL,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE market.vendor_slots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    ref text NOT NULL,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL,
    released_at timestamp with time zone,
    CONSTRAINT vendor_slots_ref_not_blank CHECK (((length(btrim(ref)) > 0) AND (length(ref) <= 200)))
);

CREATE TABLE market.vendor_status_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    vendor_id uuid NOT NULL,
    from_status market.vendor_status NOT NULL,
    to_status market.vendor_status NOT NULL,
    reason text NOT NULL,
    actor_id uuid NOT NULL,
    actor_scope text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vendor_status_events_reason_not_blank CHECK ((length(btrim(reason)) > 0))
);

CREATE SEQUENCE market.vendor_status_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE market.vendor_status_events_seq_seq OWNED BY market.vendor_status_events.seq;

CREATE TABLE market.vendors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    display_name text NOT NULL,
    description text NOT NULL,
    status market.vendor_status DEFAULT 'applied'::market.vendor_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vendors_description_ck CHECK (((length(btrim(description)) > 0) AND (length(description) <= 2000))),
    CONSTRAINT vendors_display_name_ck CHECK (((length(btrim(display_name)) > 0) AND (length(display_name) <= 80)))
);

ALTER TABLE ONLY market.vendor_status_events ALTER COLUMN seq SET DEFAULT nextval('market.vendor_status_events_seq_seq'::regclass);

ALTER TABLE ONLY market.listing_category_events
    ADD CONSTRAINT listing_category_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY market.listing_category_events
    ADD CONSTRAINT listing_category_events_business_key_uq UNIQUE (business_key);

ALTER TABLE ONLY market.listing_takedowns
    ADD CONSTRAINT listing_takedowns_pkey PRIMARY KEY (client_request_id);

ALTER TABLE ONLY market.listings
    ADD CONSTRAINT listings_pkey PRIMARY KEY (id);

CREATE INDEX listings_vendor_idx ON market.listings USING btree (vendor_id);

CREATE INDEX listings_active_idx ON market.listings USING btree (status) WHERE (status = 'active'::text);

ALTER TABLE ONLY market.perp_proposal_status_events
    ADD CONSTRAINT perp_proposal_status_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY market.perp_proposals
    ADD CONSTRAINT perp_proposals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY market.purchases
    ADD CONSTRAINT purchases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY market.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY market.reviews
    ADD CONSTRAINT reviews_purchase_id_key UNIQUE (purchase_id);

ALTER TABLE ONLY market.reviews
    ADD CONSTRAINT reviews_buyer_client_uq UNIQUE (buyer_id, client_request_id);

ALTER TABLE ONLY market.signal_vettings
    ADD CONSTRAINT signal_vettings_pkey PRIMARY KEY (vendor_id);

ALTER TABLE ONLY market.signals
    ADD CONSTRAINT signals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY market.subscription_state
    ADD CONSTRAINT subscription_state_pkey PRIMARY KEY (listing_id, buyer_id);

ALTER TABLE ONLY market.vendor_slots
    ADD CONSTRAINT vendor_slots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY market.vendor_status_events
    ADD CONSTRAINT vendor_status_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY market.vendors
    ADD CONSTRAINT vendors_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX vendors_user_idx ON market.vendors USING btree (user_id);

CREATE INDEX listing_category_events_listing_idx ON market.listing_category_events USING btree (listing_id, created_at, id);

ALTER TABLE ONLY market.listings
    ADD CONSTRAINT listings_id_vendor_key UNIQUE (id, vendor_id);

ALTER TABLE ONLY market.listings
    ADD CONSTRAINT listings_id_asset_key UNIQUE (id, asset_id);

CREATE INDEX listings_category_active_idx ON market.listings USING btree (category) WHERE ((status = 'active'::text) AND (category IS NOT NULL));

CREATE INDEX perp_proposal_events_proposal_idx ON market.perp_proposal_status_events USING btree (proposal_id, created_at, id);

CREATE INDEX perp_proposals_proposer_idx ON market.perp_proposals USING btree (proposer_id, created_at DESC);

CREATE INDEX purchases_buyer_idx ON market.purchases USING btree (buyer_id);

CREATE INDEX purchases_listing_idx ON market.purchases USING btree (listing_id);

CREATE INDEX purchases_subscription_access_idx ON market.purchases USING btree (listing_id, buyer_id) WHERE ((access_until IS NOT NULL) AND (status = ANY (ARRAY['settled'::text, 'held'::text, 'released'::text])) AND (ledger_tx_id IS NOT NULL));

CREATE INDEX purchases_held_window_idx ON market.purchases USING btree (refund_window_ends_at) WHERE (status = 'held'::text);

CREATE INDEX reviews_listing_newest_idx ON market.reviews USING btree (listing_id, created_at DESC, id DESC);

CREATE INDEX reviews_vendor_idx ON market.reviews USING btree (vendor_id);

CREATE UNIQUE INDEX signals_vendor_key_idx ON market.signals USING btree (vendor_id, publish_key);

CREATE INDEX signals_status_created_idx ON market.signals USING btree (status, created_at, id);

CREATE UNIQUE INDEX vendor_slots_open_ref_idx ON market.vendor_slots USING btree (vendor_id, ref) WHERE (released_at IS NULL);

CREATE INDEX vendor_slots_open_idx ON market.vendor_slots USING btree (vendor_id) WHERE (released_at IS NULL);

CREATE UNIQUE INDEX vendor_status_events_seq_idx ON market.vendor_status_events USING btree (seq);

CREATE INDEX vendor_status_events_vendor_idx ON market.vendor_status_events USING btree (vendor_id, seq DESC);

CREATE INDEX vendors_status_idx ON market.vendors USING btree (status, created_at);

ALTER TABLE ONLY market.vendors
    ADD CONSTRAINT vendors_id_user_key UNIQUE (id, user_id);

CREATE TRIGGER listing_category_events_append_only_trg BEFORE DELETE OR UPDATE ON market.listing_category_events FOR EACH ROW EXECUTE FUNCTION market.listing_category_events_append_only();

CREATE TRIGGER listings_taken_down_terminal_trg BEFORE UPDATE ON market.listings FOR EACH ROW EXECUTE FUNCTION market.listings_taken_down_terminal();

CREATE TRIGGER purchases_period_snapshot_trg BEFORE UPDATE ON market.purchases FOR EACH ROW EXECUTE FUNCTION market.purchases_period_snapshot();

CREATE TRIGGER purchases_status_lock_trg BEFORE UPDATE ON market.purchases FOR EACH ROW EXECUTE FUNCTION market.purchases_status_lock();

CREATE TRIGGER purchases_terms_snapshot_trg BEFORE UPDATE ON market.purchases FOR EACH ROW EXECUTE FUNCTION market.purchases_terms_snapshot();

CREATE TRIGGER vendor_status_events_append_only_trg BEFORE DELETE OR UPDATE ON market.vendor_status_events FOR EACH ROW EXECUTE FUNCTION market.vendor_status_events_append_only();

ALTER TABLE ONLY market.vendor_status_events
    ADD CONSTRAINT vendor_status_events_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES market.vendors(id);

ALTER TABLE ONLY market.vendor_slots
    ADD CONSTRAINT vendor_slots_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES market.vendors(id);

ALTER TABLE ONLY market.listings
    ADD CONSTRAINT listings_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES market.vendors(id);

ALTER TABLE ONLY market.purchases
    ADD CONSTRAINT purchases_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES market.listings(id);

ALTER TABLE ONLY market.purchases
    ADD CONSTRAINT purchases_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES market.vendors(id);

ALTER TABLE ONLY market.subscription_state
    ADD CONSTRAINT subscription_state_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES market.listings(id);

ALTER TABLE ONLY market.perp_proposal_status_events
    ADD CONSTRAINT perp_proposal_status_events_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES market.perp_proposals(id);

ALTER TABLE ONLY market.purchases
    ADD CONSTRAINT purchases_listing_vendor_fk FOREIGN KEY (listing_id, vendor_id) REFERENCES market.listings(id, vendor_id);

ALTER TABLE ONLY market.purchases
    ADD CONSTRAINT purchases_vendor_user_fk FOREIGN KEY (vendor_id, vendor_user_id) REFERENCES market.vendors(id, user_id);

ALTER TABLE ONLY market.purchases
    ADD CONSTRAINT purchases_listing_asset_fk FOREIGN KEY (listing_id, asset_id) REFERENCES market.listings(id, asset_id);

ALTER TABLE ONLY market.listing_takedowns
    ADD CONSTRAINT listing_takedowns_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES market.listings(id);

ALTER TABLE ONLY market.reviews
    ADD CONSTRAINT reviews_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES market.purchases(id);

ALTER TABLE ONLY market.listing_category_events
    ADD CONSTRAINT listing_category_events_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES market.listings(id);

ALTER TABLE ONLY market.signal_vettings
    ADD CONSTRAINT signal_vettings_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES market.vendors(id);

ALTER TABLE ONLY market.signals
    ADD CONSTRAINT signals_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES market.vendors(id);

ALTER TABLE ONLY market.signals
    ADD CONSTRAINT signals_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES market.listings(id);
