/** Everything a person has, for the screens: `account.everything`, `holdings`, and of `money` its places, what may leave and the gaps. */
import { coinName } from '@intafaced/contracts/coin-name';
import { add, dec, str, sub, sumOf, times, ZERO } from '../../../data/decimal';
import { PAR_ASSETS } from '../../../features/money/screen/standing';
import { coinFullName } from '../../../shared/coin-names';
import type { Account, Dec, Holding, Known, Live, Quote, Time } from '../../plug';
import type { Gap, Place, Where } from '../../plug/money';
import * as account from '../account';
import { quotes } from '../market';
import { its } from '../moves/sending/own';
import { keepers } from '../orders/aside';
import { keeperOf, stays } from '../moves/sending/ways';
import { owner, venueStatus } from '../services';
import { all, derive, has, live, LOADING, map, perObject, reached, type Answer, type Get, type Store } from '../store';
import { createBehind, createSteps, SOON_MS, WAIT_MS } from './behind';
import { behindOf, withLoans, written } from './cents';
import { boughtOf, dayOf, soldInADay } from './coins';
import { copyStands } from './copied';
import { haveOf, type Coin, type Have, type Kept, type Seen, type Trading } from './have';
import { coinsReadAt, landedIn, listed, loansNamed } from './lists';
import type { Moved } from './moved';
import { createOnce, type Lying, type Way } from './once';
import { cameIn, isDollar } from './past';
import { credits, depositRoute, intoSpending, spending, wallet } from './reads';
import { whichOne } from './settled';
import { createStands } from './stands';

const asAnswer = <T>(one: Known<T>): Answer<T> => {
  if (one.is === 'known' || one.is === 'old') return { value: one.value, at: one.at, ...(one.is === 'old' ? { late: true } : {}) };
  // it stays as long as it can by itself, so nothing that stands on it does so longer
  return one.is === 'loading' ? LOADING : { missing: 'unread', why: one.why, over: true };
};
const short = (symbol: string) => symbol.replace(/^[a-z0-9]+:/i, '').replace(/-PERP$/, '');
const isComing = (one: Answer<unknown>) => !has(one) && one.missing === 'loading';
const positive = (amount: string) => (dec(amount) ?? ZERO) > ZERO;

/**
 * External: a standard account at Hyperliquid has two sides, and its dollars for futures are called `USDC-PERP` there. The account's own figures
 * count that side alone. An account with one side has one name for its dollars.
 */
export function otherSide(
  now: { readonly asset: string },
  rows: readonly { readonly asset: string; readonly total: string; readonly free: string }[],
): Account['forCoins'] | null {
  const dollar = coinName(now.asset);
  if (dollar === now.asset) return null;
  const other = rows.find((one) => one.asset === dollar);
  return { all: other?.total ?? '0', free: other?.free ?? '0' };
}

const stepped = createSteps();
/** When what lies in the account changed last by more than a trade or a price can change it. Null: nothing there can be borrowed, or nothing is added up. */
function changedAt(get: Get): Time | null {
  const [cash, now, held, prices] = [account.balances(get), account.summary(get), account.heldPositions(get), asAnswer(get(quotes))];
  if (!has(cash) || !has(now) || !has(held) || now.value.whole?.known === false || get(venueStatus).up?.venue.practice) return null;
  const priced = has(prices) ? prices.value : {};
  const lies = cash.value.map((one) => {
    const asset = coinName(one.asset);
    return { asset, amount: dec(one.total) ?? ZERO, each: isDollar(asset) ? dec('1') : dec(priced[`${asset}-USDC`]?.mark) };
  });
  const open = sumOf(
    held.value.map((one) => times(dec(one.size) ?? ZERO, dec(one.markPrice) ?? ZERO)).map((one) => (one < ZERO ? -one : one)),
  );
  return stepped(account.whose(get) ?? '', lies, open, loansNamed(get));
}

type Loans = ReturnType<typeof account.loans>;
const NOT_SAID: Loans = { missing: 'unread', why: 'The exchange didn’t say what of your money there is borrowed.' };
/** So long the exchange may take to say what of a change is borrowed, while what lay there before it stands as a whole. */
const ASKS_MS = 5_000;
interface Told {
  readonly whose: string;
  /** What lay there from each change to the next, without its loans: those that no list of loans explains yet. */
  readonly changes: readonly { readonly since: Time; readonly here: Answer<Trading> }[];
  /** The list of loans that was asked for after this moment is the one that is awaited, or read again. */
  readonly asked: Time;
  readonly loans: Loans | null;
  /** The last of the changes that a list explained, with that list. */
  readonly is: Answer<Trading>;
}
let told: Told | null = null;
/**
 * What lies in trading with what is lent and owed there, both of the same moment: borrowed dollars lie among their own until the exchange says which are
 * borrowed. A list that was asked for after a change explains it, also when another change has come since, and only that one waits for the next list. So
 * where money moves every two seconds, what they have is some seconds behind and no more. What no list explains in time isn't known.
 */
const inIt = derive((get): { readonly is: Answer<Trading>; readonly waits: boolean } => {
  const [whose, here, since] = [account.whose(get) ?? '', tradingWith(get), changedAt(get)];
  if (since === null) {
    const loans = account.loans(get);
    return isComing(loans) ? { is: LOADING, waits: true } : { is: beside(here, loans), waits: false };
  }
  let now: Told = told?.whose === whose ? told : { whose, changes: [], asked: 0, loans: null, is: LOADING };
  now = { ...now, changes: [...now.changes.filter((one) => one.since !== since), { since, here }] };
  let loans = account.loans(get, now.asked);
  // whoever left the room and comes back: what the exchange said last holds for as long as nothing changed
  if (isComing(loans) && now.loans && has(now.loans)) loans = { ...now.loans, late: true };
  while (has(loans) && loans.at >= now.asked) {
    const { at } = loans;
    const [explained, changes] = [now.changes.findLast((one) => one.since <= at), now.changes.filter((one) => one.since > at)];
    now = { ...now, changes, loans, is: explained ? beside(explained.here, loans) : now.is };
    if (changes.length === 0) break;
    now = { ...now, asked: since };
    loans = account.loans(get, since);
  }
  told = now;
  const [first] = now.changes;
  if (!first) return { is: now.is, waits: false };
  if (!has(loans) && loans.missing === 'unread') return { is: beside(here, loans), waits: false };
  if (get(reached(first.since + SOON_MS))) return { is: beside(here, NOT_SAID), waits: false };
  return { is: get(reached(first.since + ASKS_MS)) ? LOADING : now.is, waits: true };
});
const trading = (get: Get): Answer<Trading> => get(inIt).is;
/** The loans are being asked for, so what lies in trading isn't counted with them yet. */
export const loansBehind: Store<boolean> = derive((get) => get(inIt).waits);

const beside = (here: Answer<Trading>, loans: Loans): Answer<Trading> =>
  has(here)
    ? {
        ...here,
        value: { ...here.value, loans: has(loans) ? loans.value.map((one) => ({ ...one, asset: coinName(one.asset) })) : null },
        ...(has(loans) && loans.late ? { late: true } : {}),
      }
    : here;
function tradingWith(get: Get): Answer<Trading> {
  const [open, vaults, { up }] = [account.openOrders(get), account.vaults(get), get(venueStatus)];
  return all([account.summary(get), account.balances(get), account.heldPositions(get)], (now, rows, held): Trading => {
    const dollars = account.worthNow(now);
    // the exchange counts the open result in the account's worth, and not always in the balance beside it
    const coins = rows.map((one): Coin => ({
      asset: coinName(one.asset),
      amount: one.asset === now.asset && dollars !== null ? dollars : one.total,
      sure: true,
    }));
    if (dollars !== null && !rows.some((one) => one.asset === now.asset))
      coins.push({ asset: coinName(now.asset), amount: dollars, sure: true });
    // Only the split account keeps these outside its own equity. Never pass a collateral name through the futures balance alias.
    const separate = now.asset === 'USDC-PERP' && now.whole === undefined ? now.dexEquity : undefined;
    const extra = separate?.known ? separate.value.filter((one) => dec(one.equity) !== ZERO) : null;
    const other = otherSide(now, rows);
    const main = (symbol: string) => !separate || !symbol.includes(':');
    const [behind, waiting] = [
      held.filter((one) => main(one.symbol) && positive(one.margin)),
      has(open)
        ? keepers({
            summary: now,
            orders: open.value.filter((one) => main(one.symbol) && PAR_ASSETS.has(coinName(one.lockedAsset))),
            positions: held,
            // Until it is known which exchange it is, each order is told with what the exchange lists for it.
            status: up ?? { venue: { practice: true } },
          })
        : [],
    ];
    return {
      coins,
      ...(separate
        ? {
            // This venue proves only USDC at par. Other collateral needs its own spot price.
            separate:
              extra && !extra.some(({ asset }) => asset !== 'USDC' && PAR_ASSETS.has(asset))
                ? extra.map(({ asset, equity }) => ({ asset, amount: equity, sure: true }))
                : null,
          }
        : {}),
      leaves: account.withdrawable(get, now),
      ...(other ? { forCoins: other.all } : {}),
      stays: stays(up),
      apart: has(vaults) ? vaults.value.filter((one) => positive(one.amount)) : vaults.missing === 'loading' ? [] : null,
      positions: behind.map((one): Kept => ({
        id: one.symbol,
        words: `${short(one.symbol)} ${one.side}`,
        market: one.symbol,
        amount: one.margin,
        free: { words: 'Close it', draft: { do: 'close', market: one.symbol, share: '1', kind: 'market' } },
      })),
      orders: waiting.map(({ order: one, keeps }): Kept => {
        const id = account.orderId(one);
        return {
          id,
          words: `${one.side === 'buy' ? 'Buy' : 'Sell'} ${one.remaining} ${short(one.symbol)}${one.type === 'market' ? '' : ` at ${one.price}`}`,
          market: one.symbol,
          amount: str(keeps),
          free: { words: 'Cancel it', draft: { do: 'cancel', orders: [id] } },
        };
      }),
    };
  });
}

/** Whether a withdrawal ends in the person's own wallet, or with somebody else. */
const ownEnd = (address: string | null, to: string | null) => to !== null && to.toLowerCase() === address;

/** So long a payment that left trading and that Spending hasn't seen yet can still be on its way there: it looks at the network every few seconds. */
const UNSEEN_MS = 2 * 60_000;
/** A transaction has its number before any list tells of it, so a move keeps that one. Of several in one transaction only the first goes by it. */
const nameOf = <T extends { readonly txHash: string }>(rows: readonly T[], other: (one: T) => string) => {
  const first = new Map<string, T>();
  for (const one of rows) if (!first.has(one.txHash.toLowerCase())) first.set(one.txHash.toLowerCase(), one);
  return (one: T): string => (first.get(one.txHash.toLowerCase()) === one ? one.txHash.toLowerCase() : other(one));
};
/** What its list says is between two of the person's own places, or is there by now. */
function between(get: Get): Answer<readonly Way[]> {
  const { address } = get(owner);
  const [coming, sent] = [account.deposits(get), get(its) ?? []];
  const waits = has(coming) && coming.value.some((one) => one.status === 'confirming');
  // only a deposit that is under way needs to know whose money it can be
  const route: Answer<{ credits?: 'sender' | 'account' } | null> = waits ? depositRoute(get) : { value: null, at: Date.now() };
  const none = { value: null, at: Date.now() };
  const bank = spending(get) !== null;
  const into = bank ? intoSpending(get) : none;
  const filling: ReturnType<typeof credits> = bank ? credits(get) : { value: [], at: none.at };
  return all([coming, account.withdrawals(get), route, into, filling], (landing, going, by, till, filled): Way[] => {
    const seen = (tx: string | undefined) => filled.find((one) => one.txHash.toLowerCase() === tx?.toLowerCase());
    /** Paid out to Spending a moment ago, and not on its list. */
    const unseen = (one: (typeof going)[number]) => !seen(one.txHash) && Date.now() - Date.parse(one.arrivedAt ?? one.askedAt) < UNSEEN_MS;
    const paidOut = new Set<unknown>();
    // asked for only while one is under way: the list of a wallet can be long
    const slow = going.some((one) => one.status === 'pending' && !one.unanswered && ownEnd(address, one.destination));
    const landedThere = slow ? landedIn(get, going) : null;
    const [landed, credited] = [nameOf(landing, (one) => one.depositRef), nameOf(filled, (one) => one.key)];
    const listed = new Set([...going.map((one) => one.nonce), ...[...landing, ...filled].map((one) => one.txHash.toLowerCase())]);
    return [
      // this browser sent it a moment ago, and no list tells it yet
      ...sent.flatMap((one): Way[] => {
        const id = one.kind === 'withdraw' ? one.nonce : one.kind === 'deposit' || one.kind === 'fill' ? one.tx?.toLowerCase() : null;
        const out = one.is === 'going' || one.is === 'asking' || one.is === 'left';
        if (!id || !out || one.to !== null || listed.has(id) || one.sentAt === null || Date.now() - one.sentAt > UNSEEN_MS) return [];
        return [
          {
            id,
            from: one.kind === 'withdraw' ? 'trading' : 'wallet',
            to: one.kind === 'deposit' ? 'trading' : one.into === null ? 'wallet' : 'spending',
            asset: one.coin,
            amount: str(sub(dec(one.amount) ?? ZERO, dec(one.fee) ?? ZERO)),
            takes: one.amount,
            unsaid: true,
          },
        ];
      }),
      ...landing
        .filter((one) => one.status !== 'not_credited' && by?.credits !== 'account')
        .map((one) => ({
          id: landed(one),
          from: 'wallet' as const,
          to: 'trading' as const,
          asset: coinName(one.asset),
          amount: one.amount,
          takes: one.amount,
          ...(one.status === 'credited' ? { there: true as const } : {}),
        })),
      // one without an answer may still lie in the trading account, so counting it here could count it twice
      ...going.flatMap((one): Way[] => {
        const to = ownEnd(address, one.destination) ? 'wallet' : till && ownEnd(till.address, one.destination) ? 'spending' : null;
        if (to === null || one.unanswered || one.status === 'failed') return [];
        const [asked, credit] = [dec(one.amount) ?? ZERO, to === 'spending' ? seen(one.txHash) : undefined];
        // Spending has seen it, and it is the same money: it stands there once more in its own list
        if (credit) paidOut.add(credit);
        const flies =
          (one.status === 'pending' && !landedThere?.has.has(one.nonce)) ||
          (to === 'spending' && (credit ? credit.status === 'pending' : unseen(one)));
        const lands = sub(asked, one.networkFee.known ? (dec(one.networkFee.value) ?? ZERO) : ZERO);
        return [
          {
            id: one.nonce,
            from: 'trading',
            to,
            asset: coinName(one.asset),
            amount: credit?.amount ?? str(lands > ZERO ? lands : ZERO),
            takes: str(add(asked, one.fee.known ? (dec(one.fee.value) ?? ZERO) : ZERO)),
            ...(flies ? (to === 'wallet' && landedThere?.asks ? { asks: true } : {}) : { there: true }),
          },
        ];
      }),
      // Spending has seen it and doesn't let it be spent yet
      ...filled
        .filter((one) => !paidOut.has(one))
        .map((one) => ({
          id: credited(one),
          from: 'wallet' as const,
          to: 'spending' as const,
          asset: till?.asset ?? 'USDC',
          amount: one.amount,
          takes: one.amount,
          ...(one.status === 'pending' ? {} : { there: true as const }),
        })),
    ];
  });
}
/** What lies in each of the person's places by itself. In trading that is the cash: its worth changes with every price. */
function lyingNow(get: Get, networks: Seen['wallet'], bank: Seen['spending']): Lying[] {
  const [cash, now] = [account.balances(get), account.summary(get)];
  const known = (coins: Answer<readonly Coin[]>) => (has(coins) && !coins.late ? coins.value.filter((one) => one.sure) : null);
  const atOf = (one: Answer<unknown>) => (has(one) ? one.at : undefined);
  const silent = (one: Answer<unknown>) => 'missing' in one && one.missing === 'unread';
  const rows = has(cash) && !cash.late ? cash.value.map(({ asset, total }) => ({ asset: coinName(asset), amount: total })) : null;
  return [
    { id: 'trading', where: 'trading', coins: rows, at: atOf(cash), worth: has(now) && !now.late ? account.worthNow(now.value) : null },
    ...networks.map(({ chainId, coins, unread }): Lying => ({
      id: `wallet-${chainId}`,
      where: 'wallet',
      coins: known(coins),
      unread,
      at: atOf(coins),
      silent: silent(coins),
    })),
    ...(bank
      ? [{ id: 'spending', where: 'spending' as const, coins: known(map(bank, (one) => one.coins)), at: atOf(bank), silent: silent(bank) }]
      : []),
  ];
}

function pricesOf(prices: Answer<Readonly<Record<string, Quote>>>): Pick<Seen, 'price' | 'change' | 'name'> {
  const priced = has(prices) ? prices.value : {};
  // A coin in the trading account is the one the exchange trades by that name. In a wallet a future's price will do, as for the fee coin.
  const marketOf = (asset: string, where: Where) => priced[`${asset}-USDC`] ?? (where === 'trading' ? undefined : priced[`${asset}-PERP`]);
  return {
    price: (asset, where) => (PAR_ASSETS.has(asset) ? '1' : (marketOf(asset, where)?.mark ?? null)),
    change: (asset, where) => (PAR_ASSETS.has(asset) ? '0' : (marketOf(asset, where)?.change24h ?? null)),
    name: (asset) => coinFullName(asset) ?? null,
  };
}

const once = createOnce();
let whole: { readonly whose: string; readonly seen: Answer<Seen> } | null = null;
/** While only one of trading's two reads has a move, the sum of the moment before stands: it was right, and in a second or two it is again. */
function seenNow(get: Get): Answer<Seen> {
  const whose = account.whose(get) ?? '';
  const [coins, bank] = [wallet(get), spending(get)];
  const moving = once(whose, lyingNow(get, coins, bank), between(get));
  const seen = seenOf(get, coins, bank, moving);
  if (moving.apart && whole?.whose === whose && has(whole.seen) && has(seen)) return whole.seen;
  whole = { whose, seen };
  return seen;
}
function seenOf(get: Get, coins: Seen['wallet'], bank: Seen['spending'], moving: Seen['between']): Answer<Seen> {
  const { address } = get(owner);
  const [own, prices] = [trading(get), asAnswer(get(quotes))];
  const copied = copyStands(get);
  const till = bank ? intoSpending(get) : null;
  const parts: readonly Answer<unknown>[] = [own, ...coins.map((one) => one.coins), ...(bank ? [bank] : []), moving, prices];
  // a total that grows while its parts come in looks like money that arrived
  if (address === null) return has(own) ? LOADING : own;
  if ([copied, ...parts].some((one) => !has(one) && one.missing === 'loading')) return LOADING;
  if (!has(copied)) return copied;
  const read = parts.flatMap((one) => (has(one) ? [one] : []));
  return {
    value: {
      address,
      exchange: keeperOf(get(venueStatus).up) ?? null,
      trading: own,
      wallet: coins,
      // a bank that names no address for this person pays nothing out for them either
      spending: bank && has(bank) && till && has(till) ? { ...bank, value: { ...bank.value, stays: till.value === null } } : bank,
      between: moving,
      ...pricesOf(prices),
      copied: copied.value,
    },
    at: read.length > 0 ? Math.min(...read.map((one) => one.at)) : Date.now(),
    ...(read.some((one) => one.late) ? { late: true } : {}),
  };
}

const standing = createStands();
export const have: Live<Have> = live(account.whose, (get) => standing(account.whose(get), seenNow(get)));
const part = <T>(pick: (all: Have) => T): Live<T> => live(account.whose, (get) => map(asAnswer(get(have)), pick));

const CENT = dec('0.01')!;
const isBehind = createBehind(CENT);
let waiting: { readonly whose: string; readonly since: Time } | null = null;
const coinsMoved = perObject((moved: readonly Moved[]) =>
  cameIn(moved).flatMap((one) => one.legs.filter((leg) => leg.where === 'trading' && !isDollar(leg.asset))),
);
/**
 * What lies in trading and the exchange's lists don't agree yet: a coin came or went that the lists can't tell of, because they were read before it did.
 * Counted together they say that it always lay there. Dollars have a check of their own (`driftOf`).
 *
 * `waits`: the next read of the lists tells. `late`: it should have come by now. `over`: a minute went by and none came that can, so nobody knows it.
 */
export const coinsBehind: Store<false | 'waits' | 'late' | 'over'> = derive((get) => {
  const [cash, now, lists, prices] = [account.balances(get), asAnswer(get(have)), get(listed), asAnswer(get(quotes))];
  if (!has(cash) || (has(now) && now.value.copied)) return false;
  const priced = has(prices) ? prices.value : {};
  // until the total is there, only since when it lies there is remembered
  const lying = has(now)
    ? now.value.holdings.filter((one) => one.where === 'trading' && !one.onItsWay)
    : cash.value.map(({ asset, total }) => ({ asset: coinName(asset), amount: total }));
  const lies = lying.flatMap(({ asset, amount }) =>
    isDollar(asset) ? [] : [{ asset, amount: dec(amount) ?? ZERO, each: dec(priced[`${asset}-USDC`]?.mark) }],
  );
  const silent = has(lists) ? lists.value.gaps.flatMap((one) => (one.of === 'trading' ? [one.words] : [])) : [];
  const [whose, told] = [whichOne(get), has(now) && has(lists) ? coinsMoved(lists.value.moved) : null];
  const waits = isBehind([whose, ...silent].join('\n'), lies, told, coinsReadAt(get));
  if (!waits || told === null) waiting = null;
  else if (waiting?.whose !== whose) waiting = { whose, since: Date.now() };
  if (!waits || !waiting) return waits && 'waits';
  if (get(reached(waiting.since + WAIT_MS))) return 'over';
  return get(reached(waiting.since + SOON_MS)) ? 'late' : 'waits';
});

/** Each with what it did in a day and since it was bought, where the lists of what happened tell it. */
const withPast =
  (rowsOf: (now: ReturnType<typeof written>) => readonly Holding[]) =>
  (get: Get): Answer<readonly Holding[]> => {
    const [there, lists, waits] = [asAnswer(get(have)), get(listed), get(coinsBehind)];
    return map(there, (all) => {
      const rows = rowsOf(written(all));
      const whole = has(lists) && lists.value.gaps.length === 0 && !waits ? lists.value.moved : null;
      return rows.map((one) => {
        if (whole === null) return { ...one, day: null };
        const bought = boughtOf(one, whole);
        const now = Date.now();
        return {
          ...one,
          day: dayOf(one, whole, now),
          ...(soldInADay(one, whole, now) ? { sold: true } : {}),
          ...(bought ? { bought } : {}),
        };
      });
    });
  };
/** The coins at hand, and what is on its way. */
export const holdings: Live<readonly Holding[]> = live(
  account.whose,
  withPast((now) => now.holdings),
);
/** The same with what is lent out and less what is owed: these come to everything. */
export const owned: Live<readonly Holding[]> = live(account.whose, withPast(withLoans));
export const places: Live<readonly Place[]> = part((now) => written(now).places);
export const gaps: Live<readonly Gap[]> = part((now) => now.gaps);
/** The moves that the picture above still counts as on their way, by the number or the transaction of each: none of them is told as arrived. */
export const flying: Live<Have['flying']> = part((now) => now.flying);

const UNSAID = 'What may leave can’t be read right now.';
/** All that may leave now of the total above it: beside a borrowed account the person's own wallet is in neither. Where one place didn't say, nobody knows the sum. */
export const mayLeave: Live<Dec> = live(account.whose, (get) => {
  const now = asAnswer(get(have));
  if (!has(now)) return now;
  const unsaid = now.value.gaps.some(
    (one) => !one.aside && (one.id.startsWith('leaves-') || one.id === 'trading' || one.id === 'spending'),
  );
  if (unsaid) return { missing: 'unread', why: UNSAID };
  const counted = written(now.value).places.filter((one) => !one.aside);
  const sum = sumOf(counted.map((one) => dec(one.mayLeave) ?? ZERO));
  // A separate account with no price makes trading's total unknown, but the main account still says what may leave.
  if (sum === ZERO && counted.some((one) => one.where !== 'trading' && one.read === 'unknown')) return { missing: 'unread', why: UNSAID };
  // what a place said before it fell silent is no promise for now: the sum is of that time
  const { stands } = now.value;
  return { ...now, value: str(sum), ...(stands && stands.without.length > 0 ? { at: stands.since, late: true } : {}) };
});

/** From outside and not here yet, or gone to somebody else and not there yet. What goes between the person's own places is in `everything`. */
function movingNow(get: Get): Account['moving'] | null {
  const { address } = get(owner);
  const [coming, going, route] = [account.deposits(get), account.withdrawals(get), depositRoute(get)];
  if (!has(coming) || !has(going) || !has(route)) return null;
  const into = spending(get) === null ? null : intoSpending(get);
  const till = into && has(into) ? (into.value?.address ?? null) : null;
  const total = (rows: readonly { asset: string; amount: string }[]) =>
    str(rows.filter((one) => PAR_ASSETS.has(coinName(one.asset))).reduce((sum, one) => add(sum, dec(one.amount) ?? ZERO), ZERO));
  return {
    in: total(coming.value.filter((one) => one.status === 'confirming' && route.value?.credits === 'account')),
    out: total(going.value.filter((one) => one.status === 'pending' && ![address, till].some((to) => ownEnd(to, one.destination)))),
  };
}

/** In dollars. Null: one of them has no price, so nobody knows the sum. */
const lentAndOwed = (rows: readonly Holding[]): Account['loans'] => {
  const worth = rows.flatMap((one) => dec(one.value) ?? []);
  if (worth.length < rows.length) return null;
  return { lent: str(sumOf(worth.filter((one) => one > ZERO))), owed: str(-sumOf(worth.filter((one) => one < ZERO))) };
};
/** What lies in the trading account, by the same count as its place in `have`, but without waiting for the wallet and Spending. */
function inTrading(get: Get): Pick<Account, 'inTrading' | 'forCoins' | 'separateDollars' | 'loans' | 'behind'> {
  const [own, rows, now] = [trading(get), account.balances(get), account.summary(get)];
  if (!has(own) || !has(rows) || !has(now)) return { inTrading: null, ...(get(loansBehind) ? { loans: null } : {}) };
  const prices = asAnswer(get(quotes));
  const nothing = { wallet: [], spending: null, between: { value: [], at: own.at } };
  const alone = haveOf({ address: '', exchange: '', trading: own, ...nothing, ...pricesOf(prices) }, own.at);
  const { places, gaps } = alone;
  const value = places.find((one) => one.where === 'trading' && one.read !== 'unknown')?.value;
  const behind = behindOf(alone, own.value.positions);
  const other = otherSide(now.value, rows.value);
  // while the prices are still on their way a coin would be missing from it
  const whole = has(prices) || !gaps.some((one) => one.id.startsWith('price-'));
  const separate = own.value.separate?.filter((one) => one.asset === 'USDC');
  return {
    inTrading: whole ? (value ?? null) : null,
    ...(other ? { forCoins: other } : {}),
    ...(own.value.loans === null ? { loans: null } : alone.loans ? { loans: lentAndOwed(alone.loans) } : {}),
    ...(separate?.length ? { separateDollars: str(sumOf(separate.map((one) => dec(one.amount)!))) } : {}),
    ...(Object.keys(behind).length > 0 ? { behind } : {}),
  };
}

/** The trading account with everything beside it. While the other places are still being read, `everything` isn't there. */
export const ownAccount: Live<Account> = derive((get): Known<Account> => {
  const [now, whole] = [get(account.account), get(have)];
  if (now.is !== 'known' && now.is !== 'old') return now;
  const { moving: _, ...own } = now.value;
  const moving = movingNow(get);
  // a sum with an earlier part would stand here as if all of it were of now: `drawnAccount` has the last whole one, with its time
  const everything = (whole.is === 'known' || whole.is === 'old') && !whole.value.stands ? whole.value.everything : null;
  return { ...now, value: { ...own, ...inTrading(get), ...(everything === null ? {} : { everything }), ...(moving ? { moving } : {}) } };
});
/** The same, only to be drawn (`plug.seen`): while a place doesn't answer it has the last whole total, and says from when that is. */
export const drawnAccount: Live<Account> = derive((get): Known<Account> => {
  const [now, whole] = [get(ownAccount), get(have)];
  const last = 'value' in whole ? whole.value.stands : undefined;
  if (!('value' in now) || !last || last.everything === null) return now;
  return { is: 'old', value: { ...now.value, everything: last.everything }, at: last.since };
});
