import type { When } from '../../plug/waits';
import { parse, type Amount } from '../say/seen';

/** The price it happens at. A candle may close beyond a line that the price is past already: then the best anybody can say is the price now. */
export function happensAt({ is, way, price }: When, mark: Amount | null): Amount {
  const line = parse(price);
  return is === 'close' && mark !== null && (way === 'up' ? mark > line : mark < line) ? mark : line;
}
