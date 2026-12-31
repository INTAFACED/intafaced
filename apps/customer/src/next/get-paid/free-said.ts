/**
 * The free days in what somebody sells: "Trading group 50 a month, 7 days free". They are taken out of the line and really given. Left standing in its name,
 * they would be a promise to strangers that nobody keeps.
 */
import type { Said } from './sell-said.ts';

export interface FreeSaid extends Said {
  readonly freeDays: number;
}
/** The service gives no more. */
const MOST = 90;
const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 },
  UNIT = { d: 1, w: 7, m: 30 } as const,
  FIRST = '(?:(?:and|with|plus|including|incl\\.?)\\s+)?(?:(?:the|an?)\\s+)?(first\\s+)?',
  LONG = '(?:(\\d{1,3}|an?|one|two|three|four)[\\s-]*)?(d|w|m)(?:ays?|eeks?|onths?)',
  /** It ends there, or a mark follows: "10 days free diving" gives nothing away. */
  FREE = new RegExp(
    `(?:^|[\\s,;:(+&–—-]+)(?:${FIRST}${LONG}[\\s-]*(?:(?:are|is|for)\\s+)?(?:free(?:\\s+trial)?|trial)|(?:and\\s+|with\\s+)?free\\s+(?:for\\s+)?${FIRST}${LONG})(?=\\s*(?:$|[,;:).!–—]|then\\b))\\s*\\)?(?:\\s*,?\\s*then\\b)?`,
    'iu',
  ),
  /** Something about free time that can't be read. */
  UNCLEAR = /\bfree\s+trial\b|\b(?:days?|weeks?|months?)\b[^,;]*\bfree\b|\bfree\b[^,;]*\b(?:days?|weeks?|months?)\b/iu;

function daysIn(found: RegExpExecArray): number | null {
  const [, first, count, unit, firstToo, countToo, unitToo] = found,
    many = count ?? countToo,
    each = (unit ?? unitToo)?.toLowerCase();
  if (each !== 'd' && each !== 'w' && each !== 'm') return null;
  const times = many === undefined ? ((first ?? firstToo) ? 1 : null) : (COUNT[many.toLowerCase()] ?? Number(many));
  return times === null || times === 0 ? null : times * UNIT[each];
}
/** `read` says what the rest of the line sells, and for how much. */
export function freeSaid(line: string, read: (rest: string) => Said): FreeSaid {
  const found = FREE.exec(line),
    days = found === null ? null : daysIn(found);
  if (found === null || days === null) {
    const said = read(line);
    return {
      ...said,
      freeDays: 0,
      no:
        said.no ??
        (said.every !== null && UNCLEAR.test(said.title) ? 'How long is it free? Write it at the end, like “7 days free”.' : null),
    };
  }
  const rest = `${line.slice(0, found.index)}${line.slice(found.index + found[0].length)}`.replace(/^[\s,;:–—-]+/u, ''),
    said = read(rest);
  // Which price is meant comes first. Until then nothing about it is wrong.
  if (said.amount === null) return { ...said, freeDays: 0 };
  if (said.every === null) return { ...said, freeDays: 0, no: said.no ?? 'Free days need a price by the month or by the week.' };
  return days > MOST ? { ...said, freeDays: 0, no: said.no ?? `At most ${MOST} days can be free.` } : { ...said, freeDays: days };
}
