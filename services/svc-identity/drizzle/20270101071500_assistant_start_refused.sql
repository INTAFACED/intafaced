-- Why the last start the owner said yes to was turned down, for the owner's other devices. Nothing of that start stands.
ALTER TABLE identity.assistant_jobs ADD COLUMN start_refused jsonb;
