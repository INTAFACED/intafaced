// The exit lines' labels: stacked (the chart look's default), a label near an earlier one is set after it on its row;
// unstacked, every label starts at the inset.
import { describe, expect, it } from 'vitest';
import { LABEL_GAP_PX, LABEL_NEAR_PX, LABEL_START_PX, placeLabel, type PlacedLabel } from './label-rows';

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
