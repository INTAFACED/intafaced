-- intafaced:destructive no data goes: the rule "one link per key" is replaced at the end by the same rule for the links of one person.
-- The id a person chose is theirs alone. `id` is made of it and of who chose it, so the same one of two people is two different ones.
ALTER TABLE personal_pay.payments ADD COLUMN given uuid;
ALTER TABLE personal_pay.bills ADD COLUMN given uuid;
ALTER TABLE personal_pay.repeats ADD COLUMN given uuid;
ALTER TABLE personal_pay.links ADD COLUMN given uuid;
UPDATE personal_pay.payments SET given = id WHERE bill_id IS NULL AND repeat_id IS NULL;
UPDATE personal_pay.bills SET given = id;
UPDATE personal_pay.repeats SET given = id;
UPDATE personal_pay.links SET given = id;
ALTER TABLE personal_pay.bills ALTER COLUMN given SET NOT NULL;
ALTER TABLE personal_pay.repeats ALTER COLUMN given SET NOT NULL;
ALTER TABLE personal_pay.links ALTER COLUMN given SET NOT NULL;
ALTER TABLE personal_pay.payments ADD UNIQUE (given, creator);
ALTER TABLE personal_pay.bills ADD UNIQUE (given, owner);
ALTER TABLE personal_pay.repeats ADD UNIQUE (given, owner);
ALTER TABLE personal_pay.links ADD UNIQUE (given, owner);
-- The number of a link is made of its sender too, so two people with one key are two links.
ALTER TABLE personal_pay.links DROP CONSTRAINT links_claim_key_key;
ALTER TABLE personal_pay.links ADD UNIQUE (owner, claim_key);
