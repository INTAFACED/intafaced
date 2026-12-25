import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inRoom, nearly } from './activity-days.tsx';
import { beganAt, openLamp, type Lit } from './activity-look.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const trade = (id: string): Lit => ({ key: id, ids: new Set([id]) });
const lamp = () => {
  const one = openLamp(),
    told: (string | null)[] = [];
  one.watch(() => told.push(one.read()?.key ?? null));
  return { one, told };
};

// Catches: the whole room drawn again at every line that passes under the pointer. On a wide screen a scroll through Activity then stood still for a third of a second at a time.
it('shines only where the hand comes to rest', () => {
  const { one, told } = lamp();
  for (let i = 0; i < 40; i++) {
    one.light(null);
    one.light(trade(`t${i}`));
    vi.advanceTimersByTime(16);
  }
  expect(told).toEqual([]);
  vi.advanceTimersByTime(100);
  expect(told).toEqual(['t39']);
  one.light(null);
  vi.advanceTimersByTime(100);
  expect(told).toEqual(['t39', null]);
});

// Catches: somebody who walks the list with the arrow keys, and sees the day of the line before.
it('follows the keyboard at once, and the line that was left says nothing more', () => {
  const { one, told } = lamp();
  one.light(trade('a'), true);
  expect(told).toEqual(['a']);
  one.light(null);
  one.light(trade('b'), true);
  vi.advanceTimersByTime(1000);
  expect(told).toEqual(['a', 'b']);
});

// Catches: "What trading made +$8,514.26", everything ever, that became "+$1,611.09" of five weeks once the days were read (seen on the beta).
it('knows from the trades how far back it goes, before the days are read', () => {
  const [old, late] = [{ closedAt: 5 }, { closedAt: 9 }];
  expect(beganAt(null, [late, old])).toBe(5);
  expect(beganAt([{ at: 3 }], [late, old])).toBe(3);
  vi.setSystemTime(1_000);
  expect([beganAt(null, null), beganAt([], []), beganAt(null, [])]).toEqual([1_000, 1_000, 1_000]);
});

// Catches: "≈−$42,692" under "Still open", broken over two lines and into the amount beside it (seen on the beta).
it('says an amount as exactly as its room allows, and never wider', () => {
  expect([12, 9, 8, 7].map((letters) => inRoom('-42691.55', letters))).toEqual(['−$42,691.55', '≈−$42,692', '≈−$42.7k', '≈−$42.7k']);
  expect(['318175.13', '2753.4', '-887.6', '5'].map((of) => inRoom(of, 7))).toEqual(['≈+$318k', '≈+$2.8k', '≈−$888', '+$5.00']);
});

// Catches: "≈−$133,87" beside "Today" in the calendar: the short form was as wide as the whole one.
it('says a large day in thousands where it has no room for all of it', () => {
  expect(['-133876.40', '133876', '-99999.60', '-99999.40', '12.40', '12', '-1338764.4'].map(nearly)).toEqual([
    '≈−$134k',
    '≈+$134k',
    '≈−$100k',
    '≈−$99,999',
    '≈+$12',
    '+$12',
    '≈−$1,339k',
  ]);
});
