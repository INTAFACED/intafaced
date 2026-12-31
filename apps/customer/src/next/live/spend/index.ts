/** "You can spend" for the person's own account. The sums are the package's; here is only what they are asked about. */
import { leaves, mayLeave, spendable, type Way as Leaving } from '@intafaced/spendable';
import { coinName } from '@intafaced/contracts/coin-name';
import { dec, str, ZERO, type Scaled } from '../../../data/decimal';
import { PAR_ASSETS } from '../../../features/money/screen/standing';
import type { WorstDay } from '../../night/rows';
import type { Dec, Known, Live, MarketId } from '../../plug';
import type { Place, Way } from '../../plug/money';
import type { PayNow } from '../../plug/pay';
import type { FromTrading, SpendNow, SpendPart } from '../../plug/spend';
import { byNameIn } from '../../base/by-name';
import type { Have } from '../money/have';
import type { Around } from '../risk/dangers';
import { reading } from '../risk/own';
import { lookAt, walkOf } from '../risk/walk';
import { derive, type Get, type Pace, type Store } from '../store';

export interface SpendDeps {
  /** Who is signed in with an account of their own that can be traded from here. Null: a visitor, or somebody who looks at another account. */
  readonly mine: Store<string | null>;
  readonly pay: Live<PayNow>;
  readonly have: Live<Have>;
  readonly ways: Live<readonly Way[]>;
  /** What the exchange lets go. Null: not read. */
  readonly withdrawable: (get: Get) => Dec | null;
  /** Null: the account isn't read yet. */
  readonly around: (get: Get) => Around | null;
  readonly worstDay: Live<Readonly<Record<MarketId, WorstDay>>>;
  readonly pace: Pace;
}

const CENT = dec('0.01')!;
const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);
/** Down to a cent, so that a payment of what is written goes through. */
const written = (x: Scaled): Dec => str(x > ZERO ? (x / CENT) * CENT : ZERO);
const isDollar = (asset: string): boolean => PAR_ASSETS.has(coinName(asset));

/** An older figure is no promise. */
const LATE_MS = 60_000;
const least = (a: Scaled, b: Scaled): Scaled => (a < b ? a : b);
/**
 * What of the wallet's dollars can be paid with. Where the network's own coin is missing, only a payment by name goes, and only as much as its service
 * says. Coins are no money to pay with before they are sold.
 */
function inWallet(place: Place, holdings: Have['holdings'], pay: Known<PayNow>): Scaled {
  const dollars = holdings
    .filter((one) => one.where === 'wallet' && !one.onItsWay && isDollar(one.asset))
    .reduce((sum, { amount }) => sum + (dec(amount) ?? ZERO), ZERO);
  const lacking = place.stuck
    .flatMap(({ parts }) => parts ?? [])
    .reduce((sum, { lacks }) => sum + ((lacks && dec(lacks.dollars)) ?? ZERO), ZERO);
  const byName = dec(byNameIn(place, pay)?.amount) ?? ZERO;
  return least(dollars - lacking + byName, (dec(place.mayLeave) ?? ZERO) + byName);
}

/** Spending as its own partner tells it, and the dollars in the own wallet. */
export function pocketsOf({ places, holdings }: Pick<Have, 'places' | 'holdings'>, pay: Known<PayNow>): SpendNow | null {
  // Where what may leave couldn't be read, all of it waits for that check: its zero is no figure.
  const silent = (one: Place): boolean =>
    one.read === 'unknown' || (one.read === 'old' && Date.now() - one.at >= LATE_MS) || one.stuck.some(({ why }) => why === 'check');
  const at = (where: 'spending' | 'wallet') => places.find((one) => one.where === where && !one.aside);
  const [spending, wallet] = [at('spending'), at('wallet')];
  const coming = holdings
    .filter((one) => (one.where === 'wallet' || one.where === 'spending') && one.onItsWay && isDollar(one.asset))
    .reduce((sum, { amount }) => sum + (dec(amount) ?? ZERO), ZERO);
  const { now, card, parts } = spendable({
    // What waits for a shop or a check already stands apart from what may leave.
    spending: !spending || silent(spending) ? null : { balance: dec(spending.mayLeave) ?? ZERO, held: ZERO, bills: ZERO },
    ...(wallet ? { wallet: silent(wallet) ? null : { balance: inWallet(wallet, holdings, pay), promised: ZERO } } : {}),
  });
  // Somebody without Spending has none that could be unread.
  const theirs = parts.filter(({ pocket }) => spending || pocket !== 'spending');
  return now === null
    ? null
    : {
        now: written(now),
        atShop: spending && card !== null ? written(card) : null,
        coming: written(coming),
        parts: theirs.map(({ pocket, amount }) => ({ pocket, amount: amount === null ? null : written(amount) })),
      };
}

/** The way out that ends in Spending, or the one to the own wallet. */
interface Out {
  readonly way: Leaving;
  readonly to: 'spending' | 'wallet';
}
/**
 * One that is shut for good says why. One that only waits for more free money is still the way: what holds that money is exactly what is asked here.
 * Null: none could be read.
 */
function outOf(ways: readonly Way[] | null, free: Dec | null): Out | { readonly shut: string } | null {
  const all = ways?.filter((one) => one.from === 'trading' && isDollar(one.asset)) ?? [];
  for (const to of ['spending', 'wallet'] as const) {
    const way = all.find((one) => one.to === to && !one.off?.closed);
    const fee = dec(way?.fee);
    if (way && fee !== null) return { to, way: { free: dec(free), fee, least: dec(way.least), most: null } };
  }
  const shut = all.length > 0 && all.every((one) => one.off?.closed) ? all[0]?.off : null;
  return shut ? { shut: shut.words } : null;
}
const NOBODY = { is: 'known', value: null, at: 0 } as const;
const UNREAD: FromTrading = { most: null, arrives: null, to: null, held: 'unread', words: null, next: null };

export function createSpend({ mine, pay, have, ways, withdrawable, around, worstDay, pace }: SpendDeps): SpendPart {
  /** Undefined: a part of it is on its way for the first time. */
  const asked = (get: Get) => {
    const about = around(get);
    const own = about && reading(get, about);
    return own ? { own, out: outOf(valueOf(get(ways)), withdrawable(get)), days: valueOf(get(worstDay)) } : undefined;
  };
  const trading = derive((get): Known<FromTrading | null> => {
    if (get(mine) === null) return NOBODY;
    const now = asked(get);
    if (!now) return { is: 'loading' };
    const { own, out, days } = now;
    const known = (value: FromTrading): Known<FromTrading> => ({ is: 'known', value, at: own.at ?? own.now });
    if (!out) return known({ ...UNREAD, words: 'I can’t read right now how money leaves trading.' });
    if ('shut' in out) return known({ ...UNREAD, most: '0', arrives: '0', held: 'shut', words: out.shut });
    const walk = walkOf(own, days);
    if (walk.is === 'cant tell') return known({ ...UNREAD, words: walk.line });
    const { sight, marketOf } = lookAt(own);
    const { amount, arrives, held, next } = leaves(sight, out.way, { worstDay: days });
    // Whoever hears "Not yet" there hears no amount here.
    const waits = walk.is === 'not yet';
    return known({
      most: waits ? '0' : amount === null ? null : str(amount),
      arrives: waits ? '0' : arrives === null ? null : str(arrives),
      to: out.to,
      held: waits ? 'missing' : held,
      words: waits ? walk.line : held === 'unread' ? 'I can’t read right now how much may leave trading.' : null,
      next: next && { market: marketOf(next.market), stop: str(next.price), first: next.first, more: written(next.more) },
    });
  }, pace);
  return {
    now: derive((get): Known<SpendNow | null> => {
      if (get(mine) === null) return NOBODY;
      const all = get(have);
      if (!('value' in all)) return all;
      if (all.value.copied) return NOBODY;
      const value = pocketsOf(all.value, get(pay));
      return value ? { ...all, value } : { is: 'unknown', why: 'What you can spend can’t be read right now.' };
    }),
    trading,
    mayLeave(out) {
      const now = asked((one) => one.read());
      const amount = dec(out);
      if (!now?.out || 'shut' in now.out || amount === null || walkOf(now.own, now.days).is !== 'go') return false;
      return mayLeave(lookAt(now.own).sight, now.out.way, amount);
    },
  };
}
