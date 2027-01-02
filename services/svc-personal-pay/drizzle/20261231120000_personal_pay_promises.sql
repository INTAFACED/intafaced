-- What is paid from here is promised where the other parts of the app that pay from the same wallet promise theirs (services/svc-money).

-- Asked there, before the signature was written down. Empty with a signature: it was signed before anybody was asked, and is told there afterwards.
ALTER TABLE personal_pay.payments ADD COLUMN promised_at timestamptz;
ALTER TABLE personal_pay.links ADD COLUMN promised_at timestamptz;

-- Asked there, and dropped before anybody signed it. It is told there until it is known to have been heard.
CREATE TABLE personal_pay.dropped (
  key text PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now()
);
