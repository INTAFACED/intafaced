/** What is said beside a sum of trading in which no whole trade ended. */
import { isZero, sub } from './dec.ts';
import type { Known } from '../plug.ts';
import type { Day, Drawn } from '../plug/money.ts';

/** A remembered page may cover only five weeks. Only a fresh account-wide reading can say "never". */
export const tradeHistory = (now: Known<Drawn>): 'checking' | 'some' | 'none' =>
  now.is !== 'known' ? 'checking' : now.value.trades.length || now.value.untold.length ? 'some' : 'none';

/** Whether closing brought something: coins that were sold are no part of a trade. */
export const closedParts = (of: Pick<Day, 'closed' | 'sold'>): boolean => !isZero(sub(of.closed, of.sold ?? '0'));
/**
 * `parts`: something was closed, so what stands beside these words isn't nothing. `untold`: the exchange no longer lists every trade that ended in full, so
 * nobody can say that none did. `when`: "yet" only where the list of ended trades has been read and is empty.
 */
export function noneEnded({
  parts,
  untold,
  when,
}: {
  parts: boolean;
  untold: boolean;
  when: 'yet' | 'that day' | 'in these weeks' | 'in 30 days';
}): string {
  if (untold) return 'The exchange no longer lists every trade in full';
  const full = parts ? ' in full' : '';
  return when === 'yet' ? `No trade has ended${full} yet` : `No trade ended${full} ${when}`;
}
