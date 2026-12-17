/**
 * The box's venue server spends at most a minute's Hyperliquid weight (packages/venue-hyperliquid/src/budget.ts): past it, a
 * read is refused and the refusal names the seconds left. One desk open spends about 600 of the 1,050, so on the live test
 * network a desk opened within a minute of the last one, and the orders sent from it, have their reads refused.
 */
export const WEIGHT_WINDOW_MS = 61_000;
const WEIGHT_SPENT = /venue weight is spent for (\d+) s more/;

/** How long a refused journey read waits before it asks again; null when the answer is not a spent minute's refusal. */
export function weightWaitMs(status, body) {
  if (status !== 422 || body?.refusal?.code !== 'venue_down') return null;
  const m = WEIGHT_SPENT.exec(String(body.refusal.detail ?? ''));
  const ms = m ? Number(m[1]) * 1_000 : null;
  return ms !== null && ms <= WEIGHT_WINDOW_MS ? ms + 1_000 : null;
}

/**
 * How long to poll the venue's own record for a change. Live, the read may wait out a refusal (`weightWaitMs`) before it
 * answers, so a poll shorter than that ends on the figure read before the change, as if the venue had never made it.
 */
export const confirmWithin = (kind, ms) => (kind === 'hl-testnet' ? WEIGHT_WINDOW_MS + 1_000 + ms : ms);

/** Live only: `closed` marks when a desk closed, and `ready` waits (`windowPassed(since)`) until its reads have left the window. */
export function deskPace(kind, { now, windowPassed }) {
  let lastClosed = null;
  return {
    closed: () => {
      if (kind === 'hl-testnet') lastClosed = now();
    },
    ready: async () => {
      if (lastClosed !== null) await windowPassed(lastClosed);
    },
  };
}
