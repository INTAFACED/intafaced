-- Where somebody is paid when it isn't the wallet that the app gave them: a wallet of their own, which has signed that it is to be paid. Null: that one.
ALTER TABLE get_paid.people ADD COLUMN paid_into text CHECK (paid_into ~ '^0x[0-9a-f]{40}$');
-- Every wallet of their own that has signed for it, also one they have left: what was paid into it goes back from it.
CREATE TABLE get_paid.own_wallets (
  user_id uuid NOT NULL,
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  signed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, wallet)
);
-- Since when its seller is paid into another wallet than this link names. Nobody new pays it, so that no money goes to the old one unsaid.
ALTER TABLE get_paid.offers ADD COLUMN moved_at timestamptz;
