-- svc-support: the whole database as of 55 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE FUNCTION support.attachment_settings_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.attachment_settings_log is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.case_file_is_grounded(citations jsonb, grounding jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $_$
  SELECT CASE
    WHEN jsonb_typeof("citations") IS DISTINCT FROM 'array' THEN false
    WHEN jsonb_array_length("citations") < 1 THEN false
    WHEN EXISTS (
      SELECT 1
        FROM jsonb_array_elements("citations") AS c
       WHERE NOT COALESCE(
             jsonb_typeof(c) = 'object'
         AND jsonb_typeof(c -> 'kind') = 'string'
         AND (c ->> 'kind') IN ('kb_article', 'account_state', 'ticket_comment')
         AND jsonb_typeof(c -> 'ref') = 'string'
         AND char_length(c ->> 'ref') BETWEEN 1 AND 200
         AND (c ->> 'ref') ~ '[^[:space:]]'
         AND jsonb_typeof(c -> 'digest') = 'string'
         AND (c ->> 'digest') ~ '^[0-9a-f]{64}$'
         AND jsonb_typeof(c -> 'readAt') = 'string'
         AND (c ->> 'readAt') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$'
       , false)
    ) THEN false
    WHEN NOT COALESCE(
          jsonb_typeof("grounding") = 'object'
      AND (
        (
              jsonb_typeof("grounding" -> 'status') = 'string'
          AND ("grounding" ->> 'status') = 'read'
          AND jsonb_typeof("grounding" -> 'state') = 'object'
          AND jsonb_typeof("grounding" -> 'state' -> 'userId') = 'string'
          AND ("grounding" -> 'state' ->> 'userId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof("grounding" -> 'state' -> 'status') = 'string'
          AND ("grounding" -> 'state' ->> 'status') IN ('active', 'frozen', 'closed')
          AND jsonb_typeof("grounding" -> 'state' -> 'kycTier') = 'string'
          AND ("grounding" -> 'state' ->> 'kycTier') IN ('none', 'basic', 'full', 'institutional')
          AND jsonb_typeof("grounding" -> 'readAt') = 'string'
          AND ("grounding" ->> 'readAt') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$'
        )
        OR (
              jsonb_typeof("grounding" -> 'status') = 'string'
          AND ("grounding" ->> 'status') = 'unread'
          AND jsonb_typeof("grounding" -> 'reason') = 'string'
          AND ("grounding" ->> 'reason') IN ('plane_dark', 'not_attempted')
        )
      )
    , false) THEN false
    ELSE true
  END;
$_$;

CREATE FUNCTION support.case_files_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.case_files is immutable: % refused on id %', TG_OP, OLD."id"
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE FUNCTION support.contact_channel_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.contact_channel_log is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.desk_macro_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.desk_macro_log is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.desk_view_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.desk_view_log is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.help_centre_address_ok(raw text) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    AS $_$
DECLARE
  trimmed text;
  rest text;
  auth text;
  at_pos int;
  userinfo text;
  hostport text;
  host text;
  port text;
  after text;
  endb int;
  colon int;
  stripped text;
BEGIN
  IF raw IS NULL THEN
    RETURN true;
  END IF;
  trimmed := btrim(raw);
  IF char_length(trimmed) < 1 OR char_length(trimmed) > 200 THEN
    RETURN false;
  END IF;
  IF trimmed !~* '^https:' THEN
    RETURN false;
  END IF;
  rest := replace(substring(trimmed from 7), chr(92), '/');
  rest := regexp_replace(rest, '^/+', '');
  auth := substring(rest from '^[^/?#]*');
  IF auth = '' OR auth ~ '[[:space:][:cntrl:]]' THEN
    RETURN false;
  END IF;
  IF position('@' in auth) > 0 THEN
    at_pos := char_length(auth) - position('@' in reverse(auth)) + 1;
    userinfo := substring(auth from 1 for at_pos - 1);
    hostport := substring(auth from at_pos + 1);
    IF userinfo <> '' AND userinfo <> ':' THEN
      RETURN false;
    END IF;
  ELSE
    hostport := auth;
  END IF;
  IF hostport = '' THEN
    RETURN false;
  END IF;
  IF left(hostport, 1) = '[' THEN
    endb := position(']' in hostport);
    IF endb < 3 THEN
      RETURN false;
    END IF;
    host := substring(hostport from 2 for endb - 2);
    after := substring(hostport from endb + 1);
    IF after <> '' AND after !~ '^:[0-9]*$' THEN
      RETURN false;
    END IF;
    port := CASE WHEN left(after, 1) = ':' THEN substring(after from 2) ELSE '' END;
    IF host !~ '^[0-9A-Fa-f:.]+$' THEN
      RETURN false;
    END IF;
    IF position('::' in host) = 0 AND (char_length(host) - char_length(replace(host, ':', ''))) < 2 THEN
      RETURN false;
    END IF;
  ELSIF position(':' in hostport) > 0 THEN
    colon := char_length(hostport) - position(':' in reverse(hostport)) + 1;
    port := substring(hostport from colon + 1);
    host := substring(hostport from 1 for colon - 1);
    IF port !~ '^[0-9]*$' OR position(':' in host) > 0 THEN
      RETURN false;
    END IF;
  ELSE
    host := hostport;
    port := '';
  END IF;
  IF host = '' THEN
    RETURN false;
  END IF;
  IF port <> '' THEN
    IF port !~ '^[0-9]+$' THEN
      RETURN false;
    END IF;
    stripped := regexp_replace(port, '^0+', '');
    IF stripped = '' THEN
      stripped := '0';
    END IF;
    IF char_length(stripped) > 5 OR stripped::integer > 65535 THEN
      RETURN false;
    END IF;
  END IF;
  IF left(hostport, 1) <> '[' THEN
    IF host ~ '[[:space:][:cntrl:]]' OR position(chr(92) in host) > 0 OR translate(host, '#/?@[]^|<>', '') <> host THEN
      RETURN false;
    END IF;
    IF position('%' in regexp_replace(host, '%[0-9A-Fa-f]{2}', '', 'g')) > 0 THEN
      RETURN false;
    END IF;
  END IF;
  RETURN true;
END;
$_$;

CREATE FUNCTION support.help_centre_languages_ok() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
DECLARE
  tag text;
BEGIN
  IF NEW.default_language IS NOT NULL AND NEW.languages IS NOT NULL AND NOT (NEW.default_language = ANY (NEW.languages)) THEN
    RAISE EXCEPTION 'support.help_centre_setting_invalid' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.languages IS NULL THEN
    RETURN NEW;
  END IF;
  IF cardinality(NEW.languages) < 1 OR cardinality(NEW.languages) > 24 THEN
    RAISE EXCEPTION 'support.help_centre_setting_invalid' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(NEW.languages) AS x) <> cardinality(NEW.languages) THEN
    RAISE EXCEPTION 'support.help_centre_setting_invalid' USING ERRCODE = 'check_violation';
  END IF;
  FOREACH tag IN ARRAY NEW.languages LOOP
    IF tag !~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$' THEN
      RAISE EXCEPTION 'support.help_centre_setting_invalid' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$_$;

CREATE FUNCTION support.help_centre_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.help_centre_log is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.help_centre_translation_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.help_centre_translation_log is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.kb_article_versions_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  head_title text;
  head_body text;
  head_revision integer;
BEGIN
  IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'support.kb_article_versions is immutable: % refused on id % version %', TG_OP, OLD."id", OLD."version"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT a."title_key", a."body_key", a."revision"
    INTO head_title, head_body, head_revision
    FROM "support"."kb_articles" AS a
   WHERE a."id" = NEW."id";

  IF FOUND
     AND head_revision = NEW."version"
     AND (head_title IS DISTINCT FROM NEW."title_key" OR head_body IS DISTINCT FROM NEW."body_key") THEN
    RAISE EXCEPTION 'support.kb_article_versions disagrees with kb_articles head for id % version %', NEW."id", NEW."version"
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION support.kb_articles_version_locked() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  version_title text;
  version_body text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW."title_key" IS NOT DISTINCT FROM OLD."title_key"
     AND NEW."body_key" IS NOT DISTINCT FROM OLD."body_key"
     AND NEW."revision" IS NOT DISTINCT FROM OLD."revision" THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW."revision" <= OLD."revision" THEN
    RAISE EXCEPTION 'support.kb_articles title_key or body_key change refused without a revision bump on id %', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT v."title_key", v."body_key"
    INTO version_title, version_body
    FROM "support"."kb_article_versions" AS v
   WHERE v."id" = NEW."id"
     AND v."version" = NEW."revision";

  IF NOT FOUND
     OR version_title IS DISTINCT FROM NEW."title_key"
     OR version_body IS DISTINCT FROM NEW."body_key" THEN
    RAISE EXCEPTION 'support.kb_articles head disagrees with kb_article_versions for id % revision %', NEW."id", NEW."revision"
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END;
$$;

CREATE FUNCTION support.kb_audience_changes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.kb_audience_changes is append-only: % refused', TG_OP USING ERRCODE = 'check_violation';
END;
$$;

CREATE FUNCTION support.kb_library_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.kb_library_log is append-only';
END;
$$;

CREATE FUNCTION support.kb_review_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.kb_review_log is append-only: % refused', TG_OP USING ERRCODE = 'check_violation';
END;
$$;

CREATE FUNCTION support.read_grants_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.request_definition_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.request_definition_log is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.safety_cases_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.sla_policy_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.sla_policy_log is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.survey_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.survey_log is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.ticket_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.ticket_events is append-only: % refused on id %', TG_OP, OLD."id"
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE FUNCTION support.ticket_links_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'support.ticket_links is append-only';
END
$$;

CREATE FUNCTION support.ticket_verification_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION support.tickets_record_rating_request() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."status" = 'resolved' AND OLD."status" IS DISTINCT FROM NEW."status" THEN
    INSERT INTO "support"."rating_requests" ("ticket_id", "user_id", "resolved_at")
    VALUES (NEW."id", NEW."user_id", NEW."updated_at")
    ON CONFLICT ("ticket_id") DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION support.tickets_status_transition() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."status" IS NOT DISTINCT FROM NEW."status" THEN
    RETURN NEW;
  END IF;

  -- Edges mirror services/svc-support/src/lifecycle.ts TICKET_TRANSITIONS.
  IF OLD."status" = 'open' AND NEW."status" IN ('pending', 'on_hold', 'resolved', 'closed') THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'pending' AND NEW."status" IN ('open', 'on_hold', 'resolved', 'closed') THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'on_hold' AND NEW."status" IN ('open', 'pending', 'resolved', 'closed') THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'resolved' AND NEW."status" IN ('open', 'closed') THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'closed' THEN
    RAISE EXCEPTION 'ticket % is closed: closed is terminal (attempted %)', OLD."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  RAISE EXCEPTION 'ticket % illegal status transition % → %', OLD."id", OLD."status", NEW."status"
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TABLE support.attachment_settings (
    singleton boolean DEFAULT true NOT NULL,
    max_bytes integer,
    allowed_types text[],
    max_count integer,
    revision integer DEFAULT 0 NOT NULL,
    updated_by text,
    updated_at timestamp with time zone,
    CONSTRAINT attachment_settings_allowed_types_check CHECK (((allowed_types IS NULL) OR (cardinality(allowed_types) >= 1))),
    CONSTRAINT attachment_settings_max_bytes_check CHECK (((max_bytes IS NULL) OR (max_bytes >= 1))),
    CONSTRAINT attachment_settings_max_count_check CHECK (((max_count IS NULL) OR (max_count >= 1))),
    CONSTRAINT attachment_settings_revision_check CHECK ((revision >= 0)),
    CONSTRAINT attachment_settings_singleton_check CHECK (singleton)
);

CREATE TABLE support.attachment_settings_log (
    key text NOT NULL,
    fingerprint text NOT NULL,
    revision_after integer NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    set_by text NOT NULL,
    reason text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    approved_by text,
    approval_id text,
    CONSTRAINT attachment_settings_log_approval_ck CHECK ((((approved_by IS NULL) AND (approval_id IS NULL)) OR ((approved_by IS NOT NULL) AND (approval_id IS NOT NULL) AND (char_length(approved_by) >= 1) AND (approved_by <> set_by) AND (char_length(approval_id) >= 1)))),
    CONSTRAINT attachment_settings_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT attachment_settings_log_revision_after_check CHECK ((revision_after >= 1))
);

CREATE TABLE support.case_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    escalated_by text NOT NULL,
    reason text NOT NULL,
    citations jsonb NOT NULL,
    grounding jsonb NOT NULL,
    summary text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT case_files_grounded_ck CHECK (support.case_file_is_grounded(citations, grounding)),
    CONSTRAINT case_files_reason_ck CHECK ((reason = ANY (ARRAY['account_state'::text, 'kyc_review'::text, 'money_request'::text, 'technical'::text, 'other'::text]))),
    CONSTRAINT case_files_summary_ck CHECK (((length(summary) >= 1) AND (length(summary) <= 2000)))
);

CREATE TABLE support.chat_enquiries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    source text NOT NULL,
    name text,
    address_sealed text,
    erase_after timestamp with time zone,
    erased_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chat_enquiries_address_ck CHECK (((address_sealed IS NULL) OR (erase_after IS NOT NULL))),
    CONSTRAINT chat_enquiries_source_ck CHECK ((source = 'chat'::text))
);

CREATE TABLE support.chat_guest_rate_windows (
    address_key text NOT NULL,
    window_start bigint NOT NULL,
    opened integer NOT NULL
);

CREATE TABLE support.chat_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    seq integer NOT NULL,
    author_role text NOT NULL,
    author_id text,
    client_message_id text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chat_messages_role_ck CHECK ((author_role = ANY (ARRAY['customer'::text, 'agent'::text])))
);

CREATE TABLE support.chat_rate_windows (
    session_id uuid NOT NULL,
    window_start bigint NOT NULL,
    sent integer NOT NULL
);

CREATE TABLE support.chat_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_key text NOT NULL,
    fingerprint text NOT NULL,
    user_id text,
    access_hash text NOT NULL,
    claim text NOT NULL,
    claim_refusal text,
    status text NOT NULL,
    agent_id text,
    accepted_at timestamp with time zone,
    profile_type text,
    profile_read text NOT NULL,
    ticket_id uuid,
    last_seq integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    closed_by text,
    emailed_at timestamp with time zone,
    CONSTRAINT chat_sessions_active_ck CHECK (((status = 'active'::text) <= (agent_id IS NOT NULL))),
    CONSTRAINT chat_sessions_claim_ck CHECK ((claim = ANY (ARRAY['none'::text, 'verified'::text, 'refused'::text]))),
    CONSTRAINT chat_sessions_closed_ck CHECK (((status = 'closed'::text) = (closed_at IS NOT NULL))),
    CONSTRAINT chat_sessions_profile_ck CHECK (((profile_type IS NULL) OR (profile_type = ANY (ARRAY['individual'::text, 'business'::text])))),
    CONSTRAINT chat_sessions_profile_read_ck CHECK ((profile_read = ANY (ARRAY['read'::text, 'unread'::text, 'guest'::text]))),
    CONSTRAINT chat_sessions_status_ck CHECK ((status = ANY (ARRAY['waiting'::text, 'active'::text, 'closed'::text]))),
    CONSTRAINT chat_sessions_ticket_ck CHECK (((ticket_id IS NULL) OR (status = 'closed'::text)))
);

CREATE TABLE support.comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    author_id text NOT NULL,
    author_role text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    visibility text DEFAULT 'public'::text NOT NULL,
    CONSTRAINT comments_author_role_ck CHECK ((author_role = ANY (ARRAY['user'::text, 'operator'::text]))),
    CONSTRAINT comments_visibility_ck CHECK (((visibility = 'public'::text) OR ((visibility = 'internal'::text) AND (author_role = 'operator'::text))))
);

CREATE TABLE support.contact_channel_log (
    key text NOT NULL,
    fingerprint text NOT NULL,
    revision_after integer NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    set_by text NOT NULL,
    reason text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    approved_by text,
    approval_id text,
    CONSTRAINT contact_channel_log_approval_ck CHECK ((((approved_by IS NULL) AND (approval_id IS NULL)) OR ((approved_by IS NOT NULL) AND (approval_id IS NOT NULL) AND (char_length(approved_by) >= 1) AND (approved_by <> set_by) AND (char_length(approval_id) >= 1)))),
    CONSTRAINT contact_channel_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT contact_channel_log_revision_after_check CHECK ((revision_after >= 1))
);

CREATE TABLE support.contact_channels (
    singleton boolean DEFAULT true NOT NULL,
    email text,
    phone text,
    chat_hours text,
    revision integer DEFAULT 0 NOT NULL,
    updated_by text,
    updated_at timestamp with time zone,
    reply_time text,
    CONSTRAINT contact_channels_chat_hours_check CHECK (((chat_hours IS NULL) OR ((char_length(chat_hours) >= 1) AND (char_length(chat_hours) <= 120)))),
    CONSTRAINT contact_channels_email_check CHECK (((email IS NULL) OR ((char_length(email) >= 3) AND (char_length(email) <= 254)))),
    CONSTRAINT contact_channels_phone_check CHECK (((phone IS NULL) OR ((char_length(phone) >= 5) AND (char_length(phone) <= 32)))),
    CONSTRAINT contact_channels_reply_time_check CHECK (((reply_time IS NULL) OR ((char_length(reply_time) >= 1) AND (char_length(reply_time) <= 80)))),
    CONSTRAINT contact_channels_revision_check CHECK ((revision >= 0)),
    CONSTRAINT contact_channels_singleton_check CHECK (singleton)
);

CREATE TABLE support.desk_commands (
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE support.desk_macro_log (
    macro_id uuid NOT NULL,
    revision integer NOT NULL,
    fingerprint text NOT NULL,
    after jsonb NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    at timestamp with time zone NOT NULL,
    approved_by text,
    approval_id text,
    CONSTRAINT desk_macro_log_approval_ck CHECK ((((approved_by IS NULL) AND (approval_id IS NULL)) OR ((approved_by IS NOT NULL) AND (approval_id IS NOT NULL) AND (char_length(approved_by) >= 1) AND (approved_by <> actor_id) AND (char_length(approval_id) >= 1)))),
    CONSTRAINT desk_macro_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT desk_macro_log_revision_check CHECK ((revision >= 1))
);

CREATE TABLE support.desk_macros (
    id uuid NOT NULL,
    title text NOT NULL,
    shortcode text NOT NULL,
    folder text,
    body text NOT NULL,
    revision integer NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT desk_macros_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 5000))),
    CONSTRAINT desk_macros_folder_check CHECK (((folder IS NULL) OR ((char_length(folder) >= 1) AND (char_length(folder) <= 80)))),
    CONSTRAINT desk_macros_revision_check CHECK ((revision >= 1)),
    CONSTRAINT desk_macros_shortcode_check CHECK ((((char_length(shortcode) >= 1) AND (char_length(shortcode) <= 40)) AND (shortcode !~ '\s'::text))),
    CONSTRAINT desk_macros_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 80)))
);

CREATE TABLE support.desk_view_log (
    key text NOT NULL,
    view_id uuid NOT NULL,
    fingerprint text NOT NULL,
    revision_after integer NOT NULL,
    action text NOT NULL,
    after jsonb NOT NULL,
    set_by text NOT NULL,
    reason text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT desk_view_log_action_check CHECK ((action = ANY (ARRAY['save'::text, 'delete'::text]))),
    CONSTRAINT desk_view_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT desk_view_log_revision_after_check CHECK ((revision_after >= 1))
);

CREATE TABLE support.desk_views (
    id uuid NOT NULL,
    owner_id uuid NOT NULL,
    name text NOT NULL,
    shared boolean NOT NULL,
    filter jsonb NOT NULL,
    sort jsonb,
    layout text,
    favourite boolean NOT NULL,
    revision integer NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT desk_views_layout_check CHECK (((layout IS NULL) OR (layout ~ '^[a-z0-9_-]{1,40}$'::text))),
    CONSTRAINT desk_views_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80))),
    CONSTRAINT desk_views_revision_check CHECK ((revision >= 1))
);

CREATE TABLE support.group_log (
    id bigint NOT NULL,
    group_id uuid NOT NULL,
    action text NOT NULL,
    subject text,
    by text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT group_log_action_check CHECK ((action = ANY (ARRAY['created'::text, 'renamed'::text, 'member_added'::text, 'member_removed'::text, 'ticket_grouped'::text, 'ticket_ungrouped'::text])))
);

CREATE SEQUENCE support.group_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE support.group_log_id_seq OWNED BY support.group_log.id;

CREATE TABLE support.group_members (
    group_id uuid NOT NULL,
    user_id text NOT NULL,
    added_by text NOT NULL,
    added_at timestamp with time zone NOT NULL
);

CREATE TABLE support.group_routing (
    group_id uuid NOT NULL,
    mode text NOT NULL,
    cursor_user_id text,
    revision integer NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT group_routing_mode_check CHECK ((mode = ANY (ARRAY['off'::text, 'round_robin'::text, 'load_balanced'::text]))),
    CONSTRAINT group_routing_revision_check CHECK ((revision >= 1))
);

CREATE TABLE support.groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT groups_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80)))
);

CREATE TABLE support.guest_rate_windows (
    address_hash text NOT NULL,
    window_start bigint NOT NULL,
    attempts integer NOT NULL
);

CREATE TABLE support.guest_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_key text NOT NULL,
    fingerprint text NOT NULL,
    address_hash text NOT NULL,
    address_sealed text,
    category text NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    status text NOT NULL,
    send_ordinal integer DEFAULT 0 NOT NULL,
    delivery_code text,
    token_id text,
    token_hash text,
    token_expires_at timestamp with time zone,
    ticket_id uuid,
    access_id text,
    access_hash text,
    access_expires_at timestamp with time zone,
    erase_after timestamp with time zone NOT NULL,
    erased_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT guest_requests_erased_ck CHECK (((erased_at IS NULL) OR (address_sealed IS NULL))),
    CONSTRAINT guest_requests_status_ck CHECK ((status = ANY (ARRAY['pending_delivery'::text, 'sent'::text, 'delivery_unknown'::text, 'verified'::text]))),
    CONSTRAINT guest_requests_verified_ck CHECK (((status = 'verified'::text) = (ticket_id IS NOT NULL)))
);

CREATE TABLE support.help_centre (
    singleton boolean DEFAULT true NOT NULL,
    name text,
    address text,
    default_language text,
    languages text[],
    setup_mode text,
    published boolean,
    revision integer DEFAULT 0 NOT NULL,
    updated_by text,
    updated_at timestamp with time zone,
    theme text,
    CONSTRAINT help_centre_address_ck CHECK (((address IS NULL) OR support.help_centre_address_ok(address))),
    CONSTRAINT help_centre_default_language_check CHECK (((default_language IS NULL) OR (default_language ~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$'::text))),
    CONSTRAINT help_centre_languages_check CHECK (((languages IS NULL) OR ((cardinality(languages) >= 1) AND (cardinality(languages) <= 24)))),
    CONSTRAINT help_centre_name_check CHECK (((name IS NULL) OR ((char_length(name) >= 1) AND (char_length(name) <= 80)))),
    CONSTRAINT help_centre_revision_check CHECK ((revision >= 0)),
    CONSTRAINT help_centre_setup_mode_check CHECK (((setup_mode IS NULL) OR (setup_mode = ANY (ARRAY['setup'::text, 'live'::text])))),
    CONSTRAINT help_centre_singleton_check CHECK (singleton),
    CONSTRAINT help_centre_theme_ck CHECK (((theme IS NULL) OR (theme = ANY (ARRAY['system'::text, 'light'::text, 'dark'::text]))))
);

CREATE TABLE support.help_centre_log (
    key text NOT NULL,
    fingerprint text NOT NULL,
    revision_after integer NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    set_by text NOT NULL,
    reason text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    approved_by text,
    approval_id text,
    CONSTRAINT help_centre_log_approval_ck CHECK ((((approved_by IS NULL) AND (approval_id IS NULL)) OR ((approved_by IS NOT NULL) AND (approval_id IS NOT NULL) AND (char_length(approved_by) >= 1) AND (approved_by <> set_by) AND (char_length(approval_id) >= 1)))),
    CONSTRAINT help_centre_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT help_centre_log_revision_after_check CHECK ((revision_after >= 1))
);

CREATE TABLE support.help_centre_translation (
    article_id text NOT NULL,
    version integer NOT NULL,
    language text NOT NULL,
    state text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT help_centre_translation_language_check CHECK ((language ~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$'::text)),
    CONSTRAINT help_centre_translation_state_check CHECK ((state = ANY (ARRAY['translated'::text, 'missing'::text]))),
    CONSTRAINT help_centre_translation_version_check CHECK ((version >= 1))
);

CREATE TABLE support.help_centre_translation_log (
    key text NOT NULL,
    article_id text NOT NULL,
    version integer NOT NULL,
    language text NOT NULL,
    state text NOT NULL,
    set_by text NOT NULL,
    reason text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    approved_by text,
    approval_id text,
    CONSTRAINT help_centre_translation_log_approval_ck CHECK ((((approved_by IS NULL) AND (approval_id IS NULL)) OR ((approved_by IS NOT NULL) AND (approval_id IS NOT NULL) AND (char_length(approved_by) >= 1) AND (approved_by <> set_by) AND (char_length(approval_id) >= 1)))),
    CONSTRAINT help_centre_translation_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT help_centre_translation_log_state_check CHECK ((state = ANY (ARRAY['translated'::text, 'missing'::text]))),
    CONSTRAINT help_centre_translation_log_version_check CHECK ((version >= 1))
);

CREATE TABLE support.kb_article_versions (
    id text NOT NULL,
    version integer NOT NULL,
    title_key text NOT NULL,
    body_key text NOT NULL,
    category text,
    tags jsonb,
    audience text DEFAULT 'public'::text NOT NULL,
    title text,
    body text,
    language text,
    section_id text,
    draft boolean DEFAULT false NOT NULL,
    author_id text,
    template_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    source_revision integer,
    CONSTRAINT kb_article_versions_audience_ck CHECK ((audience = ANY (ARRAY['public'::text, 'signed_in'::text, 'staff'::text]))),
    CONSTRAINT kb_article_versions_body_key_ck CHECK ((body_key ~~ 'support.kb.%'::text)),
    CONSTRAINT kb_article_versions_category_len_ck CHECK (((category IS NULL) OR ((char_length(category) >= 1) AND (char_length(category) <= 200)))),
    CONSTRAINT kb_article_versions_draft_author_ck CHECK (((NOT draft) OR (author_id IS NOT NULL))),
    CONSTRAINT kb_article_versions_tags_array_ck CHECK (((tags IS NULL) OR (jsonb_typeof(tags) = 'array'::text))),
    CONSTRAINT kb_article_versions_text_ck CHECK ((((title IS NULL) AND (body IS NULL) AND (language IS NULL)) OR ((title IS NOT NULL) AND (body IS NOT NULL) AND (language IS NOT NULL) AND ((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 200)) AND ((char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 20000)) AND (language ~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$'::text)))),
    CONSTRAINT kb_article_versions_title_key_ck CHECK ((title_key ~~ 'support.kb.%'::text)),
    CONSTRAINT kb_article_versions_version_ck CHECK ((version >= 1))
);

CREATE TABLE support.kb_articles (
    id text NOT NULL,
    title_key text NOT NULL,
    body_key text NOT NULL,
    revision integer NOT NULL,
    published boolean NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_articles_body_key_ck CHECK ((body_key ~~ 'support.kb.%'::text)),
    CONSTRAINT kb_articles_revision_ck CHECK ((revision >= 1)),
    CONSTRAINT kb_articles_title_key_ck CHECK ((title_key ~~ 'support.kb.%'::text))
);

CREATE TABLE support.kb_audience_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    article_id text NOT NULL,
    from_audience text NOT NULL,
    to_audience text NOT NULL,
    from_revision integer NOT NULL,
    to_revision integer NOT NULL,
    actor_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_audience_changes_differ_ck CHECK ((from_audience <> to_audience)),
    CONSTRAINT kb_audience_changes_from_ck CHECK ((from_audience = ANY (ARRAY['public'::text, 'signed_in'::text, 'staff'::text]))),
    CONSTRAINT kb_audience_changes_revision_ck CHECK ((to_revision > from_revision)),
    CONSTRAINT kb_audience_changes_to_ck CHECK ((to_audience = ANY (ARRAY['public'::text, 'signed_in'::text, 'staff'::text])))
);

CREATE TABLE support.kb_categories (
    id text NOT NULL,
    name text NOT NULL,
    "position" integer NOT NULL,
    retired boolean DEFAULT false NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_categories_id_check CHECK ((id ~ '^[a-z0-9][a-z0-9-]{0,63}$'::text)),
    CONSTRAINT kb_categories_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 120))),
    CONSTRAINT kb_categories_position_check CHECK ((("position" >= 0) AND ("position" <= 10000)))
);

CREATE TABLE support.kb_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    article_id text NOT NULL,
    version integer NOT NULL,
    user_id text NOT NULL,
    helpful boolean NOT NULL,
    client_request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    comment text,
    ticket_id uuid,
    CONSTRAINT kb_feedback_comment_len_ck CHECK (((comment IS NULL) OR ((char_length(comment) >= 1) AND (char_length(comment) <= 2000)))),
    CONSTRAINT kb_feedback_request_len_ck CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 200)))
);

CREATE TABLE support.kb_library_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    target_id text NOT NULL,
    before jsonb,
    after jsonb NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_library_log_kind_check CHECK ((kind = ANY (ARRAY['category'::text, 'section'::text]))),
    CONSTRAINT kb_library_log_reason_check CHECK (((char_length(btrim(reason)) >= 1) AND (char_length(btrim(reason)) <= 500)))
);

CREATE TABLE support.kb_review_log (
    id bigint NOT NULL,
    article_id text NOT NULL,
    revision integer NOT NULL,
    action text NOT NULL,
    actor_id text NOT NULL,
    reason text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_review_log_action_ck CHECK ((action = ANY (ARRAY['submit'::text, 'approve'::text, 'send_back'::text, 'publish'::text])))
);

CREATE SEQUENCE support.kb_review_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE support.kb_review_log_id_seq OWNED BY support.kb_review_log.id;

CREATE TABLE support.kb_reviews (
    article_id text NOT NULL,
    revision integer NOT NULL,
    author_id text NOT NULL,
    state text NOT NULL,
    submitted_by text NOT NULL,
    submitted_at timestamp with time zone NOT NULL,
    approved_by text,
    approved_at timestamp with time zone,
    published_by text,
    published_at timestamp with time zone,
    published_revision integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_reviews_approved_ck CHECK (((state <> ALL (ARRAY['approved'::text, 'published'::text])) OR (approved_by IS NOT NULL))),
    CONSTRAINT kb_reviews_published_ck CHECK (((state <> 'published'::text) OR ((published_by IS NOT NULL) AND (published_revision IS NOT NULL)))),
    CONSTRAINT kb_reviews_second_operator_ck CHECK (((approved_by IS NULL) OR (approved_by <> author_id))),
    CONSTRAINT kb_reviews_state_ck CHECK ((state = ANY (ARRAY['in_review'::text, 'approved'::text, 'published'::text, 'sent_back'::text])))
);

CREATE TABLE support.kb_search_clicks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    query text NOT NULL,
    article_id text NOT NULL,
    client_request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_search_clicks_query_len_ck CHECK (((char_length(query) >= 1) AND (char_length(query) <= 200))),
    CONSTRAINT kb_search_clicks_request_len_ck CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 200)))
);

CREATE TABLE support.kb_search_misses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    query text NOT NULL,
    result_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_search_misses_count_ck CHECK ((result_count = 0)),
    CONSTRAINT kb_search_misses_query_len_ck CHECK (((char_length(query) >= 1) AND (char_length(query) <= 200)))
);

CREATE TABLE support.kb_sections (
    id text NOT NULL,
    category_id text NOT NULL,
    name text NOT NULL,
    "position" integer NOT NULL,
    retired boolean DEFAULT false NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_sections_id_check CHECK ((id ~ '^[a-z0-9][a-z0-9-]{0,63}$'::text)),
    CONSTRAINT kb_sections_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 120))),
    CONSTRAINT kb_sections_position_check CHECK ((("position" >= 0) AND ("position" <= 10000)))
);

CREATE TABLE support.kb_template_log (
    id bigint NOT NULL,
    template_id text NOT NULL,
    revision integer NOT NULL,
    name text NOT NULL,
    body text NOT NULL,
    retired boolean NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    at timestamp with time zone NOT NULL
);

CREATE SEQUENCE support.kb_template_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE support.kb_template_log_id_seq OWNED BY support.kb_template_log.id;

CREATE TABLE support.kb_templates (
    id text NOT NULL,
    name text NOT NULL,
    body text NOT NULL,
    revision integer NOT NULL,
    retired boolean DEFAULT false NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kb_templates_revision_ck CHECK ((revision >= 1))
);

CREATE TABLE support.rating_requests (
    ticket_id uuid NOT NULL,
    user_id text NOT NULL,
    resolved_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone
);

CREATE TABLE support.read_grant_reads (
    id bigint NOT NULL,
    ticket_id uuid NOT NULL,
    kind text NOT NULL,
    read_by text NOT NULL,
    read_at timestamp with time zone NOT NULL,
    CONSTRAINT read_grant_reads_kind_check CHECK ((kind = ANY (ARRAY['balance'::text, 'fills'::text, 'destination'::text]))),
    CONSTRAINT read_grant_reads_read_by_check CHECK (((char_length(read_by) >= 1) AND (char_length(read_by) <= 128)))
);

ALTER TABLE support.read_grant_reads ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME support.read_grant_reads_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE support.read_grants (
    id bigint NOT NULL,
    ticket_id uuid NOT NULL,
    user_id text NOT NULL,
    granted_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT read_grants_check CHECK ((expires_at > granted_at)),
    CONSTRAINT read_grants_user_id_check CHECK (((char_length(user_id) >= 1) AND (char_length(user_id) <= 128)))
);

ALTER TABLE support.read_grants ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME support.read_grants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE support.request_definition_log (
    kind text NOT NULL,
    id text NOT NULL,
    revision integer NOT NULL,
    definition jsonb NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    at timestamp with time zone NOT NULL,
    approved_by text,
    approval_id text,
    CONSTRAINT request_definition_log_approval_ck CHECK ((((approved_by IS NULL) AND (approval_id IS NULL)) OR ((approved_by IS NOT NULL) AND (approval_id IS NOT NULL) AND (char_length(approved_by) >= 1) AND (approved_by <> actor_id) AND (char_length(approval_id) >= 1)))),
    CONSTRAINT request_definition_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT request_definition_log_revision_check CHECK ((revision >= 1))
);

CREATE TABLE support.request_definitions (
    kind text NOT NULL,
    id text NOT NULL,
    definition jsonb NOT NULL,
    revision integer NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT request_definitions_id_check CHECK ((id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'::text)),
    CONSTRAINT request_definitions_kind_check CHECK ((kind = ANY (ARRAY['field'::text, 'form'::text]))),
    CONSTRAINT request_definitions_revision_check CHECK ((revision >= 1))
);

CREATE TABLE support.routing_log (
    id bigint NOT NULL,
    action text NOT NULL,
    subject text NOT NULL,
    value text,
    by text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT routing_log_action_check CHECK ((action = ANY (ARRAY['mode_set'::text, 'capacity_set'::text, 'skills_set'::text, 'required_skill_set'::text])))
);

CREATE SEQUENCE support.routing_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE support.routing_log_id_seq OWNED BY support.routing_log.id;

CREATE TABLE support.safety_cases (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    request_key text NOT NULL,
    ticket_id uuid NOT NULL,
    reference text NOT NULL,
    fingerprint text NOT NULL,
    response_limit_days integer,
    response_due_at timestamp with time zone,
    acknowledged_at timestamp with time zone NOT NULL,
    case_note text,
    CONSTRAINT safety_cases_case_note_scam CHECK (((kind = 'scam'::text) = (case_note IS NOT NULL))),
    CONSTRAINT safety_cases_deadline_complaint CHECK (((kind = 'complaint'::text) OR (response_limit_days IS NULL))),
    CONSTRAINT safety_cases_deadline_pair CHECK (((response_limit_days IS NULL) = (response_due_at IS NULL))),
    CONSTRAINT safety_cases_fingerprint_check CHECK ((fingerprint ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT safety_cases_kind_check CHECK ((kind = ANY (ARRAY['complaint'::text, 'bereavement'::text, 'scam'::text]))),
    CONSTRAINT safety_cases_reference_check CHECK ((reference ~ '^[A-Z]{2}-[0-9A-F]{8}$'::text)),
    CONSTRAINT safety_cases_request_key_check CHECK (((char_length(request_key) >= 8) AND (char_length(request_key) <= 120))),
    CONSTRAINT safety_cases_response_limit_days_check CHECK (((response_limit_days IS NULL) OR (response_limit_days > 0)))
);

CREATE TABLE support.sla_clocks (
    ticket_id uuid NOT NULL,
    metric text NOT NULL,
    target_minutes integer NOT NULL,
    started_at timestamp with time zone NOT NULL,
    due_at timestamp with time zone NOT NULL,
    policy_revision integer NOT NULL,
    CONSTRAINT sla_clocks_check CHECK ((due_at > started_at)),
    CONSTRAINT sla_clocks_metric_check CHECK ((metric = 'first_reply'::text)),
    CONSTRAINT sla_clocks_policy_revision_check CHECK ((policy_revision >= 1)),
    CONSTRAINT sla_clocks_target_minutes_check CHECK ((target_minutes >= 1))
);

CREATE TABLE support.sla_policy (
    singleton boolean DEFAULT true NOT NULL,
    first_reply_minutes integer,
    active boolean DEFAULT false NOT NULL,
    revision integer DEFAULT 0 NOT NULL,
    updated_by text,
    updated_at timestamp with time zone,
    CONSTRAINT sla_policy_check CHECK (((NOT active) OR (first_reply_minutes IS NOT NULL))),
    CONSTRAINT sla_policy_first_reply_minutes_check CHECK (((first_reply_minutes IS NULL) OR (first_reply_minutes >= 1))),
    CONSTRAINT sla_policy_revision_check CHECK ((revision >= 0)),
    CONSTRAINT sla_policy_singleton_check CHECK (singleton)
);

CREATE TABLE support.sla_policy_log (
    key text NOT NULL,
    fingerprint text NOT NULL,
    revision_after integer NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    set_by text NOT NULL,
    reason text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    approved_by text,
    approval_id text,
    CONSTRAINT sla_policy_log_approval_ck CHECK ((((approved_by IS NULL) AND (approval_id IS NULL)) OR ((approved_by IS NOT NULL) AND (approval_id IS NOT NULL) AND (char_length(approved_by) >= 1) AND (approved_by <> set_by) AND (char_length(approval_id) >= 1)))),
    CONSTRAINT sla_policy_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT sla_policy_log_revision_after_check CHECK ((revision_after >= 1))
);

CREATE TABLE support.staff (
    user_id text NOT NULL,
    role text NOT NULL,
    appointed_by text NOT NULL,
    appointed_at timestamp with time zone NOT NULL,
    availability text DEFAULT 'offline'::text NOT NULL,
    availability_at timestamp with time zone,
    last_heartbeat_at timestamp with time zone,
    CONSTRAINT staff_availability_ck CHECK ((availability = ANY (ARRAY['online'::text, 'busy'::text, 'offline'::text]))),
    CONSTRAINT staff_role_check CHECK ((role = ANY (ARRAY['agent'::text, 'lead'::text])))
);

CREATE TABLE support.staff_availability_log (
    id bigint NOT NULL,
    user_id text NOT NULL,
    availability text NOT NULL,
    set_by text NOT NULL,
    reason text,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT staff_availability_log_availability_check CHECK ((availability = ANY (ARRAY['online'::text, 'busy'::text, 'offline'::text]))),
    CONSTRAINT staff_availability_log_reason_check CHECK (((reason IS NULL) OR ((char_length(reason) >= 1) AND (char_length(reason) <= 500))))
);

CREATE SEQUENCE support.staff_availability_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE support.staff_availability_log_id_seq OWNED BY support.staff_availability_log.id;

CREATE TABLE support.staff_routing (
    user_id text NOT NULL,
    capacity integer,
    skills text[] DEFAULT '{}'::text[] NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT staff_routing_capacity_check CHECK (((capacity IS NULL) OR ((capacity >= 0) AND (capacity <= 10000))))
);

CREATE TABLE support.staff_signatures (
    user_id text NOT NULL,
    signature text NOT NULL,
    revision integer NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    public_name text,
    CONSTRAINT staff_signatures_public_name_len_ck CHECK (((public_name IS NULL) OR ((char_length(public_name) >= 1) AND (char_length(public_name) <= 40)))),
    CONSTRAINT staff_signatures_revision_check CHECK ((revision >= 1)),
    CONSTRAINT staff_signatures_signature_check CHECK (((char_length(signature) >= 1) AND (char_length(signature) <= 500)))
);

CREATE TABLE support.survey_log (
    key text NOT NULL,
    survey_id uuid NOT NULL,
    revision_after integer NOT NULL,
    config jsonb NOT NULL,
    set_by text NOT NULL,
    reason text NOT NULL,
    approved_by text NOT NULL,
    approval_id text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT survey_log_approval_id_check CHECK ((char_length(approval_id) >= 1)),
    CONSTRAINT survey_log_check CHECK (((char_length(approved_by) >= 1) AND (approved_by <> set_by))),
    CONSTRAINT survey_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT survey_log_revision_after_check CHECK ((revision_after >= 1))
);

CREATE TABLE support.surveys (
    survey_id uuid NOT NULL,
    revision integer NOT NULL,
    active boolean NOT NULL,
    config jsonb NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT surveys_revision_check CHECK ((revision >= 1))
);

CREATE TABLE support.ticket_attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    owner_id text NOT NULL,
    client_request_id text NOT NULL,
    store_key text NOT NULL,
    content_type text NOT NULL,
    byte_length integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    scan_state text DEFAULT 'clean'::text NOT NULL,
    uploaded_by text,
    file_name text,
    CONSTRAINT ticket_attachments_bytes_ck CHECK ((byte_length >= 0)),
    CONSTRAINT ticket_attachments_file_name_len_ck CHECK (((file_name IS NULL) OR ((char_length(file_name) >= 1) AND (char_length(file_name) <= 200)))),
    CONSTRAINT ticket_attachments_request_len_ck CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 200))),
    CONSTRAINT ticket_attachments_scan_state_ck CHECK ((scan_state = ANY (ARRAY['scanning'::text, 'clean'::text, 'blocked'::text])))
);

CREATE TABLE support.ticket_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    sequence integer NOT NULL,
    kind text NOT NULL,
    actor_id text NOT NULL,
    actor_role text NOT NULL,
    from_status text,
    to_status text,
    note text,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ticket_events_actor_role_ck CHECK ((actor_role = ANY (ARRAY['user'::text, 'operator'::text]))),
    CONSTRAINT ticket_events_kind_ck CHECK ((kind = ANY (ARRAY['opened'::text, 'assigned'::text, 'status_changed'::text, 'grounding_read'::text, 'escalated'::text, 'merged'::text, 'charts_lookup'::text]))),
    CONSTRAINT ticket_events_note_len_ck CHECK (((note IS NULL) OR (length(note) <= 500))),
    CONSTRAINT ticket_events_sequence_ck CHECK ((sequence >= 1)),
    CONSTRAINT ticket_events_status_pair_ck CHECK ((((kind <> 'status_changed'::text) AND (from_status IS NULL) AND (to_status IS NULL)) OR ((kind = 'status_changed'::text) AND (from_status IS NOT NULL) AND (to_status IS NOT NULL) AND (from_status = ANY (ARRAY['open'::text, 'pending'::text, 'on_hold'::text, 'resolved'::text, 'closed'::text])) AND (to_status = ANY (ARRAY['open'::text, 'pending'::text, 'on_hold'::text, 'resolved'::text, 'closed'::text])) AND (from_status <> to_status))))
);

CREATE TABLE support.ticket_field_values (
    ticket_id uuid NOT NULL,
    form_id text NOT NULL,
    form_revision integer NOT NULL,
    field_values jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT ticket_field_values_form_revision_check CHECK ((form_revision >= 1))
);

CREATE TABLE support.ticket_groups (
    ticket_id uuid NOT NULL,
    group_id uuid NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone NOT NULL
);

CREATE TABLE support.ticket_lifecycle (
    ticket_id uuid NOT NULL,
    waiting_on text,
    waiting_since timestamp with time zone,
    first_public_reply_at timestamp with time zone,
    follows_ticket_id uuid,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT ticket_lifecycle_not_self_ck CHECK (((follows_ticket_id IS NULL) OR (follows_ticket_id <> ticket_id))),
    CONSTRAINT ticket_lifecycle_waiting_on_check CHECK (((waiting_on IS NULL) OR (waiting_on = ANY (ARRAY['team'::text, 'customer'::text])))),
    CONSTRAINT ticket_lifecycle_waiting_pair_ck CHECK (((waiting_on IS NULL) = (waiting_since IS NULL)))
);

CREATE TABLE support.ticket_links (
    ticket_id uuid NOT NULL,
    kind text NOT NULL,
    record_id text NOT NULL,
    recovery_required boolean DEFAULT false NOT NULL,
    linked_by text NOT NULL,
    linked_at timestamp with time zone NOT NULL,
    CONSTRAINT ticket_links_check CHECK (((kind = 'order'::text) OR (NOT recovery_required))),
    CONSTRAINT ticket_links_kind_check CHECK ((kind = ANY (ARRAY['order'::text, 'withdrawal'::text, 'deposit'::text]))),
    CONSTRAINT ticket_links_linked_by_check CHECK (((char_length(linked_by) >= 1) AND (char_length(linked_by) <= 128))),
    CONSTRAINT ticket_links_record_id_len CHECK (((char_length(record_id) >= 3) AND (char_length(record_id) <= 200)))
);

CREATE TABLE support.ticket_merges (
    source_id uuid NOT NULL,
    survivor_id uuid NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    comments_moved integer NOT NULL,
    attachments_moved integer NOT NULL,
    merged_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ticket_merges_counts_ck CHECK (((comments_moved >= 0) AND (attachments_moved >= 0))),
    CONSTRAINT ticket_merges_distinct_ck CHECK ((source_id <> survivor_id))
);

CREATE TABLE support.ticket_properties (
    ticket_id uuid NOT NULL,
    priority text,
    ticket_type text,
    labels text[] DEFAULT '{}'::text[] NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT ticket_properties_priority_check CHECK (((priority IS NULL) OR (priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text])))),
    CONSTRAINT ticket_properties_ticket_type_check CHECK (((ticket_type IS NULL) OR (ticket_type = ANY (ARRAY['question'::text, 'problem'::text, 'incident'::text]))))
);

CREATE TABLE support.ticket_property_log (
    id bigint NOT NULL,
    ticket_id uuid NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    set_by text NOT NULL,
    reason text,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT ticket_property_log_reason_check CHECK (((reason IS NULL) OR ((char_length(reason) >= 1) AND (char_length(reason) <= 500))))
);

CREATE SEQUENCE support.ticket_property_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE support.ticket_property_log_id_seq OWNED BY support.ticket_property_log.id;

CREATE TABLE support.ticket_ratings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    user_id text NOT NULL,
    score integer NOT NULL,
    note text,
    client_request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ticket_ratings_note_len_ck CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT ticket_ratings_request_len_ck CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 200))),
    CONSTRAINT ticket_ratings_score_ck CHECK (((score >= 1) AND (score <= 5)))
);

CREATE TABLE support.ticket_routing (
    ticket_id uuid NOT NULL,
    required_skill text,
    state text,
    state_at timestamp with time zone,
    set_by text,
    set_at timestamp with time zone,
    CONSTRAINT ticket_routing_required_skill_check CHECK (((required_skill IS NULL) OR ((char_length(required_skill) >= 1) AND (char_length(required_skill) <= 40)))),
    CONSTRAINT ticket_routing_state_check CHECK (((state IS NULL) OR (state = ANY (ARRAY['assigned'::text, 'no_agent'::text]))))
);

CREATE TABLE support.ticket_sources (
    ticket_id uuid NOT NULL,
    source text NOT NULL,
    chat_session_id uuid NOT NULL,
    profile_type text,
    profile_read text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ticket_sources_profile_ck CHECK (((profile_type IS NULL) OR (profile_type = ANY (ARRAY['individual'::text, 'business'::text])))),
    CONSTRAINT ticket_sources_profile_read_ck CHECK ((profile_read = ANY (ARRAY['read'::text, 'unread'::text, 'guest'::text]))),
    CONSTRAINT ticket_sources_source_ck CHECK ((source = 'chat'::text))
);

CREATE TABLE support.ticket_verification_checks (
    ticket_id uuid NOT NULL,
    kind text NOT NULL,
    value_digest text NOT NULL,
    matched boolean NOT NULL,
    checked_by text NOT NULL,
    checked_at timestamp with time zone NOT NULL,
    CONSTRAINT ticket_verification_checks_checked_by_check CHECK (((char_length(checked_by) >= 1) AND (char_length(checked_by) <= 128))),
    CONSTRAINT ticket_verification_checks_kind_check CHECK ((kind = ANY (ARRAY['email'::text, 'client_order_id'::text, 'withdrawal_id'::text, 'deposit_id'::text]))),
    CONSTRAINT ticket_verification_checks_value_digest_check CHECK ((value_digest ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE support.tickets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    category text NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    assignee_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    message_headers text,
    CONSTRAINT tickets_category_ck CHECK ((category = ANY (ARRAY['account'::text, 'trading'::text, 'deposit_withdraw'::text, 'phishing'::text, 'fraud_report'::text, 'other'::text, 'complaint'::text, 'bereavement'::text, 'scam'::text]))),
    CONSTRAINT tickets_message_headers_ck CHECK (((message_headers IS NULL) OR ((category = 'phishing'::text) AND ((char_length(message_headers) >= 1) AND (char_length(message_headers) <= 10000))))),
    CONSTRAINT tickets_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'pending'::text, 'on_hold'::text, 'resolved'::text, 'closed'::text])))
);

CREATE TABLE support.verification_audit (
    id bigint NOT NULL,
    ticket_id uuid NOT NULL,
    action text NOT NULL,
    kind text NOT NULL,
    outcome text NOT NULL,
    operator text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT verification_audit_action_check CHECK ((action = ANY (ARRAY['record'::text, 'disclosure'::text]))),
    CONSTRAINT verification_audit_kind_check CHECK ((kind = ANY (ARRAY['email'::text, 'client_order_id'::text, 'withdrawal_id'::text, 'deposit_id'::text, 'balance'::text, 'fills'::text, 'destination'::text]))),
    CONSTRAINT verification_audit_operator_check CHECK (((char_length(operator) >= 1) AND (char_length(operator) <= 128))),
    CONSTRAINT verification_audit_outcome_check CHECK ((outcome ~ '^[a-z_.]{1,64}$'::text))
);

ALTER TABLE support.verification_audit ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME support.verification_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE support.write_receipts (
    procedure text NOT NULL,
    actor_id text NOT NULL,
    client_request_id text NOT NULL,
    result jsonb NOT NULL,
    CONSTRAINT write_receipts_request_len_ck CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 200)))
);

ALTER TABLE ONLY support.group_log ALTER COLUMN id SET DEFAULT nextval('support.group_log_id_seq'::regclass);

ALTER TABLE ONLY support.kb_review_log ALTER COLUMN id SET DEFAULT nextval('support.kb_review_log_id_seq'::regclass);

ALTER TABLE ONLY support.kb_template_log ALTER COLUMN id SET DEFAULT nextval('support.kb_template_log_id_seq'::regclass);

ALTER TABLE ONLY support.routing_log ALTER COLUMN id SET DEFAULT nextval('support.routing_log_id_seq'::regclass);

ALTER TABLE ONLY support.staff_availability_log ALTER COLUMN id SET DEFAULT nextval('support.staff_availability_log_id_seq'::regclass);

ALTER TABLE ONLY support.ticket_property_log ALTER COLUMN id SET DEFAULT nextval('support.ticket_property_log_id_seq'::regclass);

INSERT INTO support.kb_article_versions (id, version, title_key, body_key, category, tags, audience, title, body, language, section_id, draft, author_id, template_id, created_at, source_revision) VALUES
	('kb-account-access', 1, 'support.kb.account_access.title', 'support.kb.account_access.body', NULL, NULL, 'public', NULL, NULL, NULL, NULL, false, NULL, NULL, now(), NULL),
	('kb-security-basics', 1, 'support.kb.security_basics.title', 'support.kb.security_basics.body', NULL, NULL, 'public', NULL, NULL, NULL, NULL, false, NULL, NULL, now(), NULL),
	('kb-orders-status', 1, 'support.kb.orders_status.title', 'support.kb.orders_status.body', NULL, NULL, 'public', NULL, NULL, NULL, NULL, false, NULL, NULL, now(), NULL),
	('kb-deposit-withdraw-honest', 1, 'support.kb.deposit_withdraw.title', 'support.kb.deposit_withdraw.body', NULL, NULL, 'public', NULL, NULL, NULL, NULL, false, NULL, NULL, now(), NULL),
	('kb-paper-vs-live', 1, 'support.kb.paper_vs_live.title', 'support.kb.paper_vs_live.body', NULL, NULL, 'public', NULL, NULL, NULL, NULL, false, NULL, NULL, now(), NULL),
	('kb-security-scam-tactics', 1, 'support.kb.scam_tactics.title', 'support.kb.scam_tactics.body', 'security', '["scams"]', 'public', NULL, NULL, NULL, NULL, false, NULL, NULL, now(), NULL),
	('kb-security-spoofed-sms', 1, 'support.kb.spoofed_sms.title', 'support.kb.spoofed_sms.body', 'security', '["scams"]', 'public', NULL, NULL, NULL, NULL, false, NULL, NULL, now(), NULL),
	('kb-security-dusting', 1, 'support.kb.dusting.title', 'support.kb.dusting.body', 'security', '["scams"]', 'public', NULL, NULL, NULL, NULL, false, NULL, NULL, now(), NULL),
	('kb-security-email-compromise', 1, 'support.kb.email_compromise.title', 'support.kb.email_compromise.body', 'security', '["scams"]', 'public', NULL, NULL, NULL, NULL, false, NULL, NULL, now(), NULL),
	('kb-test-money', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'getting-started', NULL, 'public', 'When does my test money arrive?', 'On the beta every new account is sent 25 TEST USDC once, so you can try an order without using your own money.

It goes to your trading account, because that is where orders draw from. Open Money to see the balance, and the time it was read.

Before it can arrive, your wallet has to exist and your trading checks have to pass. If one of them is still open, Home names it and takes you to it.

Test money has no value. It lives on a test network, cannot be sold or sent to a bank, and every screen that shows it says TEST.

If both are done and the balance is still empty after 30 minutes, send us a request. Say when you finished signing up, and a person will look.', 'en', 'test-money', false, NULL, NULL, now(), NULL),
	('kb-beta-guide', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'getting-started', NULL, 'public', 'What you can do on the beta', 'The beta runs on a test network. Prices, balances and orders there are for trying the product, and nothing on it is real money.

You can create an account, make a wallet or connect one you already use, hold TEST USDC, place your first order on the desk and close it again. You can move TEST USDC between your wallet and your trading account, and sign each move yourself.

Some rooms are open to look at while a part behind them is not connected yet. Those screens say what is missing instead of showing a made-up figure.

If something looks wrong, tell us. Open Help, send a request, and say which screen you were on and what you expected to see.', 'en', 'your-account', false, NULL, NULL, now(), NULL),
	('kb-deposit-trading', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'deposits-withdrawals', NULL, 'public', 'Deposit to your trading account', 'Orders draw from your trading account. You move money into it from your own wallet, and your wallet signs every move. INTAFACED never holds it.

Open Money and press Deposit. Check that it goes from your wallet to your trading account.

Type the amount and read the lines under it. The smallest deposit and the venue’s terms are shown there. Anything under the minimum is not credited by the venue, so check it first.

Press Deposit and sign in your wallet. The sheet shows when your wallet sent it and when the venue credited it.

INTAFACED adds no fee to a deposit. Your wallet may pay the network’s own fee, and it shows that before you sign.

Every balance shows the time it was read. If the venue has credited a deposit and your balance does not show it, send us a request with the time you signed.', 'en', 'into-your-account', false, NULL, NULL, now(), NULL),
	('kb-withdraw', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'deposits-withdrawals', NULL, 'public', 'Withdraw to your wallet', 'A withdrawal moves money from your trading account back to your own wallet. You sign it, and nobody else can.

Open Money and press Withdraw. Check the address it goes to.

Type the amount. Money held by open orders or positions cannot leave until you cancel or close them, and the sheet shows how much is free.

Read the venue’s withdrawal fee on the sheet, then sign. The withdrawal stays on the screen until the venue says it is finished.

Check the address and the amount before you sign. Once a withdrawal is signed and sent, nobody can call it back.

If it has not arrived, send us a request with the amount and the time you signed. Never send the same amount twice to find out.', 'en', 'out-of-your-account', false, NULL, NULL, now(), NULL),
	('kb-liquidation-price', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'trading-desk', NULL, 'public', 'How your liquidation price is set', 'Your liquidation price is the price at which the venue closes your position because the margin behind it has run out.

Four things set it: your entry price, the size of the position, the margin behind it, and the margin the venue says a position of that size must keep.

More leverage means less margin for the same size, so the liquidation price sits closer to your entry.

On isolated margin, only the margin put behind that position counts. On cross margin, the whole account stands behind every position, so a loss on one moves the others closer to liquidation too.

Funding you pay also comes out of your margin, so a position held for a long time can drift closer.

To move the liquidation price further away, add margin to an isolated position, or close part of it. The desk shows the venue’s liquidation price beside the position.

You can lose all the margin behind a position. Do not put up more than you can afford to lose.', 'en', 'positions', false, NULL, NULL, now(), NULL),
	('kb-close-position', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'trading-desk', NULL, 'public', 'Close a position, all or part', 'Open the desk, go to Positions, and find the position you want to close. Press Close.

To close all of it, leave Size to close empty. To close part of it, type how much.

The close is a market order that can only make the position smaller. It can never open a new one the other way.

A market order takes the prices that are in the book when it gets there. In a fast market the price you get can differ from the last price you saw.

Read the summary, then confirm. When part of a position is closed, the rest stays open at the same entry price, and the venue works out its liquidation price again.', 'en', 'positions', false, NULL, NULL, now(), NULL),
	('kb-funding', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'trading-desk', NULL, 'public', 'When funding is paid', 'Perpetual markets have no end date. Funding is a payment between the people holding them that keeps the price near the price of the coin itself.

When the rate is above zero, longs pay shorts. When it is below zero, shorts pay longs. INTAFACED takes no part of it.

It is worked out on the size of your position at the moment funding is taken. If you hold no position then, you neither pay nor receive it.

Each market on the desk shows its current rate and the time of the next funding.

Funding is added to or taken from your trading account, so over a long hold it changes your margin and can move your liquidation price.', 'en', 'positions', false, NULL, NULL, now(), NULL),
	('kb-orders-status', 2, 'support.kb.orders_status.title', 'support.kb.orders_status.body', NULL, NULL, 'public', NULL, NULL, NULL, 'orders', false, NULL, NULL, now(), NULL),
	('kb-deposit-withdraw-honest', 2, 'support.kb.deposit_withdraw.title', 'support.kb.deposit_withdraw.body', NULL, NULL, 'public', NULL, NULL, NULL, 'into-your-account', false, NULL, NULL, now(), NULL),
	('kb-paper-vs-live', 2, 'support.kb.paper_vs_live.title', 'support.kb.paper_vs_live.body', NULL, NULL, 'public', NULL, NULL, NULL, 'the-desk', false, NULL, NULL, now(), NULL),
	('kb-security-scam-tactics', 2, 'support.kb.scam_tactics.title', 'support.kb.scam_tactics.body', 'security', '["scams"]', 'public', NULL, NULL, NULL, 'scams', false, NULL, NULL, now(), NULL),
	('kb-no-seed-phrase', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'your-wallet', NULL, 'public', 'Why there is no seed phrase', 'Many wallets give you twelve words to write down. Anyone who reads those words can take everything, and if you lose them the wallet is gone.

A wallet you make here is opened by a passkey instead. Your phone or computer makes it, and you use it the way you unlock the device: your face, your finger or your device code.

The passkey is kept by your device’s passkey provider. INTAFACED does not have it, cannot see it, and cannot sign for you.

Because there are no words, nobody can trick you into reading them out. If anyone asks for the recovery words of a wallet you made here, it is a scam.

It also means access to your passkey is access to your wallet. Read “Back up your wallet” next.', 'en', 'passkeys', false, NULL, NULL, now(), NULL),
	('kb-wallet-backup', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'your-wallet', NULL, 'public', 'Back up your wallet', 'What you back up depends on which wallet you use.

A wallet made here is opened by your passkey. Check that the passkey provider on your device keeps your passkeys when a device is lost, and that you can still get into that provider’s account from another device.

A wallet you connected, one you already had, is backed up the way its maker says. Usually that is a recovery phrase. Write it on paper, keep it away from your computer, and never type it into a website.

INTAFACED holds no copy of either one, so we cannot restore a wallet for you.

Do this before you put anything in the wallet that you would miss.', 'en', 'wallet-backup', false, NULL, NULL, now(), NULL),
	('kb-connect-wallet', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'your-wallet', NULL, 'public', 'Connect a wallet you already use', 'If you already have a wallet, you can use it here. You do not need to make a new one.

Choose “Connect the one I use” and pick your wallet. It asks you to allow the connection, then to sign a message. The signature proves the wallet is yours. It moves no money.

If your wallet is on another network, the desk asks it to switch before you place an order.

Read what your wallet shows each time it asks you to sign. If you did not just press something here, refuse it.

We never need your recovery phrase or private key to connect a wallet, and no screen here asks for one.', 'en', 'connecting', false, NULL, NULL, now(), NULL),
	('kb-two-factor', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', NULL, 'public', 'Turn on two-factor sign-in', 'Two-factor sign-in asks for a six-digit code from an authenticator app after your password. A stolen password alone then lets nobody in.

Open Account, then Security, and press Start authenticator setup.

Scan the code with your authenticator app, or type the setup key into it. Then type the six digits it shows.

You are given ten recovery codes. Each one works once, in place of a code from the app. Keep them somewhere only you can reach, and not only on the phone that has the app.

If you lose the phone, sign in with a recovery code and set the app up again. With no codes left, choose “I lost my authenticator” on the sign-in page. That takes longer, and we tell every device you use that it was asked for.

Never read a code to anyone. INTAFACED staff will not ask for one.', 'en', 'two-factor', false, NULL, NULL, now(), NULL),
	('kb-new-device', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', NULL, 'public', 'Approve a new device', 'When you sign in on a browser we have not seen before, we ask you to approve it. This stops someone who has your password from getting in on their own computer.

You can approve it from a device you already trust: open Account, then Security, and look under Trusted devices. Or use the code we email you.

Only approve a device you are holding. If a request appears and you are not signing in, refuse it, change your password, and look through the device list for anything you do not know.

You can take a device off the list at any time. Next time it signs in, it has to be approved again.', 'en', 'devices', false, NULL, NULL, now(), NULL),
	('kb-official-addresses', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', NULL, 'public', 'Our official addresses', 'People who run scams copy our name and our look. The address is the part to check.

Help has an Official channels check. Type the website or the sender’s address from a message, and it tells you whether it is on our list. If it is not there, treat the message as not from us.

Support answers you inside your own requests. Open Help and look under My requests to see whether a message is real.

We never ask for a password, a verification code, a recovery phrase, or for you to move money to keep it out of danger. Anyone who does is not us.

If a message looks like us and is not on the list, do not reply, open its links or sign anything. Use “Report a scam message” in Help. If you think somebody got into your account, use “My account is compromised”.', 'en', 'scams', false, NULL, NULL, now(), NULL),
	('kb-money-mule', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', NULL, 'public', 'Passing money on for someone else', 'If someone asks you to receive money and send it on for them, stop. It is a common way to hide stolen money, and the account in the middle is the one that gets found.

It is often offered as a job, a favour for a friend, or a share of the money for little work. Sometimes you are asked to open an account and let someone else use it.

It can be a crime even if you did not know where the money came from.

Do not send the money on and do not send it back to the person yourself. Send us a request, say what you were asked to do, and keep the messages.

If it has already happened, tell us now. The earlier we know, the more we can do.', 'en', 'scams', false, NULL, NULL, now(), NULL),
	('kb-order-fees', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'fees-limits', NULL, 'public', 'What you pay on each order', 'Each order can carry two fees: the venue’s own fee, and INTAFACED’s fee where one is set. The order shows both before you confirm.

The venue’s fee depends on what your order does. A maker order waits in the book until someone trades against it. A taker order trades at once against orders already there. The taker rate is usually the higher one.

The venue also sets a tier from how much you have traded recently. The Fees page shows your tier, the days it counts, and the rates you pay now.

Fees are worked out on the size of the trade, not on the margin behind it. With more leverage, the same margin opens a bigger trade, so the fee is a bigger part of your margin.

Funding is not a fee. It is paid between traders on perpetual markets, and “When funding is paid” explains it.', 'en', 'order-costs', false, NULL, NULL, now(), NULL),
	('kb-levels-limits', 1, 'support.kb.stored.title', 'support.kb.stored.body', 'fees-limits', NULL, 'public', 'Your level and its limits', 'Your verification level says how much we have checked about who you are. Each level opens more of INTAFACED and has its own limits.

Open Account, then Verification. It shows the level you have, what each level unlocks, and what the next one asks for.

You do not need every level to look around, or to try the desk with test money on the beta. Trading needs the checks on your country and on sanctions lists.

If a limit stops something, the screen says which limit it was. A limit that has not been set yet says so instead of showing a number.

If a check was refused and you think it is wrong, send us a request. A person will look at it.', 'en', 'levels', false, NULL, NULL, now(), NULL),
	('kb-account-access', 2, 'support.kb.account_access.title', 'support.kb.account_access.body', NULL, NULL, 'public', NULL, NULL, NULL, 'sign-in', false, NULL, NULL, now(), NULL),
	('kb-security-basics', 2, 'support.kb.security_basics.title', 'support.kb.security_basics.body', NULL, NULL, 'public', NULL, NULL, NULL, 'sign-in', false, NULL, NULL, now(), NULL),
	('kb-security-spoofed-sms', 2, 'support.kb.spoofed_sms.title', 'support.kb.spoofed_sms.body', 'security', '["scams"]', 'public', NULL, NULL, NULL, 'scams', false, NULL, NULL, now(), NULL),
	('kb-security-dusting', 2, 'support.kb.dusting.title', 'support.kb.dusting.body', 'security', '["scams"]', 'public', NULL, NULL, NULL, 'scams', false, NULL, NULL, now(), NULL),
	('kb-security-email-compromise', 2, 'support.kb.email_compromise.title', 'support.kb.email_compromise.body', 'security', '["scams"]', 'public', NULL, NULL, NULL, 'scams', false, NULL, NULL, now(), NULL),
	('kb-test-money', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'getting-started', NULL, 'public', 'When does my test money arrive?', 'On the test network, 25 TEST USDC is sent to a new account by itself, once your trading checks pass and your wallet exists.

## What you see

1. Home shows the money arriving, in three stages: Sent, Confirming, In your account.
2. It lands in your trading account, so there is nothing to deposit.
3. Open the desk to place your first order with it.

- Amount: 25 TEST USDC
- Lands in: Your trading account
- What it is worth: Nothing

## If it is late

If it has not landed after 30 minutes, send us a request from this page.

! This is test money
It has no value and never reaches a bank.', 'en', 'test-money', false, NULL, NULL, now(), NULL),
	('kb-deposit-trading', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'deposits-withdrawals', NULL, 'public', 'Deposit to your trading account', 'Orders draw from your trading account. You move money into it from your wallet, and you sign every move.

## How to deposit

1. Open Money and press Deposit.
2. Check From: Your wallet, and To: Trading account.
3. Type the amount, read the lines, then press Deposit.
4. Sign in your wallet. The receipt shows Completed and the time.

- Who signs: Only you

## If it has not arrived

The receipt shows each stage. If your trading account has not changed after 30 minutes, send us a request from this page with the receipt’s time.

! Deposits are your own signed transfers
INTAFACED never holds them.', 'en', 'into-your-account', false, NULL, NULL, now(), NULL),
	('kb-withdraw', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'deposits-withdrawals', NULL, 'public', 'Withdraw to your wallet', 'A withdrawal moves money from your trading account back to your own wallet. You sign it, and the receipt says when it landed.

## How to withdraw

1. Open Money and press Withdraw.
2. Check From: Trading account, and To: Your wallet.
3. Type the amount. Money held by open orders or positions can’t be withdrawn.
4. Confirm it is you if you are asked, then sign in your wallet.

- Who signs: Only you
- Held back: Margin for open orders and positions
- Goes to: Your own wallet

## If it has not arrived

The receipt shows each stage. If it has not landed after 30 minutes, send us a request from this page with the receipt’s time.

! A withdrawal can’t be called back once signed
Check the amount before you sign.', 'en', 'out-of-your-account', false, NULL, NULL, now(), NULL),
	('kb-liquidation-price', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'trading-desk', NULL, 'public', 'How your liquidation price is set', 'Your liquidation price is where your position’s margin runs too low to keep it open. The venue starts closing the position there.

## What moves it

1. Your entry price and size.
2. The leverage you chose, which sets the margin you put up.
3. On cross margin, the free balance of your trading account counts too.
4. Funding paid or received over time.

- Judged on: The mark price
- Closed by: The venue
- Shown: On each order before you confirm, and on each position

## Keep it further away

Add margin, lower the leverage or reduce the size. The price on an order is an estimate until it fills.

! Leveraged trading can lose all the margin you put up
On cross margin that can be everything in your trading account.', 'en', 'positions', false, NULL, NULL, now(), NULL),
	('kb-close-position', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'trading-desk', NULL, 'public', 'Close a position, all or part', 'You can close a position all at once or in part, at the price the market gives you now.

## On the desk

1. Open Positions on the desk and find the position.
2. Type the percent to close, from 1 to 100, and press Close.
3. Read the size, the side and the worst price you can get.
4. Press Confirm close. Nothing is sent before that.

- Close: All or part
- Order: At the market, reduce-only
- Shown first: The worst price
- Where: The desk, Positions

## Closing part

The rest stays open at the same entry price. To close at a price you choose, set a take profit or a stop loss on the position.

! A market close takes the price available now
In a fast market it can differ from the last price you saw.', 'en', 'positions', false, NULL, NULL, now(), NULL),
	('kb-funding', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'trading-desk', NULL, 'public', 'When funding is paid', 'On perpetual markets, longs and shorts pay each other a small amount called funding, so the perpetual’s price stays near the spot price.

## Who pays

1. When the rate is above zero, longs pay shorts.
2. When it is below zero, shorts pay longs.
3. It is paid on the size of your open position at the moment it is taken.
4. It is added to or taken from your margin.

- How often: At the interval the desk shows for each market
- Paid on: The size of your open position
- Comes from: The other side, not INTAFACED

## See it before it is taken

The desk shows each market’s current rate and how long until the next payment.

! Funding can move your liquidation price
Over long holds it adds up.', 'en', 'positions', false, NULL, NULL, now(), NULL),
	('kb-no-seed-phrase', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'your-wallet', NULL, 'public', 'Why there is no seed phrase', 'A wallet made here is opened by your passkey, the same way you unlock your phone. There are no twelve words to write down or lose.

## How it works

1. When you made your wallet, your device made a passkey and kept it.
2. Every deposit and withdrawal is signed after your passkey: your face, fingerprint or device code.
3. A recovery passkey on a second device lets you in if the first is lost.

- What you keep: A passkey on your device
- Backup: A recovery passkey
- Seed phrase: None
- Who can sign: Only you

## Add a backup now

Open your wallet page and press Add a recovery passkey. If you connected a wallet you already had, back it up the way its maker says.

! No one at INTAFACED can sign for you
We will never ask for your passkey or a code.', 'en', 'passkeys', false, NULL, NULL, now(), NULL),
	('kb-two-factor', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', NULL, 'public', 'Turn on two-factor sign-in', 'Two-factor sign-in asks for a six-digit code from an authenticator app after your password, so a stolen password alone gets no one in.

## Turn it on

1. Open Account, then Security, and press Start authenticator setup.
2. Type the setup key into your authenticator app.
3. Type the six digits it shows to confirm.
4. Save your recovery codes somewhere only you can reach. They are shown once.

- Code length: 6 digits
- A new code: Every 30 seconds
- Recovery codes: 10, each works once

## If you lose your phone

Sign in with a recovery code, then set up the authenticator again. No codes left? Choose “I lost my authenticator” on the sign-in page.

! Never read a code to anyone
INTAFACED staff will never ask for one.', 'en', 'two-factor', false, NULL, NULL, now(), NULL),
	('kb-official-addresses', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', NULL, 'public', 'Our official addresses', 'We only reach you from our own addresses. Anyone else asking for money, a code or your passkey is not us.

## Check who wrote to you

1. Open Help, then Official channels.
2. Type the website, the sender or the address you were given.
3. The answer says whether it is on our official list.

- Where to check: Help, Official channels
- We never ask for: A code, your passkey or a transfer

## If something looks like us

Don’t reply and don’t sign anything. Send us a request from this page, and say so if you think someone got in.

! We will never ask you to move money “to keep it safe”
That is always a scam.', 'en', 'scams', false, NULL, NULL, now(), NULL),
	('kb-money-mule', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'account-security', NULL, 'public', 'Passing money on for someone else', 'If someone asks you to receive money and pass it on for them, stop. It is a common way to move stolen money, and it puts your account at risk.

## Signs to watch for

1. A job or a friend asks you to receive and forward money.
2. You are promised a share for “just passing it on”.
3. You are asked to open an account for someone else.

- What to do: Don’t forward it
- Tell us: Send a request

## If it already happened

Send us a request now and say what you were asked to do. Tell us early, before more money moves.

! Passing money on for someone else can be a crime
Even if you didn’t know where it came from.', 'en', 'scams', false, NULL, NULL, now(), NULL),
	('kb-order-fees', 2, 'support.kb.stored.title', 'support.kb.stored.body', 'fees-limits', NULL, 'public', 'What you pay on each order', 'Each order pays the venue’s fee for its side, maker or taker, plus INTAFACED’s own fee where one applies. The order shows its fee before you confirm.

## What you pay

1. Maker: your order rests on the book and someone trades against it.
2. Taker: your order trades at once against the book.
3. The venue sets your tier from your recent volume. A higher tier pays less.

- Shown: On every order, before you confirm
- Tier set by: The volume the venue counts
- Full table: The Fees page

## See your own

The Fees page shows your tier, what you paid lately and how far the next tier is.

! A market order is usually a taker
A limit order that rests on the book is a maker.', 'en', 'order-costs', false, NULL, NULL, now(), NULL);

INSERT INTO support.kb_articles (id, title_key, body_key, revision, published, updated_at) VALUES
	('kb-beta-guide', 'support.kb.stored.title', 'support.kb.stored.body', 1, true, now()),
	('kb-wallet-backup', 'support.kb.stored.title', 'support.kb.stored.body', 1, true, now()),
	('kb-connect-wallet', 'support.kb.stored.title', 'support.kb.stored.body', 1, true, now()),
	('kb-new-device', 'support.kb.stored.title', 'support.kb.stored.body', 1, true, now()),
	('kb-levels-limits', 'support.kb.stored.title', 'support.kb.stored.body', 1, true, now()),
	('kb-orders-status', 'support.kb.orders_status.title', 'support.kb.orders_status.body', 2, true, now()),
	('kb-deposit-withdraw-honest', 'support.kb.deposit_withdraw.title', 'support.kb.deposit_withdraw.body', 2, true, now()),
	('kb-paper-vs-live', 'support.kb.paper_vs_live.title', 'support.kb.paper_vs_live.body', 2, true, now()),
	('kb-security-scam-tactics', 'support.kb.scam_tactics.title', 'support.kb.scam_tactics.body', 2, true, now()),
	('kb-account-access', 'support.kb.account_access.title', 'support.kb.account_access.body', 2, true, now()),
	('kb-security-basics', 'support.kb.security_basics.title', 'support.kb.security_basics.body', 2, true, now()),
	('kb-security-spoofed-sms', 'support.kb.spoofed_sms.title', 'support.kb.spoofed_sms.body', 2, true, now()),
	('kb-security-dusting', 'support.kb.dusting.title', 'support.kb.dusting.body', 2, true, now()),
	('kb-security-email-compromise', 'support.kb.email_compromise.title', 'support.kb.email_compromise.body', 2, true, now()),
	('kb-test-money', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-deposit-trading', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-withdraw', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-liquidation-price', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-close-position', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-funding', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-no-seed-phrase', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-two-factor', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-official-addresses', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-money-mule', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now()),
	('kb-order-fees', 'support.kb.stored.title', 'support.kb.stored.body', 2, true, now());

INSERT INTO support.kb_categories (id, name, "position", retired, updated_by, updated_at) VALUES
	('getting-started', 'Getting started', 10, false, 'system:migration', now()),
	('deposits-withdrawals', 'Deposits and withdrawals', 20, false, 'system:migration', now()),
	('trading-desk', 'Trading on the desk', 30, false, 'system:migration', now()),
	('your-wallet', 'Your wallet', 40, false, 'system:migration', now()),
	('account-security', 'Account and security', 50, false, 'system:migration', now()),
	('fees-limits', 'Fees and limits', 60, false, 'system:migration', now());

INSERT INTO support.kb_sections (id, category_id, name, "position", retired, updated_by, updated_at) VALUES
	('your-account', 'getting-started', 'Your account', 10, false, 'system:migration', now()),
	('test-money', 'getting-started', 'Test money', 20, false, 'system:migration', now()),
	('the-desk', 'getting-started', 'The desk', 30, false, 'system:migration', now()),
	('into-your-account', 'deposits-withdrawals', 'Into your account', 10, false, 'system:migration', now()),
	('out-of-your-account', 'deposits-withdrawals', 'Out of your account', 20, false, 'system:migration', now()),
	('orders', 'trading-desk', 'Orders', 10, false, 'system:migration', now()),
	('positions', 'trading-desk', 'Positions', 20, false, 'system:migration', now()),
	('leverage', 'trading-desk', 'Leverage', 30, false, 'system:migration', now()),
	('passkeys', 'your-wallet', 'Passkeys', 10, false, 'system:migration', now()),
	('wallet-backup', 'your-wallet', 'Backup', 20, false, 'system:migration', now()),
	('connecting', 'your-wallet', 'Connecting', 30, false, 'system:migration', now()),
	('sign-in', 'account-security', 'Sign-in', 10, false, 'system:migration', now()),
	('two-factor', 'account-security', 'Two-factor', 20, false, 'system:migration', now()),
	('devices', 'account-security', 'Devices', 30, false, 'system:migration', now()),
	('scams', 'account-security', 'Scams', 40, false, 'system:migration', now()),
	('order-costs', 'fees-limits', 'What each order costs', 10, false, 'system:migration', now()),
	('levels', 'fees-limits', 'Levels and limits', 20, false, 'system:migration', now());

ALTER TABLE ONLY support.attachment_settings_log
    ADD CONSTRAINT attachment_settings_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY support.attachment_settings_log
    ADD CONSTRAINT attachment_settings_log_revision_after_key UNIQUE (revision_after);

ALTER TABLE ONLY support.attachment_settings
    ADD CONSTRAINT attachment_settings_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY support.case_files
    ADD CONSTRAINT case_files_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.chat_enquiries
    ADD CONSTRAINT chat_enquiries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.chat_enquiries
    ADD CONSTRAINT chat_enquiries_session_uq UNIQUE (session_id);

ALTER TABLE ONLY support.chat_guest_rate_windows
    ADD CONSTRAINT chat_guest_rate_windows_pkey PRIMARY KEY (address_key, window_start);

ALTER TABLE ONLY support.chat_messages
    ADD CONSTRAINT chat_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.chat_messages
    ADD CONSTRAINT chat_messages_seq_uq UNIQUE (session_id, seq);

ALTER TABLE ONLY support.chat_messages
    ADD CONSTRAINT chat_messages_client_uq UNIQUE (session_id, client_message_id);

ALTER TABLE ONLY support.chat_rate_windows
    ADD CONSTRAINT chat_rate_windows_pkey PRIMARY KEY (session_id, window_start);

ALTER TABLE ONLY support.chat_sessions
    ADD CONSTRAINT chat_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.chat_sessions
    ADD CONSTRAINT chat_sessions_client_key_uq UNIQUE (client_key);

ALTER TABLE ONLY support.chat_sessions
    ADD CONSTRAINT chat_sessions_ticket_uq UNIQUE (ticket_id);

ALTER TABLE ONLY support.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.contact_channel_log
    ADD CONSTRAINT contact_channel_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY support.contact_channel_log
    ADD CONSTRAINT contact_channel_log_revision_after_key UNIQUE (revision_after);

ALTER TABLE ONLY support.contact_channels
    ADD CONSTRAINT contact_channels_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY support.desk_commands
    ADD CONSTRAINT desk_commands_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY support.desk_macro_log
    ADD CONSTRAINT desk_macro_log_pkey PRIMARY KEY (macro_id, revision);

ALTER TABLE ONLY support.desk_macros
    ADD CONSTRAINT desk_macros_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.desk_macros
    ADD CONSTRAINT desk_macros_shortcode_key UNIQUE (shortcode);

ALTER TABLE ONLY support.desk_view_log
    ADD CONSTRAINT desk_view_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY support.desk_views
    ADD CONSTRAINT desk_views_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.desk_views
    ADD CONSTRAINT desk_views_owner_id_name_key UNIQUE (owner_id, name);

ALTER TABLE ONLY support.group_log
    ADD CONSTRAINT group_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.group_members
    ADD CONSTRAINT group_members_pkey PRIMARY KEY (group_id, user_id);

ALTER TABLE ONLY support.group_routing
    ADD CONSTRAINT group_routing_pkey PRIMARY KEY (group_id);

ALTER TABLE ONLY support.groups
    ADD CONSTRAINT groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.groups
    ADD CONSTRAINT groups_name_key UNIQUE (name);

ALTER TABLE ONLY support.guest_rate_windows
    ADD CONSTRAINT guest_rate_windows_pkey PRIMARY KEY (address_hash, window_start);

ALTER TABLE ONLY support.guest_requests
    ADD CONSTRAINT guest_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.guest_requests
    ADD CONSTRAINT guest_requests_client_key_uq UNIQUE (client_key);

ALTER TABLE ONLY support.guest_requests
    ADD CONSTRAINT guest_requests_token_id_uq UNIQUE (token_id);

ALTER TABLE ONLY support.guest_requests
    ADD CONSTRAINT guest_requests_access_id_uq UNIQUE (access_id);

ALTER TABLE ONLY support.help_centre_log
    ADD CONSTRAINT help_centre_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY support.help_centre_log
    ADD CONSTRAINT help_centre_log_revision_after_key UNIQUE (revision_after);

ALTER TABLE ONLY support.help_centre
    ADD CONSTRAINT help_centre_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY support.help_centre_translation_log
    ADD CONSTRAINT help_centre_translation_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY support.help_centre_translation
    ADD CONSTRAINT help_centre_translation_pkey PRIMARY KEY (article_id, version, language);

ALTER TABLE ONLY support.kb_article_versions
    ADD CONSTRAINT kb_article_versions_pkey PRIMARY KEY (id, version);

ALTER TABLE ONLY support.kb_articles
    ADD CONSTRAINT kb_articles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_audience_changes
    ADD CONSTRAINT kb_audience_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_categories
    ADD CONSTRAINT kb_categories_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_feedback
    ADD CONSTRAINT kb_feedback_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_feedback
    ADD CONSTRAINT kb_feedback_user_id_article_id_version_key UNIQUE (user_id, article_id, version);

ALTER TABLE ONLY support.kb_feedback
    ADD CONSTRAINT kb_feedback_user_id_client_request_id_key UNIQUE (user_id, client_request_id);

ALTER TABLE ONLY support.kb_library_log
    ADD CONSTRAINT kb_library_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_review_log
    ADD CONSTRAINT kb_review_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_reviews
    ADD CONSTRAINT kb_reviews_pkey PRIMARY KEY (article_id, revision);

ALTER TABLE ONLY support.kb_search_clicks
    ADD CONSTRAINT kb_search_clicks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_search_clicks
    ADD CONSTRAINT kb_search_clicks_request_uq UNIQUE (client_request_id);

ALTER TABLE ONLY support.kb_search_misses
    ADD CONSTRAINT kb_search_misses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_sections
    ADD CONSTRAINT kb_sections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_template_log
    ADD CONSTRAINT kb_template_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.kb_template_log
    ADD CONSTRAINT kb_template_log_revision_uq UNIQUE (template_id, revision);

ALTER TABLE ONLY support.kb_templates
    ADD CONSTRAINT kb_templates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.rating_requests
    ADD CONSTRAINT rating_requests_pkey PRIMARY KEY (ticket_id);

ALTER TABLE ONLY support.read_grant_reads
    ADD CONSTRAINT read_grant_reads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.read_grants
    ADD CONSTRAINT read_grants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.request_definition_log
    ADD CONSTRAINT request_definition_log_pkey PRIMARY KEY (kind, id, revision);

ALTER TABLE ONLY support.request_definitions
    ADD CONSTRAINT request_definitions_pkey PRIMARY KEY (kind, id);

ALTER TABLE ONLY support.routing_log
    ADD CONSTRAINT routing_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.safety_cases
    ADD CONSTRAINT safety_cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.safety_cases
    ADD CONSTRAINT safety_cases_reference_key UNIQUE (reference);

ALTER TABLE ONLY support.safety_cases
    ADD CONSTRAINT safety_cases_once UNIQUE (user_id, kind, request_key);

ALTER TABLE ONLY support.safety_cases
    ADD CONSTRAINT safety_cases_ticket_once UNIQUE (ticket_id);

ALTER TABLE ONLY support.sla_clocks
    ADD CONSTRAINT sla_clocks_pkey PRIMARY KEY (ticket_id, metric);

ALTER TABLE ONLY support.sla_policy_log
    ADD CONSTRAINT sla_policy_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY support.sla_policy_log
    ADD CONSTRAINT sla_policy_log_revision_after_key UNIQUE (revision_after);

ALTER TABLE ONLY support.sla_policy
    ADD CONSTRAINT sla_policy_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY support.staff_availability_log
    ADD CONSTRAINT staff_availability_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.staff
    ADD CONSTRAINT staff_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY support.staff_routing
    ADD CONSTRAINT staff_routing_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY support.staff_signatures
    ADD CONSTRAINT staff_signatures_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY support.survey_log
    ADD CONSTRAINT survey_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY support.surveys
    ADD CONSTRAINT surveys_pkey PRIMARY KEY (survey_id);

ALTER TABLE ONLY support.ticket_attachments
    ADD CONSTRAINT ticket_attachments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.ticket_attachments
    ADD CONSTRAINT ticket_attachments_owner_id_client_request_id_key UNIQUE (owner_id, client_request_id);

ALTER TABLE ONLY support.ticket_events
    ADD CONSTRAINT ticket_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.ticket_field_values
    ADD CONSTRAINT ticket_field_values_pkey PRIMARY KEY (ticket_id);

ALTER TABLE ONLY support.ticket_groups
    ADD CONSTRAINT ticket_groups_pkey PRIMARY KEY (ticket_id);

ALTER TABLE ONLY support.ticket_lifecycle
    ADD CONSTRAINT ticket_lifecycle_pkey PRIMARY KEY (ticket_id);

CREATE INDEX ticket_links_orders_idx ON support.ticket_links USING btree (ticket_id) WHERE (kind = 'order'::text);

ALTER TABLE ONLY support.ticket_merges
    ADD CONSTRAINT ticket_merges_pkey PRIMARY KEY (source_id);

ALTER TABLE ONLY support.ticket_properties
    ADD CONSTRAINT ticket_properties_pkey PRIMARY KEY (ticket_id);

ALTER TABLE ONLY support.ticket_property_log
    ADD CONSTRAINT ticket_property_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.ticket_ratings
    ADD CONSTRAINT ticket_ratings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.ticket_ratings
    ADD CONSTRAINT ticket_ratings_ticket_id_key UNIQUE (ticket_id);

ALTER TABLE ONLY support.ticket_routing
    ADD CONSTRAINT ticket_routing_pkey PRIMARY KEY (ticket_id);

ALTER TABLE ONLY support.ticket_sources
    ADD CONSTRAINT ticket_sources_pkey PRIMARY KEY (ticket_id);

ALTER TABLE ONLY support.ticket_sources
    ADD CONSTRAINT ticket_sources_session_uq UNIQUE (chat_session_id);

ALTER TABLE ONLY support.ticket_verification_checks
    ADD CONSTRAINT ticket_verification_checks_pkey PRIMARY KEY (ticket_id, kind, value_digest);

ALTER TABLE ONLY support.tickets
    ADD CONSTRAINT tickets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.verification_audit
    ADD CONSTRAINT verification_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY support.write_receipts
    ADD CONSTRAINT write_receipts_pkey PRIMARY KEY (procedure, actor_id, client_request_id);

CREATE INDEX case_files_ticket_created_idx ON support.case_files USING btree (ticket_id, created_at DESC);

CREATE INDEX chat_sessions_open_idx ON support.chat_sessions USING btree (created_at) WHERE (status <> 'closed'::text);

CREATE INDEX comments_ticket_created_idx ON support.comments USING btree (ticket_id, created_at);

CREATE INDEX desk_views_shared_idx ON support.desk_views USING btree (shared);

CREATE INDEX group_log_group_idx ON support.group_log USING btree (group_id, id);

CREATE INDEX group_members_user_idx ON support.group_members USING btree (user_id);

CREATE INDEX guest_requests_erase_after_idx ON support.guest_requests USING btree (erase_after) WHERE (erased_at IS NULL);

CREATE INDEX kb_articles_published_idx ON support.kb_articles USING btree (id) WHERE (published = true);

CREATE UNIQUE INDEX kb_audience_changes_article_revision_idx ON support.kb_audience_changes USING btree (article_id, to_revision);

CREATE INDEX kb_feedback_reader_at_idx ON support.kb_feedback USING btree (user_id, created_at);

CREATE INDEX kb_review_log_article_idx ON support.kb_review_log USING btree (article_id, id);

CREATE INDEX kb_sections_category_idx ON support.kb_sections USING btree (category_id);

CREATE INDEX rating_requests_pending_idx ON support.rating_requests USING btree (resolved_at) WHERE (published_at IS NULL);

CREATE INDEX read_grant_reads_ticket_idx ON support.read_grant_reads USING btree (ticket_id, id DESC);

CREATE INDEX read_grants_ticket_idx ON support.read_grants USING btree (ticket_id, id DESC);

CREATE INDEX routing_log_subject_idx ON support.routing_log USING btree (subject, id);

CREATE INDEX safety_cases_user_idx ON support.safety_cases USING btree (user_id, acknowledged_at DESC);

CREATE INDEX staff_availability_log_user_idx ON support.staff_availability_log USING btree (user_id, id);

CREATE UNIQUE INDEX surveys_one_active_idx ON support.surveys USING btree (active) WHERE active;

CREATE INDEX ticket_attachments_ticket_idx ON support.ticket_attachments USING btree (ticket_id);

CREATE INDEX ticket_attachments_scanning_idx ON support.ticket_attachments USING btree (created_at) WHERE (scan_state = 'scanning'::text);

CREATE UNIQUE INDEX ticket_events_ticket_sequence_idx ON support.ticket_events USING btree (ticket_id, sequence);

CREATE INDEX ticket_events_ticket_occurred_idx ON support.ticket_events USING btree (ticket_id, occurred_at);

CREATE INDEX ticket_lifecycle_follows_idx ON support.ticket_lifecycle USING btree (follows_ticket_id) WHERE (follows_ticket_id IS NOT NULL);

ALTER TABLE ONLY support.ticket_links
    ADD CONSTRAINT ticket_links_pkey PRIMARY KEY (ticket_id, kind, record_id);

CREATE INDEX ticket_merges_survivor_idx ON support.ticket_merges USING btree (survivor_id);

CREATE INDEX ticket_properties_labels_idx ON support.ticket_properties USING gin (labels);

CREATE INDEX ticket_property_log_ticket_idx ON support.ticket_property_log USING btree (ticket_id, id);

CREATE INDEX tickets_user_created_idx ON support.tickets USING btree (user_id, created_at DESC);

CREATE INDEX tickets_queue_idx ON support.tickets USING btree (status, created_at) WHERE (status = ANY (ARRAY['open'::text, 'pending'::text]));

CREATE INDEX verification_audit_ticket_idx ON support.verification_audit USING btree (ticket_id, action);

CREATE TRIGGER attachment_settings_log_append_only_trg BEFORE DELETE OR UPDATE ON support.attachment_settings_log FOR EACH ROW EXECUTE FUNCTION support.attachment_settings_log_append_only();

CREATE TRIGGER case_files_immutable_trg BEFORE DELETE OR UPDATE ON support.case_files FOR EACH ROW EXECUTE FUNCTION support.case_files_immutable();

CREATE TRIGGER contact_channel_log_append_only_trg BEFORE DELETE OR UPDATE ON support.contact_channel_log FOR EACH ROW EXECUTE FUNCTION support.contact_channel_log_append_only();

CREATE TRIGGER desk_macro_log_append_only_trg BEFORE DELETE OR UPDATE ON support.desk_macro_log FOR EACH ROW EXECUTE FUNCTION support.desk_macro_log_append_only();

CREATE TRIGGER desk_view_log_append_only_trg BEFORE DELETE OR UPDATE ON support.desk_view_log FOR EACH ROW EXECUTE FUNCTION support.desk_view_log_append_only();

CREATE TRIGGER help_centre_languages_ok_trg BEFORE INSERT OR UPDATE ON support.help_centre FOR EACH ROW EXECUTE FUNCTION support.help_centre_languages_ok();

CREATE TRIGGER help_centre_log_append_only_trg BEFORE DELETE OR UPDATE ON support.help_centre_log FOR EACH ROW EXECUTE FUNCTION support.help_centre_log_append_only();

CREATE TRIGGER help_centre_translation_log_append_only_trg BEFORE DELETE OR UPDATE ON support.help_centre_translation_log FOR EACH ROW EXECUTE FUNCTION support.help_centre_translation_log_append_only();

CREATE TRIGGER kb_article_versions_immutable_trg BEFORE INSERT OR DELETE OR UPDATE ON support.kb_article_versions FOR EACH ROW EXECUTE FUNCTION support.kb_article_versions_immutable();

CREATE CONSTRAINT TRIGGER kb_articles_version_locked_trg AFTER INSERT OR UPDATE ON support.kb_articles DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION support.kb_articles_version_locked();

CREATE TRIGGER kb_audience_changes_append_only_trg BEFORE DELETE OR UPDATE ON support.kb_audience_changes FOR EACH ROW EXECUTE FUNCTION support.kb_audience_changes_append_only();

CREATE TRIGGER kb_library_log_append_only_trg BEFORE DELETE OR UPDATE ON support.kb_library_log FOR EACH ROW EXECUTE FUNCTION support.kb_library_log_append_only();

CREATE TRIGGER kb_review_log_append_only_trg BEFORE DELETE OR UPDATE ON support.kb_review_log FOR EACH ROW EXECUTE FUNCTION support.kb_review_log_append_only();

CREATE TRIGGER kb_template_log_append_only_trg BEFORE DELETE OR UPDATE ON support.kb_template_log FOR EACH ROW EXECUTE FUNCTION support.kb_review_log_append_only();

CREATE TRIGGER read_grant_reads_append_only_trg BEFORE DELETE OR UPDATE ON support.read_grant_reads FOR EACH ROW EXECUTE FUNCTION support.read_grants_append_only();

CREATE TRIGGER read_grants_append_only_trg BEFORE DELETE OR UPDATE ON support.read_grants FOR EACH ROW EXECUTE FUNCTION support.read_grants_append_only();

CREATE TRIGGER request_definition_log_append_only_trg BEFORE DELETE OR UPDATE ON support.request_definition_log FOR EACH ROW EXECUTE FUNCTION support.request_definition_log_append_only();

CREATE TRIGGER safety_cases_append_only_trg BEFORE DELETE OR UPDATE ON support.safety_cases FOR EACH ROW EXECUTE FUNCTION support.safety_cases_append_only();

CREATE TRIGGER sla_policy_log_append_only_trg BEFORE DELETE OR UPDATE ON support.sla_policy_log FOR EACH ROW EXECUTE FUNCTION support.sla_policy_log_append_only();

CREATE TRIGGER survey_log_append_only_trg BEFORE DELETE OR UPDATE ON support.survey_log FOR EACH ROW EXECUTE FUNCTION support.survey_log_append_only();

CREATE TRIGGER ticket_events_append_only_trg BEFORE DELETE OR UPDATE ON support.ticket_events FOR EACH ROW EXECUTE FUNCTION support.ticket_events_append_only();

CREATE TRIGGER ticket_links_append_only BEFORE DELETE OR UPDATE ON support.ticket_links FOR EACH ROW EXECUTE FUNCTION support.ticket_links_append_only();

CREATE TRIGGER ticket_verification_checks_append_only_trg BEFORE DELETE OR UPDATE ON support.ticket_verification_checks FOR EACH ROW EXECUTE FUNCTION support.ticket_verification_append_only();

CREATE TRIGGER tickets_record_rating_request AFTER UPDATE OF status ON support.tickets FOR EACH ROW EXECUTE FUNCTION support.tickets_record_rating_request();

CREATE TRIGGER tickets_status_transition_trg BEFORE UPDATE ON support.tickets FOR EACH ROW EXECUTE FUNCTION support.tickets_status_transition();

CREATE TRIGGER verification_audit_append_only_trg BEFORE DELETE OR UPDATE ON support.verification_audit FOR EACH ROW EXECUTE FUNCTION support.ticket_verification_append_only();

ALTER TABLE ONLY support.comments
    ADD CONSTRAINT comments_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.ticket_events
    ADD CONSTRAINT ticket_events_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.case_files
    ADD CONSTRAINT case_files_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.ticket_ratings
    ADD CONSTRAINT ticket_ratings_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.ticket_attachments
    ADD CONSTRAINT ticket_attachments_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.kb_feedback
    ADD CONSTRAINT kb_feedback_article_id_version_fkey FOREIGN KEY (article_id, version) REFERENCES support.kb_article_versions(id, version) ON DELETE RESTRICT;

ALTER TABLE ONLY support.group_members
    ADD CONSTRAINT group_members_group_id_fkey FOREIGN KEY (group_id) REFERENCES support.groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.ticket_groups
    ADD CONSTRAINT ticket_groups_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.ticket_groups
    ADD CONSTRAINT ticket_groups_group_id_fkey FOREIGN KEY (group_id) REFERENCES support.groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.ticket_properties
    ADD CONSTRAINT ticket_properties_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.ticket_lifecycle
    ADD CONSTRAINT ticket_lifecycle_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.ticket_lifecycle
    ADD CONSTRAINT ticket_lifecycle_follows_ticket_id_fkey FOREIGN KEY (follows_ticket_id) REFERENCES support.tickets(id);

ALTER TABLE ONLY support.rating_requests
    ADD CONSTRAINT rating_requests_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.ticket_merges
    ADD CONSTRAINT ticket_merges_source_id_fkey FOREIGN KEY (source_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.ticket_merges
    ADD CONSTRAINT ticket_merges_survivor_id_fkey FOREIGN KEY (survivor_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.kb_feedback
    ADD CONSTRAINT kb_feedback_ticket_fk FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.help_centre_translation
    ADD CONSTRAINT help_centre_translation_article_id_version_fkey FOREIGN KEY (article_id, version) REFERENCES support.kb_article_versions(id, version) ON DELETE RESTRICT;

ALTER TABLE ONLY support.kb_sections
    ADD CONSTRAINT kb_sections_category_id_fkey FOREIGN KEY (category_id) REFERENCES support.kb_categories(id);

ALTER TABLE ONLY support.kb_article_versions
    ADD CONSTRAINT kb_article_versions_section_fk FOREIGN KEY (section_id) REFERENCES support.kb_sections(id);

ALTER TABLE ONLY support.ticket_field_values
    ADD CONSTRAINT ticket_field_values_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id);

ALTER TABLE ONLY support.ticket_verification_checks
    ADD CONSTRAINT ticket_verification_checks_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.verification_audit
    ADD CONSTRAINT verification_audit_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.group_routing
    ADD CONSTRAINT group_routing_group_id_fkey FOREIGN KEY (group_id) REFERENCES support.groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.ticket_routing
    ADD CONSTRAINT ticket_routing_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.chat_messages
    ADD CONSTRAINT chat_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES support.chat_sessions(id);

ALTER TABLE ONLY support.chat_rate_windows
    ADD CONSTRAINT chat_rate_windows_session_id_fkey FOREIGN KEY (session_id) REFERENCES support.chat_sessions(id);

ALTER TABLE ONLY support.chat_enquiries
    ADD CONSTRAINT chat_enquiries_session_id_fkey FOREIGN KEY (session_id) REFERENCES support.chat_sessions(id);

ALTER TABLE ONLY support.ticket_sources
    ADD CONSTRAINT ticket_sources_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id);

ALTER TABLE ONLY support.ticket_sources
    ADD CONSTRAINT ticket_sources_chat_session_id_fkey FOREIGN KEY (chat_session_id) REFERENCES support.chat_sessions(id);

ALTER TABLE ONLY support.safety_cases
    ADD CONSTRAINT safety_cases_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.ticket_links
    ADD CONSTRAINT ticket_links_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.sla_clocks
    ADD CONSTRAINT sla_clocks_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE CASCADE;

ALTER TABLE ONLY support.read_grants
    ADD CONSTRAINT read_grants_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY support.read_grant_reads
    ADD CONSTRAINT read_grant_reads_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES support.tickets(id) ON DELETE RESTRICT;
