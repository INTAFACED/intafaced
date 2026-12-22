import { describe, expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { barReader } from './bars';
import type { StudyKind } from './catalogue';
import { computeStudy, holdStudies, type StudyContext } from './compute';
import { defaultInputs, type StudyInstance } from './model';
import { planOf } from './plans';
import reference from './__fixtures__/indicator-values.json';

const STEP = 900_000;
const candles: Candle[] = reference.candles.map(([o, h, l, c, v], i) => ({
  t: reference.startsAt + i * STEP,
  o: o!,
  h: h!,
  l: l!,
  c: c!,
  v: v!,
  filled: false,
}));
const kinds = Object.keys(reference.lines) as (keyof typeof reference.lines)[];
const study = (kind: StudyKind): StudyInstance => ({ id: kind, kind, inputs: defaultInputs(kind), color: 'ma-1', hiddenOn: [] });

function planned(kind: StudyKind) {
  const plan = planOf(study(kind), STEP);
  if (!plan || 'refused' in plan) throw new Error(`${kind} has no plan at its own settings`);
  return plan;
}

const context = (bars: Candle[], held?: StudyContext['held']): StudyContext => ({
  symbol: 'ETH',
  interval: '15m',
  bars,
  tickSize: '0.0001',
  lotSize: '0.0001',
  higher: {},
  tape: undefined,
  held,
});

describe('indicators against values worked out apart from this code', () => {
  // Catches: a stop, band or average drawn at a wrong price, or before it has the candles it needs; a formula is a number, so types and lint pass a wrong one
  it.each(kinds)('%s has the reference value at every candle checked, and nothing before its first', (kind) => {
    const plan = planned(kind);
    const rows = plan.run.read(barReader()(candles));
    const expected = reference.lines[kind];
    expect(plan.lines).toHaveLength(expected.length);
    expected.forEach(({ missing, at }, n) => {
      const values = rows.map((row) => row[plan.lines[n]!.column] ?? null);
      expect(values.filter((value) => value === null)).toHaveLength(missing);
      for (const [i, value = null] of at) {
        if (value === null) expect(values[i!]).toBeNull();
        else expect(Math.abs(values[i!]! - value)).toBeLessThan(1e-7 * Math.max(1, Math.abs(value)));
      }
    });
    if (plan.needs === undefined) return;
    const short = computeStudy(study(kind), context(candles.slice(0, plan.needs - 1)));
    expect(short).toEqual({ status: 'refused', reason: 'needsBars', params: { count: String(plan.needs) } });
    expect(rows[plan.needs - 1]!.some((value) => value !== null)).toBe(true);
  });

  // Catches: a live candle counted twice or a line left behind after ticks, which a check on finished candles never meets
  it.each(kinds)('%s after live ticks, new candles and a sliding window is what a fresh reading gives', (kind) => {
    const held = holdStudies();
    const read = (bars: Candle[]) => {
      const live = computeStudy(study(kind), context(bars, held));
      expect(live).toEqual(computeStudy(study(kind), context(bars)));
      return live;
    };
    read(candles.slice(0, 240));
    for (let end = 241; end <= 252; end += 1) {
      const settled = candles.slice(end > 246 ? end - 240 : 0, end);
      const last = settled.at(-1)!;
      read([...settled.slice(0, -1), { ...last, c: last.o, h: last.o, l: last.o, v: '0.5' }]);
      read([...settled.slice(0, -1), { ...last, h: last.h, l: last.o, c: last.h, v: '2' }]);
      read(settled);
    }
  });
});
