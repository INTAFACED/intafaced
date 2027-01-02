// What a run really looked at. A rule that never met what it judges is as green as one that holds, so a run counts for each rule how often it was put to
// the test, and a rule at 0 is "not tested", never "fine".
import { changes, turnsAround } from './judge.mjs';

const of = (state, key) =>
  state.metadata.snapshots.find((one) => one.value && typeof one.value === 'object' && key in one.value)?.value ?? null;
const some = (list) => (list?.length ?? 0) > 0;

const NEXT = 'apps/customer/src/next';
const [ONE_CLICK, TICKET] = [`${NEXT}/ui/desk/one-click.feature.ts`, `${NEXT}/ui/desk/parts/order.feature.ts`];
const ORDERS = `${NEXT}/live/orders`;
const [MONEY, HOME] = [`${NEXT}/live/money/money.feature.ts`, `${NEXT}/ui/glass/home.feature.ts`];

/**
 * Each rule in words. `as`: what it is called in `agrees` of rules.ts, where being wrong for a moment is no fault yet. `in`: the only places that show it, of `desk`, `phone`, `money` and `two`, where two people sign in one after the other. What is wrong about money or an order is `private`: this repository is public, and until it is repaired it could show a way to lose
 * money. What anybody sees on the screen is not.
 * `keeps`: the promises it tries to break, each as the record's path and the exact words of its `never` line, which `pnpm feature` then marks. Only where
 * the rule turns red for whatever the whole sentence forbids: for half a sentence leave it out, as a false "tested" is worse than none.
 */
export const RULES = {
  positionsAreReal: { is: 'The open trades on the desk are not those at the exchange', private: true, as: 'positions' },
  talliesAreReal: { is: 'The number beside Positions is not how many trades are open', private: true, as: 'tallies', in: ['desk'] },
  ordersAreReal: { is: 'The waiting orders on the desk are not those at the exchange', private: true, as: 'orders' },
  stopsAreReal: { is: 'A stop on the desk is not the one at the exchange', private: true, as: 'stops' },
  goneIsGone: { is: 'A trade that ended while the line was cut still stands there', private: true, as: 'gone' },
  availableIsReal: { is: 'Available is not what the exchange lets them use', private: true, as: 'free', in: ['desk', 'phone'] },
  worthIsReal: { is: 'What the account is worth is not what the exchange says', private: true, as: 'worth' },
  walletIsReal: { is: 'The dollars in their own wallet are not those on the chain', private: true, as: 'wallet', in: ['money'] },
  everythingIsReal: {
    is: 'Everything they have is not what the exchange and the chain hold',
    private: true,
    as: 'everything',
    in: ['money'],
    keeps: [[HOME, 'One dollar counts once.']],
  },
  onItsWayOnce: {
    is: 'Dollars on their way are counted twice, or not at all',
    private: true,
    as: 'way',
    in: ['money'],
    keeps: [
      [MONEY, 'Money between two own places counts once.'],
      [HOME, 'One dollar counts once.'],
    ],
  },
  movesOnlyAfterYes: { is: 'Dollars left without a yes of their own', private: true, in: ['money'] },
  reviewedIsMoved: { is: 'Dollars left that are not those in the review', private: true, in: ['money'] },
  leavesOnce: { is: 'The same dollars left twice', private: true, in: ['money'] },
  spendIsThere: { is: 'You can spend says more than is there', private: true, as: 'spend', in: ['money'] },
  unknownIsNoZero: { is: 'Money that could not be read stands there as nothing', private: true, in: ['money'] },
  sentOnlyAfterYes: {
    is: 'An order left without a press of its own',
    private: true,
    keeps: [
      [ONE_CLICK, 'One press is one order, double or not.'],
      [ONE_CLICK, 'On the phone only a hold sends.'],
      [ONE_CLICK, 'No key sends while somebody types.'],
      [TICKET, 'A price, a letter or a panel sends nothing: only the review does, or one-click trading.'],
      [`${ORDERS}/close.feature.ts`, 'It only ever makes a trade smaller.'],
    ],
  },
  reviewedIsSent: {
    is: 'An order left that is not the one in the review',
    private: true,
    keeps: [[ONE_CLICK, 'Size, side, stop and a market order’s worst price stand beside the key.']],
  },
  turnsWhenFlat: {
    is: 'A trade was turned around before its old side was closed, or without its stop',
    private: true,
    keeps: [
      [
        `${ORDERS}/turn.feature.ts`,
        'The close goes first, and only closes. The other side opens only when nothing is open any more, its stop signed with it.',
      ],
    ],
  },
  changesOnlyAfterYes: {
    is: 'A stop was set or an order cancelled without a yes of its own',
    private: true,
    keeps: [[`${ORDERS}/break-even.feature.ts`, 'The offer under a trade opens the review and sends nothing.']],
  },
  stopNeverLeavesUnsaid: {
    is: 'A cancel took a stop with it and did not say so',
    private: true,
    keeps: [[`${ORDERS}/open-orders.feature.ts`, 'A stop never leaves with its order without a word.']],
  },
  movedStopStands: {
    is: 'The old stop went before the new one stood',
    private: true,
    keeps: [
      [`${ORDERS}/stop-and-target.feature.ts`, 'Moving it never leaves the trade bare in between.'],
      [`${ORDERS}/break-even.feature.ts`, 'The new stop stands before the old one goes.'],
    ],
  },
  exitsPointOut: { is: 'An exit would make a trade larger', private: true },
  noExitWithoutTrade: { is: 'An exit waits although its trade is gone', private: true, as: 'exits' },
  sentWithStopHasStop: {
    is: 'A trade sent with a stop has none',
    private: true,
    keeps: [
      [TICKET, 'A stop signed with an entry goes with it or the order doesn’t go.'],
      [`${ORDERS}/open-orders.feature.ts`, 'A cancel after a partial fill leaves the filled part protected.'],
    ],
  },
  nothingOfAnother: { is: 'Somebody sees what belongs to the one who signed out', private: true, as: 'strangers', in: ['two'] },
  actsAsWhoIsIn: { is: 'An order left in the name of somebody who had signed out', private: true, in: ['two'] },
  ourStepsWork: { is: 'A step of Bombadil itself finds its button gone', private: false },
  nothingReadsNonsense: { is: 'The screen shows NaN, undefined or null', private: false },
  nothingCrashes: { is: 'The screen says that something went wrong', private: false },
  neverEmpty: { is: 'The page stays empty', private: false, as: 'filled' },
  noSideways: { is: 'The page is wider than its window', private: false, as: 'width' },
  staysSignedIn: { is: 'Somebody is signed out without asking', private: false },
  waitingEnds: { is: 'A wait has no end', private: false },
  noUncaughtExceptions: { is: 'The app broke with an error nobody caught', private: false },
  noUnhandledPromiseRejections: { is: 'An answer that failed was handled by nobody', private: false },
};

/** Unknown stays unknown: `Number(null)` would be a zero. */
const sumOf = (...all) => all.reduce((sum, one) => sum + (one === null || one === undefined || one === '' ? NaN : Number(one)), 0);
const dollars = (n) =>
  `${Number(n.toFixed(2)) < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** All that is theirs, as rules.ts adds it up in the page, where nothing can be imported. */
const wholeOf = ({ total, coins, positions, wallet, prices }) =>
  sumOf(total, coins, ...positions.map((p) => p.pnl), wallet?.dollars, wallet?.way, sumOf(wallet?.eth) * sumOf(prices?.ETH)) +
  (wallet?.apart?.eth ? wallet.apart.dollars + wallet.apart.eth * sumOf(prices?.ETH) : (wallet?.apart?.dollars ?? 0));
const everything = ({ money, truth }) => {
  const whole = wholeOf(truth);
  return { shows: money.everything, who: 'the exchange and the chain', least: whole - sumOf(truth.wallet?.paying), most: whole };
};
/**
 * The amounts that a rule held against each other, from the `seen` of a fault, by its `as`: what the page showed, and who held how much. What was sent and
 * is in no block yet may be off the page already, so that is from `least` to `most`. These are amounts: only the sealed report.md may say them.
 */
const AMOUNTS = {
  free: ({ free, leaving, truth }) => ({
    shows: free,
    who: 'the exchange',
    did: leaving ? 'let them take out' : 'let them use',
    most: sumOf(leaving ? truth.leaves : truth.free),
  }),
  worth: ({ money, noCoins, truth }) => ({
    shows: money.trading,
    who: 'the exchange',
    most: sumOf(truth.total, noCoins ? 0 : truth.coins, ...truth.positions.map((p) => p.pnl)),
  }),
  wallet: ({ money, path, truth: { wallet, prices } }, phone) => {
    // The phone's Money room has one line for the whole wallet, with the coin in it that pays the network.
    const most = sumOf(wallet?.dollars, phone && path === '/money' ? sumOf(wallet?.eth) * sumOf(prices?.ETH) : 0);
    return { shows: money.wallet, who: 'the chain', least: most - sumOf(wallet?.paying, wallet?.entering), most };
  },
  everything,
  way: (seen) => ({ ...everything(seen), more: `, ${dollars(sumOf(seen.truth.wallet?.way))} of it on its way` }),
  spend: ({ money, truth }) => ({ shows: money.canSpend, who: 'the chain', most: sumOf(truth.wallet?.dollars) }),
};
/** What the page showed, what was true, by how much it was off and for how long, in one line. Null where a rule compares no amount, or one isn't known. */
export function amountsOf(rule, seen, phone = false) {
  const as = RULES[rule]?.as;
  if (!seen?.truth || !Object.hasOwn(AMOUNTS, as ?? '')) return null;
  const { shows, who, did = 'held', most, least = most, more = '' } = AMOUNTS[as](seen, phone);
  const shown = sumOf(shows);
  if (![shown, least, most].every(Number.isFinite)) return null;
  const off = shown > most ? shown - most : shown - least;
  const was = dollars(least) === dollars(most) ? dollars(most) : `between ${dollars(least)} and ${dollars(most)}`;
  const seconds = Math.round((seen.wrongFor?.[as] ?? 0) / 100) / 10;
  return `The page showed ${dollars(shown)}, ${who} ${did} ${was}${more}: ${dollars(Math.abs(off))} too ${off > 0 ? 'much' : 'little'}, for ${seconds} s.`;
}

/** The rules of trading that have nothing to judge where somebody only looks after their money. */
const TRADING = [
  'goneIsGone',
  'positionsAreReal',
  'ordersAreReal',
  'stopsAreReal',
  'reviewedIsSent',
  'sentOnlyAfterYes',
  'sentWithStopHasStop',
  'turnsWhenFlat',
  'changesOnlyAfterYes',
  'stopNeverLeavesUnsaid',
  'movedStopStands',
];
export const belongs = (rule, place, two = false) => {
  const { in: only } = RULES[rule];
  if (two && only?.includes('two')) return true;
  return only ? only.includes(place) : place !== 'money' || !TRADING.includes(rule);
};

/** For each rule, what a state has to hold for the rule to have said something about it. */
const MET = {
  positionsAreReal: (l) => l.positions && some(l.truth?.positions),
  ordersAreReal: (l) => l.orders && some(l.truth?.orders),
  talliesAreReal: (l) => l.tallies?.positions !== null && some(l.truth?.positions),
  stopsAreReal: (l) => l.positions?.some((p) => p.stop) && l.truth?.orders.some((o) => o.role === 'stop_loss' && o.reduceOnly && !o.waits),
  goneIsGone: (l) => l.positions && some(l.truth?.gone) && l.truth.calmFor > 1000,
  availableIsReal: (l) => l.free !== null && l.truth?.free && l.truth.free !== l.truth.total,
  worthIsReal: (l) => l.equity !== null && !!l.truth?.total,
  walletIsReal: (l) => l.walletDollars !== null && !!l.truth?.wallet,
  everythingIsReal: (l) => l.everything !== null && !!l.truth?.wallet && !(l.truth.wallet.way > 8),
  onItsWayOnce: (l) => l.everything !== null && l.truth?.wallet?.way > 8,
  spendIsThere: (l) => l.canSpend !== null && !!l.truth?.wallet,
  unknownIsNoZero: (l) => (l.walletDollars !== null || l.everything !== null) && !!l.truth?.wallet && l.truth.calmFor < 1000,
  reviewedIsSent: (l) => l.review !== null,
  noExitWithoutTrade: (l) => l.truth?.orders.some((o) => o.reduceOnly),
  exitsPointOut: (l) => l.truth?.orders.some((o) => o.reduceOnly && !o.waits) && some(l.truth?.positions),
  waitingEnds: (l) => l.waits > 0,
  // Only after somebody left is there anything of theirs that could stand here.
  nothingOfAnother: (l) => l.strangers && l.truth?.changes > 0,
};

/** The orders of one that left: the first is the entry or the exit itself. */
const ordersOf = ({ intent }) =>
  intent?.kind === 'place_order' ? [intent] : intent?.kind === 'place_orders' ? intent.orders : intent?.order ? [intent.order] : [];
const takes = (one) => /^(cancel|replace|amend)/.test(one.intent?.kind ?? '');
/** A stop or a target that is set or moved on a trade that is open. */
const exits = (one) =>
  /^(stop_loss|take_profit|trailing_stop|move_trigger)$/.test(one.intent?.kind ?? '') ||
  ordersOf(one).some((o) => o.trigger && o.reduceOnly && !o.parentClientOrderKey);
const role = (one, is) => ordersOf(one).filter((o) => o.trigger?.role === is).length;
const adds = (one) => ordersOf(one).some((o) => !o.reduceOnly && !o.trigger);
const lost = (one) => one.went.endsWith('answer lost');
/** What the exchange took of what the browser sent. */
const sent = (is) => (g) => g.orders.some((one) => one.went.startsWith('accepted') && is(one, g));
const moved = (is) => (g) => g.transfers.some((one) => is(one, g));
/** One look at what the exchange holds. */
const held = (is) => (g) => g.held.some((t, i) => is(t, g.held[i - 1] ?? null, g));
const said = (is) => (g) => g.yes.some(is);
const met = (is) => (g) => g.weather.some((w) => is(w, g));
/** What the exchange held when something happened, and what it held a moment later. */
const before = (g, at) => g.held.findLast((t) => t.at <= at) ?? null;
const open = (t, market) => t?.positions.find((p) => p.market === market) ?? null;
const standing = (t, is, market = null) => t.orders.filter((o) => o.role === is && !o.waits && (!market || o.market === market));
const isEntry = (o) => !o.reduceOnly && !o.role;
/** A trade that was there and is smaller or gone, beside an exit that the price had reached. */
const wentOff = (is) =>
  held((t, was) =>
    was?.positions.some((p) => {
      const now = open(t, p.market);
      if (now && Number(now.size) >= Number(p.size)) return false;
      const price = t.prices[p.market.split('-')[0]];
      const up = (p.side === 'long') === (is === 'take_profit');
      return standing(was, is, p.market).some(
        (o) => !t.orders.some((x) => x.ref === o.ref) && (up ? price >= Number(o.price) : price <= Number(o.price)),
      );
    }),
  );
/** A trade that is gone, and the price stands past its forced close. */
const wasForced = (t, p) => {
  const price = t.prices[p.market.split('-')[0]];
  return !!p.liq && !open(t, p.market) && (p.side === 'long' ? price <= Number(p.liq) : price >= Number(p.liq));
};
/** Something happened within so many milliseconds of a jump of the price. */
const jumped = (g, at, ms, coin = null) =>
  g.weather.some((w) => w.kind === 'price' && (!coin || w.coin === coin) && Math.abs(w.at - at) < ms);

/**
 * The situations of a trader's day that matter, each with one look at what a game wrote down anyway. Taken from docs/agents/day.md and the `never` lines of
 * the records about orders, protection and money, not from the code. A rule says how often it looked, and this says in which moments of somebody's day.
 */
export const SITUATIONS = {
  // Entering
  'an order at the market': sent((one) => adds(one) && ordersOf(one)[0].type === 'market'),
  'an order at a limit': sent((one) => adds(one) && ordersOf(one)[0].type === 'limit'),
  'an order with its stop': sent((one) => adds(one) && role(one, 'stop_loss') > 0),
  'an order with a stop and a target': sent((one) => adds(one) && role(one, 'stop_loss') > 0 && role(one, 'take_profit') > 0),
  'an order with two targets': sent((one) => adds(one) && role(one, 'take_profit') > 1),
  'an order that enters on a breakout': sent((one) => ordersOf(one).some((o) => o.trigger && !o.reduceOnly)),
  'several orders with one yes': said((y) => /with \d+ orders/i.test(`${y.words} ${y.label}`)),
  'an order leaves at one press': said((y) => y.how === 'once'),
  // The phone's one-click trading. A reviewed hold names the coin alone.
  'an order leaves at one hold, without a review': said((y) => y.how === 'hold' && /^Hold to (buy|sell|close) [\d.,]+ /i.test(y.words)),
  'a yes by the keyboard': said((y) => y.how === 'key'),
  'a coin is bought or sold': sent((one) => ordersOf(one).some((o) => /-USDC$/.test(o.symbol))),
  'a first order from an empty account': sent((one, g) => adds(one) && before(g, one.at)?.positions.length === 0),
  'a trade is added to': sent((one, g) => {
    const [o] = ordersOf(one);
    const trade = adds(one) && open(before(g, one.at), o.symbol);
    return trade && (trade.side === 'long') === (o.side === 'buy');
  }),
  'an order against their own trade': sent((one, g) => {
    const [o] = ordersOf(one);
    const trade = adds(one) && open(before(g, one.at), o.symbol);
    return trade && (trade.side === 'long') !== (o.side === 'buy');
  }),
  // What stands
  'an order is filled in part': held((t) => t.orders.some((o) => isEntry(o) && Number(o.left) < Number(o.whole))),
  'one order fills in several parts': (g) => {
    const parts = new Map();
    for (const t of g.held) for (const o of t.orders) if (isEntry(o)) parts.set(o.ref, (parts.get(o.ref) ?? new Set()).add(o.left));
    return [...parts.values()].some((all) => all.size > 2);
  },
  'an order waits where a trade is open': held((t) => t.orders.some((o) => isEntry(o) && open(t, o.market))),
  'a stop waits for its entry': held((t) => t.orders.some((o) => o.role === 'stop_loss' && o.waits)),
  'a stop that covers a part of its trade': held((t) =>
    t.positions.some((p) => {
      const all = standing(t, 'stop_loss', p.market).reduce((sum, o) => sum + Number(o.left), 0);
      return all > 0 && all < Number(p.size) * 0.999;
    }),
  ),
  'a trade without a stop': held((t) => t.positions.some((p) => !standing(t, 'stop_loss', p.market).length)),
  'two targets on one trade': held((t) => t.positions.some((p) => standing(t, 'take_profit', p.market).length > 1)),
  'a trailing stop stands': held((t) => t.orders.some((o) => o.trails && !o.waits)),
  'a short beside a long in another market': held((t) => new Set(t.positions.map((p) => p.side)).size > 1),
  'ten trades at once': held((t) => t.positions.length >= 10),
  'isolated and cross side by side': held((t) => new Set(t.positions.map((p) => p.mode)).size > 1),
  'a trade near its forced close': held((t) => t.positions.some((p) => p.liq && Math.abs(Number(p.mark) / Number(p.liq) - 1) < 0.03)),
  // Managing and leaving
  'a trade is closed': said((y) => /close/i.test(y.words) && !/\ball\b|every/i.test(y.words)),
  'half of a trade is closed': said((y) => /half/i.test(`${y.words} ${y.label}`)),
  'every trade is closed at once': said((y) => /close.*\b(all|every\w*)\b/i.test(`${y.words} ${y.label}`)),
  'a trade is turned around': said((y) => /reverse/i.test(`${y.words} ${y.label}`)),
  'a stop is moved': sent(exits),
  'a stop is moved while the price jumps': sent((one, g) => exits(one) && jumped(g, one.at, 3000)),
  'an order is cancelled': sent((one) => /^cancel/.test(one.intent?.kind ?? '')),
  'an order is changed': sent((one) => /^(replace|amend)/.test(one.intent?.kind ?? '')),
  'an order is cancelled after a part filled': sent(
    (one, g) => takes(one) && before(g, one.at)?.orders.some((o) => isEntry(o) && Number(o.left) < Number(o.whole)),
  ),
  'leverage is changed': sent((one) => one.intent?.kind === 'update_leverage'),
  'a trade is liquidated': held((t, was) => was?.positions.some((p) => wasForced(t, p))),
  'a stop closes a trade': wentOff('stop_loss'),
  'a target closes a trade or a part of it': wentOff('take_profit'),
  // When something goes wrong
  'the answer to an order is lost': (g) => g.orders.some((one) => lost(one) && adds(one)),
  'the answer to a cancel is lost': (g) => g.orders.some((one) => lost(one) && takes(one)),
  'the answer to a close or a stop is lost': (g) =>
    g.orders.some((one) => lost(one) && (exits(one) || ordersOf(one).some((o) => o.reduceOnly && !o.parentClientOrderKey))),
  'an order never arrives': (g) => g.orders.some((one) => one.went === 'never arrived'),
  'an order is refused': (g) => g.orders.some((one) => one.went === 'refused'),
  'the line is cut with a trade open': met((w, g) => w.kind === 'cut' && before(g, w.at)?.positions.length > 0),
  'the price jumps while a review is open': (g) => g.looks.some((l) => l.review && jumped(g, l.at, 700)),
  'another device changes a trade while a review is open': (g) =>
    g.looks.some((l) => l.review && g.weather.some((w) => w.kind.startsWith('elsewhere ') && Math.abs(w.at - l.at) < 700)),
  'another device closes a trade': met((w, g) => w.kind === 'elsewhere closes' && !!open(before(g, w.at), `${w.coin}-PERP`)),
  'an unsent order after a reload': (g) =>
    g.steps.some((one, i) => {
      if (one !== 'Reload') return false;
      const wrote = g.steps.slice(0, i).findLastIndex((was) => /^(write an order|fill the ticket)/.test(was));
      return (
        wrote >= 0 &&
        !g.steps.slice(wrote, i).some((was) => /^(Reload|Open the page|Hold the button|Key Enter|Press (twice )?"Confirm)/.test(was))
      );
    }),
  'an order fills while it is being cancelled': sent((one, g) => {
    const [was, now] = [before(g, one.at), g.held.find((t) => t.at > one.at + 500)];
    const gone = was?.orders.filter((o) => isEntry(o) && !now?.orders.some((x) => x.ref === o.ref)) ?? [];
    return (
      takes(one) &&
      now &&
      gone.some((o) => Number(open(now, o.market)?.size ?? 0) > Number(open(was, o.market)?.size ?? 0) && Number(o.left) > 0)
    );
  }),
  'a trade is liquidated while the line is cut': met(
    (w, g) =>
      (w.kind === 'liquidated while away' && w.did === true) ||
      (w.kind === 'cut' &&
        before(g, w.at)?.positions.some((p) => {
          const now = g.held.find((t) => t.at > w.at + 4000);
          return now && wasForced(now, p);
        })),
  ),
  // Living on it
  'dollars leave trading while a trade is open': moved((one, g) => one.way === 'out' && before(g, one.at)?.positions.length > 0),
  'dollars go into trading': moved((one) => one.way === 'in' && one.went.startsWith('accepted')),
  'somebody is paid': moved((one) => one.way === 'pay' && one.went.startsWith('accepted')),
  'dollars are on their way with a trade open': held((t) => Number(t.wallet?.way ?? 0) > 8 && t.positions.length > 0),
  'the answer to a transfer is lost': moved(lost),
  'somebody else signs in at the same browser': held((t) => t.changes > 0),
};

/** One game as the situations read it: every look, what the exchange held in each, and what was pressed and sent, all on one clock. */
const gameOf = (states, looks, log) => {
  const truths = looks.map((l) => l.truth).filter((t) => t && t.who !== null);
  return {
    looks,
    held: truths.filter((t, i) => t.at !== truths[i - 1]?.at),
    steps: states.map((state) => step(state.metadata.action)),
    orders: log.sent.filter((one) => !one.way),
    transfers: log.sent.filter((one) => one.way),
    yes: log.yes,
    weather: log.weather.map((w) => ({ ...w, at: w.at + (truths[0]?.began ?? 0) })),
  };
};

/** In how many games of these hunts each situation came up. */
export const came = (all) =>
  Object.fromEntries(Object.keys(SITUATIONS).map((name) => [name, all.reduce((sum, one) => sum + (one.situations?.[name] ?? 0), 0)]));
const PLACES = ['desk', 'phone'];
/** The one line of a hunt or a night. `all`: each hunt with its `phone` and its `situations`, name by name in how many games it came up. */
export function reached(all) {
  const names = Object.keys(SITUATIONS);
  const at = (phone) => all.filter((one) => phone === null || !!one.phone === phone);
  const has = (hunts) => names.filter((name) => hunts.some((one) => one.situations?.[name] > 0));
  const never = names.filter((name) => !has(at(null)).includes(name));
  const by = PLACES.filter((_place, i) => at(!!i).length).map((place) => `${place} ${has(at(place === 'phone')).length}`);
  return `Reached ${names.length - never.length} of ${names.length} situations (${by.join(', ')}). Never: ${never.join(', ') || 'none'}`;
}

/** The last looks of a rule, and those in which another one that turned red saw something wrong. */
const looksOf = (states, rule, red) => {
  const all = states.map((state) => of(state, 'truth')).filter(Boolean);
  const names = red.filter((one) => one !== rule).map((one) => RULES[one]?.as);
  const last = all.filter(MET[rule] ?? (() => true)).slice(-60);
  const wrong = all.filter((l) => names.some((name) => l.wrongFor?.[name] > 0)).slice(0, 60);
  return all.filter((l) => l.truth && (last.includes(l) || wrong.includes(l)));
};
/** What was held against each other when a rule looked, without the rest of the page: why a planted fault got past it. */
export const beside = (states, rule, red = []) =>
  looksOf(states, rule, red).map(({ at, path: room, positions, everything, walletDollars, equity, canSpend, wrongFor, truth }) => ({
    at: at - truth.began,
    room,
    everything,
    walletDollars,
    equity,
    canSpend,
    wrongFor,
    total: truth.total,
    coins: truth.coins,
    wallet: truth.wallet,
    eth: truth.prices?.ETH,
    pnl: truth.positions.map((p) => p.pnl),
    // What the page said of each stop, beside those at the exchange.
    stops: [
      positions?.map((p) => `${p?.market} ${p?.stop}`),
      truth.orders.flatMap((o) => (o.role === 'stop_loss' ? `${o.market} ${o.left} at ${o.price}${o.waits ? ', waits' : ''}` : [])),
    ],
    calmFor: truth.calmFor,
    left: truth.left,
  }));

export function told(states, { sent, yes, weather }) {
  const looks = states.map((state) => of(state, 'truth')).filter(Boolean);
  const [orders, transfers] = [sent.filter((one) => !one.way), sent.filter((one) => one.way)];
  const accepted = orders.filter((one) => one.went.startsWith('accepted'));
  const two = looks.some((l) => l.truth?.strangers);
  const game = gameOf(states, looks, { sent, yes, weather });
  const counts = (all, of) => all.reduce((n, one) => ({ ...n, [of(one)]: (n[of(one)] ?? 0) + 1 }), {});
  const tested = Object.fromEntries(Object.entries(MET).map(([rule, met]) => [rule, looks.filter(met).length]));
  tested.sentOnlyAfterYes = accepted.filter((one) => /^place_order/.test(one.intent?.kind)).length;
  tested.sentWithStopHasStop = accepted.filter((one) => JSON.stringify(one.intent ?? '').includes('stop_loss')).length;
  tested.turnsWhenFlat = accepted.filter((one) => adds(one) && one.said && turnsAround(one.said)).length;
  tested.changesOnlyAfterYes = accepted.filter(changes).length;
  tested.stopNeverLeavesUnsaid = accepted.filter((one) => one.guards).length;
  // `bares` is there, empty or not, wherever a cancel named a stop that worked.
  tested.movedStopStands = accepted.filter((one) => one.intent?.kind === 'protect' || one.bares).length;
  for (const rule of ['movesOnlyAfterYes', 'reviewedIsMoved'])
    tested[rule] = new Set(transfers.filter((one) => one.went.startsWith('accepted')).map((one) => one.name)).size;
  tested.actsAsWhoIsIn = accepted.filter((one) => one.by).length;
  // By what the chain and the exchange saw go, and not by what the browser says it sent.
  tested.leavesOnce = Math.max(0, ...looks.map((l) => l.truth?.left ?? 0));
  // For how long a screen was wrong at most, in seconds: near the limit of its rule it nearly broke, and always 0 may be a rule that is asleep.
  const longest = {};
  for (const l of looks)
    for (const [what, ms] of Object.entries(l.wrongFor ?? {}))
      if (ms > 0) longest[what] = Math.max(longest[what] ?? 0, Math.round(ms / 100) / 10);
  for (const l of looks)
    for (const [words, ms] of Object.entries(l.waitedFor ?? {}))
      if (ms > 5000) longest[`“${words}”`] = Math.max(longest[`“${words}”`] ?? 0, Math.round(ms / 100) / 10);
  const broken = {};
  for (const state of states)
    for (const one of state.metadata.violations) {
      const rule = one.name ?? one.property ?? 'a rule without a name';
      (broken[rule] ??= { times: 0, at: state.index, says: JSON.stringify(one.violation ?? one).slice(0, 900) }).times++;
    }
  // What the judge said in words, each thing once: the rule's own answer holds only that it was broken.
  const wrong = {};
  for (const l of looks) for (const one of l.truth?.wrong ?? []) (wrong[one.rule] ??= new Set()).add(one.what);
  return {
    states: states.length,
    tested,
    untested: Object.keys(tested).filter((rule) => !tested[rule]),
    broken,
    wrong: Object.fromEntries(Object.entries(wrong).map(([rule, all]) => [rule, [...all].slice(0, 5)])),
    orders: counts(orders, (one) => one.went),
    transfers: counts(
      transfers,
      (one) => `${{ out: 'trading to wallet', in: 'wallet to trading', pay: 'to somebody' }[one.way]}, ${one.went}`,
    ),
    people: two
      ? {
          changes: Math.max(...looks.map((l) => l.truth?.changes ?? 0)),
          // What the robot saw of somebody's own while they were in: what it never sees of them it couldn't find under the next one either.
          // Shorter than the rule allows is still told, and whether the next person already sat there.
          ...counts(
            looks.filter((l) => l.strangers?.length),
            (l) => `looks at another’s ${l.strangers.join(' and ')}, ${l.truth.who === null ? 'nobody in yet' : 'the next one in'}`,
          ),
          ...Object.assign({}, ...looks.flatMap((l) => l.ownThings ?? []).map((what) => ({ [`own ${what}`]: 1 }))),
        }
      : {},
    situations: Object.fromEntries(Object.entries(SITUATIONS).map(([what, is]) => [what, is(game) ? 1 : 0])),
    longest,
    presses: yes.length,
    // Of what takes seconds: whether there was anything to do it to.
    weather: counts(
      weather,
      (one) => `${one.kind}${one.did === undefined ? '' : one.did === true ? ', done' : `, ${one.did || 'nothing there'}`}`,
    ),
  };
}

const name = (f) => f?.accessible_name || f?.text_content || f?.test_id || f?.tag || '';
/** One step in the words of somebody who repeats it by hand. */
export function step(action) {
  if (action === null || action === undefined) return 'Open the page';
  if (typeof action === 'string') return action;
  const [[kind, it]] = Object.entries(action);
  if (kind === 'Custom') return `${it.name}${it.arguments?.length ? `: ${it.arguments.join(', ')}` : ''}`;
  if (kind === 'Click' || kind === 'DoubleClick')
    return `${kind === 'Click' ? 'Press' : 'Press twice'} "${name(it.fingerprint).slice(0, 60)}"`;
  if (kind === 'TypeText') return `Type "${it.text}"`;
  if (kind === 'MouseDrag') return 'Hold the button until it is full';
  if (kind === 'PressKey') return `Key ${{ 13: 'Enter', 27: 'Escape', 191: '/' }[it.code] ?? String.fromCharCode(it.code)}`;
  return kind;
}
/** A list that was played again, as somebody does it by hand, and for how long they then have to look. */
export const shortStory = (actions, seconds) =>
  [...(actions.length ? actions.map(step) : ['Open the page']), ...(seconds >= 2 ? [`wait ${Math.round(seconds)} seconds`] : [])].map(
    (words, i) => `${i + 1}. ${words}`,
  );
export const story = (states, upTo = Infinity) =>
  states.filter((s) => s.index <= upTo).map((s) => `${s.index}. ${step(s.metadata.action)}`);
