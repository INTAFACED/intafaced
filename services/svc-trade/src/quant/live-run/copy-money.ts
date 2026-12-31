/**
 * What a copied trader's account may hold: its own money and nothing borrowed. The rule itself is `own-money.ts` of `@intafaced/follow-sum`, by which its
 * person was told beforehand how it would have gone, so what is said and what is sent can't differ. This only puts the exchange's figures into it.
 */
import { mostOf, mayOpen, ownMoney, staysOf, takes } from '@intafaced/follow-sum';
import { add, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueMarket, UserVenuePosition } from '@intafaced/venue-contracts';
import type { Free } from './run-limits.js';
import { leverageOf } from './stands-alone.js';

export interface CopyMoney {
  /** What of all its account is worth may open something. */
  readonly own: Amount;
  /** The part of everything open that this money still carries. */
  readonly stays: Amount;
  /** The dollars each position was opened for. */
  readonly opened: ReadonlyMap<string, Amount>;
}
export const openedFor = ({
  side,
  size,
  markPrice,
  unrealisedPnl,
}: Pick<UserVenuePosition, 'side' | 'size' | 'markPrice' | 'unrealisedPnl'>): Amount => {
  // Out of what it made, not of its entry price: the exchange cuts that price to a whole step, which is cents for many small coins.
  const now = mul(size, markPrice, 'ceil');
  return side === 'long' ? sub(now, unrealisedPnl) : add(now, unrealisedPnl);
};

export function copyMoney(worth: Amount, open: readonly UserVenuePosition[]): CopyMoney {
  const sum = (of: (one: UserVenuePosition) => Amount): Amount => open.reduce((all, one) => add(all, of(one)), ZERO);
  const made = sum(({ unrealisedPnl }) => unrealisedPnl);
  return {
    own: ownMoney({ worth, made }),
    stays: staysOf({
      booked: sub(worth, made),
      inUse: sum(openedFor),
      worthNow: sum(({ size, markPrice }) => mul(size, markPrice, 'ceil')),
    }),
    opened: new Map(open.map((one) => [one.symbol, openedFor(one)])),
  };
}

/**
 * What an opening of a copy may still take in one market. `onTheirWay`: orders of it that have no answer yet, each at the worst price it may get.
 */
export function freeIn(
  market: Pick<UserVenueMarket, 'symbol' | 'marginTiers'>,
  {
    money: { own, opened },
    onTheirWay,
    isAlone,
  }: {
    readonly money: CopyMoney;
    readonly onTheirWay: readonly { readonly symbol: string; readonly notional: Amount }[];
    /** Only the money set aside for a trade stands behind it there. */
    readonly isAlone: boolean;
  },
): Free {
  if (!market.marginTiers?.known) return 'unsaid';
  const steps = market.marginTiers.value.map((one) => ({ from: one.fromNotional, mostLeverage: leverageOf(one.maxLeverageBps) }));
  const most = mostOf({ margin: isAlone ? 'own' : 'shared', steps });
  if (most === ZERO) return 'not_copied';
  const all = [...[...opened].map(([symbol, notional]) => ({ symbol, notional })), ...onTheirWay];
  const sum = (some: typeof all): Amount => some.reduce((so, { notional }) => add(so, notional), ZERO);
  return mayOpen({
    own,
    inUse: sum(all),
    here: sum(all.filter(({ symbol }) => symbol === market.symbol)),
    most,
  });
}
export const takesOf = (notional: Amount, feeBps: Amount): Amount => takes(notional, feeBps);
