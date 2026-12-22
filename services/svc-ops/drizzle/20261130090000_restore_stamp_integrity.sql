-- svc-ops: the whole database as of 30 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

-- A function here names a table made further down.
SET LOCAL check_function_bodies = false;

CREATE FUNCTION ops.alert_channel_attempts_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_channel_attempt_immutable';
END $$;

CREATE FUNCTION ops.alert_contact_versions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_contact_version_immutable';
END $$;

CREATE FUNCTION ops.alert_heartbeats_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_heartbeat_immutable';
END $$;

CREATE FUNCTION ops.alert_history_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_history_immutable';
END $$;

CREATE FUNCTION ops.alert_notify_audit_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_notify_audit_immutable';
END $$;

CREATE FUNCTION ops.alert_quality_versions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_quality_version_immutable';
END $$;

CREATE FUNCTION ops.alert_route_versions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_route_version_immutable';
END $$;

CREATE FUNCTION ops.alert_rule_versions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_rule_version_immutable';
END $$;

CREATE FUNCTION ops.alert_send_claims_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_send_claim_immutable';
END $$;

CREATE FUNCTION ops.alert_silences_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_silence_immutable';
END $$;

CREATE FUNCTION ops.alert_template_versions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_template_version_immutable';
END $$;

CREATE FUNCTION ops.alert_test_beats_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.alert_test_beat_immutable';
END $$;

CREATE FUNCTION ops.capital_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.capital_record_immutable';
END $$;

CREATE FUNCTION ops.compliance_case_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.compliance_case_event_immutable';
END $$;

CREATE FUNCTION ops.console_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;

CREATE FUNCTION ops.console_mode_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.console_mode_log is append-only' USING ERRCODE = 'restrict_violation';
END $$;

CREATE FUNCTION ops.crm_activity_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='DELETE' AND ops.crm_erasure_delete_allowed(TG_TABLE_NAME,to_jsonb(OLD)) THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'ops.crm.activity_immutable';
END;
$$;

CREATE FUNCTION ops.crm_apply_erasure(intent uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE e ops.crm_erasure_intents; orgs uuid[];
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('ops.crm.privacy'));
 SELECT * INTO e FROM ops.crm_erasure_intents WHERE id=intent FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM ops.crm_erasure_notifications n WHERE n.intent_id=intent AND n.receipt IS NULL)
  OR (SELECT count(*) FROM ops.crm_erasure_notifications WHERE intent_id=intent)<>cardinality(e.submission_ids) THEN
  RAISE EXCEPTION 'ops.crm.erasure_evidence_missing';
 END IF;
 IF EXISTS(SELECT 1 FROM ops.crm_outbox WHERE submission_id=ANY(e.submission_ids) AND lease_until>clock_timestamp()) THEN
  RAISE EXCEPTION 'ops.crm.notification_in_flight';
 END IF;
 PERFORM set_config('ops.crm.erasure_intent',intent::text,true);
 SELECT array_agg(DISTINCT organisation_id) INTO orgs FROM ops.crm_contact_organisations WHERE contact_id=ANY(e.contact_ids);
 INSERT INTO ops.crm_erased_requests(request_id)
  SELECT request_id FROM ops.crm_requests r WHERE r.submission_id=ANY(e.submission_ids)
   OR EXISTS(SELECT 1 FROM unnest(e.contact_ids || e.submission_ids || e.opportunity_ids) selected_id WHERE position(selected_id::text IN r.result::text)>0)
  ON CONFLICT DO NOTHING;
 DELETE FROM ops.crm_workflow_audit WHERE subject_id=ANY(e.contact_ids || e.opportunity_ids)
  OR (subject_type='export' AND EXISTS(SELECT 1 FROM ops.crm_requests r JOIN ops.crm_erased_requests x USING(request_id) WHERE r.result->>'exportId'=ops.crm_workflow_audit.subject_id::text))
  OR subject_id IN (SELECT id FROM ops.crm_tasks WHERE opportunity_id=ANY(e.opportunity_ids));
 DELETE FROM ops.crm_requests WHERE request_id IN (SELECT request_id FROM ops.crm_erased_requests);
 DELETE FROM ops.crm_retention_reviews WHERE canonical_contact_id=ANY(e.contact_ids);
 DELETE FROM ops.crm_activities WHERE opportunity_id=ANY(e.opportunity_ids);
 DELETE FROM ops.crm_interactions WHERE opportunity_id=ANY(e.opportunity_ids);
 DELETE FROM ops.crm_tasks WHERE opportunity_id=ANY(e.opportunity_ids);
 DELETE FROM ops.crm_outbox WHERE submission_id=ANY(e.submission_ids);
 DELETE FROM ops.crm_opportunities WHERE id=ANY(e.opportunity_ids);
 DELETE FROM ops.crm_submissions WHERE id=ANY(e.submission_ids);
 DELETE FROM ops.crm_contact_merges WHERE source_contact_id=ANY(e.contact_ids) OR target_contact_id=ANY(e.contact_ids);
 DELETE FROM ops.crm_contact_aliases WHERE contact_id=ANY(e.contact_ids) OR canonical_contact_id=ANY(e.contact_ids);
 DELETE FROM ops.crm_contact_organisations WHERE contact_id=ANY(e.contact_ids);
 DELETE FROM ops.crm_contacts WHERE id=ANY(e.contact_ids);
 DELETE FROM ops.crm_organisations o WHERE id=ANY(orgs) AND NOT EXISTS(SELECT 1 FROM ops.crm_contact_organisations c WHERE c.organisation_id=o.id)
  AND NOT EXISTS(SELECT 1 FROM ops.crm_opportunities p WHERE p.organisation_id=o.id);
 PERFORM set_config('ops.crm.erasure_intent','',true);
END;
$$;

CREATE FUNCTION ops.crm_dispatch_origin_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.business_key IS DISTINCT FROM OLD.business_key OR NEW.submission_id IS DISTINCT FROM OLD.submission_id
   OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.payload IS DISTINCT FROM OLD.payload
   OR NEW.opportunity_id IS DISTINCT FROM OLD.opportunity_id OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
   OR (OLD.dispatch_payload IS NOT NULL AND NEW.dispatch_payload IS DISTINCT FROM OLD.dispatch_payload) THEN
  RAISE EXCEPTION 'ops.crm.dispatch_origin_immutable';
 END IF;
 RETURN NEW;
END;
$$;

CREATE FUNCTION ops.crm_erasure_delete_allowed(table_name text, row_value jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT EXISTS (
  SELECT 1 FROM ops.crm_erasure_intents e
  WHERE e.id::text=current_setting('ops.crm.erasure_intent',true)
   AND NOT EXISTS(SELECT 1 FROM ops.crm_erasure_notifications n WHERE n.intent_id=e.id AND n.receipt IS NULL)
   AND CASE table_name
    WHEN 'crm_retention_reviews' THEN (row_value->>'canonical_contact_id')::uuid=ANY(e.contact_ids)
    WHEN 'crm_contacts' THEN (row_value->>'id')::uuid=ANY(e.contact_ids)
    WHEN 'crm_submissions' THEN (row_value->>'id')::uuid=ANY(e.submission_ids)
    WHEN 'crm_opportunities' THEN (row_value->>'id')::uuid=ANY(e.opportunity_ids)
    WHEN 'crm_outbox' THEN (row_value->>'submission_id')::uuid=ANY(e.submission_ids)
    WHEN 'crm_tasks' THEN (row_value->>'opportunity_id')::uuid=ANY(e.opportunity_ids)
    WHEN 'crm_activities' THEN (row_value->>'opportunity_id')::uuid=ANY(e.opportunity_ids)
    WHEN 'crm_interactions' THEN (row_value->>'opportunity_id')::uuid=ANY(e.opportunity_ids)
    WHEN 'crm_contact_merges' THEN (row_value->>'source_contact_id')::uuid=ANY(e.contact_ids) OR (row_value->>'target_contact_id')::uuid=ANY(e.contact_ids)
    WHEN 'crm_workflow_audit' THEN (row_value->>'subject_id')::uuid=ANY(e.contact_ids || e.opportunity_ids)
     OR (row_value->>'subject_type'='export' AND EXISTS(SELECT 1 FROM ops.crm_requests r JOIN ops.crm_erased_requests x USING(request_id) WHERE r.result->>'exportId'=row_value->>'subject_id'))
     OR EXISTS(SELECT 1 FROM ops.crm_tasks t WHERE t.id=(row_value->>'subject_id')::uuid AND t.opportunity_id=ANY(e.opportunity_ids))
    ELSE false END
 );
$$;

CREATE FUNCTION ops.crm_private_delete_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF ops.crm_erasure_delete_allowed(TG_TABLE_NAME,to_jsonb(OLD)) THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'ops.crm.erasure_required';
END;
$$;

CREATE FUNCTION ops.crm_publication_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.intent_id<>OLD.intent_id OR NEW.body<>OLD.body OR NEW.digest<>OLD.digest OR NEW.prepared_at<>OLD.prepared_at THEN
  RAISE EXCEPTION 'ops.crm.publication_immutable';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION ops.crm_submission_origin_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE i integer;
BEGIN
 IF NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.original_contact IS DISTINCT FROM OLD.original_contact
   OR NEW.attribution IS DISTINCT FROM OLD.attribution OR (NEW.record->'contact')-'interests' IS DISTINCT FROM (OLD.record->'contact')-'interests'
   OR (OLD.first_completed_at IS NOT NULL AND NEW.first_completed_at IS DISTINCT FROM OLD.first_completed_at)
   OR NEW.record->>'contactId' IS DISTINCT FROM OLD.record->>'contactId'
   OR NEW.record->>'capturedAt' IS DISTINCT FROM OLD.record->>'capturedAt' THEN
  RAISE EXCEPTION 'ops.crm.submission_origin_immutable';
 END IF;
 IF jsonb_array_length(NEW.record->'contact'->'interests') < jsonb_array_length(OLD.record->'contact'->'interests') THEN
  RAISE EXCEPTION 'ops.crm.interests_append_only';
 END IF;
 FOR i IN SELECT generate_series(0,jsonb_array_length(OLD.record->'contact'->'interests')-1) LOOP
  IF NEW.record->'contact'->'interests'->i IS DISTINCT FROM OLD.record->'contact'->'interests'->i THEN
   RAISE EXCEPTION 'ops.crm.interests_append_only';
  END IF;
 END LOOP;
 IF jsonb_array_length(NEW.record->'questionnaires') < jsonb_array_length(OLD.record->'questionnaires') THEN
  RAISE EXCEPTION 'ops.crm.answers_immutable';
 END IF;
 FOR i IN SELECT generate_series(0,jsonb_array_length(OLD.record->'questionnaires')-1) LOOP
  IF NEW.record->'questionnaires'->i IS DISTINCT FROM OLD.record->'questionnaires'->i THEN
   RAISE EXCEPTION 'ops.crm.answers_immutable';
  END IF;
 END LOOP;
 RETURN NEW;
END;
$$;

CREATE FUNCTION ops.crm_workflow_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='DELETE' AND ops.crm_erasure_delete_allowed(TG_TABLE_NAME,to_jsonb(OLD)) THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'ops.crm.workflow_history_immutable';
END;
$$;

CREATE FUNCTION ops.ledger_reversals_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN
  RAISE EXCEPTION 'ops.ledger_reversals rows are never deleted' USING ERRCODE = 'restrict_violation';
 END IF;
 IF OLD.state IN ('posted', 'refused') THEN
  RAISE EXCEPTION 'a settled reversal request never changes' USING ERRCODE = 'restrict_violation';
 END IF;
 IF NEW.original_tx_id <> OLD.original_tx_id OR NEW.ordinal <> OLD.ordinal OR NEW.ledger_key <> OLD.ledger_key
    OR NEW.reason <> OLD.reason OR NEW.case_ref <> OLD.case_ref OR NEW.requested_by <> OLD.requested_by
    OR NEW.requested_at <> OLD.requested_at THEN
  RAISE EXCEPTION 'a reversal request keeps its original, key, words and requester' USING ERRCODE = 'restrict_violation';
 END IF;
 IF OLD.approval_id IS NOT NULL AND (NEW.approval_id IS DISTINCT FROM OLD.approval_id OR NEW.approver_id IS DISTINCT FROM OLD.approver_id) THEN
  RAISE EXCEPTION 'a reversal request is approved once' USING ERRCODE = 'restrict_violation';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION ops.protocol_listing_decisions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.protocol_listing_decision_immutable';
END $$;

CREATE FUNCTION ops.protocol_reason_code_changes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.protocol_reason_code_change_immutable';
END $$;

CREATE FUNCTION ops.public_settings_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.public_settings_log is append-only' USING ERRCODE = 'restrict_violation';
END $$;

CREATE FUNCTION ops.reconciliation_alert_events_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN
  RAISE EXCEPTION 'ops.reconciliation_alert_events rows are never deleted' USING ERRCODE = 'restrict_violation';
 END IF;
 IF OLD.published_at IS NOT NULL OR NEW.published_at IS NULL OR NEW.id <> OLD.id OR NEW.alert_id <> OLD.alert_id
    OR NEW.sequence <> OLD.sequence OR NEW.name <> OLD.name OR NEW.payload <> OLD.payload
    OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.created_at <> OLD.created_at THEN
  RAISE EXCEPTION 'an alert event is never edited; it is only marked published once' USING ERRCODE = 'restrict_violation';
 END IF;
 RETURN NEW;
END;
$$;

CREATE FUNCTION ops.reconciliation_alert_snoozes_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN
  RAISE EXCEPTION 'ops.reconciliation_alert_snoozes rows are never deleted' USING ERRCODE = 'restrict_violation';
 END IF;
 IF OLD.expired_at IS NOT NULL OR NEW.expired_at IS NULL OR NEW.id <> OLD.id OR NEW.alert_id <> OLD.alert_id
    OR NEW.starts_at <> OLD.starts_at OR NEW.ends_at <> OLD.ends_at OR NEW.snoozed_by <> OLD.snoozed_by
    OR NEW.reason IS DISTINCT FROM OLD.reason THEN
  RAISE EXCEPTION 'a snooze is never edited; it only expires once' USING ERRCODE = 'restrict_violation';
 END IF;
 RETURN NEW;
END;
$$;

CREATE FUNCTION ops.reconciliation_alert_timeline_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.reconciliation_alert_timeline is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION ops.reconciliation_alerts_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN
  RAISE EXCEPTION 'ops.reconciliation_alerts rows are never deleted' USING ERRCODE = 'restrict_violation';
 END IF;
 IF NEW.id <> OLD.id OR NEW.kind <> OLD.kind OR NEW.control_id <> OLD.control_id
    OR NEW.asset_id IS DISTINCT FROM OLD.asset_id OR NEW.period_start <> OLD.period_start OR NEW.cause <> OLD.cause
    OR NEW.first_seen <> OLD.first_seen OR NEW.occurrences < OLD.occurrences OR NEW.version <> OLD.version + 1 THEN
  RAISE EXCEPTION 'a reconciliation alert keeps its fingerprint and only counts up' USING ERRCODE = 'restrict_violation';
 END IF;
 IF OLD.state = 'accepted' THEN
  RAISE EXCEPTION 'an accepted reconciliation alert is frozen' USING ERRCODE = 'restrict_violation';
 END IF;
 IF OLD.state = 'resolved' AND NEW.state NOT IN ('resolved', 'open') THEN
  RAISE EXCEPTION 'a resolved reconciliation alert only reopens' USING ERRCODE = 'restrict_violation';
 END IF;
 IF OLD.state = 'resolved' AND NEW.state = 'resolved' AND (NEW.resolution IS DISTINCT FROM OLD.resolution
    OR NEW.resolved_by IS DISTINCT FROM OLD.resolved_by OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
    OR NEW.corrective_tx_ids IS DISTINCT FROM OLD.corrective_tx_ids OR NEW.passing_run_id IS DISTINCT FROM OLD.passing_run_id
    OR NEW.resolve_note IS DISTINCT FROM OLD.resolve_note) THEN
  RAISE EXCEPTION 'a resolution is never rewritten' USING ERRCODE = 'restrict_violation';
 END IF;
 -- An acknowledgement is never rewritten; only a reopen (resolved to open) clears it, and the timeline keeps it.
 IF OLD.ack_by IS NOT NULL AND (NEW.ack_by IS DISTINCT FROM OLD.ack_by OR NEW.ack_at IS DISTINCT FROM OLD.ack_at
    OR NEW.ack_note IS DISTINCT FROM OLD.ack_note)
    AND NOT (OLD.state = 'resolved' AND NEW.state = 'open' AND NEW.ack_by IS NULL) THEN
  RAISE EXCEPTION 'an acknowledgement is never rewritten' USING ERRCODE = 'restrict_violation';
 END IF;
 RETURN NEW;
END;
$$;

CREATE FUNCTION ops.reconciliation_platform_incidents_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.reconciliation_platform_incidents is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION ops.restore_stamps_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.restore_stamp_immutable';
END $$;

CREATE FUNCTION ops.restore_steps_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.restore_step_immutable';
END $$;

CREATE FUNCTION ops.staff_hold_movements_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN
  RAISE EXCEPTION 'ops.staff_hold_movements rows are never deleted' USING ERRCODE = 'restrict_violation';
 END IF;
 IF NEW.hold_no <> OLD.hold_no OR NEW.kind <> OLD.kind OR NEW.no <> OLD.no OR NEW.amount <> OLD.amount
    OR NEW.ledger_key <> OLD.ledger_key OR NEW.request_key <> OLD.request_key OR NEW.cause <> OLD.cause THEN
  RAISE EXCEPTION 'a staff hold movement keeps its key, number and amount' USING ERRCODE = 'restrict_violation';
 END IF;
 IF OLD.status = 'refused' AND OLD.code = 'ledger.post_lost' AND OLD.uncertain THEN
  -- Read again (only checked_at moves); found in the book after all (posted, with the transaction id); or found holding
  -- another post (refused ledger.idempotency_conflict, for good).
  IF (NEW.status = 'refused' AND NEW.code = 'ledger.post_lost' AND NEW.tx_id IS NULL
      AND NEW.settled_at IS NOT DISTINCT FROM OLD.settled_at)
     OR (NEW.status = 'posted' AND NEW.tx_id IS NOT NULL AND NEW.code IS NULL)
     OR (NEW.status = 'refused' AND NEW.code = 'ledger.idempotency_conflict' AND NEW.tx_id IS NULL) THEN
   IF NOT NEW.uncertain OR NEW.attempts <> OLD.attempts OR NEW.approval_id IS DISTINCT FROM OLD.approval_id
      OR NEW.requester_id IS DISTINCT FROM OLD.requester_id OR NEW.approver_id IS DISTINCT FROM OLD.approver_id
      OR NEW.confirm_account IS DISTINCT FROM OLD.confirm_account OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
      OR NEW.created_at <> OLD.created_at OR NEW.last_attempt_at IS DISTINCT FROM OLD.last_attempt_at THEN
    RAISE EXCEPTION 'a lost staff hold movement keeps its request' USING ERRCODE = 'restrict_violation';
   END IF;
   RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a lost staff hold movement only becomes posted' USING ERRCODE = 'restrict_violation';
 END IF;
 IF OLD.status IN ('posted', 'refused') THEN
  RAISE EXCEPTION 'a settled staff hold movement never changes' USING ERRCODE = 'restrict_violation';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION ops.venue_cost_entries_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'ops.venue_cost_entry_immutable';
END $$;

CREATE TABLE ops.alert_channel_attempts (
    notification_id text NOT NULL,
    attempt integer NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    code text,
    actor text NOT NULL,
    reason text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT alert_channel_attempts_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_channel_attempts_attempt_check CHECK ((attempt >= 1)),
    CONSTRAINT alert_channel_attempts_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_channel_attempts_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_channel_attempts_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500)))
);

CREATE TABLE ops.alert_contact_versions (
    contact_id text NOT NULL,
    version integer NOT NULL,
    snapshot jsonb NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT alert_contact_versions_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_contact_versions_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_contact_versions_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_contact_versions_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_contact_versions_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_contacts (
    contact_id text NOT NULL,
    name text NOT NULL,
    integrations jsonb NOT NULL,
    version integer NOT NULL,
    retired_at timestamp with time zone,
    actor text NOT NULL,
    reason text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT alert_contacts_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_contacts_contact_id_check CHECK ((contact_id ~ '^[a-z][a-z0-9_-]{0,62}$'::text)),
    CONSTRAINT alert_contacts_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120))),
    CONSTRAINT alert_contacts_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_contacts_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_heartbeats (
    id bigint NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT alert_heartbeats_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_heartbeats_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_heartbeats_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_heartbeats_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500)))
);

ALTER TABLE ops.alert_heartbeats ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.alert_heartbeats_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.alert_instances (
    rule_id uuid NOT NULL,
    instance text NOT NULL,
    state text NOT NULL,
    health text NOT NULL,
    epoch integer NOT NULL,
    pending_since timestamp with time zone,
    firing_since timestamp with time zone,
    last_evaluated_at timestamp with time zone NOT NULL,
    last_value text,
    last_code text,
    kept boolean DEFAULT false NOT NULL,
    CONSTRAINT alert_instances_epoch_check CHECK ((epoch >= 0)),
    CONSTRAINT alert_instances_health_check CHECK ((health = ANY (ARRAY['ok'::text, 'error'::text, 'no_data'::text]))),
    CONSTRAINT alert_instances_instance_check CHECK ((instance ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_instances_state_check CHECK ((state = ANY (ARRAY['normal'::text, 'pending'::text, 'firing'::text])))
);

CREATE TABLE ops.alert_notifications (
    notification_id text NOT NULL,
    contact_id text NOT NULL,
    integration_id text NOT NULL,
    ordinal integer NOT NULL,
    idempotency_key text,
    CONSTRAINT alert_notifications_idempotency_key_check CHECK (((idempotency_key IS NULL) OR ((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200)))),
    CONSTRAINT alert_notifications_notification_id_check CHECK ((notification_id ~ '^ops:notify:[a-z][a-z0-9_-]{0,62}:[1-9][0-9]*$'::text)),
    CONSTRAINT alert_notifications_ordinal_check CHECK ((ordinal >= 1))
);

CREATE TABLE ops.alert_notify_audit (
    id bigint NOT NULL,
    action text NOT NULL,
    subject text NOT NULL,
    before jsonb,
    after jsonb,
    actor text NOT NULL,
    reason text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT alert_notify_audit_action_check CHECK ((action = ANY (ARRAY['route.saved'::text, 'contact.saved'::text, 'contact.retired'::text, 'silence.created'::text, 'channel.tested'::text, 'grouping.refused'::text, 'grouping.suppressed'::text, 'grouping.sent'::text]))),
    CONSTRAINT alert_notify_audit_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_notify_audit_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_notify_audit_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_notify_audit_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_notify_audit_subject_check CHECK (((length(subject) >= 1) AND (length(subject) <= 200)))
);

ALTER TABLE ops.alert_notify_audit ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.alert_notify_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.alert_outbox (
    id bigint NOT NULL,
    event text NOT NULL,
    idempotency_key text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    CONSTRAINT alert_outbox_event_check CHECK ((event = ANY (ARRAY['coreOpsAlertRuleUpdated'::text, 'coreOpsAlertOpened'::text, 'coreOpsAlertResolved'::text, 'coreOpsAlertPolicyUpdated'::text])))
);

ALTER TABLE ops.alert_outbox ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.alert_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.alert_quality_policy (
    id integer NOT NULL,
    requirements jsonb NOT NULL,
    version integer NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT alert_quality_policy_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_quality_policy_id_check CHECK ((id = 1)),
    CONSTRAINT alert_quality_policy_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_quality_policy_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_quality_policy_versions (
    version integer NOT NULL,
    requirements jsonb NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT alert_quality_policy_versions_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_quality_policy_versions_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_quality_policy_versions_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_quality_policy_versions_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_quality_policy_versions_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_route_policy (
    id integer NOT NULL,
    body jsonb NOT NULL,
    version integer NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT alert_route_policy_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_route_policy_id_check CHECK ((id = 1)),
    CONSTRAINT alert_route_policy_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_route_policy_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_route_versions (
    version integer NOT NULL,
    body jsonb NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT alert_route_versions_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_route_versions_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_route_versions_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_route_versions_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_route_versions_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_rule_versions (
    rule_id uuid NOT NULL,
    version integer NOT NULL,
    change text NOT NULL,
    snapshot jsonb NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT alert_rule_versions_change_check CHECK ((change = ANY (ARRAY['created'::text, 'updated'::text, 'paused'::text, 'resumed'::text, 'retired'::text, 'restored'::text]))),
    CONSTRAINT alert_rule_versions_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_rule_versions_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_rule_versions_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_rule_versions_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_rules (
    id uuid NOT NULL,
    name text NOT NULL,
    folder text NOT NULL,
    rule_group text NOT NULL,
    signal text NOT NULL,
    operator text NOT NULL,
    threshold text NOT NULL,
    interval_seconds integer NOT NULL,
    pending_seconds integer NOT NULL,
    labels jsonb NOT NULL,
    labels_hash text,
    annotations jsonb NOT NULL,
    no_data text NOT NULL,
    exec_error text NOT NULL,
    paused boolean NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    retired_at timestamp with time zone,
    CONSTRAINT alert_rules_exec_error_check CHECK ((exec_error = ANY (ARRAY['alerting'::text, 'keep_last'::text, 'normal'::text]))),
    CONSTRAINT alert_rules_interval_seconds_check CHECK ((interval_seconds >= 1)),
    CONSTRAINT alert_rules_labels_hash_check CHECK ((labels_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_rules_no_data_check CHECK ((no_data = ANY (ARRAY['alerting'::text, 'keep_last'::text, 'normal'::text]))),
    CONSTRAINT alert_rules_operator_check CHECK ((operator = ANY (ARRAY['gt'::text, 'gte'::text, 'lt'::text, 'lte'::text, 'eq'::text]))),
    CONSTRAINT alert_rules_pending_seconds_check CHECK ((pending_seconds >= 0)),
    CONSTRAINT alert_rules_threshold_check CHECK ((threshold ~ '^-?[0-9]+(\.[0-9]{1,18})?$'::text)),
    CONSTRAINT alert_rules_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_send_claims (
    idempotency_key text NOT NULL,
    attempt integer NOT NULL,
    notification_id text NOT NULL,
    fingerprint text NOT NULL,
    claimed_at timestamp with time zone NOT NULL,
    CONSTRAINT alert_send_claims_attempt_check CHECK ((attempt >= 1)),
    CONSTRAINT alert_send_claims_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_send_claims_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200)))
);

CREATE TABLE ops.alert_silences (
    silence_id text NOT NULL,
    matchers jsonb NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT alert_silences_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_silences_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_silences_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_silences_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_silences_silence_id_check CHECK ((silence_id ~ '^[a-z][a-z0-9_-]{0,62}$'::text))
);

CREATE TABLE ops.alert_state_history (
    id bigint NOT NULL,
    rule_id uuid NOT NULL,
    instance text NOT NULL,
    epoch integer NOT NULL,
    at timestamp with time zone NOT NULL,
    from_state text NOT NULL,
    to_state text NOT NULL,
    health text NOT NULL,
    value text,
    code text
);

ALTER TABLE ops.alert_state_history ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.alert_state_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.alert_template_versions (
    name text NOT NULL,
    version integer NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    variables jsonb NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT alert_template_versions_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_template_versions_body_check CHECK (((length(btrim(body)) >= 1) AND (length(btrim(body)) <= 4000))),
    CONSTRAINT alert_template_versions_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_template_versions_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_template_versions_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_template_versions_title_check CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 500))),
    CONSTRAINT alert_template_versions_variables_check CHECK ((jsonb_typeof(variables) = 'array'::text)),
    CONSTRAINT alert_template_versions_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_templates (
    name text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    variables jsonb NOT NULL,
    version integer NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT alert_templates_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_templates_body_check CHECK (((length(btrim(body)) >= 1) AND (length(btrim(body)) <= 4000))),
    CONSTRAINT alert_templates_name_check CHECK ((name ~ '^[a-z][a-z0-9_-]{0,62}$'::text)),
    CONSTRAINT alert_templates_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT alert_templates_title_check CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 500))),
    CONSTRAINT alert_templates_variables_check CHECK ((jsonb_typeof(variables) = 'array'::text)),
    CONSTRAINT alert_templates_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.alert_test_beats (
    id bigint NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT alert_test_beats_actor_check CHECK (((length(actor) >= 1) AND (length(actor) <= 200))),
    CONSTRAINT alert_test_beats_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT alert_test_beats_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT alert_test_beats_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500)))
);

ALTER TABLE ops.alert_test_beats ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.alert_test_beats_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.capital_breach_alerts (
    key text NOT NULL,
    asset_id text NOT NULL,
    period text NOT NULL,
    buffer numeric(38,18) NOT NULL,
    minimum numeric(38,18) NOT NULL,
    escalated_to text NOT NULL,
    threshold_version integer NOT NULL,
    opened_at timestamp with time zone NOT NULL,
    CONSTRAINT capital_breach_alerts_buffer_check CHECK ((buffer >= (0)::numeric)),
    CONSTRAINT capital_breach_alerts_escalated_to_check CHECK (((length(escalated_to) >= 1) AND (length(escalated_to) <= 200))),
    CONSTRAINT capital_breach_alerts_key_check CHECK ((key ~ '^capital-breach:[A-Z0-9]{2,16}:\d{4}-\d{2}-\d{2}$'::text)),
    CONSTRAINT capital_breach_alerts_minimum_check CHECK ((minimum >= (0)::numeric)),
    CONSTRAINT capital_breach_alerts_period_check CHECK ((period ~ '^\d{4}-\d{2}-\d{2}$'::text))
);

CREATE TABLE ops.capital_thresholds (
    asset_id text NOT NULL,
    version integer NOT NULL,
    minimum numeric(38,18),
    contact text NOT NULL,
    reason text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    approval_id text NOT NULL,
    set_by text NOT NULL,
    approved_by text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT capital_thresholds_asset_id_check CHECK ((asset_id ~ '^[A-Z0-9]{2,16}$'::text)),
    CONSTRAINT capital_thresholds_check CHECK (((minimum IS NULL) = (contact = ''::text))),
    CONSTRAINT capital_thresholds_contact_check CHECK ((length(contact) <= 200)),
    CONSTRAINT capital_thresholds_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT capital_thresholds_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT capital_thresholds_minimum_check CHECK ((minimum >= (0)::numeric)),
    CONSTRAINT capital_thresholds_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT capital_thresholds_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.compliance_case_events (
    case_id text NOT NULL,
    seq integer NOT NULL,
    action text NOT NULL,
    actor text NOT NULL,
    detail jsonb NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT compliance_case_events_seq_check CHECK ((seq >= 1))
);

CREATE TABLE ops.compliance_cases (
    id text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    type text NOT NULL,
    subject_id text NOT NULL,
    entity_type text NOT NULL,
    inbox_id text NOT NULL,
    status text NOT NULL,
    review_level text,
    assignee text,
    tags text[] NOT NULL,
    snoozed_until timestamp with time zone,
    due_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT compliance_cases_entity_type_check CHECK ((entity_type = ANY (ARRAY['user'::text, 'business'::text, 'account'::text, 'transfer'::text]))),
    CONSTRAINT compliance_cases_id_check CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT compliance_cases_kind_check CHECK ((kind = ANY (ARRAY['screening_hit'::text, 'kyc_review'::text, 'network_flag'::text, 'manual'::text]))),
    CONSTRAINT compliance_cases_review_level_check CHECK ((review_level = ANY (ARRAY['green'::text, 'yellow'::text, 'red'::text]))),
    CONSTRAINT compliance_cases_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'cleared'::text, 'rejected'::text, 'partner_cleared'::text]))),
    CONSTRAINT compliance_cases_type_check CHECK ((type = ANY (ARRAY['alert'::text, 'monitoring'::text])))
);

CREATE TABLE ops.compliance_inbox_favourites (
    operator text NOT NULL,
    inbox_id text NOT NULL
);

CREATE TABLE ops.compliance_inboxes (
    id text NOT NULL,
    name text NOT NULL,
    version integer NOT NULL,
    entity_type text NOT NULL,
    workflow text NOT NULL,
    filter jsonb NOT NULL,
    owner text NOT NULL,
    members text[] NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT compliance_inboxes_entity_type_check CHECK ((entity_type = ANY (ARRAY['user'::text, 'business'::text, 'account'::text, 'transfer'::text]))),
    CONSTRAINT compliance_inboxes_id_check CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT compliance_inboxes_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80))),
    CONSTRAINT compliance_inboxes_version_check CHECK ((version >= 1)),
    CONSTRAINT compliance_inboxes_workflow_check CHECK (((length(workflow) >= 1) AND (length(workflow) <= 80)))
);

CREATE TABLE ops.compliance_outbox (
    id bigint NOT NULL,
    event text NOT NULL,
    idempotency_key text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    CONSTRAINT compliance_outbox_event_check CHECK ((event = ANY (ARRAY['coreOpsComplianceCaseCreated'::text, 'coreOpsComplianceInboxUpdated'::text])))
);

ALTER TABLE ops.compliance_outbox ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.compliance_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.console_announcement_log (
    seq bigint NOT NULL,
    announcement_id uuid NOT NULL,
    op text NOT NULL,
    outcome text NOT NULL,
    status_after text NOT NULL,
    actor_id text NOT NULL,
    logged_at timestamp with time zone NOT NULL,
    CONSTRAINT console_announcement_log_op_check CHECK ((op = ANY (ARRAY['save'::text, 'publish'::text, 'withdraw'::text]))),
    CONSTRAINT console_announcement_log_outcome_check CHECK ((outcome = ANY (ARRAY['created'::text, 'changed'::text, 'noop'::text])))
);

ALTER TABLE ops.console_announcement_log ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.console_announcement_log_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.console_announcements (
    id uuid NOT NULL,
    key text NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    action jsonb NOT NULL,
    requested_starts_at timestamp with time zone NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    status text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    published_by text,
    published_at timestamp with time zone,
    withdrawn_by text,
    withdrawn_at timestamp with time zone,
    CONSTRAINT console_announcements_action_check CHECK (((action ->> 'type'::text) = ANY (ARRAY['none'::text, 'link'::text, 'dialog'::text]))),
    CONSTRAINT console_announcements_body_check CHECK ((char_length(body) <= 500)),
    CONSTRAINT console_announcements_check CHECK ((ends_at > starts_at)),
    CONSTRAINT console_announcements_check1 CHECK ((starts_at >= requested_starts_at)),
    CONSTRAINT console_announcements_check2 CHECK (((status <> 'draft'::text) OR ((published_at IS NULL) AND (withdrawn_at IS NULL)))),
    CONSTRAINT console_announcements_check3 CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL))),
    CONSTRAINT console_announcements_check4 CHECK (((status <> 'withdrawn'::text) OR (withdrawn_at IS NOT NULL))),
    CONSTRAINT console_announcements_kind_check CHECK ((kind = ANY (ARRAY['information'::text, 'warning'::text, 'error'::text, 'success'::text]))),
    CONSTRAINT console_announcements_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'withdrawn'::text]))),
    CONSTRAINT console_announcements_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 120)))
);

CREATE TABLE ops.console_mode (
    singleton boolean DEFAULT true NOT NULL,
    read_only boolean NOT NULL,
    reason text,
    revision integer NOT NULL,
    requester_id text NOT NULL,
    approver_id text NOT NULL,
    changed_at timestamp with time zone NOT NULL,
    CONSTRAINT console_mode_check CHECK ((read_only = (reason IS NOT NULL))),
    CONSTRAINT console_mode_reason_check CHECK (((reason IS NULL) OR ((char_length(reason) >= 1) AND (char_length(reason) <= 500)))),
    CONSTRAINT console_mode_revision_check CHECK ((revision >= 1)),
    CONSTRAINT console_mode_singleton_check CHECK (singleton)
);

CREATE TABLE ops.console_mode_log (
    key text NOT NULL,
    action text NOT NULL,
    outcome text NOT NULL,
    read_only_after boolean NOT NULL,
    reason text,
    revision_after integer NOT NULL,
    approval_id text NOT NULL,
    requester_id text NOT NULL,
    approver_id text NOT NULL,
    policy_version text NOT NULL,
    logged_at timestamp with time zone NOT NULL,
    CONSTRAINT console_mode_log_action_check CHECK ((action = ANY (ARRAY['ops.console_mode.on'::text, 'ops.console_mode.off'::text]))),
    CONSTRAINT console_mode_log_outcome_check CHECK ((outcome = ANY (ARRAY['changed'::text, 'noop'::text])))
);

CREATE TABLE ops.console_preference_log (
    seq bigint NOT NULL,
    level text NOT NULL,
    subject text NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    actor_id text NOT NULL,
    logged_at timestamp with time zone NOT NULL
);

ALTER TABLE ops.console_preference_log ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.console_preference_log_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.console_preferences (
    level text NOT NULL,
    subject text NOT NULL,
    theme text,
    home_page text,
    time_zone text,
    week_start text,
    revision integer NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT console_preferences_check CHECK (((level = 'organisation'::text) = (subject = ''::text))),
    CONSTRAINT console_preferences_home_page_check CHECK (((char_length(home_page) >= 1) AND (char_length(home_page) <= 200))),
    CONSTRAINT console_preferences_level_check CHECK ((level = ANY (ARRAY['organisation'::text, 'person'::text]))),
    CONSTRAINT console_preferences_revision_check CHECK ((revision >= 1)),
    CONSTRAINT console_preferences_theme_check CHECK ((theme = 'dark'::text)),
    CONSTRAINT console_preferences_time_zone_check CHECK (((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64))),
    CONSTRAINT console_preferences_week_start_check CHECK ((week_start = ANY (ARRAY['monday'::text, 'saturday'::text, 'sunday'::text])))
);

CREATE TABLE ops.crm_activities (
    id uuid NOT NULL,
    opportunity_id uuid NOT NULL,
    sequence integer NOT NULL,
    record jsonb NOT NULL
);

CREATE TABLE ops.crm_campaigns (
    id uuid NOT NULL,
    revision integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    record jsonb NOT NULL,
    CONSTRAINT crm_campaigns_revision_check CHECK ((revision > 0))
);

CREATE TABLE ops.crm_contact_aliases (
    contact_id uuid NOT NULL,
    canonical_contact_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT crm_contact_aliases_check CHECK ((contact_id <> canonical_contact_id))
);

CREATE TABLE ops.crm_contact_merges (
    id uuid NOT NULL,
    source_contact_id uuid NOT NULL,
    target_contact_id uuid NOT NULL,
    request_id uuid NOT NULL,
    actor_user_id uuid NOT NULL,
    merged_at timestamp with time zone NOT NULL,
    record jsonb NOT NULL
);

CREATE TABLE ops.crm_contact_organisations (
    contact_id uuid NOT NULL,
    organisation_id uuid NOT NULL
);

CREATE TABLE ops.crm_contacts (
    id uuid NOT NULL,
    record jsonb NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    CONSTRAINT crm_contacts_revision_check CHECK ((revision > 0))
);

CREATE TABLE ops.crm_erased_requests (
    request_id uuid NOT NULL
);

CREATE TABLE ops.crm_erasure_intents (
    id uuid NOT NULL,
    canonical_contact_id uuid NOT NULL,
    actor_user_id uuid,
    request_id uuid NOT NULL,
    reason text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'pending_notify'::text NOT NULL,
    requested_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    error_code text,
    contact_ids uuid[] NOT NULL,
    submission_ids uuid[] NOT NULL,
    opportunity_ids uuid[] NOT NULL,
    snapshot text NOT NULL,
    actor_kind text DEFAULT 'founder'::text NOT NULL,
    last_retention_attempt_at timestamp with time zone,
    CONSTRAINT crm_erasure_actor_coherent CHECK ((((actor_kind = 'founder'::text) AND (actor_user_id IS NOT NULL)) OR ((actor_kind = 'system'::text) AND (actor_user_id IS NULL) AND (reason = 'approved_retention_policy'::text)))),
    CONSTRAINT crm_erasure_intents_actor_kind_check CHECK ((actor_kind = ANY (ARRAY['founder'::text, 'system'::text]))),
    CONSTRAINT crm_erasure_intents_check CHECK (((status = 'complete'::text) = (completed_at IS NOT NULL))),
    CONSTRAINT crm_erasure_intents_reason_check CHECK ((reason = ANY (ARRAY['confirmed_privacy_request'::text, 'approved_retention_policy'::text]))),
    CONSTRAINT crm_erasure_intents_revision_check CHECK ((revision > 0)),
    CONSTRAINT crm_erasure_intents_snapshot_check CHECK ((snapshot ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT crm_erasure_intents_status_check CHECK ((status = ANY (ARRAY['pending_notify'::text, 'complete'::text])))
);

CREATE TABLE ops.crm_erasure_notifications (
    intent_id uuid NOT NULL,
    submission_id uuid NOT NULL,
    request_id uuid NOT NULL,
    receipt jsonb,
    CONSTRAINT crm_erasure_notifications_check CHECK (((receipt IS NULL) OR (((receipt ->> 'requestId'::text) = (request_id)::text) AND ((receipt ->> 'submissionId'::text) = (submission_id)::text))))
);

CREATE TABLE ops.crm_erasure_publications (
    intent_id uuid NOT NULL,
    body text NOT NULL,
    digest text NOT NULL,
    receipt jsonb,
    prepared_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT crm_erasure_publications_digest_check CHECK ((digest ~ '^[a-f0-9]{64}$'::text))
);

CREATE TABLE ops.crm_interactions (
    id uuid NOT NULL,
    opportunity_id uuid NOT NULL,
    actor_user_id uuid NOT NULL,
    kind text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    record jsonb NOT NULL,
    CONSTRAINT crm_interactions_kind_check CHECK ((kind = ANY (ARRAY['call_invited'::text, 'call_booked'::text, 'follow_up'::text])))
);

CREATE TABLE ops.crm_opportunities (
    id uuid NOT NULL,
    submission_id uuid NOT NULL,
    contact_id uuid NOT NULL,
    organisation_id uuid,
    audience text NOT NULL,
    stage text NOT NULL,
    owner_user_id uuid NOT NULL,
    revision integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    record jsonb NOT NULL,
    CONSTRAINT crm_opportunities_audience_check CHECK ((audience = ANY (ARRAY['investor'::text, 'trader'::text, 'merchant'::text, 'academy'::text, 'partner'::text]))),
    CONSTRAINT crm_opportunities_check CHECK ((((audience = 'investor'::text) AND (stage = ANY (ARRAY['new'::text, 'qualified'::text, 'diligence'::text, 'terms'::text, 'closed'::text]))) OR ((audience <> 'investor'::text) AND (stage = ANY (ARRAY['new'::text, 'qualified'::text, 'invited'::text, 'onboarding'::text, 'closed'::text]))))),
    CONSTRAINT crm_opportunities_revision_check CHECK ((revision > 0))
);

CREATE TABLE ops.crm_organisations (
    id uuid NOT NULL,
    record jsonb NOT NULL
);

CREATE TABLE ops.crm_outbox (
    id uuid NOT NULL,
    business_key text NOT NULL,
    submission_id uuid NOT NULL,
    kind text NOT NULL,
    status text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    acceptance_ref text,
    error_code text,
    dispatch_payload jsonb,
    notification_receipt jsonb,
    lease_token uuid,
    lease_until timestamp with time zone,
    retry_at timestamp with time zone DEFAULT now() NOT NULL,
    opportunity_id uuid,
    actor_user_id uuid,
    CONSTRAINT crm_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'unconfigured'::text, 'accepted'::text, 'delivered'::text, 'failed'::text, 'unresolved'::text])))
);

CREATE TABLE ops.crm_privacy_requests (
    request_id uuid NOT NULL,
    actor_user_id uuid NOT NULL,
    operation text NOT NULL,
    fingerprint text NOT NULL,
    intent_id uuid NOT NULL
);

CREATE TABLE ops.crm_rate_windows (
    key_hash text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    attempts integer NOT NULL
);

CREATE TABLE ops.crm_requests (
    request_id uuid NOT NULL,
    actor_key text NOT NULL,
    operation text NOT NULL,
    fingerprint text NOT NULL,
    submission_id uuid,
    result jsonb NOT NULL
);

CREATE TABLE ops.crm_retention_reviews (
    id uuid NOT NULL,
    canonical_contact_id uuid NOT NULL,
    canonical_revision integer NOT NULL,
    revision integer NOT NULL,
    record jsonb NOT NULL,
    CONSTRAINT crm_retention_reviews_canonical_revision_check CHECK ((canonical_revision > 0)),
    CONSTRAINT crm_retention_reviews_revision_check CHECK ((revision > 0))
);

CREATE TABLE ops.crm_retention_scheduler (
    singleton boolean DEFAULT true NOT NULL,
    last_sweep_at timestamp with time zone NOT NULL,
    scan_cursor uuid,
    process_pending boolean DEFAULT false NOT NULL,
    CONSTRAINT crm_retention_scheduler_singleton_check CHECK (singleton)
);

CREATE TABLE ops.crm_source_mappings (
    id uuid NOT NULL,
    source_key text NOT NULL,
    campaign_id uuid NOT NULL,
    revision integer NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    record jsonb NOT NULL,
    CONSTRAINT crm_source_mappings_revision_check CHECK ((revision > 0)),
    CONSTRAINT crm_source_mappings_source_key_check CHECK ((source_key ~ '^[A-Za-z0-9_-]{16,128}$'::text)),
    CONSTRAINT crm_source_mappings_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text])))
);

CREATE TABLE ops.crm_submissions (
    id uuid NOT NULL,
    contact_id uuid NOT NULL,
    capability_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revision integer NOT NULL,
    record jsonb NOT NULL,
    attribution jsonb DEFAULT '{}'::jsonb NOT NULL,
    original_contact jsonb NOT NULL,
    first_completed_at timestamp with time zone,
    CONSTRAINT crm_submissions_revision_check CHECK ((revision > 0))
);

CREATE TABLE ops.crm_tasks (
    id uuid NOT NULL,
    opportunity_id uuid NOT NULL,
    record jsonb NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    kind text DEFAULT 'next_action'::text NOT NULL,
    created_at timestamp with time zone,
    due_at timestamp with time zone NOT NULL,
    owner_user_id uuid NOT NULL,
    status text NOT NULL,
    CONSTRAINT crm_tasks_kind_check CHECK ((kind = ANY (ARRAY['next_action'::text, 'follow_up'::text, 'call_invitation'::text]))),
    CONSTRAINT crm_tasks_revision_check CHECK ((revision > 0)),
    CONSTRAINT crm_tasks_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'completed'::text, 'cancelled'::text])))
);

CREATE TABLE ops.crm_workflow_audit (
    id uuid NOT NULL,
    request_id uuid NOT NULL,
    actor_user_id uuid NOT NULL,
    subject_type text NOT NULL,
    subject_id uuid NOT NULL,
    kind text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    record jsonb NOT NULL,
    CONSTRAINT crm_workflow_audit_subject_type_check CHECK ((subject_type = ANY (ARRAY['campaign'::text, 'source_mapping'::text, 'contact'::text, 'opportunity'::text, 'task'::text, 'export'::text])))
);

CREATE TABLE ops.incident_participants (
    incident_id uuid NOT NULL,
    user_id text NOT NULL,
    added_by text NOT NULL,
    added_at timestamp with time zone NOT NULL
);

CREATE TABLE ops.incident_tasks (
    id uuid NOT NULL,
    incident_id uuid NOT NULL,
    title text NOT NULL,
    assignee_id text NOT NULL,
    status text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT incident_tasks_status_check CHECK ((status = ANY (ARRAY['open'::text, 'done'::text]))),
    CONSTRAINT incident_tasks_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))
);

CREATE TABLE ops.incident_timeline (
    id uuid NOT NULL,
    incident_id uuid NOT NULL,
    kind text NOT NULL,
    body text NOT NULL,
    actor_id text NOT NULL,
    at timestamp with time zone NOT NULL,
    request_key text NOT NULL,
    request_hash text NOT NULL,
    CONSTRAINT incident_timeline_body_check CHECK ((char_length(body) <= 2000)),
    CONSTRAINT incident_timeline_kind_check CHECK ((kind = ANY (ARRAY['declared'::text, 'note'::text, 'participant'::text, 'task'::text, 'resolved'::text])))
);

CREATE TABLE ops.incidents (
    id uuid NOT NULL,
    number bigint NOT NULL,
    title text NOT NULL,
    module text,
    severity text NOT NULL,
    status text NOT NULL,
    private boolean NOT NULL,
    declared_by text NOT NULL,
    declare_key text NOT NULL,
    started_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    CONSTRAINT incidents_check CHECK (((status = 'resolved'::text) = (ended_at IS NOT NULL))),
    CONSTRAINT incidents_check1 CHECK (((ended_at IS NULL) OR (ended_at >= started_at))),
    CONSTRAINT incidents_module_check CHECK (((char_length(module) >= 1) AND (char_length(module) <= 40))),
    CONSTRAINT incidents_severity_check CHECK ((severity ~ '^[a-z][a-z0-9_]{0,39}$'::text)),
    CONSTRAINT incidents_status_check CHECK ((status = ANY (ARRAY['active'::text, 'resolved'::text]))),
    CONSTRAINT incidents_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))
);

ALTER TABLE ops.incidents ALTER COLUMN number ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.incidents_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.ledger_reversals (
    request_no bigint NOT NULL,
    original_tx_id text NOT NULL,
    ordinal bigint NOT NULL,
    reason text NOT NULL,
    case_ref text NOT NULL,
    requested_by text NOT NULL,
    requested_at timestamp with time zone NOT NULL,
    state text NOT NULL,
    ledger_key text NOT NULL,
    approval_id text,
    approver_id text,
    approved_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    reversing_tx_id text,
    code text,
    reversed_by text,
    settled_at timestamp with time zone,
    CONSTRAINT ledger_reversals_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT ledger_reversals_case_ref_check CHECK ((((char_length(case_ref) >= 1) AND (char_length(case_ref) <= 128)) AND (case_ref = btrim(case_ref)))),
    CONSTRAINT ledger_reversals_check CHECK ((ledger_key = ((('ops:reversal:'::text || original_tx_id) || ':'::text) || (ordinal)::text))),
    CONSTRAINT ledger_reversals_check1 CHECK (((state = 'intent'::text) = (approval_id IS NULL))),
    CONSTRAINT ledger_reversals_check2 CHECK (((state = 'intent'::text) OR ((approver_id IS NOT NULL) AND (lower(approver_id) <> lower(requested_by))))),
    CONSTRAINT ledger_reversals_check3 CHECK (((state <> 'intent'::text) OR (attempts = 0))),
    CONSTRAINT ledger_reversals_check4 CHECK (((state = 'posted'::text) = (reversing_tx_id IS NOT NULL))),
    CONSTRAINT ledger_reversals_check5 CHECK (((state <> 'refused'::text) OR (code IS NOT NULL))),
    CONSTRAINT ledger_reversals_check6 CHECK (((state = ANY (ARRAY['posted'::text, 'refused'::text])) = (settled_at IS NOT NULL))),
    CONSTRAINT ledger_reversals_ordinal_check CHECK ((ordinal >= 1)),
    CONSTRAINT ledger_reversals_original_tx_id_check CHECK ((original_tx_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text)),
    CONSTRAINT ledger_reversals_reason_check CHECK ((((char_length(reason) >= 1) AND (char_length(reason) <= 500)) AND (reason = btrim(reason)))),
    CONSTRAINT ledger_reversals_state_check CHECK ((state = ANY (ARRAY['intent'::text, 'posting'::text, 'pending_retry'::text, 'posted'::text, 'refused'::text])))
);

ALTER TABLE ops.ledger_reversals ALTER COLUMN request_no ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.ledger_reversals_request_no_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.protocol_listing_decisions (
    idempotency_key text NOT NULL,
    action text NOT NULL,
    kind text NOT NULL,
    target_id text NOT NULL,
    outcome text NOT NULL,
    note text,
    reason_code text,
    reason text,
    approval_id text NOT NULL,
    requester_id text NOT NULL,
    approver_id text NOT NULL,
    policy_version text NOT NULL,
    decided_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT protocol_listing_decisions_action_check CHECK ((action = ANY (ARRAY['protocol.pool.hide'::text, 'protocol.pool.restore'::text, 'protocol.market.delist'::text, 'protocol.market.restore'::text]))),
    CONSTRAINT protocol_listing_decisions_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 400))),
    CONSTRAINT protocol_listing_decisions_kind_check CHECK ((kind = ANY (ARRAY['pool'::text, 'market'::text]))),
    CONSTRAINT protocol_listing_decisions_outcome_check CHECK ((outcome = ANY (ARRAY['applied'::text, 'noop'::text])))
);

CREATE TABLE ops.protocol_listing_overrides (
    kind text NOT NULL,
    target_id text NOT NULL,
    state text NOT NULL,
    reason_code text,
    reason text,
    approval_id text NOT NULL,
    policy_version text NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT protocol_listing_overrides_kind_check CHECK ((kind = ANY (ARRAY['pool'::text, 'market'::text]))),
    CONSTRAINT protocol_listing_overrides_state_check CHECK ((state = ANY (ARRAY['hidden'::text, 'visible'::text]))),
    CONSTRAINT protocol_listing_overrides_target_id_check CHECK (((length(target_id) >= 1) AND (length(target_id) <= 200)))
);

CREATE TABLE ops.protocol_reason_code_changes (
    id bigint NOT NULL,
    codes text[] NOT NULL,
    changed_by text NOT NULL,
    changed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT protocol_reason_code_changes_changed_by_check CHECK (((length(changed_by) >= 1) AND (length(changed_by) <= 200))),
    CONSTRAINT protocol_reason_code_changes_codes_check CHECK (((cardinality(codes) >= 1) AND (cardinality(codes) <= 50)))
);

CREATE SEQUENCE ops.protocol_reason_code_changes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ops.protocol_reason_code_changes_id_seq OWNED BY ops.protocol_reason_code_changes.id;

CREATE TABLE ops.public_settings (
    singleton boolean DEFAULT true NOT NULL,
    join_url text,
    partner_terms text,
    revision integer DEFAULT 0 NOT NULL,
    updated_by text,
    updated_at timestamp with time zone,
    app_store_url text,
    CONSTRAINT public_settings_app_store_url_check CHECK (((app_store_url IS NULL) OR ((char_length(app_store_url) >= 9) AND (char_length(app_store_url) <= 300)))),
    CONSTRAINT public_settings_join_url_check CHECK (((join_url IS NULL) OR ((char_length(join_url) >= 8) AND (char_length(join_url) <= 300)))),
    CONSTRAINT public_settings_partner_terms_check CHECK (((partner_terms IS NULL) OR ((char_length(partner_terms) >= 1) AND (char_length(partner_terms) <= 20000)))),
    CONSTRAINT public_settings_revision_check CHECK ((revision >= 0)),
    CONSTRAINT public_settings_singleton_check CHECK (singleton)
);

CREATE TABLE ops.public_settings_log (
    key text NOT NULL,
    fingerprint text NOT NULL,
    revision_after integer NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    set_by text NOT NULL,
    reason text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT public_settings_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT public_settings_log_revision_after_check CHECK ((revision_after >= 1))
);

CREATE TABLE ops.reconciliation_alert_events (
    id bigint NOT NULL,
    alert_id uuid NOT NULL,
    sequence integer NOT NULL,
    name text NOT NULL,
    payload jsonb NOT NULL,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT reconciliation_alert_events_check CHECK ((idempotency_key = ((('ops:reconciliation-alert:'::text || alert_id) || ':'::text) || sequence))),
    CONSTRAINT reconciliation_alert_events_name_check CHECK ((name = ANY (ARRAY['coreOpsReconciliationAlertOpened'::text, 'coreOpsReconciliationAlertUpdated'::text, 'coreOpsReconciliationAlertResolved'::text, 'coreOpsReconciliationAlertAccepted'::text]))),
    CONSTRAINT reconciliation_alert_events_sequence_check CHECK ((sequence >= 1))
);

CREATE SEQUENCE ops.reconciliation_alert_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ops.reconciliation_alert_events_id_seq OWNED BY ops.reconciliation_alert_events.id;

CREATE TABLE ops.reconciliation_alert_snoozes (
    id uuid NOT NULL,
    alert_id uuid NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    snoozed_by text NOT NULL,
    reason text,
    expired_at timestamp with time zone,
    CONSTRAINT reconciliation_alert_snoozes_check CHECK ((ends_at > starts_at)),
    CONSTRAINT reconciliation_alert_snoozes_snoozed_by_check CHECK ((btrim(snoozed_by) <> ''::text))
);

CREATE TABLE ops.reconciliation_alert_timeline (
    id bigint NOT NULL,
    alert_id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    kind text NOT NULL,
    actor text NOT NULL,
    note text,
    run_id uuid,
    notice text,
    snooze_id uuid,
    idempotency_key text,
    tx_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    CONSTRAINT reconciliation_alert_timeline_actor_check CHECK ((btrim(actor) <> ''::text)),
    CONSTRAINT reconciliation_alert_timeline_check CHECK ((((kind = ANY (ARRAY['opened'::text, 'repeated'::text, 'reopened'::text])) = (notice IS NOT NULL)) AND ((kind <> ALL (ARRAY['opened'::text, 'repeated'::text, 'reopened'::text])) OR (run_id IS NOT NULL)) AND ((kind = 'resolved'::text) OR (cardinality(tx_ids) = 0)))),
    CONSTRAINT reconciliation_alert_timeline_kind_check CHECK ((kind = ANY (ARRAY['opened'::text, 'repeated'::text, 'acknowledged'::text, 'snoozed'::text, 'unsnoozed'::text, 'resolved'::text, 'accepted'::text, 'reopened'::text]))),
    CONSTRAINT reconciliation_alert_timeline_notice_check CHECK ((notice = ANY (ARRAY['sent'::text, 'not_due'::text, 'repeat_unset'::text, 'snoozed'::text])))
);

CREATE SEQUENCE ops.reconciliation_alert_timeline_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ops.reconciliation_alert_timeline_id_seq OWNED BY ops.reconciliation_alert_timeline.id;

CREATE TABLE ops.reconciliation_alerts (
    id uuid NOT NULL,
    kind text DEFAULT 'reconciliation'::text NOT NULL,
    state text NOT NULL,
    control_id uuid NOT NULL,
    asset_id text,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    severity jsonb NOT NULL,
    occurrences integer NOT NULL,
    first_seen timestamp with time zone NOT NULL,
    last_seen timestamp with time zone NOT NULL,
    last_run_id uuid NOT NULL,
    evidence jsonb NOT NULL,
    ack_by text,
    ack_at timestamp with time zone,
    ack_note text,
    notices_sent integer NOT NULL,
    last_notice_at timestamp with time zone,
    version integer NOT NULL,
    cause text DEFAULT 'fail'::text NOT NULL,
    error_code text,
    error_phase text,
    resolution text,
    resolved_by text,
    resolved_at timestamp with time zone,
    corrective_tx_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    passing_run_id uuid,
    resolve_note text,
    accepted_requested_by text,
    accepted_approved_by text,
    accepted_at timestamp with time zone,
    accepted_note text,
    accepted_evidence_hash text,
    accepted_approval_id text,
    CONSTRAINT reconciliation_alerts_accepted_check CHECK ((((state = 'accepted'::text) = (accepted_at IS NOT NULL)) AND ((accepted_at IS NULL) = (accepted_requested_by IS NULL)) AND ((accepted_at IS NULL) = (accepted_approved_by IS NULL)) AND ((accepted_at IS NULL) = (accepted_note IS NULL)) AND ((accepted_at IS NULL) = (accepted_evidence_hash IS NULL)) AND ((accepted_at IS NULL) = (accepted_approval_id IS NULL)) AND ((accepted_at IS NULL) OR ((cause = 'fail'::text) AND (btrim(accepted_note) <> ''::text) AND (lower(btrim(accepted_requested_by)) <> lower(btrim(accepted_approved_by))))))),
    CONSTRAINT reconciliation_alerts_accepted_evidence_hash_check CHECK ((accepted_evidence_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT reconciliation_alerts_cause_check CHECK ((cause = ANY (ARRAY['fail'::text, 'error'::text]))),
    CONSTRAINT reconciliation_alerts_cause_shape_check CHECK ((((cause = 'error'::text) = (error_code IS NOT NULL)) AND ((error_code IS NOT NULL) OR (error_phase IS NULL)) AND ((cause = 'fail'::text) OR (asset_id IS NULL)))),
    CONSTRAINT reconciliation_alerts_check CHECK ((((state = 'open'::text) = (ack_by IS NULL)) OR (state = ANY (ARRAY['resolved'::text, 'accepted'::text])))),
    CONSTRAINT reconciliation_alerts_check1 CHECK ((((ack_by IS NULL) = (ack_at IS NULL)) AND ((ack_by IS NULL) = (ack_note IS NULL)))),
    CONSTRAINT reconciliation_alerts_kind_check CHECK ((kind = 'reconciliation'::text)),
    CONSTRAINT reconciliation_alerts_notices_sent_check CHECK ((notices_sent >= 0)),
    CONSTRAINT reconciliation_alerts_occurrences_check CHECK ((occurrences >= 1)),
    CONSTRAINT reconciliation_alerts_resolution_check CHECK ((resolution = ANY (ARRAY['fixed'::text, 'auto'::text]))),
    CONSTRAINT reconciliation_alerts_resolved_check CHECK ((((state = 'resolved'::text) = (resolution IS NOT NULL)) AND ((resolution IS NULL) = (resolved_by IS NULL)) AND ((resolution IS NULL) = (resolved_at IS NULL)) AND ((resolution IS NOT NULL) OR ((cardinality(corrective_tx_ids) = 0) AND (passing_run_id IS NULL) AND (resolve_note IS NULL))) AND ((resolution IS DISTINCT FROM 'fixed'::text) OR ((cause = 'fail'::text) AND ((cardinality(corrective_tx_ids) >= 1) AND (cardinality(corrective_tx_ids) <= 20)) AND (passing_run_id IS NULL) AND (resolved_by <> 'auto'::text))) AND ((resolution IS DISTINCT FROM 'auto'::text) OR ((cardinality(corrective_tx_ids) = 0) AND (passing_run_id IS NOT NULL) AND (resolved_by = 'auto'::text) AND (resolve_note IS NULL))))),
    CONSTRAINT reconciliation_alerts_state_check CHECK ((state = ANY (ARRAY['open'::text, 'acknowledged'::text, 'resolved'::text, 'accepted'::text]))),
    CONSTRAINT reconciliation_alerts_version_check CHECK ((version >= 1))
);

CREATE TABLE ops.reconciliation_feed (
    source text NOT NULL,
    cursor_finished_at text,
    cursor_run_id uuid,
    last_ok_at timestamp with time zone,
    error_message text,
    error_since timestamp with time zone,
    CONSTRAINT reconciliation_feed_check CHECK (((cursor_finished_at IS NULL) = (cursor_run_id IS NULL))),
    CONSTRAINT reconciliation_feed_source_check CHECK ((source = 'ledger.reconciliation_evaluations'::text))
);

CREATE TABLE ops.reconciliation_ingested_runs (
    run_id uuid NOT NULL,
    ingested_at timestamp with time zone NOT NULL
);

CREATE TABLE ops.reconciliation_periods (
    control_id uuid NOT NULL,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    evaluations integer NOT NULL,
    last_run_id uuid NOT NULL,
    last_status text NOT NULL,
    CONSTRAINT reconciliation_periods_evaluations_check CHECK ((evaluations >= 1)),
    CONSTRAINT reconciliation_periods_last_status_check CHECK ((last_status = ANY (ARRAY['PASS'::text, 'FAIL'::text, 'ERROR'::text, 'UNSET'::text, 'NOTHING_TO_COMPARE'::text])))
);

CREATE TABLE ops.reconciliation_platform_incidents (
    event_key text NOT NULL,
    error_code text NOT NULL,
    phase text NOT NULL,
    consecutive_incomplete integer NOT NULL,
    ledger_run_id text,
    occurred_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone NOT NULL,
    CONSTRAINT reconciliation_platform_incidents_consecutive_incomplete_check CHECK ((consecutive_incomplete >= 1)),
    CONSTRAINT reconciliation_platform_incidents_error_code_check CHECK ((btrim(error_code) <> ''::text)),
    CONSTRAINT reconciliation_platform_incidents_event_key_check CHECK ((btrim(event_key) <> ''::text)),
    CONSTRAINT reconciliation_platform_incidents_phase_check CHECK ((btrim(phase) <> ''::text))
);

CREATE TABLE ops.restore_outbox (
    id bigint NOT NULL,
    event text NOT NULL,
    idempotency_key text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT restore_outbox_event_check CHECK ((event = ANY (ARRAY['coreOpsRestoreStarted'::text, 'coreOpsRestoreCompleted'::text, 'coreOpsRestoreFailed'::text])))
);

ALTER TABLE ops.restore_outbox ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.restore_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.restore_runs (
    restore_no text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    cut_off timestamp with time zone NOT NULL,
    started_by text NOT NULL,
    started_at timestamp with time zone NOT NULL,
    CONSTRAINT restore_runs_restore_no_check CHECK (((length(restore_no) >= 1) AND (length(restore_no) <= 128)))
);

CREATE TABLE ops.restore_stamps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    service text NOT NULL,
    kind text NOT NULL,
    watermark text NOT NULL,
    recorded_by text NOT NULL,
    approver_id text NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    integrity text,
    CONSTRAINT restore_stamps_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT restore_stamps_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT restore_stamps_integrity_check CHECK (((integrity IS NULL) OR ((length(integrity) >= 1) AND (length(integrity) <= 256)))),
    CONSTRAINT restore_stamps_watermark_check CHECK (((length(watermark) >= 1) AND (length(watermark) <= 256)))
);

CREATE TABLE ops.restore_steps (
    restore_no text NOT NULL,
    step text NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    actor text NOT NULL,
    approver_id text,
    detail jsonb NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT restore_steps_step_check CHECK ((step = ANY (ARRAY['restore_clean'::text, 'validate'::text, 'preview'::text, 'finalize'::text])))
);

CREATE TABLE ops.service_record_log (
    seq bigint NOT NULL,
    module text NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    actor_id text NOT NULL,
    logged_at timestamp with time zone NOT NULL
);

ALTER TABLE ops.service_record_log ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.service_record_log_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.service_records (
    module text NOT NULL,
    owner_team text,
    dependencies text[] DEFAULT '{}'::text[] NOT NULL,
    runbook text,
    revision integer NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT service_records_module_check CHECK (((char_length(module) >= 1) AND (char_length(module) <= 40))),
    CONSTRAINT service_records_owner_team_check CHECK (((char_length(owner_team) >= 1) AND (char_length(owner_team) <= 80))),
    CONSTRAINT service_records_revision_check CHECK ((revision >= 1)),
    CONSTRAINT service_records_runbook_check CHECK (((char_length(runbook) <= 200) AND (POSITION(('..'::text) IN (runbook)) = 0) AND (runbook ~ '^docs/runbooks/([A-Za-z0-9][A-Za-z0-9._-]*/)*[A-Za-z0-9][A-Za-z0-9._-]*\.md$'::text)))
);

CREATE TABLE ops.staff_hold_movements (
    hold_no bigint NOT NULL,
    kind text NOT NULL,
    no integer NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text NOT NULL,
    cause text NOT NULL,
    ledger_key text NOT NULL,
    request_key text NOT NULL,
    approval_id text,
    requester_id text,
    approver_id text,
    expires_at timestamp with time zone,
    confirm_account text,
    tx_id text,
    code text,
    attempts integer DEFAULT 0 NOT NULL,
    uncertain boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_attempt_at timestamp with time zone,
    settled_at timestamp with time zone,
    checked_at timestamp with time zone,
    CONSTRAINT staff_hold_movements_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT staff_hold_movements_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT staff_hold_movements_cause_check CHECK ((cause = ANY (ARRAY['staff'::text, 'approval'::text, 'expiry'::text]))),
    CONSTRAINT staff_hold_movements_check CHECK (((cause = 'approval'::text) = (approval_id IS NOT NULL))),
    CONSTRAINT staff_hold_movements_check1 CHECK (((cause <> 'expiry'::text) OR ((kind = 'release'::text) AND (expires_at IS NOT NULL)))),
    CONSTRAINT staff_hold_movements_check2 CHECK (((kind <> 'confirm'::text) OR (confirm_account IS NOT NULL))),
    CONSTRAINT staff_hold_movements_check3 CHECK (((status <> 'posted'::text) OR (tx_id IS NOT NULL))),
    CONSTRAINT staff_hold_movements_kind_check CHECK ((kind = ANY (ARRAY['place'::text, 'release'::text, 'confirm'::text]))),
    CONSTRAINT staff_hold_movements_no_check CHECK ((no >= 1)),
    CONSTRAINT staff_hold_movements_status_check CHECK ((status = ANY (ARRAY['settling'::text, 'posted'::text, 'refused'::text, 'pending_retry'::text])))
);

CREATE TABLE ops.staff_holds (
    hold_no bigint NOT NULL,
    place_key text NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    remaining numeric(38,18) NOT NULL,
    state text NOT NULL,
    reason text NOT NULL,
    expires_at timestamp with time zone,
    placed_by text NOT NULL,
    placed_at timestamp with time zone NOT NULL,
    CONSTRAINT staff_holds_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT staff_holds_check CHECK (((remaining >= (0)::numeric) AND (remaining <= amount))),
    CONSTRAINT staff_holds_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 80))),
    CONSTRAINT staff_holds_state_check CHECK ((state = ANY (ARRAY['placing'::text, 'active'::text, 'partially_released'::text, 'released'::text, 'confirmed'::text, 'expired'::text, 'refused'::text])))
);

ALTER TABLE ops.staff_holds ALTER COLUMN hold_no ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ops.staff_holds_hold_no_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ops.venue_cost_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    fingerprint text NOT NULL,
    period text NOT NULL,
    category text NOT NULL,
    version integer NOT NULL,
    amount numeric(38,18) NOT NULL,
    asset text NOT NULL,
    source_note text NOT NULL,
    entered_by text NOT NULL,
    approver_id text NOT NULL,
    supersedes_id uuid,
    entered_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT venue_cost_entries_amount_check CHECK ((amount >= (0)::numeric)),
    CONSTRAINT venue_cost_entries_asset_check CHECK ((asset ~ '^[A-Z0-9]{2,12}$'::text)),
    CONSTRAINT venue_cost_entries_category_check CHECK ((category = ANY (ARRAY['liquidity'::text, 'insurance_default_capital'::text, 'custody'::text, 'data'::text, 'support'::text, 'compliance'::text, 'infrastructure'::text]))),
    CONSTRAINT venue_cost_entries_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT venue_cost_entries_idempotency_key_check CHECK (((length(idempotency_key) >= 8) AND (length(idempotency_key) <= 200))),
    CONSTRAINT venue_cost_entries_period_check CHECK ((period ~ '^\d{4}-(0[1-9]|1[0-2])$'::text)),
    CONSTRAINT venue_cost_entries_source_note_check CHECK (((length(source_note) >= 1) AND (length(source_note) <= 500))),
    CONSTRAINT venue_cost_entries_version_check CHECK ((version >= 1))
);

ALTER TABLE ONLY ops.protocol_reason_code_changes ALTER COLUMN id SET DEFAULT nextval('ops.protocol_reason_code_changes_id_seq'::regclass);

ALTER TABLE ONLY ops.reconciliation_alert_events ALTER COLUMN id SET DEFAULT nextval('ops.reconciliation_alert_events_id_seq'::regclass);

ALTER TABLE ONLY ops.reconciliation_alert_timeline ALTER COLUMN id SET DEFAULT nextval('ops.reconciliation_alert_timeline_id_seq'::regclass);

ALTER TABLE ONLY ops.alert_channel_attempts
    ADD CONSTRAINT alert_channel_attempts_pkey PRIMARY KEY (notification_id, attempt);

ALTER TABLE ONLY ops.alert_contact_versions
    ADD CONSTRAINT alert_contact_versions_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_contact_versions
    ADD CONSTRAINT alert_contact_versions_pkey PRIMARY KEY (contact_id, version);

ALTER TABLE ONLY ops.alert_contacts
    ADD CONSTRAINT alert_contacts_pkey PRIMARY KEY (contact_id);

ALTER TABLE ONLY ops.alert_heartbeats
    ADD CONSTRAINT alert_heartbeats_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_heartbeats
    ADD CONSTRAINT alert_heartbeats_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.alert_instances
    ADD CONSTRAINT alert_instances_pkey PRIMARY KEY (rule_id, instance);

ALTER TABLE ONLY ops.alert_notifications
    ADD CONSTRAINT alert_notifications_contact_id_integration_id_ordinal_key UNIQUE (contact_id, integration_id, ordinal);

ALTER TABLE ONLY ops.alert_notifications
    ADD CONSTRAINT alert_notifications_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_notifications
    ADD CONSTRAINT alert_notifications_pkey PRIMARY KEY (notification_id);

ALTER TABLE ONLY ops.alert_notify_audit
    ADD CONSTRAINT alert_notify_audit_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_notify_audit
    ADD CONSTRAINT alert_notify_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.alert_outbox
    ADD CONSTRAINT alert_outbox_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_outbox
    ADD CONSTRAINT alert_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.alert_quality_policy
    ADD CONSTRAINT alert_quality_policy_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.alert_quality_policy_versions
    ADD CONSTRAINT alert_quality_policy_versions_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_quality_policy_versions
    ADD CONSTRAINT alert_quality_policy_versions_pkey PRIMARY KEY (version);

ALTER TABLE ONLY ops.alert_route_policy
    ADD CONSTRAINT alert_route_policy_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.alert_route_versions
    ADD CONSTRAINT alert_route_versions_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_route_versions
    ADD CONSTRAINT alert_route_versions_pkey PRIMARY KEY (version);

ALTER TABLE ONLY ops.alert_rule_versions
    ADD CONSTRAINT alert_rule_versions_idempotency_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_rule_versions
    ADD CONSTRAINT alert_rule_versions_pkey PRIMARY KEY (rule_id, version);

ALTER TABLE ONLY ops.alert_rules
    ADD CONSTRAINT alert_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.alert_send_claims
    ADD CONSTRAINT alert_send_claims_pkey PRIMARY KEY (idempotency_key, attempt);

ALTER TABLE ONLY ops.alert_silences
    ADD CONSTRAINT alert_silences_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_silences
    ADD CONSTRAINT alert_silences_pkey PRIMARY KEY (silence_id);

ALTER TABLE ONLY ops.alert_state_history
    ADD CONSTRAINT alert_state_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.alert_template_versions
    ADD CONSTRAINT alert_template_versions_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_template_versions
    ADD CONSTRAINT alert_template_versions_pkey PRIMARY KEY (name, version);

ALTER TABLE ONLY ops.alert_templates
    ADD CONSTRAINT alert_templates_pkey PRIMARY KEY (name);

ALTER TABLE ONLY ops.alert_test_beats
    ADD CONSTRAINT alert_test_beats_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.alert_test_beats
    ADD CONSTRAINT alert_test_beats_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.capital_breach_alerts
    ADD CONSTRAINT capital_breach_alerts_pkey PRIMARY KEY (key);

ALTER TABLE ONLY ops.capital_thresholds
    ADD CONSTRAINT capital_thresholds_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.capital_thresholds
    ADD CONSTRAINT capital_thresholds_pkey PRIMARY KEY (asset_id, version);

ALTER TABLE ONLY ops.compliance_case_events
    ADD CONSTRAINT compliance_case_events_pkey PRIMARY KEY (case_id, seq);

ALTER TABLE ONLY ops.compliance_cases
    ADD CONSTRAINT compliance_cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.compliance_inbox_favourites
    ADD CONSTRAINT compliance_inbox_favourites_pkey PRIMARY KEY (operator, inbox_id);

ALTER TABLE ONLY ops.compliance_inboxes
    ADD CONSTRAINT compliance_inboxes_name_version_key UNIQUE (name, version);

ALTER TABLE ONLY ops.compliance_inboxes
    ADD CONSTRAINT compliance_inboxes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.compliance_outbox
    ADD CONSTRAINT compliance_outbox_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.compliance_outbox
    ADD CONSTRAINT compliance_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.console_announcement_log
    ADD CONSTRAINT console_announcement_log_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY ops.console_announcements
    ADD CONSTRAINT console_announcements_key_key UNIQUE (key);

ALTER TABLE ONLY ops.console_announcements
    ADD CONSTRAINT console_announcements_one_at_a_time EXCLUDE USING gist (tstzrange(starts_at, ends_at, '[)'::text) WITH &&) WHERE ((status = 'published'::text));

ALTER TABLE ONLY ops.console_announcements
    ADD CONSTRAINT console_announcements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.console_mode_log
    ADD CONSTRAINT console_mode_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY ops.console_mode
    ADD CONSTRAINT console_mode_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY ops.console_preference_log
    ADD CONSTRAINT console_preference_log_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY ops.console_preferences
    ADD CONSTRAINT console_preferences_pkey PRIMARY KEY (level, subject);

ALTER TABLE ONLY ops.crm_activities
    ADD CONSTRAINT crm_activities_opportunity_id_sequence_key UNIQUE (opportunity_id, sequence);

ALTER TABLE ONLY ops.crm_activities
    ADD CONSTRAINT crm_activities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_campaigns
    ADD CONSTRAINT crm_campaigns_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_contact_aliases
    ADD CONSTRAINT crm_contact_aliases_pkey PRIMARY KEY (contact_id);

ALTER TABLE ONLY ops.crm_contact_merges
    ADD CONSTRAINT crm_contact_merges_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_contact_merges
    ADD CONSTRAINT crm_contact_merges_request_id_key UNIQUE (request_id);

ALTER TABLE ONLY ops.crm_contact_organisations
    ADD CONSTRAINT crm_contact_organisations_pkey PRIMARY KEY (contact_id, organisation_id);

ALTER TABLE ONLY ops.crm_contacts
    ADD CONSTRAINT crm_contacts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_erased_requests
    ADD CONSTRAINT crm_erased_requests_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY ops.crm_erasure_intents
    ADD CONSTRAINT crm_erasure_intents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_erasure_intents
    ADD CONSTRAINT crm_erasure_intents_request_id_key UNIQUE (request_id);

ALTER TABLE ONLY ops.crm_erasure_notifications
    ADD CONSTRAINT crm_erasure_notifications_pkey PRIMARY KEY (intent_id, submission_id);

ALTER TABLE ONLY ops.crm_erasure_notifications
    ADD CONSTRAINT crm_erasure_notifications_request_id_key UNIQUE (request_id);

ALTER TABLE ONLY ops.crm_erasure_publications
    ADD CONSTRAINT crm_erasure_publications_pkey PRIMARY KEY (intent_id);

ALTER TABLE ONLY ops.crm_interactions
    ADD CONSTRAINT crm_interactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_opportunities
    ADD CONSTRAINT crm_opportunities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_opportunities
    ADD CONSTRAINT crm_opportunities_submission_id_audience_key UNIQUE (submission_id, audience);

ALTER TABLE ONLY ops.crm_organisations
    ADD CONSTRAINT crm_organisations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_outbox
    ADD CONSTRAINT crm_outbox_business_key_key UNIQUE (business_key);

ALTER TABLE ONLY ops.crm_outbox
    ADD CONSTRAINT crm_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_privacy_requests
    ADD CONSTRAINT crm_privacy_requests_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY ops.crm_rate_windows
    ADD CONSTRAINT crm_rate_windows_pkey PRIMARY KEY (key_hash, window_start);

ALTER TABLE ONLY ops.crm_requests
    ADD CONSTRAINT crm_requests_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY ops.crm_retention_reviews
    ADD CONSTRAINT crm_retention_reviews_canonical_contact_id_revision_key UNIQUE (canonical_contact_id, revision);

ALTER TABLE ONLY ops.crm_retention_reviews
    ADD CONSTRAINT crm_retention_reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_retention_scheduler
    ADD CONSTRAINT crm_retention_scheduler_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY ops.crm_source_mappings
    ADD CONSTRAINT crm_source_mappings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_source_mappings
    ADD CONSTRAINT crm_source_mappings_source_key_key UNIQUE (source_key);

ALTER TABLE ONLY ops.crm_submissions
    ADD CONSTRAINT crm_submissions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_tasks
    ADD CONSTRAINT crm_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.crm_workflow_audit
    ADD CONSTRAINT crm_workflow_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.incident_participants
    ADD CONSTRAINT incident_participants_pkey PRIMARY KEY (incident_id, user_id);

ALTER TABLE ONLY ops.incident_tasks
    ADD CONSTRAINT incident_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.incident_timeline
    ADD CONSTRAINT incident_timeline_incident_id_request_key_key UNIQUE (incident_id, request_key);

ALTER TABLE ONLY ops.incident_timeline
    ADD CONSTRAINT incident_timeline_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.incidents
    ADD CONSTRAINT incidents_declare_key_key UNIQUE (declare_key);

ALTER TABLE ONLY ops.incidents
    ADD CONSTRAINT incidents_number_key UNIQUE (number);

ALTER TABLE ONLY ops.incidents
    ADD CONSTRAINT incidents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.ledger_reversals
    ADD CONSTRAINT ledger_reversals_approval_id_key UNIQUE (approval_id);

ALTER TABLE ONLY ops.ledger_reversals
    ADD CONSTRAINT ledger_reversals_ledger_key_key UNIQUE (ledger_key);

ALTER TABLE ONLY ops.ledger_reversals
    ADD CONSTRAINT ledger_reversals_original_tx_id_ordinal_key UNIQUE (original_tx_id, ordinal);

ALTER TABLE ONLY ops.ledger_reversals
    ADD CONSTRAINT ledger_reversals_pkey PRIMARY KEY (request_no);

ALTER TABLE ONLY ops.protocol_listing_decisions
    ADD CONSTRAINT protocol_listing_decisions_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY ops.protocol_listing_overrides
    ADD CONSTRAINT protocol_listing_overrides_pkey PRIMARY KEY (kind, target_id);

ALTER TABLE ONLY ops.protocol_reason_code_changes
    ADD CONSTRAINT protocol_reason_code_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.public_settings_log
    ADD CONSTRAINT public_settings_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY ops.public_settings_log
    ADD CONSTRAINT public_settings_log_revision_after_key UNIQUE (revision_after);

ALTER TABLE ONLY ops.public_settings
    ADD CONSTRAINT public_settings_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY ops.reconciliation_alert_events
    ADD CONSTRAINT reconciliation_alert_events_alert_id_sequence_key UNIQUE (alert_id, sequence);

ALTER TABLE ONLY ops.reconciliation_alert_events
    ADD CONSTRAINT reconciliation_alert_events_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.reconciliation_alert_events
    ADD CONSTRAINT reconciliation_alert_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.reconciliation_alert_snoozes
    ADD CONSTRAINT reconciliation_alert_snoozes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.reconciliation_alert_timeline
    ADD CONSTRAINT reconciliation_alert_timeline_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.reconciliation_alert_timeline
    ADD CONSTRAINT reconciliation_alert_timeline_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.reconciliation_alerts
    ADD CONSTRAINT reconciliation_alerts_accepted_approval_id_key UNIQUE (accepted_approval_id);

ALTER TABLE ONLY ops.reconciliation_alerts
    ADD CONSTRAINT reconciliation_alerts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.reconciliation_feed
    ADD CONSTRAINT reconciliation_feed_pkey PRIMARY KEY (source);

ALTER TABLE ONLY ops.reconciliation_ingested_runs
    ADD CONSTRAINT reconciliation_ingested_runs_pkey PRIMARY KEY (run_id);

ALTER TABLE ONLY ops.reconciliation_periods
    ADD CONSTRAINT reconciliation_periods_pkey PRIMARY KEY (control_id, period_start);

ALTER TABLE ONLY ops.reconciliation_platform_incidents
    ADD CONSTRAINT reconciliation_platform_incidents_pkey PRIMARY KEY (event_key);

ALTER TABLE ONLY ops.restore_outbox
    ADD CONSTRAINT restore_outbox_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.restore_outbox
    ADD CONSTRAINT restore_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.restore_runs
    ADD CONSTRAINT restore_runs_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.restore_runs
    ADD CONSTRAINT restore_runs_pkey PRIMARY KEY (restore_no);

ALTER TABLE ONLY ops.restore_stamps
    ADD CONSTRAINT restore_stamps_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.restore_stamps
    ADD CONSTRAINT restore_stamps_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ops.restore_steps
    ADD CONSTRAINT restore_steps_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.restore_steps
    ADD CONSTRAINT restore_steps_pkey PRIMARY KEY (restore_no, step);

ALTER TABLE ONLY ops.service_record_log
    ADD CONSTRAINT service_record_log_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY ops.service_records
    ADD CONSTRAINT service_records_pkey PRIMARY KEY (module);

ALTER TABLE ONLY ops.staff_hold_movements
    ADD CONSTRAINT staff_hold_movements_ledger_key_key UNIQUE (ledger_key);

ALTER TABLE ONLY ops.staff_hold_movements
    ADD CONSTRAINT staff_hold_movements_pkey PRIMARY KEY (hold_no, kind, no);

ALTER TABLE ONLY ops.staff_hold_movements
    ADD CONSTRAINT staff_hold_movements_request_key_key UNIQUE (request_key);

ALTER TABLE ONLY ops.staff_holds
    ADD CONSTRAINT staff_holds_pkey PRIMARY KEY (hold_no);

ALTER TABLE ONLY ops.staff_holds
    ADD CONSTRAINT staff_holds_place_key_key UNIQUE (place_key);

ALTER TABLE ONLY ops.venue_cost_entries
    ADD CONSTRAINT venue_cost_entries_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY ops.venue_cost_entries
    ADD CONSTRAINT venue_cost_entries_period_category_version_key UNIQUE (period, category, version);

ALTER TABLE ONLY ops.venue_cost_entries
    ADD CONSTRAINT venue_cost_entries_pkey PRIMARY KEY (id);

CREATE INDEX alert_channel_attempts_key_idx ON ops.alert_channel_attempts USING btree (idempotency_key, attempt);

CREATE INDEX alert_outbox_pending_idx ON ops.alert_outbox USING btree (id) WHERE (published_at IS NULL);

CREATE UNIQUE INDEX alert_rules_labels_live_idx ON ops.alert_rules USING btree (labels_hash) WHERE ((labels_hash IS NOT NULL) AND (retired_at IS NULL));

CREATE INDEX alert_rules_list_idx ON ops.alert_rules USING btree (folder, rule_group, name, id);

CREATE INDEX alert_state_history_at_idx ON ops.alert_state_history USING btree (at DESC, id DESC);

CREATE INDEX alert_state_history_rule_idx ON ops.alert_state_history USING btree (rule_id, id DESC);

CREATE INDEX capital_breach_alerts_opened_idx ON ops.capital_breach_alerts USING btree (opened_at DESC);

CREATE INDEX compliance_cases_inbox_idx ON ops.compliance_cases USING btree (inbox_id, created_at DESC, id DESC);

CREATE INDEX console_announcements_newest ON ops.console_announcements USING btree (created_at DESC, id);

CREATE INDEX crm_contact_aliases_canonical ON ops.crm_contact_aliases USING btree (canonical_contact_id);

CREATE INDEX crm_contacts_email ON ops.crm_contacts USING btree (lower((record ->> 'email'::text)), id);

CREATE UNIQUE INDEX crm_erasure_cluster ON ops.crm_erasure_intents USING btree (canonical_contact_id);

CREATE UNIQUE INDEX crm_interaction_evidence ON ops.crm_interactions USING btree (opportunity_id, kind, ((record ->> 'evidenceRef'::text)));

CREATE INDEX crm_interactions_opportunity ON ops.crm_interactions USING btree (opportunity_id, occurred_at, id);

CREATE INDEX crm_opportunities_filters ON ops.crm_opportunities USING btree (audience, stage, owner_user_id);

CREATE INDEX crm_opportunities_page ON ops.crm_opportunities USING btree (created_at DESC, id DESC);

CREATE INDEX crm_outbox_dispatch ON ops.crm_outbox USING btree (retry_at, created_at, id) WHERE (status = ANY (ARRAY['pending'::text, 'unconfigured'::text]));

CREATE INDEX crm_source_mappings_page ON ops.crm_source_mappings USING btree (created_at DESC, id DESC);

CREATE INDEX crm_tasks_due ON ops.crm_tasks USING btree (due_at, id);

CREATE UNIQUE INDEX crm_tasks_one_primary_pending ON ops.crm_tasks USING btree (opportunity_id) WHERE ((kind = 'next_action'::text) AND (status = 'pending'::text));

CREATE INDEX crm_tasks_status_owner ON ops.crm_tasks USING btree (status, owner_user_id, due_at, id);

CREATE INDEX crm_workflow_audit_page ON ops.crm_workflow_audit USING btree (subject_type, subject_id, occurred_at DESC, id DESC);

CREATE INDEX incidents_module_status ON ops.incidents USING btree (module, status);

CREATE UNIQUE INDEX ledger_reversals_one_posted_idx ON ops.ledger_reversals USING btree (original_tx_id) WHERE (state = 'posted'::text);

CREATE INDEX ledger_reversals_open_idx ON ops.ledger_reversals USING btree (last_attempt_at) WHERE (state = ANY (ARRAY['posting'::text, 'pending_retry'::text]));

CREATE INDEX ledger_reversals_original_idx ON ops.ledger_reversals USING btree (original_tx_id, request_no DESC);

CREATE INDEX protocol_listing_decisions_target_idx ON ops.protocol_listing_decisions USING btree (kind, target_id, decided_at);

CREATE INDEX reconciliation_alert_events_due_idx ON ops.reconciliation_alert_events USING btree (id) WHERE (published_at IS NULL);

CREATE INDEX reconciliation_alert_snoozes_alert_idx ON ops.reconciliation_alert_snoozes USING btree (alert_id, starts_at DESC);

CREATE UNIQUE INDEX reconciliation_alert_snoozes_live_idx ON ops.reconciliation_alert_snoozes USING btree (alert_id) WHERE (expired_at IS NULL);

CREATE INDEX reconciliation_alert_timeline_alert_idx ON ops.reconciliation_alert_timeline USING btree (alert_id, id);

CREATE INDEX reconciliation_alerts_fingerprint_idx ON ops.reconciliation_alerts USING btree (control_id, cause, COALESCE(asset_id, ''::text), period_start, first_seen DESC);

CREATE UNIQUE INDEX reconciliation_alerts_live_fingerprint_idx ON ops.reconciliation_alerts USING btree (kind, control_id, cause, COALESCE(asset_id, ''::text), period_start) WHERE (state = ANY (ARRAY['open'::text, 'acknowledged'::text]));

CREATE INDEX reconciliation_alerts_period_idx ON ops.reconciliation_alerts USING btree (control_id, period_start);

CREATE INDEX reconciliation_alerts_seen_idx ON ops.reconciliation_alerts USING btree (last_seen DESC, id DESC);

CREATE INDEX reconciliation_platform_incidents_received_idx ON ops.reconciliation_platform_incidents USING btree (received_at DESC, event_key);

CREATE INDEX restore_stamps_recorded_idx ON ops.restore_stamps USING btree (recorded_at, id);

CREATE INDEX staff_hold_movements_lost_idx ON ops.staff_hold_movements USING btree (settled_at) WHERE ((status = 'refused'::text) AND (code = 'ledger.post_lost'::text) AND uncertain);

CREATE INDEX staff_hold_movements_open_idx ON ops.staff_hold_movements USING btree (hold_no) WHERE (status = ANY (ARRAY['settling'::text, 'pending_retry'::text]));

CREATE INDEX staff_holds_expiry_idx ON ops.staff_holds USING btree (expires_at) WHERE ((expires_at IS NOT NULL) AND (state = ANY (ARRAY['active'::text, 'partially_released'::text])));

CREATE INDEX staff_holds_user_idx ON ops.staff_holds USING btree (user_id, hold_no DESC);

CREATE INDEX venue_cost_entries_period_idx ON ops.venue_cost_entries USING btree (period, category, version);

CREATE TRIGGER alert_channel_attempts_append_only BEFORE DELETE OR UPDATE ON ops.alert_channel_attempts FOR EACH ROW EXECUTE FUNCTION ops.alert_channel_attempts_append_only();

CREATE TRIGGER alert_contact_versions_append_only BEFORE DELETE OR UPDATE ON ops.alert_contact_versions FOR EACH ROW EXECUTE FUNCTION ops.alert_contact_versions_append_only();

CREATE TRIGGER alert_heartbeats_append_only BEFORE DELETE OR UPDATE ON ops.alert_heartbeats FOR EACH ROW EXECUTE FUNCTION ops.alert_heartbeats_append_only();

CREATE TRIGGER alert_notify_audit_append_only BEFORE DELETE OR UPDATE ON ops.alert_notify_audit FOR EACH ROW EXECUTE FUNCTION ops.alert_notify_audit_append_only();

CREATE TRIGGER alert_quality_versions_append_only BEFORE DELETE OR UPDATE ON ops.alert_quality_policy_versions FOR EACH ROW EXECUTE FUNCTION ops.alert_quality_versions_append_only();

CREATE TRIGGER alert_route_versions_append_only BEFORE DELETE OR UPDATE ON ops.alert_route_versions FOR EACH ROW EXECUTE FUNCTION ops.alert_route_versions_append_only();

CREATE TRIGGER alert_rule_versions_append_only BEFORE DELETE OR UPDATE ON ops.alert_rule_versions FOR EACH ROW EXECUTE FUNCTION ops.alert_rule_versions_append_only();

CREATE TRIGGER alert_send_claims_append_only BEFORE DELETE OR UPDATE ON ops.alert_send_claims FOR EACH ROW EXECUTE FUNCTION ops.alert_send_claims_append_only();

CREATE TRIGGER alert_silences_append_only BEFORE DELETE OR UPDATE ON ops.alert_silences FOR EACH ROW EXECUTE FUNCTION ops.alert_silences_append_only();

CREATE TRIGGER alert_state_history_append_only BEFORE DELETE OR UPDATE ON ops.alert_state_history FOR EACH ROW EXECUTE FUNCTION ops.alert_history_append_only();

CREATE TRIGGER alert_template_versions_append_only BEFORE DELETE OR UPDATE ON ops.alert_template_versions FOR EACH ROW EXECUTE FUNCTION ops.alert_template_versions_append_only();

CREATE TRIGGER alert_test_beats_append_only BEFORE DELETE OR UPDATE ON ops.alert_test_beats FOR EACH ROW EXECUTE FUNCTION ops.alert_test_beats_append_only();

CREATE TRIGGER capital_breach_alerts_append_only BEFORE DELETE OR UPDATE ON ops.capital_breach_alerts FOR EACH ROW EXECUTE FUNCTION ops.capital_append_only();

CREATE TRIGGER capital_thresholds_append_only BEFORE DELETE OR UPDATE ON ops.capital_thresholds FOR EACH ROW EXECUTE FUNCTION ops.capital_append_only();

CREATE TRIGGER compliance_case_events_append_only BEFORE DELETE OR UPDATE ON ops.compliance_case_events FOR EACH ROW EXECUTE FUNCTION ops.compliance_case_events_append_only();

CREATE TRIGGER console_announcement_log_append_only BEFORE DELETE OR UPDATE ON ops.console_announcement_log FOR EACH ROW EXECUTE FUNCTION ops.console_log_append_only();

CREATE TRIGGER console_mode_log_append_only BEFORE DELETE OR UPDATE ON ops.console_mode_log FOR EACH ROW EXECUTE FUNCTION ops.console_mode_log_append_only();

CREATE TRIGGER console_preference_log_append_only BEFORE DELETE OR UPDATE ON ops.console_preference_log FOR EACH ROW EXECUTE FUNCTION ops.console_log_append_only();

CREATE TRIGGER crm_activity_append_only BEFORE DELETE OR UPDATE ON ops.crm_activities FOR EACH ROW EXECUTE FUNCTION ops.crm_activity_append_only();

CREATE TRIGGER crm_contact_delete_guard BEFORE DELETE ON ops.crm_contacts FOR EACH ROW EXECUTE FUNCTION ops.crm_private_delete_guard();

CREATE TRIGGER crm_dispatch_origin_immutable BEFORE UPDATE ON ops.crm_outbox FOR EACH ROW EXECUTE FUNCTION ops.crm_dispatch_origin_immutable();

CREATE TRIGGER crm_interaction_append_only BEFORE DELETE OR UPDATE ON ops.crm_interactions FOR EACH ROW EXECUTE FUNCTION ops.crm_workflow_append_only();

CREATE TRIGGER crm_merge_append_only BEFORE DELETE OR UPDATE ON ops.crm_contact_merges FOR EACH ROW EXECUTE FUNCTION ops.crm_workflow_append_only();

CREATE TRIGGER crm_opportunity_delete_guard BEFORE DELETE ON ops.crm_opportunities FOR EACH ROW EXECUTE FUNCTION ops.crm_private_delete_guard();

CREATE TRIGGER crm_outbox_delete_guard BEFORE DELETE ON ops.crm_outbox FOR EACH ROW EXECUTE FUNCTION ops.crm_private_delete_guard();

CREATE TRIGGER crm_publication_immutable BEFORE UPDATE ON ops.crm_erasure_publications FOR EACH ROW EXECUTE FUNCTION ops.crm_publication_immutable();

CREATE TRIGGER crm_retention_review_immutable BEFORE DELETE OR UPDATE ON ops.crm_retention_reviews FOR EACH ROW EXECUTE FUNCTION ops.crm_workflow_append_only();

CREATE TRIGGER crm_submission_delete_guard BEFORE DELETE ON ops.crm_submissions FOR EACH ROW EXECUTE FUNCTION ops.crm_private_delete_guard();

CREATE TRIGGER crm_submission_origin_immutable BEFORE UPDATE ON ops.crm_submissions FOR EACH ROW EXECUTE FUNCTION ops.crm_submission_origin_immutable();

CREATE TRIGGER crm_task_delete_guard BEFORE DELETE ON ops.crm_tasks FOR EACH ROW EXECUTE FUNCTION ops.crm_private_delete_guard();

CREATE TRIGGER crm_workflow_audit_append_only BEFORE DELETE OR UPDATE ON ops.crm_workflow_audit FOR EACH ROW EXECUTE FUNCTION ops.crm_workflow_append_only();

CREATE TRIGGER incident_timeline_append_only BEFORE DELETE OR UPDATE ON ops.incident_timeline FOR EACH ROW EXECUTE FUNCTION ops.console_log_append_only();

CREATE TRIGGER ledger_reversals_guard BEFORE DELETE OR UPDATE ON ops.ledger_reversals FOR EACH ROW EXECUTE FUNCTION ops.ledger_reversals_guard();

CREATE TRIGGER protocol_listing_decisions_append_only BEFORE DELETE OR UPDATE ON ops.protocol_listing_decisions FOR EACH ROW EXECUTE FUNCTION ops.protocol_listing_decisions_append_only();

CREATE TRIGGER protocol_reason_code_changes_append_only BEFORE DELETE OR UPDATE ON ops.protocol_reason_code_changes FOR EACH ROW EXECUTE FUNCTION ops.protocol_reason_code_changes_append_only();

CREATE TRIGGER public_settings_log_append_only BEFORE DELETE OR UPDATE ON ops.public_settings_log FOR EACH ROW EXECUTE FUNCTION ops.public_settings_log_append_only();

CREATE TRIGGER reconciliation_alert_events_guard BEFORE DELETE OR UPDATE ON ops.reconciliation_alert_events FOR EACH ROW EXECUTE FUNCTION ops.reconciliation_alert_events_guard();

CREATE TRIGGER reconciliation_alert_snoozes_guard BEFORE DELETE OR UPDATE ON ops.reconciliation_alert_snoozes FOR EACH ROW EXECUTE FUNCTION ops.reconciliation_alert_snoozes_guard();

CREATE TRIGGER reconciliation_alert_timeline_guard BEFORE DELETE OR UPDATE ON ops.reconciliation_alert_timeline FOR EACH ROW EXECUTE FUNCTION ops.reconciliation_alert_timeline_guard();

CREATE TRIGGER reconciliation_alerts_guard BEFORE DELETE OR UPDATE ON ops.reconciliation_alerts FOR EACH ROW EXECUTE FUNCTION ops.reconciliation_alerts_guard();

CREATE TRIGGER reconciliation_platform_incidents_guard BEFORE DELETE OR UPDATE ON ops.reconciliation_platform_incidents FOR EACH ROW EXECUTE FUNCTION ops.reconciliation_platform_incidents_guard();

CREATE TRIGGER restore_stamps_append_only BEFORE DELETE OR UPDATE ON ops.restore_stamps FOR EACH ROW EXECUTE FUNCTION ops.restore_stamps_append_only();

CREATE TRIGGER restore_steps_append_only BEFORE DELETE OR UPDATE ON ops.restore_steps FOR EACH ROW EXECUTE FUNCTION ops.restore_steps_append_only();

CREATE TRIGGER service_record_log_append_only BEFORE DELETE OR UPDATE ON ops.service_record_log FOR EACH ROW EXECUTE FUNCTION ops.console_log_append_only();

CREATE TRIGGER staff_hold_movements_guard BEFORE DELETE OR UPDATE ON ops.staff_hold_movements FOR EACH ROW EXECUTE FUNCTION ops.staff_hold_movements_guard();

CREATE TRIGGER venue_cost_entries_append_only BEFORE DELETE OR UPDATE ON ops.venue_cost_entries FOR EACH ROW EXECUTE FUNCTION ops.venue_cost_entries_append_only();

ALTER TABLE ONLY ops.alert_channel_attempts
    ADD CONSTRAINT alert_channel_attempts_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES ops.alert_notifications(notification_id);

ALTER TABLE ONLY ops.alert_instances
    ADD CONSTRAINT alert_instances_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES ops.alert_rules(id);

ALTER TABLE ONLY ops.alert_rule_versions
    ADD CONSTRAINT alert_rule_versions_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES ops.alert_rules(id);

ALTER TABLE ONLY ops.alert_state_history
    ADD CONSTRAINT alert_state_history_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES ops.alert_rules(id);

ALTER TABLE ONLY ops.alert_template_versions
    ADD CONSTRAINT alert_template_versions_name_fkey FOREIGN KEY (name) REFERENCES ops.alert_templates(name);

ALTER TABLE ONLY ops.compliance_case_events
    ADD CONSTRAINT compliance_case_events_case_id_fkey FOREIGN KEY (case_id) REFERENCES ops.compliance_cases(id);

ALTER TABLE ONLY ops.compliance_cases
    ADD CONSTRAINT compliance_cases_inbox_id_fkey FOREIGN KEY (inbox_id) REFERENCES ops.compliance_inboxes(id);

ALTER TABLE ONLY ops.compliance_inbox_favourites
    ADD CONSTRAINT compliance_inbox_favourites_inbox_id_fkey FOREIGN KEY (inbox_id) REFERENCES ops.compliance_inboxes(id);

ALTER TABLE ONLY ops.console_announcement_log
    ADD CONSTRAINT console_announcement_log_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES ops.console_announcements(id);

ALTER TABLE ONLY ops.crm_activities
    ADD CONSTRAINT crm_activities_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES ops.crm_opportunities(id);

ALTER TABLE ONLY ops.crm_contact_aliases
    ADD CONSTRAINT crm_contact_aliases_canonical_contact_id_fkey FOREIGN KEY (canonical_contact_id) REFERENCES ops.crm_contacts(id);

ALTER TABLE ONLY ops.crm_contact_aliases
    ADD CONSTRAINT crm_contact_aliases_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES ops.crm_contacts(id);

ALTER TABLE ONLY ops.crm_contact_merges
    ADD CONSTRAINT crm_contact_merges_source_contact_id_fkey FOREIGN KEY (source_contact_id) REFERENCES ops.crm_contacts(id);

ALTER TABLE ONLY ops.crm_contact_merges
    ADD CONSTRAINT crm_contact_merges_target_contact_id_fkey FOREIGN KEY (target_contact_id) REFERENCES ops.crm_contacts(id);

ALTER TABLE ONLY ops.crm_contact_organisations
    ADD CONSTRAINT crm_contact_organisations_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES ops.crm_contacts(id);

ALTER TABLE ONLY ops.crm_contact_organisations
    ADD CONSTRAINT crm_contact_organisations_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES ops.crm_organisations(id);

ALTER TABLE ONLY ops.crm_erasure_notifications
    ADD CONSTRAINT crm_erasure_notifications_intent_id_fkey FOREIGN KEY (intent_id) REFERENCES ops.crm_erasure_intents(id);

ALTER TABLE ONLY ops.crm_erasure_publications
    ADD CONSTRAINT crm_erasure_publications_intent_id_fkey FOREIGN KEY (intent_id) REFERENCES ops.crm_erasure_intents(id);

ALTER TABLE ONLY ops.crm_interactions
    ADD CONSTRAINT crm_interactions_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES ops.crm_opportunities(id);

ALTER TABLE ONLY ops.crm_opportunities
    ADD CONSTRAINT crm_opportunities_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES ops.crm_contacts(id);

ALTER TABLE ONLY ops.crm_opportunities
    ADD CONSTRAINT crm_opportunities_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES ops.crm_organisations(id);

ALTER TABLE ONLY ops.crm_opportunities
    ADD CONSTRAINT crm_opportunities_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES ops.crm_submissions(id);

ALTER TABLE ONLY ops.crm_outbox
    ADD CONSTRAINT crm_outbox_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES ops.crm_opportunities(id);

ALTER TABLE ONLY ops.crm_outbox
    ADD CONSTRAINT crm_outbox_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES ops.crm_submissions(id);

ALTER TABLE ONLY ops.crm_privacy_requests
    ADD CONSTRAINT crm_privacy_requests_intent_id_fkey FOREIGN KEY (intent_id) REFERENCES ops.crm_erasure_intents(id);

ALTER TABLE ONLY ops.crm_requests
    ADD CONSTRAINT crm_requests_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES ops.crm_submissions(id);

ALTER TABLE ONLY ops.crm_source_mappings
    ADD CONSTRAINT crm_source_mappings_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES ops.crm_campaigns(id);

ALTER TABLE ONLY ops.crm_submissions
    ADD CONSTRAINT crm_submissions_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES ops.crm_contacts(id);

ALTER TABLE ONLY ops.crm_tasks
    ADD CONSTRAINT crm_tasks_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES ops.crm_opportunities(id);

ALTER TABLE ONLY ops.incident_participants
    ADD CONSTRAINT incident_participants_incident_id_fkey FOREIGN KEY (incident_id) REFERENCES ops.incidents(id);

ALTER TABLE ONLY ops.incident_tasks
    ADD CONSTRAINT incident_tasks_incident_id_fkey FOREIGN KEY (incident_id) REFERENCES ops.incidents(id);

ALTER TABLE ONLY ops.incident_timeline
    ADD CONSTRAINT incident_timeline_incident_id_fkey FOREIGN KEY (incident_id) REFERENCES ops.incidents(id);

ALTER TABLE ONLY ops.reconciliation_alert_events
    ADD CONSTRAINT reconciliation_alert_events_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES ops.reconciliation_alerts(id);

ALTER TABLE ONLY ops.reconciliation_alert_snoozes
    ADD CONSTRAINT reconciliation_alert_snoozes_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES ops.reconciliation_alerts(id);

ALTER TABLE ONLY ops.reconciliation_alert_timeline
    ADD CONSTRAINT reconciliation_alert_timeline_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES ops.reconciliation_alerts(id);

ALTER TABLE ONLY ops.reconciliation_alert_timeline
    ADD CONSTRAINT reconciliation_alert_timeline_snooze_id_fkey FOREIGN KEY (snooze_id) REFERENCES ops.reconciliation_alert_snoozes(id);

ALTER TABLE ONLY ops.restore_steps
    ADD CONSTRAINT restore_steps_restore_no_fkey FOREIGN KEY (restore_no) REFERENCES ops.restore_runs(restore_no);

ALTER TABLE ONLY ops.staff_hold_movements
    ADD CONSTRAINT staff_hold_movements_hold_no_fkey FOREIGN KEY (hold_no) REFERENCES ops.staff_holds(hold_no);

ALTER TABLE ONLY ops.venue_cost_entries
    ADD CONSTRAINT venue_cost_entries_supersedes_id_fkey FOREIGN KEY (supersedes_id) REFERENCES ops.venue_cost_entries(id);

REVOKE ALL ON FUNCTION ops.crm_apply_erasure(intent uuid) FROM PUBLIC;
