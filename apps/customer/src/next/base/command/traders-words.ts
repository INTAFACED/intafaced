/**
 * What traders call a thing the box already does under another name. Only a whole line is taken, so one word more and it stays as it was typed, and nothing
 * here names an amount, a side or a coin that wasn't said. What a line becomes may not lead back to it: the box also tries a line without "my" and "show".
 */
const COIN = String.raw`([a-z][\w:]*)`;
const SAME: readonly (readonly [RegExp, string])[] = [
  [/^(?:break ?-?even|b\/e|risk ?-?free|(?:make|go) (?:it )?risk ?-?free|(?:move )?(?:it )?to break ?-?even)$/, 'stop to entry'],
  [new RegExp(String.raw`^(?:liq(?:uidation)?|forced close) price(?: (?:of|on|for))? ${COIN}$`), 'liquidation $1'],
  [new RegExp(String.raw`^${COIN} (?:liq(?:uidation)?|forced close) price$`), 'liquidation $1'],
  [/^(?:cut|close|kill|dump|sell)(?: all)?(?: my| the)? (?:losing|red|bad)(?: (?:trades?|positions?|ones?))?$/, 'close all my losers'],
  [/^(?:cut|kill|dump)(?: all)?(?: my| the)? losers$/, 'close all my losers'],
  [/^(?:close|take|sell)(?: all)?(?: my| the)? (?:winning|green)(?: (?:trades?|positions?|ones?))?$/, 'close all my winners'],
  [/^(?:go flat|flat|flatten|flatten all|panic|get me out(?: of everything)?)$/, 'close everything'],
  [/^(?:same (?:trade|order) again|(?:do it|once) again|repeat(?: that)?|repeat (?:the )?last (?:trade|order))$/, 'again'],
  [/^(?:how much can i (?:buy|trade|use)|available (?:margin|balance)|free margin|purchasing power)$/, 'buying power'],
  [
    /^(?:(?:my |a |set (?:a |my )?)?(?:max(?:imum)? )?(?:daily|day) (?:max |maximum )?(?:loss )?(?:limit|stop)|(?:my )?max(?:imum)? daily loss)(?: (?:of|at|to))? (\$?\d[\d.,]*)(?: ?(?:usdc?|dollars?))?$/,
    'day limit $1',
  ],
  [
    /^(?:(?:stop|quit|no more|pause|block)(?: me(?: from)?)? trading|take a break|lock me out) (?:for )?(?:today|the day)$/,
    'done for today',
  ],
  [
    /^(?:hide|cover|blur|mask)(?: my| the| all)? (?:balances?|amounts?|money|equity|account|pnl|numbers|dollars)$|^(?:privacy|streamer) mode$/,
    'hide amounts',
  ],
  [/^(?:hot ?keys?|key ?binds?|key ?bindings?|keyboard(?: shortcuts?)?)$/, 'shortcuts'],
  // "Limit" said first belongs to the price that is said last, and not to the size between them.
  [/^limit(?: order)?(?: to)? (buy|sell|long|short) ((?!.*\b(?:limit|market)\b).+?) (?:at|@) ?(\$?\d.*)$/, '$1 $2 limit $3'],
  [
    /^(?:which|what|do any|any)(?: of)?(?: my)? (?:open )?(?:trades?|positions?)(?: (?:has|have|are|is))? (?:no|without(?: an?)?|missing(?: an?)?|un)(?: ?stops?(?: ?loss(?:es)?)?|protected)$/,
    'am i safe',
  ],
  [/^(?:show |see |list )?(?:me )?(?:my |the )?(?:open |working |running )?(?:spread|twap|over time) orders?$/, 'open orders'],
  [/^(?:split|work|spread)(?: (?:up|out))? (?:my |an? |the )?(?:big |large )?(?:order|trade)s?$/, 'long over 30 minutes'],
  [/^(?:unprotected|naked) (?:trades?|positions?)$/, 'am i safe'],
];
/**
 * What stands on a chart or in a list, said as a sentence: "show me btc on the 15 minute chart" is "btc 15m", and "markets with rising open interest" is
 * "oi increase". The desk knows the short words, and Home and the phone know that they are the desk's.
 */
const SHOW = String.raw`(?:(?:please |can you |can i |i want to |let me )*(?:show|see|open|give|find|pull up|bring up|put|list|which|what|look at)(?: me)? )?(?:the |all |some |a )?`,
  TIME = String.raw`(?:(\d{1,2}) ?-?(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)|(hourly|daily|weekly))`,
  WHICH = String.raw`(?:markets?|coins?|tokens?|pairs?|ones?|everything) ?(?:are |is |have |has )?(?:with|that (?:have|has|are|is|show)|which (?:have|are)|where|having|in|near|at)?(?: (?:the|a|an))? ?`;
const CHARTS: readonly (readonly [RegExp, coin: number, time: number])[] = [
    [
      new RegExp(
        `^${SHOW}${COIN}(?:['’]s)?(?: chart)?(?: (?:on|in|at|with))?(?: (?:the|a|an))? ${TIME}(?: (?:charts?|candles?|time ?frame|bars?))?$`,
      ),
      1,
      2,
    ],
    [new RegExp(`^${SHOW}${TIME}(?: (?:charts?|candles?|time ?frame|bars?))? (?:chart )?(?:of|for|on) ${COIN}$`), 4, 1],
    [new RegExp(`^${SHOW}${TIME} ${COIN} (?:charts?|candles?|bars?)$`), 4, 1],
  ],
  LISTS: readonly (readonly [string, string])[] = [
    [
      '(?:rising|increasing|growing|climbing|more|higher) (?:open interest|oi)|(?:open interest|oi)(?: is)? (?:rising|increasing|growing|going up|climbing|up)',
      'oi increase',
    ],
    ['(?:high|highest|biggest|most|expensive) funding(?: rates?)?|funding(?: is)? (?:high|highest)', 'highest funding'],
    ['(?:low|lowest|negative) funding(?: rates?)?|funding(?: is)? (?:low|negative)', 'negative funding'],
    ['(?:high|highest|biggest|most|a lot of) volume', 'most volume'],
    ['oversold', 'oversold coins'],
    ['overbought', 'overbought coins'],
    ['breaking out', 'breakouts'],
    ['(?:up|rising|moving up|gaining)(?: (?:the )?most)?(?: today)?', 'top gainers'],
    ['(?:down|falling|dropping|losing)(?: (?:the )?most)?(?: today)?', 'biggest losers today'],
  ];
const LIST = LISTS.map(([said, means]) => [new RegExp(`^${SHOW}${WHICH}(?:${said})(?: (?:right )?now)?$`), means] as const),
  /** Words between "show" and a time that are no coin: "open the last 24 hours", "show my 7 day pnl". */ NO_COIN =
    /^(?:my|the|last|past|next|every|for|in|on|this|a|an|all|me|wait|break|pause|done|chart|charts|to|of|over|within|since|after|stop|alert|long|short|buy|sell|close|send|pay)$/;
function deskSaid(text: string): string | null {
  for (const [said, coin, time] of CHARTS) {
    const m = said.exec(text);
    // "Btc 24 hours" asks what it did in a day. Only a sentence about a chart, or one that wants it shown, is one.
    if (!m || NO_COIN.test(m[coin]!) || !/\b(?:chart|candles?|time ?frame|bars?)\b/.test(text)) continue;
    const word = m[time + 2],
      unit = word ? { hourly: 'h', daily: 'd', weekly: 'w' }[word] : m[time + 1]![0];
    const step = word ? `1${unit}` : `${Number(m[time])}${unit}`.replace(/^60m$/, '1h').replace(/^24h$/, '1d').replace(/^7d$/, '1w');
    // A time the chart hasn't got stays as it was typed.
    if (!/^(?:(?:1|3|5|15|30)m|(?:1|2|4|6|8|12)h|1d|1w)$/.test(step)) return null;
    return `${m[coin]} ${step}`;
  }
  return LIST.find(([said]) => said.test(text))?.[1] ?? null;
}
export function tradersWords(typed: string): string {
  const text = typed
    .trim()
    .toLowerCase()
    .replace(/[?!.\s]+$/, '')
    .replace(/\s+/g, ' ');
  // Every line comes by here at every key, and hardly any is one of these.
  for (const [said, means] of SAME) if (said.test(text)) return text.replace(said, means);
  return (
    (text.length < 90 &&
      /\b(?:chart|candles?|time ?frame|bars?|markets?|coins?|tokens?|pairs?|ones?|everything)\b/.test(text) &&
      deskSaid(text)) ||
    typed
  );
}
