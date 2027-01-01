-- svc-notify · every device somebody said yes on hears, and not only the last one
--
-- `channel_targets` holds one address per person and way, so a yes on the laptop silenced the phone. A confirmed device now stands here, one row each,
-- and goes by itself: switched off there, signed out there, or gone at its push service. Of push, `channel_targets` keeps the address that was asked last.
-- `device` is the endpoint of the browser's subscription: the same device with new keys is still the same one.

CREATE TABLE IF NOT EXISTS "notify"."push_devices" (
  "user_id" text NOT NULL,
  "device" text NOT NULL,
  "address" text NOT NULL,
  "locale" text NOT NULL,
  "confirmed_at" timestamptz NOT NULL,
  PRIMARY KEY ("user_id", "device")
);
CREATE INDEX IF NOT EXISTS "push_devices_device_idx" ON "notify"."push_devices" ("device");

INSERT INTO "notify"."push_devices" ("user_id", "device", "address", "locale", "confirmed_at")
SELECT "user_id"::text, COALESCE(substring("address" from '"endpoint"\s*:\s*"([^"]+)"'), "address"), "address", "locale", "verified_at"
  FROM "notify"."channel_targets"
 WHERE "channel" = 'push' AND "verified_at" IS NOT NULL
ON CONFLICT DO NOTHING;
