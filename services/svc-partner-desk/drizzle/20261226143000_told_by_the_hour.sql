-- What the leader is told of a member, as it stood when the service last kept it: once for each full hour, by the service itself and not when
-- somebody looks. Hyperliquid shows every approval with its second, so a list that moved in that second would name the wallet.
-- NULL: this member has not been told of yet.
ALTER TABLE partner_desk.members
  ADD COLUMN told_hour_ms bigint,
  ADD COLUMN told_here boolean NOT NULL DEFAULT false,
  ADD COLUMN told_signed boolean NOT NULL DEFAULT false;
