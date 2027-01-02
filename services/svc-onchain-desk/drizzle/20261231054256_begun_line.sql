-- Whoever goes on with an order has a new one in its place, and may go on with that one too. All those that came before it, the oldest first: any of them may
-- still have been in front of a wallet when it was put away, and the network can take it afterwards.
ALTER TABLE onchain_desk.begun ADD COLUMN came_from text[] NOT NULL DEFAULT '{}';
