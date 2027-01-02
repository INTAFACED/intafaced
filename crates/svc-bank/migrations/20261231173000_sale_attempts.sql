-- This is the bank's outbox. The shop and both people use Get paid's receipt.
CREATE TABLE bank.sale_attempts (
    id uuid PRIMARY KEY, code text NOT NULL, buyer text NOT NULL,
    card uuid NOT NULL REFERENCES bank.cards(id), minor bigint NOT NULL CHECK (minor BETWEEN 1 AND 999999999999),
    seller text, payment text, give_back uuid NOT NULL UNIQUE,
    stage text NOT NULL CHECK (stage IN ('claim','waiting','pay','decline','paid','declined','reserve','return','refunded')),
    next_try timestamptz DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (code,buyer,card)
);
CREATE INDEX sale_attempts_due ON bank.sale_attempts(next_try) WHERE next_try IS NOT NULL;
