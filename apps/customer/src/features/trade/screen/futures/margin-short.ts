import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenuePosition } from '../../venue-api';

function amountOrNull(value: string | null): bigint | null {
  if (value === null || value.trim() === '') return null;
  try {
    return parseAmount(value.trim());
  } catch {
    return null;
  }
}

type Held = Pick<VenuePosition, 'side' | 'size'> | undefined;

export interface OpeningOrder {
  readonly reduceOnly: boolean;
  readonly side: 'buy' | 'sell';
  readonly size: string;
  readonly position: Held;
}

export function openingSize(input: OpeningOrder): bigint | null {
  const size = amountOrNull(input.size);
  if (size === null || size <= 0n) return null;
  if (input.reduceOnly) return 0n;
  const against = input.position !== undefined && (input.position.side === 'long') !== (input.side === 'buy');
  const held = against ? (amountOrNull(input.position!.size) ?? 0n) : 0n;
  return held >= size ? 0n : size - held;
}

export function openingShare(whole: string | null, input: OpeningOrder): string | null {
  const amount = amountOrNull(whole);
  const opening = openingSize(input);
  if (amount === null || opening === null) return null;
  const size = parseAmount(input.size.trim());
  if (opening === size) return formatAmount(amount);
  return formatAmount((amount * opening + size - 1n) / size);
}

export function marginShortfall(input: OpeningOrder & { cost: string | null; free: string | null }): string | null {
  const cost = amountOrNull(input.cost);
  const free = amountOrNull(input.free);
  const opening = openingSize(input);
  if (cost === null || free === null || opening === null || opening === 0n) return null;
  return cost > free ? formatAmount(cost - free) : null;
}

export function centsUp(value: string): string {
  const units = parseAmount(value);
  const cent = 10n ** 16n;
  return formatAmount(((units + cent - 1n) / cent) * cent);
}

/** Towards less, also below zero: a gain is never said higher than it is, nor a loss smaller. */
export function centsDown(value: string): string {
  const units = parseAmount(value);
  const cent = 10n ** 16n;
  return formatAmount(((units < 0n ? units - cent + 1n : units) / cent) * cent);
}
