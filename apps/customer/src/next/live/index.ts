import { forReview, overTime, piecesNow } from './orders/over-time';
import { spreads } from './orders/spreads';
/**
 * INTAFACED's own services behind the plug: the screens' one contract, filled with what the services answer. Each question about
 * money has one answer, worked out in one place from the services' own figures. What isn't answered says so and is never empty or zero.
 */
import { browserHost, readPermission } from '../../features/notifications/screen/push-device';
import { pageSession } from '../../features/session/page-session';
import { onLookAgain, reloadAccountReads, reloadAfterOrder, reloadVenueReads, speaksForNow } from '../../features/trade/venue/shared-read';
import { reloadAllVenueReads } from '../../features/trade/venue/venue-reads';
import { sumDecimals, venueApi } from '../../features/trade/venue-api';
import { dec, str, ZERO } from '../../data/decimal';
import type { ApiResult } from '../../shared/api';
import { watchSharedTrades } from '../../shared/shared-trade';
import { hrefOf, visitAt } from '../places';
import { rateOf } from '../base/aside';
import type { Visit } from '../base/house';
import { manual } from '../base/manual';
import type { Dec, Draft, Known, Live, MarketId, Plug, Preview, Problem, Range, Refused, Setting, Slippage, UsualKept, Who } from '../plug';
import type { Way as NoticeWay } from '../plug/markets';
import { toldAtTheDoor } from '../base/ended-by-freeze';
import { oneLineOn } from '../base/one-line';
import { mul, sign as signOf } from '../base/dec';
import { NO_SLIPS, slipsIn, type OwnSlips } from '../base/slippage';
import type { OPTIONS, PICKED, Picks } from '../base/ticket-terms';
import { defaults, usualTerms } from '../base/ticket-begins';
import { askedNext, createAccess, mayCancelAway, partsOf, type Allow, type Offered } from './access';
import { createAlertReads } from './alert-reads';
import { daily } from './around-later';
import { cell } from './cell';
import * as account from './account';
import { standing, whatIf } from './act';
import { createCopy } from './copy';
import { realLater } from './copy/real-later';
import { runsLater } from './copy/runs-later';
import { asks, later, LOST, UNSENT } from './later';
import type { CopyBegun } from './follow/copies';
import { followLater } from './follow-later';
import type { AloneAsk, AlonePart } from '../plug/alone';
import type { Unsent } from '../plug/unsent';
import { aloneLater } from './alone/later';
import type { LabGoing } from './lab';
import { createAlso, withAlso } from './also';
import { labLater } from './lab-later';
import { awayNextDoor, nextDoor } from './next-door';
import { replayLater } from './replay-later';
import { copyHistory } from './copy/line';
import { standingOf } from './copy/standing';
import { forVisitors } from './copy/visitor';
import { whileLooking } from './copy/while-looking';
import { lazyDeals } from './deal/lazy';
import { accountScope, keeper, noticeScope } from './kept';
import { setupSoon } from './setup/soon';
import { createLists, readLists } from './lists';
import { createSaid } from './lines/said';
import { CLEAR_MOVE, intoTrading, unreadMove } from './lines/safe/move';
import { safeMoneyKey, safeMoneyReading } from './lines/safe/reading';
import { createSafeMoneyRemote } from './lines/safe/remote';
import * as market from './market';
import { longAgo } from './past';
import * as money from './money';
import { spared } from './money/spared';
import { asksWhich } from './money/copied';
import { lastWeeksOf } from './money/drawn';
import { paydayAllowed, spendPart } from './spend/plug';
import { billsForReview, dailyWinPrompt, matchesPayday } from '../base/payday-bills';
import { drawn, moneyWith, payFills, payPlan } from './money/rooms';
import { lacksPlace, lacksTrading } from './money/have';
import { apart, everyFundingKey, leftRead } from './money/lists';
import { eventsWith } from './money/loan-sold';
import { depositCoin } from '../../features/protocol/plain';
import { signsOnly } from '../../features/protocol/wallet/signs-only';
import { placeDollars, protectedWhere } from './money/place-dollars';
import { askWallet, depositRoute, intoSpending, takenName, wallet as walletOn } from './money/reads';
import { pastComes, standsAnew } from './money/settled';
import * as called from './money/named';
import * as then from './money/then';
import * as together from './money/together';
import type { Going } from './from-wallet';
import { fromWalletLater } from './from-wallet/later';
import { createLasts, type Counted } from './lasts';
import type { HeldBack, NoticeMemory } from './lines';
import type { Lines } from '../plug/lines';
import type { SafeMoneyPart, SafeMoneyStatus } from '../plug/safe-money';
import { still } from '../base/still';
import { bigDates } from './big-dates';
import type { AtDoor } from './door';
import { withFailed } from './moves/owned';
import { became, next as nextFrom, nodeFor, pay as payFrom, paysAhead, paysItself, waits as waitsFrom } from './moves/sending/pay';
import { createMoves } from './moves';
import { withMoves } from './moves/listed';
import { alone } from './moves/sending/alone';
import { depositUnanswered, pendingElsewhere } from './moves/sending/own';
import { stays } from './moves/sending/ways';
import { createOrders } from './orders/engine';
import { asStranger } from './orders/stranger';

import { createUnsent } from './orders/unsent';
import { bothFirst, coinOf, feeAgreedTo, NO_ROOM, notLoaded, roomWords } from './orders/words';
import { mostOfOurs } from './our-fee';
import type { MadeHere, Waiting } from './pay';
import type { PaidAt } from './pay/paid-at';
import { payLater } from './pay/later';
import { protectedLater } from './protected/later';
import type { Token } from './protected/view';
import { asksIdeas, tradesAlone } from './money/ideas';
import { joinsSavings } from './money/savings';
import { ideaReads } from './money/ideas-reads';
import { asksOrdersWallet } from './money/orders-wallet';
import { asksProtected } from './money/protected';
import { watchPayLinks } from './pay/link';
import { createRest } from './rest';
import { startCandlesKept } from './candles-kept';
import { frozenNow } from './frozen-now';
import { createLastPicture, liesOf, ofNow, tradesOf } from './last-picture';
import { startListsKept } from './lists-kept';
import { createRemembered } from './remembered';
import * as keptRules from './rest/kept-rules';
import { createRules } from './rest/rules';
import { createRisk } from './risk';
import { withDates } from './risk/dates-ahead';
import { worstDaysOf } from './risk/worst-days';
import { createComing } from './say/coming';
import { seenNow, type SayDeps } from './say/seen-now';
import {
  answered,
  api,
  beginAsVisitor,
  endedByFreeze,
  firstStep,
  freezesHere,
  made as madeNow,
  madeWallet,
  owner,
  read,
  own,
  told,
  signIn,
  statusRead,
  userId,
  venue,
  venueStatus,
  wallet,
  walletNow,
} from './services';
import { sharedLater } from './shared-link';
import { derive, has, lazyLive, lensNow, LOADING, map, perKey, type Answer, type Get, type Store } from './store';
import { records } from './records';
import { trades } from './trades';
import { usualStop } from './usual';
import { createWaits } from './waits';
import {
  asksThem,
  askingThem,
  broughtName,
  connect,
  connected,
  neverConnected,
  openOurs,
  ownWallets,
  pick,
  picking,
  shutNow,
  sign,
  startWallet,
  isMaking,
  suggested,
  whileMaking,
} from './wallet';
import { walletFirst } from './wallet-first';
import { keepWayOut } from './way-out';
import { personLater } from './you/later';
import { createSettings } from './you/settings';
import { reconcilePushOwner } from './you/telling';

const access = createAccess(
  {
    userId: () => userId.read(),
    api: () => api.read(),
    watch: userId.watch,
    status: () => {
      const user = userId.read();
      return user === null ? null : statusRead(user);
    },
    frozen: (ask) => isFrozen(ask),
  },
  { address: connected, sign, watch: walletNow.watch },
);
/** The exchange said that this isn't allowed yet. False while nobody knows. */
const lacks = (one: Allow): boolean => {
  const now = access.now.read();
  return 'value' in now && now.value.wallet === connected() && now.value.missing.some(({ what }) => what === one);
};
/** Their own largest slippage as it is this moment: another tab may have changed it. */
function slipsNow(): OwnSlips {
  ownSlips.look();
  const now = ownSlips.read();
  return slipsIn('value' in now ? now.value : null);
}
const orders = createOrders({
  spreads: spreads.orders,
  api: () => api.read(),
  venue: () => venueApi(api.read()),
  status: access.status,
  acting: access.acting,
  watchActing: walletNow.watch,
  moved(market) {
    lastPicture.moved();
    account.orderSent(market);
    const now = spreads.orders.read();
    if ('value' in now && now.value.some((s) => s.symbol === market) && connected()) reloadVenueReads(`next-spreads:${connected()}`);
    reloadAfterOrder(market);
  },
  standing,
  rate(market, coin) {
    const now = account.account.read(),
      own = 'value' in now ? now.value : null;
    // a list that nothing of theirs lies in yet has the coin's own rate, which is where the account has its rates from as well
    return rateOf(own, { market, dollar: coin }) ?? account.dollarRate((one) => one.read(), coin);
  },
  whole: account.whole,
  ownRule: () => {
    const now = ownRules.rules.read();
    return now.is === 'known' ? now.value.met : null;
  },
  speaks: speaksForNow,
  onLookAgain,
  depth: market.depth,
  offer: (what) => offer(what),
  turnedDown: (what) => turnedDown(what),
  tradingFirst: async () => (await access.mayTrade()) === false,
  closesByWallet: access.closesByWallet,
  frozenNow: access.frozenNow,
  feeFirst: () => lacks('fee'),
  feeAgreed: access.feeAgreed,
  asksThem,
  makesRoom: (what) => roomSaid(what).read(),
  shownAt: (what, wallet) => shown.get(`${wallet} ${what}`) ?? null,
  lists: derive((get) => ({ open: account.openOrders(get), placed: account.placed(get) })),
  soFar: (one) => {
    const now = account.soFars.read();
    return 'value' in now ? (now.value.get(one) ?? null) : null;
  },
  overTime: { shown: () => forReview(overTime.read()), now: piecesNow },
  atMost: (draft, then) => risk.atMost(draft, then),
  slips: slipsNow,
  usual({ symbol, marginModes, maxLeverageBps }, set) {
    // The ticket writes them through a reader of its own, so what the browser has by now is what counts.
    ticketPicks.look();
    ticketUsual.look();
    const [picks, options] = [ticketPicks.read(), ticketUsual.read()];
    return usualTerms(
      {
        id: symbol,
        isolatedOnly: marginModes.length === 1 && marginModes[0] === 'isolated',
        maxLeverage: maxLeverageBps && maxLeverageBps / 10_000,
      },
      'value' in picks ? picks.value : undefined,
      'value' in options ? options.value.leverage : undefined,
      set && { leverage: String(set.leverageBps / 10_000), marginMode: set.marginMode },
    );
  },
});

// ---------------------------------------------------------------- who, and the one step that comes next

/** What the wallet is asked right now, or what it answered last: every place that shows the step says the same. */
interface Step {
  readonly waiting: boolean;
  readonly refused: string | null;
  /** What it was asked for. Absent: to be there at all. */
  readonly what?: Offered;
}
const step = cell<Step>({ is: 'known', value: { waiting: false, refused: null }, at: 0 });
async function take(ask: () => Promise<Refused | null | void>, what?: Offered): Promise<void> {
  const now = step.read();
  if ('value' in now && now.value.waiting) return;
  const put = (waiting: boolean, refused: string | null) =>
    step.set({ is: 'known', value: { waiting, refused, ...(what ? { what } : {}) }, at: Date.now() });
  put(true, null);
  const answer = await ask().catch((why: unknown): Refused =>
    notLoaded(why)
      ? { refused: 'next.not_loaded', words: LOST.words }
      : { refused: 'next.no_answer', words: 'Your wallet didn’t answer. Try again.' },
  );
  put(false, answer ? answer.words : null);
}
/** Why this one didn't come. What the wallet said to something else is no answer to it. */
const turnedDown = (what: Offered): string | null => {
  const now = step.read();
  const asked = 'value' in now ? now.value.what : undefined;
  return 'value' in now && asked && (asked === what || (asked !== 'balance' && partsOf(asked).some((one) => one === what)))
    ? now.value.refused
    : null;
};
/** Our fee is never agreed to without its number, wherever the button stands. */
const allowing = (what: Offered): string => {
  const share = feeAgreedTo(access.status());
  const fee = `gree to the fee${share ? ` of ${share}` : ''}`;
  switch (what) {
    case 'trading':
      return 'Allow trading';
    case 'fee':
      return `A${fee}`;
    case 'stops':
      return 'Allow stops';
    case 'trading and fee':
      return `Allow trading, a${fee}`;
    case 'stops and fee':
      return `Allow stops, a${fee}`;
    case 'balance':
      return 'Use one balance for coins and futures';
  }
};
const ASKS_WALLET = 'Waiting for your wallet';
/** While it is under way. The wallet made with their account signs by itself, so nobody is told to wait for a wallet that asks them nothing. */
const signing = (what: Offered): string =>
  what === 'fee'
    ? 'Agreeing to the fee…'
    : what === 'balance'
      ? 'Changing…'
      : `Allowing ${what.startsWith('stops') ? 'stops' : 'trading'}…`;
/** When the exchange showed what a wallet allowed here: a form knows it at once, and not only after its next look. */
const shown = new Map<string, number>();
async function allow(what: Offered): Promise<Refused | null> {
  const no = await access.allow(what);
  if (what === 'balance') {
    reloadAllVenueReads();
    return no;
  }
  const now = access.now.read();
  // what leaving costs them is worked out with the fee they agreed to, and that is another one from here on
  const { owner: mine } = access.acting();
  if (mine && partsOf(what).includes('fee')) reloadVenueReads(account.feeMostKey(mine));
  for (const part of partsOf(what))
    if (!no && 'value' in now && now.value.wallet && !now.value.unsure && !now.value.missing.some((one) => one.what === part))
      shown.set(`${now.value.wallet} ${part}`, Date.now());
  return no;
}
/** Opens another page of the app. Home and the phone go there in their own way; from the desk the house hears the step. */
function visit(to: Visit): void {
  const way = manual.way();
  if (way) return way(to);
  history.pushState(null, '', hrefOf(to));
  dispatchEvent(new PopStateEvent('popstate'));
}
/** One permission as a button: the same words and the same press at the top of the page and in the ticket that asks for it. */
const offer = (what: Offered) => {
  // Nothing makes room by itself, so asking the wallet would only be turned down. They end one first.
  if (roomSaid(what).read() === NO_ROOM)
    return { words: 'See who may act for you', start: async () => visit({ room: 'account', part: 'keys' }) };
  const asked = step.read();
  const waiting = 'value' in asked && asked.value.waiting;
  const waits = asksThem() ? ASKS_WALLET : signing(what);
  const ends = roomSaid(what).read() === '' ? {} : { ends: true as const };
  return { words: waiting ? waits : allowing(what), waits, ...ends, start: () => take(() => allow(what), what) };
};
const {
  coins,
  stops: coinStops,
  owned,
  sending,
} = createMoves({
  slips: slipsNow,
  payday: {
    allowed(key, owner, amount, into) {
      return paydayAllowed(plug, payPlan.read(), {
        key,
        owner,
        amount,
        into,
        practice: access.status()?.venue.practice === true,
        signedIn: !!safeMoneyUser.read(),
      });
    },
    async recorded(key, owner, amount, nonce) {
      const who = safeMoneyUser.read();
      if (!who || access.status()?.venue.practice !== true) return;
      // A smaller transfer closes only when the bank matches the exchange's final receipt.
      const plan = payPlan.read();
      if (plan.is !== 'known' || !matchesPayday(plan.value, key, owner, amount)) return;
      const { record } = await import('./rooms/payday/plan');
      await record(who, key, owner, amount, nonce);
    },
  },
  feels: (out) => spend.here()?.behind(out) ?? null,
  access,
  asksThem,
  makesRoom: (what) => roomSaid(what).read(),
  offer,
  turnedDown,
  isFrozen: () => saysFrozen() === true,
  changed: orders.lookAgain,
  waiting: orders.preview,
  holdings: then.holdings,
});
/** Which of their devices has to be allowed again once this is allowed. Their names are only asked for when one has to. */
const roomOf = (what: 'trading' | 'stops') =>
  derive((get): string => {
    const now = get(access.now);
    if (!('value' in now) || !now.value.missing.some((one) => one.what === what)) return '';
    const room = now.value.makesRoom[what];
    if (room === 'none') return NO_ROOM;
    if (!room) return '';
    const list = get(you.devices);
    return roomWords(('value' in list && list.value.list.find(({ id }) => id === room.device)?.name) || null, room.used);
  });
const [tradingRoom, stopsRoom, noRoom] = [roomOf('trading'), roomOf('stops'), derive(() => '')];
const roomSaid = (what: Offered) => (what.startsWith('trading') ? tradingRoom : what.startsWith('stops') ? stopsRoom : noRoom);
/** The next thing this person has to allow before an order can leave, asked for one at a time and once. */
const who: Live<Who> = derive((get): Known<Who> => {
  const now = get(account.who);
  if (!('value' in now) || now.value.as === 'visitor' || get(firstStep) === 'verify') return now;
  const { status, address } = get(walletNow);
  if (status !== 'connected') {
    const closed = shutNow(get);
    if (closed)
      return {
        ...now,
        value: {
          ...now.value,
          blocked: closed.words,
          next: {
            words: `Open ${closed.name}`,
            wallet: true,
            start: () => take(connect),
            shut: { words: closed.line, other: closed.other },
          },
        },
      };
    if (status !== 'disconnected') return now;
    const one = suggested(get);
    if (one === 'choose') {
      const { wallets } = get(walletNow);
      return {
        ...now,
        value: {
          ...now.value,
          blocked: wallets.length > 0 ? 'Choose a wallet for trading.' : 'You have no wallet yet.',
          next: { words: wallets.length > 0 ? 'Choose your wallet' : 'Create a wallet', wallet: true, start: () => take(connect) },
        },
      };
    }
    if (one === 'unread')
      return {
        ...now,
        value: { ...now.value, blocked: isMaking(get) ? 'Opening your account…' : 'Still looking for your wallet.', noWalletYet: true },
      };
    return {
      ...now,
      value: {
        ...now.value,
        blocked: 'Your wallet is not open in this tab yet.',
        next: { words: 'Open your wallet', wallet: true, start: () => take(connect) },
      },
    };
  }
  const asked = get(step);
  const allowed = get(access.now);
  const checking = { ...now, value: { ...now.value, blocked: 'Still checking that you can trade.' } };
  // what is known about another wallet, or about none, says nothing about this one
  if (!('value' in allowed) || allowed.value.wallet !== address?.toLowerCase()) return checking;
  const { missing, unsure } = allowed.value;
  const what = askedNext(missing, 'value' in asked && asked.value.waiting ? (asked.value.what ?? null) : null);
  if (!what) return unsure ? checking : now;
  const no = 'value' in asked ? turnedDown(what) : null;
  // No balance can be read until it is allowed, so the way on stands where the balance would.
  const sum = what === 'fee' ? null : account.summary(get),
    shut = sum && 'missing' in sum && sum.missing === 'unread' && sum.unconnected ? neverConnected(get, no) : null;
  const words = what === 'trading and fee' ? bothFirst(access.status(), asksThem()).words : missing.find((one) => one.what === what)!.words;
  return {
    ...now,
    value: {
      ...now.value,
      blocked: no ?? words + get(roomSaid(what)),
      next: { ...offer(what), ...(what === 'fee' ? {} : { allows: true as const }), ...(shut ? { shut } : {}) },
    },
  };
});

/** Read for as long as a stranger has an order in front of them. */
let feesRead: (() => void) | null = null;
/** What one fill of a new account costs in a market, the exchange's part and ours. Null: it isn't read yet. */
function newcomersFee(symbol: string): Dec | null {
  feesRead ??= market.publicFees.watch(() => {});
  const fees = market.publicFees.read().data?.value,
    venues = fees?.markets.find((one) => one.symbol === symbol)?.takerFeeBps;
  return fees && venues?.known ? sumDecimals([venues.value, fees.ours?.feeBps ?? '0']) : null;
}
/** What anybody may read says what an order would buy and lose, so a stranger sees that before they make an account. */
const withoutAccount = (draft: Draft, said: Preview): Preview => {
  const now = who.read();
  if (!('value' in now) || now.value.as !== 'visitor') {
    feesRead?.();
    feesRead = null;
    return said;
  }
  if (draft.do !== 'open') return said;
  const quote = market.quote(draft.market).read();
  return asStranger(
    draft,
    said,
    market.publicState(draft.market).read(),
    'value' in quote ? quote.value : null,
    market.publicSlippage.read(),
    newcomersFee(draft.market),
  );
};
const opensFirst = <T extends { readonly problems: readonly Problem[] }>(said: T): T => walletFirst(said, who.read());

// ---------------------------------------------------------------- the contract

/** What they arranged, on every computer they sign in on. */
const setup = setupSoon({ api: () => api.read(), userId }),
  kept = keeper(userId, { follow: setup.follow }),
  /** What the ticket is set to, and what was picked in each market. */
  // Written out, so that `left-behind` sees which names stay. They are the ticket's own.
  ticketUsual = kept('desk:order-preferences' satisfies typeof OPTIONS, defaults),
  ticketPicks = kept<Picks>('order-margins' satisfies typeof PICKED, {}),
  ownSlips = kept<OwnSlips>('largest-slippage', NO_SLIPS);
if (typeof window !== 'undefined') setup.start();
const LISTS_MS = 60_000;
const listsKey = (user: string) => `next-lists:${user}`;
const { lists, watchlist } = createLists({
  api: () => api.read(),
  userId,
  here: kept<readonly MarketId[]>('watchlist', ['BTC-PERP', 'ETH-PERP', 'SOL-PERP']),
  read: perKey((user) =>
    derive((get) =>
      told(get(read(listsKey(user), (signal) => readLists(api.read(), signal), LISTS_MS)), 'Your lists can’t be read right now.'),
    ),
  ),
  again: (user) => reloadVenueReads(listsKey(user)),
});
const typed: SayDeps = {
  markets: market.markets,
  quotes: market.quotes,
  account: account.account,
  positions: account.positions,
  orders: account.orders,
  holdings: money.holdings,
  gaps: money.gaps,
  watchlist,
  trades,
  setting: (id) => orders.leverage(id),
  usual: (id) =>
    orders.terms(id, {
      do: 'open',
      market: id,
      side: 'long',
      size: { in: 'quote', amount: '1' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    }),
  practice: () => practice(),
  lastRisk: () => {
    const now = lastRisk.read();
    return 'value' in now ? now.value : null;
  },
  preview: orders.preview,
  reads: orders.reads,
};
const liveWorstDay = worstDaysOf(account.positions);
const risk = createRisk({
  holds: orders.holds,
  // It counts beside the exchange's own figures of each list, so in the coin of that list.
  preview: orders.reckoned,
  setting: orders.terms,
  bills: {
    read: () => reviewBills.read(),
    watch: (onChange) => reviewBills.watch(onChange),
  },
  safeMoneyTarget: () => {
    if (!oneLineOn()) return null;
    const now = safeMoneyStore.read();
    return now.is === 'known' ? now.value.target : null;
  },
  safePots: () => {
    const now = safeMoneyStore.read();
    return now.is === 'known' ? now.value.pots : undefined;
  },
  safeMoneyUnread: () => bills.read().is !== 'known' || (oneLineOn() && safeMoneyStore.read().is !== 'known'),
  have: money.have,
  platformFeeBps: () => venueStatus.read().up?.builder?.feeBps ?? null,
  worstDay: liveWorstDay,
});
let previewTick = 0;
const previewChanges: Live<number> = derive((get) => {
  get(orders.looks);
  get(overTime);
  if (get(venueStatus).up?.spreads) get(spreads.orders);
  const activeBills = get(reviewBills);
  const safeSet = oneLineOn() ? get(safeMoneyStore) : null;
  const hasSafeTarget =
    safeSet !== null && (safeSet.is === 'known' || safeSet.is === 'old') && safeSet.value.target !== null && safeSet.value.target !== '0';
  if (hasSafeTarget || ((activeBills.is === 'known' || activeBills.is === 'old') && activeBills.value.some((one) => !one.locked))) {
    get(money.have);
  }
  get(account.risked);
  // An account that is borrowed or left changes what may be sent.
  get(withVisitors.now);
  previewTick += 1;
  return { is: 'known', value: previewTick, at: 0 };
});
const counted = derive((get): Counted | null => {
  const { address } = get(owner);
  const [positions, openOrders] = [account.orNull(account.heldPositions(get)), account.orNull(account.openOrders(get))];
  const [markets, now] = [account.orNull(get(account.ownListing)), account.orNull(account.summary(get))];
  if (!address || !positions || !openOrders || !markets || !now?.crossAvailable?.known) return null;
  return { owner: address, positions, openOrders, markets, crossAvailable: now.crossAvailable.value };
});
const lasting = createLasts({
  venue: () => venue.read(),
  account: () => counted.read(),
  preview: orders.preview,
  setting: orders.terms,
  front: market.inFront,
});
const shared = sharedLater(
  later(() =>
    import('./shared').then(({ createShared }) =>
      createShared({
        step: firstStep,
        venue: () => venueApi(api.read()),
        venueId: derive((get) => get(venueStatus).up?.venue.id ?? null),
        owner,
        markets: (get) => get(account.ownListing),
        positions: account.heldPositions,
        best: market.best,
        read,
      }),
    ),
  ),
);

const runsNow = (name: string): Store<boolean> =>
  derive((get) => {
    const rooms = get(nextDoor);
    return rooms.is === 'known' && rooms.value.some((one) => one.name === name);
  });
const waitsNow = <T>(k: Known<readonly T[]>): readonly T[] => ('value' in k ? k.value : []);
const payRuns = runsNow('people-pay'),
  payWaits = kept<readonly Waiting[]>('pay-waits', []);
const pay = payLater(
  later(() =>
    import('./pay').then(({ createPay }) =>
      createPay({
        api: () => api.read(),
        userId,
        address: derive((get) => get(walletNow).address?.toLowerCase() ?? null),
        sign,
        asksThem,
        brought: derive(broughtName),
        shut: derive(shutNow),
        connect: (address) => access.acting().connect(address),
        read,
        again: reloadVenueReads,
        moved: askWallet,
        secrets: kept<Readonly<Record<string, `0x${string}`>>>('pay-links', {}),
        waits: payWaits,
        made: kept<readonly MadeHere[]>('pay-made', []),
        paidAt: kept<readonly PaidAt[]>('pay-paid-at', []),
        sent: (on, open) => import('./pay/own-sent').then(({ ownSent }) => ownSent(on, open)),
        runs: payRuns,
        saves: savesNow,
      }),
    ),
  ),
  derive((get) => get(userId) !== null && (get(payRuns) || waitsNow(get(payWaits)).length > 0)),
  askingThem,
);
const walletRuns = runsNow('onchain'),
  goings = kept<readonly Going[]>('from-wallet-goings', []),
  halts = kept<Readonly<Record<string, string>>>('from-wallet-halts', {});
/** Said by the wallet itself. One that isn't open yet, or that somebody brought, sends. */
const walletSends = derive((get): boolean => {
  const held = get(walletNow).connected;
  return !held || !signsOnly(held.provider);
});
/** The open wallet, or the one that is looked at for a total over all of theirs: what its orders hold lies in that one alone. */
const ordersOf = derive((get) => {
  const [looked, open] = [get(owner).address, get(walletNow).address];
  return (lensNow() === null ? open : looked)?.toLowerCase() ?? null;
});
const fromWallet = fromWalletLater(
  later(() =>
    import('./from-wallet').then(({ createFromWallet }) =>
      createFromWallet({
        api: () => api.read(),
        userId,
        address: ordersOf,
        brought: derive(broughtName),
        sign,
        node: nodeFor,
        async reach(address, chainId) {
          if (walletNow.read().chainId !== chainId) await wallet.switchNetwork(chainId);
          return nodeFor(address, chainId);
        },
        quiet: paysItself,
        sends: walletSends,
        pay: payFrom,
        next: nextFrom,
        waits: waitsFrom,
        became,
        read: (key, load, everyMs, retryMs) => read(key, load, everyMs, undefined, retryMs),
        again: reloadVenueReads,
        goings,
        halts,
        alone: (address, work) => alone(navigator.locks, address, work, true),
        runs: walletRuns,
        price: (coin) => {
          const now = market.quotes.read();
          return 'value' in now ? ((now.value[`${coin}-USDC`] ?? now.value[`${coin}-PERP`])?.mark ?? null) : null;
        },
      }),
    ),
  ),
  derive((get) => get(userId) !== null && (get(walletRuns) || waitsNow(get(goings)).length > 0)),
);
/** The coins a protected account can count, from where our services take them in. Nothing is guessed: a coin nobody named isn't in it. */
const coinsKnown = derive((get): readonly Token[] => {
  const [route, into] = [depositRoute(get), intoSpending(get)];
  return [
    ...('value' in route && route.value
      ? [{ chainId: route.value.chainId, coin: depositCoin(route.value), token: route.value.token, decimals: route.value.tokenDecimals }]
      : []),
    ...('value' in into && into.value
      ? [{ chainId: into.value.chainId, coin: into.value.asset, token: into.value.token, decimals: into.value.decimals }]
      : []),
    // by the name they have in the wallet too
    ...placeDollars(get).map(({ chainId, token, tokenDecimals: decimals }) => ({
      chainId,
      coin: takenName('value' in route ? route.value : null),
      token,
      decimals,
    })),
  ];
});
/** Money behind two keys. While the service has no contract for a network it answers so, and nobody is shown any of it. */
const protectedEngine = later(() =>
  import('./protected').then(({ createProtected }) =>
    createProtected({
      api: () => api.read(),
      userId,
      everyday: derive((get) => get(owner).address),
      wallet: derive((get) => get(walletNow).address?.toLowerCase() ?? null),
      sends: walletSends,
      made: paysItself,
      paysAhead,
      brought: derive((get) => {
        const [open, own] = [get(walletNow).address?.toLowerCase(), get(madeNow)];
        return open === undefined || own === null ? null : own.wallet?.address.toLowerCase() !== open;
      }),
      on: derive((get) => get(walletNow).chainId),
      node: nodeFor,
      sign,
      pay: payFrom,
      next: nextFrom,
      waits: waitsFrom,
      became,
      async reach(address, chainId) {
        if (walletNow.read().chainId !== chainId) await wallet.switchNetwork(chainId);
        return nodeFor(address, chainId);
      },
      alone: (address, work) => alone(navigator.locks, address, work, true),
      read,
      again: reloadVenueReads,
      filled: askWallet,
      tokens: coinsKnown,
      price: derive((get) => {
        const now = get(market.quotes);
        return (coin) => ('value' in now ? ((now.value[`${coin}-USDC`] ?? now.value[`${coin}-PERP`])?.mark ?? null) : null);
      }),
      key: kept('main-key', null),
      shown: kept('main-key-shown', null),
      names: derive(called.names),
      call: called.call,
      byName: payRuns,
      draft: kept('protected-draft', null),
      theirs: kept('protected-theirs', []),
      requests: kept('protected-requests', []),
      flights: kept('protected-flights', []),
    }),
  ),
);
const protectedMoney = protectedLater(
  protectedEngine,
  derive((get) => get(userId) !== null),
);
/** Whether there is any here, by the read its engine begins with too. Only then is that engine fetched for the total of whoever is signed in. */
const protectedHere = derive((get): Answer<boolean> => {
  const user = get(userId);
  if (user === null) return { value: false, at: 0 };
  const now = told(get(protectedWhere(user)), 'Your protected money can’t be read right now.');
  return map(now, ({ places }) => places.some((one) => one.state === 'ready'));
});
const protectedPaying = protectedEngine.live((now) => now.paying);
asksProtected({
  accounts: derive((get) => {
    const is = get(protectedHere);
    if (!has(is)) return is;
    return is.value ? then.answer(get(protectedMoney.accounts)) : { ...is, value: null };
  }),
  paying: derive((get) => waitsNow(get(protectedPaying))),
  again: () => protectedEngine.here()?.again(),
});

asksIdeas(ideaReads);
const savesNow = runsNow('savings'),
  /** What it reads comes in a file of its own, and only for somebody who is signed in where savings run. */
  savingsNow = later(() =>
    import('./rooms/savings/reading').then(({ asksSavings }) =>
      asksSavings({ api: () => api.read(), userId, read: (key, load, everyMs) => read(key, load, everyMs), again: reloadVenueReads }),
    ),
  );
joinsSavings({
  runs: derive((get) => (get(nextDoor).is === 'loading' ? null : get(savesNow))),
  away: derive((get) => get(awayNextDoor)?.includes('savings') ?? null),
  said: savingsNow.live((now) => now.said),
});
/** What a start by itself needs of the wallet that is open: an idea and a copy of a trader begin in the same way. */
const signsHere = {
  address: derive((get) => get(walletNow).address?.toLowerCase() ?? null),
  venue: () => {
    const up = access.status();
    if (!up || up.chainId === null) return null;
    return {
      id: up.venue.id,
      chainId: up.chainId,
      fee: up.builder && { to: up.builder.address, mostBps: mostOfOurs(up) ?? up.builder.feeBps },
    };
  },
  sign,
};
const byItself = aloneLater(
  later(async () => {
    const [{ createAlone }, { walletAccounts }, { countsIdeas }] = await Promise.all([
      import('./alone'),
      import('./alone/accounts'),
      import('./money/ideas-moves'),
    ]);
    return countsIdeas(
      createAlone({
        accounts: walletAccounts,
        api: () => api.read(),
        userId,
        ...signsHere,
        read: (key, load, everyMs, retryMs) => read(key, load, everyMs, undefined, retryMs),
        again: reloadVenueReads,
        wallets: derive((get) => {
          const rooms = get(nextDoor);
          return rooms.is === 'known' ? rooms.value.some((one) => one.name === 'onchain') : null;
        }),
        walletActs: kept<boolean>('alone-wallet-acts', false),
        asks: kept<readonly AloneAsk[]>('alone-asks', []),
        endWallet: (elsewhere) => fromWallet.endAll(elsewhere),
      }),
    );
  }),
);
/** Which ended ideas Home has nothing more to say about. Another tab may have added one, so it is read again before one is written. */
const settledIdeas = kept<readonly string[]>('ideas-settled', []);
const settled: NonNullable<AlonePart['settled']> = {
  read: settledIdeas.read,
  watch: settledIdeas.watch,
  add(name) {
    settledIdeas.look();
    const now = settledIdeas.read(),
      names = 'value' in now ? now.value : [];
    if (!names.includes(name)) settledIdeas.set([...names, name].slice(-200));
  },
};
const also = createAlso({ fromWallet, pay, rooms: nextDoor });
const leaving = withAlso(risk.leaving, also),
  walkAway = withDates(withAlso(risk.walkAway, also), {
    dates: bigDates,
    markets: market.markets,
    positions: account.positions,
    orders: account.orders,
  });

const FUEL_MS = 15_000;
asksOrdersWallet({
  runs: derive((get) => map(then.answer(get(nextDoor)), (rooms) => rooms.some((one) => one.name === 'onchain'))),
  now: derive((get) => then.answer(get(fromWallet.now))),
  aside: derive((get) => then.answer(get(fromWallet.aside))),
  ...(fromWallet.trades ? { trades: derive((get) => then.answer(get(fromWallet.trades!))) } : {}),
  fuel: perKey((of) => {
    const [address = '', chainId = ''] = of.split(' ');
    const load = async (): Promise<ApiResult<string>> => {
      const wei = await nodeFor(address, Number(chainId))?.('eth_getBalance', [address, 'latest']).catch(() => null);
      return typeof wei === 'string' && /^0x[0-9a-f]+$/i.test(wei)
        ? { ok: true, data: str(BigInt(wei)) }
        : { ok: false, reason: 'unreachable', message: 'The network didn’t answer.' };
    };
    return derive((get) => told(get(read(`next-orders-fuel:${of}`, load, FUEL_MS)), 'Your wallet for orders can’t be read right now.'));
  }),
});

/**
 * What reads a typed line comes after the page. Both that need it share the one file. The day around them and their account come with it, where no room
 * has asked for them yet: a search looks through those too, and hears only of the reader.
 */
const reader = createComing(async () => {
  const [whole] = await Promise.all([import('./say/whole'), ...[around, acts].map((one) => one.get().catch(() => null))]);
  return whole;
});
/** Home shows somebody with nothing open a sentence and what it would do, without a letter from them. As soon as Home reads that, the reader is on its way. */
const openTrades: Plug['positions'] = reader.firstBy(
  account.positions,
  (now) => 'value' in now && now.value.length === 0 && visitAt(location).room === 'home',
);
const { alerts, watched, scanAlerts } = createAlertReads(market);
const waiting = createWaits({
  api: () => api.read(),
  venue: () => venue.read(),
  userId: () => userId.read(),
  owner: () => owner.read().address,
  whose: account.whose,
  kept: derive((get) => map(get(watched.now), ({ items }) => items)),
  again: watched.again,
  seen: () => seenNow(typed),
  read: reader.wait,
  readThen: reader.lookAt,
  toAsk: reader.keep,
  positions: account.positions,
  holds: (id) => orders.seen(id)?.positions.map(({ symbol, side, size }) => ({ market: symbol, side, size })),
  preview: orders.preview,
  previewAt: orders.previewAt,
  review: orders.review,
  send: (...one) => lastPicture.sends(() => orders.send(...one)),
  alerts: {
    make: (ask) => theDay.alerts.make(ask),
    remove: (id) => theDay.alerts.remove(id),
  },
  from: [orders.looks, ticketPicks, ticketUsual, ownSlips],
});
const ownRules = createRules({
  whose: account.whose,
  loss: keptRules.loss,
  pause: keptRules.pause,
  count: keptRules.count,
  again() {
    keptRules.again();
    orders.rulesChanged();
  },
  owner: () => owner.read().address,
  api: () => api.read(),
  orders: account.orders,
  positions: account.positions,
  names(id) {
    const now = market.markets.read();
    const one = 'value' in now ? now.value.find((each) => each.id === id) : undefined;
    return { base: one?.base ?? coinOf(id), priceStep: (at) => one?.priceStep(at) ?? '0.01', spot: one?.kind === 'spot' };
  },
  ideas: tradesAlone,
  review: orders.review,
  send: (...one) => lastPicture.sends(() => orders.send(...one)),
  ours: (id) => account.orNull(account.openOrders((one) => one.read()))?.some((one) => one.venueClientOrderId === id) ?? false,
  async became(id) {
    const { address } = owner.read();
    const answer = address ? await venueApi(api.read()).orderByClientId(address, id) : null;
    return answer?.ok ? answer.data.value : null;
  },
  watched: () => mayCancelAway(access.now.read()),
  borrowed() {
    const now = ownCopy.now.read();
    return 'value' in now && now.value.at === 'copied';
  },
});
const swap = (ask: Parameters<typeof coins.swap>[0]) => opensFirst(coins.swap(ask));
const answersRead = kept('answers-read', {});
/** From when its file is here, it notes the prices somebody saw last, for "since you were away". */
let noting: (() => void) | null = null;
const around = later(() =>
  import('./around').then(({ createAround }) => {
    const made = createAround({
      lists,
      alerts,
      swap,
      holds: orders.holds,
      waits: waiting.waits,
      words: { ...reader.came, read: () => reader.came.read()?.said ?? null },
      inbox: { api: () => api.read(), userId, own },
      letters: you.letters.list,
      answersRead,
    });
    noting = made.start();
    return made;
  }),
);
const theDay = daily(around, { userId, lists, swap });
const saying = reader.say(typed);

/** Another account stands behind this person's address now, so all that was read before is read again. */
function accountIsAnother(): void {
  const { address } = owner.read();
  standsAnew();
  if (address) reloadAccountReads(address);
  orders.lookAgain();
  void around.get().then(
    (one) => one.anew(),
    () => undefined,
  );
}
const runs = runsLater(
  later(() =>
    import('./copy/runs').then(({ createRuns }) =>
      createRuns({
        api: () => api.read(),
        owner,
        changed: accountIsAnother,
        came() {
          const { address } = owner.read();
          if (address) reloadAccountReads(address);
        },
        alone: (address, work) => alone(navigator.locks, address, work, true),
        unanswered: depositUnanswered,
      }),
    ),
  ),
);
const realTrades = realLater({ api: () => api.read(), who: userId, last: kept('real-trades-address', '') });
const { which, ...ownCopy } = createCopy({
  pendingElsewhere,
  api: () => api.read(),
  owner,
  changed: accountIsAnother,
  coming: pastComes,
  grew() {
    const { address } = owner.read();
    if (address) reloadVenueReads(everyFundingKey(address));
  },
  whole: then.wholeSince,
});
asksWhich(which);
/** What the last trade sized by its risk could lose: the size of a typed line that names none, kept per trading account. */
const riskScope = accountScope({
  userId,
  owner: (get) => get(owner).address,
  venue: (get) => get(venueStatus).up?.venue ?? null,
  standing: (get, address) => get(account.standing(address)),
  copyAccount: (get) => {
    const said = get(which);
    return 'value' in said ? (said.value?.account ?? null) : null;
  },
});
const lastRisk = keeper(riskScope, { visitor: false })<string | null>('last-risk', null);
const unsent = createUnsent(riskScope, keeper(riskScope, { visitor: false })<Readonly<Record<string, Unsent>>>('unsent-orders', {}));
const safeMoneyUser = derive((get): string | null => {
  const id = get(userId);
  if (id === null) return null;
  const w = get(account.who);
  if (w.is === 'known' && w.value.as !== 'person') return null;
  return id;
});
const safeMoneyRemote = createSafeMoneyRemote({
  api: () => api.read(),
  userId: safeMoneyUser,
  read: perKey((user) => derive((get) => told(get(safeMoneyReading(user)), 'Your safe money and bills can’t be read right now.'))),
  again: (user) => reloadVenueReads(safeMoneyKey(user)),
});
const bills = safeMoneyRemote.bills;
const reviewBills = derive((get) => (get(safeMoneyUser) === null ? get(bills) : billsForReview(get(bills), get(payPlan), Date.now())));
const safeMoneyStore = safeMoneyRemote.store;
const undoable = derive((get): readonly string[] => {
  const now = pay.undoable && get(pay.undoable);
  return now && 'value' in now ? now.value : [];
});
const allMoney = withMoves(moneyWith(sending.money, kept('tax-as', { method: 'fifo', currency: 'USD' })), { ...sending, undoable });
/** What moves money takes the last picture with it, whatever becomes of it. */
const liveMoney: typeof allMoney = {
  ...allMoney,
  send: (...one) => lastPicture.sends(() => allMoney.send(...one)),
  reply: (...one) => lastPicture.sends(() => allMoney.reply(...one)),
  async refer() {
    const no = await access.refer();
    const { owner: mine } = access.acting();
    if (mine) for (const key of [account.referralKey(mine), account.tierKey(mine)]) reloadVenueReads(key);
    return no;
  },
  ...(allMoney.sale ? { sale: { ...allMoney.sale, send: (one) => lastPicture.sends(() => allMoney.sale!.send(one)) } } : {}),
};
const tradingWithdrawable = (get: Get): Dec | null => {
  const sum = account.orNull(account.summary(get));
  return sum ? account.withdrawable(get, sum) : null;
};
const spend = later(() =>
  import('./spend').then(({ createSpend }) =>
    createSpend({
      mine: safeMoneyUser,
      pay: pay.now,
      signs: pay.here,
      networks: walletOn,
      plan: payPlan,
      have: money.have,
      ways: liveMoney.ways,
      home: derive((get) => get(madeNow)?.wallet?.address.toLowerCase() ?? null),
      openOurs,
      moves: liveMoney.moves,
      withdrawable: tradingWithdrawable,
      around: risk.around,
      worstDay: liveWorstDay,
      pace: risk.pace,
    }),
  ),
);
/** What may leave trading has one answer on every screen. `spend` itself asks the exchange's own. */
const plugMoney = {
  ...liveMoney,
  ...spared(
    liveMoney,
    spend.live((part) => part.trading),
  ),
};
const withVisitors = forVisitors({
  api: () => api.read(),
  who: derive((get) => {
    const now = get(account.who);
    return 'value' in now ? now.value.as : null;
  }),
  theirs: {
    ...ownCopy,
    stands: derive((get): Known<boolean> => {
      const [now, coins] = [get(ownCopy.now), account.balances(get)];
      const made = 'value' in now && now.value.at === 'copied' ? now.value.made.copied : null;
      return { is: 'known', value: made !== null && has(coins) && coins.at >= made, at: Date.now() };
    }),
  },
  owner,
});

/** What stands on the page from the last visit until the newest answers are there. */
const { remembered, start: remember } = createRemembered({
  userId,
  wallet(get) {
    const { address, unknown } = get(owner);
    return address ?? (unknown ? null : '');
  },
  venue: (get) => get(venueStatus).up?.venue.id ?? null,
  account(get) {
    const { address } = get(owner);
    return address === null ? null : get(account.standing(address));
  },
});
const copied = {
  ...withVisitors,
  history: copyHistory(ownCopy.now, remembered),
  seen: remembered('copy', withVisitors.now, { keep: standingOf, stays: true }),
};
/** What is told of everything they have is kept only with every place in it: the next visit draws it before it knows any gap. */
function whole<T>(now: T): T | null {
  const all = money.have.read();
  const missing = together.missing.read();
  return 'value' in all && (lacksPlace(all.value) || ('value' in missing && lacksPlace({ gaps: missing.value }))) ? null : now;
}
/** While nobody can tell where a transfer lies there is no sum of now, and the last whole one stands with its time. */
const isUndecided = (get: Get): boolean => {
  const all = get(money.have);
  return 'value' in all && all.value.undecided === true;
};
const seenAccount = remembered('account', together.drawnAccount, {
  stays: true,
  // trading answers first: until the other places did, the sum is still the last one that was whole
  fill: (get, now, last) =>
    now.everything === undefined &&
    last.everything !== undefined &&
    (get(money.have).is === 'loading' || get(together.total).is === 'loading' || isUndecided(get))
      ? { ...now, everything: last.everything }
      : null,
  keep: (now) => (now.everything === undefined || now.part ? null : whole(now)),
});
const withoutTrading = (get: Get): boolean => {
  const all = get(money.have);
  return 'value' in all && lacksTrading(all.value);
};
const seen: Plug['seen'] = {
  account: seenAccount,
  holdings: remembered('holdings', then.holdings, {
    stays: true,
    fill: (get, _, last) => (withoutTrading(get) ? last : null),
    keep: whole,
  }),
  positions: remembered('positions', account.positions, { stays: true }),
  orders: remembered('orders', account.orders, { stays: true }),
  day: remembered('day', together.change('1D', 'everything'), { stays: true, keep: (now) => (now.misses ? null : whole(now)) }),
  activity: remembered('activity', drawn, { stays: true, keep: lastWeeksOf }),
};
const line = perKey((range) => remembered(`worth ${range}`, together.worth(range as Range, 'everything'), { keep: whole }));

const slippageNow = derive((get): Known<Slippage> => {
  get(orders.looks);
  const now = get(ownSlips),
    share = (bps: string | null): string | null => (bps === null ? null : mul(bps, '0.0001', 'floor')),
    close = access.status()?.closeSlippageBps;
  return {
    is: 'known',
    value: {
      ...slipsIn('value' in now ? now.value : null),
      most: { open: share(orders.slipCap()), close: share(close == null ? null : String(close)) },
    },
    at: 0,
  };
});

/** How the next trade in a market would stand. Asking reads it, and every read of a market tells whoever watches. */
const setting = perKey((id: MarketId) =>
  derive((get): Known<Setting> => {
    get(orders.looks);
    const now = orders.leverage(id);
    if (now)
      return {
        is: 'known',
        value: { leverage: str((dec(String(now.leverageBps)) ?? ZERO) / 10_000n), marginMode: now.marginMode },
        at: orders.seen(id)?.at ?? Date.now(),
      };
    return orders.reads(id) ? { is: 'loading' } : { is: 'unknown', why: 'The leverage in this market can’t be read right now.' };
  }),
);

/** The exchange says it of itself. Somebody without an account may only read its public list, which says it too. */
const practice = (): boolean => access.status()?.venue.practice ?? market.prices.read() === 'real';
const madeOne = () => reloadVenueReads(`next-made-wallet:${userId.read()}`);
const settings = createSettings();
const person = later(async () => {
  const [{ createPerson }, { ownWallet }] = await Promise.all([import('./you'), import('./door/own-wallet')]);
  return createPerson({
    api: () => api.read(),
    userId,
    own,
    said: derive((get) => {
      const user = get(userId);
      const now = user === null ? null : get(madeWallet(user));
      return now ? map(told(now, 'Your wallet can’t be read right now.'), ({ value }) => value) : LOADING;
    }),
    readAgain: madeOne,
    settle: () => ownWallet(api.read(), madeOne),
    picking,
    trading: access,
  });
});
const acts = later(async () => {
  const [{ createActs }, { everyStop }, { stopsToo }, { sharedCardsStop }, now] = await Promise.all([
    import('./you/acts'),
    import('./you/every-stop'),
    import('./protected/stop-all'),
    import('./rooms/card/stop'),
    person.get(),
  ]);
  return createActs({
    api: () => api.read(),
    userId,
    changed: () => reloadVenueReads('venue-markets', `next-me:${userId.read()}`),
    settings: settings.set,
    freezesHere,
    // Whatever can go on spending without a new signature of its owner needs its stop in here.
    stopsToo: everyStop([stopsToo(protectedMoney), sharedCardsStop({ api: () => api.read(), userId, runs: nextDoor })]),
    person: now,
  });
});
const you = personLater(person, acts, { api: () => api.read(), userId, own, settings });
/** What the signs at the name say. Null: nobody has said it yet. */
const saysFrozen = (): boolean | null => {
  const now = you.standing.read();
  return 'value' in now ? now.value.is === 'frozen' : null;
};
const isFrozen = frozenNow({
  userId: () => userId.read(),
  said: saysFrozen,
  watch: (hear) => you.standing.watch(hear),
  ask: async (signal) => {
    const it = await import('@intafaced/contracts/identity-auth-procedures');
    const now = await api.read().call(it.IDENTITY_AUTH_SELF_FREEZE_STATUS, undefined, { signal });
    return now.ok ? now.data.frozen : null;
  },
  again: () => person.here()?.behind.reads.freeze.again(),
});
/** How the desk looked last, for the first moment of the next visit. */
const lastPicture = createLastPicture({
  userId,
  visits: derive((get) => {
    const now = get(account.who);
    return 'value' in now && now.value.as === 'visitor';
  }),
  account: riskScope,
  hidden: derive((get) => {
    // As long as nobody can say it, they are.
    const now = get(settings.now);
    return !('value' in now) || now.value.hideAmounts !== false;
  }),
  fresh: derive((get) => get(userId) === null || ofNow(get, seen)),
  trades: derive((get) => tradesOf(get, account)),
  lies: derive((get) => liesOf(get, then.holdings)),
});

const liveDangers = withFailed(risk.dangers, owned);
const devicePushWays: Live<readonly NoticeWay[]> = derive((get): Known<readonly NoticeWay[]> => {
  const state = get(you.telling);
  if (!('value' in state)) return state;
  const push = state.value.ways.find((w) => w.way === 'push');
  const value: readonly NoticeWay[] =
    push && push.state === 'on' && push.here === true ? [{ id: 'push', state: 'on', words: push.words }] : [];
  return { ...state, value };
});
const lineKept = keeper(riskScope, { visitor: false });
/** What their orders usually came to, from the moment money left trading. */
const usualSize = lineKept<UsualKept | null>('usual-size', null);
const soldFrom = { fills: account.readFills, quote: market.quote, markets: market.markets };
const lineOn = oneLineOn();
/**
 * What the one sentence on Home, the desk and the phone is told from. It comes in a file of its own right behind the first picture, which keeps the
 * sentence's place until then.
 */
const sentences = later(async () => {
  const { createHeldBack, createLines, createLoanLine, createSafeMoneyPart, createSoldLine, createStopSold, EMPTY_NOTICE_MEMORY } =
    await import('./lines/sentences');
  const safeMoney = createSafeMoneyPart({
    mode: () => (practice() ? 'practice' : 'test'),
    who: account.who,
    store: safeMoneyStore,
    bills,
    have: money.have,
    risked: (get) => account.orNull(get(account.risked)),
    venueMarkets: (get) => account.orNull(get(account.ownListing)),
    tradingWithdrawable,
    tradingStays: (get) => stays(get(venueStatus).up),
    tradingComing: (get) =>
      [get(account.risked), get(account.ownListing), account.summary(get), account.mode(get)].some(
        (one) => 'missing' in one && one.missing === 'loading',
      ),
    ways: liveMoney.ways,
    moves: liveMoney.moves,
    leftRead,
    explained: derive((get) => {
      const explained = get(then.explained);
      if (explained !== true || !practice() || get(safeMoneyUser) === null) return explained;
      return dailyWinPrompt(get(payPlan));
    }),
    trades,
    platformFeeBps: () => venueStatus.read().up?.builder?.feeBps ?? null,
    moneyPreview: (draft) => liveMoney.preview(draft),
    goesWithout: risk.goesWithout,
    saveError: safeMoneyRemote.saveError,
    retry: safeMoneyRemote.retry,
  });
  /** What only their own daily limit or "done" kept from leaving, for the sentence about it on Home. */
  const heldBack = createHeldBack({
    ...soldFrom,
    kept: lineKept<HeldBack | null>('held-back', null),
    preview: (draft) => plug.preview(draft, 'comparison'),
    rules() {
      const [loss, pause, count] = [keptRules.loss.read(), keptRules.pause.read(), keptRules.count.read()];
      return has(loss) && has(pause) && has(count) ? { loss: loss.value, pause: pause.value, count: count.value } : null;
    },
    whose: riskScope.read,
  });
  const loanNear = createLoanLine({
    owes: (get) => {
      const rows = account.balances(get);
      return !has(rows) && rows.missing === 'unread' ? null : signOf(dollarsAt(get)?.owed ?? '0') > 0;
    },
    loan: account.loan,
    whose: account.whose,
  });
  const oneLine = createLines({
    on: lineOn,
    mode: () => (practice() ? 'practice' : 'test'),
    whose: account.whose,
    account: money.ownAccount,
    positions: account.positions,
    orders: account.orders,
    markets: market.markets,
    quotes: market.quotes,
    dangers: liveDangers,
    bills,
    holds: orders.holds,
    trades,
    fills: account.fills,
    usualStop,
    places: liveMoney.places,
    gaps: money.gaps,
    rules: ownRules.rules,
    leaving,
    worstDay: liveWorstDay,
    stops: risk.sharedStops,
    silence: safeMoneyStore.silence,
    dayOffered: safeMoneyStore.dayOffered,
    noticed: lineKept<NoticeMemory>('one-line-noticed', EMPTY_NOTICE_MEMORY),
    noticeWays: devicePushWays,
    permission: () => readPermission(browserHost()),
    extraLines: [loanNear, safeMoney.line, createSoldLine(soldFrom), heldBack.line],
  });
  return { safeMoney, heldBack, ...oneLine, stopSold: createStopSold(soldFrom) };
});
const NO_SAFE_STATUS: Known<SafeMoneyStatus> = {
  is: 'known',
  value: {
    configured: false,
    explicitTarget: null,
    billsTotal: null,
    target: null,
    suggestedFromBills: null,
    extraCushion: '0',
    outsideSafe: null,
    inTransitToSafe: '0',
    shortfall: null,
    covered: false,
    singleBalanceExchange: false,
    maxSafeWithdraw: null,
    moveOffer: null,
    unknownReason: null,
  },
  at: 0,
};
const NO_LINE: Known<null> = { is: 'known', value: null, at: 0 };
const NO_SOON: Known<'no'> = { is: 'known', value: 'no', at: 0 };
/** A visitor has no personal sentences or safe-money status, so never download the sentences chunk until signed in. */
const forSignedIn = <T>(empty: Known<T>, source: Live<T>): Live<T> => derive((get) => (get(userId) === null ? empty : get(source)));

/** What they set is there at once. What it comes to is worked out with the sentences. */
const safeMoney: SafeMoneyPart = {
  setting: safeMoneyStore,
  status: forSignedIn(
    NO_SAFE_STATUS,
    sentences.live((part) => part.safeMoney.status),
  ),
  line: forSignedIn(
    NO_LINE,
    sentences.live((part) => part.safeMoney.line),
  ),
  setTarget: (amount) => safeMoneyStore.setTarget(amount, Date.now()),
  addPot: (name, amount) => safeMoneyStore.addPot?.(name, amount, Date.now()) ?? false,
  removePot: (id) => safeMoneyStore.removePot?.(id, Date.now()) ?? false,
  checkMove(draft) {
    const here = sentences.here();
    if (here) return here.safeMoney.checkMove(draft);
    const into =
      draft && safeMoneyUser.read() !== null
        ? intoTrading({ ...draft, amount: draft.amount === 'all' ? liveMoney.preview(draft).amount : draft.amount })
        : null;
    return into === null ? CLEAR_MOVE : unreadMove('target', into, false, 'Your safe money and bills are still loading.');
  },
  spare: () => sentences.here()?.safeMoney.spare?.() ?? null,
  dismiss: (line) => safeMoneyStore.dismiss(line, Date.now()),
  markWinHandled: (at) => safeMoneyStore.markWinHandled(at ?? Date.now()),
  saveError: safeMoneyRemote.saveError,
  retry: safeMoneyRemote.retry,
};
const lines: Lines = lineOn
  ? {
      on: true,
      now: forSignedIn(
        NO_LINE,
        sentences.live((part) => part.lines.now),
      ),
      soon: forSignedIn(
        NO_SOON,
        sentences.live((part) => part.lines.soon!),
      ),
      worstDay: liveWorstDay,
      stops: risk.sharedStops,
      withDraft: (draft, preview) => sentences.here()?.lines.withDraft?.(draft, preview) ?? null,
      ignore: (line) => sentences.here()?.lines.ignore(line),
      dismiss: (line) => sentences.here()?.lines.dismiss(line),
    }
  : { on: false, now: still({ is: 'known', value: null, at: 0 }), withDraft: () => null, ignore: () => {}, dismiss: () => {} };

/** Nobody has to look at a sentence for the notice of a trade near liquidation to go out. A file that didn't come is asked for again. */
const SENTENCES_AGAIN_MS = 20_000;
function startSentences(): () => void {
  let over = false;
  let started = false;
  let stop = (): void => {};
  const go = (): void =>
    void sentences.get().then(
      (part) => {
        if (!over) stop = part.start();
      },
      () => {
        if (over) return;
        const again = setTimeout(go, SENTENCES_AGAIN_MS);
        stop = () => clearTimeout(again);
      },
    );
  const check = (): void => {
    if (over || started || userId.read() === null) return;
    started = true;
    go();
  };
  check();
  const stopUser = userId.watch(check);
  return () => {
    over = true;
    stopUser();
    stop();
  };
}

/** Whether it had something to say, for the place that is kept for it at the next visit. */
const said = remembered('said', createSaid(lines, safeMoney.status));

const goingTests = kept<readonly LabGoing[]>('lab-going', []);
const tradeNotes = later(() => import('./notes').then(({ notes }) => notes));
const labEngine = later(async () => {
  const { createLab } = await import('./lab');
  return createLab({
    api: () => api.read(),
    userId,
    going: goingTests,
    read: (key, load, everyMs, retryMs) => read(key, load, everyMs, undefined, retryMs),
    answered,
    again: reloadVenueReads,
  });
});
/** A test they said yes to waits for its past prices: it goes on in whatever room they open the app, and not only in its own. */
const wakesLab = (): void => {
  if (userId.read() !== null && waitsNow(goingTests.read()).length) void labEngine.get().catch(() => undefined);
};
userId.watch(wakesLab);
wakesLab();

/** The dollars in the trading account, as the exchange says them. */
function dollarsAt(get: Get) {
  const rows = account.balances(get);
  return has(rows) ? rows.value.find((one) => one.asset === 'USDC') : undefined;
}
/** The rooms that came later, in one part. None of them is named here: `rooms/index.ts` has the list. */
const rooms = later(async () => {
  const { createRooms } = await import('./rooms');
  return createRooms({
    api: () => api.read(),
    userId,
    address: derive((get) => get(walletNow).address?.toLowerCase() ?? null),
    made: derive((get) => get(madeNow)?.wallet?.address.toLowerCase() ?? null),
    brought: derive(broughtName),
    shut: derive(shutNow),
    connect: (address) => access.acting().connect(address),
    running: nextDoor,
    sign,
    sends: walletSends,
    pay: payFrom,
    quiet: paysItself,
    next: nextFrom,
    async reach(address, chainId) {
      if (walletNow.read().chainId !== chainId) await wallet.switchNetwork(chainId);
      return nodeFor(address, chainId);
    },
    async finds(address, chainId, contract) {
      const code = await nodeFor(address, chainId)?.('eth_getCode', [contract, 'latest']).catch(() => null);
      return typeof code === 'string' ? code !== '0x' : null;
    },
    alone: (address, work) => alone(navigator.locks, address, work, true),
    read,
    again: reloadVenueReads,
    // A loan changes the dollars in trading too.
    moved: () => {
      askWallet();
      reloadAllVenueReads();
    },
    acting: access.acting,
    mayLeave: derive((get) => dollarsAt(get)?.free ?? null),
    apart,
    loanToPay: kept<Dec | null>('loan-to-pay', null),
    lends: derive((get) => dollarsAt(get)?.owed !== undefined),
    opens: connect,
    choose: () => pick(true),
    openOurs,
    fee: {
      now() {
        const mine = connected(),
          on = access.status();
        if (!mine || !on) return null;
        if (!on.builder) return { bps: '0', most: '0', agreed: true };
        const agreed = access.feeAgreed(mine);
        return agreed === null ? null : { bps: on.builder.feeBps, most: mostOfOurs(on) ?? on.builder.feeBps, agreed };
      },
      look: () => access.look(),
      agree: () => allow('fee'),
    },
  });
});

const plug: Plug = {
  get spreads() {
    return venueStatus.read().up?.spreads === true ? spreads : undefined;
  },
  overTime,
  /** The venue itself says when its balances and orders are play money. */
  get mode() {
    return practice() ? 'practice' : 'test';
  },
  who,
  trails: derive((get): Known<boolean> => ({ is: 'known', value: get(venueStatus).up?.trailsStops === true, at: 0 })),
  stopEntries: {
    ...derive((get): Known<boolean> => {
      const up = get(venueStatus).up;
      return { is: 'known', value: up?.entersOnTrigger === true && up.exitsOnTriggerEntry === true, at: 0 };
    }),
    reader: reader.stopEntry,
  },
  manyTargets: derive((get): Known<boolean> => ({ is: 'known', value: get(venueStatus).up?.severalTargets === true, at: 0 })),
  markets: reader.tells(market.markets),
  quotes: market.quotes,
  quote: market.quote,
  book(id, group, beside) {
    if (!beside) orders.front(id);
    return market.book(id, group, beside);
  },
  prints: market.prints,
  candles: market.candles,
  longAgo,
  lately: market.lately,
  interestSince: market.interestSince,
  hourlyRsi: market.hourlyRsi,
  dates: bigDates,
  account: together.ownAccount,
  worth: (range, of) => (of === 'everything' ? line(range) : then.worth(range, of)),
  change: together.change,
  changeUntil: together.changeUntil,
  changeSince: together.changeSince,
  fees: together.fees,
  began: together.began,
  holdings: then.holdings,
  owned,
  seen: { ...seen, said },
  money: plugMoney,
  safeMoney,
  spend: spendPart(spend),
  ownWallets,
  lastPicture: lastPicture.keep,
  /** Only play money can be a copy. One that stood at the last visit says so before the exchange has. */
  get copy() {
    const last = access.status() ? null : copied.seen.read();
    return practice() || (last && 'value' in last && last.value.at === 'copied') ? copied : undefined;
  },
  get real() {
    return practice() ? realTrades : undefined;
  },
  /** Only where the money isn't real does anybody get more of it, or begin again. */
  get runs() {
    return practice() ? runs : undefined;
  },
  nextDoor,
  payFills,
  payPlan,
  async previewBill(bill) {
    const who = safeMoneyUser.read();
    if (!who || access.status()?.venue.practice !== true) return null;
    const { previewBill } = await import('./rooms/payday/plan');
    return previewBill(who, bill);
  },
  async editPayday(change) {
    const who = safeMoneyUser.read();
    const plan = payPlan.read();
    if (!who || access.status()?.venue.practice !== true || plan.is !== 'known' || !plan.value.weekly) return false;
    const { edit } = await import('./rooms/payday/plan');
    return edit(who, change);
  },
  readPayHistory: (address, signal) =>
    import('./rooms/payday/index.ts').then(({ readPayHistory }) => readPayHistory(api.read(), address, signal)),
  positions: openTrades,
  orders: account.orders,
  fills: account.fills,
  trades,
  records,
  deal: lazyDeals(() => import('./deal').then(({ createDeal }) => createDeal(orders))),
  notes: {
    read: tradeNotes.live((now) => now.read),
    write: (note, was, whose) => asks(tradeNotes, UNSENT)((now) => now.write(note, was, whose)),
  },
  measured: lazyLive(() => import('./measured').then(({ measured }) => measured)),
  past: account.past,
  events: eventsWith(account.events),
  dangers: liveDangers,
  dangersWith: risk.dangersWith,
  leaving,
  walkAway,
  async watchAway() {
    const { address } = owner.read();
    if (!address) return null;
    return import('./risk/away').then(({ watchAway }) => watchAway(api.read(), address)).catch(() => null);
  },
  lines,
  stopSold: forSignedIn(
    { is: 'known', value: { is: 'none' as const }, at: 0 },
    sentences.live((part) => part.stopSold),
  ),
  shared,
  pay,
  fromWallet: { ...fromWallet, sends: derive((get): Known<boolean> => ({ is: 'known', value: get(walletSends), at: 0 })) },
  protected: protectedMoney,
  holds: orders.holds,
  told: orders.told,
  became: orders.became,
  noticeScope: noticeScope(riskScope),
  watchlist,
  bills,
  kept,
  slippage: {
    ...slippageNow,
    set: (next) => void ownSlips.set(slipsIn(next)),
  },
  previewChanges,
  setting,
  marginFor: orders.marginFor,
  lasts: lasting.lasts,
  warmLasts: lasting.shown,
  tried(draft, answer) {
    const whose = riskScope.read();
    void sentences.get().then(
      ({ heldBack }) => riskScope.read() === whose && heldBack.tried(draft, answer),
      () => undefined,
    );
  },
  usualStop,
  usualSize,
  unsent,
  reading: lazyLive(() =>
    import('./reading').then(({ createReading }) => createReading(() => (access.status()?.venue.practice ? ownCopy.now : undefined))),
  ),
  whatIf: (prices, draft) => whatIf(prices, risk.after(draft)),
  say(text, here, how) {
    const said = saying(text, here, how);
    if (said.draft) lasting.soon(said.draft);
    return said;
  },
  waits: waiting.waits,
  daily: theDay,
  scanAlerts,
  person: you,
  replay: replayLater(
    later(() => import('./replay').then(({ createReplay }) => createReplay(() => api.read(), owner))),
    owner,
  ),
  alone: { ...byItself, settled },
  also,
  lab: labLater(labEngine),
  follow: followLater(
    later(async () => {
      const [{ createFollow }, { movesToIdea }] = await Promise.all([import('./follow'), import('./money/ideas-moves')]);
      return createFollow({
        api: () => api.read(),
        userId,
        read: (key, load, everyMs, retryMs) => read(key, load, everyMs, undefined, retryMs),
        answered,
        again: reloadVenueReads,
        copying: {
          ...signsHere,
          runs: (user) => ideaReads.list(user, true),
          alone: byItself,
          asks: kept<readonly CopyBegun[]>('follow-asks', []),
          moves: movesToIdea,
        },
      });
    }),
  ),
  cardAsks: lazyLive(() => import('./rooms/card/asks').then((m) => m.cardAsks({ api: () => api.read(), userId, read, running: nextDoor }))),
  backsWait: lazyLive(() =>
    import('./rooms/get-paid/waits').then((m) =>
      m.backsWait({
        api: () => api.read(),
        userId,
        address: derive((get) => get(walletNow).address?.toLowerCase() ?? null),
        quiet: paysItself,
        read,
        running: nextDoor,
      }),
    ),
  ),
  intoWaits: lazyLive(() =>
    import('./rooms/get-paid/waits').then((m) => m.intoWaits({ api: () => api.read(), userId, read, running: nextDoor })),
  ),
  shopAsks: lazyLive(() => import('./rooms/shop/asks').then((m) => m.shopAsks({ api: () => api.read(), userId, read }))),
  more: {
    rooms: rooms.live((now) => now.rooms),
    goes: rooms.live((now) => now.goes),
    holds: rooms.live((now) => now.holds),
    part: async (name) => (await rooms.get()).part(name),
  },
  rest: { ...createRest(trades, orders.preview, { now: reader.came.read, answers: reader.answers }, pay.now, plugMoney), ...ownRules },
  ...whileLooking(withVisitors.now, {
    preview(draft, detail) {
      if (coinStops.isMine(draft)) return opensFirst(coinStops.preview(draft));
      const isCoin = coins.isMine(draft);
      const then = opensFirst(isCoin ? coins.preview(draft) : withoutAccount(draft, orders.reckoned(draft)));
      const whole = detail === 'comparison' ? then : risk.withImpact(draft, then);
      return isCoin ? whole : orders.asRead(draft, whole);
    },
    review(draft, along) {
      if (coinStops.isMine(draft)) return coinStops.review(draft);
      if (coins.isMine(draft)) return coins.review(draft);
      return along === 'lasts' ? lasting.beside(draft, waiting.review(draft)) : waiting.review(draft);
    },
    send: (reviewed, underway) =>
      unsent.sends(reviewed.draft, () => {
        const [coinStop, coin] = [coinStops.made(reviewed), coins.made(reviewed)];
        // One press without a review is for perpetuals alone (`REVIEW_FIRST` in `base/at-once.ts`, which the start file doesn't carry).
        if (underway?.atOnce && (coinStop || coin))
          return Promise.resolve({ result: 'refused', code: 'next.review_first', words: 'Nothing was sent.' });
        if (coinStop) return lastPicture.sends(() => coinStops.send(reviewed, underway));
        // A coin's own way out can't be stopped from here.
        if (coin) underway?.left();
        const sentFor = riskScope.read();
        return (coin ? lastPicture.sends(() => coins.send(reviewed)) : waiting.send(reviewed, underway)).then((answer) => {
          const { draft } = reviewed;
          if (
            answer.result === 'accepted' &&
            draft.do === 'open' &&
            draft.size.in === 'risk' &&
            sentFor !== null &&
            riskScope.read() === sentFor
          )
            lastRisk.set(draft.size.amount);
          if (answer.result === 'refused' && sentFor !== null && riskScope.read() === sentFor)
            sentences.here()?.heldBack.refused(draft, answer.code);
          return answer;
        });
      }),
  }),
};

/** Sign-in, sign-up and recovery flows live in their own chunk so opening Home, Markets, Desk or a Coin page never downloads or parses them. */
const doorLater = later(async () => {
  const [{ createDoor }, { takeFromMail }, { ownWallet }] = await Promise.all([
    import('./door'),
    import('./door/from-mail'),
    import('./door/own-wallet'),
  ]);
  return createDoor({
    api: () => api.read(),
    signedIn: () => userId.read() !== null,
    watch(onChange) {
      const stops = [userId.watch(onChange), endedByFreeze.watch(onChange)];
      return () => stops.forEach((stop) => stop());
    },
    endedByFreeze: () => toldAtTheDoor() || endedByFreeze.read(),
    arrive: pageSession.commit,
    look: () => pageSession.retryRestore(),
    wallet: () => whileMaking(() => ownWallet(api.read(), madeOne, () => pick(true))),
    fromMail: () => takeFromMail(location, (to) => history.replaceState(history.state, '', to)),
    leads: (code) => import('./rooms/group/door').then((m) => m.leads(api.read(), code)).catch(() => null),
  });
});
const door: AtDoor = {
  door: doorLater.live((part) => part.door),
  removal: doorLater.live((part) => part.removal),
  enter(order) {
    const here = doorLater.here();
    if (here) return here.enter(order);
    return doorLater.get().then(
      (part) => part.enter(order),
      () => ({ result: 'refused' as const, code: 'next.not_loaded', words: LOST.words }),
    );
  },
};

/** Keeps this browser's Web Push subscription isolated across sign-out and account switches. */
function startPushOwnerGuard(): () => void {
  const { telling } = you;
  const sync = (): void => {
    const uid = userId.read();
    const toldNow = telling.read();
    const pushWay = toldNow && 'value' in toldNow ? (toldNow.value.ways.find((w) => w.way === 'push') ?? null) : null;
    void reconcilePushOwner(uid, pushWay, undefined, api.read()).then((again) => again && alerts.again('ways'));
  };
  sync();
  const stopUser = userId.watch(sync);
  const stopTelling = telling.watch(sync);
  return () => {
    stopUser();
    stopTelling();
  };
}

/**
 * Opens the contract for whoever is signed in, and the door for who isn't yet. `visitor`: it opens before anybody has said who this is, for somebody
 * who was never signed in here. `stop` ends everything it started.
 */
export function openPlug(visitor = false): { plug: Plug; door: AtDoor; stop(): void } {
  if (visitor) beginAsVisitor();
  // A link to somebody's trade leaves the address before anything else reads it.
  watchSharedTrades();
  const payLinks = watchPayLinks(
    derive((get) => {
      const { session, restoring, restoreFailed } = get(signIn);
      return session?.userId ?? (restoring || restoreFailed ? undefined : null);
    }),
  );
  // An address that opens somebody's account needs all of it: asked for only once that room stands, its answers would come a file later.
  const startAt = visitAt(location).room;
  if (startAt === 'door') void doorLater.get().catch(() => undefined);
  if (!visitor && ['account', 'alerts'].includes(startAt)) for (const one of [person, around, acts]) void one.get().catch(() => undefined);
  const stops = [
    payLinks,
    remember(),
    lastPicture.start(),
    startCandlesKept(),
    startListsKept(),
    startWallet(),
    access.start(),
    orders.start(),
    waiting.start(),
    reader.start(),
    () => noting?.(),
    sending.start(),
    startSentences(),
    startPushOwnerGuard(),
    lastPicture.follow(),
    keepWayOut(userId),
  ];
  return {
    plug,
    door,
    stop() {
      for (const stop of stops) stop();
    },
  };
}
