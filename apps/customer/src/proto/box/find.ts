export const EXACT = 0;
export const BEGUN = 1;
export const INSIDE = 2;
const SECOND_WORD = 3;
const GAPPED_FROM_START = 4;
const GAPPED = 5;

export type Match = { points: number; how: number };

export const isGapped = ({ how }: Match) => how >= GAPPED_FROM_START;
export const isScattered = ({ how }: Match) => how === GAPPED;

const strip = (text: string) =>
  text
    .replace(/[\p{S}\p{Cf}]/gu, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[-\s]+/g, ' ')
    .trimStart();

const kept = new Map<string, string>();
export function plain(text: string): string {
  let out = kept.get(text);
  if (out === undefined) {
    if (kept.size > 20_000) kept.clear();
    kept.set(text, (out = strip(text)));
  }
  return out;
}

const NAME_START = 4;
const WORD_START = 3;
const MID_WORD = 2;
const JOINED = 2;
const AFTER_GAP = 1;
const WHOLE_WORD = 0.5;
const WHOLE_NAME = 0.25;
const PER_LETTER = 1.5;
const lettersIn = (text: string) => text.replaceAll(' ', '').length;
const enough = (text: string) => PER_LETTER * (lettersIn(text) - 2) + 4;
const joined = (letters: number) => NAME_START + JOINED * (letters - 1);

function hasLetters(hay: string, typed: string): boolean {
  let at = -1;
  for (const letter of typed) {
    if (letter === ' ') continue;
    at = hay.indexOf(letter, at + 1);
    if (at < 0) return false;
  }
  return true;
}

function pointsIn(hay: string, typed: string, { fromStart = false, spaceCost = 0 } = {}): number {
  if (!hasLetters(hay, typed)) return 0;
  const text = typed.trimEnd();
  const ended = text !== typed;
  const lastSpace = hay.lastIndexOf(' ');
  const known: (number | undefined)[] = [];
  const best = (ti: number, last: number): number => {
    if (ti === text.length) return ended && lastSpace > last ? (hay[last + 1] === ' ' ? JOINED : AFTER_GAP) - spaceCost : 0;
    const key = ti * (hay.length + 1) + last + 1;
    const before = known[key];
    if (before !== undefined) return before;
    let points = -Infinity;
    if (text[ti] === ' ' && lastSpace <= last) points = best(ti + 1, last);
    else
      for (let i = hay.indexOf(text[ti]!, last + 1); i >= 0; i = hay.indexOf(text[ti]!, i + 1)) {
        if (fromStart && ti === 0 && i > 0) break;
        const begins = i === 0 || hay[i - 1] === ' ';
        const first = i === 0 ? NAME_START : begins ? WORD_START : MID_WORD;
        const later = i === last + 1 || begins ? JOINED : AFTER_GAP;
        const lostToSpace = ended && ti === text.length - 1 && lastSpace <= i;
        points = Math.max(points, (lostToSpace ? 0 : ti === 0 ? first : later) - (text[ti] === ' ' ? spaceCost : 0) + best(ti + 1, i));
      }
    known[key] = points;
    return points;
  };
  const points = Math.max(0, best(0, -1));
  const letters = lettersIn(text);
  const whole = points > 0 && letters > 2 && ` ${hay} `.includes(` ${text} `);
  return whole ? Math.max(points, joined(letters) + WHOLE_WORD) : points;
}

const reaches = (hay: string, text: string, fromStart = false) => pointsIn(hay, text, { fromStart, spaceCost: PER_LETTER }) >= enough(text);

const namesKept = new Map<string, readonly string[]>();
function namesOf(first: string, other: string): readonly string[] {
  if (!other || other === first) return [first];
  const key = `${first}\n${other}`;
  let names = namesKept.get(key);
  if (!names) {
    if (namesKept.size > 20_000) namesKept.clear();
    namesKept.set(key, (names = [first, other, `${first} ${other}`, `${other} ${first}`]));
  }
  return names;
}

export function findMatch(typed: string, name: string, second?: string): Match | null {
  const text = plain(typed);
  const tight = text.replaceAll(' ', '');
  if (!tight) return null;
  const first = plain(name);
  const other = second === undefined ? '' : plain(second);
  const names = namesOf(first, other);
  if (!names.some((hay) => hasLetters(hay, text))) return null;
  if (!names.some((hay) => reaches(hay, text))) return null;
  const points = Math.max(pointsIn(first, text), other ? pointsIn(other, text) : 0);
  const words = first.includes(' ') ? text.trimEnd() : tight;
  const begins = words.includes(' ') ? names : names.map((x) => x.replaceAll(' ', ''));
  if (begins.includes(words)) return { points: points + WHOLE_NAME, how: EXACT };
  if (begins.some((x) => x.startsWith(words))) return { points, how: BEGUN };
  if (names.some((hay) => hay.includes(words))) return { points, how: INSIDE };
  return { points, how: names.some((hay) => reaches(hay, text, true)) ? GAPPED_FROM_START : GAPPED };
}

export const bestMatch = (typed: string, ...names: string[]): Match | null =>
  names.reduce<Match | null>((best, name) => {
    const match = findMatch(typed, name);
    return match && (!best || match.points > best.points) ? match : best;
  }, null);

export function pageMatch(typed: string, title: string, also: string): Match | null {
  const byTitle = findMatch(typed, title);
  if (byTitle) return byTitle;
  const byWord = bestMatch(typed, ...also.split(' '));
  return byWord && { points: pointsIn(plain(title), plain(typed)), how: byWord.how <= BEGUN ? SECOND_WORD : GAPPED };
}
