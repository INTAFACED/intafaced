-- No market text, names or positions enter the connector. It may only read the reason why this job stopped.
ALTER TABLE identity.assistant_jobs ADD COLUMN run_stopped jsonb;
