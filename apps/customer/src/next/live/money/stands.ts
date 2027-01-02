/**
 * A place that had answered and doesn't any more keeps what it said, with its time, and the total stays the last whole one: a smaller one would look
 * like money that is gone. Only while the page is open. A place that never answered is left out by name (`have.ts`). So is one whose last answer is `over`:
 * beside it nobody knows the sum of now, and only the last whole one stands.
 */
import { isPlaceGap } from '../../base/total';
import type { Dec, Time } from '../../plug';
import { has, type Answer } from '../store';
import { haveOf, lacksPlace, type Have, type Network, type Seen } from './have';

/** So long a place beside the trading account stands with what it said. Then the others count without it, and it is named. */
const STANDS_MS = 10 * 60_000;

const isOver = (one: Answer<unknown> | null | undefined): boolean => !!one && !has(one) && one.missing === 'unread' && one.over === true;

function kept<T>(now: Answer<T>, was: Answer<T> | null, forMs = STANDS_MS): Answer<T> {
  if (isOver(now)) return now;
  return !has(now) && was && has(was) && Date.now() - was.at < forMs ? { ...was, late: true } : now;
}

/**
 * The same object where every place that had answered still does. What was on its way between two of them isn't kept: it could have arrived since, and
 * would stand there twice.
 */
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
  const behind = now.protected && kept(now.protected, was.protected ?? null);
  const ideas = now.ideas && kept(now.ideas, was.ideas ?? null);
  const orders = now.orders && kept(now.orders, was.orders ?? null);
  const savings = now.savings && kept(now.savings, was.savings ?? null);
  const same =
    trading === now.trading &&
    spending === now.spending &&
    behind === now.protected &&
    ideas === now.ideas &&
    orders === now.orders &&
    savings === now.savings &&
    wallet.length === now.wallet.length &&
    wallet.every((one, i) => one === now.wallet[i]);
  return same
    ? now
    : {
        ...now,
        trading,
        spending,
        wallet,
        ...(behind ? { protected: behind } : {}),
        ...(ideas ? { ideas } : {}),
        ...(orders ? { orders } : {}),
        ...(savings ? { savings } : {}),
      };
}

interface Last {
  readonly whose: string;
  readonly seen: Seen;
  /** `part`: a place that never answered, or was silent for too long, was missing in it already. */
  readonly whole: { readonly everything: Dec | null; readonly at: Time; readonly part: boolean };
  /** When something was last said to be on its way. Null: nothing was. */
  readonly way: Time | null;
}

/** Remembers for one person at a time: whoever comes next begins with nothing. */
export function createStands(): (whose: string, now: Answer<Seen>) => Answer<Have> {
  let last: Last | null = null;
  return (whose, now) => {
    if (last?.whose !== whose) last = null;
    if (!has(now)) return now;
    // who keeps the money is known once it was said, also while the exchange is silent
    const said = now.value.exchange === null && last ? { ...now.value, exchange: last.seen.exchange, yours: last.seen.yours } : now.value;
    const seen = last ? filled(said, last.seen) : said;
    // A copy is everything by itself, whatever lies beside it.
    const passed = !now.value.copied && (isOver(seen.savings) || now.value.undecided === true);
    const have = passed && last ? { ...haveOf(seen, now.at), everything: null } : haveOf(seen, now.at);
    // Without a whole sum from before there is none to keep, and the first one that comes isn't this one.
    if (passed && !last) return { ...now, value: have };
    const { between } = now.value;
    const lately = last && last.way !== null && Date.now() - last.way < STANDS_MS ? last.way : null;
    const way = !has(between) ? lately : between.value.length > 0 ? between.at : null;
    // a copy is whole as soon as trading answers, whatever is silent beside it
    const all = now.value.copied ? has(now.value.trading) : seen === said && !passed && (has(between) || way === null);
    if (!last || all) {
      last = { whose, seen, whole: { everything: have.everything, at: now.at, part: lacksPlace(have) }, way };
      return { ...now, value: have };
    }
    const { whole } = last;
    last = { whose, seen, whole, way };
    const lost = haveOf(now.value, now.at).gaps.filter((one) => isPlaceGap(one.id) && !have.gaps.some((other) => other.id === one.id));
    const value: Have = {
      ...have,
      gaps: [...have.gaps, ...lost],
      stands: {
        since: whole.at,
        everything: whole.everything,
        without: lost.map((one) => one.id),
        ...(whole.part ? { part: true } : {}),
      },
    };
    // what lies in the trading account is of now while the exchange answers, whoever else doesn't
    return seen.trading === now.value.trading ? { ...now, value } : { value, at: whole.at, late: true };
  };
}
