import type { Expr } from '@intafaced/strategy-lab-contract';

/**
 * When a stock market opens and closes, in the lab's own clock of UTC. Summer time moves it by an hour, and which week it is
 * follows from the month, the date and the weekday: `date - weekday` is the date of the Sunday before. That holds from Monday
 * to Saturday, and these markets are open from Monday to Friday only.
 */
interface Market {
  readonly name: string;
  readonly open: number;
  readonly close: number;
  /** Winter hours in minutes after UTC, and which Sunday the clocks change: from this date on, and until the one before that. */
  readonly behind: number;
  readonly spring: readonly [month: number, sunday: number];
  readonly autumn: readonly [month: number, sunday: number];
}
export const MARKETS = {
  ny: { name: 'New York', open: 570, close: 960, behind: 300, spring: [3, 8], autumn: [11, 1] },
  london: { name: 'London', open: 480, close: 990, behind: 0, spring: [3, 25], autumn: [10, 25] },
} as const satisfies Record<string, Market>;
export type MarketName = keyof typeof MARKETS;
export type Bell = 'open' | 'close';

const num = (n: number): Expr => ({ num: String(n) });
const both = (a: Expr, b: Expr): Expr => ({ op: 'and', a, b });
const either = (a: Expr, b: Expr): Expr => ({ op: 'or', a, b });
const MONTH: Expr = { clock: 'month' };
const SUNDAY_BEFORE: Expr = { op: '-', a: { clock: 'date' }, b: { clock: 'weekday' } };

/** The two times in UTC, in winter and in summer. */
export const bellTimes = (market: MarketName, bell: Bell): { readonly winter: number; readonly summer: number } => {
  const { behind, ...hours } = MARKETS[market];
  return { winter: hours[bell] + behind, summer: hours[bell] + behind - 60 };
};
export function bellRings(market: MarketName, bell: Bell): Expr {
  const {
    spring: [spring, first],
    autumn: [autumn, last],
  } = MARKETS[market];
  const { winter, summer } = bellTimes(market, bell);
  const isSummer = either(
    both({ op: '>', a: MONTH, b: num(spring) }, { op: '<', a: MONTH, b: num(autumn) }),
    either(
      both({ op: '==', a: MONTH, b: num(spring) }, { op: '>=', a: SUNDAY_BEFORE, b: num(first) }),
      both({ op: '==', a: MONTH, b: num(autumn) }, { op: '<', a: SUNDAY_BEFORE, b: num(last) }),
    ),
  );
  const at = (minute: number): Expr => ({ op: '==', a: { clock: 'minute' }, b: num(minute) });
  return both({ op: '<=', a: { clock: 'weekday' }, b: num(5) }, either(both(isSummer, at(summer)), both({ not: isSummer }, at(winter))));
}
const clockOf = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const bellHours = (market: MarketName, bell: Bell): string => {
  const { winter, summer } = bellTimes(market, bell);
  return `${clockOf(winter)} UTC in winter and ${clockOf(summer)} UTC in summer, Monday to Friday`;
};
const BELLS = (['ny', 'london'] as const).flatMap((market) =>
  (['open', 'close'] as const).map((bell) => ({ market, bell, is: JSON.stringify(bellRings(market, bell)) })),
);
/** "New York's stock market opens (14:30 UTC in winter ...)", where this rule says so. */
export function bellInWords(e: Expr): string | null {
  if (!('op' in e) || e.op !== 'and') return null;
  const said = JSON.stringify(e);
  const found = BELLS.find((b) => b.is === said);
  return found === undefined
    ? null
    : `the stock market in ${MARKETS[found.market].name} ${found.bell === 'open' ? 'opens' : 'closes'} (${bellHours(found.market, found.bell)})`;
}
