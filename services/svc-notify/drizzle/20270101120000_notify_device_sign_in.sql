-- svc-notify · a device hears for the sign-in it is in, and ends with it
--
-- `sign_in` is the sign-in (the family of its sessions) of the browser that asked. Before anything is sent, svc-identity says which ones are still live.
-- A device that stands here already names none. It hears again as soon as the app is opened on it, which says which one it is in (`notify.keepDevice`).

ALTER TABLE "notify"."push_devices" ADD COLUMN IF NOT EXISTS "sign_in" text;
ALTER TABLE "notify"."channel_targets" ADD COLUMN IF NOT EXISTS "sign_in" text;
