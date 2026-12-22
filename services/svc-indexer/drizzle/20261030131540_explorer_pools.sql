-- svc-indexer: the whole database as of 6 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TABLE indexer.blocks (
    chain_id integer NOT NULL,
    hash text NOT NULL,
    parent_hash text NOT NULL,
    height bigint NOT NULL,
    status text DEFAULT 'canonical'::text NOT NULL,
    block_time timestamp with time zone NOT NULL,
    observed_at timestamp with time zone DEFAULT now() NOT NULL,
    event_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT blocks_hash_ck CHECK ((hash ~ '^0x[0-9a-f]{64}$'::text)),
    CONSTRAINT blocks_height_ck CHECK ((height >= 0)),
    CONSTRAINT blocks_parent_hash_ck CHECK ((parent_hash ~ '^0x[0-9a-f]{64}$'::text)),
    CONSTRAINT blocks_status_ck CHECK ((status = ANY (ARRAY['canonical'::text, 'orphaned'::text])))
);

CREATE TABLE indexer.book_levels (
    chain_id integer NOT NULL,
    market text NOT NULL,
    side text NOT NULL,
    price numeric(38,18) NOT NULL,
    block_height bigint NOT NULL,
    block_hash text NOT NULL,
    quantity numeric(38,18) NOT NULL,
    CONSTRAINT book_levels_price_ck CHECK ((price > (0)::numeric)),
    CONSTRAINT book_levels_quantity_ck CHECK ((quantity >= (0)::numeric)),
    CONSTRAINT book_levels_side_ck CHECK ((side = ANY (ARRAY['bid'::text, 'ask'::text])))
);

CREATE TABLE indexer.explorer_block_facts (
    chain_id integer NOT NULL,
    hash text NOT NULL,
    gas_consumed numeric(78,0) NOT NULL,
    gas_limit numeric(78,0) NOT NULL,
    base_fee_per_gas numeric(78,0),
    miner text NOT NULL,
    tx_count integer NOT NULL,
    size integer NOT NULL,
    CONSTRAINT explorer_block_facts_counts_ck CHECK (((tx_count >= 0) AND (size >= 0))),
    CONSTRAINT explorer_block_facts_gas_ck CHECK (((gas_consumed >= (0)::numeric) AND (gas_limit >= (0)::numeric))),
    CONSTRAINT explorer_block_facts_miner_ck CHECK ((miner ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE indexer.explorer_block_traces (
    chain_id integer NOT NULL,
    block_hash text NOT NULL,
    traced boolean NOT NULL,
    reason text,
    CONSTRAINT explorer_block_traces_reason_ck CHECK (((traced AND (reason IS NULL)) OR ((NOT traced) AND (reason ~ '^indexer\.[a-z_]+$'::text))))
);

CREATE TABLE indexer.explorer_internal_txs (
    chain_id integer NOT NULL,
    tx_hash text NOT NULL,
    path text NOT NULL,
    kind text NOT NULL,
    from_address text NOT NULL,
    to_address text NOT NULL,
    value_wei numeric(78,0) NOT NULL,
    CONSTRAINT explorer_internal_txs_from_ck CHECK ((from_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT explorer_internal_txs_kind_ck CHECK ((kind = ANY (ARRAY['call'::text, 'create'::text, 'selfdestruct'::text]))),
    CONSTRAINT explorer_internal_txs_path_ck CHECK ((path ~ '^(0|[1-9][0-9]{0,5})(\.(0|[1-9][0-9]{0,5}))*$'::text)),
    CONSTRAINT explorer_internal_txs_to_ck CHECK ((to_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT explorer_internal_txs_value_ck CHECK ((value_wei > (0)::numeric))
);

CREATE TABLE indexer.explorer_pools (
    chain_id integer NOT NULL,
    tx_hash text NOT NULL,
    log_index integer NOT NULL,
    factory text NOT NULL,
    pool text NOT NULL,
    token0 text NOT NULL,
    token1 text NOT NULL,
    fee_bps integer NOT NULL,
    CONSTRAINT explorer_pools_address_ck CHECK (((factory ~ '^0x[0-9a-f]{40}$'::text) AND (pool ~ '^0x[0-9a-f]{40}$'::text) AND (token0 ~ '^0x[0-9a-f]{40}$'::text) AND (token1 ~ '^0x[0-9a-f]{40}$'::text))),
    CONSTRAINT explorer_pools_fee_ck CHECK (((fee_bps >= 0) AND (fee_bps <= 65535)))
);

CREATE TABLE indexer.explorer_swaps (
    chain_id integer NOT NULL,
    tx_hash text NOT NULL,
    log_index integer NOT NULL,
    pool text NOT NULL,
    sender text NOT NULL,
    recipient text NOT NULL,
    amount0_in numeric(78,0) NOT NULL,
    amount1_in numeric(78,0) NOT NULL,
    amount0_out numeric(78,0) NOT NULL,
    amount1_out numeric(78,0) NOT NULL,
    height bigint NOT NULL,
    tx_index integer NOT NULL,
    block_time timestamp with time zone NOT NULL,
    CONSTRAINT explorer_swaps_address_ck CHECK (((pool ~ '^0x[0-9a-f]{40}$'::text) AND (sender ~ '^0x[0-9a-f]{40}$'::text) AND (recipient ~ '^0x[0-9a-f]{40}$'::text)))
);

CREATE TABLE indexer.explorer_syncs (
    chain_id integer NOT NULL,
    tx_hash text NOT NULL,
    log_index integer NOT NULL,
    pool text NOT NULL,
    reserve0 numeric(78,0) NOT NULL,
    reserve1 numeric(78,0) NOT NULL,
    height bigint NOT NULL,
    tx_index integer NOT NULL,
    block_time timestamp with time zone NOT NULL,
    CONSTRAINT explorer_syncs_pool_ck CHECK ((pool ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE indexer.explorer_tokens (
    chain_id integer NOT NULL,
    address text NOT NULL,
    symbol text,
    name text,
    decimals integer,
    read_at_height bigint NOT NULL,
    CONSTRAINT explorer_tokens_address_ck CHECK ((address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT explorer_tokens_decimals_ck CHECK (((decimals IS NULL) OR ((decimals >= 0) AND (decimals <= 255))))
);

CREATE TABLE indexer.explorer_transfers (
    chain_id integer NOT NULL,
    tx_hash text NOT NULL,
    log_index integer NOT NULL,
    token text NOT NULL,
    from_address text NOT NULL,
    to_address text NOT NULL,
    amount numeric(78,0) NOT NULL,
    CONSTRAINT explorer_transfers_amount_ck CHECK ((amount >= (0)::numeric)),
    CONSTRAINT explorer_transfers_from_ck CHECK ((from_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT explorer_transfers_to_ck CHECK ((to_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT explorer_transfers_token_ck CHECK ((token ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE indexer.explorer_tx_logs (
    chain_id integer NOT NULL,
    tx_hash text NOT NULL,
    log_index integer NOT NULL,
    address text NOT NULL,
    topics text NOT NULL,
    data text NOT NULL,
    CONSTRAINT explorer_tx_logs_address_ck CHECK ((address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT explorer_tx_logs_index_ck CHECK ((log_index >= 0))
);

CREATE TABLE indexer.explorer_tx_seen (
    chain_id integer NOT NULL,
    hash text NOT NULL,
    first_seen_at timestamp with time zone NOT NULL,
    CONSTRAINT explorer_tx_seen_hash_ck CHECK ((hash ~ '^0x[0-9a-f]{64}$'::text))
);

CREATE TABLE indexer.explorer_txs (
    chain_id integer NOT NULL,
    hash text NOT NULL,
    block_hash text NOT NULL,
    tx_index integer NOT NULL,
    from_address text NOT NULL,
    to_address text,
    value_wei numeric(78,0) NOT NULL,
    nonce integer NOT NULL,
    gas_limit numeric(78,0) NOT NULL,
    gas_price_wei numeric(78,0),
    gas_consumed numeric(78,0),
    receipt_status text NOT NULL,
    revert_reason text,
    input_data text NOT NULL,
    created_contract text,
    CONSTRAINT explorer_txs_created_ck CHECK (((created_contract IS NULL) OR (created_contract ~ '^0x[0-9a-f]{40}$'::text))),
    CONSTRAINT explorer_txs_from_ck CHECK ((from_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT explorer_txs_hash_ck CHECK ((hash ~ '^0x[0-9a-f]{64}$'::text)),
    CONSTRAINT explorer_txs_nonneg_ck CHECK (((tx_index >= 0) AND (nonce >= 0) AND (value_wei >= (0)::numeric) AND (gas_limit >= (0)::numeric))),
    CONSTRAINT explorer_txs_status_ck CHECK ((receipt_status = ANY (ARRAY['success'::text, 'failed'::text]))),
    CONSTRAINT explorer_txs_success_reason_ck CHECK (((receipt_status <> 'success'::text) OR (revert_reason IS NULL))),
    CONSTRAINT explorer_txs_to_ck CHECK (((to_address IS NULL) OR (to_address ~ '^0x[0-9a-f]{40}$'::text)))
);

CREATE TABLE indexer.fills (
    chain_id integer NOT NULL,
    block_hash text NOT NULL,
    log_index integer NOT NULL,
    block_height bigint NOT NULL,
    market text NOT NULL,
    price numeric(38,18) NOT NULL,
    quantity numeric(38,18) NOT NULL,
    taker_side text NOT NULL,
    maker text NOT NULL,
    taker text NOT NULL,
    block_time timestamp with time zone NOT NULL,
    CONSTRAINT fills_maker_ck CHECK ((maker ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT fills_price_ck CHECK ((price > (0)::numeric)),
    CONSTRAINT fills_quantity_ck CHECK ((quantity > (0)::numeric)),
    CONSTRAINT fills_taker_ck CHECK ((taker ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT fills_taker_side_ck CHECK ((taker_side = ANY (ARRAY['buy'::text, 'sell'::text])))
);

CREATE TABLE indexer.positions (
    chain_id integer NOT NULL,
    market text NOT NULL,
    account text NOT NULL,
    block_height bigint NOT NULL,
    block_hash text NOT NULL,
    size numeric(38,18) NOT NULL,
    entry_price numeric(38,18) NOT NULL,
    CONSTRAINT positions_account_ck CHECK ((account ~ '^0x[0-9a-fA-F]{40}$'::text)),
    CONSTRAINT positions_entry_price_ck CHECK ((entry_price >= (0)::numeric))
);

ALTER TABLE ONLY indexer.blocks
    ADD CONSTRAINT blocks_pkey PRIMARY KEY (chain_id, hash);

ALTER TABLE ONLY indexer.book_levels
    ADD CONSTRAINT book_levels_pkey PRIMARY KEY (chain_id, market, side, price, block_height);

ALTER TABLE ONLY indexer.explorer_block_facts
    ADD CONSTRAINT explorer_block_facts_pkey PRIMARY KEY (chain_id, hash);

ALTER TABLE ONLY indexer.explorer_block_traces
    ADD CONSTRAINT explorer_block_traces_pkey PRIMARY KEY (chain_id, block_hash);

ALTER TABLE ONLY indexer.explorer_internal_txs
    ADD CONSTRAINT explorer_internal_txs_pkey PRIMARY KEY (chain_id, tx_hash, path);

ALTER TABLE ONLY indexer.explorer_pools
    ADD CONSTRAINT explorer_pools_pkey PRIMARY KEY (chain_id, tx_hash, log_index);

ALTER TABLE ONLY indexer.explorer_swaps
    ADD CONSTRAINT explorer_swaps_pkey PRIMARY KEY (chain_id, tx_hash, log_index);

ALTER TABLE ONLY indexer.explorer_syncs
    ADD CONSTRAINT explorer_syncs_pkey PRIMARY KEY (chain_id, tx_hash, log_index);

ALTER TABLE ONLY indexer.explorer_tokens
    ADD CONSTRAINT explorer_tokens_pkey PRIMARY KEY (chain_id, address);

ALTER TABLE ONLY indexer.explorer_transfers
    ADD CONSTRAINT explorer_transfers_pkey PRIMARY KEY (chain_id, tx_hash, log_index);

ALTER TABLE ONLY indexer.explorer_tx_logs
    ADD CONSTRAINT explorer_tx_logs_pkey PRIMARY KEY (chain_id, tx_hash, log_index);

ALTER TABLE ONLY indexer.explorer_tx_seen
    ADD CONSTRAINT explorer_tx_seen_pkey PRIMARY KEY (chain_id, hash);

ALTER TABLE ONLY indexer.explorer_txs
    ADD CONSTRAINT explorer_txs_index_uq UNIQUE (chain_id, block_hash, tx_index);

ALTER TABLE ONLY indexer.explorer_txs
    ADD CONSTRAINT explorer_txs_pkey PRIMARY KEY (chain_id, hash);

ALTER TABLE ONLY indexer.fills
    ADD CONSTRAINT fills_pkey PRIMARY KEY (chain_id, block_hash, log_index);

ALTER TABLE ONLY indexer.positions
    ADD CONSTRAINT positions_pkey PRIMARY KEY (chain_id, market, account, block_height);

CREATE UNIQUE INDEX blocks_canonical_height_idx ON indexer.blocks USING btree (chain_id, height) WHERE (status = 'canonical'::text);

CREATE INDEX blocks_height_idx ON indexer.blocks USING btree (chain_id, height DESC);

CREATE INDEX book_levels_current_idx ON indexer.book_levels USING btree (chain_id, market, side, price, block_height DESC);

CREATE INDEX book_levels_height_idx ON indexer.book_levels USING btree (chain_id, block_height);

CREATE INDEX explorer_block_traces_gaps ON indexer.explorer_block_traces USING btree (chain_id) WHERE (NOT traced);

CREATE INDEX explorer_internal_txs_from ON indexer.explorer_internal_txs USING btree (chain_id, from_address);

CREATE INDEX explorer_internal_txs_to ON indexer.explorer_internal_txs USING btree (chain_id, to_address);

CREATE INDEX explorer_pools_factory ON indexer.explorer_pools USING btree (chain_id, factory);

CREATE INDEX explorer_pools_pool ON indexer.explorer_pools USING btree (chain_id, pool);

CREATE INDEX explorer_swaps_pool_order ON indexer.explorer_swaps USING btree (chain_id, pool, height DESC, tx_index DESC, log_index DESC);

CREATE INDEX explorer_swaps_pool_time ON indexer.explorer_swaps USING btree (chain_id, pool, block_time);

CREATE INDEX explorer_syncs_pool_order ON indexer.explorer_syncs USING btree (chain_id, pool, height DESC, tx_index DESC, log_index DESC);

CREATE INDEX explorer_syncs_pool_time ON indexer.explorer_syncs USING btree (chain_id, pool, block_time);

CREATE INDEX explorer_tokens_symbol ON indexer.explorer_tokens USING btree (chain_id, lower(symbol));

CREATE INDEX explorer_transfers_from ON indexer.explorer_transfers USING btree (chain_id, from_address);

CREATE INDEX explorer_transfers_to ON indexer.explorer_transfers USING btree (chain_id, to_address);

CREATE INDEX explorer_transfers_token ON indexer.explorer_transfers USING btree (chain_id, token);

CREATE INDEX explorer_txs_recipient ON indexer.explorer_txs USING btree (chain_id, to_address);

CREATE INDEX explorer_txs_sender_nonce ON indexer.explorer_txs USING btree (chain_id, from_address, nonce);

CREATE INDEX fills_height_idx ON indexer.fills USING btree (chain_id, block_height);

CREATE INDEX fills_maker_idx ON indexer.fills USING btree (chain_id, maker, block_height DESC);

CREATE INDEX fills_market_idx ON indexer.fills USING btree (chain_id, market, block_height DESC, log_index DESC);

CREATE INDEX fills_taker_idx ON indexer.fills USING btree (chain_id, taker, block_height DESC);

CREATE INDEX positions_account_idx ON indexer.positions USING btree (chain_id, account, block_height DESC);

CREATE INDEX positions_current_idx ON indexer.positions USING btree (chain_id, market, account, block_height DESC);

CREATE INDEX positions_height_idx ON indexer.positions USING btree (chain_id, block_height);

ALTER TABLE ONLY indexer.explorer_block_facts
    ADD CONSTRAINT explorer_block_facts_block_fk FOREIGN KEY (chain_id, hash) REFERENCES indexer.blocks(chain_id, hash) ON DELETE CASCADE;

ALTER TABLE ONLY indexer.explorer_block_traces
    ADD CONSTRAINT explorer_block_traces_block_fk FOREIGN KEY (chain_id, block_hash) REFERENCES indexer.blocks(chain_id, hash) ON DELETE CASCADE;

ALTER TABLE ONLY indexer.explorer_internal_txs
    ADD CONSTRAINT explorer_internal_txs_tx_fk FOREIGN KEY (chain_id, tx_hash) REFERENCES indexer.explorer_txs(chain_id, hash) ON DELETE CASCADE;

ALTER TABLE ONLY indexer.explorer_pools
    ADD CONSTRAINT explorer_pools_log_fk FOREIGN KEY (chain_id, tx_hash, log_index) REFERENCES indexer.explorer_tx_logs(chain_id, tx_hash, log_index) ON DELETE CASCADE;

ALTER TABLE ONLY indexer.explorer_swaps
    ADD CONSTRAINT explorer_swaps_log_fk FOREIGN KEY (chain_id, tx_hash, log_index) REFERENCES indexer.explorer_tx_logs(chain_id, tx_hash, log_index) ON DELETE CASCADE;

ALTER TABLE ONLY indexer.explorer_syncs
    ADD CONSTRAINT explorer_syncs_log_fk FOREIGN KEY (chain_id, tx_hash, log_index) REFERENCES indexer.explorer_tx_logs(chain_id, tx_hash, log_index) ON DELETE CASCADE;

ALTER TABLE ONLY indexer.explorer_transfers
    ADD CONSTRAINT explorer_transfers_log_fk FOREIGN KEY (chain_id, tx_hash, log_index) REFERENCES indexer.explorer_tx_logs(chain_id, tx_hash, log_index) ON DELETE CASCADE;

ALTER TABLE ONLY indexer.explorer_tx_logs
    ADD CONSTRAINT explorer_tx_logs_tx_fk FOREIGN KEY (chain_id, tx_hash) REFERENCES indexer.explorer_txs(chain_id, hash) ON DELETE CASCADE;

ALTER TABLE ONLY indexer.explorer_txs
    ADD CONSTRAINT explorer_txs_block_fk FOREIGN KEY (chain_id, block_hash) REFERENCES indexer.blocks(chain_id, hash) ON DELETE CASCADE;
