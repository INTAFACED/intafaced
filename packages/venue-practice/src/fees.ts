import { add, compare, div, mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { VenueFeeTiers } from '@intafaced/venue-contracts';

const DAY_MS = 86_400_000;
export const VOLUME_DAYS = 14;
const BPS = parseAmount('10000');
const FEE_UNIT = parseAmount('0.000001');

/**
 * External: Hyperliquid's fee tiers by 14-day volume, taker and maker for futures, then for coins, in basis points (its fees page, read
 * 22 Dec 2026, the coins' 24 Dec). There a coin's volume counts double toward the tier; here only futures count.
 */
const FEE_TIERS: readonly (readonly [from: string, taker: string, maker: string, coinTaker: string, coinMaker: string])[] = [
  ['0', '4.5', '1.5', '7', '4'],
  ['5000000', '4', '1.2', '6', '3'],
  ['25000000', '3.5', '0.8', '5', '2'],
  ['100000000', '3', '0.4', '4', '1'],
  ['500000000', '2.8', '0', '3.5', '0'],
  ['2000000000', '2.6', '0', '3', '0'],
  ['7000000000', '2.4', '0', '2.5', '0'],
];

const TIERS = FEE_TIERS.map(([from, taker, maker, coinTaker, coinMaker], n) => ({
  name: `Tier ${n}`,
  from: parseAmount(from),
  taker: parseAmount(taker),
  maker: parseAmount(maker),
  coinTaker: parseAmount(coinTaker),
  coinMaker: parseAmount(coinMaker),
}));

export const PRACTICE_FEE_SCHEDULE: VenueFeeTiers = {
  volumeAsset: 'USDC',
  volumeDays: VOLUME_DAYS,
  tiers: TIERS.map((t) => ({
    name: t.name,
    fromVolume: t.from,
    spot: { makerFeeBps: { known: true, value: t.coinMaker }, takerFeeBps: { known: true, value: t.coinTaker } },
    perpetual: { makerFeeBps: { known: true, value: t.maker }, takerFeeBps: { known: true, value: t.taker } },
  })),
};

export const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

export function volumeOf(days: ReadonlyMap<string, Amount>, now: Date): Amount {
  const first = dayOf(new Date(now.getTime() - (VOLUME_DAYS - 1) * DAY_MS));
  let total = ZERO;
  for (const [day, volume] of days) if (day >= first) total = add(total, volume);
  return total;
}

export function tierAt(volume: Amount): (typeof TIERS)[number] {
  const at = TIERS.findLast((t) => compare(volume, t.from) >= 0);
  if (!at) throw new Error('a volume below zero has no fee tier');
  return at;
}

/**
 * A fee is rounded toward zero to `unit`: a millionth of a dollar, or of a coin the last decimal it is kept to. External: that is what
 * Hyperliquid takes. All 86 trades of a TEST wallet on its test network paid so (25 Dec 2026), and `practice.test.ts` holds some of them.
 */
export function feeOn(notional: Amount, bps: Amount, unit: Amount = FEE_UNIT): Amount {
  return (div(mul(notional, bps), BPS) / unit) * unit;
}
