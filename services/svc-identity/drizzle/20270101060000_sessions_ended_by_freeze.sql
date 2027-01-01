-- A device that a freeze signed out is told so when it asks again. One that was
-- signed out before that never is, so this can't be read from the freeze alone.
ALTER TABLE identity.sessions ADD COLUMN ended_by_freeze boolean NOT NULL DEFAULT false;
