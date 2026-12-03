-- Forward commit-order serialization for pay.merchant_permission_events (#4537).
-- Preserves all historical seq values without modifying existing rows.
-- Reversal: 20261203055412_pay_merchant_permission_commit_order.down.sql

SELECT setval(
  pg_get_serial_sequence('pay.merchant_permission_events', 'seq'),
  GREATEST(COALESCE((SELECT MAX("seq") FROM "pay"."merchant_permission_events"), 0), 1),
  EXISTS (SELECT 1 FROM "pay"."merchant_permission_events")
);

ALTER TABLE "pay"."merchant_permission_events"
  ALTER COLUMN "seq" SET DEFAULT 0;

CREATE OR REPLACE FUNCTION "pay"."merchant_permission_events_commit_order"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  seq_name text := pg_get_serial_sequence(format('%I.%I', TG_TABLE_SCHEMA, TG_TABLE_NAME), 'seq');
  max_seq bigint;
  next_seq bigint;
BEGIN
  PERFORM 1
    FROM "pay"."merchants"
   WHERE "id" = NEW."subject_merchant_id"
     FOR UPDATE;

  SELECT MAX("seq")
    INTO max_seq
    FROM "pay"."merchant_permission_events";

  next_seq := nextval(seq_name);
  IF max_seq IS NOT NULL AND next_seq <= max_seq THEN
    PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_SCHEMA || '.merchant_permission_events.seq_bump'));
    SELECT MAX("seq")
      INTO max_seq
      FROM "pay"."merchant_permission_events";
    next_seq := nextval(seq_name);
    IF max_seq IS NOT NULL AND next_seq <= max_seq THEN
      next_seq := setval(seq_name, max_seq + 1, true);
    END IF;
  END IF;

  IF next_seq <= 0 THEN
    RAISE EXCEPTION 'merchant_permission_events_commit_order: sequence must be positive'
      USING ERRCODE = '23514';
  END IF;

  NEW."seq" := next_seq;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "merchant_permission_events_commit_order_trg" ON "pay"."merchant_permission_events";
CREATE TRIGGER "merchant_permission_events_commit_order_trg"
  BEFORE INSERT ON "pay"."merchant_permission_events"
  FOR EACH ROW EXECUTE FUNCTION "pay"."merchant_permission_events_commit_order"();
