/** Everything a person has, for the screens: `account.everything`, `holdings`, and of `money` its places, what may leave and the gaps. */
import { coinName } from '@intafaced/contracts/coin-name';
import { CENT } from '../../base/cents.ts';
import { add, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { PAR_ASSETS } from '../../../features/money/screen/standing';
import type { VenueAccountSummary, VenueBalance, VenueLending, VenuePosition } from '../../../features/trade/venue-api';
import { coinFullName } from '../../../shared/coin-names';
import type { Account, Dec, Holding, Known, Live, Quote, Time } from '../../plug';
import type { Because, ElsewhereCoin, Gap, Place, Where } from '../../plug/money';
import * as account from '../account';
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import { quotes } from '../market';
import { its } from '../moves/sending/own';
import { keepers } from '../orders/aside';
import { stays } from '../moves/sending/ways';
import { owner, venueSays, venueStatus } from '../services';
import {
  all,
  countsPersonal,
  derive,
  has,
  lensNow,
  live,
  LOADING,
  map,
  perLens,
  perObject,
  reached,
  readNow,
  through,
  type Answer,
  type Get,
  type Store,
} from '../store';
import { createBehind, SOON_MS, WAIT_MS } from './behind';
import { behindOf, written } from './cents';
import { AS_NOW, boughtOf, cameUnseen, dayOf, soldInADay, unexplained } from './coins';
import { COPY_UNREAD, copyStands } from './copied';
import { haveOf, lacksPlace, type Coin, type Have, type Kept, type Seen, type Trading } from './have';
import { askPassages, askSpending, coinsReadAt, departsOn, landedIn, leftWallet, listed, outOfSpending, passages } from './lists';
import type { Moved } from './moved';
import { type InIdeas, inIdeas, waysOfIdeas } from './ideas';
import { doorIn } from '../../../features/protocol/plain';
import { neverThere } from './never-there';
import { asksNext, createOnce, type Lying, type Way } from './once';
import { inOrders, type InOrders } from './orders-wallet';
import { cameIn, isDollar } from './past';
import { inSavings, waysOfSavings, type InSavings } from './savings';
import {
  askProtected,
  type InProtected,
  inProtected,
  landedInProtected,
  outOfProtected,
  protectedMoves,
  protectedReads,
} from './protected';
import { askWallet, credits, depositRoute, intoSpending, spending, spendingKept, wallet } from './reads';
import { whichOne } from './settled';
import { createStands } from './stands';

export const asAnswer = <T>(one: Known<T>): Answer<T> => {
  if (one.is === 'known' || one.is === 'old') return { value: one.value, at: one.at, ...(one.is === 'old' ? { late: true } : {}) };
  // it stays as long as it can by itself, so nothing that stands on it does so longer
  return one.is === 'loading' ? LOADING : { missing: 'unread', why: one.why, over: true };
};
const short = (symbol: string) => symbol.replace(/^[a-z0-9]+:/i, '').replace(/-PERP$/, '');
const positive = (amount: string) => (dec(amount) ?? ZERO) > ZERO;
/**
 * What lies behind an open trade. External: an isolated one has its own money, its margin and what it made since; what one that shares the account made
 * counts in the account, and only its margin is held.
 */
const liesBehind = ({ marginMode, margin, unrealisedPnl }: Pick<VenuePosition, 'marginMode' | 'margin' | 'unrealisedPnl'>): Dec =>
  marginMode === 'isolated' ? str(add(dec(margin) ?? ZERO, dec(unrealisedPnl) ?? ZERO)) : margin;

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

/** Why less may leave than lies free, in the exchange's own sentences. */
export const becauseOf = (now: Pick<VenueAccountSummary, 'heldBack'>): Because[] =>
  (now.heldBack ?? []).map(({ what, symbol, words }) => ({ what, market: symbol, words }));

type Lies = Pick<VenueBalance, 'asset' | 'total' | 'free'> & { readonly owed?: string | undefined };
/**
 * What lies in the trading account, and what of it counts. Who lends or owes there has all of it from one reading, the dollars too: the exchange's summary
 * and its balances are of two other moments, and with the loans of a third one $1,000 reads as $500 or $1,500. Only the dollars of an account with two sides
 * stay the summary's, for nothing of them is lent or borrowed.
 */
function liesIn(now: VenueAccountSummary, rows: readonly VenueBalance[], lends: VenueLending) {
  if (lends === null) return { rows: rows as readonly Lies[], dollars: account.worthNow(now), lends: [] };
  const isOneSided = coinName(now.asset) === now.asset;
  const freeOf = (asset: string) => rows.find((one) => one.asset === asset)?.free ?? '0';
  return {
    rows: [
      ...(isOneSided ? [] : rows.filter((one) => one.asset === now.asset)),
      ...lends.map(({ asset, total }): Lies => ({ asset, total, free: freeOf(asset) })),
    ],
    dollars: isOneSided ? (lends.find((one) => one.asset === now.asset)?.total ?? '0') : account.worthNow(now),
    lends,
  };
}

/** No account there, so nothing in it. */
const NOTHING_THERE: Omit<Trading, 'stays'> = { coins: [], leaves: '0', apart: [], positions: [], orders: [] };
function trading(get: Get): Answer<Trading> {
  if (neverThere(get)) return { value: { ...NOTHING_THERE, stays: stays(get(venueStatus).up) }, at: Date.now() };
  const [open, vaults, { up }] = [account.openOrders(get), account.vaults(get), get(venueStatus)];
  const reads = [account.summary(get), account.balances(get), account.heldPositions(get), account.lending(get)] as const;
  return all(reads, (now, balances, held, lending): Trading => {
    const { rows, dollars, lends } = liesIn(now, balances, lending);
    const beside = (of: 'lentOut' | 'owed') =>
      lends.flatMap((one): Coin[] => (positive(one[of]) ? [{ asset: coinName(one.asset), amount: one[of], sure: true }] : []));
    const owedThere = beside('owed');
    const [lent, owes] = [beside('lentOut'), owedThere.filter((one) => one.asset !== 'USDC')];
    const interest = str(sumOf(lends.filter((one) => isDollar(coinName(one.asset))).map((one) => dec(one.interest) ?? ZERO)));
    // the exchange counts the open result in the account's worth, and not always in the balance beside it
    const coins = rows.map((one): Coin => ({
      asset: coinName(one.asset),
      amount: one.asset === now.asset && dollars !== null ? dollars : one.total,
      sure: true,
      // Dollars lie on two sides there, and what of them is free is the account's own to say.
      ...(isDollar(coinName(one.asset)) ? {} : { free: one.free }),
    }));
    if (dollars !== null && !rows.some((one) => one.asset === now.asset))
      coins.push({ asset: coinName(now.asset), amount: dollars, sure: true });
    // Only the split account keeps these outside its own equity. Never pass a collateral name through the futures balance alias.
    const separate = now.asset === 'USDC-PERP' && now.whole === undefined ? now.dexEquity : undefined;
    const extra = separate?.known ? separate.value.filter((one) => dec(one.equity) !== ZERO) : null;
    const other = otherSide(now, rows);
    const owed = owedThere.find((one) => one.asset === 'USDC')?.amount ?? rows.find((one) => one.asset === now.asset)?.owed;
    const main = (symbol: string) => !separate || !symbol.includes(':');
    const [behind, waiting] = [
      held.filter((one) => main(one.symbol) && positive(liesBehind(one))),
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
      because: becauseOf(now),
      ...(other ? { forCoins: other.all } : {}),
      ...(owed ? { owed } : {}),
      ...(owes.length > 0 ? { owes } : {}),
      ...(lent.length > 0 ? { lent } : {}),
      ...(interest === '0' ? {} : { interest }),
      stays: stays(up),
      apart: has(vaults) ? vaults.value.filter((one) => positive(one.amount)) : vaults.missing === 'loading' ? [] : null,
      positions: behind.map((one): Kept => ({
        id: one.symbol,
        words: `${short(one.symbol)} ${one.side}`,
        market: one.symbol,
        amount: liesBehind(one),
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
/** With more blocks than this to wait for, the exchange hasn't credited a deposit by the time that the account itself is read. */
const SOON_BLOCKS = 2;
/** A transaction has its number before any list tells of it, so a move keeps that one. Of several in one transaction only the first goes by it. */
const nameOf = <T extends { readonly txHash: string }>(rows: readonly T[], other: (one: T) => string) => {
  const first = new Map<string, T>();
  for (const one of rows) if (!first.has(one.txHash.toLowerCase())) first.set(one.txHash.toLowerCase(), one);
  return (one: T): string => (first.get(one.txHash.toLowerCase()) === one ? one.txHash.toLowerCase() : other(one));
};
type Withdrawals = Extract<ReturnType<typeof account.withdrawals>, { value: unknown }>['value'];
interface Ends {
  readonly going: Withdrawals;
  readonly till: { readonly address: string } | null;
  readonly filled: Extract<ReturnType<typeof credits>, { value: unknown }>['value'];
  readonly heardAt: Time | undefined;
}
/** What left a trading account for a place of the wallet that is looked at. It can be the account of another wallet of theirs (`crossing.ts`). */
export function outOfTrading(
  get: Get,
  { going, till, filled, heardAt }: Ends,
): { readonly ways: readonly Way[]; readonly paidOut: ReadonlySet<unknown> } {
  const { address } = get(owner);
  const kept = get(protectedMoves).at;
  const isProtected = (to: string | null) => to !== null && kept.includes(to.toLowerCase());
  const seen = (tx: string | undefined) => filled.find((one) => one.txHash.toLowerCase() === tx?.toLowerCase());
  /** Paid out to Spending a moment ago, and not on its list. */
  const unseen = (one: Withdrawals[number]) => !seen(one.txHash) && Date.now() - Date.parse(one.arrivedAt ?? one.askedAt) < UNSEEN_MS;
  const paidOut = new Set<unknown>();
  const arrivedAt = (one: Withdrawals[number]) => (one.arrivedAt ? Date.parse(one.arrivedAt) : undefined);
  // asked for only while one is under way, or came a moment ago: the list of a wallet can be long
  const slow = going.some(
    (one) =>
      ownEnd(address, one.destination) &&
      !one.unanswered &&
      (one.status === 'pending' || (one.status === 'done' && Date.now() - (arrivedAt(one) ?? Date.parse(one.askedAt)) < UNSEEN_MS)),
  );
  const landedThere = slow ? landedIn(get, going) : null;
  const inside = going.some((one) => isProtected(one.destination)) ? landedInProtected(get, going) : null;
  // one without an answer may still lie in the trading account, so counting it here could count it twice
  const ways = going.flatMap((one): Way[] => {
    const to = ownEnd(address, one.destination)
      ? 'wallet'
      : till && ownEnd(till.address, one.destination)
        ? 'spending'
        : isProtected(one.destination)
          ? 'protected'
          : null;
    if (to === null || one.unanswered || one.status === 'failed') return [];
    const [asked, credit] = [dec(one.amount) ?? ZERO, to === 'spending' ? seen(one.txHash) : undefined];
    // Spending has seen it, and it is the same money: it stands there once more in its own list
    if (credit) paidOut.add(credit);
    const seenThere = (to === 'protected' ? inside : landedThere)?.cameAt;
    const arrival = to === 'protected' ? inside?.arrivals.get(one.nonce) : undefined;
    const flies =
      (one.status === 'pending' && !seenThere?.has(one.nonce)) ||
      (to === 'spending' && (credit ? credit.status === 'pending' : unseen(one)));
    const came = to === 'spending' ? undefined : (seenThere?.get(one.nonce) ?? arrivedAt(one));
    const lands = sub(asked, one.networkFee.known ? (dec(one.networkFee.value) ?? ZERO) : ZERO);
    return [
      {
        id: one.nonce,
        from: 'trading',
        to,
        asset: coinName(one.asset),
        amount: credit?.amount ?? str(lands > ZERO ? lands : ZERO),
        takes: str(add(asked, one.fee.known ? (dec(one.fee.value) ?? ZERO) : ZERO)),
        ...(flies ? {} : { there: true }),
        leftAt: Date.parse(one.askedAt),
        ...(came === undefined ? {} : { cameAt: came }),
        ...(heardAt === undefined ? {} : { heardAt }),
        ...(to === 'wallet' && landedThere ? { arrival: landedThere.arrivalOf(one.nonce, coinName(one.asset)) } : {}),
        ...(arrival ? { arrival } : {}),
      },
    ];
  });
  return { ways, paidOut };
}
/** What its list says is between two of the person's own places, or is there by now. */
function between(get: Get): Answer<readonly Way[]> {
  const { address } = get(owner);
  const [coming, sent, kept] = [account.deposits(get), get(its) ?? [], get(protectedMoves).at];
  const isProtected = (to: string | null) => to !== null && kept.includes(to.toLowerCase());
  const waits = has(coming) && coming.value.some((one) => one.status === 'confirming');
  // only a deposit that is under way needs to know whose money it can be
  const route: ReturnType<typeof depositRoute> = waits ? depositRoute(get) : { value: null, at: Date.now() };
  const none = { value: null, at: Date.now() };
  const bank = countsPersonal() && spending(get) !== null;
  const says = get(venueSays);
  const into = bank ? intoSpending(get) : none;
  const filling: ReturnType<typeof credits> = bank ? credits(get) : { value: [], at: none.at };
  const paying = outOfSpending(get);
  const isWhole = countsPersonal();
  return all([coming, account.withdrawals(get), route, into, filling, paying], (landing, going, by, till, filled, paid): Way[] => {
    // Check the same transaction on the same network. A reply that came later can describe an earlier block.
    const chain = waits && by?.credits === 'sender' ? by.chainId : undefined;
    const transfers = chain === undefined ? undefined : passages(get).find((one) => one.chainId === chain)?.now;
    const used = new Set<string>();
    const debit = (one: (typeof landing)[number]) => {
      if (one.status !== 'confirming' || !transfers || !has(transfers) || transfers.late || transfers.value.chainId !== chain) return {};
      const amount = dec(one.amount);
      if (amount === null || amount <= ZERO) return {};
      const match = transfers.value.rows.find(
        (r) =>
          !used.has(r.id) &&
          r.hash === one.txHash.toLowerCase() &&
          r.with === by?.address.toLowerCase() &&
          r.token === by?.token.toLowerCase() &&
          r.way === 'out' &&
          r.sure &&
          !r.failed &&
          r.asset === coinName(one.asset) &&
          dec(r.amount) === amount,
      );
      if (!match?.block || !Number.isSafeInteger(match.block) || match.block < 0) return {};
      used.add(match.id);
      return { debit: { id: `wallet-${chain}`, block: match.block } };
    };
    const [landed, credited] = [nameOf(landing, (one) => one.depositRef), nameOf(filled, (one) => one.key)];
    const told = account.withdrawals(get);
    const heardAt = has(told) ? Math.min(told.at, has(filling) ? filling.at : told.at) : undefined;
    const out = outOfTrading(get, { going, till, filled, heardAt });
    const listed = new Set([
      ...going.map((one) => one.nonce),
      ...paid.map((one) => one.id),
      ...[...landing, ...filled].map((one) => one.txHash.toLowerCase()),
    ]);
    const gone = leftWallet(get);
    /** What the wallet's own list has of a transaction: the block it left with. */
    const leaves = (tx: string) => {
      const row = gone.find((one) => one.hash === tx);
      return row?.block === undefined ? {} : { debit: { id: `wallet-${row.chainId}`, block: row.block } };
    };
    /** A deposit on the exchange's list. One that this browser sent left this wallet, so its list still says when, and until then that it lies there. */
    const leftBy = (one: (typeof landing)[number]): Pick<Way, 'debit' | 'departs'> => {
      const [by, tx] = [debit(one), one.txHash.toLowerCase()];
      const mine = sent.find((each) => each.kind === 'deposit' && each.tx?.toLowerCase() === tx);
      if (!mine?.door || mine.to !== null) return by;
      return { ...leaves(tx), ...by, departs: departsOn(get, mine.door.chainId, mine.coin) };
    };
    const reads = protectedReads(get);
    /** The same block for its new place, where that is a protected account: what was read there at that block or later has it already. */
    const lands = (to: string, { debit }: Pick<Way, 'debit'>): Pick<Way, 'read' | 'block'> => {
      const read = reads.get(to.toLowerCase());
      return read && debit && read.id === debit.id ? { read, block: debit.block } : {};
    };
    const isSent = new Set(sent.flatMap((one) => (one.tx ? [one.tx.toLowerCase()] : [])));
    const own = has(says) ? doorIn(says.value) : null;
    /** Paid in at the exchange's own address, in the coin it takes there. */
    const isTaken = (one: (typeof gone)[number]) =>
      !!own &&
      own.credits !== 'account' &&
      own.chainId === one.chainId &&
      ownEnd(own.address.toLowerCase(), one.with) &&
      own.token.toLowerCase() === one.token &&
      coinName(own.asset) === one.asset;
    return [
      // The wallet's own list tells it first, also of what another device sent: until the other place tells it too, it would be in no sum.
      ...gone.flatMap((one): Way[] => {
        if (!one.sure || !one.block || listed.has(one.hash) || isSent.has(one.hash) || Date.now() - one.at > UNSEEN_MS) return [];
        const to = isProtected(one.with)
          ? 'protected'
          : till && ownEnd(till.address, one.with)
            ? 'spending'
            : isTaken(one)
              ? 'trading'
              : null;
        if (to === null) return [];
        return [
          {
            id: one.hash,
            from: 'wallet',
            to,
            asset: one.asset,
            amount: one.amount,
            takes: one.amount,
            leftAt: one.at,
            ...leaves(one.hash),
            // one transaction takes it out of one and puts it into the other
            ...(to === 'protected' ? { there: true, cameAt: one.at, ...lands(one.with, leaves(one.hash)) } : {}),
            ...(to === 'trading' && has(coming) ? { heardAt: coming.at } : {}),
          },
        ];
      }),
      // this browser sent it a moment ago, and no list tells it yet
      ...sent.flatMap((one): Way[] => {
        const isPaid = one.kind === 'payout';
        const id = isPaid
          ? one.key
          : one.kind === 'withdraw'
            ? one.nonce
            : one.kind === 'deposit' || one.kind === 'fill'
              ? one.tx?.toLowerCase()
              : null;
        const out = one.is === 'going' || one.is === 'asking' || one.is === 'left';
        if (
          !id ||
          !out ||
          (one.to !== null && !isProtected(one.to)) ||
          listed.has(id) ||
          one.sentAt === null ||
          Date.now() - one.sentAt > UNSEEN_MS
        )
          return [];
        return [
          {
            id,
            from: isPaid ? 'spending' : one.kind === 'withdraw' ? 'trading' : 'wallet',
            to: one.to !== null ? 'protected' : one.kind === 'deposit' ? 'trading' : one.into === null ? 'wallet' : 'spending',
            asset: one.coin,
            amount: str(sub(dec(one.amount) ?? ZERO, dec(one.fee) ?? ZERO)),
            takes: one.amount,
            unsaid: true,
            leftAt: one.sentAt,
            ...(one.kind !== 'withdraw' && !isPaid && one.door
              ? { ...leaves(id), departs: departsOn(get, one.door.chainId, one.coin) }
              : {}),
            ...(one.kind === 'deposit' && has(coming) ? { heardAt: coming.at } : {}),
          },
        ];
      }),
      // From the wallet to a protected account only this browser says it, also once it is there: the two places are read apart.
      ...sent.flatMap((one): Way[] => {
        // The wallet's balance counts what is in a block, also while that one isn't final.
        const inBlock = one.passed?.at ?? one.endedAt;
        const over = one.is === 'over' || (inBlock !== null && Date.now() - inBlock > UNSEEN_MS);
        if (one.kind !== 'send' || !one.tx || over || !isProtected(one.to)) return [];
        const end = inBlock === null ? { unsaid: true as const } : { there: true as const };
        const id = one.tx.toLowerCase();
        const departs = one.door ? { ...leaves(id), departs: departsOn(get, one.door.chainId, one.coin) } : {};
        const when = { ...(one.sentAt === null ? {} : { leftAt: one.sentAt }), ...(inBlock === null ? {} : { cameAt: inBlock }) };
        const blocks = lands(one.to ?? '', leaves(id));
        return [
          {
            id,
            from: 'wallet',
            to: 'protected',
            asset: one.coin,
            amount: one.amount,
            takes: one.amount,
            ...departs,
            ...when,
            ...end,
            ...blocks,
          },
        ];
      }),
      ...outOfProtected(get, address),
      ...paid,
      ...waysOfIdeas(get),
      ...waysOfSavings(get),
      ...landing
        .filter((one) => one.status !== 'not_credited' && by?.credits !== 'account')
        .map((one) => ({
          id: landed(one),
          ...leftBy(one),
          from: 'wallet' as const,
          to: 'trading' as const,
          asset: coinName(one.asset),
          amount: one.amount,
          takes: one.amount,
          leftAt: Date.parse(one.seenAt),
          ...((one.required ?? Infinity) - (one.confirmations ?? 0) > SOON_BLOCKS ? { far: true as const } : {}),
          ...(has(coming) ? { heardAt: coming.at } : {}),
          ...(one.status === 'credited' ? { there: true as const } : {}),
        })),
      ...out.ways,
      // Spending has seen it and doesn't let it be spent yet
      ...filled
        .filter((one) => !out.paidOut.has(one))
        .map((one) => ({
          id: credited(one),
          from: 'wallet' as const,
          to: 'spending' as const,
          asset: till?.asset ?? 'USDC',
          amount: one.amount,
          takes: one.amount,
          ...(one.status === 'pending' ? {} : { there: true as const }),
        })),
    ].filter(({ from, to }) => isWhole || [from, to].every((one) => one === 'wallet' || one === 'trading'));
  });
}
/** After this long what lies in the account of somebody who lends or owes was surely read again. */
const LENDING_AGAIN_MS = 15_000;
/** What lies in each of the person's places by itself. In trading that is the cash: its worth changes with every price. */
export function lyingNow(
  get: Get,
  networks: Seen['wallet'],
  bank: Seen['spending'],
  { behind, ideas, savings }: { behind: Seen['protected']; ideas: Seen['ideas']; savings: Seen['savings'] },
): Lying[] {
  const [cash, now] = [account.balances(get), account.summary(get)];
  const known = (coins: Answer<readonly Coin[]>) => (has(coins) && !coins.late ? coins.value.filter((one) => one.sure) : null);
  const atOf = (one: Answer<unknown>) => (has(one) ? one.at : undefined);
  const silent = (one: Answer<unknown>) => 'missing' in one && one.missing === 'unread';
  // the same as the total counts, or money that moved would be in one of them and not in the other
  const lending = account.lending(get);
  const lends = has(lending) && !lending.late ? lending.value : null;
  const there = has(cash) && !cash.late && has(now) ? liesIn(now.value, cash.value, lends) : null;
  const rows = there ? there.rows : has(cash) && !cash.late ? cash.value : null;
  const worth = has(now) && !now.late ? (there ? there.dollars : account.worthNow(now.value)) : null;
  return [
    {
      id: 'trading',
      where: 'trading',
      coins: rows && rows.map(({ asset, total }) => ({ asset: coinName(asset), amount: total })),
      at: lends === null ? atOf(cash) : atOf(lending),
      worth,
      ...(lends === null ? {} : { againMs: LENDING_AGAIN_MS }),
    },
    ...networks.map(({ chainId, coins, unread, block }): Lying => ({
      ...(block === undefined ? {} : { block }),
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
    // An account that this device hasn't heard of yet holds nothing. So its first money is seen to arrive, and the wallet is read again before it counts.
    {
      id: 'protected',
      where: 'protected',
      ...(behind && has(behind) && behind.value.read ? { read: behind.value.read } : {}),
      coins: behind ? known(map(behind, (one) => one.coins)) : [],
      at: behind ? atOf(behind) : Date.now(),
      silent: behind ? silent(behind) : false,
    },
    // the same for the first money that goes to an idea
    {
      id: 'ideas',
      where: 'ideas',
      coins: ideas ? known(map(ideas, (one) => [{ asset: 'USDC', amount: one.worth, sure: true }])) : [],
      at: ideas ? atOf(ideas) : Date.now(),
      silent: ideas ? silent(ideas) : false,
    },
    // the same for the first dollars that go into savings
    {
      id: 'savings',
      where: 'savings',
      ...(savings && has(savings) && savings.value.read ? { read: savings.value.read } : {}),
      coins: savings ? known(map(savings, (one) => [{ asset: 'USDC', amount: one.worth, sure: true }])) : [],
      at: savings ? atOf(savings) : Date.now(),
      silent: savings ? silent(savings) : false,
    },
  ];
}

export function pricesOf(prices: Answer<Readonly<Record<string, Quote>>>): Pick<Seen, 'price' | 'change' | 'name'> {
  const priced = has(prices) ? prices.value : {};
  // A coin in the trading account is the one the exchange trades by that name. In a wallet a future's price will do, as for the fee coin.
  const marketOf = (asset: string, where: Where) => priced[`${asset}-USDC`] ?? (where === 'trading' ? undefined : priced[`${asset}-PERP`]);
  return {
    price: (asset, where) => (PAR_ASSETS.has(asset) ? '1' : (marketOf(asset, where)?.mark ?? null)),
    change: (asset, where) => (PAR_ASSETS.has(asset) ? '0' : (marketOf(asset, where)?.change24h ?? null)),
    name: (asset) => coinFullName(asset) ?? null,
  };
}

const onces = perLens(createOnce);
/** While nobody can tell whether something has arrived yet, the lists and places that tell are asked again, and not at their next turn. */
const asked = perLens(() => ({ at: 0 }));
export function asksAgain(get: Get, from?: Time) {
  const last = asked();
  if (Date.now() >= asksNext(last.at, from)) {
    last.at = Date.now();
    const [as, whose] = [lensNow(), readNow(owner).address];
    queueMicrotask(() =>
      through(as, () => {
        askPassages();
        askWallet();
        askProtected();
        askSpending();
        if (whose !== null) reloadVenueReads(`next-withdrawals:${whose}`, `next-deposits:${whose}`);
      }),
    );
  }
  get(reached(asksNext(last.at, from)));
}
const wholes = perLens((): { one: { readonly whose: string; readonly seen: Answer<Seen> } | null } => ({ one: null }));
/** So long the whole picture of before stands while two answers don't agree about a transfer. Then every place says what it holds now, and only the sum waits. */
export const HOLD_MS = 10_000;
const holds = perLens((): { one: { readonly whose: string; readonly since: Time } | null } => ({ one: null }));
/** While only one of trading's two reads has a move, the sum of the moment before stands: it was right, and in a second or two it is again. */
function seenNow(get: Get): Answer<Seen> {
  const whose = account.whose(get) ?? '';
  const isWhole = countsPersonal();
  const [coins, bank] = [wallet(get), isWhole ? spending(get) : null];
  const priced = pricesOf(asAnswer(get(quotes)));
  const behind = isWhole ? inProtected(get, (asset) => priced.price(asset, 'protected') !== null) : null;
  const ideas = isWhole ? inIdeas(get) : null;
  const savings = isWhole ? inSavings(get) : null;
  const orders = inOrders(
    get,
    coins.map((one) => one.chainId),
  );
  const last = wholes();
  // Spending that was emptied is no place any more, and still one that money left.
  const left = isWhole ? (bank ?? spendingKept(get)) : null;
  const moving = onces()(whose, lyingNow(get, coins, left, { behind, ideas, savings }), between(get));
  if (moving.asks) asksAgain(get, moving.asksFrom);
  const seen = seenOf(get, coins, bank, { behind, ideas, savings, orders }, moving);
  const held = holds();
  if (!moving.apart) held.one = null;
  else if (held.one?.whose !== whose) held.one = { whose, since: Date.now() };
  if (moving.apart && has(seen)) {
    // No other figure may be older than its own answer because of it. Together they aren't of one moment, so whoever adds them up is told that they are late.
    if (held.one && get(reached(held.one.since + HOLD_MS))) return { ...seen, late: true, value: { ...seen.value, undecided: true } };
    if (last.one?.whose === whose && has(last.one.seen)) return last.one.seen;
    // A page that has just been opened has no sum from before, and none that is wrong for a moment.
    return LOADING;
  }
  last.one = { whose, seen };
  return seen;
}
/** So long every place has to answer before the total goes on without it. A slow line brings most within three seconds. */
const LOADS_MS = 10_000;
const SILENT = { missing: 'unread', why: 'It hasn’t answered yet.' } as const;
const loadings = perLens((): { one: { readonly whose: string; readonly since: Time } | null } => ({ one: null }));
/** Something has loaded for so long that nobody should wait for it any more without a word. */
function loadsLong(get: Get, of: readonly (Answer<unknown> | null)[]): boolean {
  const whose = account.whose(get) ?? '';
  const loads = loadings();
  if (!of.some((one) => one && !has(one) && one.missing === 'loading')) {
    loads.one = null;
    return false;
  }
  if (loads.one?.whose !== whose) loads.one = { whose, since: Date.now() };
  return get(reached(loads.one.since + LOADS_MS));
}
function seenOf(
  get: Get,
  wallets: Seen['wallet'],
  spends: Seen['spending'],
  apart: {
    behind: Answer<InProtected> | null;
    ideas: Answer<InIdeas> | null;
    savings: Answer<InSavings> | null;
    orders: Answer<InOrders> | null;
  },
  moves: Seen['between'],
): Answer<Seen> {
  const { address } = get(owner);
  const now = [copyStands(get), trading(get), asAnswer(get(quotes))] as const;
  const late = loadsLong(get, [...now, ...wallets.map((one) => one.coins), spends, moves, ...Object.values(apart)]);
  /** What still loads by then is named as a gap, and counted as soon as it comes. */
  const or = <A extends Answer<unknown> | null>(one: A): A | typeof SILENT =>
    late && one && !has(one) && one.missing === 'loading' ? SILENT : one;
  const [copied, moving, bank] = [or(now[0]), or(moves), or(spends)];
  const coins = wallets.map((one) => ({ ...one, coins: or(one.coins) }));
  const [behind, ideas, savings, orders] = [or(apart.behind), or(apart.ideas), or(apart.savings), or(apart.orders)];
  // while nobody knows whose account it is, it isn't counted, and is named. What lies in their other places is theirs all the same
  const whose: Answer<never> | null =
    !has(copied) && copied.missing === 'unread'
      ? { missing: 'unread', why: `${COPY_UNREAD}.`, ...('unconnected' in copied && copied.unconnected ? { unconnected: true } : {}) }
      : null;
  const [own, prices] = [whose ?? or(now[1]), or(now[2])];
  const till = bank ? intoSpending(get) : null;
  const parts: readonly Answer<unknown>[] = [
    own,
    ...coins.map((one) => one.coins),
    ...(bank ? [bank] : []),
    ...[behind, ideas, savings, orders].filter((one) => one !== null),
    moving,
    prices,
  ];
  // a total that grows while its parts come in looks like money that arrived
  if (address === null) return has(own) ? LOADING : own;
  if ([copied, ...parts].some((one) => !has(one) && one.missing === 'loading')) return LOADING;
  const read = parts.flatMap((one) => (has(one) ? [one] : []));
  const { up } = get(venueStatus);
  return {
    value: {
      address,
      exchange: up ? (up.venue.practice ? '' : up.venue.displayName) : null,
      // `OWNER_ONLY_INTENTS`: an exchange takes no withdrawal that another key signed, and ours neither
      yours: !!up && !stays(up),
      trading: own,
      wallet: coins,
      // a bank that names no address for this person pays nothing out for them either
      spending: bank && has(bank) && till && has(till) ? { ...bank, value: { ...bank.value, stays: till.value === null } } : bank,
      ...(behind ? { protected: behind } : {}),
      ...(ideas ? { ideas } : {}),
      ...(savings ? { savings } : {}),
      ...(orders ? { orders } : {}),
      between: moving,
      ...pricesOf(prices),
      copied: has(copied) && copied.value,
    },
    at: read.length > 0 ? Math.min(...read.map((one) => one.at)) : Date.now(),
    ...(read.some((one) => one.late) ? { late: true } : {}),
  };
}

const standing = perLens(createStands);
export const have: Live<Have> = live(account.whose, (get) => standing()(account.whose(get), seenNow(get)));
const part = <T>(pick: (all: Have) => T): Live<T> => live(account.whose, (get) => map(asAnswer(get(have)), pick));

const DAY = 86_400_000;
const isBehind = perLens(() => createBehind(CENT));
const waitings = perLens((): { one: { readonly whose: string; readonly since: Time } | null } => ({ one: null }));
const coinsMoved = perObject((moved: readonly Moved[]) =>
  cameIn(moved).flatMap(({ at, legs }) => legs.flatMap((leg) => (leg.where === 'trading' && !isDollar(leg.asset) ? [{ ...leg, at }] : []))),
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
  const waits = isBehind()([whose, ...silent].join('\n'), lies, told, coinsReadAt(get), cash.at);
  const waiting = waitings();
  if (!waits || told === null) waiting.one = null;
  else if (waiting.one?.whose !== whose) waiting.one = { whose, since: Date.now() };
  if (!waits || !waiting.one) return waits ? 'waits' : false;
  if (get(reached(waiting.one.since + WAIT_MS))) return 'over';
  return get(reached(waiting.one.since + SOON_MS)) ? 'late' : 'waits';
});

/** The coins, each with what it did in a day and since it was bought, where the lists of what happened tell it. */
export const holdings: Live<readonly Holding[]> = live(account.whose, (get) => {
  const [there, lists, waits] = [asAnswer(get(have)), get(listed), get(coinsBehind)];
  return map(there, (all) => {
    const rows = written(all).holdings;
    const whole = has(lists) && lists.value.gaps.length === 0 && !waits ? lists.value.moved : null;
    const now = Date.now();
    /** Since when all of it lies there is told by a list, or that it was there a day ago. A coin that came a minute ago made nothing in its day. */
    const isTold = (one: Holding): boolean => {
      const { where, asset } = one;
      if (isDollar(asset) || !has(lists) || (where !== 'wallet' && !AS_NOW.has(where))) return true;
      const left = unexplained(where, all.holdings, lists.value.moved).get(asset) ?? ZERO;
      if (left === ZERO || where !== 'wallet') return left === ZERO;
      const { passages } = lists.value;
      return (
        passages.every(({ from, coins }) => from !== null && from <= now - DAY && (!coins || coins.includes(asset))) &&
        !cameUnseen(one, left, passages)
      );
    };
    return rows.map((one) => {
      if (whole === null) return { ...one, day: null };
      const bought = boughtOf(one, whole);
      return {
        ...one,
        day: isTold(one) ? dayOf(one, whole, now) : null,
        ...(soldInADay(one, whole, now) ? { sold: true } : {}),
        ...(bought ? { bought } : {}),
      };
    });
  });
});
export const places: Live<readonly Place[]> = part((now) => written(now).places);
export const gaps: Live<readonly Gap[]> = part((now) => now.gaps);
/** What lies in one wallet and in its trading account. Null: that one couldn't be read, which is no zero. */
export interface LiesElsewhere {
  readonly wallet: Scaled | null;
  readonly trading: Scaled | null;
  /** What each of the two is made of, by its exact worth. */
  readonly made: Readonly<Record<'wallet' | 'trading', readonly (Omit<ElsewhereCoin, 'value' | 'cents'> & { readonly of: Scaled })[]>>;
}
export function elsewhereOf(now: Have | null): LiesElsewhere {
  const worth = (where: Where): Scaled | null => {
    const place = now?.places.find((one) => one.where === where);
    return place && place.read !== 'unknown' ? dec(place.value) : null;
  };
  const made = (where: 'wallet' | 'trading', beside?: Where): LiesElsewhere['made']['wallet'] => {
    const all = new Map<string, LiesElsewhere['made']['wallet'][number]>();
    for (const one of now?.holdings ?? []) {
      if ((one.where !== where && one.where !== beside) || one.aside || one.onItsWay || one.value === null) continue;
      const [{ asset, name }, was] = [one, all.get(one.asset)];
      const amount = str(add(dec(was?.amount ?? null) ?? ZERO, dec(one.amount) ?? ZERO));
      all.set(asset, { ...was, asset, ...(name ? { name } : {}), where, amount, of: add(was?.of ?? ZERO, dec(one.value) ?? ZERO) });
    }
    return [...all.values()];
  };
  // what its orders hold on a network of their own lies in that wallet too
  const [wallet, held] = [worth('wallet'), worth('orders') ?? ZERO];
  return {
    wallet: wallet === null ? null : add(wallet, held),
    trading: worth('trading'),
    made: { wallet: made('wallet', 'orders'), trading: made('trading') },
  };
}
/** The moves that the picture above still counts as on their way, by the number or the transaction of each: none of them is told as arrived. */
export const flying: Live<Have['flying']> = part((now) => now.flying);
const NONE_LANDED: readonly string[] = [];
/** The moves that it counts where they lie, although their list still says that they are on their way. */
export const landed: Live<readonly string[]> = part((now) => now.landed ?? NONE_LANDED);

const UNSAID = 'The withdrawable amount is unknown right now.';
/** All that may leave now of the total above it: beside a borrowed account the person's own wallet is in neither. Where one place didn't say, nobody knows the sum. */
export const mayLeave: Live<Dec> = live(account.whose, (get) => {
  const now = asAnswer(get(have));
  if (!has(now)) return now;
  const unsaid = now.value.gaps.some(
    (one) => !one.aside && (one.id.startsWith('leaves-') || one.id === 'trading' || one.id === 'spending'),
  );
  // the same dollars could be in two of them, or in none
  if (unsaid || now.value.undecided) return { missing: 'unread', why: UNSAID };
  const counted = written(now.value).places.filter((one) => !one.aside);
  const sum = sumOf(counted.map((one) => dec(one.mayLeave) ?? ZERO));
  // A separate account with no price makes trading's total unknown, but the main account still says what may leave.
  if (sum === ZERO && counted.some((one) => (one.where === 'wallet' || one.where === 'spending') && one.read === 'unknown'))
    return { missing: 'unread', why: UNSAID };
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

/** What lies in the trading account, by the same count as its place in `have`, but without waiting for the wallet and Spending. */
function inTrading(get: Get): Pick<Account, 'inTrading' | 'forCoins' | 'buysCoins' | 'lends' | 'separateDollars' | 'behind'> {
  const [own, rows, now, held] = [trading(get), account.balances(get), account.summary(get), account.heldPositions(get)];
  const lending = account.lending(get);
  const mayLend = !has(lending) || lending.value !== null;
  if (!has(rows) || !has(now)) return { inTrading: null, ...(mayLend ? { lends: true } : {}) };
  const lends = mayLend || rows.value.some((one) => positive(one.owed ?? '0'));
  const other = otherSide(now.value, rows.value);
  // what buys a coin doesn't wait for what of it is theirs
  const buys = {
    ...(other ? { forCoins: other } : {}),
    buysCoins: rows.value.find((one) => one.asset === coinName(now.value.asset))?.free ?? '0',
    ...(lends ? { lends } : {}),
  };
  if (!has(own)) return { inTrading: null, ...buys };
  const prices = asAnswer(get(quotes));
  const nothing = { wallet: [], spending: null, between: { value: [], at: own.at } };
  const alone = haveOf({ address: '', exchange: '', trading: own, ...nothing, ...pricesOf(prices) }, own.at);
  const { places, gaps } = alone;
  const value = places.find((one) => one.where === 'trading' && one.read !== 'unknown')?.value;
  // the desk calls it the margin, so what an isolated trade made since isn't told there
  const margins = new Map(has(held) ? held.value.map((one) => [one.symbol, one.margin]) : []);
  const behind = behindOf(
    alone,
    own.value.positions.map((one) => ({ ...one, amount: margins.get(one.id) ?? one.amount })),
  );
  // while the prices are still on their way a coin would be missing from it
  const whole = has(prices) || !gaps.some((one) => one.id.startsWith('price-'));
  const separate = own.value.separate?.filter((one) => one.asset === 'USDC');
  return {
    inTrading: whole ? (value ?? null) : null,
    ...buys,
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
/**
 * The same, only to be drawn (`plug.seen`): while a place doesn't answer it has the last total from before, and says from when that is. Where a place is
 * missing in the total it shows, of now or from before, it says that too (`part`).
 */
export const drawnAccount: Live<Account> = derive((get): Known<Account> => {
  const [now, whole] = [get(ownAccount), get(have)];
  if (!('value' in now) || !('value' in whole)) return now;
  const last = whole.value.stands;
  const everything = last ? last.everything : (now.value.everything ?? null);
  if (everything === null) return now;
  const value = { ...now.value, everything, ...((last ? last.part : lacksPlace(whole.value)) ? { part: true as const } : {}) };
  return last ? { is: 'old', value, at: last.since } : { ...now, value };
});
