-- svc-protocol: the whole database as of 23 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TABLE protocol.address_label_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    label_id uuid NOT NULL,
    version integer NOT NULL,
    value text NOT NULL,
    reputation text NOT NULL,
    reason text NOT NULL,
    evidence_url text,
    set_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT address_label_history_evidence_ck CHECK (((evidence_url IS NULL) OR (evidence_url ~ '^https?://'::text)))
);

CREATE TABLE protocol.address_label_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    kind text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requester_id text NOT NULL,
    approver_id text,
    asked_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT address_label_reviews_decided_ck CHECK (((status = 'pending'::text) = ((approver_id IS NULL) AND (decided_at IS NULL)))),
    CONSTRAINT address_label_reviews_four_eyes_ck CHECK (((approver_id IS NULL) OR (approver_id <> requester_id))),
    CONSTRAINT address_label_reviews_kind_ck CHECK ((kind = ANY (ARRAY['name'::text, 'exchange'::text, 'risk'::text, 'sanctioned'::text, 'phishing'::text, 'contract_type'::text]))),
    CONSTRAINT address_label_reviews_reason_ck CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT address_label_reviews_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'published'::text])))
);

CREATE TABLE protocol.address_labels (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    chain_id integer NOT NULL,
    address text NOT NULL,
    kind text NOT NULL,
    value text NOT NULL,
    source text NOT NULL,
    reputation text NOT NULL,
    reason text NOT NULL,
    evidence_url text,
    set_by text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT address_labels_address_shape_ck CHECK ((address ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT address_labels_evidence_ck CHECK (((evidence_url IS NULL) OR (evidence_url ~ '^https?://'::text))),
    CONSTRAINT address_labels_kind_ck CHECK ((kind = ANY (ARRAY['name'::text, 'exchange'::text, 'risk'::text, 'sanctioned'::text, 'phishing'::text, 'contract_type'::text]))),
    CONSTRAINT address_labels_reason_ck CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT address_labels_reputation_ck CHECK ((reputation = ANY (ARRAY['UNKNOWN'::text, 'OK'::text, 'CAUTION'::text, 'UNSAFE'::text]))),
    CONSTRAINT address_labels_source_ck CHECK ((source = ANY (ARRAY['curator'::text, 'user_report'::text, 'vendor'::text, 'owner_proof'::text])))
);

CREATE TABLE protocol.address_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    chain_id integer NOT NULL,
    address text NOT NULL,
    reporter_id text NOT NULL,
    kind text NOT NULL,
    evidence_url text,
    note text,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    duplicates_refused integer DEFAULT 0 NOT NULL,
    CONSTRAINT address_reports_address_shape_ck CHECK ((address ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT address_reports_evidence_ck CHECK (((evidence_url IS NULL) OR (evidence_url ~ '^https?://'::text))),
    CONSTRAINT address_reports_kind_ck CHECK ((kind = ANY (ARRAY['scam'::text, 'phishing'::text, 'impersonation'::text, 'other'::text]))),
    CONSTRAINT address_reports_note_ck CHECK (((note IS NULL) OR (char_length(note) <= 1000))),
    CONSTRAINT address_reports_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'published'::text, 'dismissed'::text])))
);

CREATE TABLE protocol.bridge_transfers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    wallet text NOT NULL,
    client_key text NOT NULL,
    intent_id text NOT NULL,
    from_chain_id integer NOT NULL,
    to_chain_id integer NOT NULL,
    token text NOT NULL,
    amount_units numeric(78,0) NOT NULL,
    state text DEFAULT 'awaiting_burn'::text NOT NULL,
    burn_tx text,
    attestation text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bridge_transfers_amount_ck CHECK ((amount_units > (0)::numeric)),
    CONSTRAINT bridge_transfers_attested_ck CHECK (((state <> 'mint_ready'::text) OR (attestation IS NOT NULL))),
    CONSTRAINT bridge_transfers_burn_ck CHECK (((state = ANY (ARRAY['awaiting_burn'::text, 'left'::text])) OR ((burn_tx IS NOT NULL) AND (burn_tx ~ '^0x[0-9a-f]{64}$'::text)))),
    CONSTRAINT bridge_transfers_chains_ck CHECK ((from_chain_id <> to_chain_id)),
    CONSTRAINT bridge_transfers_intent_ck CHECK ((intent_id ~ '^0x[0-9a-f]{64}$'::text)),
    CONSTRAINT bridge_transfers_state_ck CHECK ((state = ANY (ARRAY['awaiting_burn'::text, 'left'::text, 'burn_submitted'::text, 'mint_ready'::text, 'minted'::text]))),
    CONSTRAINT bridge_transfers_wallet_ck CHECK ((wallet ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE protocol.embedded_wallets (
    idempotency_key text NOT NULL,
    user_id text NOT NULL,
    provider text NOT NULL,
    provider_wallet_id text NOT NULL,
    address text NOT NULL,
    test boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    backed_up_at timestamp with time zone,
    CONSTRAINT embedded_wallets_address_shape_ck CHECK ((address ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT embedded_wallets_key_ck CHECK ((idempotency_key = ('wallet:embedded:'::text || user_id))),
    CONSTRAINT embedded_wallets_provider_ck CHECK ((provider = ANY (ARRAY['test'::text, 'privy'::text, 'turnkey'::text])))
);

CREATE TABLE protocol.founding_badge_claims (
    key text NOT NULL,
    account_id uuid NOT NULL,
    chain_id integer NOT NULL,
    to_address text NOT NULL,
    tx_hash text,
    minting_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    genesis_hash text
);

CREATE TABLE protocol.founding_badge_list (
    account_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE protocol.founding_badge_mint_clears (
    id bigint NOT NULL,
    key text NOT NULL,
    evidence_kind text NOT NULL,
    tx_hash text,
    attested_by text,
    checked_at timestamp with time zone,
    reason text NOT NULL,
    actor_id text NOT NULL,
    requester_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    cleared_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT founding_badge_mint_clears_evidence_kind_check CHECK ((evidence_kind = ANY (ARRAY['minted'::text, 'not_minted'::text])))
);

CREATE SEQUENCE protocol.founding_badge_mint_clears_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE protocol.founding_badge_mint_clears_id_seq OWNED BY protocol.founding_badge_mint_clears.id;

CREATE TABLE protocol.listing_challenges (
    nonce text NOT NULL,
    chain_id integer NOT NULL,
    token text NOT NULL,
    message text NOT NULL,
    issued_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    failed_at timestamp with time zone,
    genesis_hash text
);

CREATE TABLE protocol.listing_ownership_proofs (
    nonce text NOT NULL,
    chain_id integer NOT NULL,
    token text NOT NULL,
    signer text NOT NULL,
    message_hash text NOT NULL,
    signature text NOT NULL,
    block_number numeric(78,0) NOT NULL,
    verified_at timestamp with time zone DEFAULT now() NOT NULL,
    genesis_hash text
);

CREATE TABLE protocol.name_tag_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    chain_id integer NOT NULL,
    address text NOT NULL,
    tag text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requester_id text NOT NULL,
    proof_nonce text,
    first_approver_id text,
    first_approved_at timestamp with time zone,
    second_approver_id text,
    published_at timestamp with time zone,
    asked_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT name_tag_requests_address_ck CHECK ((address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT name_tag_requests_four_eyes_ck CHECK (((second_approver_id IS NULL) OR (second_approver_id <> first_approver_id))),
    CONSTRAINT name_tag_requests_order_ck CHECK (((second_approver_id IS NULL) OR (first_approver_id IS NOT NULL))),
    CONSTRAINT name_tag_requests_public_ck CHECK (((status = 'public'::text) = ((second_approver_id IS NOT NULL) AND (proof_nonce IS NOT NULL) AND (published_at IS NOT NULL)))),
    CONSTRAINT name_tag_requests_reason_ck CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT name_tag_requests_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'public'::text]))),
    CONSTRAINT name_tag_requests_tag_ck CHECK (((char_length(tag) >= 1) AND (char_length(tag) <= 60)))
);

CREATE TABLE protocol.paid_signatures (
    key text NOT NULL,
    user_id text NOT NULL,
    month text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT paid_signatures_key_ck CHECK ((key ~~ (('paid-signature:'::text || user_id) || ':%'::text))),
    CONSTRAINT paid_signatures_month_ck CHECK ((month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text))
);

CREATE TABLE protocol.pool_onboarding (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    chain_id integer NOT NULL,
    pool text NOT NULL,
    legal_entity text,
    token_contract text,
    checker_address text,
    wrapper_address text,
    routing_registration text,
    status text DEFAULT 'open'::text NOT NULL,
    opened_by text NOT NULL,
    approved_by text,
    approval_reason text,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    approved_at timestamp with time zone,
    CONSTRAINT pool_onboarding_complete_ck CHECK (((status = 'open'::text) OR ((legal_entity IS NOT NULL) AND (token_contract IS NOT NULL) AND (checker_address IS NOT NULL) AND (wrapper_address IS NOT NULL) AND (routing_registration IS NOT NULL) AND (approved_by IS NOT NULL) AND (approval_reason IS NOT NULL) AND (approved_at IS NOT NULL)))),
    CONSTRAINT pool_onboarding_four_eyes_ck CHECK (((approved_by IS NULL) OR (approved_by <> opened_by))),
    CONSTRAINT pool_onboarding_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'approved'::text])))
);

CREATE TABLE protocol.pq_relay_sends (
    key text NOT NULL,
    user_id text NOT NULL,
    day text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT pq_relay_sends_day_ck CHECK ((day ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'::text)),
    CONSTRAINT pq_relay_sends_key_ck CHECK ((key ~~ (('pq-relay:'::text || user_id) || ':%'::text)))
);

CREATE TABLE protocol.session_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    session_key text NOT NULL,
    spec_hash text NOT NULL,
    valid_after timestamp with time zone NOT NULL,
    valid_until timestamp with time zone NOT NULL,
    spend_limit_wei numeric(78,0) NOT NULL,
    targets text[] DEFAULT '{}'::text[] NOT NULL,
    selectors text[] DEFAULT '{}'::text[] NOT NULL,
    revoked boolean DEFAULT false NOT NULL,
    revoked_at timestamp with time zone,
    granted_tx_hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT session_keys_expiry_ck CHECK ((valid_until > valid_after)),
    CONSTRAINT session_keys_hash_ck CHECK ((spec_hash ~ '^0x[0-9a-fA-F]{64}$'::text)),
    CONSTRAINT session_keys_key_ck CHECK ((session_key ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT session_keys_limit_ck CHECK ((spend_limit_wei >= (0)::numeric)),
    CONSTRAINT session_keys_selectors_ck CHECK ((cardinality(selectors) > 0)),
    CONSTRAINT session_keys_targets_ck CHECK ((cardinality(targets) > 0))
);

CREATE TABLE protocol.signing_representations (
    chain_id integer NOT NULL,
    address text NOT NULL,
    version text NOT NULL,
    message text NOT NULL,
    signature text NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE protocol.smart_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    chain_id integer NOT NULL,
    address text NOT NULL,
    owner text NOT NULL,
    user_salt text NOT NULL,
    deployed boolean DEFAULT false NOT NULL,
    deployed_at timestamp with time zone,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deployed_genesis_hash text,
    CONSTRAINT smart_accounts_address_ck CHECK ((address ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT smart_accounts_owner_ck CHECK ((owner ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT smart_accounts_salt_ck CHECK ((user_salt ~ '^0x[0-9a-fA-F]{64}$'::text))
);

CREATE TABLE protocol.test_gifts (
    user_id uuid NOT NULL,
    address text NOT NULL,
    state text NOT NULL,
    retrying boolean NOT NULL,
    at timestamp with time zone NOT NULL,
    reported_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT test_gifts_state_check CHECK ((state = ANY (ARRAY['queued'::text, 'sent'::text, 'accepted'::text, 'failed'::text])))
);

CREATE TABLE protocol.token_blocklist (
    chain_id integer NOT NULL,
    token text NOT NULL,
    reason text NOT NULL,
    added_by text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT token_blocklist_reason_ck CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT token_blocklist_token_ck CHECK ((token ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE protocol.token_tier_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    chain_id integer NOT NULL,
    token text NOT NULL,
    action text NOT NULL,
    tier text NOT NULL,
    returned_to text,
    reason text NOT NULL,
    actor_id text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT token_tier_audit_action_ck CHECK ((action = ANY (ARRAY['asked'::text, 'approved'::text, 'removed'::text])))
);

CREATE TABLE protocol.token_tier_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    chain_id integer NOT NULL,
    token text NOT NULL,
    tier text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requester_id text NOT NULL,
    approver_id text,
    asked_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT token_tier_requests_decided_ck CHECK (((status = 'pending'::text) = ((approver_id IS NULL) AND (decided_at IS NULL)))),
    CONSTRAINT token_tier_requests_four_eyes_ck CHECK (((approver_id IS NULL) OR (approver_id <> requester_id))),
    CONSTRAINT token_tier_requests_reason_ck CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT token_tier_requests_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text]))),
    CONSTRAINT token_tier_requests_tier_ck CHECK ((tier = ANY (ARRAY['verified'::text, 'unverified'::text, 'banned'::text]))),
    CONSTRAINT token_tier_requests_token_ck CHECK ((token ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE protocol.token_tiers (
    chain_id integer NOT NULL,
    token text NOT NULL,
    tier text NOT NULL,
    prior_tier text,
    reason text NOT NULL,
    request_id uuid NOT NULL,
    since timestamp with time zone NOT NULL,
    CONSTRAINT token_tiers_prior_ck CHECK (((prior_tier IS NULL) OR (prior_tier = ANY (ARRAY['verified'::text, 'unverified'::text, 'banned'::text])))),
    CONSTRAINT token_tiers_tier_ck CHECK ((tier = ANY (ARRAY['verified'::text, 'unverified'::text, 'banned'::text])))
);

CREATE TABLE protocol.venue_wallet_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    chain_id integer NOT NULL,
    address text NOT NULL,
    connected_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    nonce text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT venue_wallet_connections_address_shape_ck CHECK ((address ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT venue_wallet_connections_expiry_ck CHECK ((expires_at > connected_at))
);

CREATE TABLE protocol.venue_wallet_nonces (
    idempotency_key text NOT NULL,
    user_id text NOT NULL,
    address text NOT NULL,
    used_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE protocol.wallet_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_address text NOT NULL,
    address text NOT NULL,
    label text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallet_contacts_address_shape_ck CHECK ((address ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT wallet_contacts_label_ck CHECK (((char_length(label) >= 1) AND (char_length(label) <= 64))),
    CONSTRAINT wallet_contacts_not_self_ck CHECK ((address <> owner_address)),
    CONSTRAINT wallet_contacts_owner_shape_ck CHECK ((owner_address ~ '^0x[0-9a-fA-F]{40}$'::text))
);

CREATE TABLE protocol.wallet_group_members (
    group_id uuid NOT NULL,
    address text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallet_group_members_address_shape_ck CHECK ((address ~ '^0x[0-9a-fA-F]{40}$'::text))
);

CREATE TABLE protocol.wallet_groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_address text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallet_groups_name_ck CHECK (((char_length(name) >= 1) AND (char_length(name) <= 64))),
    CONSTRAINT wallet_groups_owner_shape_ck CHECK ((owner_address ~ '^0x[0-9a-fA-F]{40}$'::text))
);

ALTER TABLE ONLY protocol.founding_badge_mint_clears ALTER COLUMN id SET DEFAULT nextval('protocol.founding_badge_mint_clears_id_seq'::regclass);

ALTER TABLE ONLY protocol.address_label_history
    ADD CONSTRAINT address_label_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.address_label_history
    ADD CONSTRAINT address_label_history_version_uq UNIQUE (label_id, version);

ALTER TABLE ONLY protocol.address_label_reviews
    ADD CONSTRAINT address_label_reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.address_labels
    ADD CONSTRAINT address_labels_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.address_reports
    ADD CONSTRAINT address_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.bridge_transfers
    ADD CONSTRAINT bridge_transfers_intent_id_key UNIQUE (intent_id);

ALTER TABLE ONLY protocol.bridge_transfers
    ADD CONSTRAINT bridge_transfers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.embedded_wallets
    ADD CONSTRAINT embedded_wallets_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY protocol.founding_badge_claims
    ADD CONSTRAINT founding_badge_claims_pkey PRIMARY KEY (key);

ALTER TABLE ONLY protocol.founding_badge_list
    ADD CONSTRAINT founding_badge_list_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY protocol.founding_badge_mint_clears
    ADD CONSTRAINT founding_badge_mint_clears_approval_id_key UNIQUE (approval_id);

ALTER TABLE ONLY protocol.founding_badge_mint_clears
    ADD CONSTRAINT founding_badge_mint_clears_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.listing_challenges
    ADD CONSTRAINT listing_challenges_pkey PRIMARY KEY (nonce);

ALTER TABLE ONLY protocol.listing_ownership_proofs
    ADD CONSTRAINT listing_ownership_proofs_pkey PRIMARY KEY (nonce);

ALTER TABLE ONLY protocol.name_tag_requests
    ADD CONSTRAINT name_tag_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.paid_signatures
    ADD CONSTRAINT paid_signatures_pkey PRIMARY KEY (key, month);

ALTER TABLE ONLY protocol.pool_onboarding
    ADD CONSTRAINT pool_onboarding_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.pq_relay_sends
    ADD CONSTRAINT pq_relay_sends_pkey PRIMARY KEY (key, day);

ALTER TABLE ONLY protocol.session_keys
    ADD CONSTRAINT session_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.signing_representations
    ADD CONSTRAINT signing_representations_pkey PRIMARY KEY (chain_id, address, version);

ALTER TABLE ONLY protocol.smart_accounts
    ADD CONSTRAINT smart_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.test_gifts
    ADD CONSTRAINT test_gifts_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY protocol.token_blocklist
    ADD CONSTRAINT token_blocklist_pkey PRIMARY KEY (chain_id, token);

ALTER TABLE ONLY protocol.token_tier_audit
    ADD CONSTRAINT token_tier_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.token_tier_requests
    ADD CONSTRAINT token_tier_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.token_tiers
    ADD CONSTRAINT token_tiers_pkey PRIMARY KEY (chain_id, token);

ALTER TABLE ONLY protocol.venue_wallet_connections
    ADD CONSTRAINT venue_wallet_connections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.venue_wallet_nonces
    ADD CONSTRAINT venue_wallet_nonces_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY protocol.wallet_contacts
    ADD CONSTRAINT wallet_contacts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY protocol.wallet_group_members
    ADD CONSTRAINT wallet_group_members_pkey PRIMARY KEY (group_id, address);

ALTER TABLE ONLY protocol.wallet_groups
    ADD CONSTRAINT wallet_groups_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX address_label_reviews_pending_idx ON protocol.address_label_reviews USING btree (report_id, kind) WHERE (status = 'pending'::text);

CREATE UNIQUE INDEX address_labels_chain_address_kind_idx ON protocol.address_labels USING btree (chain_id, lower(address), kind);

CREATE INDEX address_reports_chain_address_idx ON protocol.address_reports USING btree (chain_id, lower(address));

CREATE UNIQUE INDEX address_reports_open_key_idx ON protocol.address_reports USING btree (idempotency_key) WHERE (status = 'open'::text);

CREATE UNIQUE INDEX bridge_transfers_key_idx ON protocol.bridge_transfers USING btree (wallet, client_key);

CREATE INDEX bridge_transfers_wallet_idx ON protocol.bridge_transfers USING btree (wallet, created_at DESC);

CREATE UNIQUE INDEX embedded_wallets_provider_wallet_idx ON protocol.embedded_wallets USING btree (provider, provider_wallet_id);

CREATE UNIQUE INDEX embedded_wallets_user_idx ON protocol.embedded_wallets USING btree (user_id);

CREATE UNIQUE INDEX founding_badge_claims_account_idx ON protocol.founding_badge_claims USING btree (account_id);

CREATE UNIQUE INDEX founding_badge_claims_chain_address_idx ON protocol.founding_badge_claims USING btree (chain_id, COALESCE(genesis_hash, ''::text), to_address);

CREATE INDEX founding_badge_mint_clears_key_idx ON protocol.founding_badge_mint_clears USING btree (key);

CREATE INDEX listing_challenges_failed_expiry_idx ON protocol.listing_challenges USING btree (expires_at) WHERE (failed_at IS NOT NULL);

CREATE INDEX listing_challenges_open_expiry_idx ON protocol.listing_challenges USING btree (expires_at) WHERE (used_at IS NULL);

CREATE INDEX listing_ownership_proofs_token_idx ON protocol.listing_ownership_proofs USING btree (chain_id, token);

CREATE UNIQUE INDEX name_tag_requests_pending_idx ON protocol.name_tag_requests USING btree (chain_id, address) WHERE (status = 'pending'::text);

CREATE INDEX paid_signatures_month_idx ON protocol.paid_signatures USING btree (month);

CREATE UNIQUE INDEX pool_onboarding_pool_idx ON protocol.pool_onboarding USING btree (chain_id, lower(pool));

CREATE INDEX pq_relay_sends_day_idx ON protocol.pq_relay_sends USING btree (day, user_id);

CREATE UNIQUE INDEX session_keys_account_key_hash_idx ON protocol.session_keys USING btree (account_id, session_key, spec_hash);

CREATE INDEX session_keys_live_idx ON protocol.session_keys USING btree (account_id, revoked, valid_until);

CREATE UNIQUE INDEX smart_accounts_chain_address_idx ON protocol.smart_accounts USING btree (chain_id, address);

CREATE UNIQUE INDEX smart_accounts_owner_salt_idx ON protocol.smart_accounts USING btree (chain_id, owner, user_salt);

CREATE INDEX smart_accounts_user_idx ON protocol.smart_accounts USING btree (user_id, chain_id);

CREATE INDEX token_tier_audit_token_idx ON protocol.token_tier_audit USING btree (chain_id, token, at);

CREATE UNIQUE INDEX token_tier_requests_pending_idx ON protocol.token_tier_requests USING btree (chain_id, token) WHERE (status = 'pending'::text);

CREATE UNIQUE INDEX venue_wallet_connections_owner_idx ON protocol.venue_wallet_connections USING btree (user_id, chain_id, lower(address));

CREATE UNIQUE INDEX wallet_contacts_owner_address_idx ON protocol.wallet_contacts USING btree (owner_address, address);

CREATE UNIQUE INDEX wallet_groups_owner_name_idx ON protocol.wallet_groups USING btree (owner_address, lower(name));

ALTER TABLE ONLY protocol.address_label_history
    ADD CONSTRAINT address_label_history_label_id_fkey FOREIGN KEY (label_id) REFERENCES protocol.address_labels(id);

ALTER TABLE ONLY protocol.address_label_reviews
    ADD CONSTRAINT address_label_reviews_report_id_fkey FOREIGN KEY (report_id) REFERENCES protocol.address_reports(id);

ALTER TABLE ONLY protocol.listing_ownership_proofs
    ADD CONSTRAINT listing_ownership_proofs_nonce_fkey FOREIGN KEY (nonce) REFERENCES protocol.listing_challenges(nonce);

ALTER TABLE ONLY protocol.name_tag_requests
    ADD CONSTRAINT name_tag_requests_proof_nonce_fkey FOREIGN KEY (proof_nonce) REFERENCES protocol.listing_ownership_proofs(nonce);

ALTER TABLE ONLY protocol.session_keys
    ADD CONSTRAINT session_keys_account_id_fkey FOREIGN KEY (account_id) REFERENCES protocol.smart_accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY protocol.token_tiers
    ADD CONSTRAINT token_tiers_request_id_fkey FOREIGN KEY (request_id) REFERENCES protocol.token_tier_requests(id);

ALTER TABLE ONLY protocol.wallet_group_members
    ADD CONSTRAINT wallet_group_members_group_id_fkey FOREIGN KEY (group_id) REFERENCES protocol.wallet_groups(id) ON DELETE CASCADE;
