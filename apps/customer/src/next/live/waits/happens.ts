import type { When } from '../../plug/waits';
import { parse, type Amount } from '../say/seen';

/**
 * The price it happens at. A candle may close beyond a line that the price is past already: then the best anybody can say is the price now. For what no
 * price says that is all there is, and null while nobody knows it.
 */
export function happensAt(when: When, mark: Amount): Amount;
export function happensAt(when: When, mark: Amount | null): Amount | null;
export function happensAt(when: When, mark: Amount | null): Amount | null {
  if (when.is === 'watch') return mark;
  const line = parse(when.price);
  return when.is === 'close' && mark !== null && (when.way === 'up' ? mark > line : mark < line) ? mark : line;
}
