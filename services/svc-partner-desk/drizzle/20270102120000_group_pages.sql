-- What a leader puts on their group's page, one row per group. Nothing about a member stands here, and no result: only whether members may see the leader's.
CREATE TABLE partner_desk.group_pages (
  desk_id    uuid PRIMARY KEY REFERENCES partner_desk.desks (id),
  -- Goes up with every change, so that an older page never writes over a newer one.
  version    integer NOT NULL CHECK (version > 0),
  markets    jsonb NOT NULL DEFAULT '[]',
  sessions   jsonb NOT NULL DEFAULT '[]',
  scans      jsonb NOT NULL DEFAULT '[]',
  -- NULL: none is shared.
  desk       jsonb,
  results    boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
