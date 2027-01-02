-- A short-lived outbox of owner-signed instructions. The contract alone owns the card.
CREATE TABLE personal_pay.card_changes (
  guard text NOT NULL,
  owner text NOT NULL,
  user_id uuid NOT NULL,
  version bigint NOT NULL CHECK (version >= 0),
  deadline bigint NOT NULL,
  frozen boolean NOT NULL,
  instruction text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  sent_tx text,
  before_tx text,
  PRIMARY KEY (guard, owner)
);
CREATE INDEX card_changes_due ON personal_pay.card_changes (guard, sent_at NULLS FIRST);
