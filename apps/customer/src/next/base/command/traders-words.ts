/**
 * What traders call a thing the box already does under another name. Only a whole line is taken, so one word more and it stays as it was typed, and nothing
 * here names an amount, a side or a coin that wasn't said. What a line becomes may not lead back to it: the box also tries a line without "my" and "show".
 */
const COIN = String.raw`([a-z][\w:]*)`;
const SAME: readonly (readonly [RegExp, string])[] = [
  // "Cancel the waiting DOT order": every order that can be cancelled is waiting, so the word names no market.
  [
    /^(cancel|delete|remove|kill) ((?:the|my|that|all|all my|all the) )?(?:waiting|pending|resting|unfilled|open) (?=\$?[a-z][a-z0-9]{1,14} (?:limit )?orders?$)/,
    '$1 $2',
  ],
  [/^(?:break ?-?even|b\/e|risk ?-?free|(?:make|go) (?:it )?risk ?-?free|(?:move )?(?:it )?to break ?-?even)$/, 'stop to entry'],
  [new RegExp(String.raw`^(?:liq(?:uidation)?|forced close) price(?: (?:of|on|for))? ${COIN}$`), 'liquidation $1'],
  [new RegExp(String.raw`^${COIN} (?:liq(?:uidation)?|forced close) price$`), 'liquidation $1'],
  // "The losing one" is one of them, and the reader asks which where there are several.
  [/^(?:cut|close|kill|dump|sell)(?: all)?(?: my| the)? (?:losing|red|bad)(?: (?:trades|positions|ones))?$/, 'close all my losers'],
  [/^(?:cut|kill|dump)(?: all)?(?: my| the)? losers$/, 'close all my losers'],
  [/^(?:close|take|sell)(?: all)?(?: my| the)? (?:winning|green)(?: (?:trades|positions|ones))?$/, 'close all my winners'],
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
    'where are my stops',
  ],
  [/^(?:show |see |list )?(?:me )?(?:my |the )?(?:open |working |running )?(?:spread|twap|over time) orders?$/, 'open orders'],
  [/^(?:split|work|spread)(?: (?:up|out))? (?:my |an? |the )?(?:big |large )?(?:order|trade)s?$/, 'long over 30 minutes'],
  [/^(?:unprotected|naked) (?:trades?|positions?)$/, 'where are my stops'],
  [/^(?:show (?:me )?)?(?:(?:all )?(?:my |the )?trades (?:from |of )?today|today['’]?s trades)$/, 'how did my trades go today'],
  [/^(?:show (?:me )?)?(?:my |the |open |upcoming )*bills$/, 'what bills are due'],
  // The bills are counted against the money outside trading, and no stop reaches that.
  [
    /^can i (?:still )?pay (?:my |the )?(?:rent|bills?) (?:if|when|after) (?:all )?(?:(?:of )?my |the )?(?:stops?|stop loss(?:es)?) (?:all )?(?:get |are |is )?(?:hit|fire|fired|trigger|triggered|fill|filled|go off)$/,
    'can i pay my rent',
  ],
  [
    /^(?:move|put|transfer|add|stash|set aside)(?: (?:\$?\d[\d.,]*k?(?: ?(?:usdc?|dollars?|bucks))?|(?:some |my )?money|cash))? (?:in|into|to) (?:my |the )?savings?(?: account)?$/,
    'savings',
  ],
  [/^sell everything$/, 'close everything'],
  [
    new RegExp(
      String.raw`^how much funding (?:do|am|will) i (?:pay|paying|get|earn)(?:ing)? (?:on|for|in) (?:my )?${COIN}(?: (?:long|short|trade|position))?$`,
    ),
    '$1 funding',
  ],
  // Said in a bad moment, and the reason comes first: it is the lock that is asked for, and no report of the loss.
  [
    /^(?:i(?:['’]ve| have| am|['’]m)? (?:just )?(?:lost|los(?:e|ing)|tilt\w*|on tilt|angry|done)(?:(?!\b(?:don['’]?t|do not|never|not)\b)[^?])*?[,.;]? )?(?:(?:so|and|please|now|just),? )*(?:lock me out|stop me(?: from trading)?|block me(?: from trading)?|keep me out|don['’]?t let me trade)(?:,? (?:please|now|(?:for )?(?:today|the day|the rest of the day)))*$/,
    'done for today',
  ],
  [
    new RegExp(String.raw`^(?:change|set|put|switch|turn|move) (?:my |the )?leverage (?:(?:on|for|of) ${COIN} )?(?:to |at )?(\d+) ?x$`),
    'leverage $2x $1',
  ],
  [
    new RegExp(String.raw`^(?:change|set|put|switch|turn|move) (?:my |the )?leverage (?:to |at )?(\d+) ?x (?:on|for|of) (?:my )?${COIN}$`),
    'leverage $1x $2',
  ],
  [new RegExp(String.raw`^(?:change|set|put|switch|turn|move) (?:my |the )?${COIN} leverage (?:to |at )?(\d+) ?x$`), 'leverage $2x $1'],
  [
    new RegExp(
      String.raw`^(?:change|set|put|switch|move|go|use)(?: it| me)?(?: to)? (isolated|cross)(?: margin)?(?: mode)?(?: (?:on|for) ${COIN})?$`,
    ),
    '$1 margin $2',
  ],
  [
    new RegExp(String.raw`^(?:cut|reduce|trim) (?:my |the )?(?:${COIN} )?(?:position |trade |long |short )?(?:in|by|to) half$`),
    'close half $1',
  ],
  [/^scale in to (.+)$/, 'scale into $1'],
  [/^(?:my )?(?:results?|pnl|profits?|performance|win rate) (?:by|per|of each) setups?$/, 'which setup earns most'],
  // Said of the price that has to come first, and then of the size: "buy when eth drops to 1500 for $200 stop 5%".
  [
    new RegExp(
      String.raw`^(buy|long|short|sell) (?:when|if|once) ${COIN} ((?:drops?|falls?|goes|gets|rises?|climbs?|comes|is|hits|reaches|breaks)(?: (?:back|down|up|above|below|over|under|to|at))*) (\$?\d[\d.,]*k?) (?:for|with|of|worth) (\$?\d[\d.,]*k?.*)$`,
    ),
    'if $2 $3 $4 $1 $2 $5',
  ],
  [new RegExp(String.raw`^(?:go )?all[- ]?in(?: on| with)? ${COIN}$`), 'long $1 100%'],
  [
    new RegExp(
      String.raw`^(buy|long|short) ${COIN} (?:with|for|using) half (?:of )?(?:my |the )?(?:balance|money|account|cash|funds)?(.*)$`,
    ),
    '$1 $2 50% of my balance$3',
  ],
  [new RegExp(String.raw`^${COIN} funding rates?$|^funding rates? (?:on|of|for) ${COIN}$`), '$1$2 funding'],
  [new RegExp(String.raw`^${COIN} (?:24 ?h(?:ours?)?|daily|day) volume$`), '$1 volume'],
  [new RegExp(String.raw`^(?:what(?:['’]?s| is) ${COIN} (?:trading|priced|quoted)(?: at)?|what price is ${COIN}(?: at)?)$`), '$1$2 price'],
  [
    new RegExp(
      String.raw`^how much (?:do i pay|does it cost|is it) to hold (?:an? |my )?${COIN}(?: (?:long|short|trade|position))?(?: (?:overnight|for a day|a day|open))?$`,
    ),
    '$1 funding',
  ],
  [new RegExp(String.raw`^(?:what(?:['’]?s| is) )?my (?:average )?entry(?: price)? (?:on|in|for|of) ${COIN}$`), 'entry $1'],
  [
    new RegExp(String.raw`^how(?:['’]?s| is) my ${COIN} (?:trade|position|long|short)(?: (?:doing|going|looking))?(?: (?:now|today))?$`),
    'my $1',
  ],
  [/^(?:lock in|secure|protect) (?:my |the |some )?(?:profits?|gains?|winnings?)$/, 'stop to entry'],
  [/^how (?:much )?leveraged am i$/, 'what is my leverage'],
  [/^undo (?:that|it|this|the last (?:one|thing|change))$/, 'undo'],
  [
    /^(?:add|top up|put in)(?: another)? (\$?\d[\d.,]*k?)(?: ?(?:usdc?|dollars?|bucks))?(?: (?:to|into) (?:my )?(?:account|wallet|balance))?$/,
    'deposit $1',
  ],
  [/^pay (?:my|the) (rent|bills?|landlord|invoices?|phone|electricity|insurance)$/, 'pay rent'],
  [/^(?:show (?:me )?)?(?:what(?:['’]?s| is) )?(?:the )?(?:bid ?\/? ?ask )?spread(?: (?:on|of|for|in) [a-z]\w*)?$/, 'order book'],
  [
    /^(?:show (?:me )?)?(?:the )?(?:biggest|largest|big|huge|block|whale) (?:trades?|orders?|buys?|sells?|alerts?|prints?)(?: (?:on|in|of|for) [a-z]\w*)?(?: (?:today|now|right now))?$/,
    'large trades',
  ],
  [/^who(?:['’]?s| is) (?:buying|selling)(?: [a-z]\w*)?(?: (?:right now|now|today))?$/, 'trade flow'],
  [/^(?:the )?fees (?:i(?:['’]ve| have)?|we) paid(?: (?:this month|in the last 30 days|lately))?$/, 'fees this month'],
  [/^(?:my|show my|open my|all my) (?:desks|layouts|workspaces)$/, 'desks'],
  [
    /^(?:full ?-?screen(?: the)? charts?|charts? full ?-?screen|maximi[sz]e (?:the |my )?charts?|(?:make )?(?:the |my )?charts? (?:bigger|larger|full ?-?screen))$/,
    'chart focus',
  ],
  [new RegExp(String.raw`^(?:open )?(?:a )?new (?:tab|chart|window) (?:with|for|of|on) ${COIN}$`), '$1 chart'],
  [new RegExp(String.raw`^open ${COIN} in (?:a |another )?(?:new )?(?:tab|chart|window)$`), '$1 chart'],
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
    [
      '(?:falling|decreasing|shrinking|dropping|less|lower) (?:open interest|oi)|(?:open interest|oi)(?: is)? (?:falling|decreasing|shrinking|going down|dropping|down)',
      'oi decrease',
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
const ON_TIME = new RegExp(`\\bon (?:the |a )?${TIME}$`);
const LIST = LISTS.map(([said, means]) => [new RegExp(`^${SHOW}${WHICH}(?:${said})(?: (?:right )?now)?$`), means] as const),
  /** Words between "show" and a time that are no coin: "open the last 24 hours", "show my 7 day pnl". */ NO_COIN =
    /^(?:my|the|last|past|next|every|for|in|on|this|a|an|all|me|wait|break|pause|done|chart|charts|to|of|over|within|since|after|stop|alert|long|short|buy|sell|close|send|pay|pnl|profits?|results?|trades?|fees|funding|volume|markets?)$/;
function deskSaid(text: string): string | null {
  for (const [said, coin, time] of CHARTS) {
    const m = said.exec(text);
    // "Btc 24 hours" asks what it did in a day. Only a sentence about a chart, or one that wants it shown, is one.
    if (!m || NO_COIN.test(m[coin]!) || !(/\b(?:chart|candles?|time ?frame|bars?)\b/.test(text) || ON_TIME.test(text))) continue;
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
  for (const [said, means] of SAME) if (said.test(text)) return text.replace(said, means).trim();
  return (
    (text.length < 90 &&
      (/\b(?:chart|candles?|time ?frame|bars?|markets?|coins?|tokens?|pairs?|ones?|everything)\b/.test(text) || ON_TIME.test(text)) &&
      deskSaid(text)) ||
    typed
  );
}
