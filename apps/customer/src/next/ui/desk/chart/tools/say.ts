/** What several tools say in the same words. */
import { div, sub } from '../../../../base/dec.ts';
import { percent } from '../../../../base/format.ts';
import type { Dec } from '../../../../plug.ts';

/** "+1.24%" from one exact price to another. */
export const share = (a: Dec, b: Dec): string => percent(div(sub(b, a), a, 'half-up'));
export function span(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  return m >= 2880 ? `${Math.round(m / 1440)} d` : m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}
