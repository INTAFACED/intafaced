-- intafaced:destructive The one check that is replaced allows two more ends and nothing less.
-- A shop paid with dollars that go straight from the guest's own wallet to the partner. Nothing of it is ever ours. Two ends are new: the dollars are on their
-- way back, and what the shop should have had lies with the partner in the guest's name.
ALTER TABLE bank.bank_orders DROP CONSTRAINT bank_orders_stage_check;
ALTER TABLE bank.bank_orders ADD CONSTRAINT bank_orders_stage_check CHECK (stage IN ('waiting','reserved','cancelling','cancelled','submitting','accepted','on_way','arrived','stopped','returned','review','returning','kept'));
-- Whoever is paid has nothing of it, by the partner's own word. So the bill is open again, and it counts nowhere as paid.
CREATE FUNCTION bank.never_paid(stage text) RETURNS boolean LANGUAGE sql IMMUTABLE AS
  $$ SELECT stage IN ('cancelled','returned','stopped','returning','kept') $$;
ALTER TABLE bank.shop_payments
  ADD COLUMN straight boolean NOT NULL DEFAULT false,
  ADD COLUMN back_by_ms bigint,
  ADD COLUMN taken_ms bigint,
  ADD COLUMN came_ms bigint;
COMMENT ON COLUMN bank.shop_payments.straight IS 'its dollars went to an address that the partner gave for this payment alone, and never to us';
COMMENT ON COLUMN bank.shop_payments.back_by_ms IS 'until when the partner says that they are back in the wallet';
COMMENT ON COLUMN bank.shop_payments.taken_ms IS 'when the partner said that the shop doesn''t get it';
COMMENT ON COLUMN bank.shop_payments.came_ms IS 'when the partner said that it had sent them back. That they are there, only the network says';
-- Whom the partner knows. It gives each guest a number when it has checked who they are, and nothing else about them stands here.
CREATE TABLE bank.partner_guests (
  user_id text PRIMARY KEY,
  guest text NOT NULL CHECK (guest ~ '^[A-Za-z0-9_-]{1,64}$'),
  since_ms bigint NOT NULL
);
