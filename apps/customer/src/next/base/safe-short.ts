/** Safe money that is short, in one sentence. "Am I safe?" and the card on Home both say it with this, so they never name two amounts. */
import type { Dec } from '../plug.ts';
import type { SafeMoneyStatus } from '../plug/safe-money.ts';
import { abs, cmp, isDec, plain, round, sign } from './dec.ts';

/** Thousands apart, and every digit there is: a price keeps its own. */
export const grouped = (x: Dec, by: string, point: string): string => {
  const [whole = '0', rest] = plain(x).split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, by) + (rest ? point + rest : '');
};
export const amount = (x: Dec, de: boolean) =>
  de ? `${grouped(x, '.', ',')} USD` : `${sign(x) < 0 ? '−' : ''}$${grouped(abs(x), ',', '.')}`;
/** As Money writes it: no cents where there are none. What is missing is rounded up, what moves is rounded down. */
export const cents = (x: Dec, de: boolean, way: 'ceil' | 'floor') => {
  const [whole, part] = plain(round(x, 2, way)).split('.');
  return amount(part ? `${whole}.${part.padEnd(2, '0')}` : whole!, de);
};
export const valid = (x: Dec | null | undefined): x is Dec => x != null && isDec(x);

/** What is missing, and what is on its way already, without the full stop. Null: nothing is known to be missing. */
export function safeShortWords(
  safe: Pick<SafeMoneyStatus, 'shortfall' | 'inTransitToSafe'> | null | undefined,
  de: boolean,
): string | null {
  const { shortfall = null, inTransitToSafe = null } = safe ?? {};
  if (!valid(shortfall) || sign(shortfall) <= 0) return null;
  const short = cents(shortfall, de, 'ceil');
  const leaving = valid(inTransitToSafe) && sign(inTransitToSafe) > 0 ? cents(inTransitToSafe, de, 'floor') : null;
  return de
    ? `Deinem sicheren Geld fehlen ${short}` + (leaving ? `, ${leaving} sind schon unterwegs` : '')
    : `Your safe money is ${short} short` + (leaving ? `, with ${leaving} already on its way` : '');
}
/** Safe money is set, and nobody can say where it lies. */
export const safeUnread = ({ target, outsideSafe }: Pick<SafeMoneyStatus, 'target' | 'outsideSafe'>): boolean =>
  valid(target) && cmp(target, '0') > 0 && outsideSafe === null;
