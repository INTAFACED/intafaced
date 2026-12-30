import type { Problem } from '@intafaced/strategy-lab-contract';

/**
 * Words of the reader that are long enough for a slip of the finger to leave only one of them possible. Numbers are not in here: "right" is one
 * letter away from "eight". `test/unit/spelling.test.ts` holds this list against what the reader knows.
 */
const LONG = new Set(
  `above below under crosses cross-over breaks touches reaches rises falls drops climbs jumps closes returns higher lower greater highest lowest
   average averages moving simple exponential relative strength index volume price prices close closing opening bollinger middle upper bottom
   signal oversold overbought golden death candle candles chart timeframe daily hourly weekly minute minutes hours month months percent
   dollars money account equity capital balance invest position trade trades short profit target maximum entry previous yesterday
   whenever while happens crossed closed return break climb opposite reverse straight consecutive green bullish bearish everything after`.split(
    /\s+/,
  ),
);
/** Short ones, only for a doubled letter too many or two neighbours swapped: "stopp", "wehn". */
const SHORT = 'when sell stop with long loss from then hold high open cover more than'.split(' ');
/** Coins whose names nobody writes by accident. */
const COINS = 'bitcoin ethereum solana dogecoin litecoin cardano avalanche chainlink polkadot arbitrum uniswap hyperliquid bittensor'.split(
  ' ',
);
/** Words as good as those above, with a meaning of their own. They are never "put right" into another. */
const REAL =
  'other there three these those their where which power prize every never ever clone lover trading traded first right thirty thirst mouth honey smart start shore shirt trial raise raises fails calls again about along among lose losing hour days week weeks bars line lines band bands order orders market markets charts profits dollar bitcoins yesterdays rices'.split(
    ' ',
  );
const KNOWN = new Set([...LONG, ...SHORT, ...COINS, ...REAL]);

/** How a word was missed. The first are the likeliest: a letter doubled or not, or two neighbours swapped. Null: not by one slip. */
function slipOf(typed: string, word: string): 0 | 1 | 2 | null {
  if (typed === word || Math.abs(typed.length - word.length) > 1) return null;
  let from = 0;
  while (from < typed.length && typed[from] === word[from]) from += 1;
  if (typed.length !== word.length) {
    const [long, short] = typed.length > word.length ? [typed, word] : [word, typed];
    if (long.slice(from + 1) !== short.slice(from)) return null;
    return long[from] === long[from - 1] ? 0 : 1;
  }
  if (typed[from] === word[from + 1] && typed[from + 1] === word[from] && typed.slice(from + 2) === word.slice(from + 2)) return 0;
  return typed.slice(from + 1) === word.slice(from + 1) ? 2 : null;
}
/** Every word this can have been, by the likeliest slip only. In short words one letter makes another word, as "sell" and "well". */
function meantBy(typed: string): readonly string[] {
  const found: [string[], string[], string[]] = [[], [], []];
  for (const word of [...LONG, ...COINS]) {
    const slip = word.length < 5 || typed.length < 4 ? null : slipOf(typed, word);
    if (slip !== null && (slip < 2 || typed.length >= 5)) found[slip].push(word);
  }
  for (const word of SHORT) if (slipOf(typed, word) === 0) found[0].push(word);
  return [...new Set(found.find((words) => words.length > 0) ?? [])];
}

/** The text with every slip put right that can only have been one word, and a note for each. */
export function spelled(text: string, listed: readonly string[]): { readonly text: string; readonly notes: Problem[] } {
  const coins = new Set(listed.map((name) => name.toLowerCase()));
  const notes: Problem[] = [];
  const lines = text.split('\n').map((raw, i) =>
    // "By BTC when ..."
    raw
      .replace(/^\s*by(?= [a-z]+ (?:when|if|on|at|once)\b)/i, (typed) => {
        notes.push({ line: i + 1, text: typed.trim(), why: `"${typed.trim()}" was read as "buy"` });
        return 'buy';
      })
      .replace(/(?<![\w$'’-])[a-z]{3,}(?![\w'’-])/gi, (typed) => {
        const small = typed.toLowerCase();
        if (KNOWN.has(small) || coins.has(small)) return typed;
        const meant = meantBy(small);
        const [only] = meant;
        if (only === undefined || meant.length > 1) return typed;
        notes.push({ line: i + 1, text: typed, why: `"${typed}" was read as "${only}"` });
        return only;
      }),
  );
  return { text: lines.join('\n'), notes };
}
