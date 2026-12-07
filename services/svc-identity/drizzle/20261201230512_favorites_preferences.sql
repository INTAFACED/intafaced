-- Preferences gain one namespace: trade.favorites (the markets a person starred), so every device shows the same stars
-- and only that account can read them (intafaced#12318).
-- Reversal: 20261201230512_favorites_preferences.down.sql

ALTER TABLE "identity"."user_preferences" DROP CONSTRAINT IF EXISTS "user_preferences_namespace_check";
ALTER TABLE "identity"."user_preferences"
  ADD CONSTRAINT "user_preferences_namespace_check" CHECK ("namespace" IN ('trade.views', 'account.display', 'ui.view', 'home.tiles', 'trade.watchlists', 'trade.screens', 'protocol.token-watchlist', 'protocol.address-watches', 'trade.instant', 'trade.desk.layouts', 'charts.templates', 'trade.desk.settings', 'trade.favorites'));
