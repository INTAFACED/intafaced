// The exit lines' labels: stacked (the chart look's default), a label near an earlier one is set after it on its row;
// unstacked, every label starts at the inset.
import { describe, expect, it } from 'vitest';
import { LABEL_GAP_PX, LABEL_NEAR_PX, LABEL_START_PX, placeKey, placeLabel, type PlacedLabel } from './label-rows';

describe('exit line labels', () => {
  it('stacked: a label near an earlier one is set after it, one far away starts at the inset', () => {
    const placed: PlacedLabel[] = [];
    expect(placeLabel(placed, 100, 80, true)).toBe(LABEL_START_PX);
    expect(placeLabel(placed, 100 + LABEL_NEAR_PX - 1, 60, true)).toBe(LABEL_START_PX + 80 + LABEL_GAP_PX);
    expect(placeLabel(placed, 100 + LABEL_NEAR_PX + 40, 60, true)).toBe(LABEL_START_PX);
  });

  it('unstacked: every label starts at the inset, near or not', () => {
    const placed: PlacedLabel[] = [];
    expect(placeLabel(placed, 100, 80, false)).toBe(LABEL_START_PX);
    expect(placeLabel(placed, 101, 60, false)).toBe(LABEL_START_PX);
    expect(placed).toEqual([
      { y: 100, start: LABEL_START_PX, end: LABEL_START_PX + 80 },
      { y: 101, start: LABEL_START_PX, end: LABEL_START_PX + 60 },
    ]);
  });
});

describe('the key by the entry label', () => {
  const key = { w: 80, h: 42 };
  const at = { row: 120, start: 8, apart: 35 };
  const stop = { y: 155, start: 8, end: 218 };
  const target = { y: 85, start: 8, end: 218 };
  const plot = { top: 0, bottom: 250, end: 313 };

  it('sits under the entry label, or above it when a label is under it', () => {
    expect(placeKey([], at, key, plot)).toEqual({ x: 8, y: 155 });
    expect(placeKey([stop], at, key, plot)).toEqual({ x: 8, y: 85 });
  });

  it('with a stop under and a target above: past the stop, beside it in a short plot, past the target in a narrow one', () => {
    expect(placeKey([stop, target], at, key, plot)).toEqual({ x: 8, y: 189 });
    expect(placeKey([stop, target], at, key, { ...plot, bottom: 200 })).toEqual({ x: 226, y: 155 });
    expect(placeKey([stop, target], at, key, { ...plot, bottom: 200, end: 300 })).toEqual({ x: 8, y: 51 });
  });
});
