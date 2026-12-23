/** Numbers inside the sentences about risk. */
import { roundScaled, SCALE, str, ZERO, type Scaled } from '../../../data/decimal';

export const bare = (value: Scaled): Scaled => (value < ZERO ? -value : value);
/** "44,200", "0.25": no more digits than the number has, and at most `places`. */
export function num(value: Scaled, places = 8): string {
  const [whole = '0', fraction] = str(roundScaled(bare(value), places)).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${value < ZERO ? '-' : ''}${grouped}${fraction ? `.${fraction}` : ''}`;
}
/** "$214.30", and "$4,162" from a thousand on. Rounded up: a loss is never said smaller than it is. */
export function cash(value: Scaled): string {
  const places = bare(value) >= 1000n * SCALE ? 0 : 2;
  const unit = 10n ** BigInt(18 - places);
  const [whole = '0', fraction = ''] = num(((bare(value) + unit - 1n) / unit) * unit, places).split('.');
  return `$${whole}${places ? `.${fraction.padEnd(2, '0')}` : ''}`;
}
/** "9.9%" out of 0.099 */
export const pct = (value: Scaled, places = 1): string => `${num(value * 100n, places)}%`;
/** "42%", "0.7%", "under 0.1%" */
export const shareOf = (value: Scaled): string => (value < SCALE / 1000n ? 'under 0.1%' : pct(value, value >= SCALE / 10n ? 0 : 1));
export const some = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;
