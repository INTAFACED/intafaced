import { expect, it } from 'vitest';
import { ownId } from './own-id.js';
import { ownStudy } from './own-line.js';
import { Running } from './running.js';
import { columns, STUDIES, type Candle, type Study } from './studies.js';

const HOUR = 3_600_000,
  FIRST = Date.UTC(2026, 11, 29, 20);
const chance = (seed: number) => (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
/** Every formula word once, one inside the other too. */
const OWN = [
  'ema(close, 9) - sma(hl2, 5)[2]',
  'crossover(wma(close, 5), rma(ohlc4, 4)) ? highest(high, 6) : lowest(low, 6)',
  'not (rsi(close, 5) > 50 and volume > 3) ? -supertrend(4, 2) : max(atr(5), abs(change(close, 3)))',
  'stdev(ema(hlc3, 3), 5) / 2 + min(open, 41000)',
].map((text, i) => ownStudy(ownId(`own ${i}`, text))!);
/** Short lengths, so that every one of them has begun and has dropped something again. */
const set = (study: Study): number[] => study.inputs.map((input, i) => (input.step ? input.first : [5, 9, 4, 3][i]!));

// Catches: an indicator on the chart that drifts from what the same one says when it is worked out from the first candle on, as an alert does.
it('says to the last digit what a study says that begins with the first candle', () => {
  const luck = chance(11),
    running = new Running(),
    list: Candle[] = [];
  let price = 40_000;
  const made = (t: number): Candle => {
    const o = price,
      c = o + (luck() - 0.5) * 90;
    // Now and then nothing happens, so that equal prices and no volume are met too.
    const quiet = luck() < 0.1;
    return quiet
      ? { t, o, h: o, l: o, c: o, v: 0 }
      : { t, o, h: Math.max(o, c) + luck() * 20, l: Math.min(o, c) - luck() * 20, c, v: Math.round(luck() * 100) / 10 };
  };
  const hole = (t: number): Candle => ({ t, o: Number.NaN, h: Number.NaN, l: Number.NaN, c: Number.NaN, v: 0 });
  const same = (when: string): void => {
    running.take(list);
    const places = list.flatMap((b, i) => (b.c === b.c ? [i] : [])),
      c = columns(places.map((i) => list[i]!));
    for (const study of [...STUDIES, ...OWN]) {
      // One of them is looked at only now and then, as an indicator somebody hides and shows again.
      if (study.id === 'bb' && list.length % 3) continue;
      const p = set(study),
        whole = study.run(c, p),
        said = running.lines(study, { id: study.id, p });
      expect(said).toHaveLength(whole.length);
      whole.forEach((line, k) => {
        const wanted = new Float64Array(list.length).fill(Number.NaN);
        places.forEach((at, i) => (wanted[at] = line[i]!));
        // Bit by bit: NaN equals NaN here, and 0 is not -0.
        if (!said[k] || said[k].length !== wanted.length || !wanted.every((v, i) => Object.is(v, said[k]![i])))
          throw new Error(`${study.name}, line ${k}, ${when}, ${list.length} candles`);
      });
    }
  };
  same('nothing');
  for (let i = 0; i < 90; i++) {
    const t = FIRST + i * HOUR;
    // Fifteen hours without a trade, and one alone.
    if ((i > 40 && i < 56) || i === 70) {
      list.push(hole(t));
      same('a hole');
      continue;
    }
    list.push(made(t));
    same('a new candle');
    for (let k = 0; k < 2; k++) {
      const last = list.at(-1)!,
        c = last.c + (luck() - 0.5) * 60;
      list[list.length - 1] = { ...last, c, h: Math.max(last.h, c), l: Math.min(last.l, c), v: last.v + luck() };
      same('a new price');
    }
    price = list.at(-1)!.c;
  }
  // The last one closes and the next one opens in one answer.
  list[list.length - 1] = made(list.at(-1)!.t);
  list.push(made(list.at(-1)!.t + HOUR));
  same('two at once');
  list.pop();
  same('one taken back');
  list[20] = made(list[20]!.t);
  same('an older one corrected');
  list.unshift(...Array.from({ length: 30 }, (_, i) => made(FIRST + (i - 30) * HOUR)));
  same('older ones in front');
  list.splice(0, 50);
  same('the oldest gone');
  list.length = 1;
  same('one alone');
});

// Catches: two indicators with other numbers, or the same one on another chart, that take over each other's sums.
it('keeps every set of numbers and every chart apart', () => {
  const at = (c: number, i: number): Candle => ({ t: i * HOUR, o: c, h: c, l: c, c, v: 1 }),
    sma = STUDIES.find((s) => s.id === 'sma')!,
    [one, other] = [new Running(), new Running()];
  const last = (r: Running, n: number): number => r.lines(sma, { id: 'sma', p: [n] })[0]!.at(-1)!;
  one.take([1, 2, 3, 4].map(at));
  other.take([10, 20, 30, 40].map(at));
  expect([last(one, 2), last(other, 2), last(one, 4), last(other, 4)]).toEqual([3.5, 35, 2.5, 25]);
  one.take([1, 2, 3, 8].map(at));
  expect([last(one, 2), last(other, 2), last(one, 4)]).toEqual([5.5, 35, 3.5]);
});
