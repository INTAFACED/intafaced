-- Issuer facts and the instructions sent to the test partner. Spending stays at the partner.
CREATE TABLE bank.card_notices (
    seq bigserial PRIMARY KEY,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    event_id text UNIQUE NOT NULL,
    card_id uuid NOT NULL REFERENCES bank.cards(id),
    purchase text NOT NULL,
    body text NOT NULL,
    notice text NOT NULL,
    reason text,
    at_ms bigint NOT NULL,
    hold bigint NOT NULL CHECK (hold >= 0),
    capture bigint NOT NULL CHECK (capture >= 0),
    release bigint NOT NULL CHECK (release >= 0),
    refund bigint NOT NULL CHECK (refund >= 0),
    review bigint NOT NULL CHECK (review >= 0),
    held bigint NOT NULL CHECK (held >= 0),
    charged bigint NOT NULL CHECK (charged >= 0),
    returned bigint NOT NULL CHECK (returned BETWEEN 0 AND charged),
    excess bigint NOT NULL CHECK (excess >= 0),
    disputed bigint NOT NULL CHECK (disputed >= 0),
    deadline bigint NOT NULL,
    closed boolean NOT NULL,
    done boolean NOT NULL DEFAULT false
);
CREATE INDEX card_notices_purchase ON bank.card_notices(card_id,purchase,seq);
CREATE UNIQUE INDEX card_one_pending ON bank.card_notices(card_id) WHERE NOT done;
