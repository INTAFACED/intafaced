import type { Part } from '../parts';
import * as views from './Views';
import { chartPart } from '../chart';

function panel(kind: keyof typeof views, name: string, market: boolean, w: number, h: number, width: number, height: number): Part {
  return { kind, name, market, least: { w, h }, likes: { w: width, h: height }, first: {}, view: views[kind] };
}

/** The trading layout also uses a single book/tape and positions/orders stack at laptop widths. */
export const parts: Part[] = [
  chartPart,
  panel('book', 'Order book', true, 195, 135, 230, 550),
  panel('trades', 'Trades', true, 185, 90, 220, 550),
  panel('ticket', 'Order', true, 254, 190, 282, 840),
  panel('watchlist', 'Watchlist', false, 196, 105, 226, 380),
  panel('account', 'Trading', false, 170, 130, 226, 183),
  panel('positions', 'Positions', false, 300, 98, 1100, 236),
  panel('orders', 'Open orders', false, 280, 98, 780, 236),
  panel('history', 'History', false, 240, 90, 560, 236),
  panel('funding', 'Funding', false, 240, 90, 490, 236),
];
export default parts;
