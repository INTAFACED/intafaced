-- Why the last start the owner said yes to was turned down, for the owner's other devices. Whether a run stands is not known here.
ALTER TABLE identity.assistant_jobs ADD COLUMN start_refused jsonb;
