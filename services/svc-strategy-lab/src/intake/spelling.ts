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
   trailing breakout breakdown stochastic supertrend histogram resistance support trigger dropped dropping falling rising jumped bounces bounced
   session range between before until twice double buying selling bought shorting holding every monday tuesday wednesday thursday friday
   saturday sunday weekend evening morning market strategy trading minus leverage doubles makes candlestick breaks breaking crossing touched
   closed opens opened wait waiting another percentage unless whenever while happens crossed closed return break climb opposite reverse straight consecutive green bullish bearish everything after`.split(
    /\s+/,
  ),
);
/** Short ones, only for a doubled letter too many or two neighbours swapped: "stopp", "wehn". */
const SHORT =
  'when sell stop with long loss from then hold high open cover more than exit days week drop fall down goes line test band rise gain that this once daily back most last cash want'.split(
    ' ',
  );
/** Coins whose names nobody writes by accident. */
const COINS = 'bitcoin ethereum solana dogecoin litecoin cardano avalanche chainlink polkadot arbitrum uniswap hyperliquid bittensor'.split(
  ' ',
);
/** Coins somebody types in three or four letters. Only two neighbours swapped are put right here: "BCT" is BTC, and "BTH" could be two. */
const TICKERS = 'btc eth sol xrp bnb ltc bch doge avax sui trx'.split(' ');
/** Words as good as those above, with a meaning of their own. They are never "put right" into another. */
const REAL =
  `other there three these those their where which power prize every never ever clone lover trading traded first right thirty thirst mouth honey smart
   start shore shirt trial raise raises fails calls again about along among lose losing hour days week weeks bars line lines band bands order orders
   market markets charts profits dollar bitcoins yesterdays rices abode alter anther apposite apter aster awhile balanced balancer balls bband beak
   belling beverage bleak blow blower boarish bollingers bower bread breakouts bream breeks brought busing calling candler candlesticks cantle capita
   capitol cart caudle cession chant char chard chare charm charr chary chat chert chimb chose clime clomb closet clove cloying cower creak crises
   cropped cropping dairy daisy dally dandle dearth deaths depth diddle dimple doable doily doubled doublet doubly dower dripped dripping droop drooping
   dropper droppings dropsy dross dullish dumped dumps emery evert failing fatling fiddle filling flower form fought freak fridays fullish gaily garget
   gelling gentry glower grade grange grater gree greed greeny greet greeter gulden handle happen hart heath hither hoars hodl hodling hort houri indef
   infest ingest invent invert irade jakes jump jumper jumpy leveraged levrage lien limb loner loser loses loving lowery make maker mange marked marker
   meddle mins minuet minuten molding mondays monkey mopey mosey moth moths mourning mouths mower muddle mumps nearish neath opener orange ought overage
   overbold parget percentages percents percept pervious pice piddle pimple positions positron precious preen priced pricey prick pride prime prince
   propped propping prosit pumped pumps rafter rage railing rance ranee rang ranger ranges rangy reached revere reverie revers reverso rice riddle riding
   rigger rimple risen riser risking risks rower runless sample saturdays sentry sessions shirting shoat shoot shooting shoring shorts shorty shot shout
   signals simile simplex simply sinus slower snort sort sought sower sport sporting stochastics stoop strengths sundae sundays sundry sunless supper
   swelling tailing takes targe targets telling thursdays timeframes tirade tower trace tracing trad trader traders trapes trave treater treen trialing
   tuesdays twine upped valance veery very volumes volute wailing wednesdays whale wherever whine white whiting whole wile wimple wreak writing xunder
   crossover`.split(/\s+/);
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
  for (const word of TICKERS) if (typed !== 'teh' && typed.length === word.length && slipOf(typed, word) === 0) found[0].push(word);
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
        // A coin the exchange does not have is nobody's slip.
        if (TICKERS.includes(only) && !coins.has(only)) return typed;
        const right = TICKERS.includes(only) ? only.toUpperCase() : only;
        notes.push({ line: i + 1, text: typed, why: `"${typed}" was read as "${right}"` });
        return right;
      }),
  );
  return { text: lines.join('\n'), notes };
}
