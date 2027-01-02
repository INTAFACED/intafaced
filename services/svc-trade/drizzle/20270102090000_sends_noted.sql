-- Whether whoever signed an order here also writes `goes_out_at` right before it leaves. Only then a blank `goes_out_at` proves that nothing of it
-- ever went out, and a person hears that at once when trading died in between (`neverLeft`, src/venue/user-venue-door.ts).
-- Blank: an older version signed it, and then nobody can tell.
ALTER TABLE trade.user_venue_actions ADD COLUMN IF NOT EXISTS sends_noted boolean;
