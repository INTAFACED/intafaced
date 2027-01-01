-- A shop pays a supplier from its till. Only these stand in the till's own list, and nothing else that its owner paid.
ALTER TABLE personal_pay.payments ADD COLUMN supplier boolean NOT NULL DEFAULT false;
