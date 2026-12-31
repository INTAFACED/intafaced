-- Every other term is already immutable in the job's typed slots.
ALTER TABLE identity.assistant_jobs ADD COLUMN reviewed_test text;
