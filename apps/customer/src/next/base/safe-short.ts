/** Safe money that is short, in one sentence. "Am I safe?" and the card on Home both say it with this, so they never name two amounts. */
import type { Dec } from '../plug.ts';
import type { SafeMoneyStatus } from '../plug/safe-money.ts';
import { noBetter, noLess } from './cents.ts';
import { cmp, isDec, plain, sign } from './dec.ts';

/** Thousands apart, and every digit of the text as it stands. */
const apart = (text: string, by: string, point: string): string => {
  const [whole = '0', rest] = text.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, by) + (rest ? point + rest : '');
};
const written = (text: string, de: boolean): string =>
  de ? `${apart(text, '.', ',')} USD` : `${text.startsWith('-') ? '−' : ''}$${apart(text.replace('-', ''), ',', '.')}`;
/** Thousands apart, and every digit there is: a price keeps its own. */
export const grouped = (x: Dec, by: string, point: string): string => apart(plain(x), by, point);
export const amount = (x: Dec, de: boolean) => written(plain(x), de);
/** As Money writes it: no cents where there are none, else always two digits. What is missing is rounded up, what moves is rounded down. */
export const cents = (x: Dec, de: boolean, way: 'ceil' | 'floor') =>
  written((way === 'ceil' ? noLess : noBetter)(x).replace(/\.\d$/, '$&0'), de);
export const valid = (x: Dec | null | undefined): x is Dec => x != null && isDec(x);

/**
 * Whether the figure is that of their bills: they chose none themselves, or a smaller one. Then nobody calls it their safe money, because they never
 * said that amount.
 */
export const forBills = ({ explicitTarget, target }: Pick<SafeMoneyStatus, 'explicitTarget' | 'target'>): boolean =>
  valid(target) && (explicitTarget === null || (valid(explicitTarget) && cmp(explicitTarget, target) < 0));

/**
 * What the bills need and doesn't lie outside trading. It says what it counts: beside an order stands what is missing even with all that can leave
 * trading, and the two read like one question with two answers.
 */
export const billsShortWords = (short: Dec, de: boolean): string =>
  de
    ? `Deinem Geld außerhalb des Handels fehlen ${cents(short, de, 'ceil')} für deine Rechnungen`
    : `Money outside trading is ${cents(short, de, 'ceil')} short for your bills`;

/** What is missing, and what is on its way already, without the full stop. Null: nothing is known to be missing. */
export function safeShortWords(
  safe: Pick<SafeMoneyStatus, 'shortfall' | 'inTransitToSafe' | 'explicitTarget' | 'target'> | null | undefined,
  de: boolean,
): string | null {
  const { shortfall = null, inTransitToSafe = null } = safe ?? {};
  if (!valid(shortfall) || sign(shortfall) <= 0) return null;
  const short = cents(shortfall, de, 'ceil');
  const leaving = valid(inTransitToSafe) && sign(inTransitToSafe) > 0 ? cents(inTransitToSafe, de, 'floor') : null;
  const words = forBills(safe!)
    ? billsShortWords(shortfall, de)
    : de
      ? `Deinem sicheren Geld fehlen ${short}`
      : `Your safe money is ${short} short`;
  return words + (leaving ? (de ? `, ${leaving} sind schon unterwegs` : `, with ${leaving} already on its way`) : '');
}
/** Safe money is set, and nobody can say where it lies. */
export const safeUnread = ({ target, outsideSafe }: Pick<SafeMoneyStatus, 'target' | 'outsideSafe'>): boolean =>
  valid(target) && cmp(target, '0') > 0 && outsideSafe === null;
/** What speaks against an all-clear. Null: nobody can say, so there is none. Empty: none was ever set, or it is covered. */
export const safeAgainst = (s: SafeMoneyStatus): string | null => (s.coming || safeUnread(s) ? null : (safeShortWords(s, false) ?? ''));
