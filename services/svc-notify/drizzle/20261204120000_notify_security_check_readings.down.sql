-- Reversal of 20261204120000_notify_security_check_readings.sql. The readings are only the checks' own reports, which the
-- checks send again on their next run, so dropping them strands nothing. Run again once the table is gone, it does nothing.
DROP TABLE IF EXISTS notify.security_check_readings;
DROP FUNCTION IF EXISTS notify.security_check_readings_append_only();
