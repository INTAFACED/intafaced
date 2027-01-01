/** All pages of the manual, in the order of the list. Loaded late: nobody downloads it with the desk. */
import type { Head } from '../base/manual.ts';
import type { Page } from './kinds.ts';
import chart from './pages/chart.ts';
import close from './pages/close.ts';
import desk from './pages/desk.ts';
import fees from './pages/fees.ts';
import find from './pages/find.ts';
import firstTrade from './pages/first-trade.ts';
import leverage from './pages/leverage.ts';
import money from './pages/money.ts';
import orderTypes from './pages/order-types.ts';
import pay from './pages/pay.ts';
import protectedMoney from './pages/protected.ts';
import stop from './pages/stop.ts';
import walkAway from './pages/walk-away.ts';

export const PAGES: readonly Page[] = [
  firstTrade,
  orderTypes,
  stop,
  leverage,
  close,
  fees,
  find,
  chart,
  desk,
  walkAway,
  protectedMoney,
  money,
  pay,
];
export const pageOf = (id: string): Page | undefined => PAGES.find((one) => one.id === id);
export const HEADS: readonly Head[] = PAGES.map(({ id, title, opens, asked }) => ({ id, title, opens, asked }));
