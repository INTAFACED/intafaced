/**
 * What traders ask for and INTAFACED doesn't have. It is said plainly, with what there is instead. When one of these is built its line goes, and the words
 * lead to the thing itself. `lines`: whole lines to go on with. `like`: words that find what is nearest.
 */
export interface NotYet {
  /** Under it stands what is nearest. */
  readonly title: string;
  readonly lines: readonly string[];
  readonly like: string;
}
const ALL: readonly (readonly [RegExp, string, readonly string[], string])[] = [
  [
    /^(?!what|how|why)(?!.*\b(?:days?|weeks?|months?|pnl|results?|volume)\b).*\btrail(?:ing)?\b/,
    'No stop that follows the price yet',
    ['stop to entry', 'stop on everything 5%'],
    'alert risk',
  ],
  [
    /\b(?:twap|vwap order|iceberg|hidden order|algo order|split (?:my |an? |the )?(?:big |large )?order|work (?:an? |the |my )?order)\b/,
    'No order that works by itself over time yet',
    ['scale into {coin} 3 orders'],
    'depth trade flow',
  ],
  [
    /\b(?:alert|alarm|notify me|ping me|wake me|(?:tell me|let me know) (?:when|once|if|as soon as))\b.*\b(?:rsi|macd|ema|sma|vwap|bollinger|funding|oi|open interest|volume|trend ?line)\b/,
    'Alerts follow prices here, not indicators yet',
    ['alert {coin} '],
    'scanner technicals',
  ],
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
export function notYet(text: string): NotYet | null {
  const t = text.trim().toLowerCase();
  if (t.length < 4) return null;
  const hit = ALL.find(([re]) => re.test(t));
  return hit ? { title: hit[1], lines: hit[2], like: hit[3] } : null;
}
