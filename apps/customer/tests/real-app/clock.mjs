// The one way a journey reads time. A journey compares only a period that has closed: a one-second past instant, a
// one-minute candle whose minute has ended, a UTC day by its start. Every second, minute or day boundary is worked here,
// never by hand in a journey (garden/no-hand-clock refuses one, and a candle read with a clock value before `closedMinute`).

export const SECOND = 1_000;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const ms = (at) => (at instanceof Date ? at.getTime() : at);

/** The start of the UTC second `at` (ms or Date) falls in, in ms. */
export const secondStart = (at) => Math.floor(ms(at) / SECOND) * SECOND;

/** The start of the UTC minute `at` (ms or Date) falls in, in ms. */
export const minuteStart = (at) => Math.floor(ms(at) / MINUTE) * MINUTE;

/** The start of the UTC day `at` (ms or Date) falls in, in ms. */
export const dayStart = (at) => Math.floor(ms(at) / DAY) * DAY;

/** The UTC second `at` (ms or Date) falls in, as `YYYY-MM-DDTHH:MM:SS` (a datetime-local input's value with step=1). */
export const utcSecondOf = (at) => new Date(secondStart(at)).toISOString().slice(0, 19);

/** The UTC minute `at` (ms or Date) falls in, as `YYYY-MM-DDTHH:MM` (a datetime-local input's value). */
export const utcMinuteOf = (at) => new Date(minuteStart(at)).toISOString().slice(0, 16);

/** Time for a write stamped in a second's last moment to clear clock alignment (`LEDGER_CLOCK_SKEW_BOUND_MS`) and be in the past. */
const SECOND_SETTLE = 2_000;

/**
 * Waits until the second `at` falls in has closed and `settleMs` more has elapsed, and returns that second's start.
 * A past-instant run reads at `start + SECOND`, which is after everything booked in that second and already safely in the
 * past for both the browser clock and Postgres `clock_timestamp()`.
 */
export async function closedSecond(page, at = new Date(), settleMs = SECOND_SETTLE) {
  const start = secondStart(at);
  await waitOut(page, start + SECOND + settleMs - Date.now());
  return start;
}

/** Time for a fill stamped in a minute's last moment to be stored and counted in its candle. */
const SETTLE = 5_000;

/**
 * Waits until the minute `at` falls in has closed and its fills are in, and returns that minute's start. An open candle's
 * close moves with every trade, so the screen's read of it and a hand count's read a moment later need not agree; once
 * the minute has closed, both read the same final close (J-portfolio-04 #3, J-portfolio-05 #1).
 */
export async function closedMinute(page, at) {
  const start = minuteStart(at);
  await waitOut(page, start + MINUTE + SETTLE - Date.now());
  return start;
}

/** Time for the stack to be in the new UTC day once the old one has ended. */
const DAY_SETTLE = 5_000;

/**
 * How long to wait so that the next `need` ms all fall in one UTC day: 0 when the day `at` falls in has at least `need`
 * left, else until the next day has begun. A step whose alerts are one per UTC day (a daily control's period) and that
 * expects a repeat run to land on the same alert waits this out first, or a run either side of midnight opens a second
 * alert for the new day (J-ops-console-07 #10 on main, run 46083906028: #9 at 23:58:37Z, its repeat after 00:00Z).
 */
export function dayTurnWait(at, need) {
  const left = dayStart(at) + DAY - ms(at);
  return left >= need ? 0 : left + DAY_SETTLE;
}

/**
 * Waits on `page` until the next `need` ms all fall in one UTC day, gives `step` (the journey's `test`) `timeout` ms on top of that wait, and returns the ms
 * waited. The clock is read once for both: read a second time it can stand on the other side of the boundary, and then the step sleeps in a time that has
 * no room for it (J-ops-console-07 #9 on main, run 53056554921, begun at 23:39:59Z with a need of 20 minutes). Take the founder sessions again after
 * it: the pool renews an aged one. A UTC day ending has no event to await: the wall clock is the event, as for `closedMinute`.
 */
export function clearOfDayTurn(step, page, { need, timeout }) {
  const wait = dayTurnWait(Date.now(), need);
  step.setTimeout(timeout + wait);
  return waitOut(page, wait);
}

/** Waits `wait` ms on `page` (a second, minute, day or week turn's wait), and returns it. */
async function waitOut(page, wait) {
  // oxlint-disable-next-line garden/no-wait-for-timeout -- a wall-clock boundary closing has no event to await: the wall clock is the event
  if (wait > 0) await page.waitForTimeout(wait);
  return wait;
}
