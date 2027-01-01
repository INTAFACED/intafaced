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
const words = (list: string): string => list.split(' ').join('|');
const TEENS =
    'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen',
  TENS = 'twenty thirty forty fifty sixty seventy eighty ninety',
  /** Behind a number one letter says it too: "7d", "1w". */
  UNIT = 'days?|d|weeks?|wks?|w|fortnights?|months?|mths?|mos?',
  LASTS: Record<string, number> = { d: 1, w: 7, f: 14, m: 30 },
  /** "7 to 14 days" is no number. */
  COUNTED = `(?<!\\d\\s*(?:[-–—]|to|or)\\s*)(?:(\\d{1,3}|an?|${words(TEENS)}|(?:${words(TENS)})(?:[\\s-](?:${words(TEENS)}))?)[\\s-]*)?(${UNIT})\\b`,
  FIRST = `(?:(?:and|with|plus|including|incl\\.?)\\s+)?(?:the\\s+|an?\\s+(?!(?:${UNIT})\\b))?(first\\s+)?`,
  FREE_OF = '(?:free(?:\\s+(?:trial|of\\s+charge))?|trial(?:\\s+period)?)',
  /** It ends there, or a mark follows: "10 days free diving" gives nothing away. */
  FREE = new RegExp(
    `(?:^|[\\s,;:(+&–—-]+)(?:${FIRST}(?:free\\s+(?=[\\w\\s-]*\\btrial\\b)(?![\\w\\s-]*\\bfree\\b))?${COUNTED}[\\s-]*(?:(?:are|is|for)\\s+)?${FREE_OF}|(?:and\\s+|with\\s+)?(?:an?\\s+)?${FREE_OF}(?:\\s*:)?\\s+(?:(?:for|of|period)\\s+)?${FIRST}${COUNTED})(?=\\s*(?:$|[,;:).!–—]|then\\b)|\\s+-)\\s*\\)?(?:\\s*,?\\s*then\\b)?`,
    'iu',
  ),
  TIME = `(?:\\b(?:${UNIT.replace('|d|', '|').replace('|w|', '|')})|\\d\\s*[dwm])\\b`,
  /** Nobody pays it: "ad-free" is something else. */
  GIVEN = '(?<![\\p{L}\\d]-)\\bfree\\b',
  /** Something about free time that can't be read. */
  UNCLEAR = new RegExp(
    `${GIVEN}\\s+trial\\b|${TIME}[\\s-]+trial\\b|\\btrial(?:\\s+period)?(?=\\s*(?:$|[,;:).!–—]|(?:for|of)\\s))|${TIME}[^,;]*${GIVEN}|${GIVEN}[^,;]*${TIME}`,
    'iu',
  );

function numberOf(said: string): number {
  if (/^\d/.test(said)) return Number(said);
  if (/^an?$/.test(said)) return 1;
  const [first = '', second] = said.split(/[\s-]+/),
    tens = TENS.split(' ').indexOf(first);
  return tens === -1 ? TEENS.split(' ').indexOf(first) : (tens + 2) * 10 + (second === undefined ? 0 : TEENS.split(' ').indexOf(second));
}
function daysIn(found: RegExpExecArray): number | null {
  const [, first, count, unit, firstToo, countToo, unitToo] = found,
    many = (count ?? countToo)?.toLowerCase(),
    each = LASTS[(unit ?? unitToo ?? '').slice(0, 1).toLowerCase()];
  if (each === undefined) return null;
  const times = many === undefined ? ((first ?? firstToo) ? 1 : 0) : numberOf(many);
  return times > 0 ? times * each : null;
}
const HOW_LONG = 'How long is the free trial? Add it at the end, like “7 days free”.';
/** `read` says what the rest of the line sells, and for how much. */
export function freeSaid(line: string, read: (rest: string) => Said): FreeSaid {
  const found = FREE.exec(line),
    days = found === null ? null : daysIn(found);
  if (found === null || days === null) {
    const said = read(line);
    return {
      ...said,
      freeDays: 0,
      no: said.no ?? (said.every !== null && UNCLEAR.test(said.title) ? HOW_LONG : null),
    };
  }
  const rest = `${line.slice(0, found.index)}${line.slice(found.index + found[0].length)}`.replace(/^[\s,;:–—-]+/u, ''),
    said = read(rest);
  // Which price is meant comes first. Until then nothing about it is wrong.
  if (said.amount === null) return { ...said, freeDays: 0 };
  if (said.every === null) return { ...said, freeDays: 0, no: said.no ?? 'A free trial needs a monthly or weekly price.' };
  // Said a second time, and nobody knows which of the two is meant.
  if (UNCLEAR.test(said.title)) return { ...said, freeDays: 0, no: said.no ?? HOW_LONG };
  return days > MOST ? { ...said, freeDays: 0, no: said.no ?? `A free trial can last up to ${MOST} days.` } : { ...said, freeDays: days };
}
