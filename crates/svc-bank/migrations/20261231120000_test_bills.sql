CREATE TABLE bank.test_bills (
    id uuid PRIMARY KEY,
    owner_id text NOT NULL,
    shop text NOT NULL CHECK (length(shop) BETWEEN 1 AND 64),
    category text NOT NULL CHECK (category ~ '^[0-9]{4}$'),
    minor bigint NOT NULL CHECK (minor BETWEEN 1 AND 999999999999),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes',
    payer_id text,
    card_id uuid REFERENCES bank.cards(id),
    CHECK ((payer_id IS NULL) = (card_id IS NULL))
);
