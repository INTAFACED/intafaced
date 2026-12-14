import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { formatAmount, parseAmount, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';

const BPS = 10_000n;

export interface BreakevenInput {
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly openingFees: Amount;
  readonly closeFeeBps: Amount;
  readonly tick: Amount;
}

export interface Breakeven {
  readonly exact: Amount;
  readonly price: Amount;
}

export function feeAdjustedBreakeven(input: BreakevenInput): Breakeven {
  const { side, size, entryPrice, openingFees, closeFeeBps, tick } = input;
  if (size <= ZERO) throw new RangeError('a position to break even has a size above zero');
  if (closeFeeBps < ZERO || closeFeeBps >= BPS * SCALE) throw new RangeError('the close fee rate is between 0 and 10000 bps');
  const cost = entryPrice * size + (side === 'long' ? openingFees : -openingFees) * SCALE;
  const keep = side === 'long' ? BPS * SCALE - closeFeeBps : BPS * SCALE + closeFeeBps;
  const num = cost * BPS * SCALE;
  const den = size * keep;
  if (num <= 0n) throw new RangeError('the opening fees are larger than the position is worth: no price breaks even');
  const floor = num / den;
  const exact = side === 'long' && floor * den !== num ? floor + 1n : floor;
  const price = parseAmount(onVenuePriceRule(formatAmount(exact), formatAmount(tick), side === 'long' ? 'up' : 'down'));
  return { exact, price };
}
