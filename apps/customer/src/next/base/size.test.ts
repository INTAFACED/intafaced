// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FIRST, openSize, pageSize, sizeThen } from './size';

const at = (sharp: number, screenWide: number, windowWide = screenWide): number => {
  vi.stubGlobal('devicePixelRatio', sharp);
  vi.stubGlobal('screen', { width: screenWide });
  vi.stubGlobal('outerWidth', windowWide);
  return sizeThen('desk', FIRST.desk);
};
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

// Catches: a desk nobody can read on a Windows laptop, or the two screens it was picked on opening at another size.
it.each([
  [2, 1710, 0.76],
  [1, 5120, 0.84],
  [1, 1366, 1],
  [1.25, 1536, 1],
  [1, 1920, 1],
  [2, 1920, 1],
  [2, 1512, 1],
  [1, 2560, 1],
])('on a screen with %s pixels to a point and %s wide opens at %s', (sharp, wide, size) => expect(at(sharp, wide)).toBe(size));

it('keeps the size of a wide screen in a smaller window, also where a browser gives the window as the screen', () => {
  expect(at(2, 1710, 900)).toBe(0.76);
  expect(at(2, 900)).toBe(0.76);
  expect(at(1, 900)).toBe(1);
});

it('keeps the size that somebody chose, on every screen of that kind', () => {
  at(1, 1920);
  const end = openSize('desk', FIRST.desk);
  pageSize.step(-1);
  end();
  expect(at(1, 1920)).toBe(0.98);
  expect(at(1, 5120)).toBe(0.98);
});
