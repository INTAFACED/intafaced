import { displayCents } from '../../../../shared/money';
import type { exitLinesCopy } from './exit-lines-copy';

type T = ReturnType<typeof exitLinesCopy.useCopy>['t'];

export function resultWords(t: T, value: string | null, quote: string): string {
  if (value === null) return t('Not known');
  return `${value.startsWith('-') ? '' : '+'}${displayCents(value)} ${quote}`;
}

export const rWords = (t: T, r: string | null): string => (r === null ? t('R not known') : t('R value', { r }));
