-- Every other term is already immutable in the job's typed slots.
ALTER TABLE identity.assistant_jobs ADD COLUMN reviewed_test text;

-- Run IDs with UUID version 8 belong to assistant jobs. Dropping a request field cannot turn one into an ordinary run.
ALTER TABLE identity.assistant_jobs ALTER COLUMN id SET DEFAULT overlay(gen_random_uuid()::text placing '8' from 15 for 1)::uuid;
