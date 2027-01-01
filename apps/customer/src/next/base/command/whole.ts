/** Everything they have, as Home writes it: the total, what "What you own" lists of it, and what nobody could read. Nothing is worked out anew. */
import type { Dec, Holding, Known, Live, Plug } from '../../plug.ts';
import { add } from '../dec.ts';
import { elsewhereSays } from '../elsewhere.ts';
import { money } from '../format.ts';
import { clockTime, dayDate, shownZone } from '../shared.ts';
import { countedIn, liesThere, totalOf, unreadOf } from '../total.ts';
import type { WholeMoney } from './questions.ts';
import { current } from './suggestion.ts';

const valueOf = <T>(known: Known<T> | undefined): T | null => (known && 'value' in known ? known.value : null);

/** One line for each place that dollars lie in and for each coin, the largest dollars first and then the largest coin, as in the list on Home. A loan isn't in them. */
function linesOf(holdings: readonly Holding[]): WholeMoney['lines'] {
  const lines = new Map<string, WholeMoney['lines'][number]>();
  for (const h of countedIn(holdings)) {
    const dollars = h.asset === 'USDC',
      key = dollars ? (h.onItsWay ? 'on its way' : h.where) : `coin ${h.asset}`,
      cents = liesThere(h),
      before = lines.get(key);
    lines.set(key, {
      of: dollars ? { dollars: h.onItsWay ? 'on its way' : h.where } : { coin: h.asset },
      value: before ? (before.value === null || cents === null ? null : add(before.value, cents)) : cents,
    });
  }
  return [...lines.values()];
}
/** What is borrowed of the dollars in those lines, as Home writes it on a line of its own. Null: nothing is. */
function owedOf(holdings: readonly Holding[]): Dec | null {
  const loans = countedIn(holdings).flatMap((h) => (h.borrowed ? [h.borrowed.cents] : []));
  return loans.length ? add('0', ...loans) : null;
}

/** Null: nobody can say it now, and what lies in trading is only a part of it. */
export function wholeOf(p: Plug, now: number): WholeMoney | null {
  const seen = p.seen ?? p,
    read = seen.account.read(),
    account = valueOf(read),
    total: Dec | null = account?.everything === undefined ? null : totalOf(account);
  if (total === null) return null;
  const gaps = p.money?.gaps.read(),
    list = valueOf(gaps),
    copy = current(p.copy?.seen ?? p.copy?.now),
    holdings = current(p.holdings),
    borrowed = holdings && owedOf(holdings),
    others = valueOf(p.money?.elsewhere?.read());
  return {
    total,
    // While a place is silent Home shows the last whole total with its time.
    had:
      read.is !== 'old'
        ? null
        : new Date(read.at).toDateString() === new Date(now).toDateString()
          ? { at: clockTime(read.at, shownZone(), { bare: true }) }
          : { on: dayDate(read.at, shownZone(), now) },
    unread: list
      ? unreadOf(list)
          .filter((g) => !g.aside)
          .map((g) => g.words)
      : gaps
        ? ['Some balances couldn’t be read']
        : [],
    lines: holdings ? linesOf(holdings) : [],
    ...(borrowed ? { borrowed } : {}),
    ...(others ? { beside: others.map((one) => elsewhereSays(one, money)) } : {}),
    copied: copy?.at === 'copied',
  };
}

/** Whether the total is still on its way. A place that stays silent is not: then the last one stands, or that nobody knows it. */
export const wholeComes = (p: Plug): boolean => {
  const waits = (source?: Live<unknown>): boolean => source?.read().is === 'loading';
  return (
    waits(p.money?.gaps) || (valueOf((p.seen ?? p).account.read())?.everything === undefined && (waits(p.holdings) || waits(p.quotes)))
  );
};
