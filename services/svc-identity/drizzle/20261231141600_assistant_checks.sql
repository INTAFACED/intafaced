-- The owner's private reading is separate from the figures they have chosen to share.
ALTER TABLE identity.assistant_jobs ADD COLUMN owner_checks jsonb;
