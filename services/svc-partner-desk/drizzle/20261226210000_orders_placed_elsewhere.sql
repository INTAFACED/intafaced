-- intafaced:destructive no data goes: the rule "one order per nonce" is replaced below by the same rule for this service's own orders.
-- An order that carried a desk's split and went out from INTAFACED's own desk. This service only follows it at the exchange: it has no signed
-- bytes of it, and it never gets into a state from which anything is sent.
ALTER TABLE partner_desk.order_intents
  ADD COLUMN placed_elsewhere boolean NOT NULL DEFAULT false,
  -- The fee that was signed, where it is not the one of the split. NULL: it is.
  ADD COLUMN fee_tenths_bp integer CHECK (fee_tenths_bp BETWEEN 1 AND 100),
  ADD CONSTRAINT order_intents_elsewhere_never_sent
    CHECK (NOT placed_elsewhere OR (signed_body IS NULL AND state NOT IN ('prepared', 'signed', 'sent')));

-- One signed action can hold several orders there, and they share its nonce.
ALTER TABLE partner_desk.order_intents DROP CONSTRAINT order_intents_account_nonce_key;
CREATE UNIQUE INDEX order_intents_own_nonce ON partner_desk.order_intents (account, nonce) WHERE NOT placed_elsewhere;

CREATE FUNCTION partner_desk.order_origin_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.placed_elsewhere, OLD.fee_tenths_bp) IS DISTINCT FROM (NEW.placed_elsewhere, NEW.fee_tenths_bp)
  THEN RAISE EXCEPTION 'order_intents: where an order came from, and its fee, are never changed'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_intents_origin_guard BEFORE UPDATE ON partner_desk.order_intents
  FOR EACH ROW EXECUTE FUNCTION partner_desk.order_origin_guard();
