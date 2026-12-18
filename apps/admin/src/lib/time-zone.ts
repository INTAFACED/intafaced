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

export function zonedInputToIso(value: string, timeZone: string, occurrence: 'earlier' | 'later' = 'earlier'): string | null {
  const m = INPUT.exec(value);
  if (!m) return null;
  const wanted: Wall = { year: +m[1]!, month: +m[2]!, day: +m[3]!, hour: +m[4]!, minute: +m[5]! };
  try {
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

export function zonedWindowToIso(start: string, end: string, timeZone: string): { startsAt: string | null; endsAt: string | null } {
  const startsAt = zonedInputToIso(start, timeZone);
  const first = zonedInputToIso(end, timeZone);
  const second = zonedInputToIso(end, timeZone, 'later');
  const after = (iso: string | null) => startsAt !== null && iso !== null && Date.parse(iso) > Date.parse(startsAt);
  return { startsAt, endsAt: !after(first) && after(second) ? second : first };
}

export function isoToZonedInput(iso: string, timeZone: string): string {
  const w = wallClock(Date.parse(iso), timeZone);
  return `${w.year}-${two(w.month)}-${two(w.day)}T${two(w.hour)}:${two(w.minute)}`;
}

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
