/** All pages of the manual, in the order of the list. Loaded late: nobody downloads it with the desk. */
import type { Head } from '../base/manual.ts';
import type { Page } from './kinds.ts';
import ask from './pages/ask.ts';
import borrow from './pages/borrow.ts';
import buyACoin from './pages/buy-a-coin.ts';
import card from './pages/card.ts';
import chart from './pages/chart.ts';
import volume from './pages/volume.ts';
import close from './pages/close.ts';
import desk from './pages/desk.ts';
import drawing from './pages/drawing.ts';
import fees from './pages/fees.ts';
import find from './pages/find.ts';
import firstTrade from './pages/first-trade.ts';
import follow from './pages/follow.ts';
import help from './pages/help.ts';
import home from './pages/home.ts';
import leaders from './pages/leaders.ts';
import leverage from './pages/leverage.ts';
import money from './pages/money.ts';
import moveMoney from './pages/move-money.ts';
import orderTypes from './pages/order-types.ts';
import ownLimits from './pages/own-limits.ts';
import pay from './pages/pay.ts';
import payAShop from './pages/pay-a-shop.ts';
import payFromYourOwn from './pages/pay-from-your-own.ts';
import payYourself from './pages/pay-yourself.ts';
import phone from './pages/phone.ts';
import protectedMoney from './pages/protected.ts';
import readAMarket from './pages/read-a-market.ts';
import results from './pages/results.ts';
import savings from './pages/savings.ts';
import shareACard from './pages/share-a-card.ts';
import sell from './pages/sell.ts';
import settings from './pages/settings.ts';
import shareAndReplay from './pages/share-and-replay.ts';
import shopPass from './pages/shop-pass.ts';
import signIn from './pages/sign-in.ts';
import stop from './pages/stop.ts';
import testAnIdea from './pages/test-an-idea.ts';
import tryIt from './pages/try-it.ts';
import waitingOrder from './pages/waiting-order.ts';
import walkAway from './pages/walk-away.ts';
import wallets from './pages/wallets.ts';
import whatCanLeave from './pages/what-can-leave.ts';

export const PAGES: readonly Page[] = [
  firstTrade,
  tryIt,
  home,
  signIn,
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
  readAMarket,
  ask,
  chart,
  drawing,
  volume,
  testAnIdea,
  follow,
  desk,
  phone,
  settings,
  walkAway,
  ownLimits,
  protectedMoney,
  whatCanLeave,
  help,
  money,
  moveMoney,
  wallets,
  savings,
  borrow,
  pay,
  payFromYourOwn,
  payAShop,
  shopPass,
  card,
  shareACard,
  payYourself,
  sell,
  leaders,
];
export const pageOf = (id: string): Page | undefined => PAGES.find((one) => one.id === id);
/** Search draws no bold names. */
const bare = (text: string): string => text.replace(/\*\*|\u2060/g, '');
export const HEADS: readonly Head[] = PAGES.map(({ id, title, opens, asked, answers }) => ({
  id,
  title,
  opens,
  asked,
  answers: answers?.map((one) => ({ ...one, says: bare(one.says) })),
}));
