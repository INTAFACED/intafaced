export const CADENCES = ['daily', 'weekly', 'monthly'] as const;
export type Cadence = (typeof CADENCES)[number];

export const MAX_CATCH_UP_PER_PASS = 12;

export function occurrenceStart(startsAt: Date, cadence: Cadence, occurrence: number): Date {
  if (!Number.isInteger(occurrence) || occurrence < 0) {
    throw new RangeError(`Occurrence must be a non-negative integer, got ${occurrence}`);
  }

  const DAY_MS = 24 * 60 * 60 * 1000;

  switch (cadence) {
    case 'daily':
      return new Date(startsAt.getTime() + occurrence * DAY_MS);
    case 'weekly':
      return new Date(startsAt.getTime() + occurrence * 7 * DAY_MS);
    case 'monthly': {
      const year = startsAt.getUTCFullYear();
      const month = startsAt.getUTCMonth() + occurrence;
      const day = startsAt.getUTCDate();
      const targetYear = year + Math.floor(month / 12);
      const targetMonth = ((month % 12) + 12) % 12;
      const daysInMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
      return new Date(
        Date.UTC(
          targetYear,
          targetMonth,
          Math.min(day, daysInMonth),
          startsAt.getUTCHours(),
          startsAt.getUTCMinutes(),
          startsAt.getUTCSeconds(),
          startsAt.getUTCMilliseconds(),
        ),
      );
    }
  }
}

export function dueOccurrence(startsAt: Date, cadence: Cadence, now: Date): number | null {
  if (now.getTime() < startsAt.getTime()) return null;

  const DAY_MS = 24 * 60 * 60 * 1000;
  const elapsed = now.getTime() - startsAt.getTime();

  if (cadence === 'daily') return Math.floor(elapsed / DAY_MS);
  if (cadence === 'weekly') return Math.floor(elapsed / (7 * DAY_MS));

  let n = (now.getUTCFullYear() - startsAt.getUTCFullYear()) * 12 + (now.getUTCMonth() - startsAt.getUTCMonth());
  if (n < 0) n = 0;
  while (n > 0 && occurrenceStart(startsAt, cadence, n).getTime() > now.getTime()) n--;
  while (occurrenceStart(startsAt, cadence, n + 1).getTime() <= now.getTime()) n++;
  return n;
}

export function lastOccurrenceBefore(startsAt: Date, cadence: Cadence, endsAt: Date | null): number | null {
  if (!endsAt) return null;
  if (endsAt.getTime() <= startsAt.getTime()) return null;
  const n = dueOccurrence(startsAt, cadence, new Date(endsAt.getTime() - 1));
  return n;
}

export interface DuePlan {
  readonly occurrences: readonly number[];
  readonly nextRunAt: Date;
  readonly completed: boolean;
}

export function planDue(input: {
  startsAt: Date;
  cadence: Cadence;
  endsAt: Date | null;
  lastFired: number | null;
  now: Date;
  maxCatchUp?: number;
}): DuePlan {
  const { startsAt, cadence, endsAt, lastFired, now } = input;
  const maxCatchUp = input.maxCatchUp ?? MAX_CATCH_UP_PER_PASS;

  if (endsAt !== null && endsAt.getTime() <= startsAt.getTime()) {
    return { occurrences: [], nextRunAt: new Date(endsAt.getTime()), completed: true };
  }

  const windowEnd = lastOccurrenceBefore(startsAt, cadence, endsAt);
  const due = dueOccurrence(startsAt, cadence, now);

  if (due === null) {
    return { occurrences: [], nextRunAt: occurrenceStart(startsAt, cadence, 0), completed: false };
  }

  const ceiling = windowEnd === null ? due : Math.min(due, windowEnd);
  const from = lastFired === null ? 0 : lastFired + 1;

  if (from > ceiling) {
    const completed = windowEnd !== null && from > windowEnd;
    return {
      occurrences: [],
      nextRunAt: occurrenceStart(startsAt, cadence, completed ? ceiling : from),
      completed,
    };
  }

  const upTo = Math.min(ceiling, from + maxCatchUp - 1);
  const occurrences: number[] = [];
  for (let n = from; n <= upTo; n++) occurrences.push(n);

  const nextIndex = upTo + 1;
  const completed = windowEnd !== null && nextIndex > windowEnd;

  return {
    occurrences,
    nextRunAt: occurrenceStart(startsAt, cadence, completed ? upTo : nextIndex),
    completed,
  };
}
