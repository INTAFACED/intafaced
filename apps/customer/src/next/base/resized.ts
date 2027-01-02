/** What a review says about a size that is another one than the person read first. It only tells: whether a press still counts is judged elsewhere. */
import type { Dec, Reviewed } from '../plug.ts';
import { cmp } from './dec.ts';

/** Both sizes as they stand on the page, every digit. */
export const sizeWent = (from: string, to: string, coin: string): string => `The size went from ${from} to ${to} ${coin}.`;
const saysSize = (line: string): boolean => line.startsWith('The size went from ');

const everyDigit = (size: Dec): string => {
  const [whole = '0', rest] = size.split('.');
  return whole.replace(/\B(?=(\d{3})+$)/g, ',') + (rest ? `.${rest}` : '');
};

/** The size of an order that is sized by what it may lose: it follows the price. Null for any other, and while nobody knows it. */
export const sizeByRisk = ({ draft, preview }: Pick<Reviewed, 'draft' | 'preview'>): Dec | null =>
  (draft.do === 'open' || draft.do === 'ladder') && draft.size.in === 'risk' ? preview.size : null;

/** The line for it. Null where the size is the same, or where the review says already that it moved (`Reviewed.changed`). */
export const resized = (first: Dec, now: Dec, coin: string, changed: readonly string[] = []): string | null =>
  cmp(first, now) === 0 || changed.some(saysSize) ? null : sizeWent(everyDigit(first), everyDigit(now), coin);
