-- svc-tax: the whole database as of 4 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TABLE tax.basis_overrides (
    user_id text NOT NULL,
    lot_id text NOT NULL,
    version integer NOT NULL,
    kind text NOT NULL,
    price_per_unit numeric(38,18),
    acquired_at timestamp with time zone,
    source_note text,
    asset_id text,
    qty numeric(38,18),
    business_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT basis_overrides_kind_ck CHECK ((kind = ANY (ARRAY['override'::text, 'manual'::text, 'tombstone'::text]))),
    CONSTRAINT basis_overrides_shape_ck CHECK ((((kind = 'tombstone'::text) AND (price_per_unit IS NULL) AND (acquired_at IS NULL) AND (source_note IS NULL) AND (asset_id IS NULL) AND (qty IS NULL)) OR ((kind = 'override'::text) AND (price_per_unit IS NOT NULL) AND (acquired_at IS NOT NULL) AND (source_note IS NOT NULL) AND (asset_id IS NULL) AND (qty IS NULL)) OR ((kind = 'manual'::text) AND (price_per_unit IS NOT NULL) AND (acquired_at IS NOT NULL) AND (source_note IS NOT NULL) AND (asset_id IS NOT NULL) AND (qty IS NOT NULL)))),
    CONSTRAINT basis_overrides_version_ck CHECK ((version >= 1))
);

CREATE TABLE tax.lot_picks (
    user_id text NOT NULL,
    sale_tx_id text NOT NULL,
    asset_id text NOT NULL,
    lot_id text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE tax.method_choices (
    user_id text NOT NULL,
    asset_id text NOT NULL,
    method text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT method_choices_method_ck CHECK ((method = ANY (ARRAY['FIFO'::text, 'LIFO'::text, 'HIFO'::text, 'AVERAGE'::text])))
);

CREATE TABLE tax.method_days (
    user_id text NOT NULL,
    day date NOT NULL,
    asset_id text NOT NULL,
    method text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT method_days_method_ck CHECK ((method = ANY (ARRAY['FIFO'::text, 'LIFO'::text, 'HIFO'::text, 'AVERAGE'::text])))
);

CREATE TABLE tax.pnl_settings (
    user_id text NOT NULL,
    include_transfers boolean NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY tax.basis_overrides
    ADD CONSTRAINT basis_overrides_key_uq UNIQUE (business_key);

ALTER TABLE ONLY tax.basis_overrides
    ADD CONSTRAINT basis_overrides_pk PRIMARY KEY (user_id, lot_id, version);

ALTER TABLE ONLY tax.lot_picks
    ADD CONSTRAINT lot_picks_pk PRIMARY KEY (user_id, sale_tx_id, asset_id);

ALTER TABLE ONLY tax.method_choices
    ADD CONSTRAINT method_choices_pk PRIMARY KEY (user_id, asset_id);

ALTER TABLE ONLY tax.method_days
    ADD CONSTRAINT method_days_pk PRIMARY KEY (user_id, day, asset_id);

ALTER TABLE ONLY tax.pnl_settings
    ADD CONSTRAINT pnl_settings_pk PRIMARY KEY (user_id);
