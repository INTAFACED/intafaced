/** What is said beside a sum of trading in which no whole trade ended. */
import { isZero, sub } from './dec.ts';
import type { Known } from '../plug.ts';
import type { Day, Drawn } from '../plug/money.ts';

/** A remembered page may cover only five weeks. Only a fresh account-wide reading can say "never". */
export const tradeHistory = (now: Known<Drawn>): 'checking' | 'some' | 'none' =>
  now.is !== 'known' ? 'checking' : now.value.trades.length || now.value.untold.length ? 'some' : 'none';

/**
 * Whether closing trades of their own brought something: coins that were sold are no part of a trade, and what an idea or a copy closed is in no list of
 * their own trades.
 */
export const closedParts = (of: Pick<Day, 'closed' | 'sold' | 'ideas'>): boolean =>
  !isZero(sub(sub(of.closed, of.sold ?? '0'), of.ideas ?? '0'));
/** Whether their ideas or copies closed something in these days. */
export const closedByIdeas = (days: readonly Pick<Day, 'ideas'>[]): boolean => days.some((one) => one.ideas !== undefined);
export const BY_IDEAS = 'Closed by your ideas and copies';
/**
 * `parts`: something was closed, so what stands beside these words isn't nothing. `untold`: the exchange no longer lists every trade that ended in full, so
 * nobody can say that none did. `ideas`: their ideas or copies closed something, so these words are about their own trades alone. `when`: "yet" only where the list of ended trades has been read and is empty.
 */
export function noneEnded({
  parts,
  untold,
  ideas = false,
  when,
}: {
  parts: boolean;
  untold: boolean;
  ideas?: boolean;
  when: 'yet' | 'that day' | 'in these weeks' | 'in 30 days';
}): string {
  if (untold) return 'The exchange no longer lists every trade in full';
  if (ideas && !parts) return BY_IDEAS;
  const none = ideas ? 'No trade of your own' : 'No trade';
  const full = parts ? ' in full' : '';
  return when === 'yet' ? `${none} has ended${full} yet` : `${none} ended${full} ${when}`;
}
