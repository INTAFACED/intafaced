-- A pending connection grants no access. A new request replaces the last one on every device.
CREATE TABLE identity.assistant_invites (
  user_id uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
  id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  control_version bigint NOT NULL,
  ends_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '5 minutes',
  pairing text
);
