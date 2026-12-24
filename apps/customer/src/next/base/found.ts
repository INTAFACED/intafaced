/** Finds a place in a long list by what somebody types: with or without accents, by another name ("Holland"), or by a later word. */
const ALSO: Record<string, string> = {
  GB: 'uk great britain england scotland wales',
  US: 'usa america',
  NL: 'holland',
  AE: 'uae emirates',
  TR: 'turkey',
  CD: 'congo kinshasa',
  CG: 'congo brazzaville',
  CZ: 'czech republic',
  CI: 'ivory coast',
  MM: 'burma',
  SZ: 'swaziland',
  TL: 'east timor',
};
const plain = (x: string): string =>
  x
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '')
    .toLowerCase()
    .trim();
/** What starts with the word stands before what only holds it. `of` says the two letters and the name of each. */
export function found<T>(list: readonly T[], typed: string, of: (x: T) => readonly [code: string, name: string]): readonly T[] {
  const q = plain(typed);
  if (!q) return list;
  const rank = (x: T): number => {
    const [code, name] = of(x),
      w = plain(name),
      also = ALSO[code] ?? '';
    return also.split(' ').includes(q) ? -1 : w.startsWith(q) ? 0 : ` ${w} ${also}`.includes(` ${q}`) ? 1 : w.includes(q) ? 2 : 3;
  };
  return list
    .map((x) => [rank(x), x] as const)
    .filter(([r]) => r < 3)
    .sort((a, b) => a[0] - b[0])
    .map(([, x]) => x);
}
