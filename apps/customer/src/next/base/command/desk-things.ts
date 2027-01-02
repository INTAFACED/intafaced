import { tradersWords } from './traders-words.ts';

/**
 * Words for what stands on the desk alone: its scans, its chart's indicators and times, its boxes, keys and layouts. Home hands them to the desk's own
 * Search and the phone says where it is. Which of these the desk really has, only its own Search answers.
 */
const THINGS: readonly RegExp[] = [
  // Scans
  /^(?:the )?(?:highest|lowest|negative|positive|extreme|top|most) (?:funding(?: rates?)?|volume|open interest|oi|traded(?: coins)?|volatil\w+)(?: coins)?$/,
  /^(?:oi|open interest) (?:increase|rising|up|growth|spike|decrease|falling|down|drop)$|^(?:rising|increasing|growing|falling|decreasing|dropping) (?:oi|open interest)$|^(?:volume|vol) (?:spikes?|surge)$/,
  /^(?:over(?:sold|bought)|break(?:outs?|downs?)|squeezes?)(?: (?:coins|markets|now))?$|^(?:out|under)performing \w+$/,
  /^rsi (?:\d+ )?(?:below|above|under|over) \d+$|^(?:scanner|screener|scans?|large trades|trade flow|chart focus)$/,
  // The chart
  /^(?:(?:add|show|hide|remove|put|clear|plot|turn (?:on|off))(?: (?:an?|the|my|all))? )?(?:(?:rsi|ema|sma|ma|wma|macd|vwap|atr|adx|cci|obv|ichimoku|bollinger(?: bands?)?|supertrend|stoch(?:astics?|rsi)?|moving averages?|(?:volume|market) profile|volume by price|indicators?|studies)(?: \d+)*|\d+ (?:ema|sma|ma))(?: (?:on|to) .+)?$/,
  /^(?:draw .+|trend ?lines?|fib(?:onacci)?(?: (?:retracement|extension|targets?|levels?))?|(?:horizontal|vertical|extended) (?:line|ray)s?|parallel channel|(?:andrew'?s'? )?pitch ?forks?|brush|free ?hand(?: line)?|drawing tools?|(?:hide|show|lock|unlock|remove|delete|clear)(?: all)?(?: (?:the|my))? drawings?|(?:log|linear|logarithmic) scale|heikin ?ashi|candles)$/,
  /^(?!(?:done|break|pause|mute|pay|send|alert|long|short|buy|sell|close|stop|off|in|every|for|last|wait) )(?:[a-z]{2,8} )?(?:(?:1|3|5|15|30)m|(?:1|2|4|6|8|12)h|1d|1w)(?: chart)?$/,
  /^split ?(?:screen|charts?)\b.*$|^\d charts?$|^multi ?charts?$/,
  // Its boxes and how it is arranged
  /^(?:(?:add|show|hide|open|remove)(?: (?:an?|the|my))? )?(?:order ?book(?: depth)?|depth(?: chart)?|dom|tape|time (?:and|&) sales|widgets?|panels?|boxes)$/,
  /^(?:save|reset|load|lock|new|change|rename|share)(?: (?:my|the|this|an?))? (?:layout|desk|workspace|template|indicators?(?: as .+)?)$|^(?:my )?layouts?$/,
  /^(?:hotkeys?|(?:keyboard )?shortcuts?|key ?binds?|(?:bigger|smaller|larger) (?:text|font|letters)|(?:text|font) size)$/,
];
/** A formula for the chart, which may be longer than any request. */
const FORMULA =
  /(?:^|[^a-z])(?:sma|ema|rma|wma|rsi|stdev|highest|lowest|change|atr|supertrend) ?\( ?(?:open|high|low|close|volume|hl2|hlc3|ohlc4|\d)/i;
/** The trades they made elsewhere, read from a public address: a window of the desk, and a pane of Activity on the phone. */
export const asksRealTrades = (text: string): boolean =>
  /^(?:(?:show|see|open|read|find)(?: me)? )?(?:(?:all )?(?:of )?my )?(?:real|past) trades$|^what did i really (?:make|lose|earn)$|^import my (?:real )?trades$|^connect my (?:real )?address$/i.test(
    text.trim().replace(/[?!.]+$/, ''),
  );
export function onDesk(text: string): boolean {
  const t = tradersWords(text)
    .trim()
    .toLowerCase()
    .replace(/[?!.]+$/, '')
    .replace(/\s+/g, ' ');
  return FORMULA.test(text) || (t.length < 61 && THINGS.some((re) => re.test(t)));
}
