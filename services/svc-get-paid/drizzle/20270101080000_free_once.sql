-- Free days are given once. `scope`: what they open, the group, or the offer where there is none. `who`: an account of the app, a wallet, or somebody in a chat.
CREATE TABLE get_paid.free_used (
  scope uuid NOT NULL,
  who text NOT NULL,
  member_id uuid NOT NULL REFERENCES get_paid.members (id),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, who)
);
CREATE INDEX free_used_member ON get_paid.free_used (member_id);
INSERT INTO get_paid.free_used (scope, who, member_id)
  SELECT coalesce(o.group_id, o.id), w.who, m.id FROM get_paid.members m JOIN get_paid.offers o ON o.id = m.offer_id
    CROSS JOIN LATERAL (VALUES ('user:' || m.user_id::text), ('wallet:' || m.wallet)) w(who)
  WHERE o.kind = 'member' AND o.free_days > 0 AND NOT m.brought AND m.free_until > 0 AND w.who IS NOT NULL
    AND EXISTS (SELECT 1 FROM get_paid.payments p WHERE p.member_id = m.id AND p.signature IS NOT NULL)
  ORDER BY m.created_at ON CONFLICT DO NOTHING;
-- The amount that the open question to svc-money names. It stays while the price falls, because the same question again has to be the same.
ALTER TABLE get_paid.payments ADD COLUMN asked_units numeric(38, 0);
UPDATE get_paid.payments SET asked_units = units WHERE take_no IS NOT NULL;
