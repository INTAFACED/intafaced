import { expect, test } from 'vitest';
import type { Known } from '../../../plug.ts';
import type { ChartChoice } from '../chart/Chart.tsx';
import { FIRST } from '../chart/first.ts';
import { changed } from '../chart/names.ts';
import { goes, historyWay, type Way } from '../doing.ts';
import { kinds } from './desks.ts';
import { boxOf, Store } from './store.ts';

const MACD = { key: 'm', id: 'macd', p: [12, 26, 9] },
  RSI = { key: 'r', id: 'rsi', p: [14] };
function desk() {
  let now: Known<unknown> = { is: 'known', value: null, at: 0 };
  const kept = { read: () => now, watch: () => () => {}, set: (value: unknown) => void (now = { is: 'known', value, at: 1 }) },
    store = new Store(kinds, kept, undefined, () => ['ETH-PERP', 'SOL-PERP', 'HYPE-PERP'], undefined, 'open');
  store.face('BTC-PERP');
  const chosen = (id: string): ChartChoice => ({ ...FIRST, ...(boxOf(store.read(), id)!.chosen as object) }),
    market = (id: string): string => boxOf(store.read(), id)!.market ?? 'BTC-PERP';
  return {
    store,
    chosen,
    market,
    /** As the chart does it. */
    set(id: string, part: Partial<ChartChoice>): void {
      const next = { ...chosen(id), ...part };
      store.set1(id, { chosen: next }, changed(chosen(id), next));
    },
    show(id: string, to: string): void {
      store.onCharts.market(id, market(id), to);
      store.market(id, to);
    },
    turn: (id: string, way: Way = 'back') => goes([store.onCharts.of(id, market(id), (to) => store.market(id, to))], way),
  };
}

// Catches: Ctrl+Z on a chart that takes back something else, or says nothing about what it took.
test('a chart goes back over its indicators, its interval and its market in the order they were done, and forward again', () => {
  const d = desk();
  d.set('chart2', { studies: [MACD] });
  d.set('chart2', { step: '4h' });
  d.show('chart2', 'XRP-PERP');
  d.set('chart2', { studies: [MACD, RSI] });
  const stood = d.chosen('chart2');
  expect([d.turn('chart2'), d.turn('chart2'), d.turn('chart2'), d.turn('chart2'), d.turn('chart2')]).toEqual([
    'RSI removed',
    'XRP → ETH',
    '4h → 15m',
    'MACD removed',
    null,
  ]);
  expect(d.market('chart2')).toBe('ETH-PERP');
  expect(d.chosen('chart2').studies).toEqual([]);
  for (const words of ['MACD added', '15m → 4h', 'ETH → XRP', 'RSI added']) expect(d.turn('chart2', 'ahead')).toBe(words);
  expect(d.turn('chart2', 'ahead')).toBeNull();
  expect(d.market('chart2')).toBe('XRP-PERP');
  expect(d.chosen('chart2')).toEqual(stood);
});

// Catches: one chart's way back that undoes the chart beside it or the layout, and a later step back of the desk that brings the undone choice again.
test('the way back of one chart leaves the others and the layout, and the desk goes on over the rest', () => {
  const d = desk(),
    boxes = () => Object.keys(d.store.read().desk.boxes).length;
  d.set('chart2', { studies: [MACD] });
  d.set('chart3', { studies: [RSI] });
  const before = boxes();
  d.store.close(['book1'], 'Order book');
  expect(boxes()).toBe(before - 1);
  expect(d.turn('chart2')).toBe('MACD removed');
  expect(d.chosen('chart3').studies).toEqual([RSI]);
  expect(boxes()).toBe(before - 1);
  d.store.undo();
  expect(boxes()).toBe(before);
  expect(d.chosen('chart2').studies).toEqual([]);
  expect(d.store.read().said?.words).toBe('Undone: Order book closed');
  // The desk and the chart say the same of the same step.
  d.store.undo();
  expect(d.store.read().said?.words).toBe('Undo · RSI removed');
  d.store.redo();
  expect(d.store.read().said?.words).toBe('Redo · RSI added');
  expect(d.turn('chart2', 'ahead')).toBe('MACD added');
  expect([d.chosen('chart2').studies, d.chosen('chart3').studies]).toEqual([[MACD], [RSI]]);
});

// Catches: Redo that brings back what was undone before something new was done.
test('something new on the chart ends what could be redone, and a market changed from elsewhere is no step back', () => {
  const d = desk();
  d.set('chart2', { studies: [MACD] });
  d.show('chart2', 'XRP-PERP');
  d.turn('chart2');
  d.set('chart2', { step: '4h' });
  expect(d.turn('chart2', 'ahead')).toBeNull();
  d.show('chart2', 'XRP-PERP');
  d.store.market('chart2', 'DOGE-PERP');
  expect(d.turn('chart2')).toBe('4h → 15m');
  expect(d.market('chart2')).toBe('DOGE-PERP');
});

test.each([
  [{ key: 'z', ctrlKey: true }, 'back'],
  [{ key: 'z', metaKey: true }, 'back'],
  [{ key: 'Z', ctrlKey: true, shiftKey: true }, 'ahead'],
  [{ key: 'y', ctrlKey: true }, 'ahead'],
  // A German keyboard has Z where the code says Y, a Russian one writes another letter.
  [{ key: 'z', code: 'KeyY', ctrlKey: true }, 'back'],
  [{ key: 'я', code: 'KeyZ', ctrlKey: true }, 'back'],
  [{ key: 'y', metaKey: true }, null],
  [{ key: 'z', ctrlKey: true, altKey: true }, null],
  [{ key: 'z' }, null],
])('%o goes %s', (keys, way) => {
  expect(historyWay({ ctrlKey: false, metaKey: false, shiftKey: false, ...keys })).toBe(way);
});
