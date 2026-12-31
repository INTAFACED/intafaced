-- A connector can only leave proposals. The owner makes a new grant for a different job.
CREATE TABLE identity.assistant_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  pairing text NOT NULL UNIQUE,
  control_version bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ends_at timestamptz NOT NULL,
  ended_at timestamptz,
  last_stamp bigint NOT NULL DEFAULT 0,
  proposals jsonb NOT NULL DEFAULT '[]'::jsonb,
  CHECK (jsonb_typeof(proposals) = 'array' AND jsonb_array_length(proposals) <= 3),
  CHECK (ends_at > created_at AND ends_at <= created_at + interval '24 hours')
);
CREATE INDEX assistant_jobs_owner ON identity.assistant_jobs(user_id, created_at DESC);
