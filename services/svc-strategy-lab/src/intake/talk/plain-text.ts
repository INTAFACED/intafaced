import { formatAmount, parseAmount } from '@intafaced/money-math';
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
  ['maximum|max(?= of)|top(?= of the last)', 'high'],
  ['minimum|min(?= of)', 'low'],
  ['brk|brks|brkout|break-out|breakouts|break out', 'breakout'],
  ['pdh', 'previous day high'],
  ['pdl', 'previous day low'],
  ['yesterdays|(?:the )?day before yesterdays', 'previous day'],
  ['(?:yesterday|previous days|prior days|last days|prior day|prev day)(?= (?:high|low|open|close|range))', 'previous day'],
  ['prev|prior', 'previous'],
  ['px', 'price'],
  ['acct|accnt|port|portfolio|equity|capital|bankroll|balance|wallet|deposit|stack|funds', 'account'],
  ['stochastics?|stochs?', 'stochastic'],
  ['stoch-rsi|stochrsi|stoch rsi|stochastic rsi', 'stochrsi'],
  ['hist|histo|histogramme?|histgram', 'histogram'],
  ['ema line|emas', 'ema'],
  ['smas|sma line', 'sma'],
  ['ma line|mas|dma|m\\.a\\.|media movil', 'ma'],
  ['hull ma|hull moving average|hull', 'hma'],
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
    '(?:its|it is|it s)(?= (?:back|at|up|down|above|below|over|under|plus|minus|in|been|not|still|already|more|less|higher|lower|cheaper|around|near|now|trading|going|red|green|oversold|overbought|gone|dropped|dropping|falling|rising|really|like|just|far|way|about|deeply|super|very|closed|closing|touching|on|out|off|within|between|outside|inside|\\d+(?:\\.\\d+)? %))',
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
  ['yesterday was', 'previous day was'],
  ['ichi', 'ichimoku'],
  ['kumo cloud|kumo', 'cloud'],
  ['bnc|bnce', 'bounce'],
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
  ['gmt|utc time|utc 0', 'utc'],
  ['downwards?|to the downside', 'down'],
];
const SAME_WORDS = SAME.map(([from, to]) => [new RegExp(`(?<![\\w$\\uE000/.-])(?:${from})(?![\\w/]|-(?=\\w))`, 'g'), to] as const);

/** "Sell at five percent, no wait, four percent": the last word counts. */
const TOOK_BACK = '(?:[ ,.]*(?:no wait|no|wait|actually|sorry|or rather|i mean|scratch that|make (?:it|that)|lets say|uh|um|yeah))+[ ,]+';

/** The words as the reader of talk sees them. "|" is the end of a line. */
export function plainText(text: string, names: CoinNames): string {
  let s = names
    .mark(text.replaceAll('\r', ''))
    .replace(/\b1M\b/g, '1 month')
    .toLowerCase()
    .replace(/[’'`´]/g, '')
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
    .replace(/(?<=% )eq\b/g, 'account')
    .replace(/(\d(?:\.\d+)?)k\b/g, (_, n: string) => `${n}k`)
    .replace(/\b(\d+(?:\.\d{1,6})?)k\b/g, (_, n: string) => formatAmount(parseAmount(n) * 1_000n))
    // "$500", "500$", "500 bucks".
    .replace(/\$ ?(\d+(?:\.\d+)?)/g, ' $1 usd ')
    .replace(/(\d)\s?(?:\$|dollars?\b|dolars?\b|bucks?\b|usd[ct]?\b|quid\b)(?: usd)?/g, '$1 usd ')
    // Signs: "+3%" and "-2%". Beside words "+" is "and".
    .replace(/(^|[^\d\w.%)]|[^\d.%)] ) ?- ?(?=\d+(?:\.\d+)? ?(?:%|usd))/g, '$1 minus ')
    .replace(/((?:below|above|under|over|than|at|to|hits|reaches|[<>=]) ?)-(?=\d)/g, '$1 minus ')
    .replace(/\+ ?(?=\d+(?:\.\d+)? ?(?:%|usd))/g, ' plus ')
    .replace(/(?<=\b(?:out|exit|sell|close|cover|sold|or) (?:at )?)\+ ?(?=\d)/g, ' plus ')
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
  if (/%/.test(s) && !/z score|zscore|\bz\b|williams|cci|macd [<>]/.test(s))
    s = s.replace(
      /(?<=^| )([+-]|(?:plus|minus) )(\d+(?:\.\d+)?)(?= (?:[.,;|)]|or|and|then|sl|tp|stop|take|buy|sell)(?: |$)|$)/g,
      (_, sign: string, n: string) => `${/[+p]/.test(sign) ? 'plus' : 'minus'} ${n} %`,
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
