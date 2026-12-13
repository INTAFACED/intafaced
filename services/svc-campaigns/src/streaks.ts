const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

const formats = new Map<string, Intl.DateTimeFormat>();
const formatFor = (timeZone: string) => {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
    formats.set(timeZone, f);
  }
  return f;
};

function dayNumberAt(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    formatFor(timeZone)
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / DAY_MS;
}

const dayOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / DAY_MS;

function zoneMidnight(day: string, timeZone: string): Date {
  const target = dayNumber(day);
  let lo = target * DAY_MS - 15 * 3_600_000;
  let hi = target * DAY_MS + 15 * 3_600_000;
  while (hi - lo > MINUTE_MS) {
    const mid = lo + Math.floor((hi - lo) / 2 / MINUTE_MS) * MINUTE_MS;
    if (dayNumberAt(new Date(mid), timeZone) >= target) hi = mid;
    else lo = mid;
  }
  return new Date(hi);
}

export interface Streak {
  days: number;
  best: number;
  lastRun: number;
  lastDay: string | null;
  resetsAt: Date | null;
}

export const NO_STREAK: Streak = { days: 0, best: 0, lastRun: 0, lastDay: null, resetsAt: null };

export function streakOf(times: readonly Date[], timeZone: string, now: Date): Streak {
  const days = [...new Set(times.map((t) => dayNumberAt(t, timeZone)))].sort((a, b) => a - b);
  if (days.length === 0) return NO_STREAK;
  let best = 1;
  let run = 1;
  for (let i = 1; i < days.length; i += 1) {
    run = days[i]! === days[i - 1]! + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  const last = days[days.length - 1]!;
  const alive = last >= dayNumberAt(now, timeZone) - 1;
  return {
    days: alive ? run : 0,
    best,
    lastRun: run,
    lastDay: dayOf(last),
    resetsAt: alive ? zoneMidnight(dayOf(last + 2), timeZone) : null,
  };
}
