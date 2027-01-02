/**
 * What the picture of a closed trade says. Money comes from the contract (`result`, `said.amount`) and is only divided here: by what the
 * trade was worth, and by what its stop said. How far the price went is read from the candles, for the eye.
 */
import { dayDate, shownZone } from '../shared.ts';
import type { Candle, Dec, Market, Step, Trade } from '../../plug.ts';
import { abs, cmp, div, isZero, mul, neg, sign } from '../dec.ts';
import { usd } from '../cents.ts';
import { money, percent, price } from '../format.ts';

export type CardMarket = Pick<Market, 'base' | 'priceStep'>;
export interface Cell {
  name: string;
  value: string;
}
export interface Level {
  name: string;
  at: number;
  words: string;
  kind: 'entry' | 'stop' | 'exit' | 'best';
}
export interface Facts {
  market: string;
  side: 'long' | 'short';
  won: boolean;
  /** Result including fees and funding, divided by the total value of all entries. */
  percent: string;
  /** The result against what its last stop said it could cost. Null: it had none, or that stop had already taken the risk away. */
  r: string | null;
  dollars: string;
  ended: string;
  cells: Cell[];
  levels: Level[];
}

const MIN = 60_000;
export const STEPS: readonly (readonly [Step, number])[] = [
  ['1d', 1440 * MIN],
  ['4h', 240 * MIN],
  ['1h', 60 * MIN],
  ['15m', 15 * MIN],
  ['5m', 5 * MIN],
  ['1m', MIN],
];
export const stepTime = (step: Step): number => STEPS.find(([s]) => s === step)?.[1] ?? 7 * 1440 * MIN;
/** The largest step that still draws the trade itself with some hundred points: a price is a fine line, not a few corners. */
export const stepFor = (t: Pick<Trade, 'openedAt' | 'closedAt'>): Step =>
  (STEPS.find(([, ms]) => (t.closedAt - t.openedAt) / ms >= 90) ?? STEPS.at(-1)!)[0];
/** From before the entry until after the exit. */
export function span(t: Pick<Trade, 'openedAt' | 'closedAt'>, step: Step): { from: number; to: number } {
  const long = Math.max(t.closedAt - t.openedAt, stepTime(step) * 12);
  return { from: t.openedAt - long * 0.5, to: t.closedAt + long * 0.26 };
}
/** Do these candles reach from the entry to the exit? Without them there is no picture: a price is never made up. */
export const covers = (t: Trade, candles: readonly Candle[], step: Step): boolean =>
  !!candles.length && candles[0]!.t <= t.openedAt && candles.at(-1)!.t + stepTime(step) * 2 >= t.closedAt;

export function lasted(ms: number): string {
  const min = Math.max(0, Math.round(ms / MIN)),
    h = Math.floor(min / 60),
    d = Math.floor(h / 24);
  if (ms < MIN) return `${Math.max(1, Math.round(ms / 1000))} s`;
  return d ? `${d} d ${h % 24} h` : h ? `${h} h ${min % 60} min` : `${min} min`;
}
const share = (x: number): Dec => (Number.isFinite(x) ? x : 0).toFixed(6);
const dollars = (a: Dec): string => usd(a, { plus: true });

export function facts(t: Trade, market: CardMarket, candles: readonly Candle[], step: Step, withDollars = false): Facts {
  const worth = mul(t.entry, abs(t.traded ?? t.size), 'half-up'),
    of = (a: Dec): Dec => (isZero(worth) ? '0' : div(a, worth, 'half-up'));
  const up = t.side === 'long' ? 1 : -1,
    entry = +t.entry,
    exit = +t.exit,
    stop = t.said ? +t.said.stop : null;
  const show = (a: Dec) => (withDollars ? dollars(a) : percent(of(a))),
    px = (x: Dec) => price(x, market.priceStep(x));
  // A stop beyond the entry risked nothing any more, and one that costs hardly more than the fees isn't a risk to count by.
  const risk =
    t.said && (entry - +t.said.stop) * up > 0 && cmp(t.said.amount, '0') < 0 && cmp(abs(of(t.said.amount)), '0.0015') >= 0
      ? neg(t.said.amount)
      : null;
  const r = risk ? div(t.result, risk, 'half-up') : null;

  // Only candles that lie wholly inside the trade: the first and the last also hold prices from before and after it.
  const inside = candles.filter((c) => c.t >= t.openedAt && c.t + stepTime(step) <= t.closedAt);
  const best = Math.max(...inside.map((c) => (up > 0 ? c.h : -c.l)), exit * up, entry * up) * up;
  const worst = Math.min(...inside.map((c) => (up > 0 ? c.l : -c.h)), exit * up, entry * up) * up;
  // The move there was: the best price from the entry to the end of the picture, also after the exit. A trade that left at its best a moment ago has no answer yet.
  const { to } = span(t, step),
    later = candles.filter((c) => c.t >= t.closedAt && c.t + stepTime(step) <= to);
  const most = Math.max(best * up, ...later.map((c) => (up > 0 ? c.h : -c.l))) * up,
    took = later.length >= 5 || ((best - exit) * up) / entry > 0.0005 ? ((exit - entry) * up) / ((most - entry) * up) : 0;
  // The best and the worst moment are counted as the result is: after the same fees and funding. So neither can contradict it.
  const costs = +of(t.result) - ((exit - entry) * up) / entry,
    moment = (at: number): string => percent(share(((at - entry) * up) / entry + costs));
  const won = sign(t.result) > 0,
    atStop = t.ended === 'stop' && !won,
    peak = took > 0.005 ? most : best,
    long = inside.length >= 5;
  const own = (name: string, a: Dec): Cell[] => (cmp(abs(of(a)), '0.00005') < 0 ? [] : [{ name, value: show(a) }]);
  const parts = t.said ? [...own('Slippage', t.said.slippage), ...own('Funding', t.said.funding)] : [];
  const tops =
    !long || ((peak - (won ? exit : entry)) * up) / entry < 0.0005
      ? []
      : [{ name: (peak - best) * up > 0 ? 'Went on to' : 'Best moment', value: moment(peak) }];
  const lows =
    !long || atStop || t.ended === 'liquidation' || ((exit - worst) * up) / entry < 0.0005
      ? []
      : [{ name: 'Worst moment', value: moment(worst) }];
  const main: Cell[] = [
    ...(t.said
      ? [{ name: cmp(t.said.amount, '0') < 0 ? 'Risked' : 'Locked in', value: show(t.said.amount) }]
      : t.said === null
        ? [{ name: 'Stop', value: 'None' }]
        : []),
    // Risked, slippage and funding add up to what it lost: that is the whole story of a stop.
    ...(atStop ? parts : []),
    ...lows,
    ...tops,
    ...(took > 0.005 ? [{ name: 'Took of the move', value: percent(share(Math.min(1, took)), { places: 0, plus: false }) }] : []),
  ];
  const cells: Cell[] = [...main, ...(atStop ? [] : parts)].slice(0, 4);
  cells.push({ name: 'Held', value: lasted(t.closedAt - t.openedAt) });
  // The picture is read by somebody else, on another day: it says the year.
  const closed = dayDate(t.closedAt, shownZone(), Date.now(), { year: true });
  cells.push({ name: 'Closed', value: closed });

  const levels: Level[] = [
    { name: 'Entry', at: entry, words: px(t.entry), kind: 'entry' },
    { name: 'Exit', at: exit, words: px(t.exit), kind: 'exit' },
  ];
  if (stop != null) levels.push({ name: 'Stop', at: stop, words: px(t.said!.stop), kind: 'stop' });
  if (long && ((peak - exit) * up) / entry > 0.001) {
    const near = market.priceStep(t.exit),
      places = near.split('.')[1]?.length ?? 0;
    levels.push({ name: 'Best', at: peak, words: price(peak.toFixed(places), near), kind: 'best' });
  }
  return {
    market: market.base,
    side: t.side,
    won,
    percent: percent(of(t.result)),
    dollars: dollars(t.result),
    r: r == null ? null : `${money(r, { plus: true })} R`,
    ended:
      t.ended === 'target'
        ? 'Take profit hit'
        : t.ended === 'stop'
          ? won
            ? 'Stopped in profit'
            : 'Kept its stop'
          : t.ended === 'liquidation'
            ? 'Liquidated'
            : t.ended === 'unknown'
              ? 'Closed'
              : 'Closed by hand',
    cells,
    levels,
  };
}
