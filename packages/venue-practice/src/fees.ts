import { add, compare, div, mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { VenueFeeTiers } from '@intafaced/venue-contracts';

const DAY_MS = 86_400_000;
export const VOLUME_DAYS = 14;
const BPS = parseAmount('10000');
const FEE_UNIT = parseAmount('0.000001');

/** External: Hyperliquid's perpetual fee tiers by 14-day volume, taker and maker, in basis points (its fees page, read 22 Dec 2026). */
const PERP_TIERS: readonly (readonly [from: string, taker: string, maker: string])[] = [
  ['0', '4.5', '1.5'],
  ['5000000', '4', '1.2'],
  ['25000000', '3.5', '0.8'],
  ['100000000', '3', '0.4'],
  ['500000000', '2.8', '0'],
  ['2000000000', '2.6', '0'],
  ['7000000000', '2.4', '0'],
];

const TIERS = PERP_TIERS.map(([from, taker, maker], n) => ({
  name: `Tier ${n}`,
  from: parseAmount(from),
  taker: parseAmount(taker),
  maker: parseAmount(maker),
}));

export const PRACTICE_FEE_SCHEDULE: VenueFeeTiers = {
  volumeAsset: 'USDC',
  volumeDays: VOLUME_DAYS,
  tiers: TIERS.map((t) => ({
    name: t.name,
    fromVolume: t.from,
    spot: { makerFeeBps: { known: false }, takerFeeBps: { known: false } },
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

export function feeOn(notional: Amount, bps: Amount): Amount {
  const exact = div(mul(notional, bps, 'ceil'), BPS, 'ceil');
  return ((exact + FEE_UNIT - 1n) / FEE_UNIT) * FEE_UNIT;
}
