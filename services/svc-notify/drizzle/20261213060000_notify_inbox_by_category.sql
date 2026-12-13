-- svc-notify · the inbox follows the category table too (#15402)
-- Reversal: 20261213060000_notify_inbox_by_category.down.sql
--
-- A person may switch a category off for the inbox, Security excepted (held in code). An update in a category switched
-- off for the inbox is still stored, so its email or phone delivery and its delivery record keep their row, but it is
-- marked inbox_hidden and the inbox list and unread count leave it out.

ALTER TABLE notify.notifications ADD COLUMN IF NOT EXISTS inbox_hidden boolean NOT NULL DEFAULT false;

ALTER TABLE notify.category_prefs DROP CONSTRAINT IF EXISTS category_prefs_channel_ck;
ALTER TABLE notify.category_prefs
  ADD CONSTRAINT category_prefs_channel_ck CHECK (channel IN ('email', 'push', 'sms', 'in_app'));
