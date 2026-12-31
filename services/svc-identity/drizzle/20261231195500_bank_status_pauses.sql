-- Keep the history with the status. A bank reader may miss an entire freeze,
-- and a status change must remain one update to an existing account.
ALTER TABLE identity.users ADD COLUMN status_pauses tstzmultirange NOT NULL DEFAULT '{}';

-- Restore completed restrictions that have an audit trail. The current
-- restriction starts at account creation if no start was recorded.
WITH changes AS (
    SELECT result #>> '{target,userId}' AS owner, result->>'action' AS action,
           created_at AS since,
           lead(created_at) OVER (PARTITION BY result #>> '{target,userId}' ORDER BY created_at, audit_id) AS until_at
    FROM identity.founder_control_audit
    WHERE kind='identity' AND result #>> '{target,area}'='identity'
      AND result->>'outcome'='changed' AND result->>'action' IN ('restrict','restore')
), history AS (
    SELECT u.id, range_agg(tstzrange(c.since, c.until_at)) AS periods
    FROM changes c JOIN identity.users u ON u.id::text=c.owner
    WHERE c.action='restrict' AND (c.until_at IS NOT NULL OR u.status='frozen')
    GROUP BY u.id
)
UPDATE identity.users u SET status_pauses=h.periods FROM history h WHERE h.id=u.id;
UPDATE identity.users SET status_pauses=tstzmultirange(tstzrange(created_at, NULL))
WHERE status='frozen' AND NOT coalesce(upper_inf(status_pauses),false);

CREATE FUNCTION identity.record_bank_status_pause() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    changed_at timestamptz := clock_timestamp();
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = NEW.status THEN RETURN NEW; END IF;
        IF OLD.status = 'frozen' THEN
            NEW.status_pauses := OLD.status_pauses - tstzmultirange(tstzrange(changed_at, NULL));
        END IF;
    END IF;
    IF NEW.status = 'frozen' THEN
        NEW.status_pauses := NEW.status_pauses + tstzmultirange(tstzrange(changed_at, NULL));
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER bank_status_pause BEFORE INSERT OR UPDATE OF status ON identity.users
    FOR EACH ROW EXECUTE FUNCTION identity.record_bank_status_pause();
