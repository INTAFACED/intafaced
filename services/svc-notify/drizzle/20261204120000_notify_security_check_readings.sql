-- svc-notify · the Security page's check readings (#12994)
-- Reversal: 20261204120000_notify_security_check_readings.down.sql
--
-- One row per result a live check reported for a post-quantum protection the public Security page may list. The page shows
-- a protection only while its newest reading passed inside the check's own bound. Readings are append-only: a replay of
-- the same (check, instant) is one row, and a different result at that instant is refused by the service.

CREATE TABLE IF NOT EXISTS notify.security_check_readings (
  check_id text NOT NULL CHECK (check_id ~ '^[a-z][a-z0-9-]{1,39}$'),
  observed_at timestamptz NOT NULL,
  result text NOT NULL CHECK (result IN ('pass', 'fail')),
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 500),
  recorded_by text NOT NULL,
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (check_id, observed_at)
);
CREATE OR REPLACE FUNCTION notify.security_check_readings_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;
DROP TRIGGER IF EXISTS security_check_readings_append_only ON notify.security_check_readings;
CREATE TRIGGER security_check_readings_append_only BEFORE UPDATE OR DELETE ON notify.security_check_readings
  FOR EACH ROW EXECUTE FUNCTION notify.security_check_readings_append_only();
