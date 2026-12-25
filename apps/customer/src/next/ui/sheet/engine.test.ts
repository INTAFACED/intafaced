// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import { Engine, type HeadParts } from './engine.ts';
import { Line } from './moment.ts';

function makeSheet(worth: Plug['worth'], line = new Line()) {
  const plug: Partial<Plug> = {
    account: NOT_YET,
    positions: NOT_YET,
    holdings: NOT_YET,
    orders: NOT_YET,
    quotes: NOT_YET,
    markets: NOT_YET,
    worth,
  };
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [] } });
  return new Engine(plug as Plug, line);
}

// Catches: Home showing no figure beyond yesterday when only Week is open.
it('scrubs the active week without a sheet header', () => {
  const line = new Line();
  line.reach('week');
  const t = Date.now() - 3 * 86_400_000;
  const week = still({ is: 'known', value: [{ t, v: 1020.5 }], at: Date.now() });
  const worth = vi.fn((range: string) => (range === '1W' ? week : NOT_YET));
  const sheet = makeSheet(worth, line);
  try {
    sheet.head(null);
    expect(sheet.worthAtTime(t)).toBe(1020.5);
    expect(worth.mock.calls).toEqual([['1W', 'everything']]);
  } finally {
    sheet.close();
  }
});

// Catches: Glass Home paying for three months of history even though it draws no sheet header.
it('watches worth only while a header is on the sheet, including when headers overlap', () => {
  const active = new Set<string>();
  const worth = vi.fn((range: string) => ({
    read: NOT_YET.read,
    watch: () => {
      active.add(range);
      return () => void active.delete(range);
    },
  }));
  const sheet = makeSheet(worth);
  try {
    expect(worth).not.toHaveBeenCalled();
    sheet.head({} as HeadParts);
    sheet.head({} as HeadParts);
    expect(worth.mock.calls).toEqual([
      ['3M', 'everything'],
      ['1D', 'everything'],
    ]);
    expect([...active]).toEqual(['3M', '1D']);
    sheet.head(null);
    expect(active.size).toBe(0);
    sheet.head({} as HeadParts);
    expect(active.size).toBe(2);
  } finally {
    sheet.close();
  }
  expect(active.size).toBe(0);
});
