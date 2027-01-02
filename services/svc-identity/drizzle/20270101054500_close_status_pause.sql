-- Close the same interval bankFreezes shows, including its fallback for
-- a frozen account without a recorded start. Keep earlier closed periods.
CREATE OR REPLACE FUNCTION identity.record_bank_status_pause() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    changed_at timestamptz := clock_timestamp();
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = NEW.status THEN RETURN NEW; END IF;
        IF OLD.status = 'frozen' THEN
            NEW.status_pauses := OLD.status_pauses;
            IF NOT coalesce(upper_inf(OLD.status_pauses), false) THEN
                NEW.status_pauses := NEW.status_pauses + tstzmultirange(tstzrange(OLD.created_at, NULL));
            END IF;
            NEW.status_pauses := NEW.status_pauses - tstzmultirange(tstzrange(changed_at, NULL));
        END IF;
    END IF;
    IF NEW.status = 'frozen' THEN
        NEW.status_pauses := NEW.status_pauses + tstzmultirange(tstzrange(changed_at, NULL));
    END IF;
    RETURN NEW;
END;
$$;

-- A current pause has a known start under the same rule. An active
-- account's updated_at does not say whether or when it was reopened.
UPDATE identity.users
SET status_pauses = status_pauses + tstzmultirange(tstzrange(created_at, NULL))
WHERE status='frozen' AND NOT coalesce(upper_inf(status_pauses), false);
