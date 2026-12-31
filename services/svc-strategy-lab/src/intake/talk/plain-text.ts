import { ZONES, ZONE_NAMES } from '../../format/local-time.js';
import { MONEY_EACH_TIME, filterLast, sameThing, settingFirst, fastAndSlow, itsOpen } from './shorthand.js';
import { SCALE, formatAmount, parseAmount } from '@intafaced/money-math';
import { unmarked, type CoinNames } from '../coins.js';

/**
 * A person's text in the few forms the reader of everyday talk knows: small letters, one space between words, "4 hour" for "4h", "H4" and
 * "4-hour", "stop loss" for "SL". Nothing is left out here: what has no other form stays as it was written.
 */

const ONES =
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const numberOf = (word: string): number => {
  const one = ONES.indexOf(word);
  return one >= 0 ? one + 1 : (TENS.indexOf(word) + 2) * 10;
};
const TEN = TENS.join('|');

/** "two hundred and fifty" is 250. "One" stays a word unless something is counted: "the red one" is no number. */
function withNumbers(text: string): string {
  return text
    .replace(/\bfourty\b/g, 'forty')
    .replace(new RegExp(`\\b(${TEN})[ -](${ONES.slice(0, 9).join('|')})\\b`, 'g'), (_, a: string, b: string) =>
      String(numberOf(a) + numberOf(b)),
    )
    .replace(new RegExp(`\\b(${ONES.slice(1).join('|')}|${TEN})\\b`, 'g'), (word) => String(numberOf(word)))
    .replace(
      /\b(?:a|one|(\d{1,2})) (hundred|thousand|grand|k)\b(?: and (?=\d))?(?: ?(\d{1,2})\b(?! ?(?:%|percent)))?/g,
      (all, ...[n, size, rest]: [string | undefined, string, string | undefined, ...unknown[]]) =>
        size === 'k' && n === undefined ? all : String(Number(n ?? 1) * (size === 'hundred' ? 100 : 1000) + Number(rest ?? 0)),
    )
    .replace(/\b(\d+) hundred\b/g, (_, n: string) => String(Number(n) * 100))
    .replace(/\b(\d+(?:\.\d+)?) (?:thousand|grand)\b/g, (_, n: string) => formatAmount(parseAmount(n) * 1_000n))
    .replace(/\b(\d+) and a half\b/g, '$1.5')
    .replace(/\b(?:half a|half) (?=percent|%)/g, '0.5 ')
    .replace(/\bone (?=percent|%|(?:minute|hour|day|week|month|bar|candle)\b|\d)/g, '1 ')
    .replace(/\b(\d+) point (\d+)\b/g, '$1.$2');
}

const UNITS: readonly (readonly [string, string])[] = [
  ['m|min|mins|mn|minute|minutes|minuten?', 'minute'],
  ['h|hr|hrs|hour|hours|huors?|hourly', 'hour'],
  ['d|day|days|dy|dys|session|sessions', 'day'],
  ['w|wk|wks|week|weeks|wkly|weekly', 'week'],
  ['mo|mos|mth|month|months', 'month'],
  ['bar|bars|candle|candles|candel|candels|candlestick|candlesticks|period|periods', 'candle'],
];

/** One word or a few that stand for others, however they are used. */
const SAME: readonly (readonly [string, string])[] = [
  // Shorthand of people who trade.
  ['lng|lngs|longs', 'long'],
  ['shrt|shrot|shorrt|shorts', 'short'],
  ['sl|s/l|stoploss|stop-loss|stoplos|stop loss order|protective stop|stop out|stop-out|hard sl', 'stop loss'],
  ['tp|t/p|takeprofit|take-profit|tekprofit|tek profit|take profits|takeprofits', 'take profit'],
  ['w/o', 'without'],
  ['w/', 'with'],
  ['b/e|breakeven|break-even', 'break even'],
  ['xover|xovr|x-over|crossover|cross-over|crossing over|xo', 'crossover'],
  ['xunder|crossunder|cross-under', 'crossunder'],
  ['bb|bbs|bbands|bband|boll|bolls|bolli|bollingers', 'bollinger'],
  ['vol|volum|voluem|volumes', 'volume'],
  ['avg|avrg|avrage|averge|avergae|averages|mean', 'average'],
  ['hi|highs', 'high'],
  ['lo|lows', 'low'],
  ['maximum(?! (?:(?:of )?\\d[\\d.]* +(?:%|usd)|\\d))|max(?= of (?!\\d))|top(?= of the last)', 'high'],
  ['minimum(?! (?:(?:of )?\\d[\\d.]* +(?:%|usd)|\\d))|min(?= of (?!\\d))', 'low'],
  ['brk|brks|brkout|break-out|breakouts|break out', 'breakout'],
  ['pdh', 'previous day high'],
  ['pdl', 'previous day low'],
  ['yesterdays|(?:the )?day before yesterdays', 'previous day'],
  ['(high|low|open|close) (?:of|from) (?:(?:the )?(?:yesterday|day before|previous day|prior day|prev day))', 'previous day $1'],
  ['(high|low) of (?:the )?(?:last|previous|prior|prev) (candle|week|month)', 'previous $2 $1'],
  ['(?:yesterday|previous days|prior days|last days|prior day|prev day)(?= (?:high|low|open|close|range))', 'previous day'],
  ['more high(?= (?:than|i|,))', 'higher'],
  ['more low(?= (?:than|i|,))', 'lower'],
  ['long / short|short / long|short and long', 'long and short'],
  ['(?:that|the|this) same (?:one|line|average|ma|ema|sma)(?= [.,;|])', 'it'],
  ['prev|prior', 'previous'],
  ['ret|rets', 'return'],
  ['(?:daily|every day|each day)(?: at)?(?= \\d{1,2}(?::\\d\\d)? ?(?:utc|am|pm))', 'at'],
  ['closes? the day(?= (?:higher|lower|up|down|above|below|green|red))', 'closes'],
  ['(im|i am) done (once|when)', 'sell when'],
  ['chandelier (?:stop|exit)(?= (?:of|at) \\d)', 'trailing stop'],
  ['trail (?:with )?an? trailing stop', 'trailing stop'],
  ['it is been', 'it has been'],
  ['third(?= (?:\\w+ )?(?:close|candle|day) in a row)', '3'],
  ['fourth(?= (?:\\w+ )?(?:close|candle|day) in a row)', '4'],
  ['second(?= (?:\\w+ )?(?:close|candle|day) in a row)', '2'],
  ['no short|no shorts|no shorting', 'long only'],
  ['(up|down)(?: and)? not (?:up|down)', '$1'],
  ['tradingview', ''],
  ['we(?= (?:closes?|get|break|lose|drop|fall|dip|trade|go|reclaim|cross|hit|touch|bounce|stay) )', 'it'],
  ['(?:the )?first close(?= back)', 'when it closes'],
  ['half back|back half', 'recovers half'],
  ['atr %', 'atr in % of price'],
  ['px', 'price'],
  ['acct|accnt|port|portfolio|equity|capital|bankroll|balance|wallet|deposit|stack(?! (?:bull|bear|up|in |on ))|funds', 'account'],
  ['stochastics?|stochs?', 'stochastic'],
  ['stoch-rsi|stochrsi|stoch rsi|stochastic rsi', 'stochrsi'],
  ['hist|histo|histogramme?|histgram', 'histogram'],
  ['ema line|emas', 'ema'],
  ['smas|sma line', 'sma'],
  ['ma line|mas|dma|m\\.a\\.|media movil', 'ma'],
  ['hull ma|hull moving average|hull', 'hma'],
  ['hma hma', 'hma'],
  ['abv|abve|abvoe|abov', 'above'],
  ['blw|belw|belwo|bellow', 'below'],
  ['clodu|cluod', 'cloud'],
  ['biu|buyy|bui', 'buy'],
  ['huors?|horus|huor', 'hour'],
  ['dorps?|drpos|dropps', 'drops'],
  ['dya|dyas|dys', 'day'],
  ['twice(?= (?:the|its|as|a|normal|average|usual))', '2 times'],
  ['trading days?|sessions?', 'day'],
  ['capital', 'account'],
  ['ovr', 'over'],
  ['undr', 'under'],
  ['pls|plz', 'please'],
  ['wanna|wnat to|want to|want', 'want'],
  ['gonna', 'going to'],
  ['teh|hte|th', 'the'],
  ['adn|nd', 'and'],
  ['wen|whn|whne|wehn|whem', 'when'],
  ['frm|form', 'from'],
  ['evry|evrey|eveyr', 'every'],
  ['any ?time|each time|every ?time|everytime|evrytime', 'whenever'],
  ['sel|selll|sele', 'sell'],
  ['bying', 'buying'],
  ['gose|goess|goes', 'goes'],
  [
    '(?:its|it is|it s)(?= (?:back|at|up|down|above|below|over|under|plus|minus|in|been|not|still|already|more|less|(?:higher|lower)(?! (?:bb|band|bollinger|low|high))|cheaper|around|near|now|trading|going|red|green|oversold|overbought|gone|dropped|dropping|falling|rising|really|like|just|far|way|about|deeply|super|very|closed|closing|touching|on|out|off|within|between|outside|inside|\\d+(?:\\.\\d+)? (?:%|std|standard|stdevs?|sigma|deviations?|atrs?)))',
    'it is',
  ],
  ['its|it s', 'its'],
  ['bak', 'back'],
  ['til|till', 'until'],
  ['aftr', 'after'],
  ['thats|that is', 'that is'],
  ['cls|cl', 'close'],
  ['rr|r:r|r/r|risk:reward|risk/reward|risk reward ratio|risk to reward|risk-reward|risk-to-reward', 'risk reward'],
  ['reward:risk|reward/risk|reward-to-risk|reward to risk', 'reward risk'],
  ['nxt', 'next'],
  ['any close that is', 'when the close is'],
  ['bars held|bars_held|candles held|candle held', 'held for'],
  ['donchianhigh', 'donchian high'],
  ['donchianlow', 'donchian low'],
  ['taking profits?', 'take profit'],
  ['rate of change', 'roc'],
  ['(?:the )?roc (?:over|of|in) (?:the last |the past |the )?(\\d+) (candle|day|hour)s?', '$1 $2 roc'],
  ['yesterday was', 'previous day was'],
  ['ichi', 'ichimoku'],
  ['kumo cloud|kumo', 'cloud'],
  ['bnc|bnce', 'bounce'],
  ['mid ?line|mid ?band', 'middle band'],
  ['3 white soldiers', '3 green candle in a row'],
  ['3 black crows', '3 red candle in a row'],
  ['nr7', 'nr 7'],
  ['nav', 'account'],
  ['re ?sell', 'sell'],
  ['byu|buuy', 'buy'],
  ['stp', 'stop'],
  ['lon', 'long'],
  ['dayli|daliy|dialy|dayly', 'daily'],
  ['cros|crosss|corss', 'cross'],
  ['reds', 'red'],
  ['greens', 'green'],
  ['alot', 'a lot'],
  ['whats', 'what is'],
  ['conversion line|tenkan sen', 'tenkan'],
  ['base line|baseline|kijun sen', 'kijun'],
  ['xup|x up', 'crosses up'],
  ['xdown|xdn|x down', 'crosses down'],
  ['st(?= \\(? ?\\d)|super trend', 'supertrend'],
  ['mondays?|(?<=(?:on|every|each|until|till|next|by|from|to|through|this) )mon', 'monday'],
  ['tuesdays?|tues?', 'tuesday'],
  ['wednesdays?|weds?', 'wednesday'],
  ['thursdays?|thurs?', 'thursday'],
  ['fridays?|fri', 'friday'],
  ['saturdays?|sat(?! in)', 'saturday'],
  ['sundays?|sun', 'sunday'],
  ['(?<!(?:buy|buying|long|short|sell|trade) )gmt|utc time|utc 0', 'utc'],
  ['downwards?|to the downside', 'down'],
];
const SAME_WORDS = SAME.map(([from, to]) => [new RegExp(`(?<![\\w$\\uE000/.-])(?:${from})(?![\\w/]|-(?=\\w))`, 'g'), to] as const);

const LINE =
  '(?:the )?(?:(?:ema|sma) ?\\(? ?\\d+ ?\\)?|\\d+(?:[ -](?:period|candle|bar|day))? ?(?:ema|sma)|macd(?: line)?|(?:its )?signal(?: line)?|vwap|price)';
/** "The 200 SMA gets crossed from below by the 50 SMA": the 50 crosses above the 200. */
const PASSIVE = new RegExp(
  `(${LINE}) (?:(?:gets?|is|getting|being|was|has been) )*crossed (?:over )?(to the upside|upwards?|up|from (?:below|under|underneath|beneath)|to the downside|downwards?|down|from (?:above|over)) by (${LINE})`,
  'g',
);
const CROSS_OF = new RegExp(
  `\\b(?:a |the )?(crossunder|crossover|bullish cross|bearish cross) (?:of|between) (${LINE}) (?:and|with|over|under) (${LINE})`,
  'g',
);
/** "Sell at five percent, no wait, four percent": the last word counts. */
const TOOK_BACK = '(?:[ ,.]*(?:no wait|no|wait|actually|sorry|or rather|i mean|scratch that|make (?:it|that)|lets say|uh|um|yeah))+[ ,]+';

/** "Closes two days in a row above" as "2 daily closes in a row above". */
const inARowOf = (_: string, ...[, n = '', unit = '']: string[]): string =>
  `${n} ${unit === 'day' ? 'daily ' : unit === 'hour' ? 'hourly ' : ''}closes in a row `;
/** The words as the reader of talk sees them. "|" is the end of a line. */
/** Ways to say what the lab knows by another name. Each says the same thing in its words, and leaves nothing out. */
const PLACES = ZONE_NAMES.map((name) => ZONES[name].said).join('|');
/** Not behind the name of a line: "the 20 EMA has been rising for 5 candles" is no rising price. */
const NO_LINE = String.raw`(?<!\b(?:ema|sma|ma|average|vwap|rsi|macd|histogram|line|band|volume|atr|adx|mfi|cci|obv|stochastic|funding|slope)(?: (?!(?:and|or|but|when|if|while) )[^\s.;|,]+){0,3} )`;
/**
 * Not where a line is what stands "at its lowest", however many words are between: "RSI ( 14 ) is", "RSI is below 30 and". A new subject
 * after "and" ends it: "RSI is below 30 and price is".
 */
const ITS_OWN = '(?:is )?at (?:its|the) (?:lowest|highest) ';
const AT_ITS_END = String.raw`(?:is |its )?at (?:its|the) (lowest|highest) (?:price |level )?(?:since|in|for|of) (?:the last )?(\d+) (day|hour|candle)\b`;
const NOT_ITS_OWN = String.raw`(?<!\b(?:(?:rsi|stochrsi|macd|histogram|volume|atr|adx|mfi|cci|obv|stochastic|stoch|williams|roc|momentum|width|funding|slope|deviation|volatility)(?: (?!(?:and|or|but)(?! ${ITS_OWN}) |(?:when|if|while|with|as|then|once|after|buy|sell|long|short) )[^\s.;|,]+)*|(?:ema|sma|wma|hma|ma|average|vwap|line|band)(?: (?!(?:and|or|but|when|if|while|with|as|then|once|after|buy|sell|long|short) )[^\s.;|,]+)*) )`;
const EVERYDAY: readonly (readonly [RegExp, string])[] = [
  // "Buy SOL Monday 8am": on Monday at 8am.
  [
    /(?<!\b(?:on|every|each|and|or|to|until|till|last|next|this|after|before|of) )\b((?:mon|tues|wednes|thurs|fri|satur|sun)days?) (?=\d{1,2}(?::\d\d)? ?(?:am|pm|utc)\b|\d{1,2}:\d\d\b)/g,
    'on $1 at ',
  ],
  // "10% cheaper than a week ago", "20% higher than 3 days ago".
  [
    /(?:\b(?:trades?|costs?) )?\b(\d[\d.]* %) (?:cheaper|lower|less) than (?:(?:its|the) price |it was )?(an?|one|\d+) (hour|day|week|month)s? ago\b/g,
    'down $1 in $2 $3',
  ],
  [/\b(\d[\d.]* %) (?:higher|more expensive|dearer) than (an?|one|\d+) (hour|day|week|month)s? ago\b/g, 'up $1 in $2 $3'],
  // "Long BTC while it stays above its 20 day average": it ends when that is no longer so.
  [/(?<=^|[,.:;|] )(long|short) ([$\uE000]?\w+) (?:while|whilst|as long as) (?=(?:it|its|price|the price) )/g, 'be $1 $2 as long as '],
  [
    /(?<=^|[,.:;|] )buy ([$\uE000]?\w+) (?:while|whilst|as long as) (?=(?:it|price|the price) (?:stays|remains|holds|keeps) )/g,
    'be long $1 as long as ',
  ],
  // "Three percent under the day's open".
  [/\bthe day (open|high|low)\b/g, 'the $1 of the day'],
  // "Whenever the RSI on the 4 hour chart goes below 25".
  [
    /\bthe (rsi|macd|price) on the (\d+ (?:minute|hour)|daily) chart (?=(?:is|was|goes|went|gets|got|falls|fell|drops|dropped|crosses|crossed|rises|rose) )/g,
    'the $2 $1 ',
  ],
  [/\bwhat if i (?:bought|would buy|buy)\b/g, 'buy'],
  // "Could you test buying ETH when ... and selling at ...".
  [
    /(?<=^|[,.:;|] )(?:(?:can|could|would|will) you |please |i want to |i would like to |id like to |lets )*(?:test|try|backtest|check) (buying|shorting) (.*?)(?:,)? (?:and|then) (?:selling|covering) /g,
    '$1 $2 and get out ',
  ],
  [
    /(?<=^|[,.:;|] )(?:(?:can|could|would|will) you |please |i want to |i would like to |id like to |lets )*(?:test|try|backtest|check) (?=buying|shorting)/g,
    '',
  ],
  [/(?<=^|[,.:;|] )buying /g, 'buy '],
  [/(?<=^|[,.:;|] )shorting /g, 'short '],
  // "Whenever the RSI went below 25".
  [/\b(rsi|macd|it|price|\uE000\w+) went (?=above|below|over|under|up|down|back)/g, '$1 goes '],
  [/\b(rsi|macd|it|price|\uE000\w+) got (?=above|below|over|under|back)/g, '$1 gets '],
  [/\band sold (?=when |once |after |if )/g, 'and sell '],
  // "Volume is above average and at its highest in 20 candles": both are the volume.
  [
    /\bvolume ((?:(?!(?:and|or|but|when|if|while|with) )[^\s.;|,]+ )+)and (?:is )?(?=at (?:its|the) (?:lowest|highest) )/g,
    'volume $1and volume is ',
  ],
  // "At its lowest since 14 days" is the price. Who says "price" keeps that word: after a rule about the RSI, "it" is the RSI.
  [new RegExp(String.raw`\b(?:price|the close(?= is)) ${AT_ITS_END}`, 'g'), 'price makes a new $2 $3 $1'],
  // "RSI is at its lowest in 20 candles" is the RSI, and is read as it stands.
  [new RegExp(String.raw`(?:\bit |${NOT_ITS_OWN}\b)${AT_ITS_END}`, 'g'), 'it makes a new $2 $3 $1'],
  [/\ba new (\d+ (?:day|hour|candle)) lowest\b/g, 'a new $1 low'],
  [/\ba new (\d+ (?:day|hour|candle)) highest\b/g, 'a new $1 high'],
  // "At a 10% discount to its 30 day high".
  [/\bat an? (\d[\d.]* %) discount (?:to|from) /g, 'when it is $1 below '],
  // "Sell when it touches that average".
  [/\b(touches|hits|reaches|gets to|returns to|comes back to|falls to|rises to|crosses) that (average|line|ema|sma|ma)\b/g, '$1 the $2'],
  // "Has been climbing for 4 days".
  [
    new RegExp(
      String.raw`${NO_LINE}\b(?:has been|is|was) (?:climbing|rising|going up) for (\d+) (?:consecutive |straight )?(candle|hour|day)\b`,
      'g',
    ),
    'closes higher $1 $2 straight',
  ],
  [
    new RegExp(
      String.raw`${NO_LINE}\b(?:has been|is|was) (?:falling|dropping|sinking|going down) for (\d+) (?:consecutive |straight )?(candle|hour|day)\b`,
      'g',
    ),
    'closes lower $1 $2 straight',
  ],
  [/\bdispose of (?:it|them)\b/g, 'sell'],
  [/\bafter another (\d+) (?=(?:candle|hour|day|week)\b)/g, 'after $1 '],
  // "2 dollars 50".
  [/\b(\d+) usd (\d\d)\b(?! ?(?:%|candle|hour|day|week|minute|times|x\b|usd|ema|sma|bar))/g, '$1.$2 usd'],
  [/\b(?:sinks|slips|slides) (?:beneath|below|under) (?=\d|the )/g, 'falls below '],
  [/\bsurpasses (?=\d|the )/g, 'rises above '],
  [/\b(?:get|put) me in(?:to)? (?=[$\uE000]?\w+ (?:as soon as|when|if|once|whenever|at)\b)/g, 'buy '],
  // "When it doubles in a week".
  [
    /\b(it|\uE000\w+) doubles (?:its price |in price )?(?:in|within|over) (an?|one|the last|\d+) (?=(?:\d+ )?(?:hour|day|week|month)\b)/g,
    '$1 rises 100 % in $2 ',
  ],
  [
    /\b(it|\uE000\w+) halves (?:in price )?(?:in|within|over) (an?|one|the last|\d+) (?=(?:\d+ )?(?:hour|day|week|month)\b)/g,
    '$1 falls 50 % in $2 ',
  ],
  // "Red for at least 4 hours": each candle of an hour is red.
  [
    /\b(?:it is|its|it was|it has been|it stays|has been|stays) (red|green) for (?:at least )?(\d) (day|hour|candle)\b(?! (?:candle|high|low))/g,
    'there are $2 $1 $3 in a row',
  ],
  // "It takes back 60000".
  [/\b(it|\uE000\w+|price) (?:takes back|retakes|gets back over|gets back above|wins back) (?=\$?\d|the )/g, '$1 crosses above '],
  // "Down for the day".
  [/\b(up|down|red|green) (?:for|so far) (?:the day|today)\b/g, '$1 on the day'],
  // "Cheaper than 0.2".
  [/\b(?:is |gets |its )?cheaper than (?=\$?\d[\d.,]*(?! ?%))/g, 'is below '],
  // "It lost a fifth of its value in a month".
  [/\b(?:loses|lost|has lost|sheds|shed) half (?:of )?(?:its|the) (?:value|price) (?=in |within |over )/g, 'falls 50 % '],
  [/\b(?:loses|lost|has lost|sheds|shed) a quarter (?:of )?(?:its|the) (?:value|price) (?=in |within |over )/g, 'falls 25 % '],
  [/\b(?:loses|lost|has lost|sheds|shed) a fifth (?:of )?(?:its|the) (?:value|price) (?=in |within |over )/g, 'falls 20 % '],
  [/\b(?:loses|lost|has lost|sheds|shed) a tenth (?:of )?(?:its|the) (?:value|price) (?=in |within |over )/g, 'falls 10 % '],
  // "The 20 day line".
  [/\b(\d+) (day|hour|candle|week) line\b/g, '$1 $2 average'],
  // "Was above the 50 EMA yesterday and is below it today".
  [
    /\b(?:was|closed) (?:above|over) (the \d+ (?:\w+ )?(?:ema|sma|ma|average)) yesterday and (?:is |closes )?(?:below|under) (?:it|that) (?:today|now)\b/g,
    'crosses below $1 on the daily chart',
  ],
  [
    /\b(?:was|closed) (?:below|under) (the \d+ (?:\w+ )?(?:ema|sma|ma|average)) yesterday and (?:is |closes )?(?:above|over) (?:it|that) (?:today|now)\b/g,
    'crosses above $1 on the daily chart',
  ],
  // "Let go at 5% up\", "get some SOL whenever".
  [/\blet go (?=at |when |if |once |after )/g, 'sell '],
  [/^(?:get|grab|pick up) (?:some |a bit of |a little )(\uE000?\w+) (?=when |if |once |whenever |every )/g, 'buy $1 '],
  // "Today it is down 5%".
  [/\btoday (it is|its) ((?:up|down) (?:by |more than |over )*\d[\d.]* ?%)/g, '$1 $2 on the day'],
  // "Put 25% in SUI when", "put a quarter of my money in SUI".
  [
    /\b(?:put|stick|throw|invest) (half|a third|a quarter|\d+(?:\.\d+)? ?%)(?: of (?:it|everything|my (?:money|account|cash|capital|balance)|the (?:money|account|cash|capital|balance)))? (?:in|into|on) (\uE000?\w+) (?=when |if |once |whenever )(?!.*\b(?:buy|long|short)\b)/g,
    'buy $2 with $1 of my money ',
  ],
  // "It falls 3 days straight": each one closes lower than the one before.
  [
    new RegExp(
      String.raw`${NO_LINE}\b(?:falls|fell|drops|dropped|declines|declined|dumps|dumped|goes down|went down|is falling|is dropping) (?:for )?(\d+) (candle|hour|day|week) (?:straight|in a row|running)\b`,
      'g',
    ),
    'closes lower $1 $2 straight',
  ],
  [
    new RegExp(
      String.raw`${NO_LINE}\b(?:rises|rose|climbs|climbed|pumps|pumped|goes up|went up|is rising|is climbing) (?:for )?(\d+) (candle|hour|day|week) (?:straight|in a row|running)\b`,
      'g',
    ),
    'closes higher $1 $2 straight',
  ],
  [/\ball of (?=(?:the |its )?(?:last|past|previous) \d+ (?:candle|hour|day|week)\b)/g, ''],
  // "When the last 5 candles were all red".
  [
    /(?<!\bof (?:the |its )?)\b(?:the |its )?(?:last|past|previous) (\d+) (candle|hour|day|week)s? (?:are|were|have been|had been|closed|have closed|is|was) (?:all |each |every one )?(red|green)\b/g,
    'there are $1 $3 $2 in a row',
  ],
  // "A quarter of my money".
  [/\ba quarter (?=of (?:my|the) (?:money|account|cash|capital|balance)\b)/g, '25 % '],
  [/\b(?:a|one) third (?=of (?:my|the) (?:money|account|cash|capital|balance)\b)/g, '33.33 % '],
  // "Half of my money into ETH when".
  [
    /(^|[.|] )(?:put )?(half|a third|a quarter|\d+(?:\.\d+)? ?%) (?:of )?(?:all )?(?:my|the) (?:money|account|cash|capital|balance) (?:in|into|on) (\uE000?\w+) (?=when |if |once |whenever )(?!.*\b(?:buy|long|short)\b)/g,
    '$1buy $3 with $2 of my money ',
  ],
  // Other words for going in, each with a coin behind it.
  [
    /\b(?:hop into|jump into|ape into|ape|invest in|(?:start|open) (?:a |my )?position in|go for|snag|swing|trade) (\uE000?\w+) (?=when |if |once |whenever )(?!.*\b(?:buy|long|short)\b)/g,
    'buy $1 ',
  ],
  // "Down 5% since yesterday" and "overnight" are hours; the read-back names them.
  [/(?<=\d %) since yesterday\b(?! (?:close|high|low|open|morning|evening|noon))/g, ' in 1 day'],
  // "At 8 in the morning", "in the evening at 8", "each night at 10pm".
  [/\b(?:in the morning|mornings) at (\d{1,2})(?: ?am)?\b(?![:\d])/g, 'at $1am'],
  [/\b(?:in the (?:evening|afternoon)|at night) at (\d|1[01])(?: ?pm)?\b(?![:\d])/g, 'at $1pm'],
  [/\bat (\d{1,2}) in the morning\b/g, 'at $1am'],
  [/\bat (\d|1[01]) (?:in the (?:evening|afternoon)|at night)\b/g, 'at $1pm'],
  [/\b(?:each|every) morning at (\d{1,2})(?: ?am)?\b(?![:\d]| ?pm)/g, 'at $1am'],
  [/\b(?:each|every) (?:night|evening|afternoon) at (\d|1[01])(?: ?pm)?\b(?![:\d]| ?am)/g, 'at $1pm'],
  [/\b(?:each|every) (?:night|morning|evening|afternoon) (?=at (?:\d\d?:\d\d|\d+ ?[ap]m))/g, ''],
  // "Can't hold the 50 day average": it closes under it.
  [
    /\b(?:cant|cannot|can not|fails to|doesnt|does not) hold (?:above )?(?=(?:the |its )?(?:\d|yester|previous|last|low|sup|ema|sma|ma|average))/g,
    'closes below ',
  ],
  [/(?<=\b(?:from|off|below|above|under|over) )(?:its|the) previous week (high|low)\b/g, 'the $1 of the last 168 hour'],
  // "Cheaper than yesterday and the day before": two closes it is under.
  [
    /\b(?:cheaper|lower) than (?:it was )?yesterday and (?:than )?the day before(?: that)?\b/g,
    'below the close 1 day ago and the close is below the close 2 day ago',
  ],
  [/\b(?:cheaper|lower) than (?:it was )?yesterday\b(?! (?:close|high|low|open))/g, 'below the close 1 day ago'],
  [/\b(?:higher|dearer|more expensive) than (?:it was )?yesterday\b(?! (?:close|high|low|open))/g, 'above the close 1 day ago'],
  // "Down for the third day in a row".
  [
    /\b(up|down|red|green) for (?:the|a) (\d)(?:nd|rd|th)? (?:straight |consecutive )?(day|hour|candle|week) (?:in a row|running|straight)\b/g,
    '$1 $2 $3 in a row',
  ],
  // "When RSI is under 35 and it's a weekday, buy".
  [/ (?:, )?(?:and|if|while) (?:if )?(?:its|it is) (?:a |the )?(weekday|weekend)(?= (?:[.,;|])(?: |$)|$)/g, ' , only on $1s'],
  [/(\d(?: %)?) on weekends?(?= [.,;|]|$)/g, '$1 , only on weekends'],
  [/ (?:, )?(?:and|if|while) (?:if )?(?:its|it is) (?:a |the )?(weekday|weekend)(?= (?:buy|sell|short|go) )/g, ' on $1s ,'],
  // "Breaks out of its 10 day range to the upside".
  [
    /\bbreaks (?:out )?(?:of |from )?(?:its |the |a )?(\d+) (day|hour|candle|week) range (?:to the upside|to the top|upwards?|up)\b/g,
    'breaks above its $1 $2 high',
  ],
  [
    /\bbreaks (?:out |down )?(?:of |from )?(?:its |the |a )?(\d+) (day|hour|candle|week) range (?:to the downside|to the bottom|downwards?|down)\b/g,
    'breaks below its $1 $2 low',
  ],
  // "Get me into SOL after a 6% crash", "get me out 4% higher".
  [/\bget me (?:in to|into|in) (?=\uE000?\w+ (?:when|if|once|whenever|after|on|at)\b)/g, 'buy '],
  [/\bget me out\b/g, 'get out'],
  // "Monday morning at 9", "Friday evening at 8".
  [/\b((?:mon|tues|wednes|thurs|fri|satur|sun)days?) morning at (\d{1,2})(?: ?am)?(?= [^:\d]|$)/g, '$1 at $2am'],
  [/\b((?:mon|tues|wednes|thurs|fri|satur|sun)days?) (?:evening|afternoon|night) at (\d|1[01])(?: ?pm)?(?= [^:\d]|$)/g, '$1 at $2pm'],
  // "Buy BTC 1000 dollars every Monday".
  [/(^|[.,|] )buy (\uE000?[a-z]\w*) (\d{1,4}(?:\.\d+)? usd) (?=(?:when|if|once|whenever|on|every|each|at) )/g, '$1buy $3 of $2 '],
  // "When it's the lowest in 30 days".
  [/\b(it is|its) the (highest|lowest) (?=(?:in|of|for|over) )/g, '$1 at its $2 '],
  [/\bon the way (up|down) through (?=\$?\d)/g, 'when it crosses $1 through '],
  // "If DOGE does 10% in an hour".
  [
    /\b(if|when|once|whenever) (it|\uE000?[a-z]\w*) (?:does|makes|puts on|adds) (?:a |plus )?(\d[\d.]* %) (?=(?:in|within|over) )/g,
    '$1 $2 is up $3 ',
  ],
  // "The drop from yesterday's high is more than 7%".
  [
    /\b(if|when|once|whenever) the (?:drop|fall|decline|distance) from ((?:the |its )?[^.,;|%\d]{3,40}?) is (?:more than|over|above|bigger than|at least) (\d[\d.]* %)/g,
    '$1 it is more than $3 below $2',
  ],
  // "Short XRP for 24 hours whenever it rallies": how long it is held.
  [
    /\b(buy|short|long)( (?!(?:for|when|if) )\uE000?[a-z]\w*)? for (\d+ (?:hour|day|week|candle)) ((?:when|if|once|whenever|after) [^|]*?)(?= [.,;|]|$)/g,
    '$1$2 $4 , hold for $3',
  ],
  // "A flash crash of 5% in 15 minutes".
  [
    /\ba (?:sudden |quick |fast |sharp |flash )*(crash|drop|dump|fall|pump|rally|jump|spike) of (?:more than |over |at least )?(\d[\d.]* %) (?=(?:in|within|over) )/g,
    'a $2 $1 ',
  ],
  [/\b(?:flash|sudden) (crash|drop|dump|fall|pump|rally|jump|spike)\b/g, '$1'],
  // "The price is stretched 10% above the 50 EMA".
  [/\b(?:is |gets )?(?:stretched|extended|overextended) (?=(?:more than |over )?\d[\d.]* % (?:above|below|over|under) )/g, 'is '],
  // "It goes from red to green on the day": over what the day began with.
  [/\b(?:goes|turns|flips|moves|crosses) from red to green (?:on|for) the day\b/g, 'crosses above the open of the day'],
  [/\b(?:goes|turns|flips|moves|crosses) from green to red (?:on|for) the day\b/g, 'crosses below the open of the day'],
  // "If it's the third red day", "makes 3 higher closes in a row".
  [/\b(?:it is|its) (?:the|a) second (?=(?:red|green|up|down) (?:day|candle|hour|week)\b)/g, 'its the 2 '],
  [/\b(?:it is|its) (?:the|a) third (?=(?:red|green|up|down) (?:day|candle|hour|week)\b)/g, 'its the 3 '],
  [/\b(?:it is|its) (?:the|a) fourth (?=(?:red|green|up|down) (?:day|candle|hour|week)\b)/g, 'its the 4 '],
  [
    /\b(?:it is|its) (?:the|a) (\d)(?:nd|rd|th)? (red|green|up|down) (day|candle|hour|week)(?: in a row| running)?(?= [.,;|])/g,
    'there are $1 $2 $3 in a row',
  ],
  [/\b(?:makes|has|prints|gets) (\d+) (higher|lower) closes in a row\b/g, 'has $1 $2 closes in a row'],
  // "On Tuesdays and Thursdays at 14:00".
  [
    /\b(?:(?:on|every|each) )*((?:mon|tues|wednes|thurs|fri|satur|sun)day)s? (?:and|or) (?:(?:on|every|each) )*((?:mon|tues|wednes|thurs|fri|satur|sun)day)s? at (\d\d?:\d\d|\d\d? ?[ap]m)(?: utc)?(?= |$)/g,
    'on $1 at $3 or on $2 at $3',
  ],
  [/\b(?:every|each) day (?=at (?:noon|midday|midnight)\b)/g, ''],
  [/(^|[.,|] )buy (\uE000?[a-z]\w*) for (\d{1,4}(?:\.\d+)? usd) (?=(?:on|every|each|at) )/g, '$1buy $3 of $2 '],
  // "Gains more than 2% in the first hour of the day", "in the first 4 hours".
  [/(\d %) (?:in|within|during) the first hour(?: of (?:the|each|every) day)?(?= |$)/g, '$1 in 1 hour at 01:00 utc'],
  [/(\d %) (?:in|within|during) the first ([2-9]) hour(?: of (?:the|each|every) day)?(?= |$)/g, '$1 in $2 hour at 0$2:00 utc'],
  // "5% away from its 7 day high" is under it, and "5% off its low" is over it.
  [
    /(\d (?:%|atr)) away from ((?:(?:the|its|a|an|last|recent|previous|\d+|candle|day|hour|week|month|all time) )*(?:high|top|peak|highest|ath))\b/g,
    '$1 below $2',
  ],
  [
    /(\d (?:%|atr)) away from ((?:(?:the|its|a|an|last|recent|previous|\d+|candle|day|hour|week|month|all time) )*(?:low|bottom|lowest|atl))\b/g,
    '$1 above $2',
  ],
  [
    /\b((?:is|its|trades|sits|be|gets|was|at)(?: (?:more than|over|at least|about|around|now|already|like))* \d[\d.]* (?:%|atr)) (?:from|off) ((?:(?:the|its|a|an|last|recent|previous|\d+|candle|day|hour|week|month|all time) )*(?:low|bottom|lowest|atl))\b/g,
    '$1 above $2',
  ],
  // "Wait for BNB to drop 3% below yesterday's close, then buy": one rule, and it buys when that is so.
  [
    /(^|[.|] )(?:(?:i|lets|just) )*wait for (\uE000?[a-z]\w*) to (drop|fall|dip|rise|climb|jump|pump|dump|get|close|trade) ((?:(?!(?:and|or|then|before|after) )[^\s.;|,]\S* )+?)(?:, )?(?:and )?then (buy|short|go long|go short|sell short)(?: it)?(?= [.,;|]| and |$)/g,
    '$1$5 $2 when it $3s $4',
  ],
  // "Volume is 50% higher than normal".
  [
    /\bvolume (?:is |goes |gets )?(?:at least |more than |over )?([1-9])(?:0|(\d)) % (?:higher|above|over|bigger|more)(?: than)? (?:the |its )?(?:normal|usual|average)\b/g,
    'volume is above 1.$1$2 times the average',
  ],
  [/\b(sell|out|exit|cover|close) a (day|week) later\b/g, '$1 after 1 $2'],
  // "Monday to Friday at 1pm".
  [
    /(^|[.,|:] )((?:buy|short|long)(?: (?!(?:on|only|monday|weekdays?|when|if) )\uE000?[a-z]\w*)?) (?:(?:on|only) )*(?:monday (?:to|through|till|until) friday|weekdays?) at (\d\d?:\d\d|\d\d? ?[ap]m)(?: utc)?(?= |$)/g,
    '$1$2 at $3 , only on weekdays ,',
  ],
  // "A 5% pop within an hour".
  // "10% below its 30 day average, sell at that average".
  [/\b(sell|out|cover|exit|close) at (?:that|the same) average\b/g, '$1 at the average'],
  [/(\d %) (?:pop|surge|bump|burst)(?= (?:in|within|over|on) )/g, '$1 pump'],
  [/(\d %) (?:slide|slip|tumble|plunge|sell ?off)(?= (?:in|within|over|on) )/g, '$1 drop'],
  // "Its average price of the last 30 days".
  [/\b(the|its) average (?:price )?(?:of|over|in|for) the (?:last|past) (\d+) (day|hour|candle|week)\b/g, '$1 $2 $3 average'],
  [/\b(?:the|this) weeks? (?:top|peak)\b/g, 'the high of the week'],
  [/\b(?:the|this) weeks? bottom\b/g, 'the low of the week'],
  // "3% under its open today" is the open of the day, on candles of any length.
  [/\b(?:its|the|todays) (open|high|low)(?: price)? (?:of |from |for )?today\b/g, 'the $1 of the day'],
  [/\b(?:today it|it today) opened\b/g, 'the open of the day'],
  // "If it's green 3 days straight".
  [
    /\b(?:it is|its|it was|it has been|it closes) (red|green) (?:for )?(\d) (day|hour|candle) (?:straight|in a row|running)\b/g,
    'there are $2 $1 $3 in a row',
  ],
  // "It is below 3000 for more than 2 days" is how long that has to be so, and never how long somebody holds.
  [
    /\b(?:is|its|it is|has been|been|was|stays|remains|trades|closes|goes|gets|falls|drops|rises|sits) ((?:above|below|over|under) [^.,;|]{1,40}?) for (?:more than|at least|over|longer than|a minimum of) (?=\d+ (?:candle|hour|day|minute)\b)/g,
    'stays $1 for ',
  ],
  // "At 9 London time". A 4 without more could be the afternoon.
  [new RegExp(`\\bat ([01]\\d|2[0-3]|8|9) (?=(?:in )?(?:${PLACES})(?: time)?(?= |$))`, 'g'), 'at $1:00 '],
  // "At 7am Bali time on Mondays".
  [
    new RegExp(
      `\\bat (\\d\\d?(?::\\d\\d)?(?: ?[ap]m)? (?:in )?(?:${PLACES})(?: time)?) (?:(?:on|every|each) )+((?:mon|tues|wednes|thurs|fri|satur|sun)days?)\\b`,
      'g',
    ),
    'on $2 at $1',
  ],
  // "7% below this week's high".
  [/\b(?:the|this|its) weeks? (high|low)\b/g, 'the $1 of the week'],
  [/\b(high|low) of this week\b/g, '$1 of the week'],
  // "7% below the high of the week ... back at the high".
  [
    /\b(high|low) of the (week|(?:last|past) \d+ (?:day|hour|week|candle))\b([^|]*\bback (?:at|to)) (?:the|that) \1(?= (?:[.,;|]|and|or|with|stop)(?: |$)|$)/g,
    '$1 of the $2$3 the $1 of the $2',
  ],
  // "Its top of the last week", "its monthly high".
  [/\b(?:top|peak) (?:of|in|over) the (?:last|past) week\b/g, 'high of the last 168 hour'],
  [/\bbottom (?:of|in|over) the (?:last|past) week\b/g, 'low of the last 168 hour'],
  [/\b(?:top|peak) (of|in|over) the (last|past)\b/g, 'high $1 the $2'],
  [/\b(the|its) monthly (high|low)\b/g, '$1 30 day $2'],
  [/\b(the|its) weekly (high|low)\b/g, '$1 7 day $2'],
  // "Today's close is higher than the close 20 days ago" is how today closes.
  [/\b(?:the )?todays (?:daily )?clos(?:e|ing price) (?:is )?(?=(?:higher|lower|above|below|over|under|greater|less) )/g, 'today closes '],
  // "Short when lower than 20 days ago": the close of now against the one of then.
  [
    /\b(when|if|while|and) (?:(?:it|today|(?:the )?(?:close|price)) (?:is|closes) )?higher than (?:the close |it was )?(\d+ (?:day|candle|hour|week)) (?:ago|earlier|before)\b/g,
    '$1 the close is above the close $2 ago',
  ],
  [
    /\b(when|if|while|and) (?:(?:it|today|(?:the )?(?:close|price)) (?:is|closes) )?lower than (?:the close |it was )?(\d+ (?:day|candle|hour|week)) (?:ago|earlier|before)\b/g,
    '$1 the close is below the close $2 ago',
  ],
  // "Buy the dip on LINK: minus 6% from the high of the last day".
  [
    /\b(buy|long) (?:the |a )?(?:dips?|pullbacks?|drops?) (?:on|in|of) (\uE000?\w+) ?[:,] ?(?:minus|down|-) ?(\d[\d.]*) ?% (?=(?:from|off|below|under) )/g,
    '$1 $2 when it is down $3 % ',
  ],
  // The last day is the 24 hours until now, and not the candle of yesterday.
  [/\b(high|low)(est)?( price)? (of|in|over|within) the (?:last|past) (?:1 )?day\b/g, '$1$2$3 $4 the last 24 hour'],
  // "ETH: buy daily when it closes above ..." names the candles, as "buy ETH daily when" does.
  [/^([^.|]*?)\b(buy|short|long) (?:on the )?daily (?=when |if |once )/g, 'daily chart . $1$2 '],
  // "MACD crosses up below zero" turns up while it is still under it, and "up over zero" is zero itself.
  [
    /\bmacd (?:line )?(?:crosses|cross|turns) up (?:below|under|beneath) (?:the )?(?:zero|0)(?: line)?\b(?!\.)/g,
    'macd is below 0 and macd crosses up',
  ],
  [
    /\bmacd (?:line )?(?:crosses|cross|turns) down (?:above|over) (?:the )?(?:zero|0)(?: line)?\b(?!\.)/g,
    'macd is above 0 and macd crosses down',
  ],
  [/\b(?:the )?(?:open|opening price) of the (?:current |same )?day\b/g, 'todays open'],
  // "Price must be below the 50 EMA." is a rule for every way in.
  [
    /(?<=^|[.;|] )(?:the )?(price|close|volume|adx|macd|rsi(?: \(? ?\d+(?: \))?)?) (?:must|has to|should|needs to|got to) be /g,
    'only when $1 is ',
  ],
  [
    /\b(?:dont|do not|never) (?:hold|keep)(?: (?:it|them|the trade|a trade|on))? (?:for )?(?:longer|more) than (?=(?:\d+|an?|one) (?:candle|minute|hour|day|week))/g,
    'hold for at most ',
  ],
  [/\b(?:do|make|place) an? (buy|sell|short|long)\b/g, '$1'],
  [/\barrives? (?:to|at)\b/g, 'reaches'],
  [/\b((?:1|4|5|15) (?:minute|hour)|daily|hourly) scalp(?:ing|er)?(?: (?:idea|setup|strategy|trade))?(?= ?[:.,;|]|$)/g, '$1'],
  [
    /\b(?:close|exit|cover|end|flatten) (?:both|either|all|the) (?:sides?|positions|trades|directions?)(?= (?:when|if|once|at|on|after))/g,
    'exit both',
  ],
  [/(\uE000\w+) (?:coin|token|crypto)(?= )(?! (?:to|which|that))/g, '$1'],
  [
    /(?: ,)? (?:(?:and|or|just) )?no matter (?:what|if|whether)?(?: (?:it is |i am |in )?(?:a )?(?:profit|loss|win|green|red|up|down|happens)(?: or (?:a )?(?:profit|loss|lose|red|green|down|up))?)?(?= [.,;|]|$)/g,
    '',
  ],
  [
    /\b(?:if|when|once) it (?:drops|falls|gives back|comes down) (\d[\d.]*) % from (?:my|the|its) (?:highest|best|max|peak|top) (?:profit|gain|price since (?:entry|i bought))\b/g,
    'with a trailing stop of $1 %',
  ],
  // The usual lengths add nothing.
  [/\b((?:ichimoku )?(?:cloud|kumo)|ichimoku) \( ?9 ?, ?26 ?, ?52(?: ?, ?26)? ?\)/g, '$1'],
  [/\bkeltner (channels?) \( ?(\d+)(?: (?:ema|candle))? ?[,.] ?(\d+(?:\.\d+)?)(?: (?:times )?atr)? ?\)/g, 'keltner $1 ( $2 , $3 )'],
  [
    /\b(?:(?:with|and|has|on) )(?:a )?(\d+(?:\.\d+)?) times (?:the )?volume of the (?:last|previous) (?:one|candle)\b/g,
    'and volume is above $1 times the previous candle',
  ],
  [
    /\bvolume (?:(?:is|was|of|at least|above|over|more than|bigger than) )*(\d+(?:\.\d+)?) times (?:the )?(?:volume (?:of|on|in) the (?:last|previous) (?:one|candle)|(?:last|previous) (?:one|candle)s?(?: volume)?)\b/g,
    'volume is above $1 times the previous candle',
  ],
  [/\breverse on (?:the |a )?signal\b/g, 'reverse on the opposite signal'],
  [/(?<=^|[.;|] )do (?:like |about |maybe )?(?=\d[\d.]* usd (?:worth )?of )/g, 'buy '],
  [
    /(?<=^|[.;|] )(?:i )?put (\d[\d.]* %) of my (?:account|money|balance) (?:into|in|on) (\uE000\w+)(?= )(?!.* buy )/g,
    'buy $2 with $1 of my account',
  ],
  [/\b(no stop(?: loss)?)(?: ,)? just hold(?: it)?(?= )/g, '$1'],
  [
    /\b((?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?: (?:morning|night|evening|close|open))?) (?:every|each) week(?= )/g,
    '$1',
  ],
  [
    /^(?:(?:hey|hi|hello|ok|okay|yo|so|please)(?: ,)? )*(?:(?:can|could|would) (?:you|we) )?(?:please )?(?:run|do|make) (?:me )?an? (?:quick )?(?:test|backtest|back test) (?:on|for|of|with) (\uE000\w+) (?:where|in which|when) (?:i|we|you) (?=buy|short|sell|go)/g,
    '$1 . ',
  ],
  [/\b(?:rest of the time|the rest(?: of the time)?|otherwise|else)(?: (?:in|stay in|i am in|go to|sit in))? cash\b/g, 'otherwise cash'],
  // "Drops below 25 and then crosses up 30": the second is the moment.
  [
    /\b(rsi(?: \(? ?\d+(?: \))?)?) (?:is |goes |falls |drops |gets |down |dips )*(?:below|under) (\d+) (?:and )?then (?:it )?(?:crosses|cross|goes|comes|climbs|rises|gets)(?: (?:back|up|above|over|to))+ (\d+)(?= )/g,
    '$1 crosses above $3 after dipping below $2',
  ],
  [
    /\b(rsi(?: \(? ?\d+(?: \))?)?) (?:is |goes |rises |climbs |gets |up |spikes )*(?:above|over) (\d+) (?:and )?then (?:it )?(?:crosses|cross|goes|comes|falls|drops|gets)(?: (?:back|down|below|under|to))+ (\d+)(?= )/g,
    '$1 crosses below $3 after rising above $2',
  ],
  // "Supertrend flips green = long / red = short".
  [
    /\b(supertrend(?: \( [\d., ]+ \))?) (?:flips?|turns?|goes)? ?green ?(?:=|:|then|;) ?(?:long|buy) ?(?:[/,;]|and) ?red ?(?:=|:|then|;) ?(?:short|sell)\b/g,
    'long when $1 turns green , short when $1 turns red',
  ],
];
/** "For more than 2 days" is so on the third day in a row at the soonest. */
const LONGER_THAN =
  /\b(for|after) (?:the last )?(?:more than|over|longer than) (\d{1,2}|an?|one|two|three) (?=(?:candle|hour|day|minute)\b)/g;
const FEW: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3 };
const atLeast = (s: string): string =>
  s.replace(LONGER_THAN, (_, ...[word, n = '']: string[]) => `${word} at least ${String((FEW[n] ?? Number(n)) + 1)} `);
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
/** "If Monday closes red" is known when Tuesday begins, and "on Tuesday if Monday was red" says the same. */
const howADayWent = (s: string): string => {
  const [all, , , name = ''] = HOW_IT_WENT.exec(s) ?? [];
  if (all === undefined) return s;
  const next = DAYS[(DAYS.indexOf(name) + 1) % 7] ?? '';
  const [, one, two] =
    new RegExp(`(\\bon ${next}s? )|\\b((?:mon|tues|wednes|thurs|fri|satur|sun)days?\\b.*)`).exec(s.slice(0, s.indexOf(all))) ?? [];
  if (one === undefined && two !== undefined) return s;
  return s
    .replace(`on ${next} `, '')
    .replace(
      HOW_IT_WENT,
      (_, ...[when = '', , , way = '']: string[]) =>
        `${when} it is ${/red|down|lower/.test(way) ? 'down' : 'up'} on the day on ${next} at 00:00 utc`,
    );
};
const HOW_IT_WENT =
  /\b(if|when|once|whenever) (last |the last )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday) (?:is|was|closes|closed|ends|ended|finishes|finished) (?:a )?(red|green|down|up|lower|higher)\b(?: day)?(?! \d)/;
const everyday = (s: string): string =>
  EVERYDAY.reduce((text, [from, to]) => text.replace(from, to), atLeast(itsOpen(fastAndSlow(howADayWent(s)))));
/** The names a script gives its lines, and how a person says them. */
const KEYS: readonly (readonly [string, string])[] = [
  ['(?:candle|bar|kline)s?(?: size| length)?|interval|tf', 'timeframe : '],
  [
    '(?:long|buy)(?: (?:entry|rule|condition|when|if|signal))?|(?:entry|enter|open)(?: a)? long(?: (?:rule|condition|when|if))?',
    'buy when ',
  ],
  ['short(?: (?:entry|rule|condition|when|if|signal))?|(?:entry|enter|open)(?: a)? short(?: (?:rule|condition|when|if))?', 'short when '],
  [
    '(?:exit|close) long(?: (?:rule|condition|when|if))?|long exit(?: (?:rule|condition))?|sell(?: (?:rule|condition|when|if|signal))?',
    'sell when ',
  ],
  [
    '(?:exit|close|cover) short(?: (?:rule|condition|when|if))?|short exit(?: (?:rule|condition))?|cover(?: (?:rule|condition|when|if))?',
    'cover when ',
  ],
  ['exit (?:rule|condition|when|if|signal)', 'exit when '],
  ['max (?:hold|holding|bars)(?: (?:bars|time|period|candles?))?|time (?:stop|exit)', 'hold for at most '],
];
export function plainText(text: string, names: CoinNames): string {
  const isShort = /\bshort/i.test(text) && !/\b(?:buy|long)\b/i.test(text);
  let s = names
    // "TrailingStop: 8%", "MaxHoldBars: 40".
    .mark(
      sameThing(text)
        .replaceAll('\r', '')
        .replace(/(?<=\b[A-Z][a-z]{2,}|\b[A-Z][a-z]{2,}[A-Z][a-z]{2,})(?=[A-Z][a-z]{2,}(?:[A-Z]|\b))(?=[A-Za-z]* ?[:=])/g, ' '),
    )
    .replace(/\b1M\b/g, '1 month')
    .toLowerCase()
    // "Entry: ... / Exit: ... / Stop: ...": a slash before a name ends a line.
    .replace(
      /\s*\/(?=(?:(?:long|short)[ _])?(?:entry|exit|stop|stop.?loss|sl|tp|target|take.profit|filter|trigger|size|position.size|sizing|fees?|side|tf|timeframe|candles?|bar size|max hold|risk|cooldown|initial capital|capital|coin|short|long|strategy|session)[a-z_ ]{0,12}:)/g,
      ' | ',
    )
    .replace(
      /\b(max|min) ?\( ?(high|low|close)s? ?\[ ?1 ?(?:\.\.|:|-) ?(\d+) ?\] ?\)/g,
      (_, ...[most, of, n]: string[]) => `the ${most === 'max' ? 'highest' : 'lowest'} ${of} of the previous ${n} candles`,
    )
    .replace(
      /\b(max|min) ?\( ?(high|low|close)s? ?\[ ?t ?- ?(\d+) ?: ?t ?\] ?\)/g,
      (_, ...[most, of, n]: string[]) => `the ${most === 'max' ? 'highest' : 'lowest'} ${of} of the previous ${n} candles`,
    )
    // Formulas in a sentence: "ta.rsi(close, 14)", "ta.crossover(a, b)", "strategy.entry("L", strategy.long)".
    .replace(/\bta\. ?(rsi|ema|sma|wma|hma) ?\( ?close ?, ?(\d+) ?\)/g, '$1($2)')
    .replace(/\bta\. ?(sma|ema) ?\( ?vol(?:ume)? ?, ?(\d+) ?\)/g, '$2 candle average volume')
    .replace(/\bta\. ?highest ?\( ?(?:high ?, ?)?(\d+) ?\)(?: ?\[ ?1 ?\])?/g, 'the highest high of the last $1 candles')
    .replace(/\bta\. ?lowest ?\( ?(?:low ?, ?)?(\d+) ?\)(?: ?\[ ?1 ?\])?/g, 'the lowest low of the last $1 candles')
    .replace(/\bta\. ?atr ?\( ?(\d+) ?\)/g, 'atr($1)')
    .replace(
      /\b(?:ta\. ?)?cross(over|under) ?\( ?([^(),]+(?:\([^()]*\))?) ?, ?([^(),]+(?:\([^()]*\))?) ?\)/g,
      (_, ...[way, a, b]: string[]) => `${a} crosses ${way === 'over' ? 'above' : 'below'} ${b}`,
    )
    .replace(/\bstrategy\. ?entry ?\( ?(?:"[^"]*"|'[^']*'|\w+) ?, ?strategy\. ?(long|short) ?\)/g, (_, side: string) =>
      side === 'long' ? 'buy' : 'short',
    )
    .replace(/\bstrategy\. ?close(?: ?\([^()]*\)|_all ?\( ?\))/g, 'sell')
    .replace(/\b(?:wait|waiting) to (buy|short|go long|go short|get in|enter) until\b/g, '$1 when')
    .replace(/\b(buy|sell|short|long)( the| this)? token\b/g, '$1 the coin')
    .replace(MONEY_EACH_TIME, '$1per trade')
    // Names of fields: "pair: BTC", "condition_long: ...", "max_hold_bars: 40", "capital_per_trade: $500".
    .replace(/(?<=^|[|\n/;,] *)(?:pair|symbol|ticker|instrument|asset|market) ?[:=] ?(?=[\uE000a-z])/g, '')
    .replace(/(?<=^|[|\n/;,] *)(?:interval|frame|resolution) ?[:=] ?(?=\d|[hmd]\d)/g, 'timeframe: ')
    .replace(/\b(?:condition[_ ]?(long|short)|(long|short)[_ ]?condition)(?= ?[:=])/g, (_, a?: string, b?: string) => `${a ?? b} entry`)
    .replace(/\b(?:condition[_ ]?exit|exit[_ ]?condition)(?= ?[:=])/g, 'exit')
    .replace(/\bmax[_ ]?hold[_ ]?(?:bars|candles)? ?[:=] ?(\d+)(?: ?(?:bars|candles))?/g, 'sell after $1 candles')
    .replace(/\b(?:capital|cash|money|usd)[_ ]?per[_ ]?trade ?[:=] ?(\$ ?[\d.,]+k?)/g, '$1 per trade')
    // "Friday night at 20:00" is said by its time.
    .replace(
      /\b((?:mon|tues|wednes|thurs|fri|satur|sun)days?) (?:morning|afternoon|evening|night|noon)s?(?= (?:(?:at|around|about) )*\d\d?(?::\d\d| ?(?:am|pm|utc)))/g,
      '$1',
    )
    .replace(/\b(?:around|about)(?= \d\d?:\d\d)/g, 'at')
    // "10 EMA > 30 EMA > 60 EMA" are two rules.
    .replace(
      /((?:ema|sma) ?\(? ?\d+ ?\)?|\d+ ?(?:ema|sma)) ?([<>]) ?((?:ema|sma) ?\(? ?\d+ ?\)?|\d+ ?(?:ema|sma)) ?\2 ?((?:ema|sma) ?\(? ?\d+ ?\)?|\d+ ?(?:ema|sma))/g,
      '$1 $2 $3 and $3 $2 $4',
    )
    // "Hold BTC while ..., and sit in cash the rest of the time": the way out is in the "while".
    .replace(
      /(?<=\b(?:hold|holding|own|owning|stay in|be in|be long)\b.*),? (?:and |then )?(?:sit|stay|be|go|park|move|switch)(?:ing)? (?:in|into|to) (?:stables?|stablecoins?|cash|usd[tc]?)(?: (?:the rest of the time|otherwise|when its not|if not|for the rest))?(?= ?(?:[.?!,;]|$))/gs,
      '',
    )
    .replace(/\b(\d+) (candles?|bars|days|hours|weeks|closes)(?: \w+)? running\b/g, '$1 $2 in a row')
    .replace(/ > ?(?=(?:go )?(?:long|short|buy|sell)\b)/g, ' then ')
    .replace(
      /\bso (?:that )?(?:a|the|each|every|one) (?:stop|loss|losing trade)(?: (?:out|hit))? (?:costs?|loses?|is|equals?) (?:me )?(\d[\d.]* ?%)/g,
      'risk $1',
    )
    .replace(/\bsize it (?=risk \d)/g, '')
    .replace(/\baccount for (?=[^.|;]{0,20}\b(?:commissions?|fees?|slippage)\b)/g, 'include ')
    .replace(/\b(ema|sma|hma|rsi|atr|adx|vwap|macd|cci|mfi)(?: ?\(?)\1\b/g, '$1')
    .replace(/\b(?:pour ?cents?|por ?ciento|por ?cento|prozent)\b/g, '%')
    .replace(/\brisk nothing fancy\b/g, '')
    .replace(
      PASSIVE,
      (_, ...[of, way = '', by]: string[]) => `${by} crosses ${/up|below|under|beneath/.test(way) ? 'above' : 'below'} ${of}`,
    )
    .replace(CROSS_OF, (_, ...[way = '', a, b]: string[]) => `${a} crosses ${/over|bullish/.test(way) ? 'above' : 'below'} ${b}`)
    .replace(
      /\b(cross(?:es|ing|ed)?|goes|going|moves|moving|falls|drops|slips|heads) down (?:past|through|thru|over|under|below|beneath)\b/g,
      '$1 below',
    )
    .replace(/\b(cross(?:es|ing|ed)?|goes|going|moves|moving|climbs|pushes|heads) up (?:past|through|thru|over|above)\b/g, '$1 above')
    .replace(/\bcross(?:es|ing)? from ?(?:<|below|under) ?(?=\d)/g, 'crosses above ')
    .replace(/\bcross(?:es|ing)? from ?(?:>|above|over) ?(?=\d)/g, 'crosses below ')
    .replace(/\b((?:red|green)(?:,? (?:red|green))+)\b/g, (all: string) => {
      const said = all.split(/,? /);
      return said.every((one) => one === said[0]) ? `${said.length} ${said[0]} candles in a row` : all;
    })
    .replace(
      /(?<!\b(?:\d+|two|three|four|five|six|seven) (?:\w+ )?)\bback[- ]to[- ]back (red|green) (?:candles?|bars|closes)\b/g,
      '2 $1 candles in a row',
    )
    .replace(
      /\b(\d+|two|three|four|five|six|seven) (?:consecutive |straight )?(higher|lower)[- ]closing (?:candles|bars|days)\b/g,
      '$1 $2 closes in a row',
    )
    .replace(/\b(buy|short|sell) if (?:so|thats so|thats the case|true)\b/g, '$1')
    .replace(/(^|[.|;\n] ?)(?:test|try|testing) (?=(?:the )?(?:sma|ema|rsi|macd|\d+ ?(?:sma|ema)))/g, '$1')
    .replace(/\b(?:down|up) (\S+) ?(?:percent|%), well (?=\S+ ?(?:percent|%)(?: or more)? (?:below|under|above))/g, '')
    // "A golden cross trade: long the golden cross" names it twice.
    .replace(/\b(?:golden|death) cross (?:trade|strategy|system|setup|idea|play)(?=.*\b(?:golden|death) cross\b)/gs, 'idea')
    .replace(
      /\bcross(es|ing|ed)?(?: back)?(?: to)? ?([<>])=?/g,
      (_, form: string | undefined, sign: string) => `cross${form ?? ''} ${sign === '>' ? 'above' : 'below'} `,
    )
    .replace(
      new RegExp(`\\b(a |the |any |every )?(?:dip|drop|fall|pullback|pull back|retrace)s?(?: (?:back|down))* to (?=${LINE})`, 'g'),
      // Whoever only goes short waits for a rise to it, so there a fall to it stays what it is.
      (all: string, before?: string) => {
        const isFall = !/pull/.test(all) && isShort;
        return isFall ? all : before === undefined ? 'touches ' : `${before}touch of `;
      },
    )
    .replace(/\bb2b\b/g, 'back to back')
    .replace(/(?<=\d)pct\b/g, '%')
    .replace(/\buniversal(?: time)?\b/g, 'utc')
    .replace(
      /\b(\d\d?)(?::00)? (?:oclock )?in the (morning|afternoon|evening)\b/g,
      (_, ...[n, half]: string[]) => `${n}${half === 'morning' ? 'am' : 'pm'}`,
    )
    .replace(/\b([01]\d|2[0-3])([0-5]\d) ?(?:z|utc|gmt|hours)\b/g, '$1:$2 utc')
    .replace(/\b([01]?\d|2[0-3])h ?(?:z|utc|gmt)\b/g, '$1:00 utc')
    .replace(/\b(\d\d?:\d\d)z\b/g, '$1 utc')
    // "L BTC 15m", "S AVAX 1h": the side of a trade in one letter.
    .replace(/^\s*(l|s) (?=[\uE000a-z]+ (?:\d|m\d|h\d|d\b))/, (_, side: string) => (side === 'l' ? 'long ' : 'short '))
    .replace(/\bbar ?:/g, 'timeframe:')
    .replace(/(?<!\bpin )(?<!\bpin-)\bbar\b(?! ?(?:size|:))/g, 'candle')
    .replace(/(?<=\bmacd\b.*) \(?12[ ,/]{1,3}26[ ,/]{1,3}9\)?(?![\d%])/gs, ' ')
    .replace(/[’'`´]/g, '')
    // "L: ...", "S when ...", "-> L", "close L".
    .replace(
      /(^|\n|[.;|,] |-> ?|=> ?|\b(?:then|take|go|open|enter) )(l|s)(?= ?(?::|$|\n|\.)| (?:on|if|when|whenever|after|at|once)\b)/g,
      (_, before: string, side: string) => `${before}${side === 'l' ? 'long' : 'short'}`,
    )
    .replace(/\b(exit|close|sell|flatten|cover|out of) (?:l|s)\b(?! ?(?:&|\/))/g, '$1')
    .replace(/((?:exit|close|sell|flatten) ?:? ?.*)\bl exit\b/g, '$1')
    // "$80k+" and "3%+".
    .replace(/((?:\$ ?)?\d[\d.,]*\d?(?: ?k)?)\+(?=\s|$)/g, '$1 or above')
    .replace(/(%|\bpct|\bpercent)\+(?=\s|$)/g, '$1 or more')
    .replace(/\bentry(?: price)? ?- ?(?=\d[\d.]* ?\*? ?(?:x ?)?(?:ta\.)?atr)/g, 'entry minus ')
    .replace(/(?<=\d) ?\* ?(?=[a-z(])/g, ' times ')
    .replace(/(?<=[a-z]) ?\* ?(?=\d)/g, ' times ')
    .replace(/\+ ?di\b|\bdi ?\+(?!\d)/g, 'plusdi')
    .replace(/(?<![\w])- ?di\b|\bdi ?-(?![\d\w])/g, 'minusdi')
    .replace(/\bl\/s\b/g, 'long and short')
    .replace(/\bgc\/dc\b/g, 'golden cross')
    .replace(/\b60 (?:seconds|secs)\b/g, '1 minute')
    .replace(/\) ?\* ?(?=\d)/g, ') times ')
    .replace(/["“”*•_]/g, ' ')
    .replace(/(?<![a-z])(?:u+h+|u+m+|uhm|er+m?|hm+|you know|kinda|sort of)(?![a-z])[ ,]*/g, '')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/\s*\n\s*/g, ' | ')
    .replace(/\s*(?:-+>|=+>|→|⇒)\s*/g, ' then ')
    .replace(/[—–]| -{1,2} /g, ' ; ')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/&/g, ' and ')
    .replace(/(?<=[a-z]) ?\+ ?(?=[a-z])/g, ' and ')
    .replace(/\be\.g\./g, 'eg')
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
    .replace(/(?<=\d),(?=\d{1,2} ?(?:%|percent))/g, '.')
    .replace(/(?<![\d.])\.(?=\d)/g, '0.')
    .replace(/\b(?:per ?cents?|pct|precents?|percents?|percnet|procents?|perc)\b/g, ' % ')
    .replace(/%/g, ' % ');
  s = withNumbers(s)
    .replace(/(?<=% {1,3})eq\b/g, 'account')
    .replace(/(\d(?:\.\d+)?)k\b/g, (_, n: string) => `${n}k`)
    .replace(/\b(\d+(?:\.\d{1,6})?)k\b/g, (_, n: string) => formatAmount(parseAmount(n) * 1_000n))
    // "$500", "500$", "500 bucks".
    .replace(/\$ ?(\d+(?:\.\d+)?)/g, ' $1 usd ')
    .replace(/(\d)\s?(?:\$|dollars?\b|dolars?\b|bucks?\b|usd[ct]?\b|quid\b)(?: usd)?/g, '$1 usd ')
    // Signs: "+3%" and "-2%". Beside words "+" is "and".
    .replace(/(^|[^\d\w.%)]|[^\d.%)] ) ?- ?(?=\d+(?:\.\d+)? ?(?:%|usd))/g, '$1 minus ')
    .replace(/((?:below|above|under|over|than|at|to|hits|reaches|[<>=]) ?)-(?=\d)/g, '$1 minus ')
    .replace(/\+ ?(?=\d+(?:\.\d+)? ?(?:%|usd))/g, ' plus ')
    .replace(
      /(?<=\b(?:out|exit|sell|close|cover|sold|or|dump|bail|leave|unload)(?: it| them| all| everything| out)? (?:at )?)\+ ?(?=\d)/g,
      ' plus ',
    )
    .replace(/((?:above|over|at|to|than|below|under|reaches|hits|[<>=]) ?)\+ ?(?=\d)/g, '$1 ')
    .replace(/\+/g, ' and ')
    // Every length of time in one form.
    .replace(/\b([hmdw])(1|2|3|4|5|6|8|12|15|30)\b/g, '$2$1');
  for (const [from, to] of UNITS) s = s.replace(new RegExp(`(?<![\\w.])(\\d+(?:\\.\\d+)?)[ -]?(?:${from})(?![\\w/])`, 'g'), `$1 ${to}`);
  s = s
    .replace(/(?<![\w$])(?:bars|candles|candlesticks?|candels?|periods)(?!\w)/g, 'candle')
    .replace(/(?<![\w$])(day|week|month|hour|minute)s\b/g, '$1')
    .replace(/(\d)(?:x|×)(?=\d)/g, '$1 x ')
    .replace(/\b(\d+(?:\.\d+)?) ?(?:x|×|times)(?!\w)/g, '$1 times')
    .replace(/(?<![\w])x ?(\d+(?:\.\d+)?)\b/g, '$1 times')
    .replace(/\b(\d+(?:\.\d+)?) ?r\b/g, '$1 r')
    .replace(/\b(\d+) ?: ?(\d+(?:\.\d+)?)(?![\d:])/g, '$1:$2')
    .replace(/\b(ema|sma|wma|hma|ma|rsi|atr|adx|bb|cci|mfi|st)-?(\d+)\b/g, '$1 $2')
    .replace(/\b(\d+)-?(ema|sma|wma|hma|ma|dma|rsi|atr|adx)s?\b/g, '$1 $2')
    .replace(/\b(sl|tp)(\d)/g, '$1 $2')
    .replace(/([<>]=?|==|[()[\]{},;:!?=|])/g, ' $1 ')
    .replace(/(\d) : (\d)/g, '$1:$2')
    .replace(/\.(?=\s|$)|\.\.+/g, ' . ')
    .replace(/[…]/g, ' ')
    .replace(/(?<=\d)\/(?=\d)/g, ' / ')
    .replace(/(?<=[a-z]{3})\/(?=[a-z])/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [from, to] of SAME_WORDS) s = s.replace(from, to);
  // The last word has a space behind it like every other, or what is known in the middle would be unknown at the end.
  s = `${s.trimEnd()} `;
  s = filterLast(settingFirst(s));
  s = s
    // "4% in 4 hours, wait make it 6% in 4 hours", and "when it is flat; actually no, let's do when it breaks ...".
    .replace(
      /\d+(?:\.\d+)? % (?:in|for|over|on) (?:the |a )?(?:\d+ )?[a-z]+ [;,] (?:(?:no|wait|actually|sorry|yeah)(?: ,)? )+(?:(?:lets say|make it|lets do|lets make it|say) )?(?=\d+(?:\.\d+)? % (?:in|for|over|on) )/g,
      '',
    )
    .replace(
      /(?<=^|[ ])(?:(and|or|but) )?(?:skip |unless |only )?(?:if |when |whenever )?[^.|;,]{3,60} ; (?:actually no|no actually|actually|wait no|no wait|wait)(?: ,)?(?: (?:lets do|make it|just|just do|do|just test|lets))*(?= (?:when|whenever|if|rsi|\d|from|between|the|after|price|it|obv|adx|macd|buy)\b)/g,
      (_, joins: string | undefined) => (joins === undefined ? '' : joins),
    )
    .replace(/\bcandle (\d+ (?:minute|hour|day))(?= (?:close|closes|is|goes))/g, '$1 candle')
    .replace(
      /\b(gives back|give back|loses|lost|falls|drops|dropped|i am up|im up|its up|it is up|is up) (?:a |one )?(quarter|half)\b(?! (?:a|an|of (?:my|the)) )/g,
      (_, verb: string, part: string) => `${verb} ${part === 'half' ? '50' : '25'} %`,
    );
  // "Out at +0.4 or -0.3": beside other percentages a signed number is one too.
  s = s.replace(
    /(?<=\b(?:cover|cut|out|sell|exit|stopped|stop|sl|target|tp|profit|loss) (?:it )?(?:at )?)(plus|minus|[+-]) ?(\d+(?:\.\d+)?)(?= (?:[.,;|)]|or|and|then|sl|tp|stop|take|cut|cover)(?: |$)| ?$)/g,
    (_, sign: string, n: string) => `${/[+p]/.test(sign) ? 'plus' : 'minus'} ${n} %`,
  );
  // "Three days red, buy on day 4": that is the close of the third.
  s = s.replace(
    /\b(\d) (day|candle)\b([^.|;]{0,40}?) (?:in|on|at) (?:the )?(?:(?:day|candle) (\d)|(\d)(?:th|st|nd|rd) (?:day|candle))(?: (?:morning|open))?(?= )/g,
    (all: string, ...[n, unit, between, a, b]: (string | undefined)[]) =>
      Number(a ?? b) === Number(n) + 1 ? `${n} ${unit}${between}` : all,
  );
  // "Hold it from Friday close through Sunday night" is bought on the one and sold on the other.
  s = s.replace(
    /\b(?:hold|holding|own|owning|be long|long|keep)((?: (?!from)[^ .,;|]+){0,3}) from ((?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?: \w+)?) (?:through|thru|to|until|into) ((?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?: (?:open|close|morning|night|evening|noon))?)/g,
    'buy$1 on $2 , sell on $3',
  );
  // "Long Monday 00:00 to Wednesday 00:00" too, where at least one of the two names its hour. "Buy Monday to Friday" can be any of those days.
  const DAY = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
  const TIME = '(?: (?:at )?(?:\\d\\d?:\\d\\d(?: utc)?|\\d\\d?(?: ?[ap]m)?(?: utc)|\\d\\d? ?[ap]m|open|close|midnight|noon)(?: utc)?)';
  s = s.replace(
    new RegExp(
      `\\b(buy|long|hold|holding)((?: (?!from)[^ .,;|]+){0,3})(?: from| on| every| each)*? (${DAY}${TIME}) (?:through|thru|to|until|till|-) (${DAY}${TIME})(?= [.,;|]| (?:with|stop|use|for|at|and)|$)`,
      'g',
    ),
    'buy$2 on $3 , sell on $4',
  );
  s = s.replace(
    /\b(buy|long|hold|holding)((?: (?:coin_\w+|it|every day|daily|each day|\uE000\w*))*)(?: from| at)*? (\d\d?:\d\d(?: utc)?) (?:through|thru|to|until|till|-) (\d\d?:\d\d(?: utc)?)(?= [.,;|]| (?:with|stop|use|for|every day|daily)|$)/g,
    'buy$2 at $3 , sell at $4',
  );
  // "Down five in a day, take 3%": beside other percentages a move is one too.
  if (/%/.test(s))
    s = s.replace(
      /\b(down|up|drops|falls|dips|rises|jumps) (\d{1,2}(?:\.\d+)?)(?= (?:in|within|over) (?:a|an|the|one|\d+) ?(?:minute|hour|day|week))/g,
      '$1 $2 %',
    );
  if (/%/.test(s) && !/z score|zscore|\bz\b|williams|cci|macd [<>]/.test(s))
    s = s.replace(
      /(?<=^| )([+-]|(?:plus|minus) )(\d+(?:\.\d+)?)(?= (?:[.,;|)]|or|and|then|sl|tp|stop|take|buy|sell)(?: |$)| ?$)/g,
      (_, sign: string, n: string) => `${/[+p]/.test(sign) ? 'plus' : 'minus'} ${n} %`,
    );
  s = s.replace(/\b(?:gives?|gave) back(?= \d+(?:\.\d+)? % (?:from|off) (?:the|its) (?:peak|top|high))/g, 'drops');
  // "entry_long: ... | exit_rule: ... | leverage: 1x", as a script names them.
  for (const [key, said] of KEYS) s = s.replace(new RegExp(`(?<=^|[|] )(?:${key}) ?[:=] ?(?=[^|]+(?:[|]|$))`, 'g'), said);
  s = s
    .replace(/(?<=^|[|] )(?:max )?leverage ?[:=] ?(?:1(?: times)?|none|no|off|0) ?(?=[|]|$)/g, '')
    .replace(/(?<=^|[|] )(?:reinvest|compound|compounding) ?[:=] ?(?:true|yes|on) ?(?=[|]|$)/g, '')
    .replace(/(?<=^|[|] )(?:fees?|costs?|commission)(?: in)? bps ?[:=] ?\d+(?:\.\d+)? ?(?=[|]|$)/g, 'fees : 0.05 % per side ');
  // "Filter: A | Trigger: B" are one rule in two lines.
  s = s.replace(/\| filter : ([^|]+?) \| (?:trigger|entry|signal|long|long entry) : ([^|]+?)(?= \|)/g, (all, only: string, rule: string) =>
    / or /.test(`${only} ${rule}`) ? all : `| entry : ${rule} and ${only}`,
  );
  s = s
    // "Below 35, wait make it 30": the last word counts.
    .replace(
      /(?<= )\d+(?:\.\d+)?(?: usd)?(?: ,)? (?:(?:no|wait|actually|sorry)(?: ,)? )+(?:(?:lets make it|make it|make that|lets say|i mean|say) )?(?=\d+(?:\.\d+)?(?: usd)?(?: |$)(?!%))/g,
      '',
    )
    .replace(
      /(?<= )(\d+) ?([<>]) ?(\d+) ?\2 ?(\d+) (ema|sma|ma)(?= )/g,
      (_, ...[a, sign, b, c, kind]: string[]) => `${kind} ${a} ${sign} ${kind} ${b} ${sign} ${kind} ${c}`,
    )
    .replace(/\brsi (\d+) in(?: ,)?(?: and)?(?: rsi)? (\d+) out(?= |$)/g, 'buy at rsi $1 , sell at rsi $2')
    .replace(/(?<=[a-z)] )\[ t \] ?/g, '')
    .replace(/(?<=[a-z)] )\[ (?:t ?- ?)?(\d+) \]/g, 'of $1 candle ago')
    // As a script writes it: "highest(high, 24)[1]", "sma(close, 20)", "macd_hist(12, 26, 9)".
    .replace(/\b(highest|lowest) \( ?(high|low|close|open) ?, ?(\d+) ?\)(?: of 1 candle ago)?/g, '$1 $2 of the last $3 candle')
    .replace(/\bmacd[ _]hist(?:ogram)?(?![a-z])(?: \( ?12 ?, ?26 ?, ?9 ?\))?/g, 'macd histogram')
    .replace(/\b(ema|sma|wma|rsi|roc|stdev) \( ?close ?, ?(\d+) ?\)/g, '$1 ( $2 )')
    .replace(/\bstoch(?:astic)?[ _]k(?= \( \d)/g, 'stochastic')
    .replace(/\b(?:pct|percent|percentage)[ _]change \( ?(?:close ?, ?)?(\d+) ?\)/g, 'roc ( $1 )')
    // "close > 1.05 * X" and "close > X * 1.05" are 5% above it.
    .replace(
      /(?<=\b(?:close|price) )([<>])=? (?:(\d\.\d+) (?:\*|times) (close of \d+ candle ago|(?:ema|sma|wma) \( \d+ \)|vwap)|(close of \d+ candle ago|(?:ema|sma|wma) \( \d+ \)|vwap) (?:(?:\*|times) )?(\d\.\d+)(?! ?%))/g,
      (all, ...[sign, before = '', behind, ahead, after = '']: string[]) => {
        const off = parseAmount(before || after) - parseAmount('1');
        if ((sign === '>') !== off > 0n || off === 0n) return all;
        return `is more than ${formatAmount((off > 0n ? off : -off) * 100n)} % ${off > 0n ? 'above' : 'below'} ${behind ?? ahead}`;
      },
    )
    // A share of the price without a sign: 0.02 is 2%.
    .replace(
      /(?<=\batr(?: \( \d+ \))? ?\/ ?(?:close|price) (?:[<>]=?|is (?:above|below|over|under)) )(0?\.\d+)(?! ?%)/g,
      (n) => `${formatAmount(parseAmount(n.replace(/^\./, '0.')) * 100n)} %`,
    );
  // "Once I make $100 profit on a $1000 trade" is 10%.
  s = s.replace(
    /\b(?:(?:i|we) (?:make|earn|win|am up|gain)|im up|up) (\d+(?:\.\d+)?) usd (?:of |in )?(?:profit )?(?:on|with|per) (?:a|my|the|each) (\d+(?:\.\d+)?) usd (?:trade|position|buy)\b/g,
    (all, won: string, size: string) => {
      const [a, b] = [parseAmount(won) * 100n, parseAmount(size)];
      const share = b === 0n ? 1n : (a * SCALE) / b;
      return b === 0n || share % 10n ** 14n !== 0n ? all : `i make ${formatAmount(share)} % , ${size} usd per trade`;
    },
  );
  // "Two deviations under the 50 day is where I start buying TON": the rule stands before the order.
  s = s.replace(
    /(?<=^|[.;|] )([^.;|,]{8,90}) is where i (?:(?:start|begin|like to|usually) )*(buy|buying|short|shorting|sell|selling|get in|go long|go short)(?= )/g,
    (_, rule: string, order: string) => `when ${rule} , ${order.replace(/ing$/, '')}`,
  );
  // "Any coin, let's say Solana, has ..." is about Solana.
  s = s.replace(
    /\b(?:any|a|some|whatever|which|what) (?:big |random |alt |meme )?(?:coin|altcoin|alt|token)s?(?: [a-z]+){0,4} [;,] (?:lets (?:say|use|take|do)|say|maybe|try|like|for example|eg|yeah)(?: lets (?:do|say|use))? ([\uE000a-z0-9]+)(?: [;,])?(?= )/g,
    '$1',
  );
  // "Close < entry * 0.97" is a stop of 3%, and "entry * 1.09" a target of 9%.
  s = s.replace(
    /(?:(?:the )?(?:close|price) )?(?:< |> |at |= |: )*entry(?: price)? times (0|1)\.(\d{1,4})(?!\d)/g,
    (_, whole: string, part: string) => {
      const size = parseAmount(`0.${part}`);
      const off = whole === '1' ? size : parseAmount('1') - size;
      return `${whole === '1' ? 'profit' : 'loss'} ${formatAmount(off * 100n)} %`;
    },
  );
  s = s
    // Whoever sells everything has it, and buying back is how the next trade begins.
    .replace(
      /(?<=\bsell (?:everything|it all|all of it|(?:all )?(?:of )?my (?:position|coins|bag|\uE000\w+))\b.*)\bbuy (?:it )?back(?: in)?\b/gs,
      'buy',
    )
    // "As long as" is no "long", "holds below 30" holds no position, and "out of oversold" leaves no trade.
    .replace(/(?<!\btwice |\btimes |\d )\b(?:as|so) long as\b/g, 'while')
    .replace(
      /\b(?:holds?|holding)(?= (?:above|below|under|over(?= (?:the )?(?:\d|vwap))|beneath|underneath|higher than|lower than) )/g,
      (word: string) => (word === 'holding' ? 'staying' : 'stays'),
    )
    .replace(
      /(?<=(?:above|below|over|under) \d+) (?:(?:coming |up )?(?:out of|from)) (?:the )?(?:oversold|overbought)(?: (?:territory|zone|area|levels?|conditions?))?/g,
      '',
    )
    .replace(/\b(?:as )?(?:my |an? |the )?(?:entry|trigger|signal|cue|reason)? ?to the (short|long) side\b/g, 'to go $1')
    .replace(
      /\b(volume) (?:spikes|surges|jumps|shoots up|explodes|rises|swells|goes)(?: up)?(?: to)? (?=(?:more than|over|above|at least|greater than|double|twice|\d+(?:\.\d+)? times) )/g,
      '$1 is ',
    )
    .replace(/\b(\d+) (?:(?:consecutive|straight|successive|back to back) )+(higher|lower) (?:candle )?closes?\b/g, '$1 $2 closes in a row')
    .replace(/\bcrosses to (?=[<>]|above |over |below |under )/g, 'crosses ')
    .replace(/\baverage true ranges?\b/g, 'atr')
    .replace(/(?<![\d.:])(\d+)\.0+(?= )/g, '$1')
    .replace(/\ba price of (\d+(?:\.\d+)?)(?! ?(?:usd|%))/g, '$1 usd')
    // "At 90% of the high" is 10% below it.
    .replace(
      /\b(?:is |at |at most |below |under |or less )*([5-9]\d(?:\.\d+)?) % of (?=(?:the |its |my )*(?:\d+ candle |last |recent |simple |exponential |moving )*(?:highest|high|peak|top|average|ema|sma|\d+ (?:ema|sma)))/g,
      (_, part: string) => `is ${formatAmount(parseAmount('100') - parseAmount(part))} % below `,
    )
    // "Friday at 20:00", in whatever order.
    .replace(
      /(?:\b(?:at|on) )?(\d\d:\d\d)(?: (?:utc|gmt))?(?: (?:on|every|each|if its|if it is|,))+ (?:a )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/g,
      'every $2 at $1 utc',
    )
    .replace(/\b(?:only )?(?:on |from )?(?:monday|mon) (?:to|through|thru|till|until|;) (?:friday|fri)(?: only)?\b/g, 'only on weekdays')
    .replace(
      /(?<=[.;,|] )(?:(?:i|and|but) )*only (?:trade|trades|trading|take trades|take the trade|take entries|take signals|take it|enter|do this|do it|get in)(?: (?:it|this|these))? (?=(?:if|when|while) )/g,
      'only ',
    )
    .replace(/\bonly only on weekdays\b/g, 'only on weekdays')
    // "At 80,000 or above" says from which side.
    .replace(
      /\b(?:(?:when |once |if )?(?:the )?(price) )?(?:(?:is|hits|reaches|gets to|touches|goes to|trades at|at) )+(\d+(?:\.\d+)? usd) (?:or|and) (?:(above|over|higher|more|better|beyond|up)|(?:below|under|lower|less|cheaper|down))\b/g,
      (_, ...[, level, up]: (string | undefined)[]) => `when price is at or ${up === undefined ? 'below' : 'above'} ${level ?? ''}`,
    );
  s = s
    .replace(/(?<= |^)(?:oh|uh) (?:,? )?(?=and |add |buy |sell |with |, )/g, '')
    .replace(/\bi average(?= (?:open|buy|sell|short|go|long|close|when|if|,))/g, 'i mean')
    .replace(/(?<= )(?:im|i am) in(?= (?:until|till|[.,;|])| ?$)/g, 'i buy')
    .replace(/\b(?:gets|takes|wins) (?:it|that|the line|the level) back\b/g, 'reclaims it')
    .replace(/\btheres(?= )/g, 'there is')
    .replace(/\btwice in a row\b/g, '2 times in a row')
    .replace(/\b(?:it )?costs (?=(?:more|less|over|under) )/g, 'price is ')
    .replace(
      /\b(?:the |its )?((?:\d+ (?:day|candle|hour|week)|previous (?:day|week|candle)) (?:high|low)) (?:is|gets|has been) (?:broken|taken out|breached)\b/g,
      'price breaks the $1',
    )
    .replace(/\bfltr\b/g, 'filter')
    .replace(/\bsz(?= \d)/g, 'size')
    .replace(/\btrl\b/g, 'trailing')
    .replace(/(?:, )?(?:all )?(?:stack(?:ed|s|ing)?|lined up|aligned) (?:bullish|bearish|up|in order)(?:ly)?\b/g, '')
    .replace(/\bsize (?:it )?(?:for|to|at) (?:a )?(\d+(?:\.\d+)?) % (?:of )?(?:account )?risk\b/g, 'risk $1 %')
    .replace(/(?<=[,;] )(?:only )?filter :? ?(?=(?:the )?(?:price|close|rsi|adx|macd|volume|daily|\d+ (?:ema|sma)))/g, 'only if ')
    .replace(
      /\b(d1|h1|h4|m5|m15|m1)\b/g,
      (_, f: string) => ({ d1: '1 day', h1: '1 hour', h4: '4 hour', m5: '5 minute', m15: '15 minute' })[f] ?? '1 minute',
    )
    // The lab decides at the close of a candle and trades right after it, so "buy the close if" is "buy if".
    .replace(/\b(buy|short|sell) (?:at )?the close (?=if |when |whenever |once )/g, '$1 ')
    .replace(/\b(buy|short) (?:at )?the close of (?:that|the|this) (?:(?!day|week|month|session)[a-z]+ )?candle\b/g, '$1')
    // "Sell previous day low" is sold there.
    .replace(
      /\b(sell|exit|cover)(?= (?:the )?(?:previous (?:day|week|candle)|\d+ (?:day|candle|hour|week)|(?:upper|lower|middle)(?: bollinger)? band|vwap) ?(?:high|low|$|[.,;|]))/g,
      '$1 at',
    )
    // "Until we get a close back under".
    .replace(/\b(?:gets?|see|have|theres|there is) an? (?:(?:daily|hourly) )?close (?=(?:back )?(?:above|below|over|under)\b)/g, 'closes ')
    .replace(/\b(closes?) (\d+) (day|candle|hour)s? (?:running|in a row|straight) (?=(?:above|below|over|under)\b)/g, inARowOf)
    .replace(
      /\b(closes?) (\d+) (day|candle|hour) in a row (?=(?:above|below|over|under)\b)/g,
      (_, ...[, n = '', unit = '']: string[]) => `${n} ${unit === 'day' ? 'daily ' : unit === 'hour' ? 'hourly ' : ''}closes in a row `,
    )
    // "Unless it already hit +12% first" is a target.
    .replace(
      /(?<=\b(?:hold|holding|sell|exit|close|cover|out|keep)\b[^.;|]*)\bunless (?:it |price )?(?:has |had |is )?(?:already )?(?:hits?|reaches|reached|makes|made|gains?|gained|up) (?:plus )?(\d+(?:\.\d+)?) %(?! (?:today|on the|in |within|over|this|since))(?: (?:first|before|by then|earlier|already))*/g,
      ', take profit at $1 %',
    )
    // "Stop at the 10 candle high or 5% max, whichever is tighter".
    .replace(
      /(?<=\b(?:high|low|ema|sma|band|vwap|supertrend)) or (\d+(?:\.\d+)?) % (?:max|maximum|high|at most)(?: ?, whichever is (?:tighter|closer|nearer|first|smaller))?/g,
      ' , at most $1 % away',
    )
    .replace(
      /\bstop(?: loss)? (at|below|under|above|over) (?:the |that |its )?(?:bullish |bearish )?(?:pin bar|hammer|engulfing(?: candle)?|signal(?: candle)?|entry candle|trigger candle|panic candle|setup candle|that candle|green candle|red candle)s? (high|low)\b/g,
      'stop $1 the candle $2',
    )
    // "Exit longs on A, shorts on B".
    .replace(
      /\b(exit|close|cover|sell) (?:the )?long (on|when|if|at) ([^.|;,]+?) ?(?:,|and|;) (?:and )?(?:the )?short (on|when|if|at) (?=[^.|;,]+(?: [.|;,]|$))/g,
      '$1 long $2 $3 . exit short $4 ',
    )
    .replace(/(?<=^|[.|;] )can i see (?:the )?(?:win rate|results?|returns?|performance|stats|numbers) (?:for|of|on|when|if) /g, '')
    .replace(/(?<=\d %|\d (?:day|hour|candle)|stop) ?, would (?:that|this|it|i) [^.|;0-9]*?(?=[.|;?]|$)/g, ' ');
  // "I want to test selling on Friday, no wait, I mean open short on Friday": what comes behind it counts, about the same coin.
  s = s.replace(
    /^((?:(?! no wait | wait no ).)+?) ?[,;.] (?:no wait|wait no|no no|scratch that|sorry)(?: ,)? (?:(?:i mean|actually|lets|make it|,) )*(?=(?:open |go )?(?:buy|short|long|sell)\b)(?=.* (?:sell|exit|close|cover|stop)\b)/,
    (_, before: string) => {
      const [coin = ''] = /\uE000\w+/.exec(before) ?? [];
      return coin === '' ? '' : `${coin} . `;
    },
  );
  // "Buy when the 9 EMA crosses the 21, sell when 9 < 21": the same two averages.
  s = s.replace(
    /(?<=\b(?:when|if|once|or|and|exit|sell|cover|the) )(?:the )?(\d{1,3}) (<|>|(?:is |goes |falls |drops |gets )?(?:back )?(?:above|below|under|over)|cross(?:es|ed|ing)?(?: back)?(?: (?:above|below|under|over|down|up|through))?) (?:the )?(\d{1,3})(?= ?$| [.,;|]| (?:and|or|then|stop|buy|sell|exit)\b)/g,
    (all, ...[a = '', how = '', b = '']: string[]) => {
      const kindOf = (n: string): string =>
        /^(ema|sma|ma|wma)$/.exec(
          new RegExp(`\\b(?:(ema|sma|ma|wma) (?:\\( )?${n}|${n} (?:candle |day )?(ema|sma|ma|wma))\\b`).exec(s)?.slice(1).find(Boolean) ??
            '',
        )?.[1] ?? '';
      const [one, two] = [kindOf(a), kindOf(b)];
      return one === '' || one !== two ? all : `${a} ${one} ${how} ${b} ${two}`;
    },
  );
  // "Dropped 3% since yesterday's close" is no fall over 24 hours.
  s = s.replace(
    /\b(?:has |have |is |had )?(?:(dropped|drops|drop|fallen|falls|fall|down|lost|loses)|(risen|rises|rise|gained|gains|gain|up|climbed|climbs)) (?:by )?((?:more than |over |at least )?\d+(?:\.\d+)? %) (?:since|from) (?:the )?previous day close\b(?!.* back (?:there|to it))/g,
    (_, ...[down, , far]: (string | undefined)[]) => `is ${far} ${down === undefined ? 'above' : 'below'} previous day close`,
  );
  // "Goes above 3 and stays there for 3 candles".
  s = s.replace(
    /\b(above|below|over|under) ((?:[\w.\uE000%]+ ){1,5}?)and (?:then )?(?:it )?(stays?|holds?|remains?|keeps?) (?:there|\1(?: it| that)?) (?=for (?:at least )?\d+ (?:candle|day|hour|minute))/g,
    '$1 $2and stays $1 $2',
  );
  // "The last 3 closes are ascending" is two steps up.
  s = s.replace(
    /\b(?:the )?last (\d) closes (?:(?:are|is|were|all|each|strictly|in|a) )*(?:(ascending|rising|higher|increasing|going up|climbing)|(descending|falling|lower|decreasing|going down))(?: (?:order|each time|every time))?(?= )/g,
    (all, ...[n = '', up]: (string | undefined)[]) =>
      Number(n) < 3 ? all : `${Number(n) - 1} ${up === undefined ? 'lower' : 'higher'} closes in a row`,
  );
  // "Get out at the first oversold reading on RSI 14".
  s = s.replace(
    /\bat the first (oversold|overbought) (?:(?:rsi )?(?:reading|signal|print|level)(?: (?:on|of|in) (?:the )?(?:\d+ )?rsi(?: \(? ?(\d+)(?: \))?)?)?|rsi)(?= )/g,
    (_, ...[side, n]: (string | undefined)[]) => `when rsi ${n === undefined ? '' : `${n} `}is ${side}`,
  );
  // "On a green candle bigger than 3%": its close against its own open.
  s = s.replace(
    /\b(on|when|if|whenever|after|and) (?:(?:(?:it|there|the coin) )?(?:has|had|is|was|prints?|makes?|make|made) )?(?:a |an )?(?:(green|bullish)|(red|bearish)) candle (?:is |was )?(?:bigger|larger|greater|of more|over|more)(?: than)? (\d+(?:\.\d+)?) %(?= )/g,
    (_, ...[how, green, , far]: (string | undefined)[]) =>
      `${how === 'and' ? 'and' : 'when'} it closes more than ${far} % ${green === undefined ? 'below' : 'above'} its open`,
  );
  // "Volume is higher than yesterday" is that of the day before.
  s = s.replace(
    /\b(volume (?:is |was )?(?:higher|greater|more|bigger|above|lower|less|smaller|below)(?: than)?) (?:yesterday|the day before)(?: volume)?(?= )/g,
    '$1 the previous day',
  );
  // "Momentum over the last 10 days is above 5%", "momentum is above 5% over 10 days": over how long, wherever it is said.
  s = s
    .replace(
      /\bmomentum (?:over|of|in|for|during) (?:(?:the|last|past|previous) )*(\d+) (candle|hour|day|week)(?= (?:is|was|has|goes|gets|turns|crosses|rises|falls|drops|hits|makes|reaches|stays|closes|above|below|over|under|[<>]=?)(?: |$))/g,
      '$1 $2 momentum',
    )
    .replace(
      /(?<!\b\d+ (?:(?:candle|minute|hour|day|week|month) )?(?:price )?)\bmomentum ((?:is )?(?:above|below|over|under|at least|at most|more than|less than|[<>]=?) (?:-|minus )?\d[\d.]*(?: %)?) (?:over|in|within|during) (?:(?:the|last|past|previous) )*(\d+|an?|one) (candle|hour|day|week)(?= (?:[.,;:|)]|and|or|then|buy|sell|short|exit|with|stop)(?: |$)|[.,;:|)]|$)/g,
      (_, is: string, n: string, unit: string) => `${/^\d/.test(n) ? n : '1'} ${unit} momentum ${is}`,
    );
  s = s.replace(
    /\b(?:roc|momentum)(?: \( \d+ \))? (?:(?:(turns|goes|gets|flips|becomes)|is|stays) (?:(negative|below 0|red)|(?:positive|above 0|green)))(?= )/g,
    (all, ...[turns, below]: (string | undefined)[]) =>
      `${/^(?:roc|momentum)(?: \( \d+ \))?/.exec(all)?.[0] ?? 'roc'} ${turns === undefined ? 'is' : 'crosses'} ${below === undefined ? 'above' : 'below'} 0`,
  );
  // "From 8 to 16 UTC".
  s = s.replace(/\b(from|between) (\d{1,2}) (?:to|and|till|until|;) (\d{1,2}) (?:utc|gmt)\b/g, (all, ...[how, a = '', b = '']: string[]) =>
    Number(a) > 23 || Number(b) > 23
      ? all
      : `${how} ${a.padStart(2, '0')}:00 ${how === 'from' ? 'to' : 'and'} ${b.padStart(2, '0')}:00 utc`,
  );
  // "A red candle followed by a green one".
  s = s.replace(
    /\b(?:(?:after|when|if|there is|on) )*(?:a )?(red|green) candle (?:(?:is|was|gets) )?followed by (?:a )?(red|green)(?: (?:candle|one))?(?= )/g,
    'when the previous candle is $1 and this candle is $2',
  );
  // "Buy in when ..." opens a position, and is no "in the market as long as".
  s = s.replace(/\b(buy|buying|get) in (?=when|if|once|whenever|at |on )/g, (_, verb: string) => (verb === 'get' ? 'enter ' : 'buy '));
  s = everyday(s);
  // "By BTC when ..."
  s = s.replace(/(^|[.,;|:] )by (?=\uE000|bitcoin|solana|ether|the (?:dip|breakout)|xrp|doge|btc|eth|sol)/g, '$1buy ');
  return s
    .replace(/(\d+(?:\.\d+)? %)(?:[ ,]+(?:yeah|yes|so|right))+[ ,]+\1/g, '$1')
    .replace(new RegExp(`\\b(\\d+(?:\\.\\d+)?) (%|candle|minute|hour|day|week)${TOOK_BACK}(\\d+(?:\\.\\d+)?) \\2`, 'g'), '$3 $2')
    .replace(
      new RegExp(`\\b(\\d+) (candle|day|hour|week)((?: [a-z]+){1,2})${TOOK_BACK}(?:the )?(\\d+) \\2(?: (?:ema|sma|ma|average))?`, 'g'),
      '$4 $2$3',
    )
    .replace(/(?<= )(\d+(?:\.\d+)?)-(?=[a-z])/g, '$1 ')
    .replace(/(?<=[a-z])-(?=[a-z\d])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** How a person would write words of the reader. */
export const asWritten = (words: string): string =>
  unmarked(words)
    .replace(/ %/g, '%')
    .replace(/ ([.,;:!?)])/g, '$1')
    .replace(/\( /g, '(')
    .replace(/\b(\d+(?:\.\d+)?) usd\b/g, '$$$1')
    .trim();
