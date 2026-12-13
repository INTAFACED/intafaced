export type BubbleSide = 'below' | 'end';
export type BubbleSpan = { left: number; right: number };
export type BubblePlacement = { side: BubbleSide; nudgePx: number };

export const SCREEN_EDGE_GAP_PX = 8;

export function placeBubble(side: BubbleSide, screenWidth: number, landsAt: (side: BubbleSide) => BubbleSpan): BubblePlacement {
  const min = SCREEN_EDGE_GAP_PX;
  const max = screenWidth - SCREEN_EDGE_GAP_PX;
  const fits = (span: BubbleSpan) => span.left >= min && span.right <= max;
  const placed: BubbleSide = side === 'end' && !fits(landsAt('end')) ? 'below' : side;
  const span = landsAt(placed);
  const nudgePx = span.left < min ? min - span.left : span.right > max ? max - span.right : 0;
  return { side: placed, nudgePx: Math.round(nudgePx) };
}
