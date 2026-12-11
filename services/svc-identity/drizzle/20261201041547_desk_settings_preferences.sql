-- Preferences gain one namespace: trade.desk.settings (the account's desk settings: order defaults per market kind and the
-- desk's chart settings), so the desk opens the same way on every device and only that account can read it.
-- Reversal: 20261201041547_desk_settings_preferences.down.sql

ALTER TABLE "identity"."user_preferences" DROP CONSTRAINT IF EXISTS "user_preferences_namespace_check";
ALTER TABLE "identity"."user_preferences"
  ADD CONSTRAINT "user_preferences_namespace_check" CHECK ("namespace" IN ('trade.views', 'account.display', 'ui.view', 'home.tiles', 'trade.watchlists', 'trade.screens', 'protocol.token-watchlist', 'protocol.address-watches', 'trade.instant', 'trade.desk.layouts', 'charts.templates', 'trade.desk.settings'));
