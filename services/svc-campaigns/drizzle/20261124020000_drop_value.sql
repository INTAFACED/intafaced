-- svc-campaigns: the whole database as of 28 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TABLE campaigns.alert_settings (
    kind text NOT NULL,
    enabled boolean NOT NULL,
    changed_by text NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT alert_settings_kind_ck CHECK ((kind = ANY (ARRAY['budget_low'::text, 'redemptions_spike'::text])))
);

CREATE TABLE campaigns.audit_log (
    id bigint NOT NULL,
    actor text NOT NULL,
    action text NOT NULL,
    target text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE campaigns.audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE campaigns.audit_log_id_seq OWNED BY campaigns.audit_log.id;

CREATE TABLE campaigns.campaign_changes (
    campaign_id text NOT NULL,
    revision integer NOT NULL,
    definition jsonb NOT NULL,
    state text DEFAULT 'draft'::text NOT NULL,
    created_by text NOT NULL,
    submitted_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT campaign_changes_revision_ck CHECK ((revision > 1)),
    CONSTRAINT campaign_changes_state_ck CHECK ((state = ANY (ARRAY['draft'::text, 'pending_approval'::text]))),
    CONSTRAINT campaign_changes_submitted_ck CHECK (((state = 'pending_approval'::text) = (submitted_by IS NOT NULL)))
);

CREATE TABLE campaigns.campaign_revisions (
    campaign_id text NOT NULL,
    revision integer NOT NULL,
    definition jsonb NOT NULL,
    submitted_by text NOT NULL,
    approved_by text NOT NULL,
    approved_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT campaign_revisions_second_person_ck CHECK ((approved_by <> submitted_by))
);

CREATE TABLE campaigns.campaigns (
    id text NOT NULL,
    name text NOT NULL,
    type text NOT NULL,
    state text DEFAULT 'draft'::text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    rules text DEFAULT ''::text NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    weekdays smallint[],
    hours_from text,
    hours_to text,
    participation jsonb,
    budget_asset text,
    budget_limit numeric(38,18),
    reward_asset text,
    reward_amount numeric(38,18),
    created_by text NOT NULL,
    submitted_by text,
    approved_by text,
    approved_revision integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    tasks jsonb,
    time_zone_blank boolean DEFAULT false NOT NULL,
    earning jsonb DEFAULT '[]'::jsonb NOT NULL,
    vouchers jsonb,
    limits jsonb,
    referral jsonb,
    competition jsonb,
    draw jsonb,
    distribution jsonb,
    pool jsonb,
    trial_pass jsonb,
    CONSTRAINT campaigns_approved_ck CHECK (((state = ANY (ARRAY['draft'::text, 'pending_approval'::text, 'archived'::text])) OR ((approved_by IS NOT NULL) AND (approved_revision = revision)))),
    CONSTRAINT campaigns_budget_ck CHECK (((budget_limit IS NULL) OR (budget_limit > (0)::numeric))),
    CONSTRAINT campaigns_hours_ck CHECK ((((hours_from IS NULL) = (hours_to IS NULL)) AND ((hours_from IS NULL) OR (hours_to > hours_from)))),
    CONSTRAINT campaigns_reward_ck CHECK (((reward_amount IS NULL) OR (reward_amount > (0)::numeric))),
    CONSTRAINT campaigns_second_person_ck CHECK (((approved_by IS NULL) OR ((submitted_by IS NOT NULL) AND (approved_by <> submitted_by) AND (approved_by <> created_by)))),
    CONSTRAINT campaigns_state_ck CHECK ((state = ANY (ARRAY['draft'::text, 'pending_approval'::text, 'approved'::text, 'scheduled'::text, 'active'::text, 'paused'::text, 'ended'::text, 'closed'::text, 'archived'::text]))),
    CONSTRAINT campaigns_type_ck CHECK ((type = ANY (ARRAY['referral'::text, 'task'::text, 'voucher'::text, 'competition'::text, 'milestone'::text, 'draw'::text, 'pool'::text, 'distribution'::text, 'trial_pass'::text, 'gift_card'::text, 'points'::text, 'welcome'::text, 'drop'::text]))),
    CONSTRAINT campaigns_window_ck CHECK (((starts_at IS NULL) OR (ends_at IS NULL) OR (ends_at > starts_at)))
);

CREATE TABLE campaigns.reward_intents (
    reward_key text NOT NULL,
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    period text NOT NULL,
    asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    state text NOT NULL,
    reason text,
    ledger_tx_id text,
    attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    posted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    hold_until timestamp with time zone,
    form text DEFAULT 'paid'::text NOT NULL,
    lock_seconds integer,
    lock_tx_id text,
    locked_at timestamp with time zone,
    lock_until timestamp with time zone,
    settle text,
    owe_tx_id text,
    owed_at timestamp with time zone,
    pay_to_wallet text,
    paid_at timestamp with time zone,
    paid_chain_tx text,
    paid_network_fee numeric(38,18),
    paid_network_fee_asset text,
    CONSTRAINT reward_intents_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT reward_intents_form_ck CHECK ((form = ANY (ARRAY['paid'::text, 'locked'::text, 'bonus'::text]))),
    CONSTRAINT reward_intents_held_ck CHECK (((state <> 'held'::text) OR (hold_until IS NOT NULL))),
    CONSTRAINT reward_intents_key_ck CHECK (((reward_key = ((((('task:'::text || campaign_id) || ':'::text) || account_id) || ':'::text) || period)) OR ((period ~ '^voucher:[^:]+:[1-9][0-9]*$'::text) AND (reward_key = ((((('voucher:'::text || split_part(period, ':'::text, 2)) || ':'::text) || account_id) || ':'::text) || split_part(period, ':'::text, 3)))) OR ((period ~ '^competition:[1-9][0-9]*$'::text) AND (reward_key = ((((('competition:'::text || campaign_id) || ':'::text) || split_part(period, ':'::text, 2)) || ':'::text) || account_id))) OR ((period ~ '^competition:[1-9][0-9]*:m[1-9][0-9]*$'::text) AND (reward_key = ((((((('competition:'::text || campaign_id) || ':'::text) || split_part(period, ':'::text, 2)) || ':'::text) || account_id) || ':'::text) || split_part(period, ':'::text, 3)))) OR ((period = 'distribution'::text) AND (reward_key = ((('distribution:'::text || campaign_id) || ':'::text) || account_id))) OR ((period ~ '^pool:[1-9][0-9]*$'::text) AND (reward_key = ((((('pool:'::text || campaign_id) || ':'::text) || split_part(period, ':'::text, 2)) || ':'::text) || account_id))) OR ((period ~ '^drop:[^:]+$'::text) AND (reward_key = ((('drop:'::text || split_part(period, ':'::text, 2)) || ':'::text) || account_id))))),
    CONSTRAINT reward_intents_lock_terms_ck CHECK ((((form = 'paid'::text) = (lock_seconds IS NULL)) AND ((lock_seconds IS NULL) OR (lock_seconds > 0)))),
    CONSTRAINT reward_intents_locked_ck CHECK (((state <> ALL (ARRAY['locked'::text, 'settling'::text])) OR ((lock_tx_id IS NOT NULL) AND (locked_at IS NOT NULL) AND (lock_until IS NOT NULL)))),
    CONSTRAINT reward_intents_network_fee_ck CHECK ((((paid_network_fee IS NULL) = (paid_network_fee_asset IS NULL)) AND ((paid_network_fee IS NULL) OR (paid_network_fee >= (0)::numeric)))),
    CONSTRAINT reward_intents_owed_ck CHECK (((state <> 'owed'::text) OR ((owe_tx_id IS NOT NULL) AND (owed_at IS NOT NULL) AND (form = 'paid'::text) AND (ledger_tx_id IS NULL)))),
    CONSTRAINT reward_intents_paid_ck CHECK (((state <> 'paid'::text) OR ((owe_tx_id IS NOT NULL) AND (ledger_tx_id IS NOT NULL) AND (paid_at IS NOT NULL) AND (paid_chain_tx IS NOT NULL) AND (pay_to_wallet IS NOT NULL) AND (form = 'paid'::text)))),
    CONSTRAINT reward_intents_pay_to_ck CHECK (((pay_to_wallet IS NULL) OR (pay_to_wallet ~ '^0x[0-9a-f]{40}$'::text))),
    CONSTRAINT reward_intents_posted_ck CHECK ((((state <> 'posted'::text) OR (ledger_tx_id IS NOT NULL)) AND ((ledger_tx_id IS NULL) OR (state = ANY (ARRAY['posted'::text, 'paid'::text])) OR ((state = 'forfeited'::text) AND (settle = 'forfeit'::text))))),
    CONSTRAINT reward_intents_reclaim_ck CHECK (((state <> ALL (ARRAY['reclaiming'::text, 'cancelled'::text])) OR ((owe_tx_id IS NOT NULL) AND (form = 'paid'::text) AND (ledger_tx_id IS NULL)))),
    CONSTRAINT reward_intents_settle_ck CHECK ((((settle IS NULL) OR (settle = ANY (ARRAY['unlock'::text, 'forfeit'::text]))) AND ((state <> 'settling'::text) OR (settle IS NOT NULL)) AND ((settle IS NULL) OR (lock_tx_id IS NOT NULL)))),
    CONSTRAINT reward_intents_state_ck CHECK ((state = ANY (ARRAY['held'::text, 'review'::text, 'reclaiming'::text, 'cancelled'::text, 'qualified'::text, 'posting'::text, 'owed'::text, 'paid'::text, 'locked'::text, 'settling'::text, 'posted'::text, 'pending_funding'::text, 'pending_retry'::text, 'unknown'::text, 'withheld'::text, 'failed'::text, 'forfeited'::text])))
);

CREATE VIEW campaigns.campaign_rows AS
 SELECT id,
    name,
    type,
    state,
    revision,
    rules,
    starts_at,
    ends_at,
    weekdays,
    hours_from,
    hours_to,
    participation,
    budget_asset,
    budget_limit,
    reward_asset,
    reward_amount,
    created_by,
    submitted_by,
    approved_by,
    approved_revision,
    created_at,
    updated_at,
    tasks,
    time_zone_blank,
    earning,
    vouchers,
    limits,
    referral,
    competition,
    draw,
    distribution,
    pool,
    trial_pass,
    (COALESCE(( SELECT sum(i.amount) AS sum
           FROM campaigns.reward_intents i
          WHERE ((i.campaign_id = c.id) AND (i.state <> ALL (ARRAY['failed'::text, 'forfeited'::text, 'withheld'::text, 'cancelled'::text])))), (0)::numeric))::text AS budget_drawn
   FROM campaigns.campaigns c;

CREATE TABLE campaigns.code_batches (
    id text NOT NULL,
    campaign_id text NOT NULL,
    reference text NOT NULL,
    source text NOT NULL,
    count integer NOT NULL,
    state text DEFAULT 'generated'::text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT code_batches_count_ck CHECK ((count > 0)),
    CONSTRAINT code_batches_source_ck CHECK ((source = ANY (ARRAY['generated'::text, 'imported'::text]))),
    CONSTRAINT code_batches_state_ck CHECK ((state = ANY (ARRAY['generated'::text, 'published'::text])))
);

CREATE TABLE campaigns.code_publications (
    id text NOT NULL,
    batch_id text NOT NULL,
    campaign_id text NOT NULL,
    vouchers integer NOT NULL,
    published_by text NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE campaigns.competition_entries (
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    seat integer NOT NULL,
    pay_to_wallet text,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    read_at timestamp with time zone,
    unread text,
    CONSTRAINT competition_entries_seat_ck CHECK ((seat > 0)),
    CONSTRAINT competition_entries_wallet_ck CHECK (((pay_to_wallet IS NULL) OR (pay_to_wallet ~ '^0x[0-9a-f]{40}$'::text)))
);

CREATE TABLE campaigns.competition_fills (
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    venue_id text NOT NULL,
    venue_account text NOT NULL,
    fill_id text NOT NULL,
    symbol text NOT NULL,
    notional numeric(38,18) NOT NULL,
    builder_fee numeric(38,18) NOT NULL,
    filled_at timestamp with time zone NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT competition_fills_fee_ck CHECK ((builder_fee > (0)::numeric)),
    CONSTRAINT competition_fills_notional_ck CHECK ((notional > (0)::numeric))
);

CREATE TABLE campaigns.competition_milestones (
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    tier integer NOT NULL,
    reward_key text NOT NULL,
    reached_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT competition_milestones_tier_ck CHECK ((tier > 0))
);

CREATE TABLE campaigns.competition_settlements (
    campaign_id text NOT NULL,
    period text NOT NULL,
    settled_at timestamp with time zone DEFAULT now() NOT NULL,
    pool numeric(38,18) NOT NULL,
    prizes_total numeric(38,18) NOT NULL,
    remainder numeric(38,18) NOT NULL,
    standings jsonb NOT NULL,
    winners jsonb NOT NULL,
    CONSTRAINT competition_settlements_reconcile_ck CHECK (((prizes_total >= (0)::numeric) AND (remainder >= (0)::numeric) AND ((prizes_total + remainder) = pool)))
);

CREATE TABLE campaigns.distribution_runs (
    campaign_id text NOT NULL,
    snapshot_at timestamp with time zone NOT NULL,
    asset text NOT NULL,
    equity_asset text NOT NULL,
    pool numeric(38,18) NOT NULL,
    state text DEFAULT 'reading'::text NOT NULL,
    total_equity numeric(38,18),
    shares_total numeric(38,18),
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    owed_at timestamp with time zone,
    CONSTRAINT distribution_runs_owed_ck CHECK (((state <> 'owed'::text) OR ((owed_at IS NOT NULL) AND (total_equity IS NOT NULL) AND ((shares_total = pool) OR ((total_equity = (0)::numeric) AND (shares_total = (0)::numeric)))))),
    CONSTRAINT distribution_runs_pool_check CHECK ((pool > (0)::numeric)),
    CONSTRAINT distribution_runs_state_check CHECK ((state = ANY (ARRAY['reading'::text, 'owed'::text])))
);

CREATE TABLE campaigns.distribution_standings (
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    standing text NOT NULL,
    equity numeric(38,18),
    as_of timestamp with time zone,
    reason text,
    attempts integer DEFAULT 1 NOT NULL,
    share numeric(38,18),
    reward_key text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT distribution_standings_counted_ck CHECK (((standing <> 'counted'::text) OR (equity >= (0)::numeric))),
    CONSTRAINT distribution_standings_equity_ck CHECK (((standing = ANY (ARRAY['counted'::text, 'excluded_negative'::text])) = (equity IS NOT NULL))),
    CONSTRAINT distribution_standings_negative_ck CHECK (((standing <> 'excluded_negative'::text) OR (equity < (0)::numeric))),
    CONSTRAINT distribution_standings_share_ck CHECK (((share IS NULL) OR ((standing = 'counted'::text) AND (share >= (0)::numeric)))),
    CONSTRAINT distribution_standings_standing_check CHECK ((standing = ANY (ARRAY['counted'::text, 'excluded_negative'::text, 'held_out'::text, 'unread'::text])))
);

CREATE TABLE campaigns.draw_chances (
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    venue_id text NOT NULL,
    venue_account text NOT NULL,
    fill_id text NOT NULL,
    chances integer NOT NULL,
    user_type text NOT NULL,
    filled_at timestamp with time zone NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT draw_chances_ck CHECK ((chances >= 0))
);

CREATE TABLE campaigns.draw_reads (
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    user_type text,
    read_at timestamp with time zone,
    unread text
);

CREATE TABLE campaigns.draw_seeds (
    campaign_id text NOT NULL,
    seed text NOT NULL,
    commitment text NOT NULL,
    committed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT draw_seeds_commitment_ck CHECK ((commitment ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT draw_seeds_seed_ck CHECK ((seed ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE campaigns.drop_claims (
    claim_key text NOT NULL,
    drop_id text NOT NULL,
    account_id text NOT NULL,
    kind text DEFAULT 'entitlement'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT drop_claims_key_ck CHECK ((claim_key = ((('drop:'::text || drop_id) || ':'::text) || account_id))),
    CONSTRAINT drop_claims_kind_ck CHECK ((kind = ANY (ARRAY['entitlement'::text, 'value'::text])))
);

CREATE TABLE campaigns.drops (
    id text NOT NULL,
    title text NOT NULL,
    season_id text,
    total_count integer NOT NULL,
    remaining integer NOT NULL,
    opens_at timestamp with time zone NOT NULL,
    closes_at timestamp with time zone,
    kind text DEFAULT 'entitlement'::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by text NOT NULL,
    published_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    campaign_id text,
    CONSTRAINT drops_count_ck CHECK ((total_count > 0)),
    CONSTRAINT drops_kind_ck CHECK ((((kind = 'entitlement'::text) AND (campaign_id IS NULL)) OR ((kind = 'value'::text) AND (campaign_id IS NOT NULL)))),
    CONSTRAINT drops_publish_ck CHECK ((((status = 'draft'::text) AND (published_by IS NULL) AND (published_at IS NULL)) OR ((status = 'published'::text) AND (published_by IS NOT NULL) AND (published_at IS NOT NULL) AND (published_by <> created_by)))),
    CONSTRAINT drops_remaining_ck CHECK (((remaining >= 0) AND (remaining <= total_count))),
    CONSTRAINT drops_status_ck CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT drops_window_ck CHECK (((closes_at IS NULL) OR (closes_at > opens_at)))
);

CREATE TABLE campaigns.eligibility_reviews (
    review_key text NOT NULL,
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    reason text NOT NULL,
    state text DEFAULT 'requested'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT eligibility_reviews_key_ck CHECK ((review_key = ((('campaign:review:'::text || campaign_id) || ':'::text) || account_id))),
    CONSTRAINT eligibility_reviews_reason_ck CHECK ((reason = ANY (ARRAY['not_eligible'::text, 'region_blocked'::text]))),
    CONSTRAINT eligibility_reviews_state_ck CHECK ((state = 'requested'::text))
);

CREATE TABLE campaigns.export_jobs (
    id text NOT NULL,
    export_key text NOT NULL,
    campaign_id text NOT NULL,
    dataset text NOT NULL,
    fields text[] NOT NULL,
    state text DEFAULT 'queued'::text NOT NULL,
    requested_by text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    validity_seconds integer NOT NULL,
    ready_at timestamp with time zone,
    expires_at timestamp with time zone,
    rows integer,
    file text,
    CONSTRAINT export_jobs_dataset_ck CHECK ((dataset = ANY (ARRAY['participants'::text, 'redemptions'::text, 'vouchers'::text]))),
    CONSTRAINT export_jobs_ready_ck CHECK (((state = 'ready'::text) = ((ready_at IS NOT NULL) AND (expires_at IS NOT NULL) AND (rows IS NOT NULL)))),
    CONSTRAINT export_jobs_state_ck CHECK ((state = ANY (ARRAY['queued'::text, 'running'::text, 'ready'::text, 'failed'::text])))
);

CREATE TABLE campaigns.fee_rebate_accruals (
    account_id text NOT NULL,
    venue_id text NOT NULL,
    venue_account text NOT NULL,
    fill_id text NOT NULL,
    voucher_id text NOT NULL,
    sequence integer NOT NULL,
    builder_fee numeric NOT NULL,
    amount numeric NOT NULL,
    filled_at timestamp with time zone NOT NULL,
    reward_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fee_rebate_accruals_amount_ck CHECK (((amount > (0)::numeric) AND (builder_fee > (0)::numeric) AND (amount <= builder_fee))),
    CONSTRAINT fee_rebate_accruals_sequence_ck CHECK ((sequence >= 1))
);

CREATE TABLE campaigns.fee_saver_uses (
    voucher_id text NOT NULL,
    account_id text NOT NULL,
    order_key text NOT NULL,
    sequence integer NOT NULL,
    discount_bps integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fee_saver_uses_discount_ck CHECK (((discount_bps >= 1) AND (discount_bps <= 10000))),
    CONSTRAINT fee_saver_uses_sequence_ck CHECK ((sequence >= 1))
);

CREATE TABLE campaigns.lock_progress (
    reward_key text NOT NULL,
    event_id text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE campaigns.participations (
    participation_key text NOT NULL,
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    revision integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT participations_key_ck CHECK ((participation_key = ((('campaign:join:'::text || campaign_id) || ':'::text) || account_id)))
);

CREATE TABLE campaigns.pool_day_shares (
    campaign_id text NOT NULL,
    day integer NOT NULL,
    account_id text NOT NULL,
    activity numeric(38,18) NOT NULL,
    venue_equity numeric(38,18) NOT NULL,
    equity_as_of timestamp with time zone NOT NULL,
    eligible boolean NOT NULL,
    share numeric(38,18) NOT NULL,
    capped boolean NOT NULL,
    reward_key text,
    CONSTRAINT pool_day_shares_activity_check CHECK ((activity >= (0)::numeric)),
    CONSTRAINT pool_day_shares_ineligible_ck CHECK ((eligible OR (share = (0)::numeric))),
    CONSTRAINT pool_day_shares_key_ck CHECK (((share > (0)::numeric) = (reward_key IS NOT NULL))),
    CONSTRAINT pool_day_shares_share_check CHECK ((share >= (0)::numeric))
);

CREATE TABLE campaigns.pool_days (
    campaign_id text NOT NULL,
    day integer NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    slice numeric(38,18) NOT NULL,
    total_activity numeric(38,18) NOT NULL,
    shares_total numeric(38,18) NOT NULL,
    remainder numeric(38,18) NOT NULL,
    settled_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pool_days_day_check CHECK ((day > 0)),
    CONSTRAINT pool_days_remainder_check CHECK ((remainder >= (0)::numeric)),
    CONSTRAINT pool_days_shares_total_check CHECK ((shares_total >= (0)::numeric)),
    CONSTRAINT pool_days_slice_check CHECK ((slice >= (0)::numeric)),
    CONSTRAINT pool_days_sum_ck CHECK (((shares_total + remainder) = slice)),
    CONSTRAINT pool_days_total_activity_check CHECK ((total_activity >= (0)::numeric))
);

CREATE TABLE campaigns.pot_fundings (
    reference text NOT NULL,
    source_module text NOT NULL,
    asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    state text DEFAULT 'requested'::text NOT NULL,
    reason text,
    requested_by text NOT NULL,
    approved_by text,
    ledger_tx_id text,
    attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pot_fundings_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT pot_fundings_approved_ck CHECK (((state = 'requested'::text) OR (approved_by IS NOT NULL))),
    CONSTRAINT pot_fundings_module_ck CHECK ((source_module = ANY (ARRAY['trade'::text, 'builder'::text]))),
    CONSTRAINT pot_fundings_posted_ck CHECK (((state = 'posted'::text) = (ledger_tx_id IS NOT NULL))),
    CONSTRAINT pot_fundings_second_person_ck CHECK (((approved_by IS NULL) OR (approved_by <> requested_by))),
    CONSTRAINT pot_fundings_state_ck CHECK ((state = ANY (ARRAY['requested'::text, 'posting'::text, 'posted'::text, 'refused'::text, 'unknown'::text])))
);

CREATE TABLE campaigns.redemption_attempts (
    id bigint NOT NULL,
    reward_key text NOT NULL,
    outcome text NOT NULL,
    reason text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT redemption_attempts_outcome_ck CHECK ((outcome = ANY (ARRAY['held'::text, 'released'::text, 'qualified'::text, 'owed'::text, 'paid'::text, 'posted'::text, 'locked'::text, 'unlocked'::text, 'refused'::text, 'unknown'::text, 'withheld'::text, 'forfeited'::text, 'cancelled'::text])))
);

CREATE SEQUENCE campaigns.redemption_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE campaigns.redemption_attempts_id_seq OWNED BY campaigns.redemption_attempts.id;

CREATE TABLE campaigns.referral_events (
    invitee_id text NOT NULL,
    kind text NOT NULL,
    event_id text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    asset text,
    amount numeric(38,18),
    tier text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referral_events_kind_ck CHECK ((kind = ANY (ARRAY['verified'::text, 'deposit'::text, 'fill'::text])))
);

CREATE TABLE campaigns.referral_invitees (
    invitee_id text NOT NULL,
    referrer_id text NOT NULL,
    attached_at timestamp with time zone NOT NULL,
    campaign_id text,
    revision integer,
    terms jsonb,
    qualified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referral_invitees_terms_ck CHECK (((campaign_id IS NULL) = (terms IS NULL)))
);

CREATE TABLE campaigns.reward_payments (
    reward_key text NOT NULL,
    from_place text NOT NULL,
    to_wallet text NOT NULL,
    asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    units numeric(78,0) NOT NULL,
    from_block numeric(78,0) NOT NULL,
    sent_at timestamp with time zone NOT NULL,
    chain_tx text,
    state text DEFAULT 'sending'::text NOT NULL,
    paid_tx_id text,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reward_payments_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT reward_payments_booked_ck CHECK (((state <> 'booked'::text) OR ((chain_tx IS NOT NULL) AND (paid_tx_id IS NOT NULL)))),
    CONSTRAINT reward_payments_sent_ck CHECK (((state <> 'sent'::text) OR (chain_tx IS NOT NULL))),
    CONSTRAINT reward_payments_state_check CHECK ((state = ANY (ARRAY['sending'::text, 'sent'::text, 'booked'::text, 'failed'::text]))),
    CONSTRAINT reward_payments_to_wallet_check CHECK ((to_wallet ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT reward_payments_units_check CHECK ((units > (0)::numeric))
);

CREATE TABLE campaigns.risk_actions (
    id bigint NOT NULL,
    account_id text NOT NULL,
    action text NOT NULL,
    reward_key text,
    amount numeric(38,18),
    actor text NOT NULL,
    reason text,
    ledger_tx_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT risk_actions_action_check CHECK ((action = ANY (ARRAY['withhold'::text, 'revoke'::text, 'cancel'::text, 'record_paid'::text, 'appeal'::text, 'appeal_decided'::text])))
);

CREATE SEQUENCE campaigns.risk_actions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE campaigns.risk_actions_id_seq OWNED BY campaigns.risk_actions.id;

CREATE TABLE campaigns.risk_appeals (
    account_id text NOT NULL,
    text text NOT NULL,
    filed_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by text,
    outcome text,
    decision_reason text,
    decided_at timestamp with time zone,
    CONSTRAINT risk_appeals_decided_ck CHECK ((((decided_by IS NULL) = (outcome IS NULL)) AND ((decided_by IS NULL) = (decided_at IS NULL)))),
    CONSTRAINT risk_appeals_outcome_check CHECK ((outcome = ANY (ARRAY['upheld'::text, 'overturned'::text])))
);

CREATE TABLE campaigns.risk_cases (
    account_id text NOT NULL,
    flagged boolean DEFAULT false NOT NULL,
    revoked_by text,
    revoked_at timestamp with time zone,
    revoke_reason text,
    appeal_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT risk_cases_account_id_check CHECK ((account_id ~ '^[0-9a-f-]{36}$'::text)),
    CONSTRAINT risk_cases_revoked_ck CHECK ((((revoked_at IS NULL) = (revoked_by IS NULL)) AND ((revoked_at IS NULL) = (appeal_until IS NULL))))
);

CREATE TABLE campaigns.risk_reclaims (
    reward_key text NOT NULL,
    account_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    state text DEFAULT 'posting'::text NOT NULL,
    ledger_tx_id text,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT risk_reclaims_account_id_check CHECK ((account_id ~ '^[0-9a-f-]{36}$'::text)),
    CONSTRAINT risk_reclaims_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT risk_reclaims_posted_ck CHECK (((state = 'posted'::text) = (ledger_tx_id IS NOT NULL))),
    CONSTRAINT risk_reclaims_state_check CHECK ((state = ANY (ARRAY['posting'::text, 'posted'::text, 'refused'::text])))
);

CREATE TABLE campaigns.risk_signals (
    kind text NOT NULL,
    subject text NOT NULL,
    account_id text NOT NULL,
    note text,
    recorded_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT risk_signals_account_id_check CHECK ((account_id ~ '^[0-9a-f-]{36}$'::text)),
    CONSTRAINT risk_signals_kind_check CHECK ((kind = ANY (ARRAY['duplicate_account'::text, 'device'::text, 'anti_churn'::text]))),
    CONSTRAINT risk_signals_subject_check CHECK ((subject ~ '^[A-Za-z0-9_.:-]{3,128}$'::text))
);

CREATE TABLE campaigns.rule_library (
    name text NOT NULL,
    revision integer NOT NULL,
    tree jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rule_library_revision_ck CHECK ((revision > 0))
);

CREATE TABLE campaigns.seasons (
    id text NOT NULL,
    name text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by text NOT NULL,
    published_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT seasons_publish_ck CHECK ((((status = 'draft'::text) AND (published_by IS NULL) AND (published_at IS NULL)) OR ((status = 'published'::text) AND (published_by IS NOT NULL) AND (published_at IS NOT NULL) AND (published_by <> created_by)))),
    CONSTRAINT seasons_status_ck CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT seasons_window_ck CHECK ((ends_at > starts_at))
);

CREATE TABLE campaigns.task_completions (
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    completed_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE campaigns.task_progress (
    campaign_id text NOT NULL,
    account_id text NOT NULL,
    step_index smallint NOT NULL,
    event_id text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT task_progress_step_ck CHECK (((step_index >= 0) AND (step_index < 10)))
);

CREATE TABLE campaigns.voucher_attempts (
    id bigint NOT NULL,
    account_id text NOT NULL,
    source text,
    at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE campaigns.voucher_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE campaigns.voucher_attempts_id_seq OWNED BY campaigns.voucher_attempts.id;

CREATE TABLE campaigns.vouchers (
    id text NOT NULL,
    campaign_id text NOT NULL,
    code text,
    issue_key text NOT NULL,
    revision integer NOT NULL,
    face_asset text NOT NULL,
    face_amount numeric(38,18) NOT NULL,
    state text DEFAULT 'published'::text NOT NULL,
    issued_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    claim_by timestamp with time zone,
    use_by timestamp with time zone,
    claimed_by text,
    claimed_at timestamp with time zone,
    expired_at timestamp with time zone,
    kind text DEFAULT 'cash'::text NOT NULL,
    fee_discount_bps integer,
    code_hash text NOT NULL,
    code_last4 text NOT NULL,
    batch_id text,
    deactivated_by text,
    deactivated_at timestamp with time zone,
    fee_rebate_bps integer,
    fee_rebate_delay_seconds integer,
    CONSTRAINT vouchers_claimed_ck CHECK (((state = 'deactivated'::text) OR ((state = ANY (ARRAY['claimed'::text, 'partially_used'::text, 'used'::text, 'expired'::text])) = ((claimed_by IS NOT NULL) AND (claimed_at IS NOT NULL))))),
    CONSTRAINT vouchers_code_form_ck CHECK (((code_hash ~ '^[0-9a-f]{64}$'::text) AND (length(code_last4) = 4) AND ((batch_id IS NULL) = (code IS NOT NULL)))),
    CONSTRAINT vouchers_deactivated_ck CHECK (((state = 'deactivated'::text) = ((deactivated_at IS NOT NULL) AND (deactivated_by IS NOT NULL)))),
    CONSTRAINT vouchers_expired_ck CHECK (((state = 'expired'::text) = (expired_at IS NOT NULL))),
    CONSTRAINT vouchers_face_ck CHECK ((face_amount > (0)::numeric)),
    CONSTRAINT vouchers_kind_ck CHECK ((((kind = 'cash'::text) AND (fee_discount_bps IS NULL) AND (fee_rebate_bps IS NULL) AND (fee_rebate_delay_seconds IS NULL)) OR ((kind = 'fee_saver'::text) AND ((fee_discount_bps >= 1) AND (fee_discount_bps <= 10000)) AND (face_asset = 'ORDERS'::text) AND (face_amount = trunc(face_amount)) AND (fee_rebate_bps IS NULL) AND (fee_rebate_delay_seconds IS NULL)) OR ((kind = 'fee_rebate'::text) AND (fee_discount_bps IS NULL) AND ((fee_rebate_bps >= 1) AND (fee_rebate_bps <= 10000)) AND ((fee_rebate_delay_seconds >= 0) AND (fee_rebate_delay_seconds <= 31536000)) AND (face_asset <> 'ORDERS'::text)))),
    CONSTRAINT vouchers_state_ck CHECK ((state = ANY (ARRAY['generated'::text, 'published'::text, 'active'::text, 'claimed'::text, 'partially_used'::text, 'used'::text, 'expired'::text, 'forfeited'::text, 'deactivated'::text])))
);

CREATE TABLE campaigns.welcome_accounts (
    account_id text NOT NULL,
    signed_up_at timestamp with time zone NOT NULL,
    campaign_id text,
    event_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE campaigns.welcome_events (
    account_id text NOT NULL,
    event text NOT NULL,
    event_id text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT welcome_events_event_ck CHECK ((event = ANY (ARRAY['identity.verified'::text, 'pay.deposit'::text, 'trade.fill'::text])))
);

ALTER TABLE ONLY campaigns.audit_log ALTER COLUMN id SET DEFAULT nextval('campaigns.audit_log_id_seq'::regclass);

ALTER TABLE ONLY campaigns.redemption_attempts ALTER COLUMN id SET DEFAULT nextval('campaigns.redemption_attempts_id_seq'::regclass);

ALTER TABLE ONLY campaigns.risk_actions ALTER COLUMN id SET DEFAULT nextval('campaigns.risk_actions_id_seq'::regclass);

ALTER TABLE ONLY campaigns.voucher_attempts ALTER COLUMN id SET DEFAULT nextval('campaigns.voucher_attempts_id_seq'::regclass);

ALTER TABLE ONLY campaigns.alert_settings
    ADD CONSTRAINT alert_settings_pkey PRIMARY KEY (kind);

ALTER TABLE ONLY campaigns.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.campaign_changes
    ADD CONSTRAINT campaign_changes_pkey PRIMARY KEY (campaign_id);

ALTER TABLE ONLY campaigns.campaign_revisions
    ADD CONSTRAINT campaign_revisions_pkey PRIMARY KEY (campaign_id, revision);

ALTER TABLE ONLY campaigns.campaigns
    ADD CONSTRAINT campaigns_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.code_batches
    ADD CONSTRAINT code_batches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.code_batches
    ADD CONSTRAINT code_batches_reference_uq UNIQUE (campaign_id, reference);

ALTER TABLE ONLY campaigns.code_publications
    ADD CONSTRAINT code_publications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.code_publications
    ADD CONSTRAINT code_publications_batch_id_key UNIQUE (batch_id);

ALTER TABLE ONLY campaigns.competition_entries
    ADD CONSTRAINT competition_entries_pkey PRIMARY KEY (campaign_id, account_id);

ALTER TABLE ONLY campaigns.competition_entries
    ADD CONSTRAINT competition_entries_one_seat UNIQUE (campaign_id, seat);

ALTER TABLE ONLY campaigns.competition_fills
    ADD CONSTRAINT competition_fills_pkey PRIMARY KEY (campaign_id, venue_id, venue_account, fill_id);

ALTER TABLE ONLY campaigns.competition_milestones
    ADD CONSTRAINT competition_milestones_pkey PRIMARY KEY (campaign_id, account_id, tier);

ALTER TABLE ONLY campaigns.competition_milestones
    ADD CONSTRAINT competition_milestones_reward_key_key UNIQUE (reward_key);

ALTER TABLE ONLY campaigns.competition_settlements
    ADD CONSTRAINT competition_settlements_pkey PRIMARY KEY (campaign_id, period);

ALTER TABLE ONLY campaigns.distribution_runs
    ADD CONSTRAINT distribution_runs_pkey PRIMARY KEY (campaign_id);

ALTER TABLE ONLY campaigns.distribution_standings
    ADD CONSTRAINT distribution_standings_pkey PRIMARY KEY (campaign_id, account_id);

ALTER TABLE ONLY campaigns.draw_chances
    ADD CONSTRAINT draw_chances_pkey PRIMARY KEY (campaign_id, venue_id, venue_account, fill_id);

ALTER TABLE ONLY campaigns.draw_reads
    ADD CONSTRAINT draw_reads_pkey PRIMARY KEY (campaign_id, account_id);

ALTER TABLE ONLY campaigns.draw_seeds
    ADD CONSTRAINT draw_seeds_pkey PRIMARY KEY (campaign_id);

ALTER TABLE ONLY campaigns.drop_claims
    ADD CONSTRAINT drop_claims_pkey PRIMARY KEY (claim_key);

ALTER TABLE ONLY campaigns.drop_claims
    ADD CONSTRAINT drop_claims_one_per_account UNIQUE (drop_id, account_id);

ALTER TABLE ONLY campaigns.drops
    ADD CONSTRAINT drops_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.eligibility_reviews
    ADD CONSTRAINT eligibility_reviews_pkey PRIMARY KEY (review_key);

ALTER TABLE ONLY campaigns.eligibility_reviews
    ADD CONSTRAINT eligibility_reviews_one_per_account UNIQUE (campaign_id, account_id);

ALTER TABLE ONLY campaigns.export_jobs
    ADD CONSTRAINT export_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.fee_rebate_accruals
    ADD CONSTRAINT fee_rebate_accruals_pkey PRIMARY KEY (account_id, venue_id, venue_account, fill_id);

ALTER TABLE ONLY campaigns.fee_rebate_accruals
    ADD CONSTRAINT fee_rebate_accruals_reward_key_key UNIQUE (reward_key);

ALTER TABLE ONLY campaigns.fee_rebate_accruals
    ADD CONSTRAINT fee_rebate_accruals_sequence_uq UNIQUE (voucher_id, sequence);

ALTER TABLE ONLY campaigns.fee_saver_uses
    ADD CONSTRAINT fee_saver_uses_pkey PRIMARY KEY (account_id, order_key);

ALTER TABLE ONLY campaigns.fee_saver_uses
    ADD CONSTRAINT fee_saver_uses_sequence_uq UNIQUE (voucher_id, sequence);

ALTER TABLE ONLY campaigns.lock_progress
    ADD CONSTRAINT lock_progress_pkey PRIMARY KEY (reward_key, event_id);

ALTER TABLE ONLY campaigns.participations
    ADD CONSTRAINT participations_pkey PRIMARY KEY (participation_key);

ALTER TABLE ONLY campaigns.participations
    ADD CONSTRAINT participations_one_per_account UNIQUE (campaign_id, account_id);

ALTER TABLE ONLY campaigns.pool_day_shares
    ADD CONSTRAINT pool_day_shares_pkey PRIMARY KEY (campaign_id, day, account_id);

ALTER TABLE ONLY campaigns.pool_days
    ADD CONSTRAINT pool_days_pkey PRIMARY KEY (campaign_id, day);

ALTER TABLE ONLY campaigns.pot_fundings
    ADD CONSTRAINT pot_fundings_pkey PRIMARY KEY (reference);

ALTER TABLE ONLY campaigns.redemption_attempts
    ADD CONSTRAINT redemption_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.referral_events
    ADD CONSTRAINT referral_events_pkey PRIMARY KEY (invitee_id, kind, event_id);

ALTER TABLE ONLY campaigns.referral_invitees
    ADD CONSTRAINT referral_invitees_pkey PRIMARY KEY (invitee_id);

ALTER TABLE ONLY campaigns.reward_intents
    ADD CONSTRAINT reward_intents_pkey PRIMARY KEY (reward_key);

ALTER TABLE ONLY campaigns.reward_intents
    ADD CONSTRAINT reward_intents_one_per_period UNIQUE (campaign_id, account_id, period);

ALTER TABLE ONLY campaigns.reward_payments
    ADD CONSTRAINT reward_payments_pkey PRIMARY KEY (reward_key);

ALTER TABLE ONLY campaigns.reward_payments
    ADD CONSTRAINT reward_payments_chain_tx_key UNIQUE (chain_tx);

ALTER TABLE ONLY campaigns.risk_actions
    ADD CONSTRAINT risk_actions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.risk_appeals
    ADD CONSTRAINT risk_appeals_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY campaigns.risk_cases
    ADD CONSTRAINT risk_cases_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY campaigns.risk_reclaims
    ADD CONSTRAINT risk_reclaims_pkey PRIMARY KEY (reward_key);

ALTER TABLE ONLY campaigns.risk_signals
    ADD CONSTRAINT risk_signals_pkey PRIMARY KEY (kind, subject, account_id);

ALTER TABLE ONLY campaigns.seasons
    ADD CONSTRAINT seasons_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.task_completions
    ADD CONSTRAINT task_completions_pkey PRIMARY KEY (campaign_id, account_id);

ALTER TABLE ONLY campaigns.task_progress
    ADD CONSTRAINT task_progress_pkey PRIMARY KEY (campaign_id, account_id, step_index, event_id);

ALTER TABLE ONLY campaigns.voucher_attempts
    ADD CONSTRAINT voucher_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.vouchers
    ADD CONSTRAINT vouchers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY campaigns.vouchers
    ADD CONSTRAINT vouchers_issue_key_key UNIQUE (issue_key);

ALTER TABLE ONLY campaigns.vouchers
    ADD CONSTRAINT vouchers_code_uq UNIQUE (campaign_id, code);

ALTER TABLE ONLY campaigns.welcome_accounts
    ADD CONSTRAINT welcome_accounts_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY campaigns.welcome_events
    ADD CONSTRAINT welcome_events_pkey PRIMARY KEY (account_id, event);

CREATE UNIQUE INDEX campaigns_name_live_uq ON campaigns.campaigns USING btree (lower(name)) WHERE (state <> 'archived'::text);

CREATE INDEX campaigns_state_idx ON campaigns.campaigns USING btree (state, starts_at);

CREATE INDEX code_publications_campaign_idx ON campaigns.code_publications USING btree (campaign_id, published_at DESC);

CREATE INDEX competition_fills_account_idx ON campaigns.competition_fills USING btree (campaign_id, account_id);

CREATE INDEX draw_chances_account_idx ON campaigns.draw_chances USING btree (campaign_id, account_id);

CREATE INDEX drop_claims_account_idx ON campaigns.drop_claims USING btree (account_id);

CREATE INDEX eligibility_reviews_queue_idx ON campaigns.eligibility_reviews USING btree (state, created_at);

CREATE INDEX export_jobs_key_idx ON campaigns.export_jobs USING btree (export_key, requested_at DESC);

CREATE INDEX export_jobs_campaign_idx ON campaigns.export_jobs USING btree (campaign_id, requested_at DESC);

CREATE INDEX fee_rebate_accruals_voucher_idx ON campaigns.fee_rebate_accruals USING btree (voucher_id, sequence);

CREATE INDEX fee_saver_uses_voucher_idx ON campaigns.fee_saver_uses USING btree (voucher_id, sequence);

CREATE INDEX participations_account_idx ON campaigns.participations USING btree (account_id, created_at DESC);

CREATE INDEX redemption_attempts_key_idx ON campaigns.redemption_attempts USING btree (reward_key, id);

CREATE INDEX referral_invitees_referrer_idx ON campaigns.referral_invitees USING btree (referrer_id, attached_at, invitee_id);

CREATE INDEX reward_intents_open_idx ON campaigns.reward_intents USING btree (state, last_attempt_at) WHERE (state = ANY (ARRAY['qualified'::text, 'posting'::text, 'pending_funding'::text, 'pending_retry'::text, 'unknown'::text]));

CREATE INDEX reward_intents_campaign_idx ON campaigns.reward_intents USING btree (campaign_id, state);

CREATE INDEX reward_intents_held_idx ON campaigns.reward_intents USING btree (hold_until) WHERE (state = 'held'::text);

CREATE INDEX reward_intents_locked_idx ON campaigns.reward_intents USING btree (lock_until) WHERE (state = ANY (ARRAY['locked'::text, 'settling'::text]));

CREATE INDEX reward_intents_account_idx ON campaigns.reward_intents USING btree (campaign_id, account_id, created_at);

CREATE INDEX reward_payments_open_idx ON campaigns.reward_payments USING btree (state) WHERE (state = ANY (ARRAY['sending'::text, 'sent'::text]));

CREATE UNIQUE INDEX risk_actions_once_idx ON campaigns.risk_actions USING btree (action, reward_key) WHERE (reward_key IS NOT NULL);

CREATE INDEX risk_actions_account_idx ON campaigns.risk_actions USING btree (account_id, created_at);

CREATE INDEX risk_signals_account_idx ON campaigns.risk_signals USING btree (account_id);

CREATE UNIQUE INDEX rule_library_name_revision_uq ON campaigns.rule_library USING btree (lower(name), revision);

CREATE INDEX voucher_attempts_account_idx ON campaigns.voucher_attempts USING btree (account_id, at);

CREATE INDEX voucher_attempts_source_idx ON campaigns.voucher_attempts USING btree (source, at) WHERE (source IS NOT NULL);

CREATE INDEX vouchers_campaign_idx ON campaigns.vouchers USING btree (campaign_id, created_at);

CREATE INDEX vouchers_code_idx ON campaigns.vouchers USING btree (code);

CREATE INDEX vouchers_owner_idx ON campaigns.vouchers USING btree (claimed_by, claimed_at) WHERE (claimed_by IS NOT NULL);

CREATE INDEX vouchers_use_by_idx ON campaigns.vouchers USING btree (use_by) WHERE (state = ANY (ARRAY['claimed'::text, 'partially_used'::text, 'used'::text]));

CREATE UNIQUE INDEX vouchers_code_hash_uq ON campaigns.vouchers USING btree (code_hash);

CREATE INDEX vouchers_batch_idx ON campaigns.vouchers USING btree (batch_id) WHERE (batch_id IS NOT NULL);

ALTER TABLE ONLY campaigns.drops
    ADD CONSTRAINT drops_season_id_fkey FOREIGN KEY (season_id) REFERENCES campaigns.seasons(id);

ALTER TABLE ONLY campaigns.drop_claims
    ADD CONSTRAINT drop_claims_drop_id_fkey FOREIGN KEY (drop_id) REFERENCES campaigns.drops(id);

ALTER TABLE ONLY campaigns.participations
    ADD CONSTRAINT participations_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.eligibility_reviews
    ADD CONSTRAINT eligibility_reviews_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.task_progress
    ADD CONSTRAINT task_progress_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.task_completions
    ADD CONSTRAINT task_completions_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.reward_intents
    ADD CONSTRAINT reward_intents_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.redemption_attempts
    ADD CONSTRAINT redemption_attempts_reward_key_fkey FOREIGN KEY (reward_key) REFERENCES campaigns.reward_intents(reward_key);

ALTER TABLE ONLY campaigns.lock_progress
    ADD CONSTRAINT lock_progress_reward_key_fkey FOREIGN KEY (reward_key) REFERENCES campaigns.reward_intents(reward_key);

ALTER TABLE ONLY campaigns.campaign_changes
    ADD CONSTRAINT campaign_changes_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.campaign_revisions
    ADD CONSTRAINT campaign_revisions_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.vouchers
    ADD CONSTRAINT vouchers_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.vouchers
    ADD CONSTRAINT vouchers_revision_fk FOREIGN KEY (campaign_id, revision) REFERENCES campaigns.campaign_revisions(campaign_id, revision);

ALTER TABLE ONLY campaigns.welcome_accounts
    ADD CONSTRAINT welcome_accounts_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.fee_saver_uses
    ADD CONSTRAINT fee_saver_uses_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES campaigns.vouchers(id);

ALTER TABLE ONLY campaigns.code_batches
    ADD CONSTRAINT code_batches_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.vouchers
    ADD CONSTRAINT vouchers_batch_fk FOREIGN KEY (batch_id) REFERENCES campaigns.code_batches(id);

ALTER TABLE ONLY campaigns.code_publications
    ADD CONSTRAINT code_publications_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES campaigns.code_batches(id);

ALTER TABLE ONLY campaigns.code_publications
    ADD CONSTRAINT code_publications_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.export_jobs
    ADD CONSTRAINT export_jobs_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.reward_payments
    ADD CONSTRAINT reward_payments_reward_key_fkey FOREIGN KEY (reward_key) REFERENCES campaigns.reward_intents(reward_key);

ALTER TABLE ONLY campaigns.referral_invitees
    ADD CONSTRAINT referral_invitees_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.referral_events
    ADD CONSTRAINT referral_events_invitee_id_fkey FOREIGN KEY (invitee_id) REFERENCES campaigns.referral_invitees(invitee_id);

ALTER TABLE ONLY campaigns.competition_entries
    ADD CONSTRAINT competition_entries_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.competition_fills
    ADD CONSTRAINT competition_fills_campaign_id_account_id_fkey FOREIGN KEY (campaign_id, account_id) REFERENCES campaigns.competition_entries(campaign_id, account_id);

ALTER TABLE ONLY campaigns.competition_milestones
    ADD CONSTRAINT competition_milestones_campaign_id_account_id_fkey FOREIGN KEY (campaign_id, account_id) REFERENCES campaigns.competition_entries(campaign_id, account_id);

ALTER TABLE ONLY campaigns.competition_settlements
    ADD CONSTRAINT competition_settlements_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.draw_seeds
    ADD CONSTRAINT draw_seeds_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.draw_reads
    ADD CONSTRAINT draw_reads_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.draw_chances
    ADD CONSTRAINT draw_chances_campaign_id_account_id_fkey FOREIGN KEY (campaign_id, account_id) REFERENCES campaigns.draw_reads(campaign_id, account_id);

ALTER TABLE ONLY campaigns.distribution_runs
    ADD CONSTRAINT distribution_runs_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.distribution_standings
    ADD CONSTRAINT distribution_standings_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.distribution_runs(campaign_id);

ALTER TABLE ONLY campaigns.pool_days
    ADD CONSTRAINT pool_days_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);

ALTER TABLE ONLY campaigns.pool_day_shares
    ADD CONSTRAINT pool_day_shares_campaign_id_day_fkey FOREIGN KEY (campaign_id, day) REFERENCES campaigns.pool_days(campaign_id, day);

ALTER TABLE ONLY campaigns.risk_appeals
    ADD CONSTRAINT risk_appeals_account_id_fkey FOREIGN KEY (account_id) REFERENCES campaigns.risk_cases(account_id);

ALTER TABLE ONLY campaigns.risk_actions
    ADD CONSTRAINT risk_actions_account_id_fkey FOREIGN KEY (account_id) REFERENCES campaigns.risk_cases(account_id);

ALTER TABLE ONLY campaigns.risk_actions
    ADD CONSTRAINT risk_actions_reward_key_fkey FOREIGN KEY (reward_key) REFERENCES campaigns.reward_intents(reward_key);

ALTER TABLE ONLY campaigns.risk_reclaims
    ADD CONSTRAINT risk_reclaims_reward_key_fkey FOREIGN KEY (reward_key) REFERENCES campaigns.reward_intents(reward_key);

ALTER TABLE ONLY campaigns.fee_rebate_accruals
    ADD CONSTRAINT fee_rebate_accruals_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES campaigns.vouchers(id);

ALTER TABLE ONLY campaigns.fee_rebate_accruals
    ADD CONSTRAINT fee_rebate_accruals_reward_key_fkey FOREIGN KEY (reward_key) REFERENCES campaigns.reward_intents(reward_key);

ALTER TABLE ONLY campaigns.drops
    ADD CONSTRAINT drops_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES campaigns.campaigns(id);
