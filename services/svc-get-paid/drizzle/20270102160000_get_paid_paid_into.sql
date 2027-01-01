-- Where somebody is paid when it isn't the wallet that the app gave them: a wallet of their own, which has signed that it is to be paid. Null: that one.
ALTER TABLE get_paid.people ADD COLUMN paid_into text CHECK (paid_into ~ '^0x[0-9a-f]{40}$');
-- Since when its seller is paid into another wallet than this link names. Nobody new pays it, so that no money goes to the old one unsaid.
ALTER TABLE get_paid.offers ADD COLUMN moved_at timestamptz;
