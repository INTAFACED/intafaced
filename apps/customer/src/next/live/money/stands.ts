/**
 * A place that had answered and doesn't any more keeps what it said, with its time, and the total stays the last whole one: a smaller one would look
 * like money that is gone. Only while the page is open. A place that never answered is left out by name (`have.ts`).
 */
import type { Dec, Time } from '../../plug';
import { has, type Answer } from '../store';
import { haveOf, type Have, type Network, type Seen } from './have';

/** So long a place beside the trading account stands with what it said. Then the others count without it, and it is named. */
const STANDS_MS = 10 * 60_000;

function kept<T>(now: Answer<T>, was: Answer<T> | null, forMs = STANDS_MS): Answer<T> {
  return !has(now) && was && has(was) && Date.now() - was.at < forMs ? { ...was, late: true } : now;
}

/** The same object where every place that had answered still does. */
function filled(now: Seen, was: Seen): Seen {
  const silent = now.wallet.some((one) => !has(one.coins));
  const before = !silent
    ? []
    : was.wallet.flatMap((one): Network[] => {
        const coins = kept({ missing: 'unread', why: '' }, one.coins);
        return has(coins) ? [{ ...one, coins }] : [];
      });
  const wallet = now.wallet.map((one) => (has(one.coins) ? one : (before.find((last) => last.chainId === one.chainId) ?? one)));
  // while the exchange is silent nobody says which network is its own, so that one isn't even asked
  wallet.push(...before.filter((last) => !now.wallet.some((one) => one.chainId === last.chainId)));
  const trading = kept(now.trading, was.trading, Infinity);
  const spending = now.spending && kept(now.spending, was.spending);
  const between = has(was.between) && was.between.value.length > 0 ? kept(now.between, was.between) : now.between;
  const same =
    trading === now.trading &&
    spending === now.spending &&
    between === now.between &&
    wallet.length === now.wallet.length &&
    wallet.every((one, i) => one === now.wallet[i]);
  return same ? now : { ...now, trading, spending, between, wallet };
}

const PLACE = /^(trading|spending|between)$|^wallet-/;

/** Remembers for one person at a time: whoever comes next begins with nothing. */
export function createStands(): (whose: string, now: Answer<Seen>) => Answer<Have> {
  let last: { readonly whose: string; readonly seen: Seen; readonly whole: { readonly everything: Dec | null; readonly at: Time } } | null =
    null;
  return (whose, now) => {
    if (last?.whose !== whose) last = null;
    if (!has(now)) return now;
    const seen = last ? filled(now.value, last.seen) : now.value;
    // money that was on its way could have arrived in a trading account that answers, and would stand there twice
    const have = haveOf(seen.trading === now.value.trading ? { ...seen, between: now.value.between } : seen, now.at);
    if (!last || seen === now.value) {
      last = { whose, seen, whole: { everything: have.everything, at: now.at } };
      return { ...now, value: have };
    }
    const { whole } = last;
    last = { whose, seen, whole };
    const lost = haveOf(now.value, now.at).gaps.filter((one) => PLACE.test(one.id) && !have.gaps.some((other) => other.id === one.id));
    const value: Have = {
      ...have,
      gaps: [...have.gaps, ...lost],
      stands: { since: whole.at, everything: whole.everything, without: lost.map((one) => one.id) },
    };
    // what lies in the trading account is of now while the exchange answers, whoever else doesn't
    return seen.trading === now.value.trading ? { ...now, value } : { value, at: whole.at, late: true };
  };
}
