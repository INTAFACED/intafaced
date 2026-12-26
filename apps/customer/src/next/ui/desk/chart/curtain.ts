/** Where the minutes stand that nobody has shown yet: a curtain behind the last candle, wide enough for a question. The chart leaves this room free. */
const BEFORE = 45,
  WIDEST = 40;
export const curtainOf = (chart: number): number =>
  Math.round(Math.min(chart * 0.62, Math.max(336, Math.min(560, chart * 0.36), Math.min(760, chart * 0.3))));
/** How wide a minute is beside it: what led here fills the rest of the chart. */
export const minuteOf = (room: number): number => Math.max(4, Math.min(WIDEST, room / BEFORE));
