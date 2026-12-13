import { SCALE, type Amount } from '@intafaced/ledger-client';
import { assertLadderPolicyCoherent, maintenanceBpsFor, type FuturesLadderPolicy } from './maintenance-ladder.js';

const BPS = 10_000n;

export interface LiquidationPriceInput {
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly margin: Amount;
  readonly depthNotional: Amount;
  readonly policy: FuturesLadderPolicy;
  readonly level?: Amount;
}

export type LiquidationPriceResult =
  | { readonly price: Amount; readonly maintenanceBps: number }
  | { readonly price: null; readonly reason: 'empty_position' | 'no_price_above_zero' | 'between_tiers' };

function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

function priceForTier(input: LiquidationPriceInput, maintenanceBps: number): Amount | null {
  const level = input.level ?? SCALE;
  const m = BigInt(maintenanceBps) * SCALE;
  const l = BPS * level;
  const entryNotional = input.size * input.entryPrice;
  const margin = input.margin * SCALE;
  if (input.side === 'long') {
    const numerator = entryNotional - margin;
    const denominator = input.size * (l - m);
    if (numerator <= 0n || denominator <= 0n) return null;
    return ceilDiv(numerator * l, denominator);
  }
  return ((entryNotional + margin) * l) / (input.size * (l + m));
}

export function liquidationPriceFor(input: LiquidationPriceInput): LiquidationPriceResult {
  assertLadderPolicyCoherent(input.policy);
  if (input.level !== undefined && (input.level <= 0n || input.level > SCALE)) throw new RangeError('level must be in (0, 1]');
  if (input.size <= 0n || input.entryPrice <= 0n) return { price: null, reason: 'empty_position' };

  const tiers = [...new Set(input.policy.tiers.map((tier) => tier.maintenanceBps))];
  const fits: { price: Amount; maintenanceBps: number }[] = [];
  let any = false;
  for (const maintenanceBps of tiers) {
    const price = priceForTier(input, maintenanceBps);
    if (price === null || price <= 0n) continue;
    any = true;
    const notional = ceilDiv(input.size * price, SCALE);
    if (maintenanceBpsFor(notional, input.depthNotional, input.policy) === maintenanceBps) fits.push({ price, maintenanceBps });
  }
  if (!any) return { price: null, reason: 'no_price_above_zero' };
  if (fits.length === 0) return { price: null, reason: 'between_tiers' };
  const first = fits.reduce((best, next) =>
    input.side === 'long' ? (next.price > best.price ? next : best) : next.price < best.price ? next : best,
  );
  return first;
}
