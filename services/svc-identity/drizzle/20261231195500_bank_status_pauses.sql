-- A bank reader can be offline for the entire time a user is frozen.
-- Store the change in the same transaction, regardless of who set it.
CREATE TABLE identity.bank_status_pauses (
    user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
    since timestamptz NOT NULL,
    lifted_at timestamptz CHECK (lifted_at >= since)
);
CREATE INDEX bank_status_dates ON identity.bank_status_pauses(user_id, since);
CREATE UNIQUE INDEX bank_status_open ON identity.bank_status_pauses(user_id) WHERE lifted_at IS NULL;

CREATE FUNCTION identity.record_bank_status_pause() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    changed_at timestamptz := clock_timestamp();
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = NEW.status THEN RETURN NEW; END IF;
        IF OLD.status = 'frozen' THEN
            UPDATE identity.bank_status_pauses SET lifted_at=changed_at
              WHERE user_id=NEW.id AND lifted_at IS NULL;
            IF NOT FOUND THEN
                INSERT INTO identity.bank_status_pauses VALUES (NEW.id, NEW.created_at, changed_at);
            END IF;
        END IF;
    END IF;
    IF NEW.status = 'frozen' THEN
        INSERT INTO identity.bank_status_pauses VALUES (NEW.id, changed_at, NULL);
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER bank_status_pause AFTER INSERT OR UPDATE OF status ON identity.users
    FOR EACH ROW EXECUTE FUNCTION identity.record_bank_status_pause();

-- Restore completed restrictions that have an audit trail. The current
-- restriction starts at account creation if no start was recorded.
WITH changes AS (
    SELECT result #>> '{target,userId}' AS owner, result->>'action' AS action,
           created_at AS since,
           lead(created_at) OVER (PARTITION BY result #>> '{target,userId}' ORDER BY created_at, audit_id) AS until_at
    FROM identity.founder_control_audit
    WHERE kind='identity' AND result #>> '{target,area}'='identity'
      AND result->>'outcome'='changed' AND result->>'action' IN ('restrict','restore')
)
INSERT INTO identity.bank_status_pauses
    SELECT u.id, c.since, c.until_at FROM changes c JOIN identity.users u ON u.id::text=c.owner
    WHERE c.action='restrict' AND (c.until_at IS NOT NULL OR u.status='frozen');
INSERT INTO identity.bank_status_pauses
    SELECT id, created_at, NULL FROM identity.users u WHERE status='frozen'
      AND NOT EXISTS (SELECT 1 FROM identity.bank_status_pauses s WHERE s.user_id=u.id AND s.lifted_at IS NULL);
