-- Preferences gain one namespace: trade.desk.tickets (a person's own default order type, default size and size keys for
-- each kind of market), kept apart from trade.desk.settings so an app from before it still reads every saved setting.
-- Reversal: 20261222110000_ticket_defaults_preferences.down.sql

ALTER TABLE "identity"."user_preferences" DROP CONSTRAINT IF EXISTS "user_preferences_namespace_check";
ALTER TABLE "identity"."user_preferences"
  ADD CONSTRAINT "user_preferences_namespace_check" CHECK ("namespace" IN ('trade.views', 'account.display', 'ui.view', 'home.tiles', 'trade.watchlists', 'trade.screens', 'protocol.token-watchlist', 'protocol.address-watches', 'trade.instant', 'trade.desk.layouts', 'charts.templates', 'trade.desk.settings', 'trade.favorites', 'social.settings', 'trade.desk.tickets'));
