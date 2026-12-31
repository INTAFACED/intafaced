-- Where other parts of the app pay from the same wallet, a payment goes out only once svc-money has said yes to it. What somebody signed is kept apart
-- until then: whatever sends, sends what stands in `signature`, and that is only ever something with a yes, or something nobody had to be asked about.

-- One number for everything that was signed in one go. It names the question, so the same question can be asked again until there is an answer. After a no
-- the signature is thrown away and the number with it: whoever signs again gets another one.
CREATE SEQUENCE personal_pay.takes;
ALTER TABLE personal_pay.payments
  ADD COLUMN asked_signature text,
  ADD COLUMN take_no bigint,
  ADD COLUMN is_signed boolean NOT NULL GENERATED ALWAYS AS (signature IS NOT NULL OR asked_signature IS NOT NULL) STORED,
  ADD CONSTRAINT payments_asked CHECK (asked_signature IS NULL OR (signature IS NULL AND take_no IS NOT NULL));
ALTER TABLE personal_pay.links
  ADD COLUMN asked_signature text,
  ADD COLUMN take_no bigint,
  ADD COLUMN is_signed boolean NOT NULL GENERATED ALWAYS AS (signature IS NOT NULL OR asked_signature IS NOT NULL) STORED,
  ADD CONSTRAINT links_asked CHECK (asked_signature IS NULL OR (signature IS NULL AND take_no IS NOT NULL));
CREATE INDEX payments_asked ON personal_pay.payments (take_no) WHERE asked_signature IS NOT NULL;
CREATE INDEX links_asked ON personal_pay.links (take_no) WHERE asked_signature IS NOT NULL;

-- From here on `promised_at` is when svc-money said yes, or was told. `dropped` isn't used any more: only what is signed is asked about, and that is never
-- dropped. An older copy that still runs while this one starts writes to it.

-- With a row in it, svc-money knows everything that was signed here, and the other parts of the app promise what is left. From that moment a signature gets in
-- only together with its yes, whichever copy of this service writes it down, also one that knows nothing of all this. To go back to paying without
-- svc-money, first end every other part of the app that pays from these wallets, and then take the row out by hand.
CREATE TABLE personal_pay.handed_over (
  once boolean PRIMARY KEY DEFAULT true CHECK (once),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION personal_pay.needs_a_yes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Whoever hands over waits for everybody who is writing a signature down, and they wait for whoever hands over.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('personal-pay:handed-over', 0));
  IF EXISTS (SELECT 1 FROM personal_pay.handed_over) THEN
    RAISE EXCEPTION 'personal_pay.needs_a_yes' USING ERRCODE = 'PP001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payments_need_a_yes BEFORE UPDATE OF signature ON personal_pay.payments
  FOR EACH ROW WHEN (OLD.signature IS NULL AND NEW.signature IS NOT NULL AND NEW.promised_at IS NULL) EXECUTE FUNCTION personal_pay.needs_a_yes();
CREATE TRIGGER links_need_a_yes BEFORE UPDATE OF signature ON personal_pay.links
  FOR EACH ROW WHEN (OLD.signature IS NULL AND NEW.signature IS NOT NULL AND NEW.promised_at IS NULL) EXECUTE FUNCTION personal_pay.needs_a_yes();
