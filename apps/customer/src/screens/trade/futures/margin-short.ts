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

type Held = Pick<VenuePosition, 'side' | 'size'> | undefined;

/** An order as the opening rule reads it. */
export interface OpeningOrder {
  readonly reduceOnly: boolean;
  readonly side: 'buy' | 'sell';
  readonly size: string;
  readonly position: Held;
}

/**
 * The one rule for what an order opens (#12979): only the part of an order that opens or adds to a position needs
 * margin. On the position's side, or with none held, all of it opens; against the position, only the part past it
 * opens (an order that turns a long into a short); a reduce-only order, or one no larger than the position it goes
 * against, opens nothing. Null while the size is blank, half-typed or not above zero.
 */
export function openingSize(input: OpeningOrder): bigint | null {
  const size = amountOrNull(input.size);
  if (size === null || size <= 0n) return null;
  if (input.reduceOnly) return 0n;
  const against = input.position !== undefined && (input.position.side === 'long') !== (input.side === 'buy');
  const held = against ? (amountOrNull(input.position!.size) ?? 0n) : 0n;
  return held >= size ? 0n : size - held;
}

/**
 * The share of a whole-size figure (the margin a new position of the order's full size would take) that belongs to
 * the part that opens, rounded up so it is never understated. Null when either is unknown.
 */
export function openingShare(whole: string | null, input: OpeningOrder): string | null {
  const amount = amountOrNull(whole);
  const opening = openingSize(input);
  if (amount === null || opening === null) return null;
  const size = parseAmount(input.size.trim());
  if (opening === size) return formatAmount(amount);
  return formatAmount((amount * opening + size - 1n) / size);
}

/**
 * The margin this order would need beyond what the account has free, or null when it fits or can't be known.
 * The cost is the ticket's estimate for the part that opens (its margin, by `openingShare`, plus the opening fee). An
 * order that opens nothing needs no new margin. An unread balance or cost is never read as zero: nothing is held on
 * what the desk doesn't know.
 */
export function marginShortfall(input: OpeningOrder & { cost: string | null; free: string | null }): string | null {
  const cost = amountOrNull(input.cost);
  const free = amountOrNull(input.free);
  const opening = openingSize(input);
  if (cost === null || free === null || opening === null || opening === 0n) return null;
  return cost > free ? formatAmount(cost - free) : null;
}

/** A cost shown in cents, rounded up so the figure never reads less than the order takes; the exact value stays in `data-value`. */
export function centsUp(value: string): string {
  const units = parseAmount(value);
  const cent = 10n ** 16n;
  return formatAmount(((units + cent - 1n) / cent) * cent);
}
