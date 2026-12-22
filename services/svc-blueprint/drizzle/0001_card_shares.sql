-- svc-blueprint: the whole database as of 2 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TYPE blueprint.blueprint_visibility AS ENUM (
    'private',
    'crew',
    'public'
);

CREATE TYPE blueprint.crew_role AS ENUM (
    'anchor',
    'scout',
    'builder',
    'catalyst'
);

CREATE TYPE blueprint.mentor_match_status AS ENUM (
    'shortlisted',
    'accepted',
    'declined',
    'ended'
);

CREATE TABLE blueprint.blueprints (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    engine_version text NOT NULL,
    profile jsonb NOT NULL,
    card_asset_url text,
    visibility blueprint.blueprint_visibility DEFAULT 'private'::blueprint.blueprint_visibility NOT NULL,
    mentor_available boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT blueprints_profile_no_pii_ck CHECK ((NOT (profile ?| ARRAY['birthData'::text, 'birth_data'::text, 'birthDate'::text, 'birthTime'::text, 'birthPlace'::text, 'responses'::text, 'transcript'::text, 'rawInput'::text]))),
    CONSTRAINT blueprints_profile_shape_ck CHECK (((jsonb_typeof(profile) = 'object'::text) AND (profile ? 'decisionStyle'::text) AND (profile ? 'riskTemperament'::text) AND (profile ? 'energyRhythm'::text) AND (profile ? 'learningMode'::text) AND (profile ? 'crewRole'::text)))
);

CREATE TABLE blueprint.card_opens (
    share_id uuid NOT NULL,
    viewer_user_id uuid NOT NULL,
    first_opened timestamp with time zone DEFAULT now() NOT NULL,
    last_opened timestamp with time zone DEFAULT now() NOT NULL,
    open_count integer DEFAULT 1 NOT NULL,
    CONSTRAINT card_opens_count_chk CHECK ((open_count >= 1))
);

CREATE TABLE blueprint.card_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_user_id uuid NOT NULL,
    size text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT card_shares_size_chk CHECK ((size = ANY (ARRAY['portrait'::text, 'landscape'::text])))
);

CREATE TABLE blueprint.crew_members (
    crew_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role blueprint.crew_role NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE blueprint.crews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    formed_at timestamp with time zone DEFAULT now() NOT NULL,
    season integer DEFAULT 1 NOT NULL,
    xp bigint DEFAULT 0 NOT NULL,
    lobby_id uuid,
    capacity integer DEFAULT 6 NOT NULL,
    CONSTRAINT crews_capacity_positive_ck CHECK ((capacity > 0)),
    CONSTRAINT crews_season_positive_ck CHECK ((season >= 1)),
    CONSTRAINT crews_xp_non_negative_ck CHECK ((xp >= 0))
);

CREATE TABLE blueprint.match_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    candidates jsonb DEFAULT '[]'::jsonb NOT NULL,
    scores jsonb DEFAULT '{}'::jsonb NOT NULL,
    placed_crew_id uuid,
    ts timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT match_runs_candidates_shape_ck CHECK (((jsonb_typeof(candidates) = 'array'::text) AND (jsonb_typeof(scores) = 'object'::text)))
);

CREATE TABLE blueprint.mentor_matches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    student_id uuid NOT NULL,
    mentor_id uuid NOT NULL,
    fit_score integer NOT NULL,
    status blueprint.mentor_match_status DEFAULT 'shortlisted'::blueprint.mentor_match_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mentor_matches_fit_range_ck CHECK (((fit_score >= 0) AND (fit_score <= 10000))),
    CONSTRAINT mentor_matches_not_self_ck CHECK ((student_id <> mentor_id))
);

ALTER TABLE ONLY blueprint.blueprints
    ADD CONSTRAINT blueprints_pkey PRIMARY KEY (id);

ALTER TABLE ONLY blueprint.card_opens
    ADD CONSTRAINT card_opens_pk PRIMARY KEY (share_id, viewer_user_id);

ALTER TABLE ONLY blueprint.card_shares
    ADD CONSTRAINT card_shares_pkey PRIMARY KEY (id);

ALTER TABLE ONLY blueprint.crew_members
    ADD CONSTRAINT crew_members_pkey PRIMARY KEY (crew_id, user_id);

ALTER TABLE ONLY blueprint.crews
    ADD CONSTRAINT crews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY blueprint.match_runs
    ADD CONSTRAINT match_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY blueprint.mentor_matches
    ADD CONSTRAINT mentor_matches_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX blueprints_user_idx ON blueprint.blueprints USING btree (user_id);

CREATE INDEX blueprints_mentor_idx ON blueprint.blueprints USING btree (mentor_available);

CREATE INDEX card_opens_viewer_idx ON blueprint.card_opens USING btree (viewer_user_id);

CREATE UNIQUE INDEX card_shares_owner_size_active_idx ON blueprint.card_shares USING btree (owner_user_id, size) WHERE (revoked_at IS NULL);

CREATE INDEX card_shares_owner_idx ON blueprint.card_shares USING btree (owner_user_id, created_at DESC);

CREATE UNIQUE INDEX crew_members_user_idx ON blueprint.crew_members USING btree (user_id);

CREATE INDEX crew_members_crew_idx ON blueprint.crew_members USING btree (crew_id);

CREATE UNIQUE INDEX crews_name_season_idx ON blueprint.crews USING btree (name, season);

CREATE INDEX crews_season_idx ON blueprint.crews USING btree (season);

CREATE INDEX match_runs_user_idx ON blueprint.match_runs USING btree (user_id, ts);

CREATE UNIQUE INDEX mentor_matches_pair_idx ON blueprint.mentor_matches USING btree (student_id, mentor_id);

CREATE INDEX mentor_matches_student_idx ON blueprint.mentor_matches USING btree (student_id, status);

CREATE INDEX mentor_matches_mentor_idx ON blueprint.mentor_matches USING btree (mentor_id);

ALTER TABLE ONLY blueprint.crew_members
    ADD CONSTRAINT crew_members_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES blueprint.crews(id) ON DELETE CASCADE;

ALTER TABLE ONLY blueprint.match_runs
    ADD CONSTRAINT match_runs_placed_crew_id_fkey FOREIGN KEY (placed_crew_id) REFERENCES blueprint.crews(id) ON DELETE SET NULL;

ALTER TABLE ONLY blueprint.card_opens
    ADD CONSTRAINT card_opens_share_id_fkey FOREIGN KEY (share_id) REFERENCES blueprint.card_shares(id) ON DELETE CASCADE;
