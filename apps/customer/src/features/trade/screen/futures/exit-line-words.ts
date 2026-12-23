import { displayAmount, displayCents } from '../../../../shared/money';
import { onDesk, signedText } from './signed';
import type { VenueOrder } from '../../venue-api';
import { orderPrice } from '../../venue/VenueKit';
import type { exitLinesCopy } from './exit-lines-copy';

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
