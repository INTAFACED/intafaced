import { formatAmount, parseAmount } from '@intafaced/money-math';

import { ZONE_NAMES, ZONES } from '../../format/local-time.js';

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
function namesLevel(s: string, isLevel: (price: number) => boolean = () => true): boolean {
  const LEVEL = new RegExp(
    `(?<!(?:${STOP}|${TAKE})${AHEAD} )\\b(?:at|above|below|under|over|beneath|breaks|hits|reaches|touches|crosses|buy|sell|short|long|cover|exit|enter|entry|to|than|near|around|support|resistance|level|price|zone|>|<|>=|<=)(?: (?:the|of|at|level))* (${NUMBER})( usd)?(?= (?:[.,;|)]|and|or|then|with|stop|take|target|buy|sell|short|long|go|cover|i|we|on|when|if|utc)(?: |$)|$)`,
    'g',
  );
  for (const found of s.matchAll(LEVEL)) {
    if (s.startsWith(' utc', found.index + found[0].length)) continue;
    if (!isLevel(Number(found[1]))) continue;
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

/** Beside "closes under 90000" a "stop 3" is no price, but beside "above 3400" a "stop 33" can be a short way to say 3300. */
const couldBePrices =
  (numbers: readonly { readonly n: number }[]) =>
  (price: number): boolean =>
    !(price >= 1_000) ||
    numbers.some(({ n }) => n > 20 || n * 100 > price || [100, 1_000].some((k) => n * k > price * 0.8 && n * k < price * 1.25));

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
  if (numbers.some(({ isStop, n }) => n === 0 || n > (isStop ? 50 : 100)) || namesLevel(s, couldBePrices(numbers)))
    // "Buy above 20, stop 15, take 30": the 30 is a price to get out at.
    return s.replace(new RegExp(`(?<=[,;.|] )take (?=${NUMBER}${ENDS})`, 'g'), 'target ');
  // "Stop 0.2" alone can be the price of a small coin.
  if (!hasPercent && numbers.every(({ n }) => n < 1)) return s;
  const isPriced = namesLevel(s);
  return s.replace(BARE, (...[, name = '', mid = '', n = '']: string[]) => {
    note(
      `"${name[0]?.toUpperCase() ?? ''}${name.slice(1)}${mid.replace(/ [=:]/g, '')} ${n}" is read as ${n}%, because ${isPriced ? 'as a price it would be far away from the one you name' : 'you name no price'}.`,
    );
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

const ON_DAY = '((?: (?:on|every|each|next|the))* (?:mon|tues|wednes|thurs|fri|satur|sun)days?)?';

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
      new RegExp(
        `\\b(sell|exit|out|close|cover|get out|sell it|close it|exit it|flat|be out)${ON_DAY} (?:at|on|by) (?:the )?${CLOSE}${BELL}`,
        'g',
      ),
      (...[, order = '', day = '']: string[]) => {
        note(`"${order[0]?.toUpperCase() ?? ''}${order.slice(1)} at the close" is read as the close of that same stock market.`);
        return `${order}${day} at ${city}_close`;
      },
    );
  // "Short at the New York close, buy back at the open": the next open of that market.
  const [, late] = /\bat (ny|london)_close\b/.exec(s) ?? [];
  if (late !== undefined && !/\b(?:ny|london)_open\b/.test(s))
    s = s.replace(
      new RegExp(
        `\\b(sell|exit|out|close|cover|get out|buy back|buy it back|sell it|close it|cover it|exit it)${ON_DAY} (?:at|on) (?:the )?(?:next )?${OPEN}${BELL}`,
        'g',
      ),
      (...[, order = '', day = '']: string[]) => {
        note(`"${order[0]?.toUpperCase() ?? ''}${order.slice(1)} at the open" is read as the next open of that same stock market.`);
        return `${order}${day} at ${late}_open`;
      },
    );
  return s;
}

/** "3% below its open", with no candle named anywhere: nobody means the open of an hour the lab picked by itself. */
export const itsOpen = (s: string): string =>
  /\b(?:candles?|bars?|charts?|time ?frame|tf|hourly|daily|weekly|intraday|\d+ ?(?:m|h|minute|hour))\b/.test(s)
    ? s
    : s.replace(
        /(\d % (?:above|below|over|under|higher than|lower than|up from|down from|off|from)) (?:its|the) (?:open|opening price|opening)(?= (?:[.,;|)]|and|or|then|with|stop|buy|sell|short|go)(?: |$)|$)/g,
        '$1 the open of the day',
      );

const PACE = '(fast|quick|short|slow|long)(?:er)?';
const LINE = '(?:average|ema|sma|ma)';

/** "The fast average crosses the slow one, 20 and 50": the smaller number is the fast one. */
export function fastAndSlow(s: string): string {
  return s.replace(
    new RegExp(
      `\\b(?:the )?${PACE} (${LINE}) (crosses|cross|goes|moves|is) ((?:above|over|below|under) )?(?:the )?${PACE} (?:one|${LINE}) ?[,(]? ?(?:with )?(\\d{1,3}) ?(?:and|,|/) ?(\\d{1,3})(?: ?\\))?(?= (?:[.,;|]|buy|sell|go|then|and)(?: |$)|$)`,
      'g',
    ),
    (all, ...[first = '', line = '', does = '', side = '', second = '', a = '', b = '']: string[]) => {
      const isFast = (pace: string): boolean => /^(?:fast|quick|short)$/.test(pace);
      if (isFast(first) === isFast(second) || Number(a) === Number(b)) return all;
      const [fast, slow] = Number(a) < Number(b) ? [a, b] : [b, a];
      const [one, other] = isFast(first) ? [fast, slow] : [slow, fast];
      return `the ${one} ${line} ${does} ${side}the ${other} ${line}`;
    },
  );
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

/** "Above the highest of the last 10 days, out below the lowest of the last 5": days again, and never candles. */
function unitAgain(s: string): string {
  const LAST = /\b(?:last|past|previous) \d+ (minute|hour|day|week|month|candle|bar)s?\b/i;
  return s.replace(
    /\b((?:highest|lowest|high|low)(?: (?:price|close|high|low|point))? (?:of|in|over) the (?:last|past|previous) \d+)(?=\s*(?:[.,;)\n]|$|and\b|or\b|with\b|stop\b))/gi,
    (all, words: string, at: number) => {
      const [, unit] = LAST.exec(s.slice(0, at)) ?? LAST.exec(s.slice(at)) ?? [];
      return unit === undefined ? all : `${words} ${unit}s`;
    },
  );
}
/** What is won or how long it is held, said as holding on: "hold it until it's 6% up", "sell the next day". */
const heldOn = (s: string): string =>
  s
    .replace(
      /\b(?:(?:and|then) )*(?:hold|keep)(?: (?:it|on|onto it))? (?:until|till) (?:(?:it|i|its|it's|im|i'm|is|am|up|price) )*(?:up |plus |\+)?(\d+(?:\.\d+)?) ?%(?: (?:up|higher|in profit|profit|in the green))?(?=\s*(?:[.,;\n]|$|and\b|or\b|with\b))/gi,
      ', take profit $1%',
    )
    .replace(
      /\b(sell|cover|exit|close|out)(?: it)? (?:(?:on )?the (?:next|following) day|tomorrow|a day later|the day after)\b/gi,
      '$1 after 1 day',
    );

const WEEK = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
/** Hours that are small at night: from midnight up to 5. "At 6 at night" is the evening. */
const SMALL = "(12|0?[1-5])(:[0-5]\\d)?(?: ?am)?(?![:.\\w%]?\\w| ?(?:%|percent|pm|p\\.m|usd|dollars?|oclock|o'clock))";
const TONIGHT_THERE = new RegExp(
  `\\btonight,? at (\\d{1,2})(:[0-5]\\d)?(?= (?:utc|gmt|(?:in )?(?:${ZONE_NAMES.map((name) => ZONES[name].said).join('|')}))\\b)`,
  'gi',
);
/** "Every night at 2" and "at 12 at night" are small hours. Friday night at 2 already lies on Saturday. */
const smallHours = (s: string): string =>
  s
    // "Tonight at 8 New York time" is 20:00 there, "tonight at 1 UTC" lies after midnight, and "tonight at 8pm" says it already.
    .replace(TONIGHT_THERE, (_, ...[n = '', minutes = '']: string[]) => {
      const isSmall = Number(n) === 12 || Number(n) < 6;
      return `at ${n}${minutes}${Number(n) > 12 || Number(n) === 0 ? '' : isSmall ? 'am' : 'pm'}`;
    })
    .replace(/\btonight,? (?=at (?:\d{1,2}(?::\d\d)? ?[ap]m\b|(?:1[3-9]|2\d):\d\d))/gi, '')
    .replace(new RegExp(`\\b(${WEEK.join('|')})s? nights? at ${SMALL}`, 'gi'), (_, ...[day = '', n = '', minutes = '']: string[]) => {
      const next = WEEK[(WEEK.indexOf(day.toLowerCase()) + 1) % 7];
      return `${next} at ${n}${minutes}am`;
    })
    .replace(
      new RegExp(`\\b(?:(?:each|every) night|at night|nightly) at ${SMALL}`, 'gi'),
      (_, n: string, minutes = '') => `at ${n}${minutes}am`,
    )
    .replace(/\bat (12|0?[1-5])(:[0-5]\d)? at night\b/gi, (_, n: string, minutes = '') => `at ${n}${minutes}am`);

/** "Between 9 and 11 in the morning" are hours, and no two prices: "from 09:00 to 11:00". */
const hoursBetween = (s: string): string =>
  s
    .replace(
      /\bbetween (\d{1,2})(?::(\d\d))?(?: ?am| ?pm)? and (\d{1,2})(?::(\d\d))?(?: ?(am|pm)\b| (?:in the|at) (morning|afternoon|evening|night)\b| (utc)\b|(?<=:\d\d)\b)(?: utc\b)?/gi,
      (...[all = '', from = '', fromMinute = '00', to = '', toMinute = '00', half = '', part = '']: string[]) => {
        const isLate = /pm/i.test(half) || /^(?:afternoon|evening|night)$/i.test(part);
        const isNight = /^night$/i.test(part);
        const hour = (n: string): number => {
          // "Between 1 and 4 at night" are the small hours, "between 8 and 11 at night" the late ones.
          if (isNight && Number(n) === 12) return 0;
          return Number(n) + (isLate && Number(n) < 12 && !(isNight && Number(n) < 6) ? 12 : 0);
        };
        // "Between 9am and 5pm" says the half of the day at each end.
        if (hour(from) > 23 || hour(to) > 23 || hour(from) >= hour(to) || /\d ?[ap]m and/i.test(all)) return all;
        const clock = (n: number, minute: string): string => `${String(n).padStart(2, '0')}:${minute}`;
        return `from ${clock(hour(from), fromMinute)} to ${clock(hour(to), toMinute)} UTC`;
      },
    )
    // "Buy ETH from 09:00 to 11:00 UTC if ...": the hours go behind the rule they hold for.
    .replace(
      /\b((?:buy|short|long|go long|go short)(?: [\w$\uE000]+)?) (?:only )?(from \d\d:\d\d to \d\d:\d\d UTC) ((?:if|when|whenever|once) [^.;,|\n]+)/g,
      '$1 $3, only $2',
    );

/** "At the close on Thursday" is where Thursday ends, and never where it begins. Beside a stock market it is that market's close. */
function closeOfDay(text: string): string {
  if (/\b(?:new york|nyc?|wall ?street|nyse|nasdaq|us|u\.s\.|american?|london|lse|uk)\b/i.test(text)) return text;
  const DAY = '((?:mon|tues|wednes|thurs|fri|satur|sun)day)s?\\b';
  return text
    .replace(new RegExp(`\\b(?:at|on) (?:the )?close (?:on|of) (?:the )?${DAY}`, 'gi'), 'at the end of $1')
    .replace(new RegExp(`\\b(?:(?:on|every|each) )?${DAY} (?:at|on) the close\\b`, 'gi'), 'at the end of $1')
    .replace(new RegExp(`\\b(?:at|on) (?:the )?open (?:on|of) (?:the )?${DAY}`, 'gi'), 'on $1 at 00:00 UTC');
}

/** "Sell at 2 percent, stop 2 percent": with the stop named by itself, what they sell at is what they want to win. */
function soldAtPercent(text: string): string {
  if (!/\b(?:stop|stop ?loss|sl)\b[^.;,]{0,20}?\d/i.test(text) || /\b(?:tp|target|take|profit|gain)\b/i.test(text)) return text;
  const SOLD =
    /\b(?:sell|exit|get out|out|close|cover)(?: (?:it|all|everything))? at (?:a )?(\d+(?:\.\d+)?) ?(?:%|percent\b)(?=\s*(?:[,;]|\.(?!\d)|$|(?:and|with|or) (?:a )?(?:stop|sl)\b|stop\b|sl\b))/gi;
  return [...text.matchAll(SOLD)].length === 1 ? text.replace(SOLD, 'take profit at $1%') : text;
}
/** "Go long with 300": money, as nobody borrows 300 times. A smaller number could be what they borrow. */
const withDollars = (text: string): string =>
  text.replace(
    /\b((?:buy|long|short|in)\b[^.;,\d]{0,20}? with) (\d{3,6})(?=\s*(?:[,;]|\.(?!\d)|$|(?:when|if|once|whenever|and|on|at|stop)\b))/gi,
    '$1 $$$2',
  );
/** "Put 1000 in ETH when ..." is what a trade costs. */
const putsDollars = (text: string): string =>
  /\b(?:buy|long|short)\b/i.test(text)
    ? text
    : text.replace(
        /\b(?:put|stick|throw|invest) (\d{2,6})(?: (?:in|into|on|to)) (\$?[\w\uE000]+)(?=\s+(?:when|if|once|whenever|every|each)\b)/gi,
        'buy $2 with $$$1',
      );
/** "I want 300 dollars in AAVE when ...", "get me 50 dollars of SOL every time ...". */
const wantsDollars = (text: string): string =>
  /\b(?:buy|long|short)\b/i.test(text)
    ? text
    : text.replace(
        /\b(?:get me|give me|i want|i'd like|i would like|i'll take) (?:\$(\d{2,6})|(\d{2,6}) ?(?:dollars|usd|usdc|bucks)) (?:worth )?(?:of|in) (\$?[\w\uE000]+)(?=\s+(?:when|if|once|whenever|every|each|as soon as)\b)/gi,
        (_, ...[a, b, coin]: (string | undefined)[]) => `buy ${coin ?? ''} with $${a ?? b ?? ''}`,
      );
/** "Volume is five times its average of the last 20 hours": the 20 hour average. */
const volumeOverTime = (text: string): string =>
  text.replace(
    /\b(volume [^.;|,]{0,40}?)(?:the |its )?average (?:volume )?(?:of|over|from|in|for|during) (?:the )?(?:last|past|previous) (\w+)[ -](candle|bar|hour|day|week)s?\b/gi,
    '$1its $2 $3 average',
  );
/** "Less than 1% away from its average", "2% or less off the high": near it, on either side. */
const PERCENT = String.raw`(\d+(?:\.\d+)?|half a|one|two|three|four|five) ?(?:%|percent)`;
const A_LINE = String.raw`(?=(?:the|its|a|an|that|yesterday'?s?|today'?s)\b)`;
const NO_STOP = String.raw`(?<!\b(?:stops?|sl|risk|loss|target|tp|profit)\b[^.;,|]*)`;
const LESS_FROM = new RegExp(
  String.raw`${NO_STOP}\b(?:less than|under|at most|no more than|not more than|no further than) ${PERCENT} (?:away )?(?:from|off) ${A_LINE}`,
  'gi',
);
const FROM_OR_LESS = new RegExp(String.raw`${NO_STOP}(?<!\bwithin )\b${PERCENT} or (?:less|closer) (?:away )?(?:from|off) ${A_LINE}`, 'gi');
const nearIt = (text: string): string => text.replace(LESS_FROM, 'within $1% of ').replace(FROM_OR_LESS, 'within $1% of ');
const RISING = 'rising|going up|pointing up|point up|rise|climbing|climb';
const FALLING = 'falling|going down|pointing down|point down|fall|dropping|drop';
const AN_AVERAGE = '(?:ema|sma|ma|moving average|average)';
const BOTH_LINES = new RegExp(
  String.raw`\b(?:both )?(?:the |its )?(\d+)([ -](?:day|hour))?(?: ${AN_AVERAGE})? and (?:the |its )?(\d+)([ -](?:day|hour))? (${AN_AVERAGE})s? (?:are |both )*(?:(${RISING})|(?:${FALLING}))\b(?! (?:to|below|under|above|over|through))`,
  'gi',
);
/** "Both the 9 and 21 EMA are rising": each of them, and no crossing. "The 9 EMA drops" is its own way, and not the price under it. */
const linesOnTheMove = (text: string): string =>
  text
    .replace(BOTH_LINES, (_, ...[a = '', aUnit, b = '', bUnit, what = '', up]: string[]) => {
      const way = up === undefined ? 'falling' : 'rising';
      const unit = aUnit ?? bUnit ?? '';
      return `the ${a}${unit} ${what} is ${way} and the ${b}${bUnit ?? unit} ${what} is ${way}`;
    })
    .replace(
      new RegExp(
        String.raw`\b(\d+(?:[ -](?:day|hour))? ${AN_AVERAGE}) (?:(goes up|climbs|moves up)|(?:goes down|drops|declines|moves down|falls))(?=\s*(?:[,.;|]|$|and\b|then\b))`,
        'gi',
      ),
      (_, line: string, up?: string) => `${line} is ${up === undefined ? 'falling' : 'rising'}`,
    );
const A_PRICE = String.raw`\$?(\d[\d.,]*\d|\d)(?![\d.]|,\d| ?(?:%|percent|k\b|ema|sma|ma\b|day|hour|candle|period|week|bar|minute|usd|dollars? (?:above|below|under|over)))`;
const TWO_PRICES = new RegExp(
  String.raw`\b((?:buy|long|short)\b[^.;]{0,80}?\b(?:crosses|breaks|passes|hits|reaches|touches|to|at|above|below|under|over|through) )${A_PRICE}([^;]{0,90}?\b(?:sell|exit|out|cover|close)\b[^.;,]{0,40}? (?:when|once|if|as soon as) (?:it|price|the price) )(?:crosses|breaks|passes) ${A_PRICE}`,
  'gi',
);
/** "Buy when it crosses 100, sell when it crosses 120": the second is reached from the first. */
const fromPriceToPrice = (text: string): string =>
  !/\b(?:crosses|breaks|passes) \$?\d/i.test(text)
    ? text
    : text.replace(TWO_PRICES, (all, ...[before = '', from = '', between = '', to = '']: string[]) => {
        const [a, b] = [Number(from.replaceAll(',', '')), Number(to.replaceAll(',', ''))];
        return a === b ? all : `${before}${from}${between}${b > a ? 'rises above' : 'falls below'} ${to}`;
      });
/** "Volume triples in an hour": against the hour before it. */
const volumeGrows = (text: string): string =>
  text.replace(
    /\b(?:the )?volume (doubles|triples|quadruples) (?:in|within) (?:an|one|a|1) (hour|day)\b/gi,
    (_, times: string, span: string) =>
      `the volume is ${/^d/i.test(times) ? 2 : /^t/i.test(times) ? 3 : 4} times the previous candle's volume on the 1 ${span.toLowerCase()} chart`,
  );

/** "The low of the previous 4h candle" is that of one candle, and not of the last 4 hours. */
const lastOfThose = (text: string): string =>
  text.replace(
    /^(?!.*(?:chart|time ?frame|\bdaily\b))(.*)\b(low|high|open) of the (?:previous|last|prior) (\d+) ?-?(m|min|minutes?|h|hours?) (?:candle|bar)\b([^]*?)[.\s]*$/i,
    (_, ...[before, what, n, unit = '', behind]: string[]) =>
      `${before}${what} of the previous candle${behind}, on the ${n} ${/^h/i.test(unit) ? 'hour' : 'minute'} chart`,
  );
const TH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'fifteenth', 'twentieth'];
const TH_N = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '15th', '20th'];
/** "On the first of the month, sell on the tenth". */
const datesInFigures = (text: string): string =>
  /\bon the \w+ of (?:the|each|every) month\b/i.test(text)
    ? text.replace(
        new RegExp(`\\bon the (${TH.join('|')})(?=\\s*(?:of (?:the|each|every) month|[,.;]|$|and\\b))`, 'gi'),
        (_, day: string) => `on the ${TH_N[TH.indexOf(day.toLowerCase())] ?? day}`,
      )
    : text;
const GET_OUT = String.raw`(?:sell|exit|get out|out|cover|close|leave|dump)(?: (?:it|out|all|everything))?`;
const N_CANDLES = String.raw`(\d+|one|two|three|four|five|six) (?:straight |full |whole )?(candle|bar|hour|day|close)s?`;
const SIDE = '(below|under|beneath|above|over)';
const A_LEVEL = String.raw`(?:(?:the |its )?\d+[ -]?(?:day |hour |candle |period )?(?:ema|sma|ma|moving average|average)|(?:the )?vwap|\$?\d[\d.,]*\d)\b(?! ?(?:%|percent))`;
const LONG_BEYOND = new RegExp(
  String.raw`\b(${GET_OUT}) after (?:about |at least )?${N_CANDLES} (?:closed |closing |trading |spent )?${SIDE} (it\b|${A_LEVEL})`,
  'gi',
);
const LEVEL_NAMED = new RegExp(String.raw`\b(?:above|over|below|under|crosses|breaks|reclaims|loses|touches) (${A_LEVEL})`, 'gi');
/** "Sell after 2 days below the 20 EMA": so long under that line, and not so long held or under it. */
const longBeyond = (text: string): string =>
  text.replace(LONG_BEYOND, (all, ...[out = '', n = '', unit = '', side = '', line = '', at]: (string | undefined)[]) => {
    const [, named] = [...text.slice(0, Number(at)).matchAll(LEVEL_NAMED)].at(-1) ?? [];
    const of = /^it$/i.test(line) ? named : line;
    if (of === undefined || (/^(?:one|1)$/i.test(n) && !/^close$/i.test(unit))) return all;
    if (/^(?:one|1)$/i.test(n)) return `${out} when price closes ${side} ${of}`;
    return `${out} when price closes ${side} ${of} ${n} ${/^close$/i.test(unit) ? 'candle' : unit}s in a row`;
  });
const NUMBER_SAID = String.raw`\$?\d[\d.,]*\d\b(?! ?(?:%|percent|ema|sma|ma|day|hour|candle|period))`;
/** "Long above 3500, close under 3400": the way out, on the other side of the same thing. */
const closeBehind = (text: string): string =>
  text
    .replace(
      new RegExp(
        String.raw`\b((?:buy|long)\b[^.;,]*? (?:above|over) (?:${NUMBER_SAID}|(${A_LEVEL}))) ?, ?close (below|under) (?=${NUMBER_SAID}|\2(?=\s*(?:[,.;]|$)))`,
        'gi',
      ),
      (all, ...[entry = '', line, side = '', at]: (string | undefined)[]) =>
        line === undefined && !new RegExp(String.raw`^${NUMBER_SAID}`, 'i').test(text.slice(Number(at) + all.length))
          ? all
          : `${entry}, exit when it is ${side} `,
    )
    .replace(
      new RegExp(
        String.raw`\b(short\b[^.;,]*? (?:below|under) (?:${NUMBER_SAID}|(${A_LEVEL}))) ?, ?close (above|over) (?=${NUMBER_SAID}|\2(?=\s*(?:[,.;]|$)))`,
        'gi',
      ),
      (all, ...[entry = '', line, side = '', at]: (string | undefined)[]) =>
        line === undefined && !new RegExp(String.raw`^${NUMBER_SAID}`, 'i').test(text.slice(Number(at) + all.length))
          ? all
          : `${entry}, exit when it is ${side} `,
    );
const WHEN_CLAUSE = String.raw`(?:when|if|once|whenever) (?:(?!\b(?:sell|exit|short|cover|stop|sl|tp|target|take|unless|except)\b)[^,.;])+`;
/** What is said between the order and its rule goes behind the rule: "buy unless it is a Friday when ...", "buy only on weekends when ...". */
const ruleFirst = (text: string): string =>
  text
    .replace(
      new RegExp(String.raw`\b((?:buy|long|short)(?: \$?[\w\uE000]+)?),? unless ([^,.;]+?),? (${WHEN_CLAUSE})`, 'gi'),
      '$1 $3, skip it if $2',
    )
    .replace(
      new RegExp(
        String.raw`\b((?:buy|long|short)(?: \$?[\w\uE000]+)?),? (?:except|but not) (on \w+days?|on weekends),? (${WHEN_CLAUSE})`,
        'gi',
      ),
      '$1 $3, not $2',
    )
    .replace(
      new RegExp(
        String.raw`\b((?:buy|long|short)(?: \$?[\w\uE000]+)?),? (only on (?:\w+days?|weekends|weekdays)),? (${WHEN_CLAUSE})`,
        'gi',
      ),
      '$1 $3, $2',
    )
    // "And it is not up 5% today yet".
    .replace(
      /,? (?:and|if|but only if|as long as) (?:it is|it's|its|it has|it hasn't|it isn't) (?:not )?(?:already )?(up|down) (\d[\d.]* ?(?:%|percent)) (today|on the day|this week)(?: (?:yet|already))?/gi,
      (all, ...[way, far, span]: string[]) => (/\bnot\b|n't/i.test(all) ? `, skip it if it is ${way} ${far} ${span}` : all),
    );
const atHour = (hour = '', minutes = '', half = ''): string => (half === '' ? `${hour}${minutes || ':00'}` : `${hour}${minutes}${half}`);
/** The same thing in words that both readers know. */
export const sameThing = (text: string): string =>
  fromPriceToPrice(
    linesOnTheMove(
      ruleFirst(
        longBeyond(
          closeBehind(
            nearIt(
              volumeGrows(
                volumeOverTime(
                  datesInFigures(
                    putsDollars(
                      wantsDollars(lastOfThose(withDollars(soldAtPercent(closeOfDay(hoursBetween(smallHours(heldOn(unitAgain(text))))))))),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  )
    .replace(/(?<!\$)\bnear protocol\b/gi, '$$NEAR')
    // "Stop 4% or when it closes under the 50 EMA": a second way out, and no second thing to wait for before buying.
    .replace(
      /\b((?:stop(?: ?loss)?|sl|tp|take profit|profit target|target)(?: (?:at|of|is|:))* ?\d[\d.]* ?(?:%|percent)),? or (?:else )?(?:when|if|once|as soon as) /gi,
      '$1, exit when ',
    )
    .replace(
      /\b((?:stop(?: ?loss)?|sl|tp|take profit|profit target|target)(?: (?:at|of|is|:))* ?\d[\d.]* ?(?:%|percent)),? or (?:else )?(?:on |at )?a (?:daily |candle )?close (?=under |below |above |over |beneath )/gi,
      '$1, exit when it closes ',
    )
    // "But if it is a Sunday wait": nothing is bought then.
    .replace(
      /(?<=[,.;] ?)(?:(?:but|and) )?(?:if|when|whenever) ((?:(?!\b(?:buy|sell|short|long|exit|cover|then|else)\b)[^,.;|]){3,70}?),? (?:then )?(?:i |just )*(?:wait|skip it|skip|stay out|do nothing|leave it|leave it alone|pass|hold off|forget it|no trade|don'?t (?:buy|trade|enter)(?: it)?)(?=\s*(?:[,.;|]|$))/gi,
      'skip it if $1',
    )
    .replace(
      /(?<=[,.;] ?)(?:(?:but|and) )?(?:pass|hold off|stay out|wait|do nothing|don'?t (?:buy|trade|enter)(?: it)?) (?:if|when) /gi,
      'skip it if ',
    )
    // The whole of that day, and not its first moment.
    .replace(
      /\b(?:skip|ignore|avoid)(?: it)? if (?:it is|it'?s|its|today is)(?: (?:a|on(?: a)?|the))? ((?:mon|tues|wednes|thurs|fri|satur|sun)day|weekend)s?(?=\s*(?:[,.;|]|$))/gi,
      'not on $1s',
    )
    // "The lowest price of the day" is that of the day so far, as its low is.
    .replace(/\b(lowest|highest) (?:price|point) of (?:the|that|this) day\b/gi, (_, end: string) =>
      /^l/i.test(end) ? 'low of the day' : 'high of the day',
    )
    // "At 9 and 15 UTC" is at either of them.
    .replace(
      /\bat (\d{1,2})(:\d\d)? ?(am|pm|utc)?,? (?:and|or)(?: at)? (\d{1,2})(:\d\d)? ?(am|pm)? ?(utc)?(?=\s*(?:[,.;]|$|(?:and|then|sell|exit|buy|when|if)\b))/gi,
      (all, ...[a, aMin, aHalf = '', b, bMin, bHalf = '', utc = '']: string[]) =>
        aHalf === '' && bHalf === '' && utc === '' && (aMin === undefined || bMin === undefined)
          ? all
          : `at ${atHour(a, aMin, /m$/i.test(aHalf) ? aHalf : bHalf)} utc or at ${atHour(b, bMin, bHalf)} utc`,
    )
    // "The RSI is 30 or less" takes in the 30 itself.
    .replace(/\b(is|hits|reaches|=) ?(\d{1,2}(?:\.\d+)?),? (?:or|and) (?:less|lower|below|under|smaller)\b(?! than)/gi, 'is at or below $2')
    .replace(
      /\b(is|hits|reaches|=) ?(\d{1,2}(?:\.\d+)?),? (?:or|and) (?:more|higher|above|over|greater|up)\b(?! than)/gi,
      'is at or above $2',
    )
    // "Sell at plus 2%" is the target.
    .replace(
      /\b(?:sell|exit|out|get out|close|cover)(?: it)? at plus (?=\d[\d.]* ?(?:%|percent)(?! ?(?:\/|or\b|and\b)))/gi,
      'take profit at ',
    )
    .replace(/\b(?:a|one) (tenth|fifth) (?=of (?:my|the) (?:money|account|cash|capital|balance)\b)/gi, (_, part: string) =>
      /^t/i.test(part) ? '10% ' : '20% ',
    )
    // "Buy at midnight and sell at 6am, every day": it is so each day anyway.
    .replace(/(?<=\bat (?:\d|noon|midnight).*), ?(?:every day|each day|daily)(?=\s*(?:[,.;]|$))/gi, '')
    // "When the market opens in New York".
    .replace(
      /\bwhen the (?:stock )?market (opens|closes) in (new york|london)\b/gi,
      (_, does: string, city: string) => `at the ${city} ${/^o/i.test(does) ? 'open' : 'close'}`,
    )
    // "I only trade weekends".
    .replace(/(?<=^|[,.:;] )(?:i )?only trade (?:on )?(weekends|weekdays)\s*[:.,;]\s*(.*?)[.\s]*$/i, '$2, only on $1')
    // "Toncoin's price falls below 3".
    .replace(
      /\b(?!(?:yesterday|today|day|week|month|year|hour|candle|it|that|what|there|here|market)'s)(\w{3,})'s price (?=(?:is|falls|drops|rises|sinks|goes|gets|crosses|breaks|hits|touches|closes|surpasses|climbs|slips)\b)/gi,
      '$1 ',
    )
    // "If yesterday was red and today is green": two candles of a day.
    .replace(
      /\b(if|when|whenever) yesterday (?:was|closed) (?:a )?(red|green)(?: day)?,? and today (?:is |was |closes )?(?:a )?(red|green)(?: day)?(?=\s*(?:[.,;]|$|then\b|buy\b|sell\b|short\b|go\b))/gi,
      'on the daily chart $1 the last candle was $2 and this one is $3',
    )
    .replace(/\b(?:half a|half of a|a half) ?(?:percent|per cent|pct|%)(?!\w)/gi, '0.5%')
    .replace(
      /(%|percent) (higher|lower|above|below) (?:than )?(?:it|the day|the candle|where it) opened\b/gi,
      (_, unit: string, way: string) => `${unit} ${/higher|above/i.test(way) ? 'above' : 'below'} its open`,
    )
    // "Bitcoin closes the day more than 3% above its open" is its candle of a day.
    .replace(/\b(it|\$?[\w\uE000]+) closes the day (?=(?:more than |over |at least )?\d)/gi, (_, who: string) =>
      /^it$/i.test(who) ? 'the daily candle closes ' : `${who}'s daily candle closes `,
    )
    // "It's been falling for 4 hours straight".
    .replace(
      /\b(?:it's|its|it is|it has|it|price|price is|price has)? ?(?:been |keeps |kept )(fall|dropp|go|ris|climb)ing( up| down)? (?:for )?(\d+ (?:candle|hour|day)s?) (?:straight|in a row|running|now)\b/gi,
      (...[, verb = '', way = '', long = '']: string[]) =>
        `it ${/^(?:ris|climb)/i.test(verb) || /up/i.test(way) ? 'rises' : 'falls'} ${long} in a row`,
    )
    .replace(
      /\b(?:it's|it has|it|price has|price)? ?(?:has |had )?(fallen|dropped|declined|risen|climbed|gone up|gone down) (?:for )?((?:\d+|two|three|four|five|six) (?:candle|hour|day)s?) (?:straight|in a row|running)\b/gi,
      (_, verb: string, long: string) => `it ${/^(?:ris|climb)|up$/i.test(verb) ? 'rises' : 'falls'} ${long} in a row`,
    )
    // "Can I see what happens if I buy ...", and "after 10 candles even if it is losing": it is so anyway.
    .replace(
      /^\s*(?:hey,? |hi,? )?(?:can|could) (?:i|you|we) (?:please )?(?:see|show me|check|tell me|test) (?:what|how it) (?:happens|would happen|goes|would go) (?:if|when) (?=i\b)/i,
      '',
    )
    .replace(
      /((?:\d+|a|one|two|three|four|five|six) (?:candle|bar|hour|day|week)s?(?: later)?),? even (?:if|when) (?:it is|it's|its|i'm|im|i am) (?:losing|down|red|in the red|at a loss|in loss|up|winning|in profit)(?=\s*(?:[,.;]|$|and\b|stop\b))/gi,
      '$1',
    )
    // "Above 30 again" is back above it: it was on the other side before.
    .replace(
      /\b(is|it's|its|are|gets|goes|trades|closes|moves|comes) (above|over|below|under) ((?:(?!\b(?:and|or|but|when|if|then|buy|sell|short|long|exit|with|stop)\b)[^,;|.]|\.(?=\d)){1,30}?) again\b(?! (?:and again|later))/gi,
      '$1 back $2 $3',
    )
    .replace(
      /\b(?:is|it's|its|are) no longer (above|over|below|under) /gi,
      (_, side: string) => `is back ${/^(?:above|over)$/i.test(side) ? 'below' : 'above'} `,
    )
    .replace(/\b(macd|histogram) (?:is|gets) (positive|negative) again\b/gi, '$1 turns $2')
    // "If it had 5 red days in a row".
    .replace(
      /\b(?:if|when|once|after) (?:it|price|there) (?:has had|had|has|were|have been) (?=(?:\d+|two|three|four|five|six) (?:straight |consecutive )?(?:red|green) (?:days|candles|hours|bars)\b)/gi,
      'after ',
    )
    // "Sell at 60000 or 5% up, whichever comes first": a price and a target.
    .replace(
      /\b((?:sell|exit|out|get out|close|cover)(?: it)? at \$?\d[\d.,]*\d) or (?:at |when (?:it is|it's|its|i'm|im) )?(?:up |plus |\+)?(\d+(?:\.\d+)?) ?(?:%|percent)(?: (?:up|profit|in profit|gain|higher))?(?:,? (?:whichever|whatever) (?:comes|happens|is|hits) first)?(?=\s*(?:[,.;]|$|and\b|stop\b|with\b))/gi,
      '$1, take profit at $2%',
    )
    // "Sell after one green day".
    .replace(/\bafter (?:one|a) (green|red) (day|candle)\b(?! (?:and|or|but|followed)\b)/gi, 'after 1 $1 $2')
    // "Cheaper than 50 cents".
    .replace(/(?<![\w.$])(\d{1,2}) ?cents?\b/gi, (_, n: string) => `$0.${n.padStart(2, '0')}`)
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
