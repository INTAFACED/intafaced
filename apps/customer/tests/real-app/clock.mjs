// The one way a journey reads time. A journey compares only a period that has closed: a one-minute candle whose minute
// has ended, a UTC day by its start. Every minute or day boundary is worked here, never by hand in a journey
// (garden/no-hand-clock refuses one, and a candle read with a clock value before `closedMinute`).

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const ms = (at) => (at instanceof Date ? at.getTime() : at);

/** The start of the UTC minute `at` (ms or Date) falls in, in ms. */
export const minuteStart = (at) => Math.floor(ms(at) / MINUTE) * MINUTE;

/** The start of the UTC hour `at` (ms or Date) falls in, in ms. */
export const hourStart = (at) => Math.floor(ms(at) / HOUR) * HOUR;

/** The start of the UTC day `at` (ms or Date) falls in, in ms. */
export const dayStart = (at) => Math.floor(ms(at) / DAY) * DAY;

/** The UTC day `at` (ms or Date) falls in, as `YYYY-MM-DD` (a date input's value, a period's key). */
export const utcDay = (at) => new Date(ms(at)).toISOString().slice(0, 10);

/** The UTC minute `at` (ms or Date) falls in, as `YYYY-MM-DDTHH:MM` (a datetime-local input's value). */
export const utcMinuteOf = (at) => new Date(minuteStart(at)).toISOString().slice(0, 16);

/** A "date and time" field's value for `at` in this machine's own time zone, to the minute, as a person types it. */
export function localMinuteField(at) {
  const d = new Date(ms(at));
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
  const left = start + MINUTE + SETTLE - Date.now();
  // oxlint-disable-next-line garden/no-wait-for-timeout -- a minute closing has no event to await: the wall clock is the event
  if (left > 0) await page.waitForTimeout(left);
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
 * Waits `dayTurnWait(Date.now(), need)` on `page`, so the next `need` ms fall in one UTC day; returns the ms waited. Raise
 * the step's timeout by `dayTurnWait` first, and take the founder sessions again after it (the pool renews an aged one).
 * A UTC day ending has no event to await: the wall clock is the event, as for `closedMinute`.
 */
export const clearOfDayTurn = (page, need) => waitOut(page, dayTurnWait(Date.now(), need));

/** Waits `wait` ms on `page` (a day or week turn's wait), and returns it. */
async function waitOut(page, wait) {
  if (wait > 0) await page.waitForTimeout(wait);
  return wait;
}

/** The start of the UTC week `at` (ms or Date) falls in, 00:00 UTC on its Monday, in ms. */
export const weekStart = (at) => {
  const day = dayStart(at);
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
};

/**
 * How long to wait so that the next `need` ms all fall in one UTC week (Monday 00:00 UTC to the next): 0 when the week
 * `at` falls in has at least `need` left, else until the next week has begun. A file whose steps count one week (a weekly
 * target's offer) waits this out before its first step, or a run either side of Monday 00:00 UTC rolls the week under it
 * (J-wallet-26 #4 on run 46321534426 attempt 2: its offer, made on Sunday, gone once the week rolled at 00:00Z Monday).
 */
export function weekTurnWait(at, need) {
  const left = weekStart(at) + 7 * DAY - ms(at);
  return left >= need ? 0 : left + DAY_SETTLE;
}

/** Waits `weekTurnWait(Date.now(), need)` on `page`; returns the ms waited. Raise the step's timeout by it first. */
export const clearOfWeekTurn = (page, need) => waitOut(page, weekTurnWait(Date.now(), need));

/**
 * How far apart two points of a repeating cycle `period` long are, the short way round: a countdown read just after a
 * candle closes shows the old candle's last second (1) while the clock already counts the new one's whole length
 * (299.5 of 300), and they are a second and a half apart, not 298.5 (J-charts-desk-25 #3).
 */
export function cycleGap(a, b, period) {
  const gap = (((a - b) % period) + period) % period;
  return Math.min(gap, period - gap);
}

export const shownDay = (page, iso) =>
  page.evaluate((at) => {
    const parts = (when) =>
      Object.fromEntries(
        new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric' })
          .formatToParts(when)
          .map((x) => [x.type, x.value]),
      );
    const p = parts(Date.parse(at));
    return `${p.day} ${p.month}${p.year === parts(Date.now()).year ? '' : ` ${p.year}`}`;
  }, iso);

export const shownStamp = (page, iso, { zone = 'device', seconds = false } = {}) =>
  page.evaluate(
    ([at, zone, seconds]) => {
      const timeZone = zone === 'UTC' ? 'UTC' : zone === 'UTC+8' ? 'Etc/GMT-8' : undefined;
      const parts = (when) =>
        Object.fromEntries(
          new Intl.DateTimeFormat('en', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
            timeZone,
          })
            .formatToParts(when)
            .map((x) => [x.type, x.value]),
        );
      const p = parts(Date.parse(at));
      const now = Date.now();
      const key = (q) => `${q.year}|${q.month}|${q.day}`;
      const clock = `${p.hour}:${p.minute}${seconds ? `:${p.second}` : ''}`;
      const day =
        key(p) === key(parts(now))
          ? 'Today'
          : key(p) === key(parts(now - 86_400_000))
            ? 'Yesterday'
            : `${p.day} ${p.month}${p.year === parts(now).year ? '' : ` ${p.year}`}`;
      return `${day}, ${clock}${zone === 'device' ? '' : ` ${zone}`}`;
    },
    [typeof iso === 'number' ? new Date(iso).toISOString() : iso, zone, seconds],
  );
