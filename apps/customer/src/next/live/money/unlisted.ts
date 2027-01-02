/** Whether money came into a place of theirs, left it or was made there so lately that the lists of what moved don't tell of it yet. */
import type { VenueAccountHistory } from '../../../features/trade/venue-api';
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import { add, compare, dec, ratio, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Time } from '../../plug';
import * as account from '../account';
import { owner, venueSays } from '../services';
import { derive, has, lensNow, perLens, perObject, readNow, through, type Answer, type Get } from '../store';
import { asksIdeasNow } from './ideas';
import { have } from './index';
import { apart, askPassages, departed, listed, passages } from './lists';
import type { Moved } from './moved';
import { byPrice, cameIn, driftOf, isDollar, listedSince } from './past';
import { whichOne } from './settled';
import { answer } from './then';

/** Our service gives a list of the exchange out again for so long, and says of it that it is new (`READ_FRESH_MS.heavy`). */
const GIVEN_AGAIN_MS = 15_000;
const ONE = dec('1')!;

interface Lies {
  /** What the lists don't explain of what lies there, and how much of that can come from a price. */
  readonly left: Scaled;
  readonly most: Scaled;
  /** Whether something else knows that it lay there before. Null: not yet. */
  readonly isOld: () => boolean | null;
  /** When what lies there was read, and when the list was that was read longest ago. */
  readonly lay: Time;
  readonly told: Time;
}
/**
 * Whether what lies in the trading account is newer than the lists of what came and went there. The balance is read every two seconds and a list every
 * fifteen, so for some seconds a deposit is in the one and in none of the others: "$0 came in" beside $10,000 that did. Remembers for one person at a time.
 *
 * A list that was asked for after the money came and still doesn't tell of it never will. From then on that much counts as old, so that the next trade or
 * deposit is noticed by itself. `ask`: asks for the lists at once, so that nobody waits for their next turn.
 */
export function createNewer(ask: () => void): (whose: string, lies: Lies) => boolean {
  let last: { readonly whose: string; readonly old: Scaled; readonly since: Time | null } | null = null;
  return (whose, { left, most, isOld, lay, told }) => {
    const { old, since } = last?.whose === whose ? last : { old: ZERO, since: null };
    const known = [ZERO, old].find((one) => compare(left > one ? sub(left, one) : sub(one, left), most) <= 0);
    if (known !== undefined) {
      last = { whose, old: known, since: null };
      return false;
    }
    const before = isOld();
    if (before === null) return true;
    if (!before && since === null) {
      last = { whose, old, since: lay };
      ask();
    }
    if (!before && told < (since ?? lay) + GIVEN_AGAIN_MS) return true;
    last = { whose, old: left, since: null };
    return false;
  };
}

interface Coin {
  readonly asset: string;
  /** What the lists don't explain of how much of it lies there. */
  readonly left: Scaled;
  /** What one of it is worth. Null: not known, and then it is in no sum either. */
  readonly each: Scaled | null;
}
/**
 * The same for the wallet, which is read every ten seconds, and its list every twenty: "$0 came in" for ten seconds beside $249 that did (a walk, 28 Dec
 * 2026). What the first look finds is believed: both were read at that moment, and not every list goes back to the wallet's first day. From then on it
 * waits where more lies there than the lists had explained before, by a dollar at least. What left the wallet is told by this browser itself.
 */
export function createCame(ask: () => void): (whose: string, coins: readonly Coin[], lay: Time, told: Time) => boolean {
  let last: { readonly whose: string; readonly most: ReadonlyMap<string, Scaled>; readonly since: Time | null } | null = null;
  return (whose, coins, lay, told) => {
    const was = last?.whose === whose ? last : null;
    const over = ({ asset, left }: Coin) => sub(left, was?.most.get(asset) ?? ZERO);
    const isMuch = (amount: Scaled, each: Scaled | null) =>
      each !== null && compare(times(amount < ZERO ? -amount : amount, each), ONE) >= 0;
    // whatever lay there before, nothing is left to wait for once the lists explain all of it
    const isMore = was !== null && coins.some((one) => over(one) > ZERO && isMuch(over(one), one.each) && isMuch(one.left, one.each));
    if (isMore && was.since === null) {
      last = { ...was, since: lay };
      ask();
    }
    if (isMore && told < (was.since ?? lay) + GIVEN_AGAIN_MS) return true;
    // the list can also be the first to tell. Then less lies there for a moment, and what comes after it is nothing new
    const higher = was ? coins.filter((one) => over(one) > ZERO) : coins;
    last = { whose, most: new Map([...(was?.most ?? []), ...higher.map((one) => [one.asset, one.left] as const)]), since: null };
    return false;
  };
}

/** The lists that tell what came into the trading account, left it or was made in it lately, by the name each is asked for under. */
const LATELY = {
  'next-arrivals': account.arrivals,
  'next-withdrawals': account.withdrawals,
  'next-departures': departed,
  'next-own-moves': apart,
  'next-funding': account.funding,
};
/** When the one of them was read that was read longest ago. */
function toldAt(get: Get): Time {
  const reads: Answer<unknown>[] = [...Object.values(LATELY), account.readFills].map((one) => one(get));
  return Math.min(...reads.flatMap((one) => (has(one) ? [one.at] : [])));
}
/** Asks for them now and not at their next turn. */
const askLately = (address: string): void => reloadVenueReads(...Object.keys(LATELY).map((name) => `${name}:${address}`));

/** What every trade and all funding put into the dollars of the trading account, by the lists alone. */
const madeByLists = perObject((moved: readonly Moved[]) =>
  sumOf(
    moved.map((one) =>
      // what an idea made lies in its own account
      one.where === 'ideas'
        ? ZERO
        : sub(add(one.closed, one.funding), one.kind === 'perp' && one.fee && isDollar(one.fee.asset) ? one.fee.amount : ZERO),
    ),
  ),
);
const pointsOf = (one: VenueAccountHistory['pnl']) => (one.known ? one.value : []);
/** A point of the exchange's record that is younger than this can be from after the money came, and then it explains nothing. */
const OLD_MS = 60_000;
const isNewer = perLens(() =>
  createNewer(() => {
    const { address } = readNow(owner);
    // whoever is being told isn't told again in the middle of it
    queueMicrotask(() => {
      if (address) askLately(address);
      asksIdeasNow();
    });
  }),
);
/**
 * Money came into the trading account or left it, or was made there, that its lists don't tell of yet: until they do, no sum of them counts and no past is
 * worked out from them. "$0 came in" was what they said for up to half a minute after a deposit. What they never explain, because something happened long
 * ago that no list has, holds nothing up: the exchange's own record knows that it lay there before.
 *
 * What a price can do isn't noticed: a dollar, and half a percent of what is open.
 */
export const unlisted = derive((get): boolean => {
  const [lists, seen, held, now, cash] = [
    get(listed),
    answer(get(have)),
    account.heldPositions(get),
    account.summary(get),
    account.balances(get),
  ];
  if (!has(lists) || !has(seen) || !has(held) || !has(now) || !has(cash) || seen.value.copied) return false;
  // a list that is missing is named, and then nothing is summed up either
  if (lists.value.gaps.some((one) => one.of === 'trading')) return false;
  const there = cameIn(lists.value.moved);
  const here = seen.value.holdings.filter((one) => one.where === 'trading' && !one.onItsWay && isDollar(one.asset));
  // no list tells of interest before it is paid
  const dollars = sub(sumOf(here.map((one) => dec(one.amount) ?? ZERO)), dec(seen.value.interest ?? '0') ?? ZERO);
  const open = sumOf(
    held.value.map((one) => {
      const worth = times(dec(one.size) ?? ZERO, dec(one.markPrice) ?? ZERO);
      return worth < ZERO ? -worth : worth;
    }),
  );
  const inOpen = sumOf(held.value.map((one) => dec(one.unrealisedPnl) ?? ZERO));
  const isOld = (): boolean | null => {
    const all = account.historyOf(get, 'all');
    if (!has(all)) return all.missing === 'loading' ? null : false;
    const [pnl, worth] = [pointsOf(all.value.pnl), pointsOf(all.value.accountValue)];
    const last = dec(pnl.at(-1)?.value) ?? ZERO;
    const old = worth.filter((one) => Date.parse(one.at) < Date.now() - OLD_MS);
    // play money is there from the first moment of its record, and no list ever tells of it
    const says = get(venueSays);
    const first = has(says) && says.value?.venue.practice ? worth[0] : old[0];
    const from = [first, old.at(-1)].flatMap((one) => {
      const made = dec(pnl.find(({ at }) => at === one?.at)?.value);
      return one && made !== null ? [{ at: Date.parse(one.at), worth: dec(one.value) ?? ZERO, made: sub(last, made) }] : [];
    });
    return [{ at: -Infinity, worth: ZERO, made: last }, ...from].some((start) => driftOf(dollars, start, there, open) !== null);
  };
  return isNewer()(whichOne(get), {
    left: sub(dollars, sumOf([listedSince(there)(String(-Infinity)), madeByLists(there), inOpen])),
    most: byPrice(open),
    isOld,
    lay: Math.max(now.at, cash.at),
    told: toldAt(get),
  });
});

/** What the lists say went into the wallet less what went out of it, of each coin. */
const inWallet = perObject((moved: readonly Moved[]): ReadonlyMap<string, Scaled> => {
  const all = new Map<string, Scaled>();
  for (const { legs } of moved)
    for (const { where, asset, amount } of legs) if (where === 'wallet') all.set(asset, add(all.get(asset) ?? ZERO, amount));
  return all;
});
const isCame = perLens(() =>
  createCame(() => {
    const as = lensNow();
    queueMicrotask(() => through(as, askPassages));
  }),
);
/** Money came into the wallet that its list doesn't tell of yet. */
export const unlistedInWallet = derive((get): boolean => {
  const [lists, seen] = [get(listed), answer(get(have))];
  if (!has(lists) || !has(seen) || seen.value.copied || lists.value.gaps.length > 0) return false;
  // a wallet that doesn't answer hasn't changed
  if (seen.value.gaps.some((one) => one.where === 'wallet' && one.amount === null && !one.id.startsWith('leaves-'))) return false;
  const moved = inWallet(lists.value.moved);
  const lies = seen.value.holdings.filter((one) => one.where === 'wallet');
  const coins = [...new Set([...moved.keys(), ...lies.map((one) => one.asset)])].map((asset): Coin => {
    const of = lies.filter((one) => one.asset === asset);
    const amount = sumOf(of.map((one) => dec(one.amount) ?? ZERO));
    const priced = of.find((one) => one.value !== null && (dec(one.amount) ?? ZERO) > ZERO);
    const each = isDollar(asset) ? ONE : priced ? ratio(dec(priced.value) ?? ZERO, dec(priced.amount)!) : null;
    return { asset, left: sub(amount, moved.get(asset) ?? ZERO), each };
  });
  const [now, cash] = [account.summary(get), account.balances(get)];
  const lay = Math.max(has(now) ? now.at : -Infinity, has(cash) ? cash.at : -Infinity);
  const told = passages(get).flatMap(({ now }) => (has(now) ? [now.at] : []));
  return isCame()(whichOne(get), coins, lay, Math.min(...told));
});
