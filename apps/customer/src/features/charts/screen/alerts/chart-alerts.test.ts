import { describe, expect, it } from 'vitest';
import { alertHandleStarts } from './chart-alerts';

describe('alertHandleStarts: where an alert handle sits on its line (#13362)', () => {
  const handle = (top: number, width = 100) => ({ top, bottom: top + 20, width });
  it('starts at the line’s inline start when nothing else is at its height', () => {
    expect(alertHandleStarts([handle(100)], [{ start: 8, end: 120, top: 200, bottom: 224 }], 8, 8)).toEqual([8]);
  });
  it('sits past every label at its height, the position’s entry and its Breakeven key alike', () => {
    const entry = { start: 8, end: 120, top: 95, bottom: 119 };
    const breakeven = { start: 8, end: 90, top: 118, bottom: 140 };
    expect(alertHandleStarts([handle(100)], [entry, breakeven], 8, 8)).toEqual([128]);
    // A label passed first that the move lands on is passed too.
    expect(alertHandleStarts([handle(100)], [{ start: 130, end: 200, top: 100, bottom: 120 }, entry], 8, 8)).toEqual([208]);
  });
  it('sets two alerts at one price side by side, never one over the other', () => {
    expect(alertHandleStarts([handle(100, 150), handle(105, 150)], [], 8, 8)).toEqual([8, 166]);
  });
});
