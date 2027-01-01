/** All pages of the manual, in the order of the list. Loaded late: nobody downloads it with the desk. */
import type { Head } from '../base/manual.ts';
import type { Page } from './kinds.ts';
import ask from './pages/ask.ts';
import borrow from './pages/borrow.ts';
import buyACoin from './pages/buy-a-coin.ts';
import chart from './pages/chart.ts';
import close from './pages/close.ts';
import desk from './pages/desk.ts';
import fees from './pages/fees.ts';
import find from './pages/find.ts';
import firstTrade from './pages/first-trade.ts';
import follow from './pages/follow.ts';
import leverage from './pages/leverage.ts';
import money from './pages/money.ts';
import moveMoney from './pages/move-money.ts';
import orderTypes from './pages/order-types.ts';
import ownLimits from './pages/own-limits.ts';
import pay from './pages/pay.ts';
import protectedMoney from './pages/protected.ts';
import results from './pages/results.ts';
import shareAndReplay from './pages/share-and-replay.ts';
import shopPass from './pages/shop-pass.ts';
import stop from './pages/stop.ts';
import testAnIdea from './pages/test-an-idea.ts';
import waitingOrder from './pages/waiting-order.ts';
import walkAway from './pages/walk-away.ts';
import wallets from './pages/wallets.ts';

export const PAGES: readonly Page[] = [
  firstTrade,
  buyACoin,
  orderTypes,
  stop,
  waitingOrder,
  leverage,
  close,
  fees,
  results,
  shareAndReplay,
  find,
  ask,
  chart,
  testAnIdea,
  follow,
  desk,
  walkAway,
  ownLimits,
  protectedMoney,
  money,
  moveMoney,
  wallets,
  borrow,
  pay,
  shopPass,
];
export const pageOf = (id: string): Page | undefined => PAGES.find((one) => one.id === id);
export const HEADS: readonly Head[] = PAGES.map(({ id, title, opens, asked }) => ({ id, title, opens, asked }));
