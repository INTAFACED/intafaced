-- When the chat last said that they were in. Whoever came into it after that had left in between, and nobody has put them out.
ALTER TABLE get_paid.members ADD COLUMN seen_in_at timestamptz;
