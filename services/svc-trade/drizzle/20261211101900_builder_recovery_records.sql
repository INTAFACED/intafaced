-- trade.builder_recovery_records (J-ops-console-28 #4)
-- Reversal: 20261211101900_builder_recovery_records.down.sql
--
-- How our builder address is recovered if the founder's passkey is lost, and when that recovery was last tested: the
-- console's own record, kept by svc-trade beside the builder address it owns (src/builder-fee/builder-recovery.ts). One
-- row per change, never updated: the newest row for an address is the recovery in force; a 'withdrawn' row (or none)
-- reads "No recovery recorded". `request_key` is the business key of the change, so a retried write adds nothing.
-- Nothing here is money or a key.

CREATE TABLE IF NOT EXISTS trade.builder_recovery_records (
  id              bigserial PRIMARY KEY,
  builder         text NOT NULL,
  kind            text NOT NULL,
  method          text,
  last_tested_at  timestamptz,
  recorded_by     text NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  request_key     text NOT NULL,
  CONSTRAINT builder_recovery_records_kind_ck CHECK (kind IN ('recorded', 'withdrawn')),
  CONSTRAINT builder_recovery_records_fields_ck CHECK (
    (kind = 'recorded' AND method IS NOT NULL AND last_tested_at IS NOT NULL)
    OR (kind = 'withdrawn' AND method IS NULL AND last_tested_at IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS builder_recovery_records_request_key_uq ON trade.builder_recovery_records (request_key);
CREATE INDEX IF NOT EXISTS builder_recovery_records_builder_idx ON trade.builder_recovery_records (builder, id DESC);
