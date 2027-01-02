import { expect, it } from 'vitest';
import { isOn, pressed, saved, savedOwn, setsOf } from './chart-sets';
import { columns, figure, nameOf, ownId, ownLine, studyOf, type Used } from './own-studies';

const gap = { name: 'EMA gap', text: 'ema(close, 20) - ema(close, 50)' },
  rsi: Used = { key: 'a', id: 'rsi', p: [14] };

// Catches: a line drawn on the scale of the price that isn't a price, or a price pushed into a strip below.
it('puts a formula where its numbers belong', () => {
  const on = (text: string): unknown => {
    const line = ownLine(text);
    return 'wrong' in line ? line.wrong : line.on;
  };
  for (const text of ['(high + low) / 2', 'ema(close, 20) + 2 * atr(14)', 'max(close, close[1])', 'close * 1.02', 'highest(high, 20)'])
    expect(on(text), text).toBe('price');
  for (const text of [gap.text, 'rsi(close, 14)', 'close / close[1]', 'volume', 'close > open ? 1 : 0', 'close * volume'])
    expect(on(text), text).toBe('lane');
  for (const [text, why] of [
    ['', /Write a formula/],
    ['ema(close)', /two values: ema\(close, 20\)/],
    ['ema(close, 20', /“\)” is missing/],
    ['ema(close, 20) -', /stops in the middle/],
    ['fetch(close, 1)', /“fetch” isn’t known here/],
    ['close.constructor', /can’t be read/],
    ['close[-1]', /whole number of candles/],
    ['ema(close, 9999)', /from 1 to 500/],
    ['close > open', /This is a condition/],
  ] as const)
    expect(on(text), text).toMatch(why);
});

// Catches: a saved formula that comes back changed or not at all, and one that wipes the other indicators off the chart it is put on.
it('keeps it by name and puts it beside what stands on a chart', () => {
  const raw = JSON.parse(JSON.stringify(savedOwn(saved([], 'breakout', [rsi]), gap))) as unknown,
    one = setsOf(raw)[1]!,
    now = pressed(one, [rsi]);
  expect(one.name).toBe('EMA gap');
  expect(now).toHaveLength(2);
  expect(nameOf(now[1]!)).toBe('EMA gap');
  expect(isOn(one, now)).toBe(true);
  expect(pressed(one, now)).toEqual([rsi]);
  // An average of 50 carries its beginning for three times as long.
  expect(studyOf(now[1]!.id)).toMatchObject({ on: 'lane', needs: 150 });
  expect(setsOf(savedOwn(raw, { ...gap, text: 'rsi(close, 14)' }))).toHaveLength(2);
  expect(studyOf('own:Broken\nema(')).toBeUndefined();
});

// Catches: a relative volume of 0.4 that reads 0, or a share of the price that is 0 on every candle.
it('shows a share with its decimals and a volume short', () => {
  const candle = { t: 0, o: 100, h: 102, l: 98, c: 100, v: 1_500_000 },
    c = columns([candle, { ...candle, t: 1, v: 600_000 }]),
    says = (text: string): string => {
      const study = studyOf(ownId('mine', text))!;
      return figure(study, study.run(c, [])[0]!.at(-1)!);
    };
  expect(says('volume / volume[1]')).toBe('0.400');
  expect(says('(high - low) / close')).toBe('0.0400');
  expect(says('(high - low) / close * 100')).toBe('4.00');
  expect(says('volume')).toBe('600K');
  expect(says('volume / (close - open)')).toBe('–');
});
