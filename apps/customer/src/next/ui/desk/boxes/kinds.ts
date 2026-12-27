/**
 * Every kind of box as the layout knows it: its name, whether it shows one market, the smallest it still works at and the size it likes. Without React,
 * because the desk's frame stands by the same sums before the app is here (`next/frame/`).
 */
import { type Kinds, metaOf } from './desks';

const kind = (name: string, market: boolean, w: number, h: number, width: number, height: number) => ({
  name,
  market,
  least: { w, h },
  likes: { w: width, h: height },
});
/** The trading layout also uses a single book/tape and positions/orders stack at laptop widths. */
export const KINDS = {
  chart: kind('Chart', true, 260, 160, 850, 550),
  book: kind('Order book', true, 195, 135, 230, 550),
  trades: kind('Trades', true, 185, 90, 220, 550),
  ticket: kind('Order', true, 254, 190, 282, 840),
  watchlist: kind('Watchlist', false, 196, 105, 226, 380),
  account: kind('Trading', false, 170, 130, 226, 183),
  positions: kind('Positions', false, 300, 98, 1100, 236),
  orders: kind('Open orders', false, 280, 98, 780, 236),
  history: kind('History', false, 240, 90, 560, 236),
  funding: kind('Funding', false, 240, 90, 490, 236),
  strip: kind('Market bar', true, 300, 46, 900, 46),
};
export type Kind = keyof typeof KINDS;
export const kinds: Kinds = new Map(Object.entries(KINDS).map(([kind, of]) => [kind, metaOf({ kind, ...of })]));
