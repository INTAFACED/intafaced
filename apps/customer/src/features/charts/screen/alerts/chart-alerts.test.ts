import { describe, expect, it } from 'vitest';
import { alertHandleHeight, alertHandleStarts } from './chart-alerts';

describe('alertHandleStarts: where an alert handle sits on its line (#13362)', () => {
  const handle = (top: number, width = 100) => ({ top, bottom: top + 20, width });
  it('starts at the line’s inline start when nothing else is at its height', () => {
    expect(alertHandleStarts([handle(100)], [{ start: 8, end: 120, top: 200, bottom: 224 }], 8, 8)).toEqual([8]);
  });
  it('sits past every label at its height, the position’s entry and its Breakeven key alike', () => {
    const entry = { start: 8, end: 120, top: 95, bottom: 119 };
    const breakeven = { start: 8, end: 90, top: 118, bottom: 140 };
    expect(alertHandleStarts([handle(100)], [entry, breakeven], 8, 8)).toEqual([128]);
    expect(alertHandleStarts([handle(100)], [{ start: 130, end: 200, top: 100, bottom: 120 }, entry], 8, 8)).toEqual([208]);
  });
  it('sets two alerts at one price side by side, never one over the other', () => {
    expect(alertHandleStarts([handle(100, 150), handle(105, 150)], [], 8, 8)).toEqual([8, 166]);
  });
});

describe('alertHandleHeight: how high an alert’s label stands', () => {
  const pane = { top: 0, height: 300 };
  // Catches: a label pushed off its line where there is room for it, so it no longer shows where the alert is; both are numbers.
  it('stands on its line wherever the whole label fits', () => {
    expect(alertHandleHeight(150, pane, 40)).toBe(150);
  });
  // Catches: a label cut by the chart's edge or drawn over the keys at its top, when the alert's price is close to either.
  it('stays under what covers the chart’s top, and inside the chart at either edge', () => {
    expect(alertHandleHeight(5, pane, 40)).toBe(56);
    expect(alertHandleHeight(5, pane, 0)).toBe(16);
    expect(alertHandleHeight(299, pane, 40)).toBe(288);
    expect(alertHandleHeight(105, { top: 100, height: 300 }, 0)).toBe(116);
  });
});
