export const EXACT = 0;
export const PREFIX = 1;
const FIRM = 2;
export const SECOND_WORD = 3;
const GAPPED_FROM_START = 4;
const TWO_LETTERS_INSIDE = 5;
const GAPPED = 6;
const GAPPED_SECOND_WORD = 7;

export const isGapped = (tier: number) => tier === GAPPED_FROM_START || tier >= GAPPED;
export const isScattered = (tier: number) => tier >= GAPPED;
export const isFirm = (tier: number) => tier <= SECOND_WORD;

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

function inOrder(hay: string, typed: string, oneWord: boolean, fromStart = false): boolean {
  const text = typed.trimEnd();
  const needsPair = oneWord && text !== typed && text.length > 1;
  const tried = new Set<string>();
  const step = (ti: number, last: number, anchored: boolean, pair: boolean): boolean => {
    if (ti === text.length) return anchored && (pair || !needsPair);
    const key = `${ti},${last},${anchored},${pair}`;
    if (tried.has(key)) return false;
    tried.add(key);
    if (oneWord && text[ti] === ' ' && step(ti + 1, last, anchored, pair)) return true;
    for (let i = hay.indexOf(text[ti]!, last + 1); i >= 0; i = hay.indexOf(text[ti]!, i + 1)) {
      if (fromStart && ti === 0 && i > 0) break;
      const next = ti > 0 && i === last + 1;
      const start = i === 0 || hay[i - 1] === ' ';
      if (ti > 0 && !next && !start && hay.slice(last + 1, i).split(' ').length > 2) break;
      if (step(ti + 1, i, anchored || next || start, pair || next)) return true;
    }
    return false;
  };
  return step(0, -1, false, false);
}

function hasLetters(hay: string, typed: string): boolean {
  let at = -1;
  for (const letter of typed) {
    if (letter === ' ') continue;
    at = hay.indexOf(letter, at + 1);
    if (at < 0) return false;
  }
  return true;
}

export function findTier(typed: string, name: string, second?: string): number | null {
  const text = plain(typed);
  const tight = text.replaceAll(' ', '');
  if (!tight) return null;
  const first = plain(name);
  const other = second === undefined ? '' : plain(second);
  const whole = other ? [`${first} ${other}`, `${other} ${first}`] : [first];
  const oneWord = !first.includes(' ');
  if (!whole.some((hay) => hasLetters(hay, text) && inOrder(hay, text, oneWord))) return null;
  const names = [...(other ? [first, other] : []), ...whole];
  const words = oneWord ? tight : text.trimEnd();
  const begins = words.includes(' ') ? names : names.map((x) => x.replaceAll(' ', ''));
  if (begins.includes(words)) return EXACT;
  if (begins.some((x) => x.startsWith(words))) return PREFIX;
  if (whole.some((hay) => hay.includes(words))) return words.length === 2 ? TWO_LETTERS_INSIDE : FIRM;
  return whole.some((hay) => inOrder(hay, text, oneWord, true)) ? GAPPED_FROM_START : GAPPED;
}

export const bestTier = (typed: string, ...names: string[]): number | null =>
  names.reduce<number | null>((best, name) => {
    const tier = findTier(typed, name);
    return tier === null ? best : best === null ? tier : Math.min(best, tier);
  }, null);

export function pageTier(typed: string, title: string, also: string): number | null {
  const byTitle = findTier(typed, title);
  if (byTitle !== null) return byTitle;
  const byWord = bestTier(typed, ...also.split(' '));
  return byWord === null ? null : byWord <= PREFIX ? SECOND_WORD : GAPPED_SECOND_WORD;
}
