import { expect, it } from 'vitest';
import { parseAmount as a } from '@intafaced/money-math';
import { weekendPaper } from '../../src/engine/weekend.js';
const hour = 3_600_000,
  entry = Date.parse('2026-12-13T20:00:00Z');
function example() {
  const tradeFrom = 32 * 24;
  const bars = Array.from({ length: tradeFrom + 8 }, (_, i) => {
    const t = entry + (i - tradeFrom) * hour;
    const price = t === entry ? a('110') : a('100');
    const close = t === entry + 7 * hour ? a('99') : t < entry - 44 * hour && new Date(t).getUTCDate() % 2 ? a('101') : a('100');
    return { t, o: price, c: close, h: a('110'), l: a('99'), v: a('1000') };
  });
  return {
    tradeFrom,
    bars,
    money: a('200'),
    spanMs: hour,
    funding: new Map(Array.from({ length: 8 }, (_, i) => [entry + (i + 1) * hour, a('0.0001')] as const)),
    costs: { venueFeeBps: a('4.5'), appFeeBps: a('2.5'), spreadBps: 0n, slippageBps: a('1'), delayMs: 2000 },
  };
}
it('compares a full Sunday only after it has been opened and counts all eight funding hours and both fees', () => {
  const x = example();
  expect(weekendPaper({ ...x, bars: x.bars.slice(0, -1) })).toBeNull();
  expect(weekendPaper(x)).toMatchObject({ trades: 1, net: a('19.40') });
  x.funding.delete(entry + 8 * hour);
  expect(weekendPaper(x)).toMatchObject({ net: null, unknown: 1 });
});
it('never fabricates a small move, volume history or an hourly price from a slower chart', () => {
  const x = example();
  expect(weekendPaper({ ...x, spanMs: 4 * hour })).toBeNull();
  expect(weekendPaper({ ...x, bars: x.bars.map((b) => ({ ...b, v: 0n })) })).toBeNull();
  x.bars[x.tradeFrom]!.o = a('101');
  expect(weekendPaper(x)).toBeNull();
});
