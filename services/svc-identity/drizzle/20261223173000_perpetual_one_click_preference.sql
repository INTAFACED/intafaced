-- Preferences gain one namespace: trade.instant.perpetual (a person's own switch for one-click trading on perpetuals), kept
-- apart from trade.instant, so the spot switch never turns it on.

ALTER TABLE "identity"."user_preferences" DROP CONSTRAINT IF EXISTS "user_preferences_namespace_check";
ALTER TABLE "identity"."user_preferences"
  ADD CONSTRAINT "user_preferences_namespace_check" CHECK ("namespace" IN ('trade.views', 'account.display', 'ui.view', 'home.tiles', 'trade.watchlists', 'trade.screens', 'protocol.token-watchlist', 'protocol.address-watches', 'trade.instant', 'trade.desk.layouts', 'charts.templates', 'trade.desk.settings', 'trade.favorites', 'social.settings', 'trade.desk.tickets', 'trade.instant.perpetual'));
