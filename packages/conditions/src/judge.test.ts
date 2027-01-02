import { watchSchema, type Watch, type WatchSide } from '@intafaced/contracts/alert-watch';
import { describe, expect, it } from 'vitest';
import { atClose, atTouch, candlesFor, ofFact, readings, valuesOf, wrongWith, wrongWithWatch } from './judge.js';
import { ownId } from './own-id.js';
import { ownStudy } from './own-line.js';
import { columns, STUDIES, studyOf, type Candle } from './studies.js';
import { conditionWords, frameWords, sideName } from './words.js';

const HOUR = 3_600_000;
const candle = (i: number, c: number, o = c): Candle => ({
  t: i * HOUR,
  o,
  h: Math.max(o, c) + 1,
  l: Math.min(o, c) - 1,
  c,
  v: 10 + (i % 7),
});
/** A market that wanders the same way every time. */
const wander = (n: number): Candle[] => {
  let price = 3000;
  return Array.from({ length: n }, (_, i) => {
    const before = price;
    price += 25 * Math.sin(i / 9) + 14 * Math.sin(i * 1.7) - 6 * Math.cos(i / 31);
    return candle(i, price, before);
  });
};
const rsiBelow = (value: string, on: Watch['on'] = 'close'): Watch =>
  watchSchema.parse({ what: { is: 'study', id: 'rsi', set: [14], line: 0 }, way: 'below', than: { is: 'level', value }, frame: '1h', on });

describe('a condition', () => {
  // Catches: an alert that says another number than the chart, because it began with fewer candles.
  it('says the chart’s number for the same candle, however many candles the chart holds', () => {
    const all = wander(4000);
    const chart = (id: string, set: readonly number[]) => studyOf(id)!.run(columns(all), set);
    for (const study of STUDIES) {
      const set = study.inputs.map((input) => input.first);
      study.traces.forEach((_, line) => {
        const side = { is: 'study', id: study.id, set, line } as const;
        if (wrongWith(side)) return;
        const watch = { ...rsiBelow('30'), what: side };
        const last = all.slice(-candlesFor(watch, HOUR));
        const [mine, theirs] = [valuesOf(side, columns(last)).at(-1)!, chart(study.id, set)[line]!.at(-1)!];
        expect(Math.abs(mine - theirs) / Math.max(1, Math.abs(theirs)), `${study.id} ${line}`).toBeLessThan(1e-8);
      });
    }
    expect(
      STUDIES.filter((s) => wrongWith({ is: 'study', id: s.id, set: s.inputs.map((i) => i.first), line: 0 })).map((s) => s.id),
    ).toEqual(['obv']);
  });

  // Catches: an alert on somebody's own formula that says another number than their chart, rings while nobody can tell, or costs everybody else their turn.
  it('follows a formula somebody wrote, as their chart draws it', () => {
    const all = wander(3000),
      own = (text: string): WatchSide => ({ is: 'own', text }),
      gap = own('ema(close, 20) - ema(close, 50)'),
      drawn = ownStudy(ownId('gap', 'ema(close, 20) - ema(close, 50)'))!.run(columns(all), [])[0]!.at(-1)!,
      watch: Watch = { ...rsiBelow('0'), what: gap };
    expect(Math.abs(valuesOf(gap, columns(all.slice(-candlesFor(watch, HOUR)))).at(-1)! - drawn)).toBeLessThan(1e-8);
    const both = own('rsi(close, 14) < 45 and close > lowest(low, 50)'),
      says = [...valuesOf(both, columns(all))];
    expect(says.slice(0, 50).every(Number.isNaN)).toBe(true);
    expect(new Set(says.slice(50))).toEqual(new Set([0, 1]));
    for (const [text, why] of [
      ['ema(close)', /takes two values/],
      ['fetch(close, 1)', /isn’t known here/],
      ['wma(close, 500) + wma(high, 500) + wma(low, 500) + stdev(close, 500) + wma(open, 500)', /too many candles/],
    ] as const)
      expect(wrongWith(own(text)), text).toMatch(why);
    expect(wrongWithWatch({ ...rsiBelow('0'), what: own('ema(ema(close, 500), 500)') })).not.toBeNull();
    const holds: Watch = { ...rsiBelow('1'), what: both, way: 'above' };
    expect(conditionWords(holds)).toBe('rsi(close, 14) < 45 and close > lowest(low, 50) is true');
    expect(conditionWords({ ...holds, what: { is: 'own', name: 'Dip', text: 'close < open' } })).toBe('Dip is true');
    expect(conditionWords({ ...watch, what: { is: 'own', name: 'Gap', text: 'close - open' } })).toBe('Gap below 0');
    expect(watchSchema.safeParse({ ...watch, what: { is: 'own', name: 'two\nlines', text: 'close' } }).success).toBe(false);
  });

  // Catches: a period of a month that is read from its middle on the last day of a long month, or one that is longer than what is read.
  it('sees the whole month of a VWAP, also on its 31st day, and refuses what is longer than it reads', () => {
    const watch = (frame: Watch['frame']): Watch => ({
      ...rsiBelow('30'),
      what: { is: 'price' },
      than: { is: 'study', id: 'vwap', set: [30], line: 0 },
      frame,
    });
    const end = Date.UTC(2026, 11, 31, 22),
      all = wander(3000).map((one, i) => ({ ...one, t: end - (2999 - i) * HOUR }));
    const [mine, theirs] = [all.slice(-candlesFor(watch('1h'), HOUR)), all].map((some) => valuesOf(watch('1h').than, columns(some)).at(-1));
    expect(mine).toBeCloseTo(theirs!, 9);
    expect(wrongWithWatch(watch('1h'))).toBeNull();
    expect(wrongWithWatch(watch('15m'))).not.toBeNull();
    expect(wrongWithWatch({ ...rsiBelow('30'), than: { is: 'study', id: 'ema', set: [200], line: 0 } })).toBeNull();
    expect(wrongWithWatch({ ...rsiBelow('30'), than: { is: 'study', id: 'ema', set: [1000], line: 0 } })).not.toBeNull();
  });

  // Catches: a ring for what held already, a second ring for the same candle, and one that is missed because nobody looked for hours.
  it('rings on the first finished candle that turned it round, and on no other', () => {
    const all = wander(900);
    const watch = rsiBelow('40');
    const seen = readings(watch, all);
    const turns = seen.flatMap((one, i) => (i > 0 && seen[i - 1]!.what >= 40 && one.what < 40 ? [one.t] : []));
    expect(turns.length).toBeGreaterThan(3);
    const heard: number[] = [];
    for (let since = 100 * HOUR; ;) {
      const verdict = atClose(watch, all, since);
      if (verdict.is !== 'rings') break;
      heard.push(verdict.seen.t);
      since = verdict.seen.t + HOUR;
    }
    expect(heard).toEqual(turns.filter((t) => t >= 100 * HOUR));
  });

  // Catches: missing candles, a study that hasn't enough before it, or an unread fact, taken for a change.
  it('can’t tell without data, and then never rings', () => {
    expect(atClose(rsiBelow('99'), wander(10), 0)).toEqual({ is: 'unknown' });
    expect(atClose(rsiBelow('99'), [], 0)).toEqual({ is: 'unknown' });
    expect(atTouch(rsiBelow('99', 'touch'), wander(10), 'at_or_above')).toEqual({ is: 'unknown' });
    const funding = watchSchema.parse({
      what: { is: 'fact', fact: 'funding' },
      way: 'above',
      than: { is: 'level', value: '0' },
      frame: null,
      on: 'touch',
    });
    expect(ofFact(funding, { t: 0, value: Number.NaN, price: 1 }, 'below')).toEqual({ is: 'unknown' });
    expect(ofFact(funding, { t: 0, value: 0.0001, price: 1 }, null).is).toBe('quiet');
    expect(ofFact(funding, { t: 0, value: 0.0001, price: 1 }, 'below').is).toBe('rings');
    expect(ofFact(funding, { t: 0, value: 0.0001, price: 1 }, 'at_or_above').is).toBe('quiet');
  });

  // Catches: a drawn line that is judged at another height than the one on the chart, on both kinds of scale.
  it('follows a drawn line past its ends, straight on the scale it was drawn on', () => {
    const up = [0, 1, 2, 3, 4].map((i) => candle(i, 100 + i * 5));
    const line = (log?: true) => ({ is: 'line', from: { t: 0, p: 100 }, to: { t: 2 * HOUR, p: 121 }, ...(log ? { log } : {}) }) as const;
    expect([...valuesOf(line(), columns(up))]).toEqual([100, 110.5, 121, 131.5, 142]);
    expect(valuesOf(line(true), columns(up)).map((v) => Math.round(v * 100) / 100)).toEqual(
      new Float64Array([100, 110, 121, 133.1, 146.41]),
    );
    const watch = watchSchema.parse({
      what: { is: 'price' },
      way: 'through',
      than: { is: 'line', from: { t: 0, p: 103 }, to: { t: 4 * HOUR, p: 103 } },
      frame: '1h',
      on: 'close',
    });
    expect(atClose(watch, up, 0)).toMatchObject({ is: 'rings', seen: { t: HOUR, price: 105, than: 103 } });
  });

  it('says itself in words', () => {
    const words = (w: Omit<Watch, 'on'> & { on?: Watch['on'] }) => conditionWords(watchSchema.parse({ on: 'touch', ...w }));
    expect(conditionWords(rsiBelow('30'))).toBe('RSI 14 below 30');
    expect(frameWords(rsiBelow('30'))).toBe('on the 1h close');
    expect(words({ what: { is: 'price' }, way: 'above', than: { is: 'study', id: 'bb', set: [20, 2], line: 0 }, frame: '4h' })).toBe(
      'price above BB 20 2 Upper',
    );
    expect(words({ what: { is: 'fact', fact: 'funding' }, way: 'above', than: { is: 'level', value: '0.0001' }, frame: null })).toBe(
      'funding above 0.01% an hour',
    );
    expect(words({ what: { is: 'fact', fact: 'interest' }, way: 'below', than: { is: 'level', value: '1250000000' }, frame: null })).toBe(
      'open interest below $1.25B',
    );
    expect(words({ what: { is: 'fact', fact: 'move' }, way: 'below', than: { is: 'level', value: '-0.05' }, frame: null })).toBe(
      'move in 24 hours below −5%',
    );
  });

  // Catches: a level that reads as another number than the one somebody typed and the alert is judged on (#21403).
  it('says a typed level digit for digit', () => {
    const says = (what: Watch['what'], value: string) =>
      conditionWords({ what, way: 'above', than: { is: 'level', value }, frame: null, on: 'touch' }).split(' above ')[1];
    const price = { is: 'price' } as const,
      fact = (name: 'funding' | 'interest' | 'move') => ({ is: 'fact', fact: name }) as const;
    for (const [what, value, words] of [
      [price, '1999.99', '1,999.99'],
      [price, '1703.45', '1,703.45'],
      [price, '49999.95', '49,999.95'],
      [price, '3000', '3,000'],
      [price, '1234567.000001', '1,234,567.000001'],
      [price, '0.00001234567', '0.00001234567'],
      [price, '12345678901234567.123456789012345678', '12,345,678,901,234,567.123456789012345678'],
      [rsiBelow('30').what, '-30.125', '−30.125'],
      [rsiBelow('30').what, '-0.0', '0'],
      [fact('interest'), '1234567890', '$1,234,567,890'],
      [fact('interest'), '1250000000', '$1.25B'],
      [fact('interest'), '999999999', '$999,999,999'],
      [fact('interest'), '250000000', '$250M'],
      [fact('interest'), '1500', '$1.5K'],
      [fact('interest'), '999.5', '$999.5'],
      [fact('interest'), '1000000000.01', '$1,000,000,000.01'],
      [fact('funding'), '0.000123456789', '0.0123456789% an hour'],
      [fact('funding'), '-0.000125', '−0.0125% an hour'],
      [fact('move'), '0.1234567', '12.34567%'],
      [fact('move'), '10', '1,000%'],
      [fact('move'), '0', '0%'],
    ] as const)
      expect([value, says(what, value)]).toEqual([value, words]);
    expect(sideName({ is: 'level', value: '1999.99' })).toBe('1,999.99');
  });

  // Catches: a condition that could never ring, or that compares what can't be compared.
  it('refuses what makes no sense', () => {
    const level = { is: 'level', value: '1' } as const,
      price = { is: 'price' } as const;
    for (const wrong of [
      { what: level, way: 'above', than: level, frame: '1h', on: 'close' },
      { what: price, way: 'above', than: price, frame: '1h', on: 'close' },
      { what: price, way: 'above', than: level, frame: null, on: 'touch' },
      { what: { is: 'fact', fact: 'funding' }, way: 'above', than: price, frame: null, on: 'touch' },
      { what: { is: 'fact', fact: 'funding' }, way: 'above', than: level, frame: null, on: 'close' },
      { what: { is: 'fact', fact: 'funding' }, way: 'above', than: level, frame: '1h', on: 'touch' },
      { what: price, way: 'above', than: { is: 'fact', fact: 'funding' }, frame: '1h', on: 'close' },
      { what: price, way: 'above', than: { is: 'line', from: { t: 5, p: 1 }, to: { t: 5, p: 2 } }, frame: '1h', on: 'close' },
    ])
      expect(watchSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    expect(wrongWith({ is: 'study', id: 'rsi', set: [0], line: 0 })).not.toBeNull();
    expect(wrongWith({ is: 'study', id: 'rsi', set: [14.5], line: 0 })).not.toBeNull();
    expect(wrongWith({ is: 'study', id: 'rsi', set: [14], line: 1 })).not.toBeNull();
    expect(wrongWith({ is: 'study', id: 'ichi', set: [9, 26, 52], line: 2 })).not.toBeNull();
  });
});
