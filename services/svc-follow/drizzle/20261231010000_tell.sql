-- Whoever asked and went on with something else is told once that it is over. It stays here until the notice is on its way, also over a restart.
ALTER TABLE follow.looks ADD COLUMN tell boolean NOT NULL DEFAULT false;
CREATE INDEX looks_to_tell ON follow.looks (asked_at) WHERE tell;
