import { stamp } from '../../../../shared/time';
import { RATING_SIGNALS, type PaletteToken } from './catalogue';
import type { Bar, Maybe } from './bars';
import { DAY_MS, formatAt, SOURCES, type RatingSignal, type Signal, type SourceName } from './math';
import type { StudyInstance } from './model';
import {
  averageRange,
  balanceVolume,
  bands,
  cloud,
  commodityChannel,
  convergence,
  directional,
  exponentialAverage,
  hullAverage,
  hullSmoothing,
  moneyFlow,
  parabolicStop,
  PIVOT_LEVELS,
  pivotLevels,
  priorDayLevels,
  rangeChannel,
  reachChannel,
  relativeStrength,
  sessionVwap,
  simpleAverage,
  stochasticPlace,
  stochasticStrength,
  trendStop,
  volumeBars,
  weightedAverage,
  type Row,
  type Running,
} from './steps';

export interface LinePlan {
  readonly key?: string;
  readonly name: string;
  readonly column: number;
  readonly needs?: number;
  readonly color?: PaletteToken;
  readonly digits?: 'percent' | 'lot';
  readonly style?: 'line' | 'histogram' | 'dots';
  readonly tone?: 'sign' | 'candle';
  readonly shift?: number;
}

export interface Fact {
  name: string;
  text: string;
}

export interface StudyPlan {
  readonly run: Running;
  readonly pane: 'overlay' | 'sub';
  readonly lines: readonly LinePlan[];
  readonly needs?: number;
  readonly settles?: number;
  readonly readsVolume?: true;
  readonly blank?: 'noPriorDay';
  readonly facts?: (rows: readonly Row[], bars: readonly Bar[], digits: number) => Fact[];
}

export type PlanRefusal = 'enterPeriod' | 'enterValue' | 'badInput' | 'needsDaily';
export type Planned = StudyPlan | { readonly refused: PlanRefusal; readonly field?: string };

const MAX_PERIOD = 1000;
const POSITIVE = /^\d+(\.\d+)?$/;

export const readPeriod = (text: string | undefined): number | null => {
  const t = (text ?? '').trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= MAX_PERIOD ? n : null;
};

export const readValue = (text: string | undefined): number | null => {
  const t = (text ?? '').trim();
  if (!POSITIVE.test(t)) return null;
  const n = Number(t);
  return n > 0 ? n : null;
};

export const readSource = (text: string | undefined): SourceName | null => SOURCES.find((name) => name === text) ?? null;

type Inputs = StudyInstance['inputs'];
type Periods<K extends string> = Record<K, number>;

function withPeriods<K extends string>(inputs: Inputs, keys: readonly K[], plan: (periods: Periods<K>) => Planned): Planned {
  const read = keys.map((key) => [key, readPeriod(inputs[key])] as const);
  return read.some(([, value]) => value === null) ? { refused: 'enterPeriod' } : plan(Object.fromEntries(read) as Periods<K>);
}

function withValue(inputs: Inputs, key: string, plan: (value: number) => Planned): Planned {
  const value = readValue(inputs[key]);
  return value === null ? { refused: 'enterValue' } : plan(value);
}

interface AverageKind {
  readonly short: string;
  readonly run: (period: number, source: SourceName) => Running;
  readonly needs: (period: number) => number;
  readonly settles?: (period: number) => number;
}

const settledExponential = (period: number): number => period * 4;
const settledWilder = (period: number): number => period * 8;

const AVERAGES = {
  sma: { short: 'SMA', run: simpleAverage, needs: (period: number) => period },
  ema: { short: 'EMA', run: exponentialAverage, needs: (period: number) => period, settles: settledExponential },
  wma: { short: 'WMA', run: weightedAverage, needs: (period: number) => period },
  hull: { short: 'Hull', run: hullAverage, needs: (period: number) => period + hullSmoothing(period) - 1 },
} as const satisfies Record<string, AverageKind>;

function averagePlan(kind: keyof typeof AVERAGES, inputs: Inputs): Planned {
  return withPeriods(inputs, ['period'], ({ period }) => {
    const source = readSource(inputs.source);
    if (source === null) return { refused: 'badInput', field: 'source' };
    const { short, run, needs, settles }: AverageKind = AVERAGES[kind];
    const name = source === 'close' ? `${short} ${period}` : `${short} ${period} ${source}`;
    return { run: run(period, source), pane: 'overlay', needs: needs(period), settles: settles?.(period), lines: [{ name, column: 0 }] };
  });
}

const CHANNEL: readonly LinePlan[] = [
  { key: 'u', name: 'Upper', column: 0 },
  { key: 'm', name: 'Middle', column: 1 },
  { key: 'l', name: 'Lower', column: 2 },
];

const priorDayFact = (rows: readonly Row[], _bars: readonly Bar[], digits: number): Fact[] => {
  const known = (row: Row | undefined) => row !== undefined && row[0] !== null;
  const row = known(rows.at(-1)) ? rows.at(-1) : rows.find(known);
  if (!row) return [];
  const text = row.slice(0, 3).map((value) => formatAt(value ?? 0, digits));
  return [{ name: 'Prior day high, low, close', text: text.join(' / ') }];
};

export function planOf(study: Pick<StudyInstance, 'kind' | 'inputs'>, stepMs: number): Planned | null {
  const { inputs } = study;
  switch (study.kind) {
    case 'sma':
    case 'ema':
    case 'wma':
    case 'hull':
      return averagePlan(study.kind, inputs);

    case 'ichimoku':
      return withPeriods(inputs, ['tenkan', 'kijun', 'senkou'], ({ tenkan, kijun, senkou }) => ({
        run: cloud({ quick: tenkan, base: kijun, wide: senkou }),
        pane: 'overlay',
        needs: Math.max(tenkan, kijun),
        lines: [
          { key: 't', name: 'Conversion', column: 0, color: 'ma-1' },
          { key: 'k', name: 'Base', column: 1, color: 'ma-2' },
          { key: 'l', name: 'Lagging', column: 2, color: 'ma-3', shift: -kijun },
          { key: 'a', name: 'Leading A', column: 3, color: 'up', shift: kijun },
          { key: 'b', name: 'Leading B', column: 4, color: 'down', shift: kijun, needs: senkou },
        ],
      }));

    case 'supertrend':
      return withPeriods(inputs, ['period'], ({ period }) =>
        withValue(inputs, 'multiplier', (multiplier) => ({
          run: trendStop(period, multiplier),
          pane: 'overlay',
          needs: period,
          settles: settledWilder(period),
          lines: [
            { key: 'u', name: 'Uptrend', column: 0, color: 'up' },
            { key: 'd', name: 'Downtrend', column: 1, color: 'down' },
          ],
        })),
      );

    case 'parabolic':
      return withValue(inputs, 'step', (step) =>
        withValue(inputs, 'most', (most) => ({
          run: parabolicStop(step, most),
          pane: 'overlay',
          needs: 2,
          lines: [{ name: 'SAR', column: 0, style: 'dots' }],
        })),
      );

    case 'adx':
      return withPeriods(inputs, ['period', 'smoothing'], ({ period, smoothing }) => ({
        run: directional(period, smoothing),
        pane: 'sub',
        needs: period + 1,
        settles: settledWilder(period + smoothing),
        lines: [
          { key: 'x', name: 'ADX', column: 0, digits: 'percent', needs: period + smoothing },
          { key: 'p', name: '+DI', column: 1, digits: 'percent', color: 'up' },
          { key: 'm', name: '-DI', column: 2, digits: 'percent', color: 'down' },
        ],
      }));

    case 'vwap':
      return {
        run: sessionVwap(),
        pane: 'overlay',
        readsVolume: true,
        lines: [{ name: 'VWAP', column: 0 }],
        facts: () => [{ name: 'Session', text: 'UTC day' }],
      };

    case 'volume':
      return {
        run: volumeBars(),
        pane: 'sub',
        readsVolume: true,
        lines: [{ name: 'Volume', column: 0, digits: 'lot', style: 'histogram', tone: 'candle' }],
        facts: (rows) => [{ name: 'Bars with no volume', text: String(rows.filter(([volume]) => volume === null).length) }],
      };

    case 'obv':
      return {
        run: balanceVolume(),
        pane: 'sub',
        readsVolume: true,
        lines: [{ name: 'OBV', column: 0, digits: 'lot' }],
        facts: (_rows, bars) => [{ name: 'Counted from zero at', text: stamp(bars[0]!.t) }],
      };

    case 'mfi':
      return withPeriods(inputs, ['period'], ({ period }) => ({
        run: moneyFlow(period),
        pane: 'sub',
        readsVolume: true,
        needs: period + 1,
        lines: [{ name: `MFI ${period}`, column: 0, digits: 'percent' }],
      }));

    case 'rsi':
      return withPeriods(inputs, ['period'], ({ period }) => ({
        run: relativeStrength(period),
        pane: 'sub',
        needs: period + 1,
        settles: settledWilder(period),
        lines: [{ name: `RSI ${period}`, column: 0, digits: 'percent' }],
      }));

    case 'stochastic-rsi':
      return withPeriods(inputs, ['rsi', 'stoch', 'k', 'd'], (periods) => {
        const needs = periods.rsi + periods.stoch + periods.k - 1;
        return {
          run: stochasticStrength(periods),
          pane: 'sub',
          needs,
          settles: settledWilder(periods.rsi) + periods.stoch,
          lines: [
            { key: 'k', name: `%K ${periods.k}`, column: 0, digits: 'percent' },
            { key: 'd', name: `%D ${periods.d}`, column: 1, digits: 'percent', color: 'ma-2', needs: needs + periods.d - 1 },
          ],
        };
      });

    case 'macd':
      return withPeriods(inputs, ['fast', 'slow', 'signal'], (periods) => ({
        run: convergence(periods),
        pane: 'sub',
        needs: periods.slow,
        settles: settledExponential(periods.slow + periods.signal),
        lines: [
          { key: 'm', name: `MACD ${periods.fast} ${periods.slow} ${periods.signal}`, column: 0 },
          { key: 's', name: 'Signal', column: 1, color: 'ma-2' },
          { key: 'h', name: 'Histogram', column: 2, style: 'histogram', tone: 'sign', color: 'ma-3' },
        ],
      }));

    case 'stochastic':
      return withPeriods(inputs, ['k', 'd'], ({ k, d }) => ({
        run: stochasticPlace(k, d),
        pane: 'sub',
        needs: k,
        lines: [
          { key: 'k', name: `%K ${k}`, column: 0, digits: 'percent' },
          { key: 'd', name: `%D ${d}`, column: 1, digits: 'percent', color: 'ma-2' },
        ],
      }));

    case 'cci':
      return withPeriods(inputs, ['period'], ({ period }) => ({
        run: commodityChannel(period),
        pane: 'sub',
        needs: period,
        lines: [{ name: `CCI ${period}`, column: 0, digits: 'percent' }],
      }));

    case 'bollinger':
      return withPeriods(inputs, ['period'], ({ period }) =>
        withValue(inputs, 'multiplier', (multiplier) => ({
          run: bands(period, multiplier),
          pane: 'overlay',
          needs: period,
          lines: CHANNEL,
        })),
      );

    case 'atr':
      return withPeriods(inputs, ['period'], ({ period }) => ({
        run: averageRange(period),
        pane: 'sub',
        needs: period,
        settles: settledWilder(period),
        lines: [{ name: `ATR ${period}`, column: 0 }],
      }));

    case 'keltner':
      return withPeriods(inputs, ['period', 'range'], ({ period, range }) =>
        withValue(inputs, 'multiplier', (multiplier) => ({
          run: rangeChannel({ middle: period, range }, multiplier),
          pane: 'overlay',
          needs: Math.max(period, range),
          settles: Math.max(settledExponential(period), settledWilder(range)),
          lines: CHANNEL,
        })),
      );

    case 'donchian':
      return withPeriods(inputs, ['period'], ({ period }) => ({
        run: reachChannel(period),
        pane: 'overlay',
        needs: period,
        lines: CHANNEL,
      }));

    case 'auto-levels':
      if (stepMs > DAY_MS) return { refused: 'needsDaily' };
      return {
        run: priorDayLevels(stepMs),
        pane: 'overlay',
        blank: 'noPriorDay',
        lines: [
          { key: 'h', name: 'Prior high', column: 0, color: 'up' },
          { key: 'l', name: 'Prior low', column: 1, color: 'down' },
          { key: 'c', name: 'Prior close', column: 2, color: 'fg-2' },
        ],
        facts: priorDayFact,
      };

    case 'pivots':
      if (stepMs > DAY_MS) return { refused: 'needsDaily' };
      return {
        run: pivotLevels(stepMs),
        pane: 'overlay',
        blank: 'noPriorDay',
        lines: PIVOT_LEVELS.map((name, i) => ({
          key: name,
          name,
          column: i + 3,
          color: name === 'P' ? 'fg-2' : name.startsWith('R') ? 'down' : 'up',
        })),
        facts: priorDayFact,
      };

    default:
      return null;
  }
}

const MOST_BARS = 2_400;
export function barsWanted(study: Pick<StudyInstance, 'kind' | 'inputs'>, stepMs: number): number {
  const plan = planOf(study, stepMs);
  if (!plan || 'refused' in plan) return 0;
  return Math.min(Math.max(plan.settles ?? 0, plan.needs ?? 0, ...plan.lines.map((line) => line.needs ?? 0)), MOST_BARS);
}

const TIE = 1e-9;
function against(value: Maybe, compare: Maybe): Signal | null {
  if (value === null || compare === null) return null;
  const eps = TIE * Math.max(1, Math.abs(compare));
  return value - compare > eps ? 1 : compare - value > eps ? -1 : 0;
}
const outside = (value: Maybe, low: number, high: number): Signal | null =>
  value === null ? null : value < low ? 1 : value > high ? -1 : 0;

export function ratingReader(): (bars: readonly Bar[]) => RatingSignal[] {
  const averages = [20, 50, 200].flatMap((period) => [
    { id: `sma${period}`, run: simpleAverage(period, 'close') },
    { id: `ema${period}`, run: exponentialAverage(period, 'close') },
  ]);
  const [rsi, stoch] = [relativeStrength(14), stochasticPlace(14, 3)];
  const macd = convergence({ fast: 12, slow: 26, signal: 9 });
  const last = (run: Running, bars: readonly Bar[]): Row => run.read(bars).at(-1) ?? [];
  return (bars) => {
    const close = bars.at(-1)?.c ?? null;
    const values = new Map<string, Signal | null>(averages.map(({ id, run }) => [id, against(close, last(run, bars)[0] ?? null)]));
    values.set('rsi14', outside(last(rsi, bars)[0] ?? null, 30, 70));
    values.set('stoch14', outside(last(stoch, bars)[0] ?? null, 20, 80));
    const [line = null, signal = null] = last(macd, bars);
    values.set('macd', against(line, signal));
    return RATING_ORDER.map((id) => ({ id, label: RATING_SIGNALS.find((one) => one.id === id)!.label, value: values.get(id) ?? null }));
  };
}
const RATING_ORDER = ['sma20', 'ema20', 'sma50', 'ema50', 'sma200', 'ema200', 'rsi14', 'stoch14', 'macd'] as const;
