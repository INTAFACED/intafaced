-- The mark of the leader's post whose link this member opened: four letters or numbers that the leader's page makes. NULL: the bare link.
-- The leader reads how many came by each, renewed at each full hour like everything else about members.
ALTER TABLE partner_desk.members
  ADD COLUMN came_by text CHECK (came_by ~ '^[A-Za-z0-9]{4}$');
