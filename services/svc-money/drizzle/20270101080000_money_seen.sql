-- Whether the newest block shows that its number is taken. The network can still take that block back, so it goes on counting, and nobody is told any more
-- that it can still go.
ALTER TABLE money.sends ADD COLUMN seen boolean NOT NULL DEFAULT false;
ALTER TABLE money.signatures ADD COLUMN seen boolean NOT NULL DEFAULT false;
