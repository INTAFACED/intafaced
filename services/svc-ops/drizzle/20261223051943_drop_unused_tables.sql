-- intafaced:destructive the features these 26 tables were made for left in #16595, and no code or database function names them.
-- A table that holds a row stays, so nothing is lost in a database where somebody used one of them.
DO $$
DECLARE
  name text;
  holds_rows boolean;
BEGIN
  -- A table comes before the one it points to.
  FOREACH name IN ARRAY ARRAY[
    'alert_rule_versions',
    'alert_instances',
    'alert_state_history',
    'alert_rules',
    'alert_channel_attempts',
    'alert_notifications',
    'alert_template_versions',
    'alert_templates',
    'alert_contact_versions',
    'alert_contacts',
    'alert_quality_policy_versions',
    'alert_quality_policy',
    'alert_route_versions',
    'alert_route_policy',
    'alert_send_claims',
    'alert_silences',
    'alert_test_beats',
    'alert_outbox',
    'capital_breach_alerts',
    'capital_thresholds',
    'console_preferences',
    'incident_participants',
    'incident_tasks',
    'incident_timeline',
    'incidents',
    'service_records'
  ] LOOP
    CONTINUE WHEN to_regclass('ops.' || name) IS NULL;
    EXECUTE format('LOCK TABLE ops.%I IN ACCESS EXCLUSIVE MODE', name);
    EXECUTE format('SELECT EXISTS (SELECT FROM ops.%I)', name) INTO holds_rows;
    IF NOT holds_rows THEN
      EXECUTE format('DROP TABLE ops.%I', name);
    END IF;
  END LOOP;
  FOREACH name IN ARRAY ARRAY[
    'alert_channel_attempts_append_only',
    'alert_contact_versions_append_only',
    'alert_history_append_only',
    'alert_quality_versions_append_only',
    'alert_route_versions_append_only',
    'alert_rule_versions_append_only',
    'alert_send_claims_append_only',
    'alert_silences_append_only',
    'alert_template_versions_append_only',
    'alert_test_beats_append_only',
    'capital_append_only'
  ] LOOP
    CONTINUE WHEN to_regproc('ops.' || name) IS NULL;
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgfoid = to_regproc('ops.' || name)) THEN
      EXECUTE format('DROP FUNCTION ops.%I()', name);
    END IF;
  END LOOP;
END $$;
