import { fmtAmount, MINUS } from '../../../../data';
import type { BoundKey, FilterPart, ScreenFilters } from '../../screener/model';
import { screenerCopy } from '../../screener/screener-copy';

const AMOUNTS: ReadonlySet<BoundKey> = new Set<BoundKey>(['volumeMin', 'openInterestMin']);
const UNITS = [
  ['B', 9],
  ['M', 6],
  ['K', 3],
] as const;

export function shortAmount(value: string): string {
  const [int = '', fraction = ''] = value.split('.');
  if (/[1-9]/.test(fraction)) return fmtAmount(value);
  for (const [unit, zeros] of UNITS) {
    const whole = int.slice(0, -zeros);
    const rest = int.slice(-zeros).replace(/0+$/, '');
    if (/[1-9]/.test(whole) && rest.length <= 2) return `${fmtAmount(rest === '' ? whole : `${whole}.${rest}`)}${unit}`;
  }
  return fmtAmount(value);
}

export function useFilterWords(filters: ScreenFilters, listName: string | null): (part: FilterPart) => string {
  const { t } = screenerCopy.useCopy();
  return (part) => {
    if (part === 'kind') return t('kind_spot');
    if (part === 'universe') return listName === null ? t('listGone') : t('appliedOverList', { name: listName });
    const value = filters[part] ?? '';
    return t(`applied_${part}`, { value: part !== 'quote' && AMOUNTS.has(part) ? shortAmount(value) : value.replace(/^-/, MINUS) });
  };
}

export type AgeWords = { key: 'seconds' | 'minutes' | 'hours'; count: string };
export function ageOf(at: number, now: number): AgeWords {
  const seconds = Math.max(1, Math.round((now - at) / 1000));
  if (seconds < 60) return { key: 'seconds', count: String(seconds) };
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? { key: 'minutes', count: String(minutes) } : { key: 'hours', count: String(Math.floor(minutes / 60)) };
}
