/**
 * Money on its way between two of their own wallets, counted once. Each wallet is read by itself, and so is the trading account behind it: what has left the
 * one and isn't in the other yet lies in neither, and what the newer of two reads shows already can still stand in the older one.
 */
import { dec, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import * as account from '../account';
import { quotes } from '../market';
import { its } from '../moves/sending/own';
import { owner } from '../services';
import {
  asIn,
  countsPersonal,
  derive,
  has,
  lensOn,
  LOADING,
  perKey,
  perLens,
  through,
  type Answer,
  type Get,
  type Lens,
  type Store,
} from '../store';
import type { Between } from './have';
import { asAnswer, asksAgain, lyingNow, outOfTrading, pricesOf } from './index';
import { leftWallet, passages } from './lists';
import { createOnce, type Lying, type Way } from './once';
import { credits, intoSpending, spending, wallet } from './reads';
import { whichOne } from './settled';

export interface Crossing {
  readonly all: readonly Between[];
  readonly worth: Scaled;
  /** Nobody can tell whether these have arrived, so they are in no sum and have to be named. */
  readonly unknown: readonly Between[];
  /** One of the two places was read before it moved and the other after, so for a moment the sum of both has it twice or not at all. */
  readonly apart?: true;
}
/** What moved longer ago than this is in every balance that is read now. */
const LATELY_MS = 10 * 60_000;
/** So long what left for Spending can be on its way there before that one has heard of it. */
const UNSEEN_MS = 2 * 60_000;
/** So long what this browser sent is looked for in the two wallets themselves, while the wallet still asks or the network hasn't taken it. */
const OPEN_MS = 10 * 60_000;
/** What the two wallets held of its coin when this browser was about to send it, by its name in the book. A switch to the other one changes nothing of it. */
const begins = perKey((_id): { one: readonly [from: Scaled, to: Scaled] | null } => ({ one: null }));
/**
 * Where a payment lies that no list tells yet, by the two wallets themselves: they are read at different moments, so their sum has it twice for a while, or
 * not at all. Null: they don't say, because something else moved there too or nobody saw them before it.
 */
export function betweenTwo(before: readonly [Scaled, Scaled] | null, now: readonly [Scaled, Scaled], amount: Scaled): Seen | null {
  if (before === null) return null;
  const [left, came] = [sub(before[0], now[0]), sub(now[1], before[1])];
  const [hasLeft, hasCome] = [left >= amount, came >= amount];
  // more than it can have come from somebody else: then the sum waits for a list that says so, and has nothing twice
  if (hasCome) return hasLeft ? 'one' : 'both';
  if (came !== ZERO) return null;
  return left === amount ? 'neither' : left === ZERO ? 'one' : null;
}
export type Seen = 'one' | 'neither' | 'both';
const NOTHING = { behind: null, ideas: null, savings: null };
const low = (one: string | null | undefined) => (one ?? '').toLowerCase();

/** The wallet it comes from stands among the places under this name: with "wallet" the one it goes to is meant. */
const FROM = 'orders';
const from = (one: Lying): Lying => {
  if (one.where === 'trading') return one;
  const { block, ...rest } = one;
  const read = block === undefined ? {} : { read: { id: one.id, block } };
  return { ...rest, ...read, id: `from-${one.id}`, where: FROM };
};

/** From that wallet, and from the trading account behind it, to the one that is looked at. */
const crossingFrom = perKey((key): Store<Answer<Crossing>> => {
  const [address, home] = key.split(' ') as [string, string];
  const as: Lens = lensOn(address, home === 'true');
  const onces = perLens(createOnce);
  return derive((get): Answer<Crossing> => {
    const there: Get = <U>(one: Store<U>): U =>
      one === (owner as Store<unknown>) ? ({ address, unknown: false } as U) : get(asIn(as, one));
    const here = low(get(owner).address);
    const bank = countsPersonal() ? spending(get) : null;
    const [into, filled] = bank ? [intoSpending(get), credits(get)] : [null, null];
    const till = into && has(into) ? into.value : null;
    const credited = filled && has(filled) ? filled.value : [];
    const going = account.withdrawals(there);
    if (!has(going)) return going.missing === 'loading' ? LOADING : { value: { all: [], worth: ZERO, unknown: [] }, at: Date.now() };
    const { ways } = outOfTrading(get, { going: going.value, till, filled: credited, heardAt: going.at });

    const [theirs, own] = [wallet(there), wallet(get)];
    const places = [
      ...lyingNow(there, theirs, null, NOTHING)
        .filter(({ where }) => where === 'trading' || where === 'wallet')
        .map(from),
      ...lyingNow(get, own, bank, NOTHING).filter(({ where }) => where === 'wallet' || where === 'spending'),
    ];
    const readAt = new Map(theirs.map(({ chainId, block }) => [chainId, block]));
    const rows = new Map<string, Way>();
    const tell = (hash: string, id: string, way: Omit<Way, 'id' | 'from' | 'takes'>) => {
      // one transaction has its number in both lists, and the first of several goes by it
      const name = rows.has(hash) && id !== hash ? id : hash;
      if (!rows.has(name)) rows.set(name, { ...way, id: name, from: FROM, takes: way.amount });
    };
    const isLate = (at: number, ms: number) => Date.now() - at > ms;
    const blocksOf = (chainId: number, block: number | undefined): Pick<Way, 'read' | 'block'> => {
      const read = readAt.get(chainId);
      return block === undefined || read === undefined ? {} : { read: { id: `wallet-${chainId}`, block: read }, block };
    };
    const told = new Set<string>();
    for (const one of leftWallet(there)) {
      if (!one.sure || isLate(one.at, LATELY_MS)) continue;
      const moves = { asset: one.asset, amount: one.amount, leftAt: one.at };
      if (low(one.with) === here) {
        told.add(one.hash);
        // one transaction takes it out of one and puts it into the other
        tell(one.hash, one.id, { ...moves, to: 'wallet', there: true, cameAt: one.at, ...blocksOf(one.chainId, one.block) });
      } else if (
        till &&
        low(one.with) === low(till.address) &&
        !isLate(one.at, UNSEEN_MS) &&
        !credited.some(({ txHash }) => low(txHash) === one.hash)
      )
        tell(one.hash, one.id, { ...moves, to: 'spending' });
    }
    // the list of the wallet it came into can have it first
    for (const { chainId, now } of passages(get))
      for (const one of has(now) ? now.value.rows : []) {
        if (one.way !== 'in' || one.failed || !one.sure || low(one.with) !== address || told.has(one.hash) || isLate(one.at, LATELY_MS))
          continue;
        const moves = { asset: one.asset, amount: one.amount, leftAt: one.at, cameAt: one.at };
        tell(one.hash, one.id, { ...moves, to: 'wallet', there: true, ...blocksOf(chainId, one.block) });
      }
    const held = (where: string, chainId: number, asset: string): Scaled | null => {
      const place = places.find(({ id }) => id === (where === FROM ? `from-wallet-${chainId}` : `wallet-${chainId}`));
      if (!place?.coins || place.unread?.includes(asset)) return null;
      return sumOf(place.coins.flatMap((one) => (one.asset === asset ? [dec(one.amount) ?? ZERO] : [])));
    };
    const sent = get(asIn(as, its)) ?? [];
    const numbers = new Set(sent.flatMap(({ tx }) => (tx ? [tx.toLowerCase()] : [])));
    /** What the lists tell and no number in the book explains: one of these can be a payment that has no number here yet. */
    const spare = [...rows.entries()].flatMap(([hash, way]) => (numbers.has(hash) ? [] : [way]));
    const between: Between[] = [];
    let isTwice = false;
    /** The two wallets say themselves where it lies. */
    const isSeen = (one: (typeof sent)[number]): boolean => {
      if (one.kind !== 'send' || low(one.to) !== here || one.is === 'over' || !one.door) return false;
      const [out, into] = [held(FROM, one.door.chainId, one.coin), held('wallet', one.door.chainId, one.coin)];
      const begin = begins(one.id);
      if (one.sentAt === null) {
        if (out !== null && into !== null) begin.one = [out, into];
        return true;
      }
      if (out === null || into === null || isLate(one.endedAt ?? one.passed?.at ?? one.sentAt, OPEN_MS)) return false;
      const where = betweenTwo(begin.one, [out, into], dec(one.amount) ?? ZERO);
      if (where === 'both') isTwice = true;
      if (where === 'neither')
        between.push({ id: one.tx?.toLowerCase() ?? one.id, from: FROM, to: 'wallet', asset: one.coin, amount: one.amount });
      return where !== null;
    };
    // this browser sent it a moment ago, and no list tells it yet
    for (const one of sent) {
      const tx = one.tx?.toLowerCase();
      if (tx && rows.has(tx)) continue;
      const at = tx
        ? -1
        : spare.findIndex((way) => way.asset === one.coin && way.amount === one.amount && (way.leftAt ?? 0) >= (one.sentAt ?? Infinity));
      if (at >= 0) spare.splice(at, 1);
      if (at >= 0 || isSeen(one)) continue;
      if (one.kind !== 'send' || !tx || low(one.to) !== here || one.is === 'over' || one.sentAt === null || rows.has(tx)) continue;
      const inBlock = one.passed?.at ?? one.endedAt;
      if (isLate(inBlock ?? one.sentAt, UNSEEN_MS)) continue;
      const end = inBlock === null ? { unsaid: true as const } : { there: true as const, cameAt: inBlock };
      tell(tx, tx, { asset: one.coin, amount: one.amount, to: 'wallet', leftAt: one.sentAt, ...end });
    }

    const whose = `${whichOne(get)} ${account.whose(there)}`;
    const moving = onces()(whose, places, { ...going, value: [...ways, ...rows.values()] });
    if (moving.asks || isTwice) {
      asksAgain(get, moving.asksFrom);
      through(as, () => asksAgain(get, moving.asksFrom));
    }
    if (!has(moving)) return moving;
    const { price } = pricesOf(asAnswer(get(quotes)));
    const all = between.length > 0 ? [...moving.value, ...between] : moving.value;
    const worth = sumOf(all.map(({ asset, amount }) => times(dec(amount) ?? ZERO, dec(price(asset, 'wallet')) ?? ZERO)));
    const apart = moving.apart || isTwice ? { apart: true as const } : {};
    return { value: { all, worth, unknown: moving.unknown ?? [], ...apart }, at: moving.at };
  });
});
export const crossing = (one: Lens): Store<Answer<Crossing>> => crossingFrom(`${one.address} ${one.home}`);
