import { formatAmount, parseAmount } from '@intafaced/money-math';
import { claims, isFiller, speaksOfOthers } from './harmless.js';

/**
 * A second look at a sentence the grammar could not follow: what each word is, whatever the order.
 * Every word is an order, a line, a direction, a number, or stands on a closed list of words that change nothing.
 * One word more than that, a "not", an "until", a second number, and there is no gist. What is left has to fit one
 * plain sentence, and only that sentence is read, by the same grammar and behind the same guards as any other.
 */

type Token = readonly [kind: string, ...of: string[]];

/** Behind each token stands one sign of its own, by which the words it was made of are found again. */
const SIGN = 0xe100;
const T = '[\\uE100-\\uF8FF]';
const N = '(\\d+(?:\\.\\d+)?)';
const LAST = '(?:last|past|previous|prior|preceding|latest|trailing|most recent)';
/** One and many are the same here: `plain-text.ts` has made "10 candles" and "7 days" into "10 candle" and "7 day" before. */
const CANDLE = '(candle|day|week|hour|period|session)';
const SPAN = `(?:of|from|in|over|on|across|for|during|within|among)(?: the)?(?: ${LAST})? ${N}(?: ${LAST})? ${CANDLE}(?: (?:before it|before this one|before that|before|prior|back|window|stretch))?`;
const TOP = '(?:highest (?:high|price|point|level|wick|value|print)|max(?:imum)? (?:high|price)|high|highs|peak|top|ceiling|highest)';
const FLOOR = '(?:lowest (?:low|price|point|level|wick|value|print)|min(?:imum)? (?:low|price)|low|lows|bottom|floor|trough|lowest)';
const NEW = '(?:(?:brand )?new|fresh)';
const AVERAGE = '(ema|sma|wma|hma)';
const OPEN_IT =
  '(?:open|opening|enter|entering|take|taking|get|getting|start|starting|place|placing|make|making|trigger|fire|grab|initiate|launch|do|hit|go|going|be|put me|hop|jump|step|set up|set|trade|try|want|need|give me|sell|look for|looking for|consider)';
const INTO = '(?:(?:in|into|on|a|an|the|my|some|one|for|with|to|out|up|it|us|me|new|quick|market) )*';
const TRADE = '(?: (?:position|positions|entry|entries|trade|trades|order|orders|side|signal|setup|exposure))*';
const OURS = '(?:(?:out|down|up|off|of|on|the|my|our|this|that|whole|entire|full|complete|from|a|any|open|existing|current) )*';
const HELD =
  '(?:long position|long trade|buy trade|long|longs|position|trade|buy|it|everything|bag|whole thing|thing|all|holding|holdings|coins)';
const LEAVE =
  '(?:close|closing|sell|selling|dump|dumping|unload|liquidate|liquidating|exit|exiting|flatten|flattening|unwind|ditch|offload|get rid|getting rid|get out|getting out|bail|bailing|cash|cashing|pull the plug|step out|drop out|wrap up|(?:take|taking|get|pull)(?= (?:(?:the|my|our|this|whole) )*(?:long|position|trade|it|everything) (?:off|out|down)))';
const AT_ENTRY =
  '(?:(?:my|the|our|your|long|actual|initial|own) )*(?:entry|entry price|entry level|buy price|buying price|purchase price|purchase|fill|fill price|long fill|long entry|cost|cost basis|price paid|price i paid|price i bought at|what i paid|where i (?:buy|bought|got in|get in|enter|entered|went long|am in)|where we (?:buy|enter|got in|get in))';
const ENTRY_CANDLE =
  '(?:(?:the|my|our|that|this|same) )*(?:(?:entry|buy|buying|signal|fill|entry signal|purchase) candle|(?:candle|candlestick) (?:(?:where|on which|that|when|in which|of|which|on) )*(?:(?:i|we|it|my|the|got|get|gets|got me|gets me|am|are|is) )*(?:buy|bought|bought on|buy on|enter|entered|entered on|enter on|entry|purchase|in|filled|filled on|got in|buying)(?: (?:on|in))?)';

/** What a stretch of words is. The longer and rarer come first. */
const WORDS: readonly (readonly [string, string])[] = [
  // Phrases that would fall apart into their words.
  // An amount beside the order is its size.
  [
    `(buy|long|short)(?: (?:about|around|just|like|with|for))* ${N} usd(?:(?: (?:worth of|worth|of|in))|(?= coin_)|(?= (?:when|if|once|whenever|each|after|on|at|every)))`,
    '@$1 @size:$2',
  ],
  [`(?:put|invest|throw|spend) ${N} usd (?:in|into|on|in to)`, '@buy @size:$1'],
  // Bands of another line are never those of Bollinger.
  ['(?:the )?(?:upper|lower|middle|top|bottom|mid) (?:keltner|donchian)(?: (?:channel|band|line))?', '@other-band'],
  ['(?:keltner|donchian)(?: (?:channels?|bands?))?(?: \\([^)]*\\))?', '@other-band'],
  // "At the end of the week" is a day, and not a week later. Which one, nobody said.
  [
    '(?:(?:at|by|on|until|before|near) )?(?:the )?(?:end|close|start|beginning|middle|rest) of (?:(?:the|a|each|every|this|that) )?(?:week|month|day|year|session)',
    '@some-day',
  ],
  // The length of the candles.
  ['daily(?= close)', '@frame:1:day'],
  ['(\\d+) (minute|hour)(?= close)', '@frame:$1:$2'],
  [
    '(\\d+) (minute|hour|day) candle(?= (?:closes?|closed|drops?|falls?|dumps?|rises?|gains?|jumps?|pumps?|is|goes)(?: (?:down|up|by|at|least|more|than|over|lower|higher))* \\d[\\d.]* %)',
    '@frame:$1:$2 @span:1:candle',
  ],
  [
    '(?:(?:on|the|a|an|in|using|use|with|my|for|timeframe|tf|time frame|chart|:|=) )*(\\d+) (minute|hour|day) (?:charts?|time ?frames?|tf)(?: candle)?',
    '@frame:$1:$2',
  ],
  ['(?:timeframe|time frame|tf|charts?|candle size|candle length)(?: (?:is|of|:|=))* (\\d+) (minute|hour|day)(?: candle)?', '@frame:$1:$2'],
  [
    '(?<!(?:last|past|previous|1|one|a|over|within|in|hold|held|holding|for) )(\\d+) (minute|hour|day) candle(?= close)',
    '@frame:$1:$2 @price',
  ],
  ['(?<!(?:last|past|previous|1|one|a|over|within|in|hold|held|holding|for) )(\\d+) (minute|hour|day) candle', '@frame:$1:$2'],
  ['daily (?:charts?|candle|time ?frames?|tf|bars?|basis)|on (?:the )?(?:daily|dailies)', '@frame:1:day'],
  ['hourly (?:charts?|candle|time ?frames?|tf|bars?|basis)|on (?:the )?hourly', '@frame:1:hour'],
  [
    '(?<!(?:hold|holding|held|own|keep) )coin_([A-Za-z0-9]+)(?: (?:on|the|at|,|:))* (1|5|15) minute(?! (?:after|later|ago|before|in a row|or|high|low))',
    '@coin:$1 @frame:$2:minute',
  ],
  [
    '(?<!(?:hold|holding|held|own|keep) )coin_([A-Za-z0-9]+)(?: (?:on|the|at|,|:))* (1|4) hour(?! (?:after|later|ago|before|in a row|or|high|low))',
    '@coin:$1 @frame:$2:hour',
  ],
  [
    '(?<!(?:hold|holding|held|own|keep) )coin_([A-Za-z0-9]+)(?: (?:on|the|,|:))* (?:1 day|daily|dailies)(?! (?:after|later|ago|before|in a row|or|high|low|vwap|at \\d))',
    '@coin:$1 @frame:1:day',
  ],
  ['(?<!(?:hold|holding|held|own|keep) )coin_([A-Za-z0-9]+)(?: (?:on|the|,|:))* hourly', '@coin:$1 @frame:1:hour'],
  ['(?<!(?:in|within|over|last|past|previous|after|for|hold|every) )(1|5|15) minute coin_([A-Za-z0-9]+)', '@coin:$2 @frame:$1:minute'],
  ['(?<!(?:in|within|over|last|past|previous|after|for|hold|every) )(1|4) hour coin_([A-Za-z0-9]+)', '@coin:$2 @frame:$1:hour'],
  ['(?<!(?:in|within|over|last|past|previous|after|for|hold|every) )(?:1 day|daily) coin_([A-Za-z0-9]+)', '@coin:$1 @frame:1:day'],
  ['hourly(?= volume)', '@frame:1:hour'],
  // Remarks of one kind: they say how it feels and nothing one could test.
  [
    '(?:chase|chasing|fade|fading|buy|catch|play|playing|ride) the (?:breakout|pump|rip|move|rally|dip|momentum|volume spike)(?= (?:and|:|,|by|;))',
    '',
  ],
  ['(?:the )?same (?:amount|size|stake) (?:every|each) (?:time|trade)', ''],
  ['1 condition is enough(?: to)?', ''],
  ['wait until|first(?= ,)|first(?= then)|(?<= , )first', ''],
  ['before (?:i |we )?(?=(?:buy|buying|going long|go long|entering|long|shorting)(?: |$))', ''],
  ['(?:the )?(?:utc )?clock (?:hits|reads|strikes|says|shows|reaches|is at)', ''],
  ['from (?:down|red|bearish)', '@from:below'],
  ['from (?:up|green|bullish)', '@from:above'],
  ['crossover(?= \\d)', '@cross @up'],
  ['(\\d+) (candle|day|hour|week) breakout', '@new-high:$1:$2'],
  ['they', '@price'],
  ['arrives?(?: (?:at|to))?', '@touch'],
  ['(?:i|you|we) lose(?= \\d)', '@loss'],
  [
    '(?:and )?(?:size|sizing|sized)(?: (?:it|every|each|the|my|position|positions|trade|trades|like that|accordingly))* (?:off|from|by|based on|using|depends? on|depending on|to fit|follows from|according to)(?: (?:the|my))? stop(?: (?:distance|loss))?|size (?:depend|depends|follows)(?: on)?(?: (?:the|my))? stop|(?:and )?size accordingly',
    '@sized',
  ],
  [
    'cut (?:my |the )?(?:losses|loss)|cut (?:it |the trade |the position |my long )?(?=(?:at )?(?:minus |down )?\\d+(?:\\.\\d+)? %)(?:at)?',
    '@stop',
  ],
  ['take(?= \\d+(?:\\.\\d+)? % (?:[.,|;/]|or|and|profit))', '@target'],
  ['/(?= (?:plus|minus) \\d)', '@or'],
  [
    'cut (?:it|the long|the trade|the position|my long)|(?:long|position|trade) (?:off|out|closed)|out of (?:it|the trade|the long)',
    '@exit',
  ],
  ['cut', '@exit'],
  ['(?:goes |moves |pushes |breaks |crossed |crosses |crossing |cross )?(?:to|on|off) (?:the )?upside', '@cross @up'],
  ['(?:goes |moves |breaks |crossed |crosses |crossing |cross )?(?:to|on|off) (?:the )?downside', '@cross @down'],
  ['bullish(?: (?:ema|sma|macd))? cross(?:over|ing)?|golden cross', '@up @cross'],
  ['bearish(?: (?:ema|sma|macd))? cross(?:over|ing)?|death cross', '@down @cross'],
  ['crossunder|crosses down|cross down', '@cross @down'],
  ['(?:a |the )?second (red|green)(?: candle)?(?: in a row)', '@streak:2:$1'],
  ['(?:a |the )?(?:third|3rd) (?:straight |consecutive )?(red|green)(?: candle)?(?: in a row)?', '@streak:3:$1'],
  [`(?:rolling )?${N} (hour|day|candle) (?:return|change|move|performance|roc)`, '@span:$1:$2 @change'],
  [`(\\d+) candle range (?:breaks?|breakout)(?: (?:to the|to|on the))? (?:downside|down|lower)`, '@new-low:$1'],
  ['(?:the )?(?:time|age|duration) (?:in|of) (?:the |my )?(?:trade|position|long)', '@hold'],
  ['(?:after|past|for) (?:a|one|the) (?:full |whole )?(day|hour|week)', '@span:1:$1 @hold'],
  [
    '(?:the|that|this|every|at the)(?: (?:very|exact))? (?:moment|minute|instant|point|second(?! (?:red|green|candle|consecutive|straight|one|time|day|close|in a row|higher|lower|touch|cross)))(?: (?:that|when|where|in time))?|as soon as|right (?:when|as|after|then|there)',
    '',
  ],
  ['(?:holds?|holding|held)(?= (?:above|below|under|over|beneath|underneath|north|south|higher|lower))', ''],
  ['at most (\\d+(?:\\.\\d+)?) % away', '@furthest:$1'],
  [
    '(?:reaches|equals|is at|at|hits|touches|equal to|meets|is) or (?=(?:falls |drops |goes |is |climbs |rises |moves |trades )*(?:above|below|over|under|beneath|exceeds|higher|lower|beyond))',
    '',
  ],
  [
    '(?:monday|mon) (?:to|through|thru|till|until|;|and) (?:friday|fri)(?: only)?|(?:only )?(?:(?:on|during) )?(?:the )?(?:weekdays?|business days?|working days?)(?: only)?|(?:(?:but|and) )?(?:not|never|no|skip|skipping|ignore|except)(?: (?:on|during|over|the|trades?|entries|buys))* weekends?',
    '@weekdays',
  ],
  ['(\\d\\d?) ?(am|pm)(?: (?:utc|gmt))?', '@hour:$1:$2'],
  ['(\\d\\d?)(?: (?:utc|gmt))(?: sharp)?', '@hour:$1:'],
  ['(?:at )?(?:12 )?midnight(?: (?:utc|gmt))?', '@clock:00:00'],
  [
    '(?:(?:maximum|max|time|timed|time based|time-based|bar count|candle count|a) )*(?:hold|holding time|holding period|time limit|time stop|time exit|time-based exit|holding|held|hold time|age|elapsed|elapse|passed|have passed|gone by|old|days in)',
    '@hold',
  ],
  // Lines.
  [
    `(?:rsi|relative strength index|relative strength)(?: \\( ?(\\d+) ?\\)| (\\d+)(?= (?:is|<|>|below|above|under|over|crosses|drops|falls)))`,
    '@osc:rsi:$1$2',
  ],
  ['(\\d+)(?: candle)? (?:rsi|relative strength index)', '@osc:rsi:$1'],
  [
    '(?:rsi|rsis|rsii|relative strength index|relative strength)(?: (?:indicator|reading|readings|value|values|number|level|line|score|print))*',
    '@osc:rsi:',
  ],
  ['(?:the )?adx(?: (?:indicator|reading|value|number|level|line))*', '@osc:adx:'],
  ['(?:slow |fast )?(?:stochastics?|stoch)(?: (?:oscillator|%? ?k|line|value|reading))*', '@osc:stochastic:'],
  ['macd(?: (?:line|main line|itself))?', '@macd'],
  ['(?:its |the )?signal line|(?<=@macd\\S (?:\\S+ )*)(?:its |the )?signal', '@signal'],
  [
    `(?:average|mean|normal|usual|typical)(?: trading)? volume (?:(?:of|over|for|across|from|in) )*(?:the )?(?:${LAST} )?(\\d+) candle`,
    '@volume-average:$1',
  ],
  [`(\\d+) candle(?: (?:moving|simple))? (?:average|mean|avg) volume`, '@volume-average:$1'],
  [`(\\d+) candle volume (?:average|mean|avg|norm|sma)`, '@volume-average:$1'],
  [`(?<=\\b@?volume\\b.*)(\\d+)(?: candle| period)?(?: moving| simple)? (?:average|mean|avg|norm|sma)(?: volume)?`, '@volume-average:$1'],
  [
    `(?<=\\b@?volume\\b.*)(?:average|mean|avg|norm|normal)(?: (?:of|over|for|across|from|in))+(?: the)?(?: ${LAST})? (\\d+) candle`,
    '@volume-average:$1',
  ],
  ['(?:the |its |trading )?volume', '@volume'],
  [`${N} (?:times?|x|fold)(?! (?:in a row|in succession))|(?:more than )?(?:double|twice)`, '@times:$1'],
  ['(\\d+)(?: (?:/|and|x|over|vs|versus))+ (\\d+)(?: candle)? (ema|sma)', '@average:$3:$1 @average:$3:$2'],
  ['(ema|sma) (\\d+)(?: (?:/|and|x|over|vs|versus))+ (\\d+)', '@average:$1:$2 @average:$1:$3'],
  ['(\\d+)(?: candle)? simple(?: (?:average|ma|moving average|line))?', '@average:sma:$1'],
  ['(\\d+)(?: candle)? exponential(?: (?:average|ma|moving average|line))?', '@average:ema:$1'],
  [`${AVERAGE}(?: (?:line|length|of|with length|period))* \\(? ?(\\d+)(?: \\))?(?: (?:line|candle|period))?`, '@average:$1:$2'],
  [`(\\d+) (day|hour|week) ${AVERAGE}(?: line)?`, '@average:$3:$1:$2'],
  [`(\\d+)(?: candle)? ${AVERAGE}(?: line)?`, '@average:$2:$1'],
  [
    '(?:the )?(?:(?:daily|todays?|today|session|intraday|days?|day reset) )?(?:vwap|volume weighted average price)(?: (?:line|of the day|of today|that resets (?:each|every) day))?',
    '@vwap',
  ],
  ['(?:the )?super ?trend(?: (?:indicator|line|signal))?(?: \\( 10 , 3 \\))?', '@supertrend'],
  [
    'yesterdays (?:high|top|peak)|(?:the )?(?:high|top|peak) (?:of|from) yesterday|(?:previous|prior) days? high|(?:the )?(?:high|top) of the (?:previous|prior) day',
    '@yesterday:high',
  ],
  [
    'yesterdays (?:low|bottom)|(?:the )?(?:low|bottom) (?:of|from) yesterday|(?:previous|prior) days? low|(?:the )?low of the (?:previous|prior) day',
    '@yesterday:low',
  ],
  [
    '(?:the )?(?:upper|top|higher|high|up|outer upper)(?: (?:side of the|edge of the))? (?:bollinger|bb)(?: (?:band|bands|line))?|(?:the )?(?:bollinger|bb)s? (?:upper|top|up|high|higher)(?: (?:band|line))?|(?:the )?(?:upper|top) band(?: (?:of|on|from) (?:the )?(?:bollinger|bb)s?(?: bands?)?)?|(?:the )?top of (?:the )?(?:bollinger|bb)s?(?: bands?)?',
    '@band:upper',
  ],
  [
    '(?:the )?(?:lower|bottom|low|down)(?: (?:side of the|edge of the))? (?:bollinger|bb)(?: (?:band|bands|line))?|(?:the )?(?:bollinger|bb)s? (?:lower|bottom|low|down)(?: (?:band|line))?|(?:the )?(?:lower|bottom) band(?: (?:of|on|from) (?:the )?(?:bollinger|bb)s?(?: bands?)?)?|(?:the )?bottom of (?:the )?(?:bollinger|bb)s?(?: bands?)?',
    '@band:lower',
  ],
  [
    '(?:the )?(?:middle|mid|centre|center)(?: (?:bollinger|bb))? (?:band|line)|(?:the )?(?:bollinger|bb)s? (?:middle|mid|basis)(?: (?:band|line))?',
    '@band:middle',
  ],
  // The candle one bought on, before any other candle.
  [
    `(?:the )?(?:low|bottom|lowest point|lowest price|minimum|lowest wick)(?: (?:printed|made|set))? (?:of|on|from) ${ENTRY_CANDLE}|${ENTRY_CANDLE}s? (?:low|bottom|lowest point|minimum|lowest price)`,
    '@entry-low',
  ],
  // The highest and the lowest of some candles.
  [
    `(?:a |the )?${NEW} (?:${TOP}|top) ${SPAN}|(?:a |the )?${NEW} (\\d+)(?: ${CANDLE})? (?:high|top)|(?:a |the )?(\\d+)(?: ${CANDLE})? ${NEW} high`,
    '@new-high:$1$3$5:$2$4$6',
  ],
  [
    `(?:a |the )?${NEW} (?:${FLOOR}|bottom) ${SPAN}|(?:a |the )?${NEW} (\\d+)(?: ${CANDLE})? (?:low|bottom)|(?:a |the )?(\\d+)(?: ${CANDLE})? ${NEW} low`,
    '@new-low:$1$3$5:$2$4$6',
  ],
  [`(?:any |the |a )?${TOP}(?: (?:reached|seen|hit|set|made))? ${SPAN}`, '@highest:$1:$2'],
  [`(?:any |the |a )?${FLOOR}(?: (?:reached|seen|hit|set|made))? ${SPAN}`, '@lowest:$1:$2'],
  [`(?:any |the |a )?(?:${LAST} )?(\\d+) ${CANDLE} (?:highest high|high|top|peak|highs|ceiling|max high)`, '@highest:$1:$2'],
  [`(?:any |the |a )?(?:${LAST} )?(\\d+) ${CANDLE} (?:lowest low|low|bottom|lows|floor)`, '@lowest:$1:$2'],
  // Candles.
  [
    `(\\d+) (?:(?:straight|consecutive|successive|back to back) )*(?:(candle|day) )?(?:(?:straight|consecutive|successive|back to back) )*(?:higher|rising) (?:candle )?(?:close|closes|closing prices)`,
    '@streak:$1:up:$2',
  ],
  [
    `(\\d+) (?:(?:straight|consecutive|successive|back to back) )*(?:(candle|day) )?(?:(?:straight|consecutive|successive|back to back) )*(?:lower|falling) (?:candle )?(?:close|closes|closing prices)`,
    '@streak:$1:down:$2',
  ],
  [`(\\d+) (?:(?:straight|consecutive|successive|back to back|full) )*(?:red|bearish|down)(?: (candle|ones?|day))?`, '@streak:$1:red:$2'],
  [`(\\d+) (?:(?:straight|consecutive|successive|back to back|full) )*(?:green|bullish|up)(?: (candle|ones?|day))`, '@streak:$1:green:$2'],
  ['(?:a |the )?bullish engulfing(?: (?:candle|pattern|setup))?', '@shape:bullish engulfing'],
  ['(?:a |the )?bearish engulfing(?: (?:candle|pattern|setup))?', '@shape:bearish engulfing'],
  ['(?:a |the )?hammer(?: (?:candle|pattern|candlestick))?', '@shape:hammer'],
  ['(?:the |a |its )?(?:candle )?(?:(?:is|was|closes|closed|prints|closing) )?(?:green(?: candle)?|bullish candle)', '@green'],
  ['(?:the |a |its )?(?:candle )?(?:(?:is|was|closes|closed|prints|closing) )?(?:red(?: candle)?|bearish candle)', '@red'],
  // Numbers.
  ['from (?:below|under|<|underneath|beneath|the bottom(?: side)?|down below)', '@from:below'],
  ['from (?:above|over|>|the top(?: side)?|higher up)', '@from:above'],
  [`${N} % of(?= (?:the |its |that |my |what |where )*(?:price|high|highest|low|lowest|top|peak|@(?!account)))`, '@share:$1'],
  [
    `${N} (?:of )?(?:times )?(?:average true ranges?|atrs?)(?: \\(? ?14 ?\\)?)?(?: units?)?|(?:the )?(?:14 candle )?atr(?: 14| \\( 14 \\))? (?:times|multiplier) ${N}|@times:${N}${T}(?: (?:the|a))?(?: 14 candle)? (?:average true ranges?|atrs?)(?: \\(? ?14 ?\\)?)?`,
    '@atr:$1$2$3',
  ],
  [
    `${N} r(?: multiple| reward)?|(?:reward risk|risk reward|reward to risk)(?: (?:of|ratio))* (?:${N}:1|1:${N})|${N}:1(?: (?:reward risk|r))?|1:${N}(?: (?:risk reward|r))?`,
    '@r:$1$2$3$4$5',
  ],
  [`@times:${N}${T} (?:(?:what|the|that|my|i|im|am|we|of|initial) )*(?:risk|risking|risked|stop|stop distance|stop loss)`, '@r:$1'],
  [`@times:${T} (?:(?:what|the|that|my|i|im|am|we|of|initial) )*(?:risk|risking|risked|stop|stop distance|stop loss)`, '@r:2'],
  [
    `${N} % (?:of|the)(?: (?:the|my|our))* (?:buy price|entry price|entry|fill|fill price|price i paid|what i paid|what i bought at|purchase price|cost)`,
    '@of-entry:$1',
  ],
  [`(?:minus|down|negative) ${N} %|- ${N} %`, '@down @percent:$1$2'],
  [`plus ${N} %`, '@up @percent:$1'],
  [
    `${N} %(?: or (?:more|worse|bigger|greater|larger|further|deeper|better|beyond|lower|below|less(?= than minus))(?: than that)?)?`,
    '@percent:$1',
  ],
  [`${N} usd|usd ${N}`, '@usd:$1$2'],
  ['(?:(?:at|on) )?(\\d\\d?):00 ?(am|pm)(?: (?:utc|gmt))?', '@hour:$1:$2'],
  ['(?:(?:at|on) )?(\\d\\d?):(\\d\\d)(?: ?(?:utc|gmt|z))?(?: time)?', '@clock:$1:$2'],
  [
    '(?:all )?(?:(?:in|within) )?(?:(?:one|1|a|any|this|the|just) )?(?:single|individual|one|1)(?: single| individual)? candle(?: alone)?(?! (?:high|low|in a row))',
    '@span:1:candle',
  ],
  [
    `(?:(?:in|within|over|inside|across|during|on|for|versus|vs|the|a|any|space|of|rolling|window) )*(?:${LAST} )?${N} (minute|hour|day|week|month|candle)(?: (?:ago|back|earlier|period|window|span|stretch|time))?`,
    '@span:$1:$2',
  ],
  [`(?:(?:in|within|over|inside|during|the) )+(?:a |one |the )?(?:${LAST} )?(?:single )?(day|hour|week)`, '@span:1:$1'],
  ['(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?', '@day:$1'],
  ['(?:(?:every|each|per) (?:single )?day|daily|once a day|all days|seven day a week)', '@daily'],
  ['(?:(?:every|each) week|weekly|once a week|per week|a week)', '@weekly'],
  // Stops, targets, sizes.
  [
    `(?:${LAST} )?(?:(?:highest|best|top|peak|running) (?:price|high|point|level|value)|peak|run up)(?: (?:it|we|i|has|have|been|reached|hit|seen|made|got|get|trades?|its|traded|price|worth|ever|so far|did|sees?) ?)*`,
    '@best',
  ],
  [
    '(?:(?:since|after|from|once|during|starting at|starting from|as of) )+(?:(?:i|we|the|my|our|it|a|have|am|was) )*(?:buy|buying|bought|entry|entering|entered|in|got in|get in|into|opened|opened it|opening|opening it|purchase|long|position|trade|fill|filled|went long|are in|open)(?: (?:it|in|long|the trade|the position))?',
    '@since-entry',
  ],
  ['(?:trailing|trail|trails|follow|follows|following|track|tracks|tracking|ratchet)', '@trail'],
  [
    '(?:stop ?loss|stop lose|stops? me out|stopped out|stop out|stops?|sl|tsl|loss cutoff|downside cutoff|cutoff|stop price|stop level)',
    '@stop',
  ],
  ['(?:take profit|profit target|tp|sell target|price target|target|targets|limit target|profit goal|goal)', '@target'],
  ['(?:in |of )?(?:profits?|gains?|winner|win|in the green|return|upside|the good)', '@profit'],
  ['(?:in |of |at )?(?:a )?(?:loss|losses|loser|in the red|drawdown|downside)', '@loss'],
  ['(?:the |my |our )?(?:account|equity|balance|capital|portfolio|bankroll|funds|wallet|stack|bank|pot|my money|money)', '@account'],
  ['(?:risk|risking|risks|risked|at risk)', '@risk'],
  [
    '(?:(?:in|on|into|for|with|put) )*(?:(?:per|each|every|any|a single|one|a) )+(?:single )?(?:trade|trades|position|positions)|(?:(?:per|each|every) )+(?:entry|time|order|buy|shot)|position size|trade size|bet size|order size|sizing|size',
    '@each',
  ],
  ['(?:entry|enter)(?= (?::|when|if|once|on|long|buy|short|trigger|signal|rule|condition))|(?<=(?:for|my) )entry(?= (?:i|:|,))', ''],
  [
    `(?<=(?:below|under|beneath|underneath|above|over|from|off|minus|plus) )(?:(?:the|my|our) )?(?:buy|long|long fill)(?: price)?`,
    '@entry',
  ],
  [`${AT_ENTRY}`, '@entry'],
  // Orders.
  [
    `(?!sell short|selling short)(?:${LEAVE}|cover|covering) ${OURS}(?:short|shorts)(?: (?:position|trade|out|off|down|it))*|cover(?:ing)?(?: (?:it|them|the trade|the position))?|buy(?:ing)? (?:it |them )?back`,
    '@exit @covers',
  ],
  [`(?:${LEAVE} )${OURS}(?:${HELD})(?: (?:out|off|down|entirely|completely|up|the table|at market|in full))*`, '@exit'],
  [
    '(?:(?:take|get|kick|pull) (?:me|us|it|the trade|the position|this|that) (?:out|off|flat)(?: the table)?|(?:get|go|be|getting|going) (?:flat|out)|bail(?:ing)?(?: out)?|cash(?:ing)? out|step out|(?:im|i am|we are|were|id be|i want|i want to be|want) (?:out|done|gone|flat)|pull the plug|ring the register|take the exit|hit sell|time to (?:get out|sell|exit)|(?:my |the )?way out|get out|close out|sell(?! short)|selling(?! short)|exit|exits|exiting|(?:hold|stay in|stay long|keep it|hold it|hold on)(?: it)? until|close(?= (?:when|if|once|after|at))|out(?= (?:at|when|if|once|after|on))|liquidate|liquidation|flatten|unwind|dump(?= (?:when|if|once|at)))',
    '@exit',
  ],
  [
    `${OPEN_IT} ${INTO}(?:short|shorts)${TRADE}|(?:short|shorting|shorts|fade it short|sell short|selling short|(?<=^|[,:] )s(?= (?:when|if|on|at|after|@)))${TRADE}`,
    '@short',
  ],
  [
    `${OPEN_IT} ${INTO}(?:long|longs|buy|buys|bid|buyer)${TRADE}(?: (?:it|some|there|here|one|in|them))?|(?:pick|scoop|snap|load)(?: (?:it|some|one|a bit|a few))? up(?: (?:it|some))?|(?:enter |open )?(?:buy|buying|long|longs|longing|accumulate|bid|l)${TRADE}(?: (?:it|some|there|here|one|in|them|the dip|dips))?`,
    '@buy',
  ],
  // "Comes back down to the 20 EMA" touches it.
  ['(?:back )?(?:on|in)?to(?= (?:the |its |that )*@(?:average|band|vwap))', '@touch'],
  ['(?:turns?|turned|turning|changes?|changed|changing)', '@turns'],
  // Movement. "Goes above" is a movement and a side; "is above" only a side.
  [
    '(?:cross(?:es|ing|ed)?|through|thru|across|regains?|reclaims?|cross ?over|crossover|crossing over|xover|overtakes?|intersects?|flips?|flipped|flipping|switch(?:es)?|cuts?|cutting)',
    '@cross',
  ],
  [
    '(?:touch(?:es|ing|ed)?|tags?|tagging|kiss(?:es)?|taps?|tapping|hits?|hitting|reach(?:es|ed|ing)?|contact|meets?|meeting|tests?(?= the (?:@|upper|lower)))',
    '@touch',
  ],
  [
    '(?:breaks?|breaking|broke|breakout|break out|takes? out|taking out|taken out|clears?|clearing|busts?|punch(?:es)?|smash(?:es)?|blasts?)',
    '@break',
  ],
  ['(?:closes?|closing|closed|finish(?:es|ed)?|settles?|settled|shuts?|ends?|ending|finishing|closing price)', '@close'],
  [
    '(?:beats?|tops|leads|(?:more|bigger|greater|higher|larger)(?= (?:then|\\d))|more than|greater than|bigger than|higher than|larger than|better than|in excess of|north of|above|over|past|beyond|exceeds?|exceeding|on top of|at least|or (?:anything |any |a )?(?:more|above|higher|over|better|greater)(?: price)?(?! (?:(?:the|its|a|my) )*(?:@(?!buy|short|exit)|\\d|coin_))|and (?:over|above|up|higher)|upwards?(?= (?:is|of)|$)|>=?)',
    '@above',
  ],
  [
    '(?:(?:less|lower|smaller)(?= \\d)|less (?:than|then)|lower (?:than|then)|smaller than|cheaper than|south of|below|under|beneath|underneath|sub|at most|or (?:anything |any |a )?(?:less|below|lower|under|cheaper|beneath|underneath|down|smaller)(?: (?:price|than this|than that))?(?! (?:(?:the|its|a|my) )*(?:@(?!buy|short|exit)|\\d|coin_))|and (?:below|under|lower)|<=?)',
    '@below',
  ],
  [
    '(?:goes up|moves up|going up|coming up|comes up|come up|went up|rises?|rising|rose|climbs?|climbing|jumps?|pops?|gains?|surges?|rall(?:y|ies)|pumps?|pushes|recovers?|recovering|bounces?|upwards?|up|to the upside|upside|higher|increases?|gets back up|turns (?:up|green|bullish)|gone up)',
    '@up',
  ],
  [
    '(?:pulls? ?back|pulling back|pullbacks?|retraces?|retracement|retracing|dips? back|comes? back down|eases? down|drops? back)',
    '@pullback',
  ],
  [
    '(?:goes down|moves down|going down|coming down|comes down|come down|came down|falls?|falling|fell|fallen|drops?|dropping|dropped|dips?|dipping|dipped|slides?|sliding|sinks?|slips?|declines?|declined|plunges?|plunged|tanks?|dumps?|dumped|sells off|selloff|sell off|sold off|flush|crash(?:es)?|loses?|lost|sheds?|knocked off|down|to the downside|lower|off|decreases?|turns (?:down|red|bearish)|gone down)',
    '@down',
  ],
  [
    '(?:continue|goes?|going|moves?|moving|comes?|coming|gets?|getting|heads?|swings?|returns?|returning|back|came|went|pass|passes|passing|push|slips)',
    '@moves',
  ],
  // Between.
  [
    '(?:and|plus|together with|along with|combined with|at the same time as|as well as|with|whose|(?<!a )while|as long as|provided|assuming|but only if|but only when|only if|only while|given|&|also|both)',
    '@and',
  ],
  ['(?:or|either)', '@or'],
  ['(?:the )?candle', '@price:candle'],
  ['(?:the )?(?:price|market|thing|coin_[A-Za-z0-9]+ price)', '@price'],
  ['coin_([A-Za-z0-9]+)', '@coin:$1'],
  ['(\\d+(?:\\.\\d+)?)', '@number:$1'],
  ['flat(?= @usd)', ''],
  ['out|flat', '@exit'],
  ['/', '@slash'],
];
/** What people put around a rule and what changes nothing about it. */
const EMPTY = new Set(
  (
    'a an the my our your this that these it its i we you me us im id ill ive weve youre were lets let to of on in at for by as is are was be been being am do does ' +
    'has have had will would could can should may might shall please just right exactly basically so then thats theres what if when whenever once after where soon moment ' +
    'instant time every each any want wanna like need looking look see watch wait try test testing check run backtest simulate use using make making give set put place ' +
    'signal trigger rule setup condition conditions criteria idea strategy there here now value reading level line indicator mark zone area territory about around roughly ' +
    'sits sitting sit stays stay staying remains remaining remain stands stand standing reads read trades trading trade hangs hanging keeps prints print printing shows show still get gets got ' +
    'oversold overbought strictly well yeah uh um ok okay hey hi maybe really simply actually fully completely automatically always from than which who also ' +
    'enough me signals entry go happen happens occurs appears appear form forms row consecutive straight running back-to-back succession streak string series trio ones ' +
    'worth much amount level percent said some only keep move position order orders buyer clean actual full new sure thing things works work better good sense great way would-be ' +
    'pay book booking lock locking secure grab aim aiming go shoot shooting looking set fixed hard protective minimum min upside distance long-term placed sitting tuck throw add paired ' +
    'utc gmt sharp dot stroke entire side action direction entry anywhere anything count schedule bracket protect alone already start cue recurring filter seeing true ' +
    'both appearance formation appears print sets lies most say max later done main current one all no-brainer ticker charts chart timeframe depend exclusively r return opening them'
  ).split(' '),
);

/** What people say beside an idea: whom they have it from, how it feels, what they hope. */
const TALK = new Set(
  (
    'honestly friend friends buddy guy guys brother dad mom boss wife husband people everyone everybody somebody someone folks says saying swears told tells heard thinks think thought believe believes ' +
    'feel feels feeling hate love loves hope hoping guess guessing curious wonder wondering wondered know knows see interested interesting boring simple fancy nothing crazy stupid dumb smart clever ' +
    'profitable profitably profit-able viable realistic worthwhile worth decent solid nice cool safe risky aggressive conservative classic typical standard basic plain chill easy quick lazy ' +
    'altcoin altcoins crypto cryptocurrency coins stablecoin stablecoins usdt usdc cash portfolio-wise perp perps perpetual perpetuals futures spot binance bybit hyperliquid exchange ' +
    'scalp scalps scalping scalper swing swings swinging trader traders investor momentum reversion mean-reversion breakout-style trend-following follower following system bot algo script plan approach method play ' +
    'performance performed perform performs results result outcome historically history past backtested backtests stats statistics numbers winrate drawdown-wise does did done doing would ' +
    'tell give let help show figure find check checking compare whats hows wheres gimme gonna gotta maybe perhaps probably possibly basically essentially literally honestly frankly personally ' +
    'today tonight nowadays lately recently finally eventually suddenly quickly totally kind sorta kinda bit little stuff things anyway though although because cause since-ive ' +
    'alright alrighty cheers thanks thank thx plz bro dude man mate lol haha hmm oh ah well-known famous popular bullish-looking hi hello yo hey team there'
  ).split(' '),
);
/** Whether the reader may leave this word out as one that changes nothing. */
export const isSmallTalk = (word: string): boolean => TALK.has(word) || EMPTY.has(word) || isFiller(word);
/** With one of these in it a stretch says something else than its other words. */
const TURNS =
  /\b(?:not|no|never|dont|doesnt|didnt|isnt|arent|wont|cant|without|unless|except|avoid|skip|skipping|ignore|but|instead|otherwise|rather|other|half|halves|quarter|third|thirds|partial|partially|rest|again|another|more|add|adding|scale|scaling|every|each|between|nearly|almost|barely|versus|than|which|who|whose|its own|same)\b/;

const compiled = WORDS.map(([source, to]) => [new RegExp(`(?<=^| )(?:${source})(?= |$)`, 'g'), to] as const);

/** One word or a few of a sentence: what they are, and as they were said. */
interface Heard {
  readonly token: Token;
  readonly said: string;
}
/** The words of one sentence as what they are. '?' is a word that is not known, '' one that changes nothing, 'talk' one about nothing one could test. */
function heardIn(sentence: string): Heard[] {
  const said: string[] = [];
  const back = (text: string): string =>
    text.replace(new RegExp(`@\\S*?(${T})`, 'g'), (_, sign: string) => said[sign.charCodeAt(0) - SIGN] ?? '');
  let s = sentence;
  for (const [pattern, to] of compiled)
    s = s.replace(pattern, (all: string, ...groups: (string | number | undefined)[]) => {
      let words = back(all);
      return to.replace(/@\S+/g, (token) => {
        said.push(words);
        words = '';
        return `${token.replace(/\$(\d)/g, (_, n: string) => String(groups[Number(n) - 1] ?? ''))}${String.fromCharCode(SIGN + said.length - 1)}`;
      });
    });
  return s.split(' ').flatMap((word): Heard[] => {
    if (word === '') return [];
    if (word === ',') return [{ token: ['comma'], said: ',' }];
    if (!word.startsWith('@'))
      return [{ token: [word === ':' || word === '=' || EMPTY.has(word) ? '' : TALK.has(word) ? 'talk' : '?'], said: word }];
    const [kind = '', ...of] = word.slice(1, -1).split(':');
    return [{ token: [kind, ...of], said: back(word) }];
  });
}

/** What one stretch between two joints is about. */
class Piece {
  private readonly seen = new Set<string>();
  readonly all: readonly Token[];
  /** `given`: with what was said twice. */
  constructor(readonly given: readonly Token[]) {
    const once = new Set<string>();
    // Said twice is said once. Two numbers are two, also when they are the same.
    this.all = given.filter((t) => {
      const is = t.join(':');
      if (once.has(is) && !/^(?:number|usd|percent|span|atr|r)$/.test(t[0])) return false;
      once.add(is);
      return true;
    });
  }
  has(...kinds: readonly string[]): boolean {
    return kinds.some((kind) => this.all.some(([k]) => k === kind));
  }
  get(kind: string): readonly string[] | null {
    const found = this.all.filter(([k]) => k === kind);
    const [one] = found;
    if (one === undefined || found.length > 1) return null;
    this.seen.add(kind);
    return one.slice(1);
  }
  /** Whether nothing else stands in it than these. */
  only(...kinds: readonly string[]): boolean {
    return this.all.every(([k]) => kinds.includes(k));
  }
  at(kind: string): number {
    return this.all.findIndex(([k]) => k === kind);
  }
}
const MOVES = ['cross', 'break', 'up', 'down', 'moves'];
const SIDES = ['above', 'below'];
const FREE = ['price', 'close', 'from', ...MOVES, ...SIDES];

/** The side a rule speaks of: "above" and what goes up, "below" and what goes down. Nothing where it speaks of both. */
function sideOf(p: Piece): 'above' | 'below' | null {
  const from = p.get('from');
  const [up, down] = [p.has('above', 'up') || from?.[0] === 'below', p.has('below', 'down', 'pullback') || from?.[0] === 'above'];
  return up === down ? null : up ? 'above' : 'below';
}
/** Which way a move goes. "A fall of 5% or above" is a fall. */
function wayOf(p: Piece): 'up' | 'down' | null {
  const [up, down] = [p.has('up', 'profit'), p.has('down', 'loss', 'pullback')];
  return up === down ? null : up ? 'up' : 'down';
}
/** "It is below and then goes above": the second one counts, where it moves at all. */
const twice = (p: Piece): 'above' | 'below' | null =>
  p.has(...MOVES) && !p.has('up', 'down') ? (p.at('below') < p.at('above') ? 'above' : 'below') : null;
/** "is above", "crosses above", "closes above". */
function relation(p: Piece): string | null {
  const side = sideOf(p);
  if (side === null) return null;
  if (p.has(...MOVES)) return `crosses ${side}`;
  return p.has('close') ? `closes ${side}` : `is ${side}`;
}
const oscillator = (of: readonly string[]): string => [of[0] ?? '', of[1] ?? ''].join(' ').trim();

type Rule = (p: Piece) => string | null;
/** The rules there are. Each says which words it is made of, and that no others stand beside them. */
const RULES: readonly Rule[] = [
  // "Below 30 on the RSI", "the RSI climbs over 30", "under 30 and then back above".
  (p) => {
    const said = p.all.flatMap(([k, n = '']) => (k === 'number' ? [n] : []));
    const osc = p.get('osc');
    // "RSI 2 crosses below 10": the first number is its length, where it stands right behind it and the side comes after.
    const isLength =
      said.length === 2 &&
      osc !== null &&
      (osc[1] ?? '') === '' &&
      p.at('number') === p.at('osc') + 1 &&
      Math.max(p.at('above'), p.at('below'), p.at('cross')) > p.at('number');
    const levels = new Set(isLength ? said.slice(1) : said);
    const [who, level] = [isLength ? [osc[0] ?? '', said[0] ?? ''] : osc, levels.size === 1 ? [...levels] : null];
    if (who === null || level === null || !p.only('osc', 'number', 'close', 'from', ...MOVES, ...SIDES)) return null;
    // "From below 30 to above 30".
    const from = p.get('from');
    if (from !== null && p.has(...SIDES)) {
      const isUp = from[0] === 'below';
      return p.has(isUp ? 'above' : 'below') && !p.has(isUp ? 'below' : 'above', isUp ? 'down' : 'up')
        ? `${oscillator(who)} crosses ${isUp ? 'above' : 'below'} ${level[0]}`
        : null;
    }
    if (p.has('above') && p.has('below')) {
      const isBack = p.at('below') < p.at('above');
      if (p.has(isBack ? 'down' : 'up')) return null;
      return `${oscillator(who)} crosses ${isBack ? 'above' : 'below'} ${level[0]}`;
    }
    const side = sideOf(p);
    if (side === null || !p.has('from', ...SIDES)) return null;
    // "75 < RSI" is an RSI above 75.
    const isTurned = p.at('number') < p.at(side) && p.at(side) < p.at('osc');
    if (isTurned) return p.has(...MOVES) ? null : `${oscillator(who)} is ${side === 'above' ? 'below' : 'above'} ${level[0]}`;
    return `${oscillator(who)} ${p.has(...MOVES) ? 'crosses' : 'is'} ${side} ${level[0]}`;
  },
  // "Down 5% in 24 hours".
  (p) => {
    const [part, span] = [p.get('percent'), p.get('span')];
    if (
      part === null ||
      span === null ||
      !p.only('percent', 'span', 'change', 'up', 'down', 'pullback', 'price', 'close', 'moves', 'touch', 'loss', 'profit', ...SIDES)
    )
      return null;
    const way = wayOf(p);
    // "A change below minus 5%" is a fall, "above minus 5%" is nothing one says.
    if (way === null || (p.has('change') && p.has(way === 'up' ? 'below' : 'above'))) return null;
    const time = span[1] === 'candle' && span[0] === '1' ? 'one candle' : `${span[0]} ${span[1]}`;
    return `price ${way === 'up' ? 'rises' : 'falls'} ${part[0]} % in ${time}`;
  },
  // "5% under its 20 day average", "10% off the 30 day high".
  (p) => {
    const part = p.get('percent');
    if (part === null || !p.only('percent', 'average', 'highest', 'lowest', 'price', 'up', 'down', 'pullback', 'loss', 'moves', ...SIDES))
      return null;
    // "A fall of 10% or more from the high" is below it.
    const side = p.has('highest') && wayOf(p) === 'down' ? 'below' : p.has('loss', 'pullback') ? null : sideOf(p);
    const line = lineOf(p);
    return side === null || line === null ? null : `price is ${part[0]} % ${side} ${line}`;
  },
  // One average and another.
  (p) => {
    const lines = p.all.filter(([k]) => k === 'average');
    const [a, b] = lines;
    if (lines.length !== 2 || a === undefined || b === undefined || !p.only('average', 'from', ...MOVES, ...SIDES)) return null;
    const side = p.has('above') && p.has('below') ? twice(p) : sideOf(p);
    return side === null ? null : `${average(a)} ${p.has(...MOVES) ? 'crosses' : 'is'} ${side} ${average(b)}`;
  },
  (p) => {
    if (!p.has('macd') || !p.has('signal') || !p.only('macd', 'signal', 'from', ...MOVES, ...SIDES)) return null;
    const side = p.has('above') && p.has('below') ? twice(p) : sideOf(p);
    if (side === null) return null;
    const isTurned = p.at('signal') < p.at('macd');
    return `macd ${p.has(...MOVES) ? 'crosses' : 'is'} ${(side === 'above') === isTurned ? 'below' : 'above'} its signal line`;
  },
  // The price and a line: it touches it, is on one side of it, or closes there.
  (p) => {
    const line = p.has('highest', 'lowest', 'percent') ? null : lineOf(p);
    if (line === null || !p.only('average', 'band', 'vwap', 'yesterday', 'touch', 'pullback', ...FREE)) return null;
    // "Exit at the upper band", "the 20 SMA, the middle line".
    if (p.only('average', 'band', 'price') && p.has('band')) return `price touches ${line}`;
    if (!p.has(...SIDES) && (p.has('touch', 'pullback') || (p.has('moves') && !p.has('up', 'down', 'cross', 'break')))) {
      if (p.has('cross', 'break') || (p.has('up') && p.has('down'))) return null;
      // A band is reached from inside, whatever way one says it.
      const side = p.has('band') ? null : sideOf(p);
      return `price touches ${line}${side === null ? '' : side === 'below' ? ' from above' : ' from below'}`;
    }
    if (p.has('touch', 'pullback')) return null;
    // "The 50 EMA goes from above the price to below it" speaks of the line that moves.
    const isLineFirst = p.has('price') && p.at('price') > p.all.findIndex(([k]) => k === 'average' || k === 'band' || k === 'vwap');
    if (isLineFirst && p.has('from', ...MOVES)) return null;
    const isTurned =
      p.has('price', 'close') && !p.has(...MOVES) && Math.max(p.at('price'), p.at('close')) > p.at('above') + p.at('below') + 1;
    if (isTurned && p.all.findIndex(([k]) => k === 'average' || k === 'band' || k === 'vwap') === 0) {
      const other = sideOf(p);
      return other === null ? null : `price is ${other === 'above' ? 'below' : 'above'} ${line}`;
    }
    const how = relation(p);
    return how === null ? null : `price ${how} ${line}`;
  },
  // The highest and the lowest of some candles.
  (p) => {
    const [high, low, newHigh, newLow] = [p.get('highest'), p.get('lowest'), p.get('new-high'), p.get('new-low')];
    if (!p.only('highest', 'lowest', 'new-high', 'new-low', 'touch', ...FREE)) return null;
    if ([high, low, newHigh, newLow].filter((x) => x !== null).length !== 1) return null;
    if (newHigh !== null) return p.has('below', 'down') ? null : `price makes a new ${lengthOf(newHigh)} high`;
    if (newLow !== null) return p.has('above', 'up') ? null : `price makes a new ${lengthOf(newLow)} low`;
    const isHigh = high !== null;
    const n = lengthOf(high ?? low ?? []);
    const side =
      sideOf(p) ?? (p.has('above', 'below', 'up', 'down') ? null : p.has('touch', 'break') ? (isHigh ? 'above' : 'below') : null);
    if (side !== (isHigh ? 'above' : 'below')) return null;
    if (p.has('close') || isHigh) return `the close is ${side} the ${isHigh ? 'highest high' : 'lowest low'} of the previous ${n}`;
    return `price makes a new ${n} low`;
  },
  // A price in dollars.
  (p) => {
    const isTwice = new Set(p.all.flatMap(([k, n]) => (k === 'usd' ? [n] : []))).size === 1;
    const level = p.get('usd') ?? (isTwice ? (p.all.find(([k]) => k === 'usd') ?? []).slice(1) : null) ?? big(p.get('number'));
    if (level === null || (p.has('usd') && p.has('number')) || !p.only('usd', 'number', 'touch', ...FREE)) return null;
    const side = p.has('above') === p.has('below') ? null : p.has('above') ? 'above' : 'below';
    if (side === null || (side === 'above' ? p.has('down') : p.has('up'))) return null;
    // "80000 <= price" is a price at or above it.
    if (p.has('price') && !p.has(...MOVES) && Math.max(p.at('usd'), p.at('number')) < p.at(side) && p.at(side) < p.at('price'))
      return `price is at or ${side === 'above' ? 'below' : 'above'} ${level[0]} usd`;
    return p.has('cross', 'break', 'up') ? `price crosses ${side} ${level[0]} usd` : `price is at or ${side} ${level[0]} usd`;
  },
  // Several candles after each other.
  (p) => {
    const row = p.get('streak');
    if (row !== null && p.only('streak', 'price', 'close', 'moves')) {
      const [n, kind, unit] = row;
      // Days on candles of an hour are for the grammar to say.
      if (unit === 'day' && (kind === 'up' || kind === 'down')) return null;
      return kind === 'up' || kind === 'down'
        ? `${n} ${kind === 'up' ? 'higher' : 'lower'} closes in a row`
        : `${n} ${kind} ${unit === 'day' ? 'day' : 'candle'} in a row`;
    }
    const span = p.get('span');
    const side = sideOf(p);
    if (span === null || span[1] !== 'candle' || span[0] === '1' || side === null || !p.has('close') || !p.has('up', 'down')) return null;
    return p.only('span', 'price', 'close', 'up', 'down') ? `${span[0]} ${side === 'above' ? 'higher' : 'lower'} closes in a row` : null;
  },
  (p) => {
    const usual = p.get('volume-average');
    if (usual === null || !p.only('volume', 'volume-average', 'times', 'up', 'break', 'cross', ...SIDES)) return null;
    // "The average volume is lower than the current volume": the average stands first, so the side is that of the average.
    const kinds = p.all.map(([kind]) => kind);
    if (kinds.includes('volume') && kinds.indexOf('volume-average') < kinds.indexOf('volume')) return null;
    const side = sideOf(p) ?? (p.has('break') ? 'above' : null);
    const times = p.has('times') ? p.get('times') : [];
    if (side === null || times === null) return null;
    return `volume is ${side} ${p.has('times') ? `${times[0] === '' ? '2' : times[0]} times ` : ''}its ${usual[0]} candle average`;
  },
  (p) => (p.only('green', 'price', 'close', 'moves', 'turns') && p.has('green') ? 'the candle is green' : null),
  (p) => (p.only('red', 'price', 'close', 'moves', 'turns') && p.has('red') ? 'the candle is red' : null),
  (p) => {
    const shape = p.get('shape');
    return shape === null || !p.only('shape', 'price', 'close', 'moves') ? null : `there is a ${shape[0]}`;
  },
  (p) => {
    if (!p.has('supertrend') || !p.only('supertrend', 'from', 'green', 'red', 'up', 'down', 'cross', 'moves', 'turns')) return null;
    // "From red to green": the second one is what it becomes.
    const [up, down] = [Math.max(p.at('green'), p.at('up')), Math.max(p.at('red'), p.at('down'))];
    if (up === down || (up >= 0 && down >= 0 && !p.has('cross', 'moves', 'turns'))) return null;
    return `the supertrend turns ${up > down ? 'green' : 'red'}`;
  },
  (p) => (p.only('weekdays') && p.has('weekdays') ? 'only on weekdays' : null),
];
const average = (t: Token): string => [t[2], ...(t[3] === undefined ? [] : [t[3]]), t[1]].join(' ');
/** "20 candle", "30 day": never one for the other. */
const lengthOf = ([n = '', unit = '']: readonly string[]): string => `${n} ${unit === '' ? 'candle' : unit}`;
/** A bare number is a price only where it can be nothing else. */
const big = (of: readonly string[] | null): readonly string[] | null => (of !== null && Number(of[0]) >= 1_000 ? of : null);
function lineOf(p: Piece): string | null {
  const named = p.all.filter(([k]) => /^(?:average|band|vwap|yesterday|highest|lowest)$/.test(k));
  // The middle band is the average of 20.
  const lines = named.some((t) => t.join(':') === 'average:sma:20') ? named.filter((t) => t.join(':') !== 'band:middle') : named;
  const [line] = lines;
  if (lines.length !== 1 || line === undefined) return null;
  const [kind, a = '', unit = ''] = line;
  if (kind === 'average') return `the ${average(line)}`;
  if (kind === 'band') return `the ${a} bollinger band`;
  if (kind === 'vwap') return 'the vwap';
  if (kind === 'yesterday') return `yesterdays ${a}`;
  return kind === 'highest' ? `the highest high of the last ${lengthOf([a, unit])}` : `the lowest low of the last ${lengthOf([a, unit])}`;
}
/** "2 pm" and "14:00" as one. */
function timeOf(p: Piece): string | null {
  const clock = p.get('clock');
  const hour = p.get('hour');
  if ((clock === null) === (hour === null)) return null;
  if (clock !== null) return `${(clock[0] ?? '').padStart(2, '0')}:${clock[1]}`;
  const [n = '', half = ''] = hour ?? [];
  const at = (Number(n) % (half === '' ? 24 : 12)) + (half === 'pm' ? 12 : 0);
  return `${at < 10 ? '0' : ''}${at}:00`;
}
/** A day, a time of the day: said behind the order, and not as a rule. */
function whenOf(p: Piece): string | null {
  if (!p.only('day', 'clock', 'hour', 'daily', 'weekly', 'touch', 'moves')) return null;
  const time = p.has('clock', 'hour') ? timeOf(p) : '';
  if (time === null) return null;
  const at = time === '' ? '' : ` at ${time} utc`;
  const day = p.get('day');
  if (day !== null) return p.has('daily') ? null : `every ${day[0]}${at}`;
  return p.has('day', 'weekly') || time === '' ? null : `every day${at}`;
}

/** Stops, targets and sizes: sentences of their own. */
const SETTINGS: readonly Rule[] = [
  (p) => {
    const far = p.get('furthest');
    return far !== null && p.only('furthest') ? `at most ${far[0]} % away` : null;
  },
  (p) => {
    const part = p.get('percent');
    if (part === null || !p.has('trail', 'best')) return null;
    return p.only(
      'percent',
      'trail',
      'best',
      'since-entry',
      'stop',
      'below',
      'down',
      'pullback',
      'loss',
      'exit',
      'entry',
      'price',
      'up',
      'moves',
      'profit',
    )
      ? `trailing stop ${part[0]} %`
      : null;
  },
  (p) => {
    const part = p.get('percent');
    if (part === null || p.has('above', 'up', 'profit', 'target')) return null;
    if (!p.has('stop') && !(p.has('exit') && p.has('loss', 'down'))) return null;
    return p.only('percent', 'stop', 'below', 'down', 'loss', 'entry', 'since-entry', 'exit', 'touch', 'price', 'moves')
      ? `stop ${part[0]} %`
      : null;
  },
  (p) => {
    const range = p.get('atr');
    return range !== null &&
      p.has('stop', 'exit') &&
      p.only('atr', 'stop', 'exit', 'below', 'down', 'loss', 'entry', 'since-entry', 'price', 'moves')
      ? `stop ${range[0]} atr ( 14 ) below entry`
      : null;
  },
  (p) =>
    p.has('entry-low') &&
    p.has('stop', 'exit') &&
    p.only('entry-low', 'stop', 'exit', 'below', 'down', 'break', 'price', 'moves', 'close', 'cross')
      ? 'stop below the low of the entry candle'
      : null,
  (p) => {
    const part = p.get('percent');
    if (part === null || p.has('below', 'down', 'loss', 'stop', 'span') || !p.has('target', 'profit', 'exit', 'up')) return null;
    if (!p.has('target', 'profit', 'up') && !(p.has('above') && p.has('entry'))) return null;
    return p.only('percent', 'target', 'profit', 'exit', 'up', 'above', 'entry', 'price', 'touch') ? `take profit at ${part[0]} %` : null;
  },
  (p) => {
    const reward = p.get('r');
    return reward !== null && p.only('r', 'target', 'profit', 'exit', 'up', 'touch', 'above') ? `target ${reward[0]} r` : null;
  },
  // "At 98% of what I paid".
  (p) => {
    const [share = ''] = p.get('of-entry') ?? [];
    if (share === '' || !p.only('of-entry', 'stop', 'target', 'exit', 'profit', 'price', 'touch')) return null;
    const far = parseAmount(share) - parseAmount('100');
    if (far < 0n && p.has('stop') && !p.has('target', 'profit')) return `stop ${formatAmount(-far)} %`;
    return far > 0n && !p.has('stop') ? `take profit at ${formatAmount(far)} %` : null;
  },
  (p) => {
    const part = p.get('percent');
    return part !== null && p.has('risk') && p.only('percent', 'risk', 'account', 'each') ? `risk ${part[0]} % per trade` : null;
  },
  (p) => {
    const part = p.get('percent');
    return part !== null && p.has('account') && p.only('percent', 'account', 'each') ? `use ${part[0]} % of my account per trade` : null;
  },
  // "Risk 3% on the stop".
  (p) => {
    const part = p.get('percent');
    return part !== null && p.has('risk', 'loss') && p.has('stop') && p.only('percent', 'risk', 'loss', 'stop')
      ? `stop ${part[0]} %`
      : null;
  },
  (p) => {
    const usd = p.get('usd');
    return usd !== null && p.has('each') && p.only('usd', 'each') ? `${usd[0]} usd per trade` : null;
  },
];
const firstOf = (rules: readonly Rule[], p: Piece): string | null => {
  for (const rule of rules) {
    const got = rule(p);
    if (got !== null) return got;
  }
  return null;
};

type Joint = 'and' | 'or' | 'comma' | 'end' | null;
type Act = 'buy' | 'short' | 'exit';
/** One rule, or two that stand beside each other without a word between them: only where the words fall apart in one way. */
function rulesOf(p: Piece): readonly string[] | null {
  const one = firstOf(RULES, p);
  if (one !== null) return [one];
  const found = new Map<string, readonly string[]>();
  // "The 9 EMA cross down past the 21 EMA" is one rule about two lines, and not two about the price.
  const isOne = p.all.filter(([k]) => k === 'average').length > 1 && !p.has('price');
  for (let i = 1; i < p.given.length && !isOne; i += 1) {
    const two = [p.given.slice(0, i), p.given.slice(i)].map((part) => firstOf(RULES, new Piece(part)));
    const both = two.flatMap((rule) => (rule === null ? [] : [rule]));
    if (both.length === 2) found.set(both.join(' and '), both);
  }
  const [only] = found.values();
  return found.size === 1 && only !== undefined ? only : null;
}
interface Order {
  readonly act: Act;
  readonly rules: string[];
  joint: 'and' | 'or' | null;
  /** "every monday at 00:00 utc", "after 3 day": said right behind the order. */
  when: string | null;
}

/** One text in plain sentences. */
class Gist {
  private readonly orders: Order[] = [];
  private readonly settings: string[] = [];
  private waiting: string[] = [];
  private waitingJoint: 'and' | 'or' | null = null;
  private coin: string | null = null;
  private covers = false;
  private frame: string | null = null;
  private osc: Token | null = null;
  /** "Size it off the stop": then what is risked has to be said too. */
  private isSized = false;

  /** `isPart`: only one sentence of the text, and whether it goes short may stand in another. */
  constructor(
    private readonly keepsWords: boolean,
    private readonly isPart = false,
    private readonly remark: (words: string) => void = () => {},
  ) {}

  /** What stands beside any rule: the coin, the length of the candles, that a short is covered. False where two are named. */
  private aside([kind, a = '', b = '']: Token): boolean {
    if (kind === 'covers') this.covers = true;
    if (kind === 'sized') this.isSized = true;
    if (kind === 'size') {
      if (this.settings.some((said) => said.includes('per trade'))) return false;
      this.settings.push(`${a} usd per trade`);
    }
    if (kind === 'coin') {
      if (this.coin !== null && this.coin !== a) return false;
      this.coin = a;
    }
    if (kind === 'frame') {
      const frame = `${a} ${b}`;
      if (this.frame !== null && this.frame !== frame) return false;
      this.frame = frame;
    }
    return true;
  }
  /** Whether the last stretch was a stop, a target or a size. */
  private isBehindSetting = false;
  /** Whether a sentence began with small talk that says something: "there is momentum and ...". */
  private front = false;
  /** Small talk where a condition would stand: "when everyone is long", "... and there is momentum". Nobody may leave that out without a word. */
  private isClaim(heard: readonly Heard[], joint: Joint): boolean {
    const isTalk = ({ token: [k] }: Heard): boolean => /^(?:talk|buy|short|)$/.test(k);
    const wordsOf = (some: readonly Heard[]): string => some.map(({ said }) => said).join(' ');
    if (speaksOfOthers(wordsOf(heard))) return true;
    const whens = heard.flatMap(({ token: [k], said }, i) => (k === '' && /^(?:when|whenever|if|once|while)$/.test(said) ? [i] : []));
    const isAfterWhen = whens.some((from, i) => {
      const part = heard.slice(from + 1, whens[i + 1]);
      return part.every(isTalk) && part.some(({ token: [k] }) => k === 'talk') && claims(wordsOf(part));
    });
    if (isAfterWhen) return true;
    const { front } = this;
    this.front = false;
    if (
      front &&
      (joint === 'and' || joint === 'or') &&
      whens.length === 0 &&
      !heard.some(({ token: [k] }) => /^(?:buy|short|exit)$/.test(k))
    )
      return true;
    const isRemark = heard.every(({ token: [k] }) => k === 'talk' || k === '') && claims(wordsOf(heard));
    this.front = isRemark && joint === 'end';
    if (!isRemark || this.front || joint === null) return false;
    if (joint !== 'comma' && !this.isBehindSetting) return true;
    this.remark(wordsOf(heard));
    return false;
  }
  /** Takes in one stretch and what stands between it and the one before. */
  private take(heard: readonly Heard[], joint: Joint): boolean {
    if (this.isClaim(heard, joint) || !heard.every(({ token }) => this.aside(token))) return false;
    const p = new Piece(heard.map(({ token }) => token).filter(([k]) => !/^(?:coin|covers|frame|sized|size|talk|)$/.test(k)));
    // "Honestly my friend swears by it."
    if (p.all.length === 0) return true;
    // "..., and hold."
    if (p.only('hold') && this.orders.length > 0) return true;
    // "BTC, 4 hour": a length that stands by itself at the beginning.
    const alone = p.only('span') ? p.get('span') : null;
    if (alone !== null && this.orders.length === 0 && this.waiting.length === 0 && this.settings.length === 0)
      return /^(?:(?:1|5|15) minute|[14] hour|1 day)$/.test(alone.join(' ')) && this.aside(['frame', ...alone]);
    // "A 3% stop of the candle" is no stop from the entry.
    const isOfCandle = p.all.some(([k, of]) => k === 'price' && of === 'candle');
    const setting = isOfCandle ? null : (firstOf(SETTINGS, p) ?? this.orStop(p, joint));
    this.isBehindSetting = setting !== null;
    if (setting !== null) {
      this.settings.push(setting);
      return true;
    }
    return this.rule(p, joint) || (this.keepsWords && this.asSaid(p, heard, joint));
  }
  /** A rule that has no gist stays in their own words, behind the order it belongs to: the grammar knows more rules than stand here. */
  private asSaid(p: Piece, heard: readonly Heard[], joint: Joint): boolean {
    const acts = p.all.filter(([k]) => /^(?:buy|short|exit)$/.test(k)).map(([k]) => k);
    if (acts.length > 1) return false;
    const words = heard
      .filter(({ token: [k] }) => !/^(?:buy|short|exit|coin|covers|frame|sized|size|talk)$/.test(k))
      .map(({ said }) => said)
      .join(' ');
    if (TURNS.test(words)) return false;
    const isWhen = /^(?:(?:so|and|then|,|the|moment|right|as|soon|just|only) )*(?:when|whenever|if|once|after|while|on|at)\b/.test(words);
    const rule = words
      .replace(
        /^(?:(?:so|and|then|,|the moment|right|as soon as|just|when|whenever|if|once|while|on|that|i|to|a|the|entry|signal|:|=) )+/,
        '',
      )
      .replace(/ (?:,|:|then|i|a|the|for|to|on|and|my)$/, '');
    if (rule.split(' ').length < 2) return false;
    const [act] = acts;
    if (act !== undefined) return this.order(act === 'buy' ? 'buy' : act === 'short' ? 'short' : 'exit') && this.beside(rule, 'comma');
    if (isWhen || joint === 'and' || joint === 'or') return this.beside(rule, joint);
    this.settings.push(words);
    return true;
  }
  /** "Out at 8% profit or 4% loss", "until the RSI exceeds 75 or I lose 8%": the second is the stop. */
  private orStop(p: Piece, joint: Joint): string | null {
    const part = p.get('percent');
    const isSecond = joint === 'or' && (this.orders.at(-1)?.act === 'exit' || this.settings.at(-1)?.startsWith('take profit') === true);
    return isSecond && part !== null && p.has('loss', 'down') && p.only('percent', 'loss', 'down') ? `stop ${part[0]} %` : null;
  }
  private rule(given: Piece, joint: Joint): boolean {
    const p = this.withSubject(given);
    const acts = p.all.filter(([k]) => /^(?:buy|short|exit)$/.test(k)).map(([k]) => k);
    // "Sell short" is one order.
    const act: Act | null = acts.includes('short')
      ? acts.includes('buy')
        ? null
        : 'short'
      : acts.length === 1
        ? acts[0] === 'buy'
          ? 'buy'
          : 'exit'
        : null;
    if (acts.length > 0 && act === null) return false;
    const rest = new Piece(p.given.filter(([k]) => !acts.includes(k)));
    if (rest.all.length === 0) return act !== null && this.order(act);
    // "..., then close".
    if (act === null && rest.only('close') && (this.waiting.length > 0 || this.isPart)) return this.order('exit');
    const when = whenOf(rest);
    if (when !== null) return this.timed(act, when);
    const span = rest.get('span');
    const isAnotherWayOut =
      act === null && joint === 'or' && (this.orders.at(-1)?.act === 'exit' || this.settings.at(-1)?.startsWith('take profit') === true);
    if (
      span !== null &&
      rest.only('span', 'since-entry', 'hold', 'moves', 'entry', 'touch', 'close') &&
      (act === 'exit' || isAnotherWayOut || (act === null && rest.has('hold')))
    ) {
      this.orders.push({ act: 'exit', rules: [], joint: null, when: `after ${span[0]} ${span[1]}` });
      return true;
    }
    const rules = rulesOf(rest);
    if (rules === null) return this.backAgain(rest, act);
    if (act !== null && !this.order(act)) return false;
    return rules.every((rule, i) => this.beside(rule, i > 0 ? 'and' : act === null ? joint : 'comma'));
  }
  /** "RSI crosses below 10, sell on crossover 70": the line is the one named before. "Buy the break of": upwards for a buy, downwards for a short. */
  private withSubject(p: Piece): Piece {
    const [, name, length = ''] = p.all.find(([k]) => k === 'osc') ?? [];
    if (name !== undefined) this.osc = ['osc', name, length];
    if (this.osc !== null && p.has('number') && p.only('number', 'cross', 'exit', 'buy', 'short', 'up', 'down', ...SIDES) && p.has('cross'))
      return new Piece([this.osc, ...p.given]);
    if (p.has('break') && p.has('buy', 'short') && !p.has('up', 'down', 'from', 'highest', 'lowest', 'yesterday', ...SIDES))
      return new Piece([...p.given, [p.has('buy') ? 'up' : 'down']]);
    return p;
  }
  /** "The MACD is below its signal line and then crosses over it": the second time only the side is said. */
  private backAgain(p: Piece, act: Act | null): boolean {
    const side = p.has('above') === p.has('below') ? null : p.has('above') ? 'above' : 'below';
    if (
      side === null ||
      !p.has('cross', 'moves', 'up', 'down', 'break') ||
      !p.only('cross', 'moves', 'up', 'down', 'break', 'price', ...SIDES)
    )
      return false;
    const other = side === 'above' ? 'below' : 'above';
    const [before, ...more] = this.waiting;
    const [, what, line] = /^(.*) (?:is|crosses|closes) (?:above|below) (.*)$/.exec(before ?? '') ?? [];
    if (more.length > 0 || what === undefined || line === undefined || before?.includes(` ${other} ${line}`) !== true) return false;
    this.waiting = [`${what} crosses ${side} ${line}`];
    return act === null || this.order(act);
  }
  private timed(act: Act | null, when: string): boolean {
    if (this.waiting.length > 0) return false;
    const last = this.orders.at(-1);
    if (act === null) {
      if (last === undefined || last.rules.length > 0 || last.when !== null) return false;
      last.when = when;
      return true;
    }
    this.orders.push({ act, rules: [], joint: null, when });
    return true;
  }
  /** An order takes the rules that wait for one. */
  private order(act: Act): boolean {
    const last = this.orders.at(-1);
    if (this.waiting.length === 0 && last?.act === act && last.rules.length > 0) return true;
    this.orders.push({ act, rules: this.waiting, joint: this.waitingJoint, when: null });
    [this.waiting, this.waitingJoint] = [[], null];
    return true;
  }
  /** A rule belongs to the order before it, or waits for the one behind it. */
  private beside(rule: string, joint: Joint): boolean {
    const last = this.orders.at(-1);
    const isJoined = joint === 'and' || joint === 'or';
    if (this.waiting.length === 0 && last !== undefined && last.when === null && (last.rules.length === 0 || isJoined)) {
      if (last.rules.length > 0) {
        if (last.joint !== null && last.joint !== joint) return false;
        last.joint = joint === 'or' ? 'or' : 'and';
      }
      last.rules.push(rule);
      return true;
    }
    if (this.waiting.length > 0) {
      const how = joint === 'or' ? 'or' : 'and';
      if (this.waitingJoint !== null && this.waitingJoint !== how) return false;
      this.waitingJoint = how;
    }
    this.waiting.push(rule);
    return true;
  }

  read(s: string): string | null {
    for (const sentence of s.split(/ ?(?:(?<!\d)\.|\.(?!\d)|[|;?!]|(?<= )then(?= )) ?/)) {
      const all = heardIn(sentence);
      let from = 0;
      let joint: Joint = 'end';
      for (let i = 0; i <= all.length; i += 1) {
        const kind = all[i]?.token[0];
        if (i < all.length && kind !== 'and' && kind !== 'or' && kind !== 'comma') continue;
        if (!this.take(all.slice(from, i), joint)) return null;
        // ", and" is an "and".
        if (i > from || joint === 'end' || joint === 'comma')
          joint = kind === 'or' ? 'or' : kind === 'and' ? 'and' : kind === 'comma' ? (i > from ? 'comma' : joint) : 'end';
        from = i + 1;
      }
    }
    return this.written();
  }
  private written(): string | null {
    if (this.waiting.length > 0 || (this.isSized && !this.settings.some((said) => said.startsWith('risk')))) return null;
    const isShort = this.orders.some((o) => o.act === 'short');
    if (this.covers && !isShort && !this.isPart) return null;
    if (isShort && this.orders.some((o) => o.act === 'buy') && this.orders.some((o) => o.act === 'exit')) return null;
    const said: string[] = [];
    for (const { act, rules, joint, when } of this.orders) {
      const verb = act === 'exit' ? (isShort || this.covers ? 'cover' : 'sell') : act;
      if (when === null && rules.length === 0) return null;
      if (when !== null && rules.length > 0) return null;
      said.push(when === null ? `${verb} when ${rules.join(` ${joint ?? 'and'} `)}` : `${verb} ${when}`);
    }
    return [
      ...(this.coin === null ? [] : [`coin_${this.coin}`]),
      ...(this.frame === null ? [] : [`on the ${this.frame} chart`]),
      ...said,
      ...this.settings,
    ].join(' . ');
  }
}

/** The whole text in plain sentences, or each of its sentences that has a gist. Nothing where none has. */
export function gistOf(s: string, keepsWords: boolean, remark: (words: string) => void): string | null {
  const remarks: string[] = [];
  const whole = new Gist(keepsWords, false, (words) => remarks.push(words)).read(s);
  if (whole !== null) remarks.forEach(remark);
  if (whole !== null) return whole === '' ? null : `${whole} . | `;
  let isAny = false;
  const parts = s.split(/(?<= )(?=[.|;?!] )/).map((part) => {
    const [, mark = '', words = ''] = /^([.|;?!] )?(.*)$/s.exec(part) ?? [];
    const said: string[] = [];
    const plain = words.trim() === '' ? null : new Gist(keepsWords, true, (remarked) => said.push(remarked)).read(words);
    if (plain === null || plain === '') return part;
    isAny = true;
    said.forEach(remark);
    return `${mark}${plain} `;
  });
  return isAny ? parts.join('') : null;
}
