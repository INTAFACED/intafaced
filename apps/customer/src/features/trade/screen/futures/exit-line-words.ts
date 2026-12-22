import { displayCents } from '../../../../shared/money';
import { onDesk, signedText } from './signed';
import type { exitLinesCopy } from './exit-lines-copy';

type T = ReturnType<typeof exitLinesCopy.useCopy>['t'];

export function resultWords(t: T, value: string | null, quote: string): string {
  if (value === null) return t('Not known');
  const cents = displayCents(value);
  return `${onDesk(signedText(cents), `${value.startsWith('-') ? '' : '+'}${cents}`)} ${quote}`;
}

export const rWords = (t: T, r: string | null): string => (r === null ? t('R not known') : t('R value', { r: onDesk(signedText(r), r) }));
