import { expect, it } from 'vitest';
import type { Candle } from '../../plug.ts';
import type { Alert } from '../../plug/markets.ts';
import { watchSchema } from '@intafaced/contracts/alert-watch';
import { ownId } from '@intafaced/conditions/own-id';
import { followsName, goesSays } from '../../base/alerts.ts';
import {
  against,
  askOf,
  begin,
  compareWith,
  follow,
  levelOf,
  ofAlert,
  onLine,
  onStudy,
  saysOf,
  study,
  watchOf,
  would,
  worth,
  written,
  wrongIn,
} from './draft.ts';

const FUNDING = { is: 'fact', fact: 'funding' } as const;
const INTEREST = { is: 'fact', fact: 'interest' } as const;

// Catches: 0.01 % sent as 0.01, "250m" as 250, a comma that makes thousands of a fraction, or half a number taken for one.
it('takes a number as people write it, and gives it to the service exactly', () => {
  for (const [what, typed, is] of [
    [FUNDING, '0.01', '0.0001'],
    [FUNDING, '-0.0125%', '-0.000125'],
    [INTEREST, '$1.5b', '1500000000'],
    [INTEREST, '250M', '250000000'],
    [{ is: 'price' } as const, '3,050.25', '3050.25'],
    [study('rsi'), '30,5', '30.5'],
    [study('rsi'), '30.', null],
    [study('rsi'), '', null],
    [study('rsi'), 'low', null],
  ] as const)
    expect([typed, levelOf(what, typed)]).toEqual([typed, is]);
});

// Catches: a price that is only reached becoming a condition nobody can pull on the chart, or a price already passed ringing at once.
it('makes a plain price alert of a price that is still ahead, and a condition of everything else', () => {
  const at = (value: string, way: 'above' | 'below' | 'through', on: 'touch' | 'close' = 'touch') =>
    askOf({ ...begin({ is: 'price' }), value, way, on }, 'ETH-PERP', '3000');
  expect(at('3050', 'above')).toMatchObject({ price: '3050' });
  expect(at('3050', 'above')?.on).toBeUndefined();
  expect(at('3050', 'below')?.on?.says).toBe('price below 3,050');
  expect(at('1999.99', 'above', 'close')?.on?.says).toBe('price above 1,999.99');
  expect(at('3050', 'above', 'close')?.on?.watch).toMatchObject({ frame: '1h', on: 'close', than: { is: 'level', value: '3050' } });
  expect(at('0', 'above')).toBeNull();
  expect(askOf(begin(study('rsi')), 'ETH-PERP', null)).toMatchObject({
    on: { says: 'RSI 14 below 30', watch: { on: 'close', frame: '1h' } },
  });
});

// Catches: a choice that can't be worked out being offered, or a condition that can never change being sent.
it('offers only what can be held against each other', () => {
  const rsi = begin(study('rsi'));
  expect(against(rsi)).toEqual([['level', 'A number']]);
  expect(against(follow(rsi, 'macd'))).toContainEqual(['macd', 'Its other line']);
  expect(watchOf(follow(rsi, 'macd'))).toMatchObject({ what: { line: 0 }, than: { is: 'study', id: 'macd', line: 1 } });
  const ema = follow(rsi, 'ema');
  expect(watchOf(ema)).toMatchObject({ what: { set: [21] }, than: { set: [42] } });
  expect(watchOf({ ...ema, than: ema.what })).toBeNull();
  expect(watchOf(compareWith(follow(rsi, 'price'), 'sma'))).toMatchObject({
    what: { is: 'price' },
    than: { is: 'study', id: 'sma', set: [20] },
  });
  expect(against(follow(rsi, 'price')).map(([key]) => key)).not.toContain('obv');
});

// Catches: a formula on the chart whose alert loses it, a condition that is asked for a number, or one whose name is read as its way.
it('follows a formula, and asks for a number only where it says one', () => {
  const gap = onStudy({ id: ownId('EMA gap', 'ema(close, 20) - ema(close, 50)'), p: [] }, '4h');
  expect(watchOf({ ...gap, value: '0' })).toMatchObject({ what: { is: 'own', name: 'EMA gap' }, than: { value: '0' }, frame: '4h' });
  expect(onStudy({ id: ownId('Band', 'ema(close, 20) * 1.02'), p: [] }, '1h')).toMatchObject({
    what: { is: 'price' },
    than: { name: 'Band' },
  });
  const empty = follow(gap, 'own'),
    holds = written(empty, 'close > highest(high, 20)[1]');
  expect([watchOf(empty), wrongIn(empty.what), against(holds)]).toEqual([null, null, []]);
  const ask = askOf(holds, 'ETH-PERP', '3000')!;
  expect(ask.on).toMatchObject({ says: 'close > highest(high, 20)[1] is true', watch: { way: 'above', than: { value: '1' } } });
  expect(goesSays(ask.on!, true)).toBe('close > highest(high, 20)[1] next comes true');
  expect(followsName(ask.on!)).toBe('close > highest(high, 20)[1] comes true');
  const named = { ...ask.on!.watch, what: { is: 'own', name: 'RSI above 50', text: 'rsi(close, 14) > 50' } } as const;
  expect(goesSays({ watch: named, says: saysOf(named) })).toBe('RSI above 50 comes true');
  expect(written(holds, 'close - open')).toMatchObject({ value: '', frame: '4h' });
  expect(wrongIn(written(holds, 'ema(close').what)).toMatch(/missing/);
});

// Catches: a form that says "A price" while the alert follows a formula, and a formula held against something on another scale, which never rings.
it('names the formula it is held against, and lets go of what a new formula can’t be held against', () => {
  const band = onStudy({ id: ownId('Band', 'ema(close, 20) * 1.02'), p: [] }, '1h');
  expect(against(band)).toContainEqual(['own', 'Band']);
  const over = compareWith(written(follow(band, 'own'), 'ema(close, 20)'), 'price');
  expect(watchOf(over)).toMatchObject({ than: { is: 'price' } });
  const half = written(over, 'rsi(close, 1');
  expect([half.than.is, watchOf(half)]).toEqual(['price', null]);
  expect(written(over, 'ema(close, 50)').than).toEqual({ is: 'price' });
  const lane = written(half, 'rsi(close, 14)');
  expect([lane.than.is, lane.value, watchOf(lane)]).toEqual(['level', '', null]);
});

// Catches: an alert that opens for a change with another number, or as another alert, than the one that was set.
it('opens an alert as it was set', () => {
  const watch = watchOf({ ...begin(FUNDING), value: '0.02' })!;
  const alert = { on: { watch, says: '' }, way: 'up', price: '3000', again: true, note: 'Close it' } as Alert;
  expect(ofAlert(alert)).toMatchObject({ value: '0.02', again: true, note: 'Close it' });
  expect(watchOf(ofAlert(alert))).toEqual(watch);
  const { on: _on, ...plainly } = alert;
  expect(ofAlert(plainly)).toMatchObject({
    what: { is: 'price' },
    value: '3000',
    on: 'touch',
    way: 'above',
  });
});

// Catches: the unfinished candle counted as a ring, or a figure from too few candles.
it('counts how often it would have rung on finished candles', () => {
  const hour = 3_600_000,
    candles: Candle[] = Array.from({ length: 101 }, (_, i) => {
      const c = i % 10 < 5 ? 90 : 110;
      return { t: i * hour, o: c, h: c, l: c, c, v: 1 };
    });
  const watch = watchOf({ ...begin({ is: 'price' }), value: '100', way: 'above' })!;
  expect(would(watch, candles, 100.5 * hour)).toEqual({ times: 10, days: 99 / 24 });
  expect(would({ ...watch, way: 'through' }, candles, 101 * hour)?.times).toBe(20);
  expect(would(watch, candles.slice(0, 15), 200 * hour)).toBeNull();
  expect(worth({ is: 'price' }, candles, null)).toBe('90');
  expect(worth(FUNDING, candles, null)).toBeNull();
});

// Catches: a line that ends past the last candle refused by our service, and a small share with a comma read as thousands.
it('takes over what was pressed on the chart, and a comma as it is meant', () => {
  const at = [
    { t: 1_000.4, p: 3000 },
    { t: 5_000.7, p: 2950.5 },
  ];
  const line = watchOf(onLine(at, '15m', true));
  expect(line).toMatchObject({ frame: '15m', way: 'through', than: { from: { t: 1000 }, to: { t: 5001, p: 2950.5 }, log: true } });
  expect(watchSchema.safeParse(line).success).toBe(true);
  expect(onLine(at, '3m', false).frame).toBe('1h');
  expect(onStudy({ id: 'rsi', p: [7] }, '4h')).toMatchObject({ what: { id: 'rsi', set: [7] }, value: '30', frame: '4h' });
  expect(onStudy({ id: 'ema', p: [50] }, '1d')).toMatchObject({ what: { is: 'price' }, way: 'through', than: { id: 'ema', set: [50] } });
  expect([levelOf(FUNDING, '0,005'), levelOf({ is: 'price' }, '2,900')]).toEqual(['0.00005', '2900']);
});
