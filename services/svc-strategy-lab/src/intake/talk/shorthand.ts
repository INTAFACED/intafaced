import { formatAmount, parseAmount } from '@intafaced/money-math';

/** What people leave out because the words around it say it: the percent behind a number, whose close it is, what "the middle" is the middle of. */

const NUMBER = '\\d+(?:\\.\\d+)?';
/** Where a number ends that has no unit of its own. */
const ENDS =
  '(?= (?:[.,;|)/]|and|or|then|but|with|stop|stop loss|take profit|take|target|cut|cover|both|all in|on|using|use|risk|each|per|every)(?: |$)|$)';
const STOP =
  '(?:stop loss|stopped out|stop|stops|cut it|cut my loss|cut loss|cut losses|cut|bail out|bail|max loss|loss)(?: (?:me out|out|it))?';
const TAKE = '(?:take profit|take profits|target profit|profit target|target|take it|take|profit)';
const BARE = new RegExp(`\\b(${STOP}|${TAKE})((?: (?:is|at|of|=|:|by|on|around|about))*) (${NUMBER})${ENDS}`, 'g');
const AHEAD = '(?: (?:at|around|about|of|=|:|is))*';

/** Whether a price is named anywhere, so that a number beside a stop could be one too. */
function namesLevel(s: string): boolean {
  const LEVEL = new RegExp(
    `(?<!(?:${STOP}|${TAKE})${AHEAD} )\\b(?:at|above|below|under|over|beneath|breaks|hits|reaches|touches|crosses|buy|sell|short|long|cover|exit|enter|entry|to|than|>|<|>=|<=)(?: the)? (${NUMBER})( usd)?(?= (?:[.,;|)]|and|or|then|with|stop|take|target|buy|sell|short|long|go|cover|i|we|on|when|if|utc)(?: |$)|$)`,
    'g',
  );
  for (const found of s.matchAll(LEVEL)) {
    if (s.startsWith(' utc', found.index + found[0].length)) continue;
    // "RSI below 30" is no price, and neither is "above 70" after it.
    const before = s.slice(0, found.index);
    const line = Math.max(
      ...['rsi', 'adx', 'stoch', 'cci', 'mfi', 'macd', 'histogram', 'score', 'williams', 'roc', 'k line', 'd line'].map((w) =>
        before.lastIndexOf(w),
      ),
    );
    const price = Math.max(...['price', 'close ', 'closes', ' usd'].map((w) => before.lastIndexOf(w)));
    const isOrder = /^(?:buy|sell|short|long|cover|exit|enter|entry)/.test(found[0]);
    if (found[2] !== undefined && !/^(?:buy|short|long|to|than|sell)/.test(found[0])) return true;
    if (found[2] !== undefined) continue;
    if (isOrder || line < 0 || price > line) return true;
  }
  return /\b(?:stop loss|stop|stops|take profit|target)(?: (?:at|is|=|:|below|under|above))* \d[\d.]* usd\b/.test(s);
}

/**
 * "Stop at 3 and take 4", "up 3% or down 2": whoever names no price means percent. Every such number is read the same way or
 * none is, wherever it stands, and what is made of it is said.
 */
export function inPercent(text: string, note: (words: string) => void): string {
  let s = text;
  // One end of the exit has the percent, and the other goes without.
  const WAY = '(?:up|down|plus|minus|higher|lower)(?: by)?';
  s = s
    .replace(new RegExp(`\\b(${WAY} ${NUMBER} % (?:or|and|/) (?:(?:it is|is|if|when|at) )*${WAY}) (${NUMBER})${ENDS}`, 'g'), '$1 $2 %')
    .replace(new RegExp(`\\b(${WAY}) (${NUMBER}) ((?:or|and|/) (?:(?:it is|is|if|when|at) )*${WAY} ${NUMBER} %)`, 'g'), '$1 $2 % $3');
  // "Sell when it's up 3, stop 4": beside a stop in percent, or one that becomes it.
  s = s.replace(
    new RegExp(
      `\\b((?:sell|exit|out|cover|get out|close)(?: it)? (?:when|if|once|after|at) (?:(?:it|i|im|we|price|the price|is|am|are|it is) )*(?:up|down)(?: by)?) (${NUMBER})(?= (?:[.,;|)]|or|stop)(?: |$)|$)`,
      'g',
    ),
    '$1 $2 %',
  );
  const found = [...s.matchAll(BARE)];
  if (found.length === 0) return s;
  const numbers = found.map(([, name = '', , n = '']) => ({ isStop: new RegExp(`^${STOP}$`).test(name), n: Number(n) }));
  const hasPercent = new RegExp(`(?:${STOP}|${TAKE}|up|plus|makes|higher|gains)${AHEAD}(?: (?:it is|by))? ${NUMBER} %`).test(s);
  if (numbers.some(({ isStop, n }) => n === 0 || n > (isStop ? 50 : 100)) || namesLevel(s)) return s;
  // "Stop 0.2" alone can be the price of a small coin.
  if (!hasPercent && numbers.every(({ n }) => n < 1)) return s;
  return s.replace(BARE, (...[, name = '', mid = '', n = '']: string[]) => {
    note(`"${name[0]?.toUpperCase() ?? ''}${name.slice(1)}${mid.replace(/ [=:]/g, '')} ${n}" is read as ${n}%, because you name no price.`);
    return `${name}${mid} ${n} %`;
  });
}

const CITY = {
  ny: '(?:new york(?: city)?|nyc|ny|wall street|wallstreet|nyse|nasdaq|(?:the )?us|usa|american?)',
  london: '(?:london|lse|uk)',
} as const;
const MARKET = '(?:(?: (?:stock|cash|equity|equities|trading|regular))*(?: (?:market|markets|exchange|session|trading|hours|day))?)';
const OPEN = '(?:opening bell|opening|opens|open)';
const CLOSE = '(?:closing bell|closing|closes|close)';
const BELL = '(?= (?:[.,;|)]|and|or|then|buy|sell|go|long|short|enter|exit|close|cover|with|stop|on|every|each|take|when|if)(?: |$)|$)';

/** "At the open of New York", "when the US market opens", and the close that goes with it. */
export function atTheBell(text: string, note: (words: string) => void): string {
  let s = text;
  for (const city of ['ny', 'london'] as const)
    for (const [bell, word] of [
      ['open', OPEN],
      ['close', CLOSE],
    ] as const)
      s = s
        .replace(
          new RegExp(`\\b(?:when |at |on )?(?:the )?${word} (?:of|in) (?:the )?${CITY[city]}${MARKET}${BELL}`, 'g'),
          `at ${city}_${bell}`,
        )
        .replace(new RegExp(`\\b(?:when |at |on |once )?(?:the )?${CITY[city]}${MARKET} ${word}${BELL}`, 'g'), `at ${city}_${bell}`);
  // "Buy at the New York open and sell at the close" is the close of that market.
  const [, city] = /\bat (ny|london)_open\b/.exec(s) ?? [];
  if (city !== undefined && !/\b(?:ny|london)_close\b/.test(s))
    s = s.replace(
      new RegExp(`\\b(sell|exit|out|close|cover|get out|sell it|close it|exit it|flat|be out) (?:at|on|by) (?:the )?${CLOSE}${BELL}`, 'g'),
      (_, order: string) => {
        note(`"${order[0]?.toUpperCase() ?? ''}${order.slice(1)} at the close" is read as the close of that same stock market.`);
        return `${order} at ${city}_close`;
      },
    );
  return s;
}

/** "Volume is twice the usual and price is going up": on one candle, that is a green one. */
export function withVolume(text: string, note: (words: string) => void): string {
  const UP =
    '(?:is |goes |going )?(?:(going up|rising|climbing|up|increasing|moving up)|(going down|falling|dropping|down|decreasing|moving down))';
  const say = (up: string | undefined): string => {
    note(
      `"Price is ${up === undefined ? 'going down' : 'going up'}" beside the volume is read as a candle that closes ${up === undefined ? 'lower' : 'higher'} than it opened.`,
    );
    return up === undefined ? 'the candle is red' : 'the candle is green';
  };
  return text
    .replace(
      new RegExp(
        `(\\bvolume [^.;|,]*?) (?:and|while|with|as|when) (?:the )?price ${UP}(?= (?:[.,;|)]|buy|sell|go|short|long|then)(?: |$)|$)`,
        'g',
      ),
      (_, volume: string, up?: string) => `${volume} and ${say(up)}`,
    )
    .replace(
      new RegExp(`\\b(?:the )?price ${UP} (?:and|while|with|as|on) (?=(?:the |a )?volume )`, 'g'),
      (_, up?: string) => `${say(up)} and `,
    );
}

/** "Buy at the lower Bollinger band, sell in the middle". */
export const inTheMiddle = (s: string): string =>
  /\b(?:bollinger|bb|band)\b/.test(s)
    ? s.replace(
        /\b(?:in|at|on|to|near|hits|reaches|touches) the middle(?: (?:one|line|(?:of|in) (?:the |it|them)?(?:bollinger )?(?:bands?)?))?(?= (?:[.,;|)]|and|or|then|with|stop)(?: |$)|$)/g,
        'at the middle bollinger band',
      )
    : s;

/** "200 dollars each time" says how much, and begins no rule as "each time it drops 5%" does. */
export const MONEY_EACH_TIME =
  /((?:\$ ?\d[\d.,]*k?|\d[\d.,]*k? ?(?:\$|usdc?|usdt|dollars?|bucks|percent|%)|\bmoney|\baccount|\bcash|\bcapital|\bequity|\bbalance|\bportfolio)(?: (?:of|my|the|worth|in|it|on|trade|account|money|cash|capital|size|please|say|equity|balance|portfolio|for)){0,4} )(?:each|every|any) ?time(?=\s*(?:[.,;:!?|)\n]|$|and\b|with\b|stop\b|sl\b|tp\b|take\b|then\b|please\b|max\b))/gi;

const SETTING_WORD =
  /^(?:with|a|use|using|risk|risking|only|and|stop|loss|sl|size|max|on|at|is|per|trade|of|my|money|account|cash|usd|dollars|percent|each|time|\$|%|,|\$?\d[\d.]*[%$]?),?$/i;
/** "Stop 3%: buy ...", "With 200 dollars per trade: buy ...": a setting put first is a sentence of its own. */
export function settingFirst(s: string): string {
  const colon = s.search(/:\s/);
  // Word by word and never by one long pattern: that one could be made to try for minutes.
  if (colon < 1 || colon > 120) return s;
  const words = s.slice(0, colon).trim().split(/\s+/);
  const isSetting = words.length >= 2 && words.length <= 14 && words.every((w) => SETTING_WORD.test(w)) && /\d/.test(s.slice(0, colon));
  return isSetting ? `${words.join(' ')} . ${s.slice(colon + 1).trimStart()}` : s;
}

/** The same thing in words that both readers know. */
export const sameThing = (s: string): string =>
  s
    // "10bp stop, 20 bps take": a hundredth of a percent each.
    .replace(/(?<![\w.])(\d{1,5}(?:\.\d{1,4})?) ?(?:bps?|basis points?)\b/gi, (_, n: string) => `${formatAmount(parseAmount(n) / 100n)}%`)
    // "4% take" beside a "2% stop".
    .replace(/(\d ?%) take(?=\s*(?:[.,;)\n]|$|and\b|stop\b|sl\b))/gi, '$1 take profit')
    // "Target 15% annualized volatility" is no profit to take.
    .replace(/\btarget(?:ing|s)? (?=\d+(?:\.\d+)? ?% (?:\w+ ){0,2}vol(?:atility)?\b)/gi, 'aim for ')
    // "Swing trade ATOM daily: buy when ...": the candles, and no heading.
    .replace(
      /^(\s*(?!(?:buy|sell|short|long|when|if)\b)[\w$/\uE000-]+(?:[ \t]+(?!(?:buy|sell|short|long|when|if)\b)[\w$/\uE000-]+){0,3})[ \t]+(daily|hourly) ?:(?=\s)/i,
      '$1 $2 chart:',
    );

/** "Only trade when the ADX is above 25. Buy ETH when ...": what is said first holds for the way in that follows. */
export const filterLast = (s: string): string =>
  s.replace(
    /^((?:[^.|]*\d[^.|]* [.] )?)(?:i )?(?:only |just )?(?:(?:trade|enter|buy) )?(?:only )?(when|if|while) ([^.,;|]+?) [.,;|] (?=(?:(?:then|go|i|and) )*(?:buy|long|short|enter)\b)(.*\b(?:when|if|once)\b.*?)( [.|] ?| ?)$/s,
    (...[all = '', setting = '', how = '', rule = '', rest = '']: string[]) => {
      const said = all.slice(setting.length, all.indexOf(` ${rule}`));
      return /\bonly\b/.test(said) ? `${setting}${rest.trim()} . only trade ${how} ${rule} ` : all;
    },
  );
