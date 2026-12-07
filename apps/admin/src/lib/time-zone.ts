/**
 * Times in a founder's own time zone (their console preference), for the few places where a founder types or reads a wall
 * clock: an announcement's window. The console's other times stay UTC (`as-of.ts`), so two founders read the same words.
 *
 * Built from `Intl.DateTimeFormat#formatToParts` with fixed English month names and a 24-hour clock, so the server render
 * and the browser agree.
 *
 *   zonedInputToIso('2026-10-24T12:00', 'Europe/Berlin') → '2026-10-24T10:00:00.000Z'
 *   isoToZonedInput('2026-10-24T10:00:00.000Z', 'Europe/Berlin') → '2026-10-24T12:00'
 *   formatInZone('2026-10-24T10:00:00.000Z', 'Europe/Berlin') → '24 Oct 2026, 12:00 (Europe/Berlin)'
 *
 * A typed value that names no instant (30 February, 24:00, a time a clock change skips) is null, never a nearby instant.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

type Wall = { year: number; month: number; day: number; hour: number; minute: number };

function wallClock(ms: number, timeZone: string): Wall {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}

const asUtc = (w: Wall) => Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
const DAY = 86_400_000;
const two = (n: number) => String(n).padStart(2, '0');

/**
 * A `datetime-local` value read in `timeZone`, as an ISO instant; null when it is not one. A wall clock an autumn clock
 * change repeats names two instants: `'earlier'` (the default, as Temporal's "compatible") reads the first, `'later'`
 * the second.
 */
export function zonedInputToIso(value: string, timeZone: string, occurrence: 'earlier' | 'later' = 'earlier'): string | null {
  const m = INPUT.exec(value);
  if (!m) return null;
  const wanted: Wall = { year: +m[1]!, month: +m[2]!, day: +m[3]!, hour: +m[4]!, minute: +m[5]! };
  try {
    // Every instant that reads back as the wall clock typed lies within a day of it read as UTC, at one of the zone's
    // offsets on either side; 30 February, 24:00 or a time a clock change skips reads back as none of them.
    const guess = asUtc(wanted);
    if (!Number.isFinite(guess)) return null;
    const offsets = new Set([DAY, -DAY].map((d) => asUtc(wallClock(guess + d, timeZone)) - (guess + d)));
    const found = [...offsets]
      .map((offset) => guess - offset)
      .filter((ms) => {
        const back = wallClock(ms, timeZone);
        return (Object.keys(wanted) as (keyof Wall)[]).every((k) => back[k] === wanted[k]);
      })
      .sort((a, b) => a - b);
    const ms = occurrence === 'earlier' ? found[0] : found[found.length - 1];
    return ms === undefined ? null : new Date(ms).toISOString();
  } catch {
    return null;
  }
}

/**
 * A window's start and end typed in `timeZone`. The start reads as its first occurrence; the end too, unless only its
 * second comes after the start: so "01:30 to 01:30" in the hour an autumn clock change repeats is the hour between the
 * two, as the announcement form's default "this minute, for an hour" means.
 */
export function zonedWindowToIso(start: string, end: string, timeZone: string): { startsAt: string | null; endsAt: string | null } {
  const startsAt = zonedInputToIso(start, timeZone);
  const first = zonedInputToIso(end, timeZone);
  const second = zonedInputToIso(end, timeZone, 'later');
  const after = (iso: string | null) => startsAt !== null && iso !== null && Date.parse(iso) > Date.parse(startsAt);
  return { startsAt, endsAt: !after(first) && after(second) ? second : first };
}

/** An instant as a `datetime-local` value in `timeZone`. */
export function isoToZonedInput(iso: string, timeZone: string): string {
  const w = wallClock(Date.parse(iso), timeZone);
  return `${w.year}-${two(w.month)}-${two(w.day)}T${two(w.hour)}:${two(w.minute)}`;
}

/** An instant as words in `timeZone`, naming the zone; "unknown time" when it is not one. */
export function formatInZone(iso: string | null | undefined, timeZone: string): string {
  const ms = typeof iso === 'string' ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return 'unknown time';
  try {
    const w = wallClock(ms, timeZone);
    return `${w.day} ${MONTHS[w.month - 1]} ${w.year}, ${two(w.hour)}:${two(w.minute)} (${timeZone})`;
  } catch {
    return 'unknown time';
  }
}
