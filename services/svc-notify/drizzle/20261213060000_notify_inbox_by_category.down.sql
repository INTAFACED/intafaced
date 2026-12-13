-- Reversal of 20261213060000_notify_inbox_by_category.sql. The inbox choices go (each category is on again for the inbox,
-- as before) and every update that was kept out of the inbox shows in it again. No money or delivery record is touched.
-- Run again once reversed, it does nothing.

DELETE FROM notify.category_prefs WHERE channel = 'in_app';
ALTER TABLE notify.category_prefs DROP CONSTRAINT IF EXISTS category_prefs_channel_ck;
ALTER TABLE notify.category_prefs
  ADD CONSTRAINT category_prefs_channel_ck CHECK (channel IN ('email', 'push', 'sms'));

ALTER TABLE notify.notifications DROP COLUMN IF EXISTS inbox_hidden;
