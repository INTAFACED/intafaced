const THIN = /[.,:;'’|·\s()iljt1fI]/;
const FAT = /[mwMW@%◇]/;
const FIGURE = /[0-9]/;
const emOf = (c: string) => (FIGURE.test(c) ? 0.64 : THIN.test(c) ? 0.36 : FAT.test(c) ? 0.95 : 0.64);
export const widthOf = (words: string, px: number) => [...words].reduce((sum, c) => sum + emOf(c), 0) * px;

export const BIG_FROM_PX = 280;
const GAP = 6;
const TAG = 10;
const TICK_UNDER_PX = 180;

export type DepthColumns = { total: boolean; tick: boolean; unit: boolean; template: string | undefined };
type Longest = { price: string; mine: readonly string[] | null; size: string; total: string | null };
type Heads = { price: string; mine: string; size: string; sizeUnit: string; total: string };

export function fitColumns(width: number, rem: number, longest: Longest, heads: Heads): DepthColumns {
  if (width === 0) return { total: longest.total !== null, tick: false, unit: true, template: undefined };
  const px = rem * (width >= (BIG_FROM_PX * rem) / 16 ? 0.75 : 0.6875);
  const small = rem * 0.625;
  const need = (words: string, head: string, extra = 0) => Math.max(widthOf(words, px) + extra, widthOf(head, small)) + GAP;
  const price = need(longest.price, heads.price);
  const mine = longest.mine === null ? null : Math.max(need('', heads.mine), ...longest.mine.map((one) => need(one, '', TAG)));
  const total = longest.total === null ? null : need(longest.total, heads.total);
  const tries = [
    { total: true, tick: false, unit: true },
    { total: true, tick: false, unit: false },
    { total: false, tick: false, unit: true },
    { total: false, tick: false, unit: false },
    { total: false, tick: true, unit: true },
    { total: false, tick: true, unit: false },
  ].map((one) => ({ ...one, total: one.total && total !== null, tick: one.tick && mine !== null }));
  const partsOf = (one: (typeof tries)[number]) => [
    price,
    ...(mine === null || one.tick ? [] : [mine]),
    need(longest.size, one.unit ? heads.sizeUnit : heads.size),
    ...(one.total && total !== null ? [total] : []),
  ];
  const fits = (one: (typeof tries)[number]) => partsOf(one).reduce((sum, part) => sum + part, 0) <= width;
  const compact = width < (TICK_UNDER_PX * rem) / 16 && mine !== null;
  const picked = tries.find((one) => (!compact || one.tick) && fits(one)) ?? tries.at(-1)!;
  return {
    ...picked,
    template: partsOf(picked)
      .map((part) => `minmax(0, ${Math.round(part)}fr)`)
      .join(' '),
  };
}

export const longestOf = (words: Iterable<string>) => {
  let longest = '';
  for (const one of words) if (one.length > longest.length) longest = one;
  return longest;
};

export type MiddleFit = 'whole' | 'short' | 'two lines';
export function fitMiddle(width: number, rem: number, words: { last: string; spread: string; short: string }): MiddleFit {
  if (width === 0) return 'whole';
  const last = widthOf(words.last, rem * 0.8125);
  const beside = (spread: string) => last + rem / 2 + widthOf(spread, rem * 0.6875) <= width;
  return beside(words.spread) ? 'whole' : beside(words.short) ? 'short' : 'two lines';
}

export const fitsLine = (width: number, rem: number, words: string) => width === 0 || widthOf(words, rem * 0.6875) <= width;
