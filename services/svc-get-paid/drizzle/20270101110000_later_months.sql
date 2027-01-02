-- Signed for the months after a first one whose money never came. Each is looked at once more when its own time is over.
CREATE INDEX payments_waits_later ON get_paid.payments (valid_before) WHERE waits AND n > 1 AND signature IS NOT NULL AND outcome IS NULL;
