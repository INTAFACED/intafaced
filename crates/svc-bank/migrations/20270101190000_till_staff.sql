-- Who works at a shop's till. Each has a link of their own, which is their number here, and a PIN that only they and the owner know.
CREATE TABLE bank.till_staff (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES bank.till_shops(user_id),
  name text NOT NULL,
  salt bytea NOT NULL,
  pin bytea NOT NULL,
  tries integer NOT NULL DEFAULT 0,
  locked_ms bigint NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  made_ms bigint NOT NULL
);
CREATE INDEX till_staff_shop ON bank.till_staff(user_id, made_ms);
-- They work from an account of their own, in the one session that gave the PIN.
CREATE TABLE bank.till_shifts (
  user_id text NOT NULL,
  session text NOT NULL,
  staff uuid NOT NULL REFERENCES bank.till_staff(id),
  ends_ms bigint NOT NULL,
  PRIMARY KEY (user_id, session)
);
CREATE INDEX till_shifts_staff ON bank.till_shifts(staff);
CREATE TABLE bank.till_wrong_pins (
  user_id text NOT NULL,
  at_ms bigint NOT NULL
);
CREATE INDEX till_wrong_pins_user ON bank.till_wrong_pins(user_id, at_ms);
ALTER TABLE bank.till_sales ADD COLUMN staff uuid REFERENCES bank.till_staff(id);
COMMENT ON COLUMN bank.till_sales.staff IS 'null: the owner took it';
COMMENT ON COLUMN bank.till_shifts.session IS 'a hash of the session, never the session itself';
