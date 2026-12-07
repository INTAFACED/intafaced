// Bringing a price onto a chart's price scale by widening the scale, as a person drags its axis.

/**
 * How many drags of the axis may widen the scale. A market that has traded at one price has a flat bar and a scale a few
 * ticks wide, so a stop several dollars away takes a dozen drags or more (J-derivatives-32 #7, run 47626498819).
 */
export const SCALE_DRAGS = 20;

/**
 * Reads the scale (`read()` answers `{ lo, hi }`) and widens it (`widen()`) until `price` sits `inset` of the scale's height
 * inside both edges; refuses once `drags` widenings have left it outside. The scale is read after every widening,
 * the last one too: a price the last drag brought on is on.
 */
export async function untilOnScale(read, widen, price, { inset = 0, drags = SCALE_DRAGS } = {}) {
  const on = ({ lo, hi }) => {
    const margin = (hi - lo) * inset;
    return Number(price) >= lo + margin && Number(price) <= hi - margin;
  };
  let scale = await read();
  for (let drag = 0; !on(scale); drag++) {
    if (drag === drags) {
      throw new Error(`the chart's price scale (${scale.lo} to ${scale.hi}) did not take in ${price} within ${inset} of its edges`);
    }
    await widen(scale);
    scale = await read();
  }
  return scale;
}
