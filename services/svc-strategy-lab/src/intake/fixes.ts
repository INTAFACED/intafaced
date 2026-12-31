import { div, formatAmount, mul, parseAmount } from '@intafaced/money-math';

/**
 * Small changes that make a stretch of somebody's words readable, each with the sentence that names it. They only ever make an offer: what a
 * person typed is never changed by them.
 */

/** The stop where none could be read. */
export const STOP = '5';

export interface Around {
  readonly before: string;
  readonly after: string;
  /** What was left out before, as they wrote it. */
  readonly dropped: string;
  /** "enterLong", "exitShort", ...: what the sentence was about where the reader stopped. */
  readonly acting: string;
}
const isLongIn = ({ acting }: Around): boolean => acting.endsWith('Long');
export interface Fix {
  readonly is: RegExp;
  readonly to: (m: RegExpExecArray, around: Around) => readonly (readonly [string, string])[];
}
/** How far a price is from another, in percent with one digit. */
function away(from: string, to: string): string {
  const gap = parseAmount(from) - parseAmount(to);
  const tenths = div(mul(gap < 0n ? -gap : gap, parseAmount('1000')), parseAmount(from));
  return formatAmount(div(parseAmount(formatAmount(tenths).split('.')[0] ?? '0'), parseAmount('10')));
}
/** The price at which the sentence buys or sells short. */
const enteredAt = (text: string): string | null => {
  const isShort = /\bshort\b/.test(text);
  const entry = text
    .replace(/\b(?:stop loss|stop|target|take profit)\b(?: (?:is|at|of|above|below|under|over|:))* \d+(?:\.\d+)?/g, ' ')
    .replace(isShort ? /\b(?:cover|exit|close|buy)\b[^.;,]*/g : /\b(?:sell|exit|close)\b[^.;,]*/g, ' ');
  return (
    /\b(?:at|above|below|under|over|to|hits|reaches|loses|breaks) (\d+(?:\.\d+)?)(?! percent|\d|\.\d| ?(?:day|hour|bar|ema|sma|ma)\b)/.exec(
      entry,
    )?.[1] ?? null
  );
};
/** The commonest first. Each speaks only of the words where the reader stopped. */
export const FIXES: readonly Fix[] = [
  {
    is: /\bout at (?=\d+(?:\.\d+)?(?! percent|[\d.]))/,
    to: () => [['sell at', '“Out” is taken as “sell”.']],
  },
  {
    // "SMA 50/200 golden cross"
    is: /\b(?:(?:ema|sma|ma) )?50 ?[/x] ?200 (?:(?:ema|sma|ma) )?golden cross\b/,
    to: (_, { before }) => [
      [
        `${/\b(?:buy|long)\b/.test(before) ? '' : 'buy '}on the golden cross`,
        'The golden cross is that of the averages of 50 and 200 candles. It is taken as the moment to buy.',
      ],
    ],
  },
  {
    is: /\b(?:(?:goes|moves|comes|climbs|rises|drops|falls|crosses|turns) )?from (?:below|above|under|over) (\d+(?:\.\d+)?) (?:back )?to (above|below|under|over) \1(?![\d.])/,
    to: ([, n = '', way = '']) => {
      const side = /^(above|over)$/.test(way) ? 'above' : 'below';
      return [[`crosses ${side} ${n}`, `Taken as: crosses ${side} ${n}.`]];
    },
  },
  {
    is: /\b(?:is |are )?not (above|over|below|under) (?=\d)/,
    to: ([, way = '']) => {
      const side = /^(above|over)$/.test(way) ? 'below' : 'above';
      return [[`is at or ${side}`, `“Not ${way}” is taken as “at or ${side}”.`]];
    },
  },
  {
    is: /\b(?:touches|hits|reaches) (?=(?:up|down) \d)/,
    to: ([word = '']) => [['is', `“${word.trim()}” is taken as “is”.`]],
  },
  {
    is: /\b(crosses|cross) ((?:the |its )?\d+ (?:day |hour |week |bar )?(?:ema|sma|ma|average)|\d+(?:\.\d+)?) from (below|above|under)\b/,
    to: ([, , line = '', side = '']) => {
      const way = side === 'above' ? 'below' : 'above';
      return [[`crosses ${way} ${line}`, `“From ${side}” is taken as: crosses ${way} it.`]];
    },
  },
  {
    // The histogram is the MACD less its signal line, so this is the same thing.
    is: /\bmacd histogram (?:turns|goes|is|gets|crosses|flips) (positive|negative|green|red|(?:above|below) (?:0|zero))/,
    to: ([, way = '']) => {
      const side = /^(positive|green|above)/.test(way) ? 'above' : 'below';
      return [[`macd crosses ${side} the signal line`, `The histogram turning ${way} is the MACD crossing ${side} its signal line.`]];
    },
  },
  {
    is: /\bat (\d+(?:\.\d+)?) or (lower|less|below|under|higher|more|above|over)\b/,
    to: ([, n = '', way = '']) => {
      const side = /^(higher|more|above|over)$/.test(way) ? 'above' : 'below';
      return [[`when the price is at or ${side} ${n}`, `“${n} or ${way}” is taken as a price at or ${side} ${n}.`]];
    },
  },
  {
    // "Don't buy ETH while the RSI is over 70, otherwise buy"
    is: /\b(?:dont|do not|never|not) (buy|short|long)((?: \S+)?) (?:when|while|if) (?:the |its )?(rsi|price|it) (?:is )?(above|over|below|under) (\d+(?:\.\d+)?)(?: ,)?(?: otherwise (?:buy|short|long)(?: it)?)?(?! percent)/,
    to: ([, does = '', coin = '', what = '', way = '', n = '']) => {
      const isAbove = /^(above|over)$/.test(way);
      const side = `at or ${isAbove ? 'below' : 'above'} ${n}`;
      return [
        [
          `${does}${coin} when the ${what === 'it' ? 'price' : what} is ${side}`,
          `Not ${isAbove ? 'above' : 'below'} ${n} is taken as: ${does} whenever it is ${side}.`,
        ],
      ];
    },
  },
  {
    is: /\bloses (\d+(?:\.\d+)?)(?! percent|\d|\.\d)/,
    to: ([, n = '']) => [[`falls below ${n}`, `“Loses ${n}” is taken as: falls below ${n}.`]],
  },
  {
    is: /\b(?:on )?(?:the |a )?daily\b(?! high| low| close| average| ema| sma| ma)/,
    to: () => [['on the 1 day chart', '“Daily” is taken as the chart of days.']],
  },
  {
    is: /(?<=(?:^|[.,;:]) )in (?=(?:on|when|if|at)\b)/,
    to: () => [['buy', '“In” is taken as “buy”.']],
  },
  {
    is: /\bout (?:after|at|with) (\d+(?:\.\d+)?) percent(?: (?:profit|up))?/,
    to: ([, n = '']) => [[`. take profit ${n} percent .`, `“Out” at ${n}% is taken as a target of ${n}%.`]],
  },
  {
    is: /\b(?:on|when|if) (?:there is )?(?:a |the )?(?:(big|large|strong|huge|last|current|previous) )?(?:(green|red) candle|candle (?:is|was|closes|closed) (green|red))\b/,
    to: ([, size = '', a = '', b = '']) => [
      [
        `when there is a ${a === '' ? b : a} candle`,
        /^(big|large|strong|huge)$/.test(size)
          ? `The lab does not measure how big a candle is: here any ${a === '' ? b : a} one counts.`
          : `Taken as the ${a === '' ? b : a} candle that has just closed.`,
      ],
    ],
  },
  {
    // "The price increases 4% from the buy price, as a take profit", "exit: 5% above the entry"
    is: new RegExp(
      String.raw`(?:\b(?:sell|exit|close|out) (?:: |when |if |at )?)?(?:\b(?:the )?(?:price|it) )?(?:\b(?:is |goes )?(up|down|rises|increases|falls|drops|decreases) (?:by )?)?\b(\d+(?:\.\d+)?) percent (?:(above|over|below|under|from) )(?:the |my |our )?(?:entry price|entry|buy price|buying price|purchase price|price i paid)(?: ,? ?as (?:a |the |my )?(?:take profit|stop loss|stop|target))?`,
    ),
    to: ([, moves = '', n = '', side = '']) => {
      const isUp = /^(up|rises|increases)$/.test(moves) || (moves === '' && /^(above|over)$/.test(side));
      if (moves === '' && side === 'from') return [];
      return [
        [
          `. ${isUp ? 'take profit' : 'stop loss'} ${n} percent .`,
          `${n}% ${isUp ? 'above' : 'below'} where it was bought is taken as a ${isUp ? 'target' : 'stop'} of ${n}%.`,
        ],
      ];
    },
  },
  {
    is: /\bget (long|short)\b/,
    to: ([, side = '']) => [[side === 'long' ? 'buy' : 'short', `“Get ${side}” is taken as “${side === 'long' ? 'buy' : 'sell short'}”.`]],
  },
  {
    is: /\b(?:slips|slides|sinks|tanks|plunges|declines|decreases)(?= (?:by )?\d+(?:\.\d+)? percent)/,
    to: ([word = '']) => [['falls', `“${word}” is taken as “falls”.`]],
  },
  {
    is: /\b(?:without (?:a |any )?|no )stop(?: loss)?\b/,
    to: () => [[`stop ${STOP} percent`, `You want no stop, but the lab tests nothing without one. Here it is ${STOP}%.`]],
  },
  {
    // "Above the moving average"
    is: /\b(above|below|over|under) (?:the |its |a )?(?:moving average|average|ma|sma|ema)\b(?! volume| \d)/,
    to: ([, way = '']) => [[`${way} the 20 sma`, 'You did not say how long your average is. Here it is the average of 20 candles.']],
  },
  {
    // "two hours after RSI crosses below 30"
    is: /\b\d+ (?:minute|min|hour|day|bar|candle|period|h|m)s? after (?=\S+ \S+)/,
    to: () => [['when', 'Left out the waiting: it acts as soon as that is so.']],
  },
  {
    is: /\b(?:stoch|stochastic) rsi\b/,
    to: () => [['rsi', 'This is the plain RSI and not the stochastic one. It moves more slowly.']],
  },
  {
    is: /\bhas been (?=above|below|over|under)/,
    to: () => [['is', '“Has been” is taken as “is”: the lab looks at the moment it decides.']],
  },
  {
    is: /\brsi (\d+) (buy|sell|short|long|cover)\b/,
    to: ([, n = '', does = '']) => [[`${does} at rsi ${n}`, `“RSI ${n} ${does}” is taken as: ${does} at an RSI of ${n}.`]],
  },
  {
    // "Take profit and stop loss both set at 2%"
    is: /\b(?:take profit|target) and stop(?: loss)?(?: (?:both|are|is|set|at|of|each))* (\d+(?:\.\d+)?) percent/,
    to: ([, n = '']) => [[`. take profit ${n} percent , stop loss ${n} percent .`, `Both the target and the stop are ${n}%.`]],
  },
  {
    is: /\brisk(?:ing)? \d+(?:\.\d+)? (?:percent|usd)(?: of (?:my |the )?(?:money|account|equity|capital|balance))?(?: (?:per|each|every|a) trade)?/,
    to: () => [[',', 'Left out what you want to risk: the lab does not work out a size from that, so each trade uses all the money.']],
  },
  {
    // "10/30 EMA cross"
    is: /\b(\d+) ?[/x] ?(\d+) (ema|sma|ma) (?:cross|crosses above|crossing)\b/,
    to: ([, a = '', b = '', kind = ''], around) => {
      const { before } = around;
      const isLong = isLongIn(around);
      const way = isLong ? 'above' : 'below';
      const rule = `when the ${a} ${kind} crosses ${way} the ${b} ${kind}`;
      return [
        [
          /\b(?:buy|long|short|sell)\b/.test(before) ? rule : `${isLong ? 'buy' : 'short'} ${rule}`,
          `The cross is taken as the ${a} ${kind.toUpperCase()} crossing ${way} the ${b} ${kind.toUpperCase()}.`,
        ],
      ];
    },
  },
  {
    is: /\b(above|below|over|under) rsi (\d+)\b/,
    to: ([, way = '', n = '']) => [[`when the rsi is ${way} ${n}`, `Taken as the RSI ${way} ${n}.`]],
  },
  {
    // "stop at 76000", where it was bought at 80000; "sl 5".
    is: /\b(stop loss|stop|target|take profit)(?: (?:is|at|of|above|below|under|over|:))* (\d+(?:\.\d+)?)(?: usd)?(?! percent|[\d.])/,
    to: ([, what = '', n = ''], around) => {
      const { before, after } = around;
      const isStop = what.startsWith('stop');
      const entry = enteredAt(`${before} . ${after}`);
      // "Stop at 3" beside a price of 3.20 is a price too.
      const isPrice = entry !== null && Number(entry) > 0 && Math.abs(Number(n) / Number(entry) - 1) < 0.5;
      if (Number(n) <= 50 && !isPrice)
        return [[`${what} ${n} percent`, `The ${n} beside your ${isStop ? 'stop' : 'target'} is taken as ${n}%.`]];
      const isShort = isLongIn(around) === false;
      // A stop on the side where it earns is no stop.
      const isUp = entry !== null && parseAmount(n) > parseAmount(entry);
      const percent = entry === null || Number(entry) <= 0 || isUp !== (isStop === isShort) ? null : away(entry, n);
      if (percent !== null && Number(percent) > 0 && Number(percent) <= 50)
        return [
          [
            `${what} ${percent} percent`,
            `The lab's ${isStop ? 'stops' : 'targets'} are in percent: ${n} is about ${percent}% away from ${entry}.`,
          ],
        ];
      return isStop
        ? [[`stop ${STOP} percent`, `The lab's stops are in percent and not a price. Here it is ${STOP}%.`]]
        : [['.', `Left out the target at ${n}: the lab's targets are in percent.`]];
    },
  },
  {
    is: /\b(?:trailing|trail)(?: (stop loss|stop))?\b/,
    to: ([, stop]) => [[stop ?? 'stop', 'The trailing stop could not be read, so this one stays where it is, measured from the entry.']],
  },
  {
    is: /(?:\b(?:with|use|using|at|on) )?(?:\d+(?:\.\d+)? times )?(?:leveraged?|lever|margin)\b|\b(?:with|use|using|at|on) \d+(?:\.\d+)? times(?= (?:when|if|once|whenever|stop|[.,])|[.,]|$)/,
    to: () => [[',', 'Left out the leverage: the lab tests without it.']],
  },
  {
    is: /\b(sell|close|exit|buy) (?:half|a third|a quarter|a part|part|some)(?: of(?: it| them| the position)?)?\b/,
    to: ([, does = '']) => [[does, 'The lab buys once and sells everything at once, so nothing is split into parts.']],
  },
  {
    is: /\bbetween (\d+(?:\.\d+)?) and (\d+(?:\.\d+)?)(?! percent)/,
    to: ([, a = '', b = ''], { before }) => [
      [
        `${/\b(?:is|price|rsi|it)$/.test(before) ? '' : 'when the price is '}above ${a} and below ${b}`.trim(),
        `“Between” is taken as above ${a} and below ${b}.`,
      ],
    ],
  },
  {
    // "at 60000" can be reached from two sides, and after an RSI it can be the RSI.
    is: /\b(at|around|near|hits|reaches|touches)(?: a price of)? (\d+(?:\.\d+)?)(?: usd)?(?! percent|[\d.])/,
    to: ([, word = '', n = ''], { before, acting }) => {
      const lead = /^(at|around|near)$/.test(word)
        ? /\b(?:is|gets|trades|price|it|stop|loss|sl|target|profit)$/.test(before)
          ? null
          : 'when the price '
        : '';
      if (lead === null) return [];
      const side = (way: string): readonly [string, string] => [
        `${lead}${way} to ${n}`,
        `You did not say from which side the price comes to ${n}. Here it ${way} to it.`,
      ];
      // Bought from above or from below, but given back where it earns.
      const [first, second] =
        acting === 'enterLong' || acting === 'exitShort' ? [side('falls'), side('rises')] : [side('rises'), side('falls')];
      const both = acting.startsWith('exit') ? [first] : [first, second];
      return /\brsi\b/.test(before) && Number(n) <= 100
        ? [
            [`at rsi ${n}`, `The ${n} is taken as the RSI and not as a price.`],
            ...both.map(([to]) => [to, `The ${n} is taken as a price and not as the RSI.`] as const),
          ]
        : both;
    },
  },
  {
    is: /\b(crosses|cross) (?=(?:the|its|a|\d))/,
    to: (_, around) => {
      const isLong = isLongIn(around);
      const way = (up: boolean): readonly [string, string] => [
        `crosses ${up ? 'above' : 'below'}`,
        `You did not say which way it crosses. Here it is from ${up ? 'below to above' : 'above to below'}.`,
      ];
      return [way(isLong), way(!isLong)];
    },
  },
  {
    is: /\b((?:up|down|rises|falls|drops|dips|dumps|pumps|jumps|climbs|crashes|loses|gains|rallies|drop|dip|fall|rise)(?: by)? \d+(?:\.\d+)? percent)(?! in\b| within| over| during| from| above| below| under| off| since| or more| today| profit)/,
    to: ([, move = ''], { after, dropped }) => {
      // "Up 3% but not more than 6% in a day" does name the time.
      const named = /^[^.;]*? (?:in|within|over) ((?:the last |a |an |\d+ ?)(?:\d+ )?(?:minute|min|hour|day|week|h|d|m)s?)\b/.exec(
        after,
      )?.[1];
      if (named !== undefined)
        return [
          [`${move} in ${named}`, `The time you named is taken for the move of ${/\d+(?:\.\d+)?(?= percent)/.exec(move)?.[0] ?? ''}% too.`],
        ];
      // They did say it, in words that were left out.
      if (/\b(minutes?|min|hours?|days?|weeks?|bars?|candles?)\b/.test(dropped)) return [];
      return (
        [
          ['a day', 'a day'],
          ['4 hour', '4 hours'],
          ['7 day', '7 days'],
        ] as const
      ).map(([time, said]) => [`${move} in ${time}`, `You did not say in what time it moves that far. Here it is ${said}.`] as const);
    },
  },
  {
    is: /\bvolume (doubles|triples|quadruples)\b/,
    to: ([, word = '']) => {
      const times = word.startsWith('d') ? 2 : word.startsWith('t') ? 3 : 4;
      return [
        [`the volume is above ${times} times the average volume`, `The volume is held against its average of the last 20 candles.`],
        [`the volume is above ${times} times the previous candles volume`, `The volume is held against that of the candle before.`],
      ];
    },
  },
  {
    // "Sell at 2%", with no stop beside it.
    is: /\b(?:sell|exit|out|close|cover)(?: it)? at (\d+(?:\.\d+)?) percent(?! (?:above|below|over|under|higher|lower|profit|gain|loss|up|down|of|from|in)\b)/,
    to: ([, n = '']) => [[`take profit at ${n} percent`, `The ${n}% you get out at is taken as what you want to win.`]],
  },
  {
    is: /\b(?:volume (?:spikes?|surges?|explodes|is (?:high|strong|big|huge))|(?:it )?(?:doubles(?: its| the)?|high|strong|big|huge|heavy|rising) volume)\b/,
    to: () => [['the volume is above 2 times the average volume', 'A high volume is taken as twice the average one.']],
  },
  {
    is: /\b(?:(?:it|rsi) )?(?:is|gets|goes|comes|returns)?(?: back)? ?(?:to |at )?neutral\b/,
    to: () => [['the 14 rsi is above 50', 'Neutral is taken as an RSI of 50.']],
  },
  {
    is: /\b(?:the |its |a )?(?:new )?(?:all time high|ath|record high)\b/,
    to: () => [['the 20 day high', 'The lab does not look back over all time. Here it is the highest price of the last 20 days.']],
  },
  {
    // "Momentum is above 5", with no length. "Below 5" would be a rise of less than that, which no sentence of the lab says.
    is: /\b(?:(?:the|its|price) )*(?:momentum|roc|rate of change) (?:is )?(?:(?:above|over|>) (?:up )?(\d+(?:\.\d+)?)|(?:below|under|<) (?:minus |down |-)(\d+(?:\.\d+)?))(?: percent)?(?![\d.]| (?:day|hour|bar|week|month|ema|sma|ma)\b)(?= |$)/,
    to: ([, up, down = '']) =>
      Number(up ?? down) === 0
        ? []
        : [
            [
              `the price is ${up === undefined ? `down ${down}` : `up ${up}`} percent in 10 bars`,
              'You did not say over how many candles the momentum is meant. Here it is how far the price has moved over 10 candles.',
            ],
          ],
  },
  {
    // "The trend is above the 200 EMA": most people mean the price.
    is: /\b(?:the )?(?:trend|crypto) (is|stays|goes|crosses|closes|moves|falls|drops|rises) (above|below|over|under)(?= (?:the )?(?:\d+ (?:day |hour |bar )?(?:ema|sma|ma|moving average|average)|vwap)\b)/,
    to: ([all, does = '', side = '']) => [
      [`the price ${does} ${side}`, `“${/trend|crypto/.exec(all)?.[0] ?? ''}” is no line of the lab. Here it is the price that is meant.`],
    ],
  },
  {
    is: /\bthe (\d{1,3}) line\b/,
    to: ([, n = '']) => [[`the ${n} ema`, `“The ${n} line” is taken as the average of the last ${n} candles, the ${n} EMA.`]],
  },
  {
    is: /\b(\d+ (?:day|hour|bar|week)) line\b/,
    to: ([, length = '']) => [[`${length} average`, `The ${length} line is taken as the ${length} average.`]],
  },
];
