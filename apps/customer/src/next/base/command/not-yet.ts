/**
 * What traders ask for and INTAFACED doesn't have. It is said plainly, with what there is instead. When one of these is built its line goes, and the words
 * lead to the thing itself. `lines`: whole lines to go on with. `like`: words that find what is nearest.
 */
export interface NotYet {
  /** Under it stands what is nearest. */
  readonly title: string;
  readonly lines: readonly string[];
  readonly like: string;
  /** An order that would go out in pieces: there is one for that where `over-time.ts` can make it. */
  readonly pieces?: boolean;
}
const ALL: readonly (readonly [RegExp, string, readonly string[], string])[] = [
  [/\b(?:vwap order|iceberg|hidden order|algo order)\b/, 'No hidden order here', ['scale into {coin} 3 orders'], 'depth trade flow'],
  [
    /^(?!(?:charts?|desk|more|orders?|stops?|alerts?|layout|pay|card|size|sort|column|view) )(?:(?:buy|sell|trade|open|\w{2,6}) )?(?:(?:call|put) )?options?$|\b(?:straddle|strangle|covered calls?)\b/,
    'No options here',
    ['long {coin} '],
    'markets technicals',
  ],
  [
    /\b(?:news|headlines|cpi|fomc)\b|\b(?:economic|macro|earnings|events?) calendar\b|\bearnings (?:dates?|season)\b/,
    'No news here yet',
    [],
    'markets pulse technicals alert',
  ],
  [
    /\bnew(?:est|ly)? (?:listings?|listed|coins?|tokens?|markets?)\b|\bjust listed\b/,
    'No list of new coins yet',
    [],
    'scanner scan movers',
  ],
  [/\bheat ?map\b|\bliquidation map\b/, 'No heat map here', [], 'volume by price depth'],
];
/** An order that goes out in pieces exists on our own exchange alone (`over-time.ts`). Elsewhere this is said. */
export const NOT_OVER_TIME: NotYet = {
  title: 'No order that works by itself over time here',
  lines: ['scale into {coin} 3 orders'],
  like: 'depth trade flow',
};
export function notYet(text: string): NotYet | null {
  const t = text.trim().toLowerCase();
  if (t.length < 4) return null;
  const hit = ALL.find(([re]) => re.test(t));
  return hit ? { title: hit[1], lines: hit[2], like: hit[3], ...(hit[2].some((l) => l.startsWith('scale ')) && { pieces: true }) } : null;
}
