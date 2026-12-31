/** "You can spend" for the person's own account. The sums are the package's; here is only what they are asked about. */
import { leaves, mayLeave, spendable, type Way as Leaving } from '@intafaced/spendable';
import { coinName } from '@intafaced/contracts/coin-name';
import { dec, str, ZERO, type Scaled } from '../../../data/decimal';
import { PAR_ASSETS } from '../../../features/money/screen/standing';
import type { WorstDay } from '../../night/rows';
import type { Dec, Known, Live, MarketId } from '../../plug';
import type { Way } from '../../plug/money';
import type { FromTrading, SpendNow, SpendPart } from '../../plug/spend';
import type { Have } from '../money/have';
import type { Around } from '../risk/dangers';
import { reading } from '../risk/own';
import { lookAt, walkOf } from '../risk/walk';
import { derive, type Get, type Pace } from '../store';

export interface SpendDeps {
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

/** Spending as its own partner tells it, and the dollars in the own wallet. Coins are no money to pay with before they are sold. */
export function pocketsOf({ places, holdings }: Pick<Have, 'places' | 'holdings'>): SpendNow | null {
  const at = (where: 'spending' | 'wallet') => places.find((one) => one.where === where);
  const [spending, wallet] = [at('spending'), at('wallet')];
  const dollars = holdings
    .filter((one) => one.where === 'wallet' && !one.onItsWay && isDollar(one.asset))
    .reduce((sum, { amount }) => sum + (dec(amount) ?? ZERO), ZERO);
  const { now, card, parts } = spendable({
    // What waits for a shop or a check already stands apart from what may leave.
    spending: !spending || spending.read === 'unknown' ? null : { balance: dec(spending.mayLeave) ?? ZERO, held: ZERO, bills: ZERO },
    ...(wallet ? { wallet: wallet.read === 'unknown' ? null : { balance: dollars, promised: ZERO } } : {}),
  });
  // Somebody without Spending has none that could be unread.
  const theirs = parts.filter(({ pocket }) => spending || pocket !== 'spending');
  return now === null
    ? null
    : {
        now: written(now),
        card: spending && card !== null ? written(card) : null,
        parts: theirs.map(({ pocket, amount }) => ({ pocket, amount: amount === null ? null : written(amount) })),
      };
}

/** The way out that ends in Spending, or the one to the own wallet. */
function wayOf(ways: readonly Way[] | null, free: Dec | null): Leaving | null {
  const out = (to: 'spending' | 'wallet') =>
    ways?.find((one) => one.from === 'trading' && one.to === to && !one.off && isDollar(one.asset));
  const way = out('spending') ?? out('wallet');
  const fee = dec(way?.fee);
  return way && fee !== null ? { free: dec(free), fee, least: dec(way.least), most: dec(way.most) } : null;
}
const UNREAD: FromTrading = { most: null, arrives: null, held: 'unread', words: null, next: null };

export function createSpend({ have, ways, withdrawable, around, worstDay, pace }: SpendDeps): SpendPart {
  /** Undefined: a part of it is on its way for the first time. */
  const asked = (get: Get) => {
    const about = around(get);
    const own = about && reading(get, about);
    return own ? { own, way: wayOf(valueOf(get(ways)), withdrawable(get)), days: valueOf(get(worstDay)) } : undefined;
  };
  const trading = derive((get): Known<FromTrading> => {
    const now = asked(get);
    if (!now) return { is: 'loading' };
    const { own, way, days } = now;
    const known = (value: FromTrading): Known<FromTrading> => ({ is: 'known', value, at: own.at ?? own.now });
    if (!way) return known({ ...UNREAD, words: 'I can’t read right now how money leaves trading.' });
    const walk = walkOf(own, days);
    if (walk.is === 'cant tell') return known({ ...UNREAD, words: walk.line });
    const { sight, marketOf } = lookAt(own);
    const { amount, arrives, held, next } = leaves(sight, way, { worstDay: days });
    // Whoever hears "Not yet" there hears no amount here.
    const waits = walk.is === 'not yet';
    return known({
      most: waits ? '0' : amount === null ? null : str(amount),
      arrives: waits ? '0' : arrives === null ? null : str(arrives),
      held: waits ? 'missing' : held,
      words: waits ? walk.line : held === 'unread' ? 'I can’t read right now how much may leave trading.' : null,
      next: next && { market: marketOf(next.market), stop: str(next.price), first: next.first, more: written(next.more) },
    });
  }, pace);
  return {
    now: derive((get): Known<SpendNow> => {
      const all = get(have);
      if (!('value' in all)) return all;
      const value = all.value.copied ? null : pocketsOf(all.value);
      return value ? { ...all, value } : { is: 'unknown', why: 'What you can spend can’t be read right now.' };
    }),
    trading,
    mayLeave(out) {
      const now = asked((one) => one.read());
      const amount = dec(out);
      if (!now?.way || amount === null || walkOf(now.own, now.days).is !== 'go') return false;
      return mayLeave(lookAt(now.own).sight, now.way, amount);
    },
  };
}
