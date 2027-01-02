-- What is certain of a trader before the prices of that time are read: somebody waits minutes for the rest.
ALTER TABLE follow.looks ADD COLUMN so_far jsonb;
