-- svc-token: the whole database as of 18 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TYPE token.proposal_kind AS ENUM (
    'listing',
    'fee_param',
    'curriculum',
    'grant'
);

CREATE TYPE token.proposal_status AS ENUM (
    'draft',
    'open',
    'passed',
    'rejected',
    'executed',
    'cancelled',
    'closed_ranked'
);

CREATE TYPE token.stake_status AS ENUM (
    'pending',
    'active',
    'unstaking',
    'closed'
);

CREATE TYPE token.stake_tier AS ENUM (
    'flex',
    'm3',
    'm12'
);

CREATE TYPE token.vote_choice AS ENUM (
    'for',
    'against',
    'abstain'
);

CREATE TABLE token.buyback_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    revenue_window_from timestamp with time zone NOT NULL,
    revenue_window_to timestamp with time zone NOT NULL,
    revenue_total jsonb DEFAULT '{}'::jsonb NOT NULL,
    tokens_bought numeric(38,18) NOT NULL,
    tokens_burned numeric(38,18) NOT NULL,
    tokens_to_rewards numeric(38,18) NOT NULL,
    executed_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'settled'::text NOT NULL,
    last_post_at timestamp with time zone,
    CONSTRAINT buyback_runs_split_conserved_ck CHECK (((tokens_bought >= (0)::numeric) AND (tokens_burned >= (0)::numeric) AND (tokens_to_rewards >= (0)::numeric) AND ((tokens_burned + tokens_to_rewards) <= tokens_bought))),
    CONSTRAINT buyback_runs_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'settled'::text]))),
    CONSTRAINT buyback_runs_window_ordered_ck CHECK ((revenue_window_to > revenue_window_from))
);

CREATE TABLE token.emission_epochs (
    epoch integer NOT NULL,
    scheduled_amount numeric(38,18) NOT NULL,
    mined_amount numeric(38,18) DEFAULT 0 NOT NULL,
    difficulty numeric(38,18) DEFAULT 1 NOT NULL,
    closed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT emission_epochs_difficulty_positive_ck CHECK ((difficulty > (0)::numeric)),
    CONSTRAINT emission_epochs_epoch_non_negative_ck CHECK ((epoch >= 0)),
    CONSTRAINT emission_epochs_scheduled_non_negative_ck CHECK ((scheduled_amount >= (0)::numeric)),
    CONSTRAINT emission_epochs_within_schedule_ck CHECK (((mined_amount >= (0)::numeric) AND (mined_amount <= scheduled_amount)))
);

CREATE TABLE token.governance_follows (
    space_id text NOT NULL,
    account_id text NOT NULL,
    following boolean NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE token.governance_proposer (
    id boolean DEFAULT true NOT NULL,
    kind text,
    min_stake numeric(38,18),
    accounts jsonb,
    period_limit integer,
    period_ms bigint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT governance_proposer_kind_ck CHECK (((kind IS NULL) OR (kind = ANY (ARRAY['stake'::text, 'authors'::text, 'listed'::text])))),
    CONSTRAINT governance_proposer_min_stake_ck CHECK (((min_stake IS NULL) OR (min_stake >= (0)::numeric))),
    CONSTRAINT governance_proposer_period_ck CHECK ((((period_limit IS NULL) OR (period_limit >= 0)) AND ((period_ms IS NULL) OR (period_ms >= 0)))),
    CONSTRAINT governance_proposer_singleton CHECK (id)
);

CREATE TABLE token.governance_role_moves (
    user_id text NOT NULL,
    ordinal integer NOT NULL,
    from_role text,
    to_role text,
    actor_id text NOT NULL,
    approver_id text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT governance_role_moves_check CHECK ((approver_id <> actor_id)),
    CONSTRAINT governance_role_moves_check1 CHECK (((actor_id <> user_id) AND (approver_id <> user_id))),
    CONSTRAINT governance_role_moves_ordinal_check CHECK ((ordinal >= 1))
);

CREATE TABLE token.governance_roles (
    user_id text NOT NULL,
    role text,
    revision integer NOT NULL,
    CONSTRAINT governance_roles_revision_check CHECK ((revision >= 1)),
    CONSTRAINT governance_roles_role_check CHECK ((role = ANY (ARRAY['controller'::text, 'admin'::text, 'moderator'::text, 'author'::text])))
);

CREATE TABLE token.governance_settings (
    id smallint NOT NULL,
    voting_delay_ms bigint,
    voting_period_ms bigint,
    revision integer NOT NULL,
    CONSTRAINT governance_settings_id_check CHECK ((id = 1)),
    CONSTRAINT governance_settings_revision_check CHECK ((revision >= 0)),
    CONSTRAINT governance_settings_voting_delay_ms_check CHECK ((voting_delay_ms >= 0)),
    CONSTRAINT governance_settings_voting_period_ms_check CHECK ((voting_period_ms > 0))
);

CREATE TABLE token.governance_settings_moves (
    ordinal integer NOT NULL,
    voting_delay_ms bigint,
    voting_period_ms bigint,
    actor_id text NOT NULL,
    approver_id text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT governance_settings_moves_check CHECK ((approver_id <> actor_id)),
    CONSTRAINT governance_settings_moves_ordinal_check CHECK ((ordinal >= 1))
);

CREATE TABLE token.governance_snapshots (
    proposal_id text NOT NULL,
    user_id text NOT NULL,
    power numeric(38,18) NOT NULL,
    taken_at timestamp with time zone NOT NULL,
    CONSTRAINT governance_snapshots_power_check CHECK ((power > (0)::numeric))
);

CREATE TABLE token.governance_spaces (
    id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE token.governance_votes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    proposal_id text NOT NULL,
    user_id text NOT NULL,
    weight numeric(38,18) NOT NULL,
    choice token.vote_choice,
    cast_at timestamp with time zone DEFAULT now() NOT NULL,
    eligible_stake numeric(38,18),
    ballot jsonb,
    signed_by text,
    signature text,
    signed_message text,
    CONSTRAINT governance_votes_choice_or_ballot_check CHECK (((choice IS NULL) <> (ballot IS NULL))),
    CONSTRAINT governance_votes_eligible_stake_ck CHECK (((eligible_stake IS NULL) OR ((eligible_stake >= (0)::numeric) AND (eligible_stake >= weight)))),
    CONSTRAINT governance_votes_signed_check CHECK ((((signed_by IS NULL) AND (signature IS NULL) AND (signed_message IS NULL)) OR ((signed_by ~ '^0x[0-9a-f]{40}$'::text) AND (signature ~ '^0x[0-9a-f]{130}$'::text) AND (signed_message <> ''::text)))),
    CONSTRAINT governance_votes_weight_non_negative_ck CHECK ((weight >= (0)::numeric))
);

CREATE TABLE token.launch_event_moves (
    event_id text NOT NULL,
    ordinal integer NOT NULL,
    from_status text NOT NULL,
    to_status text NOT NULL,
    actor_id text NOT NULL,
    approver_id text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    cause text
);

CREATE TABLE token.launch_events (
    id text NOT NULL,
    issuer_id text NOT NULL,
    type text NOT NULL,
    project_name text NOT NULL,
    symbol text NOT NULL,
    announce_at timestamp with time zone NOT NULL,
    snapshot_at timestamp with time zone NOT NULL,
    open_at timestamp with time zone NOT NULL,
    close_at timestamp with time zone NOT NULL,
    distribution_at timestamp with time zone NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    allocation_method text,
    per_user_cap numeric(38,18),
    ticket_size numeric(38,18),
    tier_weights jsonb,
    price numeric(38,18),
    payment_asset text,
    rate_source text,
    snapshot_count integer,
    snapshot_total numeric(38,18),
    snapshot_hash text,
    snapshot_taken_at timestamp with time zone,
    revision integer DEFAULT 0 NOT NULL,
    created_by text NOT NULL,
    approved_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT launch_events_cap_ck CHECK (((per_user_cap IS NULL) OR (per_user_cap > (0)::numeric))),
    CONSTRAINT launch_events_id_ck CHECK ((id ~ '^[a-z0-9][a-z0-9-]{2,62}$'::text)),
    CONSTRAINT launch_events_method_ck CHECK (((allocation_method IS NULL) OR (allocation_method = ANY (ARRAY['pro_rata'::text, 'tickets'::text, 'tiered'::text])))),
    CONSTRAINT launch_events_periods_ck CHECK (((announce_at <= snapshot_at) AND (snapshot_at <= open_at) AND (open_at < close_at) AND (close_at <= distribution_at))),
    CONSTRAINT launch_events_price_ck CHECK ((((price IS NULL) = (payment_asset IS NULL)) AND ((price IS NULL) OR (price > (0)::numeric)))),
    CONSTRAINT launch_events_project_ck CHECK (((char_length(project_name) >= 1) AND (char_length(project_name) <= 120))),
    CONSTRAINT launch_events_rate_ck CHECK (((rate_source IS NULL) OR (price IS NOT NULL))),
    CONSTRAINT launch_events_seal_ck CHECK ((((snapshot_count IS NULL) = (snapshot_total IS NULL)) AND ((snapshot_total IS NULL) = (snapshot_hash IS NULL)) AND ((snapshot_hash IS NULL) = (snapshot_taken_at IS NULL)))),
    CONSTRAINT launch_events_status_ck CHECK ((status = ANY (ARRAY['draft'::text, 'announced'::text, 'snapshot'::text, 'open'::text, 'closed'::text, 'allocated'::text, 'distributing'::text, 'complete'::text, 'cancelled'::text]))),
    CONSTRAINT launch_events_symbol_ck CHECK ((symbol ~ '^[A-Z0-9]{2,12}$'::text)),
    CONSTRAINT launch_events_ticket_ck CHECK (((ticket_size IS NULL) OR (ticket_size > (0)::numeric))),
    CONSTRAINT launch_events_two_people_ck CHECK ((created_by <> approved_by)),
    CONSTRAINT launch_events_type_ck CHECK ((type = ANY (ARRAY['token_sale'::text, 'whitelist_drop'::text, 'primary_subscription'::text])))
);

CREATE TABLE token.launch_issuer_moves (
    issuer_id text NOT NULL,
    ordinal integer NOT NULL,
    from_state text,
    to_state text NOT NULL,
    actor_id text NOT NULL,
    approver_id text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE token.launch_issuers (
    id text NOT NULL,
    name text NOT NULL,
    state text DEFAULT 'applied'::text NOT NULL,
    revision integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT launch_issuers_id_ck CHECK ((id ~ '^[a-z0-9][a-z0-9-]{2,62}$'::text)),
    CONSTRAINT launch_issuers_name_ck CHECK (((char_length(name) >= 1) AND (char_length(name) <= 120))),
    CONSTRAINT launch_issuers_state_ck CHECK ((state = ANY (ARRAY['applied'::text, 'reviewing'::text, 'onboarded'::text, 'suspended'::text])))
);

CREATE TABLE token.launch_snapshots (
    event_id text NOT NULL,
    user_id text NOT NULL,
    basis numeric(38,18) NOT NULL,
    taken_at timestamp with time zone NOT NULL,
    CONSTRAINT launch_snapshots_basis_ck CHECK ((basis > (0)::numeric))
);

CREATE TABLE token.proposals (
    id text NOT NULL,
    kind token.proposal_kind NOT NULL,
    body jsonb DEFAULT '{}'::jsonb NOT NULL,
    status token.proposal_status DEFAULT 'draft'::token.proposal_status NOT NULL,
    opens_at timestamp with time zone NOT NULL,
    closes_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    author_id text,
    title text,
    body_md text,
    discussion_link text,
    business_key text,
    request_handle text,
    revision integer DEFAULT 1 NOT NULL,
    ordinal integer,
    space_id text,
    voting_type text DEFAULT 'basic'::text NOT NULL,
    choices jsonb,
    snapshot_count integer,
    snapshot_total numeric(38,18),
    snapshot_hash text,
    ranking jsonb,
    cancel_reason text,
    cancelled_by text,
    cancelled_at timestamp with time zone,
    CONSTRAINT proposals_snapshot_seal_check CHECK ((((snapshot_count IS NULL) AND (snapshot_total IS NULL) AND (snapshot_hash IS NULL)) OR ((snapshot_count >= 0) AND (snapshot_total >= (0)::numeric) AND (snapshot_hash IS NOT NULL)))),
    CONSTRAINT proposals_voting_type_check CHECK ((voting_type = ANY (ARRAY['basic'::text, 'single_choice'::text, 'approval'::text, 'weighted'::text, 'quadratic'::text, 'ranked_choice'::text]))),
    CONSTRAINT proposals_window_ordered_ck CHECK ((closes_at > opens_at))
);

CREATE TABLE token.stakes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    tier token.stake_tier NOT NULL,
    multiplier_bps numeric(8,0) NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    unlocks_at timestamp with time zone,
    status token.stake_status DEFAULT 'pending'::token.stake_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT stakes_amount_positive_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT stakes_lock_required_ck CHECK (((tier = 'flex'::token.stake_tier) OR (unlocks_at IS NOT NULL))),
    CONSTRAINT stakes_multiplier_non_negative_ck CHECK ((multiplier_bps >= (0)::numeric)),
    CONSTRAINT stakes_unlock_after_start_ck CHECK (((unlocks_at IS NULL) OR (unlocks_at > started_at)))
);

CREATE TABLE token.token_params (
    id boolean DEFAULT true NOT NULL,
    total_supply numeric(38,18),
    emission_curve jsonb,
    halving_interval integer,
    fee_discount_schedule jsonb,
    buyback_bps numeric(8,0),
    burn_split_bps numeric(8,0),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT token_params_burn_split_bps_ck CHECK (((burn_split_bps >= (0)::numeric) AND (burn_split_bps <= (10000)::numeric))),
    CONSTRAINT token_params_buyback_bps_ck CHECK (((buyback_bps >= (0)::numeric) AND (buyback_bps <= (10000)::numeric))),
    CONSTRAINT token_params_halving_positive_ck CHECK ((halving_interval > 0)),
    CONSTRAINT token_params_singleton_ck CHECK ((id = true)),
    CONSTRAINT token_params_supply_positive_ck CHECK ((total_supply > (0)::numeric))
);

CREATE TABLE token.yield_payouts (
    window_id text NOT NULL,
    user_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    ledger_tx_id text,
    paid_at timestamp with time zone,
    planned_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT yield_payouts_amount_positive_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT yield_payouts_paid_has_tx_ck CHECK (((paid_at IS NULL) = (ledger_tx_id IS NULL)))
);

CREATE TABLE token.yield_windows (
    window_id text NOT NULL,
    total_amount numeric(38,18) NOT NULL,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT yield_windows_total_positive_ck CHECK (((total_amount > (0)::numeric) AND (total_amount <> 'NaN'::numeric)))
);

INSERT INTO token.governance_proposer (id, kind, min_stake, accounts, period_limit, period_ms, updated_at) VALUES
	(true, NULL, NULL, NULL, NULL, NULL, now());

INSERT INTO token.governance_spaces (id, created_at) VALUES
	('ifc', now());

INSERT INTO token.token_params (id, total_supply, emission_curve, halving_interval, fee_discount_schedule, buyback_bps, burn_split_bps, updated_at) VALUES
	(true, NULL, NULL, NULL, NULL, NULL, NULL, now());

ALTER TABLE ONLY token.buyback_runs
    ADD CONSTRAINT buyback_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.buyback_runs
    ADD CONSTRAINT buyback_runs_window_no_overlap_ex EXCLUDE USING gist (tstzrange(revenue_window_from, revenue_window_to, '[)'::text) WITH &&);

ALTER TABLE ONLY token.emission_epochs
    ADD CONSTRAINT emission_epochs_pkey PRIMARY KEY (epoch);

ALTER TABLE ONLY token.governance_follows
    ADD CONSTRAINT governance_follows_pkey PRIMARY KEY (space_id, account_id);

ALTER TABLE ONLY token.governance_proposer
    ADD CONSTRAINT governance_proposer_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.governance_role_moves
    ADD CONSTRAINT governance_role_moves_pkey PRIMARY KEY (user_id, ordinal);

ALTER TABLE ONLY token.governance_roles
    ADD CONSTRAINT governance_roles_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY token.governance_settings_moves
    ADD CONSTRAINT governance_settings_moves_pkey PRIMARY KEY (ordinal);

ALTER TABLE ONLY token.governance_settings
    ADD CONSTRAINT governance_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.governance_snapshots
    ADD CONSTRAINT governance_snapshots_pkey PRIMARY KEY (proposal_id, user_id);

ALTER TABLE ONLY token.governance_spaces
    ADD CONSTRAINT governance_spaces_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.governance_votes
    ADD CONSTRAINT governance_votes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.launch_event_moves
    ADD CONSTRAINT launch_event_moves_pkey PRIMARY KEY (event_id, ordinal);

ALTER TABLE ONLY token.launch_events
    ADD CONSTRAINT launch_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.launch_issuer_moves
    ADD CONSTRAINT launch_issuer_moves_pkey PRIMARY KEY (issuer_id, ordinal);

ALTER TABLE ONLY token.launch_issuers
    ADD CONSTRAINT launch_issuers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.launch_snapshots
    ADD CONSTRAINT launch_snapshots_pkey PRIMARY KEY (event_id, user_id);

ALTER TABLE ONLY token.proposals
    ADD CONSTRAINT proposals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.stakes
    ADD CONSTRAINT stakes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.token_params
    ADD CONSTRAINT token_params_pkey PRIMARY KEY (id);

ALTER TABLE ONLY token.yield_payouts
    ADD CONSTRAINT yield_payouts_pkey PRIMARY KEY (window_id, user_id);

ALTER TABLE ONLY token.yield_windows
    ADD CONSTRAINT yield_windows_pkey PRIMARY KEY (window_id);

CREATE INDEX buyback_runs_executed_idx ON token.buyback_runs USING btree (executed_at);

CREATE INDEX buyback_runs_status_idx ON token.buyback_runs USING btree (status);

CREATE INDEX governance_snapshots_user_idx ON token.governance_snapshots USING btree (user_id, taken_at DESC);

CREATE UNIQUE INDEX governance_votes_one_per_user_idx ON token.governance_votes USING btree (proposal_id, user_id);

CREATE INDEX governance_votes_proposal_idx ON token.governance_votes USING btree (proposal_id);

CREATE INDEX launch_events_status_open_idx ON token.launch_events USING btree (status, open_at);

CREATE INDEX proposals_author_created_idx ON token.proposals USING btree (author_id, created_at);

CREATE UNIQUE INDEX proposals_business_key_idx ON token.proposals USING btree (business_key) WHERE (business_key IS NOT NULL);

CREATE INDEX proposals_kind_idx ON token.proposals USING btree (kind);

CREATE UNIQUE INDEX proposals_ordinal_idx ON token.proposals USING btree (space_id, author_id, ordinal) WHERE (ordinal IS NOT NULL);

CREATE UNIQUE INDEX proposals_request_handle_idx ON token.proposals USING btree (space_id, author_id, request_handle) WHERE (request_handle IS NOT NULL);

CREATE INDEX proposals_status_closes_idx ON token.proposals USING btree (status, closes_at);

CREATE INDEX stakes_status_idx ON token.stakes USING btree (status);

CREATE INDEX stakes_unlocks_idx ON token.stakes USING btree (unlocks_at);

CREATE INDEX stakes_user_status_idx ON token.stakes USING btree (user_id, status);

CREATE INDEX yield_payouts_unpaid_idx ON token.yield_payouts USING btree (window_id) WHERE (paid_at IS NULL);

ALTER TABLE ONLY token.governance_follows
    ADD CONSTRAINT governance_follows_space_id_fkey FOREIGN KEY (space_id) REFERENCES token.governance_spaces(id);

ALTER TABLE ONLY token.governance_snapshots
    ADD CONSTRAINT governance_snapshots_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES token.proposals(id);

ALTER TABLE ONLY token.governance_votes
    ADD CONSTRAINT governance_votes_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES token.proposals(id);

ALTER TABLE ONLY token.launch_event_moves
    ADD CONSTRAINT launch_event_moves_event_id_fkey FOREIGN KEY (event_id) REFERENCES token.launch_events(id);

ALTER TABLE ONLY token.launch_events
    ADD CONSTRAINT launch_events_issuer_id_fkey FOREIGN KEY (issuer_id) REFERENCES token.launch_issuers(id);

ALTER TABLE ONLY token.launch_issuer_moves
    ADD CONSTRAINT launch_issuer_moves_issuer_id_fkey FOREIGN KEY (issuer_id) REFERENCES token.launch_issuers(id);

ALTER TABLE ONLY token.launch_snapshots
    ADD CONSTRAINT launch_snapshots_event_id_fkey FOREIGN KEY (event_id) REFERENCES token.launch_events(id);
