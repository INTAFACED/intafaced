-- svc-identity · staff account freezes (J-ops-console-04 #1, OPS-accounts-desk-02)
-- Reversal: 20261129160507_staff_account_freezes.down.sql
--
-- One row per identity freeze a founder made on the console's Account controls, keyed by that control's audit id and
-- written in the same transaction that froze the account and revoked its sessions and API keys. The relay announces
-- each row on the bus (`staffAccountFrozen`), so every service that keeps a permission for an agent to act for the
-- customer revokes it and stops their scheduled agent orders. The row holds no amount. It refuses delete, and an update
-- other than the relay's one `published_at` stamp.

CREATE TABLE IF NOT EXISTS "identity"."staff_account_freezes" (
  "id" uuid PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "identity"."users" ("id") ON DELETE CASCADE,
  "recorded_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
  "published_at" timestamptz
);
CREATE INDEX IF NOT EXISTS "staff_account_freezes_unpublished_idx"
  ON "identity"."staff_account_freezes" ("recorded_at") WHERE "published_at" IS NULL;

CREATE OR REPLACE FUNCTION "identity"."staff_account_freezes_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A cascade from removing the user row is the account's erasure, not an edit of the record.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  -- The relay stamps published_at once; nothing else on the row ever changes.
  IF TG_OP = 'UPDATE' AND OLD."published_at" IS NULL AND NEW."published_at" IS NOT NULL
     AND (NEW."id", NEW."user_id", NEW."recorded_at") IS NOT DISTINCT FROM (OLD."id", OLD."user_id", OLD."recorded_at") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'identity.staff_account_freezes is append-only';
END
$$;
DROP TRIGGER IF EXISTS "staff_account_freezes_append_only" ON "identity"."staff_account_freezes";
CREATE TRIGGER "staff_account_freezes_append_only" BEFORE UPDATE OR DELETE ON "identity"."staff_account_freezes"
  FOR EACH ROW EXECUTE FUNCTION "identity"."staff_account_freezes_append_only"();
