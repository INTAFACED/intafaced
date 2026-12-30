/**
 * A second look at a sentence the grammar could not follow: what each word is, whatever the order.
 * Every word is an order, a line, a direction, a number, or stands on a closed list of words that change nothing.
 * One word more than that, a "not", an "until", a second number, and there is no gist. What is left has to fit one
 * plain sentence, and only that sentence is read, by the same grammar and behind the same guards as any other.
 */

type Token = readonly [kind: string, ...of: string[]];

const N = '(\\d+(?:\\.\\d+)?)';
const LAST = '(?:last|past|previous|prior|preceding|latest|trailing|most recent)';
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
  '(?:(?:my|the|our|your|long|actual|initial|own) )*(?:entry|entry price|entry level|buy price|buying price|purchase price|purchase|fill|fill price|long fill|long entry|average price|cost|cost basis|price paid|price i paid|price i bought at|what i paid|where i (?:buy|bought|got in|get in|enter|entered|went long|am in)|where we (?:buy|enter|got in|get in))';
const ENTRY_CANDLE =
  '(?:(?:the|my|our|that|this|same) )*(?:(?:entry|buy|buying|signal|fill|entry signal|purchase) candle|(?:candle|candlestick) (?:(?:where|on which|that|when|in which|of|which|on) )*(?:(?:i|we|it|my|the|got|get|gets|got me|gets me|am|are|is) )*(?:buy|bought|bought on|buy on|enter|entered|entered on|enter on|entry|purchase|in|filled|filled on|got in|buying)(?: (?:on|in))?)';

/** What a stretch of words is. The longer and rarer come first. */
const WORDS: readonly (readonly [string, string])[] = [
  // Phrases that would fall apart into their words.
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
  ['(\\d+)(?: (?:candle|period|day))? (?:rsi|relative strength index)', '@osc:rsi:$1'],
  [
    '(?:rsi|rsis|rsii|relative strength index|relative strength)(?: (?:indicator|reading|readings|value|values|number|level|line|score|print))*',
    '@osc:rsi:',
  ],
  ['(?:the )?adx(?: (?:indicator|reading|value|number|level|line))*', '@osc:adx:'],
  ['(?:slow |fast )?(?:stochastics?|stoch)(?: (?:oscillator|%? ?k|line|value|reading))*', '@osc:stochastic:'],
  ['macd(?: (?:line|main line|itself))?', '@macd'],
  ['(?:its |the )?signal line|(?<=@macd (?:\\S+ )*)(?:its |the )?signal', '@signal'],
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
  [`${N} times|(?:more than )?(?:double|twice)`, '@times:$1'],
  [`${AVERAGE}(?: (?:line|length|of|with length|period))* \\(? ?(\\d+)(?: \\))?(?: (?:line|candle|period))?`, '@average:$1:$2'],
  [`(\\d+)(?: (?:candle|period|day|hour))? ${AVERAGE}(?: line)?`, '@average:$2:$1'],
  ['(?:the )?(?:vwap|volume weighted average price)(?: (?:line|of the day))?', '@vwap'],
  ['(?:the )?super ?trend(?: (?:indicator|line))?', '@supertrend'],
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
    '@new-high:$1$3$5',
  ],
  [
    `(?:a |the )?${NEW} (?:${FLOOR}|bottom) ${SPAN}|(?:a |the )?${NEW} (\\d+)(?: ${CANDLE})? (?:low|bottom)|(?:a |the )?(\\d+)(?: ${CANDLE})? ${NEW} low`,
    '@new-low:$1$3$5',
  ],
  [`(?:any |the |a )?${TOP}(?: (?:reached|seen|hit|set|made))? ${SPAN}`, '@highest:$1'],
  [`(?:any |the |a )?${FLOOR}(?: (?:reached|seen|hit|set|made))? ${SPAN}`, '@lowest:$1'],
  [`(?:any |the |a )?(?:${LAST} )?(\\d+) (?:candle|period)s? (?:highest high|high|top|peak|highs|ceiling|max high)`, '@highest:$1'],
  [`(?:any |the |a )?(?:${LAST} )?(\\d+) (?:candle|period)s? (?:lowest low|low|bottom|lows|floor)`, '@lowest:$1'],
  // Candles.
  [
    `(\\d+) (?:(?:straight|consecutive|successive|back to back) )*(?:(?:candle|days?) )?(?:(?:straight|consecutive|successive|back to back) )*(?:higher|rising) (?:candle )?(?:close|closes|closing prices)`,
    '@streak:$1:up',
  ],
  [
    `(\\d+) (?:(?:straight|consecutive|successive|back to back) )*(?:candle )?(?:(?:straight|consecutive|successive|back to back) )*(?:lower|falling) (?:candle )?(?:close|closes|closing prices)`,
    '@streak:$1:down',
  ],
  [`(\\d+) (?:(?:straight|consecutive|successive|back to back|full) )*(?:red|bearish|down)(?: (?:candle|ones?|day))?`, '@streak:$1:red'],
  [`(\\d+) (?:(?:straight|consecutive|successive|back to back|full) )*(?:green|bullish|up)(?: (?:candle|ones?|day))`, '@streak:$1:green'],
  ['(?:a |the )?bullish engulfing(?: (?:candle|pattern|setup))?', '@shape:bullish engulfing'],
  ['(?:a |the )?bearish engulfing(?: (?:candle|pattern|setup))?', '@shape:bearish engulfing'],
  ['(?:a |the )?hammer(?: (?:candle|pattern|candlestick))?', '@shape:hammer'],
  ['(?:the |a |its )?(?:candle )?(?:(?:is|was|closes|closed|prints|closing) )?(?:green|bullish)(?: candle)?', '@green'],
  ['(?:the |a |its )?(?:candle )?(?:(?:is|was|closes|closed|prints|closing) )?(?:red|bearish)(?: candle)?', '@red'],
  // Numbers.
  ['from (?:below|under|underneath|beneath|the bottom(?: side)?|down below)', '@from:below'],
  ['from (?:above|over|the top(?: side)?|higher up)', '@from:above'],
  [
    `${N} % of (?=(?:the |its |that |my |what |where )*(?:price|high|highest|low|lowest|top|peak|@highest|@lowest|@best|@entry|@average))`,
    '@share:$1 ',
  ],
  [
    `${N} (?:of )?(?:times )?(?:average true ranges?|atrs?)(?: \\(? ?14 ?\\)?)?(?: units?)?|(?:the )?(?:14 candle )?atr(?: 14| \\( 14 \\))? (?:times|multiplier) ${N}|@times:${N}(?: (?:the|a))?(?: 14 candle)? (?:average true ranges?|atrs?)(?: \\(? ?14 ?\\)?)?`,
    '@atr:$1$2$3',
  ],
  [
    `${N} r(?: multiple| reward)?|(?:reward risk|risk reward|reward to risk)(?: (?:of|ratio))* (?:${N}:1|1:${N})|${N}:1(?: (?:reward risk|r))?|1:${N}(?: (?:risk reward|r))?`,
    '@r:$1$2$3$4$5',
  ],
  [`@times:${N} (?:(?:what|the|that|my|i|im|am|we|of|initial) )*(?:risk|risking|risked|stop|stop distance|stop loss)`, '@r:$1'],
  [`@times: (?:(?:what|the|that|my|i|im|am|we|of|initial) )*(?:risk|risking|risked|stop|stop distance|stop loss)`, '@r:2'],
  [`(?:minus|down|negative) ${N} %|- ${N} %`, '@down @percent:$1$2'],
  [`plus ${N} %`, '@up @percent:$1'],
  [`${N} %(?: or (?:more|worse|bigger|greater|larger|further|deeper|better|beyond)(?: than that)?)?`, '@percent:$1'],
  [`${N} usd`, '@usd:$1'],
  ['(?:(?:at|on) )?(\\d\\d?):(\\d\\d)(?: ?(?:utc|gmt|z))?(?: time)?', '@clock:$1:$2'],
  ['(?:(?:one|a|any|this|the) )?(?:single|individual|one)(?: single| individual)? candle(?: alone)?', '@span:1:candle'],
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
    '(?:(?:since|after|from|once|during|starting at|starting from|as of) )+(?:(?:i|we|the|my|our|it|a|have|am|was) )*(?:buy|buying|bought|entry|entering|entered|in|got in|get in|opened|opened it|opening|opening it|purchase|long|position|trade|fill|filled|went long|are in|open)(?: (?:it|in|long|the trade|the position))?',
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
    '(?:(?:per|each|every|a|any|single|one|in|on|into|for) )+(?:trade|trades|position|positions|entry|time|order|buy|shot)|position size|trade size|bet size|order size|sizing|size',
    '@each',
  ],
  [`${AT_ENTRY}`, '@entry'],
  // Orders.
  [
    `(?:${LEAVE}|cover|covering) ${OURS}(?:short|shorts)(?: (?:position|trade|out|off|down|it))*|cover(?:ing)?(?: (?:it|the trade|the position))?|buy (?:it )?back`,
    '@exit @covers',
  ],
  [`(?:${LEAVE} )${OURS}(?:${HELD})(?: (?:out|off|down|entirely|completely|up|the table|at market|in full))*`, '@exit'],
  [
    '(?:(?:take|get|kick|pull) (?:me|us|it|the trade|the position|this|that) (?:out|off|flat)(?: the table)?|(?:get|go|be|getting|going) (?:flat|out)|bail(?:ing)?(?: out)?|cash(?:ing)? out|step out|(?:im|i am|we are|were|id be|i want|i want to be|want) (?:out|done|gone|flat)|pull the plug|ring the register|take the exit|hit sell|time to (?:get out|sell|exit)|(?:my |the )?way out|get out|close out|sell|selling|exit|exits|exiting|close(?= (?:when|if|once|after|at))|out(?= (?:at|when|if|once|after|on))|liquidate|liquidation|flatten|unwind|dump(?= (?:when|if|once|at)))',
    '@exit',
  ],
  [`${OPEN_IT} ${INTO}(?:short|shorts)${TRADE}|(?:short|shorting|shorts|fade it short)${TRADE}`, '@short'],
  [
    `${OPEN_IT} ${INTO}(?:long|longs|buy|buys|bid|buyer)${TRADE}(?: (?:it|some|there|here|one|in|them))?|(?:pick|scoop|snap|load)(?: (?:it|some|one|a bit|a few))? up(?: (?:it|some))?|(?:buy|buying|long|longs|longing|accumulate|bid)${TRADE}(?: (?:it|some|there|here|one|in|them|the dip|dips))?`,
    '@buy',
  ],
  // Movement. "Goes above" is a movement and a side; "is above" only a side.
  [
    '(?:crosses?|crossing|crossed|cross ?over|crossover|crossing over|xover|overtakes?|intersects?|flips?|flipping|switch(?:es)?|cuts?|cutting)',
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
    '(?:more than|greater than|bigger than|higher than|larger than|better than|in excess of|north of|above|over|past|beyond|exceeds?|exceeding|on top of|at least|or (?:more|above|higher|over|better|greater)|and (?:over|above)|>=?)',
    '@above',
  ],
  [
    '(?:less (?:than|then)|lower (?:than|then)|smaller than|cheaper than|south of|below|under|beneath|underneath|sub|at most|or (?:less|below|lower|under|cheaper)|and (?:below|under)|<=?)',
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
    '(?:goes?|going|moves?|moving|comes?|coming|gets?|getting|heads?|swings?|returns?|returning|back|came|went|passes|passing|push)',
    '@moves',
  ],
  // Between.
  [
    '(?:and|plus|together with|along with|combined with|at the same time as|as well as|with|while|as long as|provided|assuming|but only if|but only when|only if|only while|given|&|also|both)',
    '@and',
  ],
  ['(?:or|either)', '@or'],
  ['(?:the )?(?:price|candle|market|thing|coin_[A-Za-z0-9]+ price)', '@price'],
  ['coin_([A-Za-z0-9]+)', '@coin:$1'],
  ['(\\d+)', '@number:$1'],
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
    'utc gmt sharp dot stroke entire'
  ).split(' '),
);
const compiled = WORDS.map(([source, to]) => [new RegExp(`(?<=^| )(?:${source})(?= |$)`, 'g'), to] as const);

/** The words of one sentence as what they are, or nothing where one of them is not known. */
function tokensOf(said: string): Token[] | null {
  let s = said;
  for (const [pattern, to] of compiled) s = s.replace(pattern, to);
  const found: Token[] = [];
  for (const word of s.split(' ')) {
    if (word === '' || word === ':' || word === '=' || EMPTY.has(word)) continue;
    if (word === ',') found.push(['comma']);
    else if (!word.startsWith('@')) return null;
    else {
      const [kind = '', ...of] = word.slice(1).split(':');
      found.push([kind, ...of]);
    }
  }
  return found;
}

/** What one stretch between two joints is about. */
class Piece {
  private readonly seen = new Set<string>();
  readonly all: readonly Token[];
  constructor(all: readonly Token[]) {
    const once = new Set<string>();
    // Said twice is said once. Two numbers are two, also when they are the same.
    this.all = all.filter((t) => {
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
    const [who, level] = [p.get('osc'), p.get('number')];
    if (who === null || level === null || !p.only('osc', 'number', 'close', 'from', ...MOVES, ...SIDES)) return null;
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
      !p.only('percent', 'span', 'up', 'down', 'pullback', 'price', 'close', 'moves', 'loss', 'profit', ...SIDES)
    )
      return null;
    const [up, down] = [p.has('up', 'profit'), p.has('down', 'loss', 'pullback')];
    if (up === down) return null;
    const time = span[1] === 'candle' && span[0] === '1' ? 'one candle' : `${span[0]} ${span[1]}`;
    return `price ${up ? 'rises' : 'falls'} ${part[0]} % in ${time}`;
  },
  // "5% under its 20 day average", "10% off the 30 day high".
  (p) => {
    const part = p.get('percent');
    if (part === null || !p.only('percent', 'average', 'highest', 'lowest', 'price', 'up', 'down', 'moves', ...SIDES)) return null;
    const side = sideOf(p);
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
    if (!p.has(...SIDES) && (p.has('touch', 'pullback') || (p.has('moves') && !p.has('up', 'down', 'cross', 'break')))) {
      if (p.has('cross', 'break') || (p.has('up') && p.has('down'))) return null;
      // A band is reached from inside, whatever way one says it.
      const side = p.has('band') ? null : sideOf(p);
      return `price touches ${line}${side === null ? '' : side === 'below' ? ' from above' : ' from below'}`;
    }
    if (p.has('touch', 'pullback')) return null;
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
    if (newHigh !== null) return p.has('below', 'down') ? null : `price makes a new ${newHigh[0]} candle high`;
    if (newLow !== null) return p.has('above', 'up') ? null : `price makes a new ${newLow[0]} candle low`;
    const isHigh = high !== null;
    const n = (high ?? low ?? [])[0];
    const side =
      sideOf(p) ?? (p.has('above', 'below', 'up', 'down') ? null : p.has('touch', 'break') ? (isHigh ? 'above' : 'below') : null);
    if (side !== (isHigh ? 'above' : 'below')) return null;
    if (p.has('close') || isHigh) return `the close is ${side} the ${isHigh ? 'highest high' : 'lowest low'} of the previous ${n} candle`;
    return `price makes a new ${n} candle low`;
  },
  // A price in dollars.
  (p) => {
    const level = p.get('usd') ?? big(p.get('number'));
    if (level === null || (p.has('usd') && p.has('number')) || !p.only('usd', 'number', 'touch', ...FREE)) return null;
    const side = p.has('above') === p.has('below') ? null : p.has('above') ? 'above' : 'below';
    if (side === null || (side === 'above' ? p.has('down') : p.has('up'))) return null;
    return p.has('cross', 'break', 'up') ? `price crosses ${side} ${level[0]} usd` : `price is at or ${side} ${level[0]} usd`;
  },
  // Several candles after each other.
  (p) => {
    const row = p.get('streak');
    if (row !== null && p.only('streak', 'price', 'close')) {
      const [n, kind] = row;
      return kind === 'up' || kind === 'down'
        ? `${n} ${kind === 'up' ? 'higher' : 'lower'} closes in a row`
        : `${n} ${kind} candle in a row`;
    }
    const span = p.get('span');
    const side = sideOf(p);
    if (span === null || span[1] !== 'candle' || span[0] === '1' || side === null || !p.has('close') || !p.has('up', 'down')) return null;
    return p.only('span', 'price', 'close', 'up', 'down') ? `${span[0]} ${side === 'above' ? 'higher' : 'lower'} closes in a row` : null;
  },
  (p) => {
    const usual = p.get('volume-average');
    if (usual === null || !p.only('volume', 'volume-average', 'times', 'up', 'break', 'cross', ...SIDES)) return null;
    const side = sideOf(p) ?? (p.has('break') ? 'above' : null);
    const times = p.has('times') ? p.get('times') : [];
    if (side === null || times === null) return null;
    return `volume is ${side} ${p.has('times') ? `${times[0] === '' ? '2' : times[0]} times ` : ''}its ${usual[0]} candle average`;
  },
  (p) => (p.only('green', 'price', 'close') && p.has('green') ? 'the candle is green' : null),
  (p) => (p.only('red', 'price', 'close') && p.has('red') ? 'the candle is red' : null),
  (p) => {
    const shape = p.get('shape');
    return shape === null || !p.only('shape', 'price', 'close') ? null : `there is a ${shape[0]}`;
  },
  (p) => {
    if (!p.has('supertrend') || !p.only('supertrend', 'green', 'red', 'up', 'down', 'cross', 'moves')) return null;
    const [up, down] = [p.has('green', 'up'), p.has('red', 'down')];
    return up === down ? null : `the supertrend turns ${up ? 'green' : 'red'}`;
  },
];
const average = (t: Token): string => `${t[2]} ${t[1]}`;
/** A bare number is a price only where it can be nothing else. */
const big = (of: readonly string[] | null): readonly string[] | null => (of !== null && Number(of[0]) >= 1_000 ? of : null);
function lineOf(p: Piece): string | null {
  const lines = p.all.filter(([k]) => /^(?:average|band|vwap|yesterday|highest|lowest)$/.test(k));
  const [line] = lines;
  if (lines.length !== 1 || line === undefined) return null;
  const [kind, a = ''] = line;
  if (kind === 'average') return `the ${average(line)}`;
  if (kind === 'band') return `the ${a} bollinger band`;
  if (kind === 'vwap') return 'the vwap';
  if (kind === 'yesterday') return `yesterdays ${a}`;
  return kind === 'highest' ? `the highest high of the last ${a} candle` : `the lowest low of the last ${a} candle`;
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
  if (!p.only('day', 'clock', 'hour', 'daily', 'weekly')) return null;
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
    return p.only('percent', 'trail', 'best', 'since-entry', 'stop', 'below', 'down', 'exit', 'entry', 'price', 'up', 'moves', 'profit')
      ? `trailing stop ${part[0]} %`
      : null;
  },
  (p) => {
    const part = p.get('percent');
    if (part === null || p.has('above', 'up', 'profit', 'target')) return null;
    if (!p.has('stop') && !(p.has('exit') && p.has('loss', 'down'))) return null;
    return p.only('percent', 'stop', 'below', 'down', 'loss', 'entry', 'exit', 'touch') ? `stop ${part[0]} %` : null;
  },
  (p) => {
    const range = p.get('atr');
    return range !== null && p.has('stop', 'exit') && p.only('atr', 'stop', 'exit', 'below', 'down', 'entry')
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
    return reward !== null && p.has('target', 'profit', 'exit', 'up') && p.only('r', 'target', 'profit', 'exit', 'up', 'touch')
      ? `target ${reward[0]} r`
      : null;
  },
  (p) => {
    const part = p.get('percent');
    return part !== null && p.has('risk') && p.only('percent', 'risk', 'account', 'each') ? `risk ${part[0]} % per trade` : null;
  },
  (p) => {
    const part = p.get('percent');
    return part !== null && p.has('account') && p.only('percent', 'account', 'each') ? `use ${part[0]} % of my account per trade` : null;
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

type Act = 'buy' | 'short' | 'exit';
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

  /** `isPart`: only one sentence of the text, and whether it goes short may stand in another. */
  constructor(private readonly isPart = false) {}

  /** Takes in one stretch and what stands between it and the one before. */
  private take(all: readonly Token[], joint: 'and' | 'or' | 'comma' | 'end' | null): boolean {
    const p = new Piece(all.filter(([k]) => k !== 'coin' && k !== 'covers'));
    for (const [k, name = ''] of all)
      if (k === 'covers') this.covers = true;
      else if (k === 'coin') {
        if (this.coin !== null && this.coin !== name) return false;
        this.coin = name;
      }
    if (p.all.length === 0) return true;
    const setting = firstOf(SETTINGS, p);
    if (setting !== null) {
      this.settings.push(setting);
      return true;
    }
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
    const rest = new Piece(p.all.filter(([k]) => !acts.includes(k)));
    if (rest.all.length === 0) return act !== null && this.order(act);
    const when = whenOf(rest);
    if (when !== null) return this.timed(act, when);
    const span = rest.get('span');
    if (
      span !== null &&
      rest.only('span', 'since-entry', 'hold', 'moves', 'entry') &&
      (act === 'exit' || (act === null && rest.has('hold')))
    ) {
      this.orders.push({ act: 'exit', rules: [], joint: null, when: `after ${span[0]} ${span[1]}` });
      return true;
    }
    const rule = rest.only('weekdays') ? 'only on weekdays' : firstOf(RULES, rest);
    if (rule === null) return false;
    return act === null ? this.beside(rule, joint) : this.order(act) && this.beside(rule, 'comma');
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
  private beside(rule: string, joint: 'and' | 'or' | 'comma' | 'end' | null): boolean {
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
    for (const sentence of s.split(/ ?(?:[.|;?!]|(?<= )then(?= )) ?/)) {
      const all = tokensOf(sentence);
      if (all === null) return null;
      let from = 0;
      let joint: 'and' | 'or' | 'comma' | 'end' | null = 'end';
      for (let i = 0; i <= all.length; i += 1) {
        const kind = all[i]?.[0];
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
    if (this.waiting.length > 0) return null;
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
    return [...(this.coin === null ? [] : [`coin_${this.coin}`]), ...said, ...this.settings].join(' . ');
  }
}

/** The whole text in plain sentences, or each of its sentences that has a gist. Nothing where none has. */
export function gistOf(s: string): string | null {
  const whole = new Gist().read(s);
  if (whole !== null) return whole === '' ? null : `${whole} . | `;
  let isAny = false;
  const parts = s.split(/(?<= )(?=[.|;?!] )/).map((part) => {
    const [, mark = '', words = ''] = /^([.|;?!] )?(.*)$/s.exec(part) ?? [];
    const plain = words.trim() === '' ? null : new Gist(true).read(words);
    if (plain === null || plain === '') return part;
    isAny = true;
    return `${mark}${plain} `;
  });
  return isAny ? parts.join('') : null;
}
