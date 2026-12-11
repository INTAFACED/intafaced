/**
 * The trade feature's on-demand parts. They live here, not in the feature's entry (index.ts), so the entry stays pure
 * re-exports: a page that calls one of these never runs the entry, and with it every screen the entry names.
 */

/** The trading account's move-money sheet, which the desk's Account panel opens; loaded when it first opens. */
export const loadTradingAccountSheet = () => import('./account/TradingAccountSheet');
/** The vendored chart library, loaded on demand: a page that draws a chart reads it when it draws one. */
export const loadChartLibrary = () => import('./vendor/lightweight-charts.standalone.production.js');
/** The markets screen, loaded when a page first shows it. */
export const loadMarketsScreen = () => import('./screen/markets');
