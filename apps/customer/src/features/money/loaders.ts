/**
 * The money feature's on-demand parts. They live here, not in the feature's entry (index.ts), so the entry stays pure
 * re-exports: a page that calls one of these never runs the entry, and with it every screen the entry names.
 */

/** Activity's Orders tab, loaded on use: it carries the desk's venue kit, which no other importer of this entry needs. */
export const loadOrdersPanel = () => import('./screen/TradeTabs').then((module) => module.OrdersPanel);
