-- A payment that lies there because the network's fee rose can be sent again in its own place, with a higher fee. `before_tx`: the one whose place the last
-- one takes. Until the network shows the new one, a crash in between is settled by it. `hurried_at`: when whoever pays asked for it, until it is done.
ALTER TABLE personal_pay.payments ADD COLUMN before_tx text, ADD COLUMN hurried_at timestamptz;
ALTER TABLE personal_pay.links ADD COLUMN before_tx text;
