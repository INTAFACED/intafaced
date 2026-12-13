// Catches: an InfoTip bubble running off a phone screen and scrolling the page sideways; the Money browser checks open the tip only at 1440 px.
import { describe, expect, it } from 'vitest';
import { placeBubble, SCREEN_EDGE_GAP_PX, type BubbleSide } from './bubble-placement.js';

const PHONE = 390;
const BUBBLE = 275;
const landing = (endLeft: number, belowLeft: number) => (side: BubbleSide) => {
  const left = side === 'end' ? endLeft : belowLeft;
  return { left, right: left + BUBBLE };
};

describe('placeBubble on a 390 px phone', () => {
  it('opens an end bubble that would run past the screen edge below, nudged inside the screen', () => {
    expect(placeBubble('end', PHONE, landing(186, 200))).toEqual({ side: 'below', nudgePx: PHONE - SCREEN_EDGE_GAP_PX - 200 - BUBBLE });
  });

  it('nudges a below bubble back from the end edge and from the start edge', () => {
    expect(placeBubble('below', PHONE, landing(0, 226))).toEqual({ side: 'below', nudgePx: PHONE - SCREEN_EDGE_GAP_PX - 226 - BUBBLE });
    expect(placeBubble('below', PHONE, landing(0, -111))).toEqual({ side: 'below', nudgePx: SCREEN_EDGE_GAP_PX + 111 });
  });

  it('opens an end bubble past the start edge, as in right-to-left, below', () => {
    expect(placeBubble('end', PHONE, landing(-71, 60))).toEqual({ side: 'below', nudgePx: 0 });
  });

  it('leaves a bubble that fits where its side puts it', () => {
    expect(placeBubble('end', 1440, landing(40, 60))).toEqual({ side: 'end', nudgePx: 0 });
    expect(placeBubble('below', PHONE, landing(0, 60))).toEqual({ side: 'below', nudgePx: 0 });
  });
});
