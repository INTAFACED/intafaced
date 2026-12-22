-- Reverses 20261222110000_ticket_defaults_preferences.sql: ticket defaults are the account's own view record, so their rows
-- are dropped before the narrower check returns.
DELETE FROM "identity"."user_preferences" WHERE "namespace" = 'trade.desk.tickets';
ALTER TABLE "identity"."user_preferences" DROP CONSTRAINT IF EXISTS "user_preferences_namespace_check";
ALTER TABLE "identity"."user_preferences"
  ADD CONSTRAINT "user_preferences_namespace_check" CHECK ("namespace" IN ('trade.views', 'account.display', 'ui.view', 'home.tiles', 'trade.watchlists', 'trade.screens', 'protocol.token-watchlist', 'protocol.address-watches', 'trade.instant', 'trade.desk.layouts', 'charts.templates', 'trade.desk.settings', 'trade.favorites', 'social.settings'));
