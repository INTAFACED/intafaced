-- Preferences gain one namespace: social.settings (whether a person has joined Social and keeps their social profile
-- private), so the desk's Social widget and the settings' Social pages read the same choice on every device (intafaced issue 14388).
-- Reversal: 20261207053417_social_settings_preferences.down.sql

ALTER TABLE "identity"."user_preferences" DROP CONSTRAINT IF EXISTS "user_preferences_namespace_check";
ALTER TABLE "identity"."user_preferences"
  ADD CONSTRAINT "user_preferences_namespace_check" CHECK ("namespace" IN ('trade.views', 'account.display', 'ui.view', 'home.tiles', 'trade.watchlists', 'trade.screens', 'protocol.token-watchlist', 'protocol.address-watches', 'trade.instant', 'trade.desk.layouts', 'charts.templates', 'trade.desk.settings', 'trade.favorites', 'social.settings'));
