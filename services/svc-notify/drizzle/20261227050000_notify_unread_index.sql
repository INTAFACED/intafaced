-- svc-notify · the unread count reads only what is unread (src/store.ts, unreadCount), not the person's whole inbox

CREATE INDEX IF NOT EXISTS notifications_user_unread_idx
  ON notify.notifications (user_id)
  WHERE read_at IS NULL AND NOT inbox_hidden;
