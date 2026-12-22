-- svc-academy: the whole database as of 55 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TYPE academy.ambassador_status AS ENUM (
    'active',
    'frozen'
);

CREATE TYPE academy.attendee_role AS ENUM (
    'host',
    'speaker',
    'attendee'
);

CREATE TYPE academy.residency_status AS ENUM (
    'applied',
    'accepted',
    'rejected',
    'withdrawn'
);

CREATE TYPE academy.room_access AS ENUM (
    'free',
    'staked',
    'invite'
);

CREATE TYPE academy.room_kind AS ENUM (
    'general',
    'futures',
    'options',
    'meme_war_room',
    'forex',
    'defi_lab',
    'merchant_clinic'
);

CREATE TYPE academy.season_status AS ENUM (
    'scheduled',
    'live',
    'frozen',
    'ended'
);

CREATE TYPE academy.session_status AS ENUM (
    'scheduled',
    'live',
    'ended',
    'cancelled'
);

CREATE TABLE academy.access_grant_events (
    grant_id uuid NOT NULL,
    n integer NOT NULL,
    kind text NOT NULL,
    key text NOT NULL,
    reason text,
    actor_id uuid,
    expires_at timestamp with time zone,
    at timestamp with time zone NOT NULL,
    CONSTRAINT access_grant_events_actor_chk CHECK (((kind = 'expired'::text) = (actor_id IS NULL))),
    CONSTRAINT access_grant_events_kind_chk CHECK ((kind = ANY (ARRAY['granted'::text, 'expired'::text, 'revoked'::text, 'reinstated'::text]))),
    CONSTRAINT access_grant_events_n_chk CHECK ((n > 0))
);

CREATE TABLE academy.access_grants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    path_slug text NOT NULL,
    source text NOT NULL,
    reason text,
    starts_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone,
    state text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT access_grants_reason_chk CHECK (((source <> 'staff'::text) OR (char_length(btrim(COALESCE(reason, ''::text))) > 0))),
    CONSTRAINT access_grants_source_chk CHECK ((source = ANY (ARRAY['free'::text, 'purchase'::text, 'staff'::text, 'bundle'::text, 'membership'::text]))),
    CONSTRAINT access_grants_state_chk CHECK ((state = ANY (ARRAY['granted'::text, 'expired'::text, 'revoked'::text]))),
    CONSTRAINT access_grants_window_chk CHECK (((expires_at IS NULL) OR (expires_at > starts_at)))
);

CREATE TABLE academy.ambassadors (
    user_id uuid NOT NULL,
    status academy.ambassador_status DEFAULT 'active'::academy.ambassador_status NOT NULL,
    appointed_by uuid NOT NULL,
    appointed_at timestamp with time zone DEFAULT now() NOT NULL,
    frozen_at timestamp with time zone,
    frozen_by uuid,
    freeze_reason text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ambassadors_freeze_shape_ck CHECK ((((status = 'active'::academy.ambassador_status) AND (frozen_at IS NULL) AND (frozen_by IS NULL) AND (freeze_reason IS NULL)) OR ((status = 'frozen'::academy.ambassador_status) AND (frozen_at IS NOT NULL) AND (frozen_by IS NOT NULL) AND (freeze_reason IS NOT NULL) AND (char_length(TRIM(BOTH FROM freeze_reason)) > 0))))
);

CREATE TABLE academy.assessment_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    slug text NOT NULL,
    client_attempt_id text NOT NULL,
    score integer NOT NULL,
    max_score integer NOT NULL,
    passed boolean NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    hidden_until timestamp with time zone,
    voided_at timestamp with time zone,
    voided_by uuid,
    void_reason text,
    CONSTRAINT assessment_attempts_void_chk CHECK ((((voided_at IS NULL) AND (voided_by IS NULL) AND (void_reason IS NULL)) OR ((voided_at IS NOT NULL) AND (voided_by IS NOT NULL) AND (char_length(btrim(COALESCE(void_reason, ''::text))) > 0))))
);

CREATE TABLE academy.assignment_bulk_grades (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    sha256 text NOT NULL,
    actor uuid NOT NULL,
    result jsonb NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT assignment_bulk_grades_sha_chk CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE academy.assignment_feedback_reads (
    grade_event_id uuid NOT NULL,
    user_id uuid NOT NULL,
    read_at timestamp with time zone NOT NULL
);

CREATE TABLE academy.assignment_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    user_id uuid NOT NULL,
    sha256 text NOT NULL,
    file_name text NOT NULL,
    content_type text NOT NULL,
    bytes bigint NOT NULL,
    object_key text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT assignment_files_bytes_chk CHECK ((bytes > 0)),
    CONSTRAINT assignment_files_sha_chk CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE academy.assignment_grade_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    submission_id uuid NOT NULL,
    n integer NOT NULL,
    score numeric(8,2) NOT NULL,
    points numeric(8,2) NOT NULL,
    comment text,
    actor uuid NOT NULL,
    reason text,
    at timestamp with time zone NOT NULL,
    bulk_id uuid,
    CONSTRAINT assignment_grade_events_n_chk CHECK ((n > 0)),
    CONSTRAINT assignment_grade_events_override_chk CHECK (((n = 1) OR (reason IS NOT NULL))),
    CONSTRAINT assignment_grade_events_score_chk CHECK (((score >= (0)::numeric) AND (score <= points)))
);

CREATE TABLE academy.assignment_grader_leases (
    submission_id uuid NOT NULL,
    holder uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE academy.assignment_review_steps (
    item_id uuid NOT NULL,
    revision integer NOT NULL,
    peer boolean NOT NULL,
    peer_count integer,
    self boolean NOT NULL,
    rubric_id uuid,
    saved_by uuid NOT NULL,
    saved_at timestamp with time zone NOT NULL,
    CONSTRAINT assignment_review_steps_count_chk CHECK (((peer_count IS NULL) OR ((peer_count >= 1) AND (peer_count <= 20)))),
    CONSTRAINT assignment_review_steps_revision_chk CHECK ((revision > 0)),
    CONSTRAINT assignment_review_steps_rubric_chk CHECK (((NOT (peer OR self)) OR (rubric_id IS NOT NULL)))
);

CREATE TABLE academy.assignment_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    reviewer_id uuid NOT NULL,
    author_id uuid NOT NULL,
    version integer NOT NULL,
    rubric_id uuid NOT NULL,
    marks jsonb,
    total numeric(10,2),
    allocated_at timestamp with time zone NOT NULL,
    reviewed_at timestamp with time zone,
    CONSTRAINT assignment_reviews_done_chk CHECK ((((marks IS NULL) = (reviewed_at IS NULL)) AND ((marks IS NULL) = (total IS NULL))))
);

CREATE TABLE academy.assignment_rubrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    criteria jsonb NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT assignment_rubrics_criteria_chk CHECK (((jsonb_typeof(criteria) = 'array'::text) AND (jsonb_array_length(criteria) > 0)))
);

CREATE TABLE academy.assignment_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    user_id uuid NOT NULL,
    version integer NOT NULL,
    state text NOT NULL,
    text text,
    file_id uuid,
    submitted_at timestamp with time zone NOT NULL,
    CONSTRAINT assignment_submissions_answer_chk CHECK (((text IS NOT NULL) OR (file_id IS NOT NULL))),
    CONSTRAINT assignment_submissions_state_chk CHECK ((state = ANY (ARRAY['draft'::text, 'submitted'::text, 'pending_review'::text, 'graded'::text, 'returned'::text, 'withdrawn'::text]))),
    CONSTRAINT assignment_submissions_version_chk CHECK ((version > 0))
);

CREATE TABLE academy.bulk_email_recipients (
    email_id uuid NOT NULL,
    user_id uuid NOT NULL,
    state text NOT NULL,
    CONSTRAINT bulk_email_recipients_state_chk CHECK ((state = ANY (ARRAY['not_sent'::text, 'sent'::text, 'skipped_opted_out'::text, 'skipped_inactive'::text])))
);

CREATE TABLE academy.bulk_emails (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key text NOT NULL,
    path text NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    inactive_days integer NOT NULL,
    state text NOT NULL,
    refusal text,
    actor_id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT bulk_emails_state_chk CHECK ((state = ANY (ARRAY['refused'::text, 'sent'::text]))),
    CONSTRAINT bulk_emails_subject_chk CHECK ((char_length(btrim(subject)) > 0))
);

CREATE TABLE academy.bulk_enrol_uploads (
    key text NOT NULL,
    path text NOT NULL,
    rows jsonb NOT NULL,
    reason text NOT NULL,
    actor_id uuid NOT NULL,
    at timestamp with time zone NOT NULL
);

CREATE TABLE academy.cert_design_revisions (
    cert_id text NOT NULL,
    revision integer NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    signatories jsonb NOT NULL,
    disclaimer text,
    language text NOT NULL,
    size text NOT NULL,
    effort_hours text,
    saved_by uuid NOT NULL,
    reason text NOT NULL,
    saved_at timestamp with time zone NOT NULL,
    CONSTRAINT cert_design_revisions_reason_chk CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500))),
    CONSTRAINT cert_design_revisions_revision_chk CHECK ((revision >= 1)),
    CONSTRAINT cert_design_revisions_signatories_chk CHECK ((jsonb_typeof(signatories) = 'array'::text)),
    CONSTRAINT cert_design_revisions_size_chk CHECK ((size = ANY (ARRAY['a4'::text, 'letter'::text])))
);

CREATE TABLE academy.cert_designs (
    cert_id text NOT NULL,
    revision integer NOT NULL,
    active_revision integer,
    activated_by uuid,
    activated_at timestamp with time zone,
    activate_reason text
);

CREATE TABLE academy.cert_enrollments (
    user_id uuid NOT NULL,
    path_slug text NOT NULL,
    enrolled_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    left_at timestamp with time zone,
    leave_request_id text
);

CREATE TABLE academy.cert_exceptions (
    public_id text NOT NULL,
    user_id uuid NOT NULL,
    cert_id text NOT NULL,
    proposed_by text NOT NULL,
    approved_by text NOT NULL,
    granted_by uuid NOT NULL,
    reason text NOT NULL,
    granted_at timestamp with time zone NOT NULL,
    CONSTRAINT cert_exceptions_reason_chk CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE TABLE academy.cert_grants (
    user_id uuid NOT NULL,
    cert_id text NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key text NOT NULL,
    public_id text DEFAULT encode(public.gen_random_bytes(16), 'hex'::text) NOT NULL,
    status text DEFAULT 'valid'::text NOT NULL,
    holder_name text,
    holder_consent_at timestamp with time zone,
    design_revision integer,
    CONSTRAINT cert_grants_holder_consent_chk CHECK ((((holder_name IS NULL) AND (holder_consent_at IS NULL)) OR ((holder_name IS NOT NULL) AND (holder_consent_at IS NOT NULL)))),
    CONSTRAINT cert_grants_status_chk CHECK ((status = ANY (ARRAY['valid'::text, 'revoked'::text])))
);

CREATE TABLE academy.cert_holder_name_requests (
    user_id uuid NOT NULL,
    client_request_id text NOT NULL,
    public_id text NOT NULL,
    holder_name text,
    consent_at timestamp with time zone
);

CREATE TABLE academy.cert_issue_pending (
    user_id uuid NOT NULL,
    cert_id text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE academy.cert_issue_rule_events (
    cert_id text NOT NULL,
    revision integer NOT NULL,
    mode text NOT NULL,
    delay_minutes integer,
    actor uuid NOT NULL,
    reason text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT cert_issue_rule_events_mode_chk CHECK ((mode = ANY (ARRAY['manual'::text, 'automatic'::text, 'delayed'::text])))
);

CREATE TABLE academy.cert_issue_rules (
    cert_id text NOT NULL,
    mode text NOT NULL,
    delay_minutes integer,
    revision integer NOT NULL,
    updated_by uuid NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT cert_issue_rules_delay_chk CHECK (((mode = 'delayed'::text) = (delay_minutes IS NOT NULL))),
    CONSTRAINT cert_issue_rules_delay_range_chk CHECK (((delay_minutes IS NULL) OR ((delay_minutes >= 1) AND (delay_minutes <= 525600)))),
    CONSTRAINT cert_issue_rules_mode_chk CHECK ((mode = ANY (ARRAY['manual'::text, 'automatic'::text, 'delayed'::text]))),
    CONSTRAINT cert_issue_rules_revision_chk CHECK ((revision > 0))
);

CREATE TABLE academy.cert_issued_exports (
    n integer NOT NULL,
    csv text NOT NULL,
    sha256 text NOT NULL,
    rows integer NOT NULL,
    made_by uuid NOT NULL,
    made_at timestamp with time zone NOT NULL,
    CONSTRAINT cert_issued_exports_n_chk CHECK ((n >= 1)),
    CONSTRAINT cert_issued_exports_sha256_chk CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE academy.cert_item_completions (
    user_id uuid NOT NULL,
    item_slug text NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE academy.cert_revocations (
    public_id text NOT NULL,
    user_id uuid NOT NULL,
    cert_id text NOT NULL,
    proposed_by text NOT NULL,
    approved_by text NOT NULL,
    revoked_by uuid NOT NULL,
    reason text NOT NULL,
    revoked_at timestamp with time zone NOT NULL,
    CONSTRAINT cert_revocations_reason_chk CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE TABLE academy.course_assignments (
    item_id uuid NOT NULL,
    revision integer NOT NULL,
    instructions text NOT NULL,
    points numeric(8,2) NOT NULL,
    due_at timestamp with time zone,
    text_mode text NOT NULL,
    file_mode text NOT NULL,
    saved_by uuid NOT NULL,
    saved_at timestamp with time zone NOT NULL,
    withdrawn_at timestamp with time zone,
    withdrawn_by uuid,
    withdraw_reason text,
    CONSTRAINT course_assignments_modes_chk CHECK (((text_mode = ANY (ARRAY['off'::text, 'optional'::text, 'required'::text])) AND (file_mode = ANY (ARRAY['off'::text, 'optional'::text, 'required'::text])) AND (NOT ((text_mode = 'off'::text) AND (file_mode = 'off'::text))))),
    CONSTRAINT course_assignments_points_chk CHECK ((points > (0)::numeric)),
    CONSTRAINT course_assignments_revision_chk CHECK ((revision > 0)),
    CONSTRAINT course_assignments_withdrawn_chk CHECK (((withdrawn_at IS NULL) = (withdraw_reason IS NULL)))
);

CREATE TABLE academy.course_conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    learner_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_message_at timestamp with time zone NOT NULL,
    learner_read_at timestamp with time zone,
    staff_read_at timestamp with time zone
);

CREATE TABLE academy.course_email_optouts (
    user_id uuid NOT NULL,
    path text NOT NULL,
    opted_out boolean NOT NULL,
    at timestamp with time zone NOT NULL
);

CREATE TABLE academy.course_enrolment_terms (
    path text NOT NULL,
    seat_cap integer,
    opens_at timestamp with time zone,
    closes_at timestamp with time zone,
    visibility text DEFAULT 'published'::text NOT NULL,
    reason text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT course_enrolment_terms_reason_chk CHECK ((char_length(btrim(reason)) > 0)),
    CONSTRAINT course_enrolment_terms_seat_cap_chk CHECK (((seat_cap IS NULL) OR (seat_cap > 0))),
    CONSTRAINT course_enrolment_terms_visibility_chk CHECK ((visibility = ANY (ARRAY['published'::text, 'hidden'::text, 'unpublished'::text]))),
    CONSTRAINT course_enrolment_terms_window_chk CHECK (((opens_at IS NULL) OR (closes_at IS NULL) OR (opens_at < closes_at)))
);

CREATE TABLE academy.course_enrolments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    user_id uuid NOT NULL,
    track text NOT NULL,
    enrolled_at timestamp with time zone NOT NULL,
    left_at timestamp with time zone,
    CONSTRAINT course_enrolments_left_chk CHECK (((left_at IS NULL) OR (left_at >= enrolled_at))),
    CONSTRAINT course_enrolments_track_chk CHECK ((track = ANY (ARRAY['audit'::text, 'certificate'::text])))
);

CREATE TABLE academy.course_events (
    course_id uuid NOT NULL,
    revision integer NOT NULL,
    kind text NOT NULL,
    from_state text,
    to_state text NOT NULL,
    actor uuid NOT NULL,
    reason text,
    at timestamp with time zone NOT NULL,
    CONSTRAINT course_events_kind_chk CHECK ((kind = ANY (ARRAY['created'::text, 'updated'::text, 'state'::text, 'outline'::text, 'lesson'::text, 'topics'::text, 'withdrawn'::text, 'price_withdrawn'::text]))),
    CONSTRAINT course_events_reason_chk CHECK (((kind <> 'state'::text) OR (char_length(btrim(COALESCE(reason, ''::text))) > 0)))
);

CREATE TABLE academy.course_grade_reports (
    course_id uuid NOT NULL,
    n integer NOT NULL,
    csv text NOT NULL,
    sha256 text NOT NULL,
    rows integer NOT NULL,
    made_by uuid NOT NULL,
    made_at timestamp with time zone NOT NULL,
    CONSTRAINT course_grade_reports_n_chk CHECK ((n >= 1)),
    CONSTRAINT course_grade_reports_sha256_chk CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE academy.course_grading_policies (
    course_id uuid NOT NULL,
    revision integer NOT NULL,
    types jsonb NOT NULL,
    reason text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT course_grading_policies_revision_chk CHECK ((revision >= 1))
);

CREATE TABLE academy.course_grading_policy_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    revision integer NOT NULL,
    types jsonb NOT NULL,
    reason text NOT NULL,
    actor_id uuid NOT NULL,
    at timestamp with time zone NOT NULL
);

CREATE TABLE academy.course_invitations (
    key text NOT NULL,
    path text NOT NULL,
    address_hash text NOT NULL,
    address_mask text NOT NULL,
    reason text NOT NULL,
    invited_by uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT course_invitations_reason_chk CHECK ((char_length(btrim(reason)) > 0))
);

CREATE TABLE academy.course_item_captions (
    item_id uuid NOT NULL,
    media_id uuid NOT NULL,
    language text NOT NULL,
    label text NOT NULL,
    format text NOT NULL,
    source text NOT NULL,
    cues jsonb NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT course_item_captions_format_chk CHECK ((format = ANY (ARRAY['srt'::text, 'vtt'::text])))
);

CREATE TABLE academy.course_item_extensions (
    item_id uuid NOT NULL,
    user_id uuid NOT NULL,
    due_at timestamp with time zone NOT NULL,
    reason text NOT NULL,
    granted_by uuid NOT NULL,
    granted_at timestamp with time zone NOT NULL
);

CREATE TABLE academy.course_item_prerequisite_sets (
    item_id uuid NOT NULL,
    reason text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL
);

CREATE TABLE academy.course_item_prerequisites (
    item_id uuid NOT NULL,
    prerequisite_id uuid NOT NULL,
    CONSTRAINT course_item_prerequisites_self_chk CHECK ((item_id <> prerequisite_id))
);

CREATE TABLE academy.course_item_rule_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    kind text NOT NULL,
    user_id uuid,
    detail jsonb NOT NULL,
    reason text NOT NULL,
    actor_id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT course_item_rule_events_kind_chk CHECK ((kind = ANY (ARRAY['prerequisites'::text, 'extension'::text])))
);

CREATE TABLE academy.course_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    section_id uuid NOT NULL,
    "position" integer NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    indent integer DEFAULT 0 NOT NULL,
    url text,
    live_revision integer,
    live_course_revision integer,
    copied_from uuid,
    copied_at_revision integer,
    CONSTRAINT course_items_indent_chk CHECK (((indent >= 0) AND (indent <= 2))),
    CONSTRAINT course_items_kind_chk CHECK ((kind = ANY (ARRAY['lesson'::text, 'video'::text, 'file'::text, 'quiz'::text, 'assignment'::text, 'discussion'::text, 'link'::text, 'subheader'::text]))),
    CONSTRAINT course_items_title_chk CHECK ((char_length(btrim(title)) > 0)),
    CONSTRAINT course_items_url_chk CHECK ((((kind = 'link'::text) = (url IS NOT NULL)) AND ((url IS NULL) OR (url ~~ 'https://%'::text))))
);

CREATE TABLE academy.course_late_policies (
    course_id uuid NOT NULL,
    revision integer NOT NULL,
    grace_hours numeric(8,2),
    deduction_per_day numeric(5,4),
    reason text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT course_late_policies_pair_chk CHECK (((grace_hours IS NULL) = (deduction_per_day IS NULL))),
    CONSTRAINT course_late_policies_revision_chk CHECK ((revision >= 1)),
    CONSTRAINT course_late_policies_values_chk CHECK (((grace_hours IS NULL) OR ((grace_hours >= (0)::numeric) AND (deduction_per_day > (0)::numeric) AND (deduction_per_day <= (1)::numeric))))
);

CREATE TABLE academy.course_late_policy_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    revision integer NOT NULL,
    grace_hours numeric(8,2),
    deduction_per_day numeric(5,4),
    reason text NOT NULL,
    actor_id uuid NOT NULL,
    at timestamp with time zone NOT NULL
);

CREATE TABLE academy.course_media (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    kind text NOT NULL,
    sha256 text NOT NULL,
    file_name text NOT NULL,
    content_type text NOT NULL,
    bytes bigint NOT NULL,
    object_key text NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    refusal text,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    confirmed_at timestamp with time zone,
    CONSTRAINT course_media_bytes_chk CHECK ((bytes > 0)),
    CONSTRAINT course_media_kind_chk CHECK ((kind = ANY (ARRAY['video'::text, 'handout'::text]))),
    CONSTRAINT course_media_sha_chk CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT course_media_state_chk CHECK ((state = ANY (ARRAY['pending'::text, 'ready'::text, 'refused'::text])))
);

CREATE TABLE academy.course_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    sender text NOT NULL,
    sender_id uuid NOT NULL,
    body text NOT NULL,
    client_request_id text NOT NULL,
    sent_at timestamp with time zone NOT NULL,
    CONSTRAINT course_messages_body_chk CHECK ((length(btrim(body)) >= 1)),
    CONSTRAINT course_messages_sender_chk CHECK ((sender = ANY (ARRAY['learner'::text, 'staff'::text])))
);

CREATE TABLE academy.course_pacing (
    course_id uuid NOT NULL,
    pacing text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT course_pacing_chk CHECK ((pacing = ANY (ARRAY['self_paced'::text, 'instructor_paced'::text])))
);

CREATE TABLE academy.course_private_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    key_sha256 text NOT NULL,
    reason text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    revoke_reason text,
    CONSTRAINT course_private_links_key_chk CHECK ((key_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT course_private_links_reason_chk CHECK ((char_length(btrim(reason)) > 0)),
    CONSTRAINT course_private_links_revoked_chk CHECK ((((revoked_at IS NULL) = (revoked_by IS NULL)) AND ((revoked_at IS NULL) = (revoke_reason IS NULL))))
);

CREATE TABLE academy.course_purchases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    course_slug text NOT NULL,
    user_id uuid NOT NULL,
    n integer NOT NULL,
    purchase_key text NOT NULL,
    price numeric(38,18) NOT NULL,
    asset text NOT NULL,
    chain_id integer NOT NULL,
    token text NOT NULL,
    token_decimals integer NOT NULL,
    receiver text NOT NULL,
    payer text NOT NULL,
    from_block bigint NOT NULL,
    state text NOT NULL,
    tx_hash text,
    failure text,
    post_state text,
    post_reason text,
    ledger_tx_id text,
    refund_key text,
    refund_reason text,
    refund_actor uuid,
    refund_tx_hash text,
    refund_send_at timestamp with time zone,
    refund_ledger_tx_id text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    posted_at timestamp with time zone,
    refunded_at timestamp with time zone,
    CONSTRAINT course_purchases_hash_chk CHECK (((state = ANY (ARRAY['awaiting_signature'::text, 'abandoned'::text])) OR (tx_hash IS NOT NULL))),
    CONSTRAINT course_purchases_n_chk CHECK ((n > 0)),
    CONSTRAINT course_purchases_post_state_chk CHECK (((post_state IS NULL) OR (post_state = ANY (ARRAY['posting'::text, 'unknown'::text, 'refused'::text])))),
    CONSTRAINT course_purchases_posted_chk CHECK (((state <> ALL (ARRAY['posted'::text, 'refunding'::text, 'refunded'::text])) OR (ledger_tx_id IS NOT NULL))),
    CONSTRAINT course_purchases_price_chk CHECK ((price > (0)::numeric)),
    CONSTRAINT course_purchases_refund_chk CHECK (((state <> ALL (ARRAY['refunding'::text, 'refunded'::text])) OR ((refund_key IS NOT NULL) AND (refund_actor IS NOT NULL) AND (char_length(btrim(COALESCE(refund_reason, ''::text))) > 0)))),
    CONSTRAINT course_purchases_refunded_chk CHECK (((state <> 'refunded'::text) OR (refund_ledger_tx_id IS NOT NULL))),
    CONSTRAINT course_purchases_state_chk CHECK ((state = ANY (ARRAY['awaiting_signature'::text, 'abandoned'::text, 'submitted'::text, 'confirmed'::text, 'posted'::text, 'failed'::text, 'refunding'::text, 'refunded'::text])))
);

CREATE TABLE academy.course_quiz_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    user_id uuid NOT NULL,
    number integer NOT NULL,
    started_at timestamp with time zone NOT NULL,
    deadline_at timestamp with time zone,
    quiz jsonb NOT NULL,
    answers jsonb DEFAULT '{}'::jsonb NOT NULL,
    finished_at timestamp with time zone,
    state text NOT NULL,
    auto_score integer,
    max_score integer,
    essay_points jsonb,
    score integer,
    passed boolean,
    scored_by uuid,
    scored_at timestamp with time zone,
    CONSTRAINT course_quiz_attempts_finished_chk CHECK (((state = 'open'::text) = (finished_at IS NULL))),
    CONSTRAINT course_quiz_attempts_graded_chk CHECK (((state = 'graded'::text) = ((score IS NOT NULL) AND (passed IS NOT NULL)))),
    CONSTRAINT course_quiz_attempts_state_chk CHECK ((state = ANY (ARRAY['open'::text, 'pending_review'::text, 'graded'::text])))
);

CREATE TABLE academy.course_quiz_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    revision integer NOT NULL,
    kind text NOT NULL,
    reason text,
    actor_id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT course_quiz_events_kind_chk CHECK ((kind = ANY (ARRAY['saved'::text, 'published'::text, 'unpublished'::text, 'essay_scored'::text, 'key_fixed'::text])))
);

CREATE TABLE academy.course_quiz_score_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    attempt_id uuid NOT NULL,
    n integer NOT NULL,
    kind text NOT NULL,
    question_id text,
    revision integer,
    points jsonb NOT NULL,
    keys jsonb NOT NULL,
    previous_score integer NOT NULL,
    score integer NOT NULL,
    passed boolean NOT NULL,
    comment text,
    reason text NOT NULL,
    actor uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    file_sha256 text,
    file_line integer,
    CONSTRAINT course_quiz_score_events_kind_chk CHECK ((((kind = 'override'::text) AND (question_id IS NOT NULL)) OR ((kind = 'rescore'::text) AND (revision IS NOT NULL)) OR ((kind = 'curve'::text) AND (file_sha256 ~ '^[0-9a-f]{64}$'::text) AND (file_line > 0)))),
    CONSTRAINT course_quiz_score_events_n_chk CHECK ((n > 0)),
    CONSTRAINT course_quiz_score_events_score_chk CHECK (((score >= 0) AND (previous_score >= 0)))
);

CREATE TABLE academy.course_quizzes (
    item_id uuid NOT NULL,
    revision integer NOT NULL,
    state text NOT NULL,
    questions jsonb NOT NULL,
    pass_mark integer,
    attempt_limit integer,
    scoring_policy text,
    time_limit_seconds integer,
    review_mode text NOT NULL,
    access_code_hash text,
    ip_allow text[],
    saved_by uuid NOT NULL,
    saved_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    kind text DEFAULT 'quiz'::text NOT NULL,
    anonymous boolean DEFAULT false NOT NULL,
    results_visibility text DEFAULT 'always'::text NOT NULL,
    CONSTRAINT course_quizzes_attempt_limit_chk CHECK (((attempt_limit IS NULL) OR (attempt_limit > 0))),
    CONSTRAINT course_quizzes_kind_chk CHECK (((kind = ANY (ARRAY['quiz'::text, 'survey'::text])) AND ((kind = 'survey'::text) OR (NOT anonymous)) AND (results_visibility = ANY (ARRAY['always'::text, 'after_last_attempt'::text, 'never'::text])) AND ((results_visibility <> 'after_last_attempt'::text) OR (attempt_limit IS NOT NULL)))),
    CONSTRAINT course_quizzes_pass_mark_chk CHECK (((pass_mark IS NULL) OR (pass_mark >= 0))),
    CONSTRAINT course_quizzes_published_chk CHECK (((state = 'published'::text) = (published_at IS NOT NULL))),
    CONSTRAINT course_quizzes_ready_chk CHECK (((state = 'draft'::text) OR (kind = 'survey'::text) OR ((pass_mark IS NOT NULL) AND ((attempt_limit = 1) OR (scoring_policy IS NOT NULL))))),
    CONSTRAINT course_quizzes_review_chk CHECK ((review_mode = ANY (ARRAY['answers'::text, 'score_only'::text]))),
    CONSTRAINT course_quizzes_revision_chk CHECK ((revision > 0)),
    CONSTRAINT course_quizzes_scoring_chk CHECK (((scoring_policy IS NULL) OR (scoring_policy = ANY (ARRAY['highest'::text, 'latest'::text, 'first'::text, 'average'::text])))),
    CONSTRAINT course_quizzes_state_chk CHECK ((state = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT course_quizzes_time_limit_chk CHECK (((time_limit_seconds IS NULL) OR (time_limit_seconds > 0)))
);

CREATE TABLE academy.course_release_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    section_id uuid,
    kind text NOT NULL,
    rule jsonb,
    reason text NOT NULL,
    actor_id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT course_release_events_kind_chk CHECK ((kind = ANY (ARRAY['section_release'::text, 'pacing'::text])))
);

CREATE TABLE academy.course_section_releases (
    section_id uuid NOT NULL,
    release_at timestamp with time zone,
    after_days integer,
    reason text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT course_section_releases_rule_chk CHECK ((((release_at IS NULL) <> (after_days IS NULL)) AND ((after_days IS NULL) OR ((after_days >= 1) AND (after_days <= 365)))))
);

CREATE TABLE academy.course_sections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    "position" integer NOT NULL,
    title text NOT NULL,
    CONSTRAINT course_sections_title_chk CHECK ((char_length(btrim(title)) > 0))
);

CREATE TABLE academy.course_starts (
    path text NOT NULL,
    starts_at timestamp with time zone,
    reason text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT course_starts_reason_chk CHECK ((char_length(btrim(reason)) > 0))
);

CREATE TABLE academy.course_survey_responses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    user_id uuid,
    token_hash text NOT NULL,
    answers jsonb NOT NULL,
    submitted_at timestamp with time zone NOT NULL,
    CONSTRAINT course_survey_responses_hash_chk CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE academy.course_survey_takers (
    item_id uuid NOT NULL,
    user_id uuid NOT NULL
);

CREATE TABLE academy.course_topics (
    course_id uuid NOT NULL,
    topic_id uuid NOT NULL
);

CREATE TABLE academy.courses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    summary text,
    thumbnail_url text,
    pricing text NOT NULL,
    price numeric(38,18),
    price_asset text,
    state text DEFAULT 'draft'::text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    price_withdrawn_at timestamp with time zone,
    CONSTRAINT courses_price_chk CHECK ((((price IS NULL) = (price_asset IS NULL)) AND ((price IS NULL) OR ((pricing = 'paid'::text) AND (price > (0)::numeric))))),
    CONSTRAINT courses_pricing_chk CHECK ((pricing = ANY (ARRAY['free'::text, 'paid'::text]))),
    CONSTRAINT courses_published_price_chk CHECK (((state = 'draft'::text) OR (pricing = 'free'::text) OR (price IS NOT NULL) OR (price_withdrawn_at IS NOT NULL))),
    CONSTRAINT courses_revision_chk CHECK ((revision > 0)),
    CONSTRAINT courses_state_chk CHECK ((state = ANY (ARRAY['draft'::text, 'published'::text, 'concluded'::text, 'archived'::text, 'deleted'::text]))),
    CONSTRAINT courses_title_chk CHECK ((char_length(btrim(title)) > 0))
);

CREATE TABLE academy.custom_role_events (
    id bigint NOT NULL,
    role_id uuid NOT NULL,
    action text NOT NULL,
    operator_id uuid NOT NULL,
    reason text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT custom_role_events_action_chk CHECK ((action = ANY (ARRAY['created'::text, 'switched_off'::text, 'switched_on'::text]))),
    CONSTRAINT custom_role_events_reason_chk CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE SEQUENCE academy.custom_role_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE academy.custom_role_events_id_seq OWNED BY academy.custom_role_events.id;

CREATE TABLE academy.custom_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    permissions text[] NOT NULL,
    active boolean NOT NULL,
    request_key text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT custom_roles_name_chk CHECK (((name ~ '^[a-z][a-z0-9]*(_[a-z0-9]+)*$'::text) AND ((length(name) >= 3) AND (length(name) <= 48)))),
    CONSTRAINT custom_roles_permissions_chk CHECK ((cardinality(permissions) >= 1))
);

CREATE TABLE academy.discussion_follows (
    post_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE academy.discussion_likes (
    post_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE academy.discussion_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    topic_slug text NOT NULL,
    parent_id uuid,
    kind text,
    title text,
    body text NOT NULL,
    author_id uuid NOT NULL,
    anonymous boolean NOT NULL,
    image_type text,
    image bytea,
    accepted_reply_id uuid,
    client_request_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    removed_at timestamp with time zone,
    removed_by uuid,
    removed_reason text,
    CONSTRAINT discussion_posts_accepted_chk CHECK (((accepted_reply_id IS NULL) OR (kind = 'question'::text))),
    CONSTRAINT discussion_posts_image_chk CHECK ((((image IS NULL) AND (image_type IS NULL)) OR ((image IS NOT NULL) AND (image_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/gif'::text]))))),
    CONSTRAINT discussion_posts_removed_chk CHECK ((((removed_at IS NULL) AND (removed_by IS NULL) AND (removed_reason IS NULL)) OR ((removed_at IS NOT NULL) AND (removed_by IS NOT NULL) AND ((length(btrim(removed_reason)) >= 1) AND (length(btrim(removed_reason)) <= 500))))),
    CONSTRAINT discussion_posts_shape_chk CHECK ((((parent_id IS NULL) AND (kind = ANY (ARRAY['question'::text, 'discussion'::text])) AND ((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 200))) OR ((parent_id IS NOT NULL) AND (kind IS NULL) AND (title IS NULL) AND (image IS NULL) AND (accepted_reply_id IS NULL))))
);

CREATE TABLE academy.discussion_reports (
    post_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT discussion_reports_reason_chk CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE TABLE academy.discussion_topic_events (
    id bigint NOT NULL,
    course_id uuid NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    pinned boolean NOT NULL,
    "position" integer NOT NULL,
    operator_id uuid NOT NULL,
    reason text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT discussion_topic_events_reason_chk CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE SEQUENCE academy.discussion_topic_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE academy.discussion_topic_events_id_seq OWNED BY academy.discussion_topic_events.id;

CREATE TABLE academy.discussion_topics (
    course_id uuid NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    pinned boolean NOT NULL,
    "position" integer NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT discussion_topics_position_chk CHECK (("position" >= 0)),
    CONSTRAINT discussion_topics_slug_chk CHECK (((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND ((length(slug) >= 3) AND (length(slug) <= 48)) AND (slug <> 'general'::text))),
    CONSTRAINT discussion_topics_title_chk CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 120)))
);

CREATE TABLE academy.featured_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slot text NOT NULL,
    action text NOT NULL,
    item_slug text,
    course_item_id uuid,
    reason text NOT NULL,
    actor uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT featured_events_action_chk CHECK ((action = ANY (ARRAY['featured'::text, 'cleared'::text, 'withdrawn'::text]))),
    CONSTRAINT featured_events_reason_chk CHECK ((char_length(btrim(reason)) > 0))
);

CREATE TABLE academy.featured_items (
    slot text NOT NULL,
    item_slug text,
    reason text NOT NULL,
    chosen_by uuid NOT NULL,
    chosen_at timestamp with time zone NOT NULL,
    course_item_id uuid,
    CONSTRAINT featured_items_one_chk CHECK (((item_slug IS NULL) <> (course_item_id IS NULL))),
    CONSTRAINT featured_items_reason_chk CHECK ((char_length(btrim(reason)) > 0)),
    CONSTRAINT featured_items_slot_chk CHECK ((slot = 'hub'::text))
);

CREATE TABLE academy.item_completion_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    item_slug text NOT NULL,
    event text NOT NULL,
    client_request_id text,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT item_completion_events_event_chk CHECK ((event = ANY (ARRAY['completed'::text, 'undone'::text])))
);

CREATE TABLE academy.item_extensions (
    user_id uuid NOT NULL,
    item_slug text NOT NULL,
    revision integer NOT NULL,
    reason text NOT NULL,
    extended_until timestamp with time zone NOT NULL,
    client_request_id text NOT NULL,
    granted_by uuid NOT NULL,
    granted_at timestamp with time zone NOT NULL,
    CONSTRAINT item_extensions_reason_chk CHECK ((char_length(btrim(reason)) > 0)),
    CONSTRAINT item_extensions_revision_chk CHECK ((revision > 0))
);

CREATE TABLE academy.item_prerequisites (
    item_slug text NOT NULL,
    prerequisite_slug text NOT NULL,
    CONSTRAINT item_prerequisites_not_self_chk CHECK ((item_slug <> prerequisite_slug))
);

CREATE TABLE academy.item_videos (
    item_slug text NOT NULL,
    video_slug text NOT NULL,
    reason text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT item_videos_reason_chk CHECK ((char_length(btrim(reason)) > 0))
);

CREATE TABLE academy.item_windows (
    item_slug text NOT NULL,
    available_from timestamp with time zone NOT NULL,
    available_until timestamp with time zone NOT NULL,
    due_at timestamp with time zone,
    CONSTRAINT item_windows_due_chk CHECK (((due_at IS NULL) OR ((due_at >= available_from) AND (due_at <= available_until)))),
    CONSTRAINT item_windows_order_chk CHECK ((available_until > available_from))
);

CREATE TABLE academy.learner_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    key text NOT NULL,
    item_slug text,
    detail text NOT NULL,
    reason text NOT NULL,
    actor_id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT learner_events_kind_chk CHECK ((kind = ANY (ARRAY['note_added'::text, 'tag_added'::text, 'tag_removed'::text, 'marked_complete'::text, 'quiz_attempt_voided'::text]))),
    CONSTRAINT learner_events_reason_chk CHECK ((char_length(btrim(reason)) > 0))
);

CREATE TABLE academy.learner_notes (
    user_id uuid NOT NULL,
    n integer NOT NULL,
    body text NOT NULL,
    key text NOT NULL,
    author_id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT learner_notes_body_chk CHECK ((char_length(btrim(body)) > 0))
);

CREATE TABLE academy.learner_tags (
    tag text NOT NULL,
    user_id uuid NOT NULL,
    added_by uuid NOT NULL,
    added_at timestamp with time zone NOT NULL,
    CONSTRAINT learner_tags_tag_chk CHECK ((tag ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text))
);

CREATE TABLE academy.learning_active_days (
    user_id uuid NOT NULL,
    active_on date NOT NULL
);

CREATE TABLE academy.learning_goals (
    user_id uuid NOT NULL,
    items_per_week integer NOT NULL,
    reminder boolean NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT learning_goals_items_chk CHECK (((items_per_week >= 1) AND (items_per_week <= 100)))
);

CREATE TABLE academy.learning_state (
    user_id uuid NOT NULL,
    last_item_slug text NOT NULL,
    last_opened_at timestamp with time zone NOT NULL,
    seconds_read integer NOT NULL,
    CONSTRAINT learning_state_seconds_ck CHECK ((seconds_read >= 0))
);

CREATE TABLE academy.learning_touches (
    user_id uuid NOT NULL,
    client_request_id text NOT NULL,
    item_slug text NOT NULL,
    seconds_added integer NOT NULL,
    touched_at timestamp with time zone NOT NULL,
    last_item_slug text NOT NULL,
    last_opened_at timestamp with time zone NOT NULL,
    seconds_read integer NOT NULL,
    active_days integer NOT NULL
);

CREATE TABLE academy.lesson_drafts (
    item_id uuid NOT NULL,
    based_on_revision integer NOT NULL,
    kind text NOT NULL,
    blocks jsonb NOT NULL,
    state text DEFAULT 'open'::text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    accepted_revision integer,
    CONSTRAINT lesson_drafts_blocks_chk CHECK (((jsonb_typeof(blocks) = 'array'::text) AND (jsonb_array_length(blocks) > 0))),
    CONSTRAINT lesson_drafts_decided_chk CHECK ((((state = 'open'::text) = (decided_by IS NULL)) AND ((state = 'accepted'::text) = (accepted_revision IS NOT NULL)))),
    CONSTRAINT lesson_drafts_kind_chk CHECK ((kind = 'template'::text)),
    CONSTRAINT lesson_drafts_state_chk CHECK ((state = ANY (ARRAY['open'::text, 'accepted'::text, 'discarded'::text])))
);

CREATE TABLE academy.lesson_revisions (
    item_id uuid NOT NULL,
    revision integer NOT NULL,
    source text NOT NULL,
    from_revision integer,
    from_item_id uuid,
    blocks jsonb NOT NULL,
    actor uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT lesson_revisions_blocks_chk CHECK (((jsonb_typeof(blocks) = 'array'::text) AND (jsonb_array_length(blocks) > 0))),
    CONSTRAINT lesson_revisions_from_chk CHECK ((((source = 'reverted'::text) = (from_revision IS NOT NULL)) AND ((source = 'duplicated'::text) = (from_item_id IS NOT NULL)))),
    CONSTRAINT lesson_revisions_revision_chk CHECK ((revision > 0)),
    CONSTRAINT lesson_revisions_source_chk CHECK ((source = ANY (ARRAY['saved'::text, 'reverted'::text, 'duplicated'::text, 'imported'::text, 'assisted'::text])))
);

CREATE TABLE academy.metrics_recording (
    id smallint DEFAULT 1 NOT NULL,
    since timestamp with time zone NOT NULL,
    CONSTRAINT metrics_recording_one_row_chk CHECK ((id = 1))
);

CREATE TABLE academy.moderation_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    course_id uuid NOT NULL,
    action text NOT NULL,
    post_id uuid,
    author_id uuid NOT NULL,
    posts integer NOT NULL,
    actor_id uuid NOT NULL,
    reason text NOT NULL,
    event_key text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    notified_at timestamp with time zone,
    CONSTRAINT moderation_events_action_chk CHECK ((action = ANY (ARRAY['delete'::text, 'bulk_delete'::text]))),
    CONSTRAINT moderation_events_posts_chk CHECK ((posts >= 0)),
    CONSTRAINT moderation_events_reason_chk CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE TABLE academy.planner_todos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    client_key text NOT NULL,
    text text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    done_at timestamp with time zone,
    removed_at timestamp with time zone,
    CONSTRAINT planner_todos_text_chk CHECK (((char_length(btrim(text)) >= 1) AND (char_length(btrim(text)) <= 200)))
);

CREATE TABLE academy.programme_courses (
    programme_slug text NOT NULL,
    "position" integer NOT NULL,
    course_slug text NOT NULL,
    CONSTRAINT programme_courses_course_chk CHECK ((course_slug = ANY (ARRAY['foundations'::text, 'markets'::text, 'builder'::text, 'sovereign'::text])))
);

CREATE TABLE academy.programme_events (
    id bigint NOT NULL,
    programme_slug text NOT NULL,
    revision integer NOT NULL,
    course_slugs text[] NOT NULL,
    operator_id uuid NOT NULL,
    reason text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT programme_events_reason_chk CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE SEQUENCE academy.programme_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE academy.programme_events_id_seq OWNED BY academy.programme_events.id;

CREATE TABLE academy.programmes (
    slug text NOT NULL,
    title text NOT NULL,
    summary text NOT NULL,
    revision integer NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT programmes_revision_chk CHECK ((revision >= 1)),
    CONSTRAINT programmes_slug_chk CHECK (((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND ((length(slug) >= 3) AND (length(slug) <= 48)))),
    CONSTRAINT programmes_title_chk CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 120)))
);

CREATE TABLE academy.quiz_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    slug text NOT NULL,
    number integer NOT NULL,
    started_at timestamp with time zone NOT NULL,
    deadline_at timestamp with time zone,
    answers jsonb DEFAULT '{}'::jsonb NOT NULL,
    finished_at timestamp with time zone,
    score integer,
    max_score integer,
    passed boolean,
    quiz jsonb NOT NULL,
    CONSTRAINT quiz_attempts_finished_chk CHECK (((finished_at IS NULL) = (score IS NULL)))
);

CREATE TABLE academy.quizzes (
    slug text NOT NULL,
    definition jsonb NOT NULL,
    pass_mark integer,
    attempt_limit integer,
    time_limit_seconds integer,
    review_mode text NOT NULL,
    reason text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    results_hidden_until timestamp with time zone,
    CONSTRAINT quizzes_limits_chk CHECK ((((pass_mark IS NULL) OR (pass_mark >= 0)) AND ((attempt_limit IS NULL) OR (attempt_limit >= 1)) AND ((time_limit_seconds IS NULL) OR (time_limit_seconds >= 1)))),
    CONSTRAINT quizzes_reason_chk CHECK ((char_length(btrim(reason)) > 0)),
    CONSTRAINT quizzes_review_mode_chk CHECK ((review_mode = ANY (ARRAY['answers'::text, 'score_only'::text])))
);

CREATE TABLE academy.report_centre_events (
    task_id uuid NOT NULL,
    n integer NOT NULL,
    event text NOT NULL,
    actor_id uuid,
    at timestamp with time zone NOT NULL,
    CONSTRAINT report_centre_events_event_chk CHECK ((event = ANY (ARRAY['requested'::text, 'started'::text, 'done'::text, 'failed'::text, 'aborted'::text, 'deleted'::text, 'expired'::text])))
);

CREATE TABLE academy.report_centre_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requested_by uuid NOT NULL,
    n integer NOT NULL,
    kind text NOT NULL,
    tag text,
    state text NOT NULL,
    requested_at timestamp with time zone NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    expires_at timestamp with time zone,
    csv text,
    rows integer,
    sha256 text,
    failure text,
    deleted_at timestamp with time zone,
    CONSTRAINT report_centre_tasks_file_chk CHECK (((csv IS NULL) OR (state = 'done'::text))),
    CONSTRAINT report_centre_tasks_kind_chk CHECK ((kind = 'learners'::text)),
    CONSTRAINT report_centre_tasks_n_chk CHECK ((n >= 1)),
    CONSTRAINT report_centre_tasks_sha256_chk CHECK (((sha256 IS NULL) OR (sha256 ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT report_centre_tasks_state_chk CHECK ((state = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'aborted'::text, 'failed'::text])))
);

CREATE TABLE academy.report_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key text NOT NULL,
    kind text NOT NULL,
    tag text,
    requested_by uuid NOT NULL,
    state text NOT NULL,
    row_limit integer NOT NULL,
    rows integer,
    content text,
    content_hash text,
    failure text,
    requested_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone,
    expires_at timestamp with time zone,
    retention_hours integer NOT NULL,
    CONSTRAINT report_tasks_kind_chk CHECK ((kind = 'learners'::text)),
    CONSTRAINT report_tasks_state_chk CHECK ((state = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text])))
);

CREATE TABLE academy.residency_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    cohort_slug text NOT NULL,
    statement text NOT NULL,
    status academy.residency_status DEFAULT 'applied'::academy.residency_status NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    decided_by uuid,
    decision_note text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT residency_decision_shape_ck CHECK ((((status = 'applied'::academy.residency_status) AND (decided_at IS NULL) AND (decided_by IS NULL)) OR ((status <> 'applied'::academy.residency_status) AND (decided_at IS NOT NULL) AND (decided_by IS NOT NULL)))),
    CONSTRAINT residency_statement_len_ck CHECK (((char_length(TRIM(BOTH FROM statement)) >= 20) AND (char_length(statement) <= 2000)))
);

CREATE TABLE academy.residency_cohorts (
    slug text NOT NULL,
    status text NOT NULL,
    published boolean NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    capacity integer,
    entry_rules text,
    CONSTRAINT residency_cohorts_capacity_ck CHECK (((capacity IS NULL) OR (capacity >= 0))),
    CONSTRAINT residency_cohorts_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);

CREATE TABLE academy.room_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    room_id uuid NOT NULL,
    user_id uuid NOT NULL,
    invited_by uuid NOT NULL,
    expires_at timestamp with time zone,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE academy.room_pinned_lessons (
    room_id uuid NOT NULL,
    item_slug text NOT NULL,
    "position" integer NOT NULL,
    pinned_by uuid NOT NULL,
    pinned_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT room_pinned_lessons_position_chk CHECK (("position" >= 0))
);

CREATE TABLE academy.rooms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    kind academy.room_kind DEFAULT 'general'::academy.room_kind NOT NULL,
    access academy.room_access DEFAULT 'free'::academy.room_access NOT NULL,
    min_stake numeric(38,18) DEFAULT 0 NOT NULL,
    capacity integer NOT NULL,
    host_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rooms_capacity_ck CHECK ((capacity > 0)),
    CONSTRAINT rooms_stake_gate_ck CHECK ((((access = 'staked'::academy.room_access) AND (min_stake > (0)::numeric)) OR ((access <> 'staked'::academy.room_access) AND (min_stake = (0)::numeric))))
);

CREATE TABLE academy.session_attendees (
    session_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role academy.attendee_role DEFAULT 'attendee'::academy.attendee_role NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    left_at timestamp with time zone
);

CREATE TABLE academy.sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    room_id uuid NOT NULL,
    title text NOT NULL,
    host_id uuid NOT NULL,
    status academy.session_status DEFAULT 'scheduled'::academy.session_status NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    stream_provider text,
    stream_room text,
    scene jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sessions_window_ck CHECK (((ends_at IS NULL) OR (ends_at > starts_at)))
);

CREATE TABLE academy.staff_enrolment_events (
    key text NOT NULL,
    path text NOT NULL,
    user_id uuid NOT NULL,
    source text NOT NULL,
    bypassed text[] DEFAULT '{}'::text[] NOT NULL,
    reason text NOT NULL,
    actor_id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT staff_enrolment_events_reason_chk CHECK ((char_length(btrim(reason)) > 0)),
    CONSTRAINT staff_enrolment_events_source_chk CHECK ((source = ANY (ARRAY['staff'::text, 'bulk'::text])))
);

CREATE TABLE academy.team_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scope text NOT NULL,
    kind text NOT NULL,
    account_id uuid NOT NULL,
    role text NOT NULL,
    reason text NOT NULL,
    request_key text NOT NULL,
    proposed_by uuid NOT NULL,
    proposed_at timestamp with time zone NOT NULL,
    confirmed_by uuid,
    confirmed_at timestamp with time zone,
    CONSTRAINT team_changes_confirm_chk CHECK ((((confirmed_by IS NULL) AND (confirmed_at IS NULL)) OR ((confirmed_by IS NOT NULL) AND (confirmed_at IS NOT NULL) AND (confirmed_by <> proposed_by)))),
    CONSTRAINT team_changes_kind_chk CHECK ((kind = ANY (ARRAY['assign'::text, 'revoke'::text]))),
    CONSTRAINT team_changes_reason_chk CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE TABLE academy.team_roles (
    scope text NOT NULL,
    account_id uuid NOT NULL,
    role text NOT NULL,
    change_id uuid NOT NULL,
    since timestamp with time zone NOT NULL
);

CREATE TABLE academy.topics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT topics_name_chk CHECK ((char_length(btrim(name)) > 0)),
    CONSTRAINT topics_slug_chk CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text)),
    CONSTRAINT topics_slug_not_tab_chk CHECK ((slug <> ALL (ARRAY['learning'::text, 'certificates'::text, 'rooms'::text, 'videos'::text, 'programmes'::text, 'progress'::text])))
);

CREATE TABLE academy.tournament_freeze_snapshots (
    season_id uuid NOT NULL,
    frozen_at timestamp with time zone NOT NULL,
    standings jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE academy.tournament_seasons (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    status academy.season_status DEFAULT 'scheduled'::academy.season_status NOT NULL,
    rules_summary text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE academy.tournament_standings (
    season_id uuid NOT NULL,
    user_id uuid NOT NULL,
    score integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tournament_standings_score_ck CHECK (((score >= 0) AND (score <= 1000000000)))
);

CREATE TABLE academy.video_progress (
    user_id uuid NOT NULL,
    video_slug text NOT NULL,
    position_seconds integer NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT video_progress_position_ck CHECK ((position_seconds >= 0))
);

CREATE TABLE academy.video_progress_requests (
    user_id uuid NOT NULL,
    client_request_id text NOT NULL,
    video_slug text NOT NULL,
    position_seconds integer NOT NULL
);

CREATE TABLE academy.video_tracks (
    video_slug text NOT NULL,
    language text NOT NULL,
    label text NOT NULL,
    vtt text NOT NULL,
    "position" integer NOT NULL,
    reason text NOT NULL,
    set_by uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT video_tracks_reason_chk CHECK ((char_length(btrim(reason)) > 0))
);

ALTER TABLE ONLY academy.custom_role_events ALTER COLUMN id SET DEFAULT nextval('academy.custom_role_events_id_seq'::regclass);

ALTER TABLE ONLY academy.discussion_topic_events ALTER COLUMN id SET DEFAULT nextval('academy.discussion_topic_events_id_seq'::regclass);

ALTER TABLE ONLY academy.programme_events ALTER COLUMN id SET DEFAULT nextval('academy.programme_events_id_seq'::regclass);

INSERT INTO academy.metrics_recording (id, since) VALUES
	(1, now());

ALTER TABLE ONLY academy.access_grant_events
    ADD CONSTRAINT access_grant_events_key_uq UNIQUE (key);

ALTER TABLE ONLY academy.access_grant_events
    ADD CONSTRAINT access_grant_events_pkey PRIMARY KEY (grant_id, n);

ALTER TABLE ONLY academy.access_grants
    ADD CONSTRAINT access_grants_key_uq UNIQUE (path_slug, user_id);

ALTER TABLE ONLY academy.access_grants
    ADD CONSTRAINT access_grants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.ambassadors
    ADD CONSTRAINT ambassadors_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY academy.assessment_attempts
    ADD CONSTRAINT assessment_attempts_client_uq UNIQUE (user_id, client_attempt_id);

ALTER TABLE ONLY academy.assessment_attempts
    ADD CONSTRAINT assessment_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.assignment_bulk_grades
    ADD CONSTRAINT assignment_bulk_grades_file_uq UNIQUE (item_id, sha256);

ALTER TABLE ONLY academy.assignment_bulk_grades
    ADD CONSTRAINT assignment_bulk_grades_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.assignment_feedback_reads
    ADD CONSTRAINT assignment_feedback_reads_pkey PRIMARY KEY (grade_event_id);

ALTER TABLE ONLY academy.assignment_files
    ADD CONSTRAINT assignment_files_key_uq UNIQUE (item_id, user_id, sha256);

ALTER TABLE ONLY academy.assignment_files
    ADD CONSTRAINT assignment_files_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.assignment_grade_events
    ADD CONSTRAINT assignment_grade_events_key_uq UNIQUE (submission_id, n);

ALTER TABLE ONLY academy.assignment_grade_events
    ADD CONSTRAINT assignment_grade_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.assignment_grader_leases
    ADD CONSTRAINT assignment_grader_leases_pkey PRIMARY KEY (submission_id);

ALTER TABLE ONLY academy.assignment_review_steps
    ADD CONSTRAINT assignment_review_steps_pkey PRIMARY KEY (item_id);

ALTER TABLE ONLY academy.assignment_reviews
    ADD CONSTRAINT assignment_reviews_key_uq UNIQUE (item_id, reviewer_id, author_id);

ALTER TABLE ONLY academy.assignment_reviews
    ADD CONSTRAINT assignment_reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.assignment_rubrics
    ADD CONSTRAINT assignment_rubrics_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.assignment_submissions
    ADD CONSTRAINT assignment_submissions_key_uq UNIQUE (item_id, user_id, version);

ALTER TABLE ONLY academy.assignment_submissions
    ADD CONSTRAINT assignment_submissions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.bulk_email_recipients
    ADD CONSTRAINT bulk_email_recipients_pkey PRIMARY KEY (email_id, user_id);

ALTER TABLE ONLY academy.bulk_emails
    ADD CONSTRAINT bulk_emails_key_uq UNIQUE (key);

ALTER TABLE ONLY academy.bulk_emails
    ADD CONSTRAINT bulk_emails_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.bulk_enrol_uploads
    ADD CONSTRAINT bulk_enrol_uploads_pkey PRIMARY KEY (key);

ALTER TABLE ONLY academy.cert_design_revisions
    ADD CONSTRAINT cert_design_revisions_pkey PRIMARY KEY (cert_id, revision);

ALTER TABLE ONLY academy.cert_designs
    ADD CONSTRAINT cert_designs_pkey PRIMARY KEY (cert_id);

ALTER TABLE ONLY academy.cert_enrollments
    ADD CONSTRAINT cert_enrollments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.cert_exceptions
    ADD CONSTRAINT cert_exceptions_one_per_grant UNIQUE (user_id, cert_id);

ALTER TABLE ONLY academy.cert_exceptions
    ADD CONSTRAINT cert_exceptions_pkey PRIMARY KEY (public_id);

ALTER TABLE ONLY academy.cert_grants
    ADD CONSTRAINT cert_grants_idempotency_uq UNIQUE (idempotency_key);

ALTER TABLE ONLY academy.cert_grants
    ADD CONSTRAINT cert_grants_pkey PRIMARY KEY (user_id, cert_id);

ALTER TABLE ONLY academy.cert_grants
    ADD CONSTRAINT cert_grants_public_id_uq UNIQUE (public_id);

ALTER TABLE ONLY academy.cert_holder_name_requests
    ADD CONSTRAINT cert_holder_name_requests_pkey PRIMARY KEY (user_id, client_request_id);

ALTER TABLE ONLY academy.cert_issue_pending
    ADD CONSTRAINT cert_issue_pending_pkey PRIMARY KEY (user_id, cert_id);

ALTER TABLE ONLY academy.cert_issue_rule_events
    ADD CONSTRAINT cert_issue_rule_events_pkey PRIMARY KEY (cert_id, revision);

ALTER TABLE ONLY academy.cert_issue_rules
    ADD CONSTRAINT cert_issue_rules_pkey PRIMARY KEY (cert_id);

ALTER TABLE ONLY academy.cert_issued_exports
    ADD CONSTRAINT cert_issued_exports_pkey PRIMARY KEY (n);

ALTER TABLE ONLY academy.cert_item_completions
    ADD CONSTRAINT cert_item_completions_pkey PRIMARY KEY (user_id, item_slug);

ALTER TABLE ONLY academy.cert_revocations
    ADD CONSTRAINT cert_revocations_pkey PRIMARY KEY (public_id);

ALTER TABLE ONLY academy.course_assignments
    ADD CONSTRAINT course_assignments_pkey PRIMARY KEY (item_id);

ALTER TABLE ONLY academy.course_conversations
    ADD CONSTRAINT course_conversations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_conversations
    ADD CONSTRAINT course_conversations_uq UNIQUE (course_id, learner_id);

ALTER TABLE ONLY academy.course_email_optouts
    ADD CONSTRAINT course_email_optouts_pkey PRIMARY KEY (user_id, path);

ALTER TABLE ONLY academy.course_enrolment_terms
    ADD CONSTRAINT course_enrolment_terms_pkey PRIMARY KEY (path);

ALTER TABLE ONLY academy.course_enrolments
    ADD CONSTRAINT course_enrolments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_events
    ADD CONSTRAINT course_events_pkey PRIMARY KEY (course_id, revision);

ALTER TABLE ONLY academy.course_grade_reports
    ADD CONSTRAINT course_grade_reports_pkey PRIMARY KEY (course_id, n);

ALTER TABLE ONLY academy.course_grading_policies
    ADD CONSTRAINT course_grading_policies_pkey PRIMARY KEY (course_id);

ALTER TABLE ONLY academy.course_grading_policy_events
    ADD CONSTRAINT course_grading_policy_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_grading_policy_events
    ADD CONSTRAINT course_grading_policy_events_uq UNIQUE (course_id, revision);

ALTER TABLE ONLY academy.course_invitations
    ADD CONSTRAINT course_invitations_pkey PRIMARY KEY (key);

ALTER TABLE ONLY academy.course_item_captions
    ADD CONSTRAINT course_item_captions_pkey PRIMARY KEY (media_id, language);

ALTER TABLE ONLY academy.course_item_extensions
    ADD CONSTRAINT course_item_extensions_pkey PRIMARY KEY (item_id, user_id);

ALTER TABLE ONLY academy.course_item_prerequisite_sets
    ADD CONSTRAINT course_item_prerequisite_sets_pkey PRIMARY KEY (item_id);

ALTER TABLE ONLY academy.course_item_prerequisites
    ADD CONSTRAINT course_item_prerequisites_pkey PRIMARY KEY (item_id, prerequisite_id);

ALTER TABLE ONLY academy.course_item_rule_events
    ADD CONSTRAINT course_item_rule_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_items
    ADD CONSTRAINT course_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_items
    ADD CONSTRAINT course_items_position_uq UNIQUE (section_id, "position");

ALTER TABLE ONLY academy.course_late_policies
    ADD CONSTRAINT course_late_policies_pkey PRIMARY KEY (course_id);

ALTER TABLE ONLY academy.course_late_policy_events
    ADD CONSTRAINT course_late_policy_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_late_policy_events
    ADD CONSTRAINT course_late_policy_events_uq UNIQUE (course_id, revision);

ALTER TABLE ONLY academy.course_media
    ADD CONSTRAINT course_media_key_uq UNIQUE (item_id, kind, sha256);

ALTER TABLE ONLY academy.course_media
    ADD CONSTRAINT course_media_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_messages
    ADD CONSTRAINT course_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_messages
    ADD CONSTRAINT course_messages_request_uq UNIQUE (sender_id, client_request_id);

ALTER TABLE ONLY academy.course_pacing
    ADD CONSTRAINT course_pacing_pkey PRIMARY KEY (course_id);

ALTER TABLE ONLY academy.course_private_links
    ADD CONSTRAINT course_private_links_key_sha256_key UNIQUE (key_sha256);

ALTER TABLE ONLY academy.course_private_links
    ADD CONSTRAINT course_private_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_purchases
    ADD CONSTRAINT course_purchases_key_uq UNIQUE (purchase_key);

ALTER TABLE ONLY academy.course_purchases
    ADD CONSTRAINT course_purchases_n_uq UNIQUE (course_id, user_id, n);

ALTER TABLE ONLY academy.course_purchases
    ADD CONSTRAINT course_purchases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_purchases
    ADD CONSTRAINT course_purchases_refund_key_uq UNIQUE (refund_key);

ALTER TABLE ONLY academy.course_purchases
    ADD CONSTRAINT course_purchases_refund_tx_uq UNIQUE (chain_id, refund_tx_hash);

ALTER TABLE ONLY academy.course_purchases
    ADD CONSTRAINT course_purchases_tx_uq UNIQUE (chain_id, tx_hash);

ALTER TABLE ONLY academy.course_quiz_attempts
    ADD CONSTRAINT course_quiz_attempts_number_uq UNIQUE (item_id, user_id, number);

ALTER TABLE ONLY academy.course_quiz_attempts
    ADD CONSTRAINT course_quiz_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_quiz_events
    ADD CONSTRAINT course_quiz_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_quiz_score_events
    ADD CONSTRAINT course_quiz_score_events_key_uq UNIQUE (attempt_id, n);

ALTER TABLE ONLY academy.course_quiz_score_events
    ADD CONSTRAINT course_quiz_score_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_quizzes
    ADD CONSTRAINT course_quizzes_pkey PRIMARY KEY (item_id);

ALTER TABLE ONLY academy.course_release_events
    ADD CONSTRAINT course_release_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_section_releases
    ADD CONSTRAINT course_section_releases_pkey PRIMARY KEY (section_id);

ALTER TABLE ONLY academy.course_sections
    ADD CONSTRAINT course_sections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_sections
    ADD CONSTRAINT course_sections_position_uq UNIQUE (course_id, "position");

ALTER TABLE ONLY academy.course_starts
    ADD CONSTRAINT course_starts_pkey PRIMARY KEY (path);

ALTER TABLE ONLY academy.course_survey_responses
    ADD CONSTRAINT course_survey_responses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.course_survey_responses
    ADD CONSTRAINT course_survey_responses_token_uq UNIQUE (item_id, token_hash);

ALTER TABLE ONLY academy.course_survey_takers
    ADD CONSTRAINT course_survey_takers_pkey PRIMARY KEY (item_id, user_id);

ALTER TABLE ONLY academy.course_topics
    ADD CONSTRAINT course_topics_pkey PRIMARY KEY (course_id, topic_id);

ALTER TABLE ONLY academy.courses
    ADD CONSTRAINT courses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.courses
    ADD CONSTRAINT courses_slug_uq UNIQUE (slug);

ALTER TABLE ONLY academy.custom_role_events
    ADD CONSTRAINT custom_role_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.custom_roles
    ADD CONSTRAINT custom_roles_name_key UNIQUE (name);

ALTER TABLE ONLY academy.custom_roles
    ADD CONSTRAINT custom_roles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.custom_roles
    ADD CONSTRAINT custom_roles_request_key_key UNIQUE (request_key);

ALTER TABLE ONLY academy.discussion_follows
    ADD CONSTRAINT discussion_follows_pkey PRIMARY KEY (post_id, user_id);

ALTER TABLE ONLY academy.discussion_likes
    ADD CONSTRAINT discussion_likes_pkey PRIMARY KEY (post_id, user_id);

ALTER TABLE ONLY academy.discussion_posts
    ADD CONSTRAINT discussion_posts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.discussion_posts
    ADD CONSTRAINT discussion_posts_request_uq UNIQUE (author_id, client_request_id);

ALTER TABLE ONLY academy.discussion_reports
    ADD CONSTRAINT discussion_reports_pkey PRIMARY KEY (post_id, reporter_id);

ALTER TABLE ONLY academy.discussion_topic_events
    ADD CONSTRAINT discussion_topic_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.discussion_topics
    ADD CONSTRAINT discussion_topics_pkey PRIMARY KEY (course_id, slug);

ALTER TABLE ONLY academy.featured_events
    ADD CONSTRAINT featured_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.featured_items
    ADD CONSTRAINT featured_items_pkey PRIMARY KEY (slot);

ALTER TABLE ONLY academy.item_completion_events
    ADD CONSTRAINT item_completion_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.item_extensions
    ADD CONSTRAINT item_extensions_pkey PRIMARY KEY (user_id, item_slug, revision);

ALTER TABLE ONLY academy.item_prerequisites
    ADD CONSTRAINT item_prerequisites_pkey PRIMARY KEY (item_slug, prerequisite_slug);

ALTER TABLE ONLY academy.item_videos
    ADD CONSTRAINT item_videos_pkey PRIMARY KEY (item_slug);

ALTER TABLE ONLY academy.item_windows
    ADD CONSTRAINT item_windows_pkey PRIMARY KEY (item_slug);

ALTER TABLE ONLY academy.learner_events
    ADD CONSTRAINT learner_events_key_uq UNIQUE (key);

ALTER TABLE ONLY academy.learner_events
    ADD CONSTRAINT learner_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.learner_notes
    ADD CONSTRAINT learner_notes_key_uq UNIQUE (user_id, key);

ALTER TABLE ONLY academy.learner_notes
    ADD CONSTRAINT learner_notes_pkey PRIMARY KEY (user_id, n);

ALTER TABLE ONLY academy.learner_tags
    ADD CONSTRAINT learner_tags_pkey PRIMARY KEY (tag, user_id);

ALTER TABLE ONLY academy.learning_active_days
    ADD CONSTRAINT learning_active_days_pkey PRIMARY KEY (user_id, active_on);

ALTER TABLE ONLY academy.learning_goals
    ADD CONSTRAINT learning_goals_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY academy.learning_state
    ADD CONSTRAINT learning_state_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY academy.learning_touches
    ADD CONSTRAINT learning_touches_pkey PRIMARY KEY (user_id, client_request_id);

ALTER TABLE ONLY academy.lesson_drafts
    ADD CONSTRAINT lesson_drafts_pkey PRIMARY KEY (item_id, based_on_revision, kind);

ALTER TABLE ONLY academy.lesson_revisions
    ADD CONSTRAINT lesson_revisions_pkey PRIMARY KEY (item_id, revision);

ALTER TABLE ONLY academy.metrics_recording
    ADD CONSTRAINT metrics_recording_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.moderation_events
    ADD CONSTRAINT moderation_events_event_key_key UNIQUE (event_key);

ALTER TABLE ONLY academy.moderation_events
    ADD CONSTRAINT moderation_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.planner_todos
    ADD CONSTRAINT planner_todos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.programme_courses
    ADD CONSTRAINT programme_courses_course_uq UNIQUE (programme_slug, course_slug);

ALTER TABLE ONLY academy.programme_courses
    ADD CONSTRAINT programme_courses_pkey PRIMARY KEY (programme_slug, "position");

ALTER TABLE ONLY academy.programme_events
    ADD CONSTRAINT programme_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.programme_events
    ADD CONSTRAINT programme_events_revision_uq UNIQUE (programme_slug, revision);

ALTER TABLE ONLY academy.programmes
    ADD CONSTRAINT programmes_pkey PRIMARY KEY (slug);

ALTER TABLE ONLY academy.quiz_attempts
    ADD CONSTRAINT quiz_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.quizzes
    ADD CONSTRAINT quizzes_pkey PRIMARY KEY (slug);

ALTER TABLE ONLY academy.report_centre_events
    ADD CONSTRAINT report_centre_events_pkey PRIMARY KEY (task_id, n);

ALTER TABLE ONLY academy.report_centre_tasks
    ADD CONSTRAINT report_centre_tasks_key_uq UNIQUE (requested_by, n);

ALTER TABLE ONLY academy.report_centre_tasks
    ADD CONSTRAINT report_centre_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.report_tasks
    ADD CONSTRAINT report_tasks_key_uq UNIQUE (key);

ALTER TABLE ONLY academy.report_tasks
    ADD CONSTRAINT report_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.residency_applications
    ADD CONSTRAINT residency_applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.residency_cohorts
    ADD CONSTRAINT residency_cohorts_pkey PRIMARY KEY (slug);

ALTER TABLE ONLY academy.room_invites
    ADD CONSTRAINT room_invites_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.room_pinned_lessons
    ADD CONSTRAINT room_pinned_lessons_pkey PRIMARY KEY (room_id, item_slug);

ALTER TABLE ONLY academy.rooms
    ADD CONSTRAINT rooms_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.staff_enrolment_events
    ADD CONSTRAINT staff_enrolment_events_pkey PRIMARY KEY (key);

ALTER TABLE ONLY academy.team_changes
    ADD CONSTRAINT team_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.team_changes
    ADD CONSTRAINT team_changes_request_key_key UNIQUE (request_key);

ALTER TABLE ONLY academy.team_roles
    ADD CONSTRAINT team_roles_pkey PRIMARY KEY (scope, account_id, role);

ALTER TABLE ONLY academy.topics
    ADD CONSTRAINT topics_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.topics
    ADD CONSTRAINT topics_slug_key UNIQUE (slug);

ALTER TABLE ONLY academy.tournament_freeze_snapshots
    ADD CONSTRAINT tournament_freeze_snapshots_pkey PRIMARY KEY (season_id);

ALTER TABLE ONLY academy.tournament_seasons
    ADD CONSTRAINT tournament_seasons_pkey PRIMARY KEY (id);

ALTER TABLE ONLY academy.tournament_standings
    ADD CONSTRAINT tournament_standings_pkey PRIMARY KEY (season_id, user_id);

ALTER TABLE ONLY academy.video_progress
    ADD CONSTRAINT video_progress_pkey PRIMARY KEY (user_id, video_slug);

ALTER TABLE ONLY academy.video_progress_requests
    ADD CONSTRAINT video_progress_requests_pkey PRIMARY KEY (user_id, client_request_id);

ALTER TABLE ONLY academy.video_tracks
    ADD CONSTRAINT video_tracks_pkey PRIMARY KEY (video_slug, language);

CREATE INDEX access_grants_user_idx ON academy.access_grants USING btree (user_id);

CREATE INDEX ambassadors_status_idx ON academy.ambassadors USING btree (status, appointed_at DESC);

CREATE INDEX assessment_attempts_user_slug_idx ON academy.assessment_attempts USING btree (user_id, slug, submitted_at DESC);

CREATE UNIQUE INDEX assignment_grade_events_bulk_uq ON academy.assignment_grade_events USING btree (submission_id, bulk_id) WHERE (bulk_id IS NOT NULL);

CREATE INDEX assignment_reviews_author_idx ON academy.assignment_reviews USING btree (item_id, author_id);

CREATE INDEX assignment_submissions_user_idx ON academy.assignment_submissions USING btree (user_id, item_id);

CREATE INDEX bulk_emails_at_idx ON academy.bulk_emails USING btree (at DESC);

CREATE UNIQUE INDEX cert_enrollments_active_uq ON academy.cert_enrollments USING btree (user_id, path_slug) WHERE (left_at IS NULL);

CREATE UNIQUE INDEX cert_enrollments_leave_request_uq ON academy.cert_enrollments USING btree (user_id, leave_request_id) WHERE (leave_request_id IS NOT NULL);

CREATE INDEX cert_grants_user_idx ON academy.cert_grants USING btree (user_id, granted_at DESC);

CREATE INDEX cert_issue_pending_due_idx ON academy.cert_issue_pending USING btree (due_at);

CREATE INDEX cert_item_completions_user_idx ON academy.cert_item_completions USING btree (user_id, completed_at DESC);

CREATE INDEX course_conversations_learner_idx ON academy.course_conversations USING btree (learner_id, last_message_at DESC);

CREATE INDEX course_conversations_recent_idx ON academy.course_conversations USING btree (last_message_at DESC);

CREATE UNIQUE INDEX course_enrolments_open_uq ON academy.course_enrolments USING btree (course_id, user_id) WHERE (left_at IS NULL);

CREATE INDEX course_enrolments_user_idx ON academy.course_enrolments USING btree (user_id, enrolled_at DESC);

CREATE INDEX course_invitations_at_idx ON academy.course_invitations USING btree (at DESC);

CREATE INDEX course_item_prerequisites_prereq_idx ON academy.course_item_prerequisites USING btree (prerequisite_id);

CREATE INDEX course_item_rule_events_item_idx ON academy.course_item_rule_events USING btree (item_id, at DESC);

CREATE INDEX course_items_course_idx ON academy.course_items USING btree (course_id);

CREATE INDEX course_media_item_idx ON academy.course_media USING btree (item_id);

CREATE INDEX course_messages_conversation_idx ON academy.course_messages USING btree (conversation_id, sent_at);

CREATE INDEX course_private_links_course_idx ON academy.course_private_links USING btree (course_id, created_at DESC);

CREATE INDEX course_purchases_open_idx ON academy.course_purchases USING btree (state) WHERE (state = ANY (ARRAY['awaiting_signature'::text, 'submitted'::text, 'confirmed'::text, 'refunding'::text]));

CREATE INDEX course_purchases_user_idx ON academy.course_purchases USING btree (user_id, course_id, n DESC);

CREATE UNIQUE INDEX course_quiz_attempts_open_uq ON academy.course_quiz_attempts USING btree (item_id, user_id) WHERE (state = 'open'::text);

CREATE INDEX course_quiz_attempts_review_idx ON academy.course_quiz_attempts USING btree (item_id, finished_at) WHERE (state = 'pending_review'::text);

CREATE INDEX course_quiz_events_item_idx ON academy.course_quiz_events USING btree (item_id, at DESC);

CREATE UNIQUE INDEX course_quiz_score_events_curve_uq ON academy.course_quiz_score_events USING btree (attempt_id, file_sha256) WHERE (kind = 'curve'::text);

CREATE UNIQUE INDEX course_quiz_score_events_rescore_uq ON academy.course_quiz_score_events USING btree (attempt_id, revision) WHERE (kind = 'rescore'::text);

CREATE INDEX course_release_events_course_idx ON academy.course_release_events USING btree (course_id, at DESC);

CREATE UNIQUE INDEX course_survey_responses_user_uq ON academy.course_survey_responses USING btree (item_id, user_id) WHERE (user_id IS NOT NULL);

CREATE INDEX course_topics_topic_idx ON academy.course_topics USING btree (topic_id);

CREATE INDEX courses_state_idx ON academy.courses USING btree (state, created_at DESC);

CREATE INDEX discussion_posts_parent_idx ON academy.discussion_posts USING btree (parent_id, created_at);

CREATE INDEX discussion_posts_topic_idx ON academy.discussion_posts USING btree (course_id, topic_slug, created_at DESC) WHERE (parent_id IS NULL);

CREATE UNIQUE INDEX item_completion_events_request_uq ON academy.item_completion_events USING btree (user_id, client_request_id) WHERE (client_request_id IS NOT NULL);

CREATE INDEX item_completion_events_user_item_idx ON academy.item_completion_events USING btree (user_id, item_slug, recorded_at);

CREATE UNIQUE INDEX item_extensions_request_once_uq ON academy.item_extensions USING btree (user_id, client_request_id);

CREATE UNIQUE INDEX item_extensions_request_uq ON academy.item_extensions USING btree (user_id, item_slug, client_request_id);

CREATE INDEX item_videos_video_idx ON academy.item_videos USING btree (video_slug);

CREATE INDEX learner_events_user_idx ON academy.learner_events USING btree (user_id, at DESC);

CREATE INDEX learner_tags_user_idx ON academy.learner_tags USING btree (user_id);

CREATE INDEX learning_touches_day_idx ON academy.learning_touches USING btree (touched_at);

CREATE INDEX moderation_events_course_idx ON academy.moderation_events USING btree (course_id, recorded_at DESC);

CREATE INDEX moderation_events_unsent_idx ON academy.moderation_events USING btree (recorded_at) WHERE (notified_at IS NULL);

CREATE UNIQUE INDEX planner_todos_key_uq ON academy.planner_todos USING btree (user_id, client_key);

CREATE INDEX programme_courses_course_idx ON academy.programme_courses USING btree (course_slug);

CREATE UNIQUE INDEX quiz_attempts_number_uq ON academy.quiz_attempts USING btree (user_id, slug, number);

CREATE UNIQUE INDEX quiz_attempts_open_uq ON academy.quiz_attempts USING btree (user_id, slug) WHERE (finished_at IS NULL);

CREATE INDEX quiz_attempts_slug_idx ON academy.quiz_attempts USING btree (slug);

CREATE INDEX report_centre_tasks_list_idx ON academy.report_centre_tasks USING btree (requested_at DESC) WHERE (deleted_at IS NULL);

CREATE INDEX report_centre_tasks_open_idx ON academy.report_centre_tasks USING btree (state, requested_at) WHERE (deleted_at IS NULL);

CREATE INDEX report_tasks_requested_idx ON academy.report_tasks USING btree (requested_at DESC);

CREATE UNIQUE INDEX residency_open_user_cohort_idx ON academy.residency_applications USING btree (user_id, cohort_slug) WHERE (status = 'applied'::academy.residency_status);

CREATE INDEX residency_status_cohort_idx ON academy.residency_applications USING btree (status, cohort_slug, applied_at DESC);

CREATE INDEX residency_user_idx ON academy.residency_applications USING btree (user_id, applied_at DESC);

CREATE UNIQUE INDEX room_invites_pk ON academy.room_invites USING btree (room_id, user_id);

CREATE INDEX room_invites_user_idx ON academy.room_invites USING btree (user_id);

CREATE INDEX room_pinned_lessons_order_idx ON academy.room_pinned_lessons USING btree (room_id, "position");

CREATE INDEX rooms_kind_idx ON academy.rooms USING btree (kind, access);

CREATE UNIQUE INDEX rooms_slug_idx ON academy.rooms USING btree (slug);

CREATE INDEX session_attendees_live_idx ON academy.session_attendees USING btree (session_id, left_at);

CREATE UNIQUE INDEX session_attendees_pk ON academy.session_attendees USING btree (session_id, user_id);

CREATE INDEX sessions_room_idx ON academy.sessions USING btree (room_id, starts_at);

CREATE INDEX sessions_status_idx ON academy.sessions USING btree (status, starts_at);

CREATE INDEX staff_enrolment_events_at_idx ON academy.staff_enrolment_events USING btree (at DESC);

CREATE INDEX team_changes_scope_idx ON academy.team_changes USING btree (scope, proposed_at DESC);

CREATE INDEX team_roles_account_idx ON academy.team_roles USING btree (account_id);

CREATE UNIQUE INDEX tournament_seasons_slug_idx ON academy.tournament_seasons USING btree (slug);

CREATE INDEX tournament_seasons_status_idx ON academy.tournament_seasons USING btree (status, starts_at DESC);

CREATE INDEX tournament_standings_rank_idx ON academy.tournament_standings USING btree (season_id, score DESC, updated_at);

ALTER TABLE ONLY academy.access_grant_events
    ADD CONSTRAINT access_grant_events_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES academy.access_grants(id);

ALTER TABLE ONLY academy.assignment_feedback_reads
    ADD CONSTRAINT assignment_feedback_reads_grade_event_id_fkey FOREIGN KEY (grade_event_id) REFERENCES academy.assignment_grade_events(id);

ALTER TABLE ONLY academy.assignment_files
    ADD CONSTRAINT assignment_files_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.assignment_grade_events
    ADD CONSTRAINT assignment_grade_events_bulk_id_fkey FOREIGN KEY (bulk_id) REFERENCES academy.assignment_bulk_grades(id);

ALTER TABLE ONLY academy.assignment_grade_events
    ADD CONSTRAINT assignment_grade_events_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES academy.assignment_submissions(id);

ALTER TABLE ONLY academy.assignment_grader_leases
    ADD CONSTRAINT assignment_grader_leases_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES academy.assignment_submissions(id);

ALTER TABLE ONLY academy.assignment_review_steps
    ADD CONSTRAINT assignment_review_steps_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_assignments(item_id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.assignment_review_steps
    ADD CONSTRAINT assignment_review_steps_rubric_id_fkey FOREIGN KEY (rubric_id) REFERENCES academy.assignment_rubrics(id);

ALTER TABLE ONLY academy.assignment_reviews
    ADD CONSTRAINT assignment_reviews_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id);

ALTER TABLE ONLY academy.assignment_reviews
    ADD CONSTRAINT assignment_reviews_rubric_id_fkey FOREIGN KEY (rubric_id) REFERENCES academy.assignment_rubrics(id);

ALTER TABLE ONLY academy.assignment_reviews
    ADD CONSTRAINT assignment_reviews_submission_fk FOREIGN KEY (item_id, author_id, version) REFERENCES academy.assignment_submissions(item_id, user_id, version);

ALTER TABLE ONLY academy.assignment_rubrics
    ADD CONSTRAINT assignment_rubrics_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.assignment_submissions
    ADD CONSTRAINT assignment_submissions_file_id_fkey FOREIGN KEY (file_id) REFERENCES academy.assignment_files(id);

ALTER TABLE ONLY academy.assignment_submissions
    ADD CONSTRAINT assignment_submissions_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id);

ALTER TABLE ONLY academy.bulk_email_recipients
    ADD CONSTRAINT bulk_email_recipients_email_id_fkey FOREIGN KEY (email_id) REFERENCES academy.bulk_emails(id);

ALTER TABLE ONLY academy.cert_designs
    ADD CONSTRAINT cert_designs_cert_id_active_revision_fkey FOREIGN KEY (cert_id, active_revision) REFERENCES academy.cert_design_revisions(cert_id, revision);

ALTER TABLE ONLY academy.cert_designs
    ADD CONSTRAINT cert_designs_cert_id_revision_fkey FOREIGN KEY (cert_id, revision) REFERENCES academy.cert_design_revisions(cert_id, revision);

ALTER TABLE ONLY academy.course_assignments
    ADD CONSTRAINT course_assignments_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_conversations
    ADD CONSTRAINT course_conversations_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.course_enrolments
    ADD CONSTRAINT course_enrolments_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.course_events
    ADD CONSTRAINT course_events_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.course_grade_reports
    ADD CONSTRAINT course_grade_reports_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_grading_policies
    ADD CONSTRAINT course_grading_policies_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_item_captions
    ADD CONSTRAINT course_item_captions_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_item_captions
    ADD CONSTRAINT course_item_captions_media_id_fkey FOREIGN KEY (media_id) REFERENCES academy.course_media(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_item_extensions
    ADD CONSTRAINT course_item_extensions_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_item_prerequisite_sets
    ADD CONSTRAINT course_item_prerequisite_sets_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_item_prerequisites
    ADD CONSTRAINT course_item_prerequisites_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_item_prerequisites
    ADD CONSTRAINT course_item_prerequisites_prerequisite_id_fkey FOREIGN KEY (prerequisite_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_items
    ADD CONSTRAINT course_items_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.course_items
    ADD CONSTRAINT course_items_live_fk FOREIGN KEY (id, live_revision) REFERENCES academy.lesson_revisions(item_id, revision) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY academy.course_items
    ADD CONSTRAINT course_items_section_id_fkey FOREIGN KEY (section_id) REFERENCES academy.course_sections(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_late_policies
    ADD CONSTRAINT course_late_policies_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_media
    ADD CONSTRAINT course_media_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_messages
    ADD CONSTRAINT course_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES academy.course_conversations(id);

ALTER TABLE ONLY academy.course_pacing
    ADD CONSTRAINT course_pacing_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_private_links
    ADD CONSTRAINT course_private_links_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.course_purchases
    ADD CONSTRAINT course_purchases_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.course_quiz_attempts
    ADD CONSTRAINT course_quiz_attempts_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id);

ALTER TABLE ONLY academy.course_quiz_score_events
    ADD CONSTRAINT course_quiz_score_events_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES academy.course_quiz_attempts(id);

ALTER TABLE ONLY academy.course_quizzes
    ADD CONSTRAINT course_quizzes_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_section_releases
    ADD CONSTRAINT course_section_releases_section_id_fkey FOREIGN KEY (section_id) REFERENCES academy.course_sections(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_sections
    ADD CONSTRAINT course_sections_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.course_survey_responses
    ADD CONSTRAINT course_survey_responses_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id);

ALTER TABLE ONLY academy.course_survey_takers
    ADD CONSTRAINT course_survey_takers_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id);

ALTER TABLE ONLY academy.course_topics
    ADD CONSTRAINT course_topics_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.course_topics
    ADD CONSTRAINT course_topics_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES academy.topics(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.custom_role_events
    ADD CONSTRAINT custom_role_events_role_id_fkey FOREIGN KEY (role_id) REFERENCES academy.custom_roles(id);

ALTER TABLE ONLY academy.discussion_follows
    ADD CONSTRAINT discussion_follows_post_id_fkey FOREIGN KEY (post_id) REFERENCES academy.discussion_posts(id);

ALTER TABLE ONLY academy.discussion_likes
    ADD CONSTRAINT discussion_likes_post_id_fkey FOREIGN KEY (post_id) REFERENCES academy.discussion_posts(id);

ALTER TABLE ONLY academy.discussion_posts
    ADD CONSTRAINT discussion_posts_accepted_reply_id_fkey FOREIGN KEY (accepted_reply_id) REFERENCES academy.discussion_posts(id);

ALTER TABLE ONLY academy.discussion_posts
    ADD CONSTRAINT discussion_posts_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.discussion_posts
    ADD CONSTRAINT discussion_posts_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES academy.discussion_posts(id);

ALTER TABLE ONLY academy.discussion_reports
    ADD CONSTRAINT discussion_reports_post_id_fkey FOREIGN KEY (post_id) REFERENCES academy.discussion_posts(id);

ALTER TABLE ONLY academy.discussion_topic_events
    ADD CONSTRAINT discussion_topic_events_course_id_slug_fkey FOREIGN KEY (course_id, slug) REFERENCES academy.discussion_topics(course_id, slug);

ALTER TABLE ONLY academy.discussion_topics
    ADD CONSTRAINT discussion_topics_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.featured_items
    ADD CONSTRAINT featured_items_course_item_id_fkey FOREIGN KEY (course_item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.lesson_drafts
    ADD CONSTRAINT lesson_drafts_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.lesson_revisions
    ADD CONSTRAINT lesson_revisions_item_id_fkey FOREIGN KEY (item_id) REFERENCES academy.course_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.moderation_events
    ADD CONSTRAINT moderation_events_course_id_fkey FOREIGN KEY (course_id) REFERENCES academy.courses(id);

ALTER TABLE ONLY academy.moderation_events
    ADD CONSTRAINT moderation_events_post_id_fkey FOREIGN KEY (post_id) REFERENCES academy.discussion_posts(id);

ALTER TABLE ONLY academy.programme_courses
    ADD CONSTRAINT programme_courses_programme_slug_fkey FOREIGN KEY (programme_slug) REFERENCES academy.programmes(slug) ON DELETE CASCADE;

ALTER TABLE ONLY academy.programme_events
    ADD CONSTRAINT programme_events_programme_slug_fkey FOREIGN KEY (programme_slug) REFERENCES academy.programmes(slug) ON DELETE CASCADE;

ALTER TABLE ONLY academy.report_centre_events
    ADD CONSTRAINT report_centre_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES academy.report_centre_tasks(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.room_invites
    ADD CONSTRAINT room_invites_room_id_fkey FOREIGN KEY (room_id) REFERENCES academy.rooms(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.room_pinned_lessons
    ADD CONSTRAINT room_pinned_lessons_room_id_fkey FOREIGN KEY (room_id) REFERENCES academy.rooms(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.session_attendees
    ADD CONSTRAINT session_attendees_session_id_fkey FOREIGN KEY (session_id) REFERENCES academy.sessions(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.sessions
    ADD CONSTRAINT sessions_room_id_fkey FOREIGN KEY (room_id) REFERENCES academy.rooms(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.team_roles
    ADD CONSTRAINT team_roles_change_id_fkey FOREIGN KEY (change_id) REFERENCES academy.team_changes(id);

ALTER TABLE ONLY academy.tournament_freeze_snapshots
    ADD CONSTRAINT tournament_freeze_snapshots_season_id_fkey FOREIGN KEY (season_id) REFERENCES academy.tournament_seasons(id) ON DELETE CASCADE;

ALTER TABLE ONLY academy.tournament_standings
    ADD CONSTRAINT tournament_standings_season_id_fkey FOREIGN KEY (season_id) REFERENCES academy.tournament_seasons(id) ON DELETE CASCADE;
