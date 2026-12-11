// What a failed try of a venue step can leave resting, cleared before the next try or step.

/**
 * Cancels every order of the person's that still rests on one market, so a step starts from nothing resting. A step
 * that places a resting order cancels it in the app at its end; when that try fails between placing and cancelling, the
 * order stays on the venue and every later try and step on the same account counts it as its own (J-cex-spot-03 #6 to
 * #9, run 47741018397: #6's first try stopped after its post-only buy rested, so sim-174 stayed open through #9).
 * `read()` lists the open orders on the market; `cancel(orders)` cancels them on the venue and says whether the venue
 * took every one. Returns the orders it found, so the step can say what an earlier try left; refuses when any of them
 * still rests after the cancel.
 */
export async function cancelLeftovers({ read, cancel }) {
  const left = await read();
  if (left.length === 0) return [];
  const accepted = await cancel(left);
  const still = await read();
  if (!accepted || still.length > 0) {
    throw new Error(
      `an earlier try left ${left.length} order(s) resting and ${still.length} still rest after the cancel: ` +
        still.map((o) => o.venueClientOrderId).join(', '),
    );
  }
  return left;
}
