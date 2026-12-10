// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

vi.mock('../features/trade/screen/futures', () => ({}));

describe('the desk asked for early', () => {
  // Catches: the desk moving to a new address (way-in.ts DESK_PATH) while desk-paths.ts keeps the old one, which turns the
  // early ask off with no error anywhere, and an early ask that fails offline surfacing as an unhandled rejection. Types,
  // lint and the journeys pass either way: the desk still opens, only later.
  it("asks only on the desk's addresses, and a failed ask is no error", async () => {
    const { startDeskEarly } = await import('./desk-early');
    const { DESK_PATH } = await import('./way-in');
    expect(startDeskEarly(DESK_PATH, () => Promise.resolve())).toBe(true);
    const load = vi.fn(() => Promise.reject(new Error('offline')));
    expect(startDeskEarly('/trade/futures', load)).toBe(true);
    expect(startDeskEarly('/trade/perps', load)).toBe(true);
    expect(startDeskEarly('/home', load)).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
