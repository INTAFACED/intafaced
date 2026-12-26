-- Preferences gain one namespace: money.safe (a person's unified safe-money figure, upcoming bills, and line dismissals),
-- synced across devices and readable by authorized server-side safety checks (project-state#5690).

ALTER TABLE "identity"."user_preferences" DROP CONSTRAINT IF EXISTS "user_preferences_namespace_check";
ALTER TABLE "identity"."user_preferences"
  ADD CONSTRAINT "user_preferences_namespace_check" CHECK ("namespace" IN ('trade.views', 'account.display', 'ui.view', 'home.tiles', 'trade.watchlists', 'trade.screens', 'protocol.token-watchlist', 'protocol.address-watches', 'trade.instant', 'trade.desk.layouts', 'charts.templates', 'trade.desk.settings', 'trade.favorites', 'social.settings', 'trade.desk.tickets', 'trade.instant.perpetual', 'money.safe'));
