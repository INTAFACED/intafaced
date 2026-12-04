import { formatAmount, parseAmount } from '../../../shared/money';
import type { VenuePosition } from '../../../features/trade/venue-api';

/** A decimal as typed, half-typed or blank is no figure yet. */
function amountOrNull(value: string | null): bigint | null {
  if (value === null || value.trim() === '') return null;
  try {
    return parseAmount(value.trim());
  } catch {
    return null;
  }
}

/**
 * The margin this order would need beyond what the account has free, or null when it fits or can't be known.
 * The cost is the ticket's estimate (margin plus the opening fee) for the whole size. An order that only reduces a
 * position needs no new margin; one that flips it needs margin for the part past the position only, its share of the
 * cost rounded up so a shortfall is never understated. An unread balance or cost is never read as zero: nothing is
 * held on what the desk doesn't know.
 */
export function marginShortfall(input: {
  cost: string | null;
  free: string | null;
  reduceOnly: boolean;
  side: 'buy' | 'sell';
  size: string;
  position: Pick<VenuePosition, 'side' | 'size'> | undefined;
}): string | null {
  if (input.reduceOnly) return null;
  const cost = amountOrNull(input.cost);
  const free = amountOrNull(input.free);
  const size = amountOrNull(input.size);
  if (cost === null || free === null || size === null || size <= 0n) return null;
  const against = input.position && (input.position.side === 'long') !== (input.side === 'buy');
  const held = against ? (amountOrNull(input.position!.size) ?? 0n) : 0n;
  if (held >= size) return null;
  const needed = held === 0n ? cost : (cost * (size - held) + size - 1n) / size;
  return needed > free ? formatAmount(needed - free) : null;
}

/** A cost shown in cents, rounded up so the figure never reads less than the order takes; the exact value stays in `data-value`. */
export function centsUp(value: string): string {
  const units = parseAmount(value);
  const cent = 10n ** 16n;
  return formatAmount(((units + cent - 1n) / cent) * cent);
}
