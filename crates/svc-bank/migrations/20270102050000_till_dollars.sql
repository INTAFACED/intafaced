-- intafaced:destructive a check is replaced by a stricter one that also knows shops in dollars, and no data goes
-- The same till in dollars. A shop that is paid in dollars is a shop of its own, `usd:` and its owner's number, with its own cashiers, drawer and days. Its
-- `minor` is cents. What guests pay lies in the owner's wallet, and svc-get-paid says what came and what went back.
-- It has a name and no national number.
ALTER TABLE bank.till_shops
  DROP CONSTRAINT till_shops_check,
  ADD CONSTRAINT till_shops_named CHECK (
    (name IS NULL) = (city IS NULL)
    AND CASE WHEN starts_with(user_id, 'usd:') THEN number IS NULL ELSE (name IS NULL) = (number IS NULL) END
  );
CREATE TABLE bank.till_backs (
  user_id text NOT NULL,
  id uuid NOT NULL,
  sale uuid NOT NULL,
  minor bigint NOT NULL CHECK (minor > 0),
  made_ms bigint NOT NULL,
  gave_ms bigint,
  day integer,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, sale) REFERENCES bank.till_sales(user_id, id),
  FOREIGN KEY (user_id, day) REFERENCES bank.till_days(user_id, no),
  CHECK (starts_with(user_id, 'usd:')),
  CHECK (day IS NULL OR gave_ms IS NOT NULL)
);
CREATE INDEX till_backs_open ON bank.till_backs(user_id) WHERE day IS NULL;
COMMENT ON TABLE bank.till_backs IS 'dollars that a shop sent back from its own wallet, as svc-get-paid saw them';
COMMENT ON COLUMN bank.till_backs.gave_ms IS 'null: seen on the network, and it could still be taken back';

CREATE VIEW bank.till_refunds AS
  SELECT user_id, id, sale, ref, minor, made_ms, refused_ms, gave_ms, new_guest, day FROM bank.shop_refunds
  UNION ALL
  SELECT user_id, id, sale, id, minor, made_ms, NULL, gave_ms, false, day FROM bank.till_backs;
COMMENT ON VIEW bank.till_refunds IS 'what went back to the guests of a shop, in rupiah or in dollars. Only read from here';
