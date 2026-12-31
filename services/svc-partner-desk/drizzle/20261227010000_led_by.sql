-- The name or handle that the leader's members know them by, as the leader wrote it. Nobody has checked it, and the invitation says so.
-- NULL: they gave none, and the invitation shows their whole address instead.
ALTER TABLE partner_desk.desks
  ADD COLUMN led_by text CHECK (char_length(led_by) BETWEEN 1 AND 40);
