-- svc-mining-pool: the whole database as of 6 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TABLE mining_pool.miner_credentials (
    account_id text NOT NULL,
    secret_hash text NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT miner_credentials_hash_ck CHECK ((secret_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE mining_pool.share_rejections (
    idempotency_key text NOT NULL,
    window_id text NOT NULL,
    miner_id text NOT NULL,
    reason_code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT share_rejections_key_len_ck CHECK (((length(btrim(idempotency_key)) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT share_rejections_miner_nonblank_ck CHECK ((length(btrim(miner_id)) > 0)),
    CONSTRAINT share_rejections_reason_nonblank_ck CHECK ((length(btrim(reason_code)) > 0)),
    CONSTRAINT share_rejections_window_nonblank_ck CHECK ((length(btrim(window_id)) > 0))
);

CREATE TABLE mining_pool.shares (
    share_id text NOT NULL,
    window_id text NOT NULL,
    miner_id text NOT NULL,
    weight numeric(38,0),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    worker_id text,
    pow_nonce text,
    solo boolean DEFAULT false NOT NULL,
    testnet boolean DEFAULT false NOT NULL,
    CONSTRAINT shares_weight_positive_ck CHECK ((weight > (0)::numeric))
);

CREATE TABLE mining_pool.windows (
    window_id text NOT NULL,
    epoch integer,
    asset_id text NOT NULL,
    reward numeric(38,18),
    fee_bps integer,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_at timestamp with time zone,
    CONSTRAINT windows_epoch_nonneg_ck CHECK (((epoch IS NULL) OR (epoch >= 0))),
    CONSTRAINT windows_fee_bps_ck CHECK (((fee_bps >= 0) AND (fee_bps < 10000))),
    CONSTRAINT windows_reward_positive_ck CHECK ((reward > (0)::numeric)),
    CONSTRAINT windows_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text, 'no_credit'::text])))
);

CREATE TABLE mining_pool.workers (
    id text NOT NULL,
    user_id text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    min_difficulty numeric(38,0),
    mode text DEFAULT 'pooled'::text NOT NULL,
    CONSTRAINT workers_id_nonblank_ck CHECK ((length(btrim(id)) > 0)),
    CONSTRAINT workers_min_difficulty_positive_ck CHECK (((min_difficulty IS NULL) OR (min_difficulty > (0)::numeric))),
    CONSTRAINT workers_mode_ck CHECK ((mode = ANY (ARRAY['pooled'::text, 'solo'::text]))),
    CONSTRAINT workers_name_nonblank_ck CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT workers_user_nonblank_ck CHECK ((length(btrim(user_id)) > 0))
);

ALTER TABLE ONLY mining_pool.miner_credentials
    ADD CONSTRAINT miner_credentials_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY mining_pool.share_rejections
    ADD CONSTRAINT share_rejections_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY mining_pool.shares
    ADD CONSTRAINT shares_pkey PRIMARY KEY (share_id);

ALTER TABLE ONLY mining_pool.windows
    ADD CONSTRAINT windows_pkey PRIMARY KEY (window_id);

ALTER TABLE ONLY mining_pool.workers
    ADD CONSTRAINT workers_pkey PRIMARY KEY (id);

CREATE INDEX share_rejections_window_idx ON mining_pool.share_rejections USING btree (window_id, created_at);

CREATE INDEX shares_window_idx ON mining_pool.shares USING btree (window_id);

CREATE UNIQUE INDEX shares_window_worker_nonce_uidx ON mining_pool.shares USING btree (window_id, worker_id, pow_nonce) WHERE (pow_nonce IS NOT NULL);

CREATE INDEX shares_worker_created_idx ON mining_pool.shares USING btree (worker_id, created_at) WHERE (worker_id IS NOT NULL);

CREATE UNIQUE INDEX windows_epoch_asset_uidx ON mining_pool.windows USING btree (epoch, asset_id) WHERE (epoch IS NOT NULL);

CREATE INDEX workers_created_idx ON mining_pool.workers USING btree (created_at DESC, id DESC);

CREATE INDEX workers_user_created_idx ON mining_pool.workers USING btree (user_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX workers_user_name_uidx ON mining_pool.workers USING btree (user_id, name);

ALTER TABLE ONLY mining_pool.shares
    ADD CONSTRAINT shares_window_id_fkey FOREIGN KEY (window_id) REFERENCES mining_pool.windows(window_id);

ALTER TABLE ONLY mining_pool.shares
    ADD CONSTRAINT shares_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES mining_pool.workers(id);
