import { add, dec, str, ZERO } from '../../../../data/decimal';
import { displayAmount, displayCents } from '../../../../shared/money';
import { onDesk, signedText } from './signed';
import type { VenueOrder } from '../../venue-api';
import { orderPrice } from '../../venue/VenueKit';
import type { exitLinesCopy } from './exit-lines-copy';
import { isOwnExit, type PathResult } from './pointed-path';

type T = ReturnType<typeof exitLinesCopy.useCopy>['t'];

export function resultWords(t: T, value: string | null, quote: string): string {
  if (value === null) return t('Not known');
  const cents = displayCents(value);
  return `${onDesk(signedText(cents), `${value.startsWith('-') ? '' : '+'}${cents}`)} ${quote}`;
}

export const rWords = (t: T, r: string | null): string => (r === null ? t('R not known') : t('R value', { r: onDesk(signedText(r), r) }));

/** A result, and the orders it counts because they fill first. */
export function countedWords(t: T, result: string, met: readonly VenueOrder[]): string {
  const [only] = met;
  if (!only) return result;
  if (met.length > 1) return t('With many', { result, count: met.length });
  const kind = only.reduceOnly && only.trigger ? (only.trigger.role === 'stop_loss' ? 'stop' : 'target') : only.side;
  return t(`With ${kind}`, { result, price: displayAmount(orderPrice(only)) });
}

/** The orders on the way that are no stop or target of the position. */
export const otherOrders = (met: readonly VenueOrder[]): readonly VenueOrder[] => met.filter((order) => !isOwnExit(order));

/**
 * What the stops or the targets of a position do before the market gets to a price. `result` belongs to the whole position. Where they
 * leave a part of it open, `rest` says what becomes of that part.
 */
export function firstWords(
  t: T,
  side: 'stop' | 'target',
  { met, open, exited }: Pick<PathResult, 'met' | 'open' | 'exited'>,
  { result, rest }: { result: string; rest: string },
): string {
  const own = met.filter(isOwnExit);
  const said = { count: own.length, price: displayAmount(own[0]?.trigger?.price ?? '') };
  const [closed, left] = [dec(exited) ?? ZERO, dec(open) ?? ZERO];
  if (left === ZERO) return t(`Point ${side} first`, { ...said, result });
  const part = t(`Point ${side} part`, { ...said, covers: displayAmount(exited), of: displayAmount(str(add(closed, left))) });
  return `${part} · ${rest}`;
}

/** How much of what is open at that price an exit of this size closes, or null when that is all of it. Size 0 is the whole position. */
export function coversWords(t: T, side: 'stop' | 'target', size: string, open: string): string | null {
  const [mine, all] = [dec(size) ?? ZERO, dec(open) ?? ZERO];
  return mine === ZERO || mine >= all ? null : t(`Point ${side} covers`, { covers: displayAmount(size), of: displayAmount(open) });
}
