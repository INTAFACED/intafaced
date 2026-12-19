import { add, compare, sub, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill } from './user-venue.js';

const BPS = 10_000n;

export function openingFeesOf(
  position: { readonly side: 'long' | 'short'; readonly size: Amount },
  fills: readonly Pick<UserVenueFill, 'side' | 'amount' | 'venueFee' | 'builderFee' | 'filledAt'>[],
): Amount | null {
  const sorted = [...fills].sort((x, y) => x.filledAt.getTime() - y.filledAt.getTime());
  let held = ZERO;
  let fees = ZERO;
  for (const f of sorted) {
    const move = f.side === 'buy' ? f.amount : -f.amount;
    const paid = add(f.venueFee, f.builderFee);
    if (held === ZERO || held > ZERO === move > ZERO) {
      held = add(held, move);
      fees = add(fees, paid);
      continue;
    }
    const size = held > ZERO ? held : -held;
    const amount = move > ZERO ? move : -move;
    if (compare(amount, size) <= 0) {
      const left = sub(size, amount);
      fees = left === ZERO ? ZERO : (fees * left) / size;
      held = add(held, move);
      continue;
    }
    const over = sub(amount, size);
    fees = (paid * over) / amount;
    held = move > ZERO ? over : -over;
  }
  const want = position.side === 'long' ? position.size : -position.size;
  return held === want ? fees : null;
}

export function netIfClosedAt(input: {
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly openingFees: Amount;
  readonly closeFeeBps: Amount;
  readonly price: Amount;
}): Amount {
  const { side, size, entryPrice, openingFees, closeFeeBps, price } = input;
  const move = side === 'long' ? price - entryPrice : entryPrice - price;
  const gross = move * size;
  const closeFee = price * size * closeFeeBps;
  const den = SCALE * SCALE * BPS;
  const num = gross * SCALE * BPS - closeFee - openingFees * SCALE * SCALE * BPS;
  const q = num / den;
  return q * den > num ? q - 1n : q;
}
