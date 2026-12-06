import { describe, expect, it } from 'vitest';
import { SCALE_DRAGS, untilOnScale } from './chart-scale.mjs';

// J-derivatives-32 #7 on run 47626498819: the short's chart opened on one flat bar at 99.90, and dragging its axis took
// 104.18 in only on the twelfth drag; the helper then refused without reading the scale again, and its failure picture
// shows 104.18 on the scale (95.50 to 106.00). The scale below replays that: each drag widens it about its middle.
function replay({ lo, hi, factor }) {
  let scale = { lo, hi };
  let widened = 0;
  return {
    read: async () => scale,
    widen: async () => {
      widened++;
      const mid = (scale.lo + scale.hi) / 2;
      const half = ((scale.hi - scale.lo) / 2) * factor;
      scale = { lo: mid - half, hi: mid + half };
    },
    widened: () => widened,
  };
}

describe('untilOnScale', () => {
  it('drags nothing when the price is already on the scale', async () => {
    const chart = replay({ lo: 95, hi: 106, factor: 1.5 });
    await untilOnScale(chart.read, chart.widen, '104.18');
    expect(chart.widened()).toBe(0);
  });

  it('takes the price in when the last allowed drag brings it on', async () => {
    // 99.86 to 99.94 widened by 1.5 a drag: 104.18 is outside after 11 drags and inside after the 12th.
    const chart = replay({ lo: 99.86, hi: 99.94, factor: 1.5 });
    const scale = await untilOnScale(chart.read, chart.widen, '104.18', { drags: 12 });
    expect(chart.widened()).toBe(12);
    expect(scale.hi).toBeGreaterThanOrEqual(104.18);
  });

  it('keeps the price an inset inside both edges', async () => {
    const chart = replay({ lo: 99, hi: 105, factor: 1.5 });
    const scale = await untilOnScale(chart.read, chart.widen, '104.18', { inset: 0.25 });
    expect(104.18).toBeLessThanOrEqual(scale.hi - (scale.hi - scale.lo) * 0.25);
  });

  it('refuses naming the scale when every drag leaves the price off it', async () => {
    const chart = replay({ lo: 99, hi: 100, factor: 1 });
    await expect(untilOnScale(chart.read, chart.widen, '104.18')).rejects.toThrow(
      "the chart's price scale (99 to 100) did not take in 104.18 within 0 of its edges",
    );
    expect(chart.widened()).toBe(SCALE_DRAGS);
  });
});
