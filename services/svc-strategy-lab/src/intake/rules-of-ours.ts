/**
 * Rules that can stand where somebody's own could not be read, in words the reader knows. Each is the nearest common thing to a word they used,
 * and an offer always says that it is ours and not theirs.
 */
export interface OurRule {
  readonly enter: string;
  readonly leave: string;
}
export type Side = 'long' | 'short';

const RSI: Record<Side, OurRule> = {
  long: { enter: 'the rsi is below 30', leave: 'the rsi is above 70' },
  short: { enter: 'the rsi is above 70', leave: 'the rsi is below 30' },
};
const TREND: Record<Side, OurRule> = {
  long: { enter: 'the 20 ema crosses above the 50 ema', leave: 'the 20 ema crosses below the 50 ema' },
  short: { enter: 'the 20 ema crosses below the 50 ema', leave: 'the 20 ema crosses above the 50 ema' },
};
const BANDS: Record<Side, OurRule> = {
  long: { enter: 'the price is below the lower bollinger band', leave: 'the price is above the 20 sma' },
  short: { enter: 'the price is above the upper bollinger band', leave: 'the price is below the 20 sma' },
};
const BEYOND: Record<Side, OurRule> = {
  long: { enter: 'the price is above the upper bollinger band', leave: 'the price is below the 20 sma' },
  short: { enter: 'the price is below the lower bollinger band', leave: 'the price is above the 20 sma' },
};
const MACD: Record<Side, OurRule> = {
  long: { enter: 'the macd crosses above the signal line', leave: 'the macd crosses below the signal line' },
  short: { enter: 'the macd crosses below the signal line', leave: 'the macd crosses above the signal line' },
};
const HIGHS: Record<Side, OurRule> = {
  long: { enter: 'the price is above the 20 bar high', leave: 'the price is below the 10 bar low' },
  short: { enter: 'the price is below the 20 bar low', leave: 'the price is above the 10 bar high' },
};
const LOUD: Record<Side, OurRule> = {
  long: {
    enter: 'the volume is above 2 times the average volume and the price is above the 20 ema',
    leave: 'the price is below the 20 ema',
  },
  short: {
    enter: 'the volume is above 2 times the average volume and the price is below the 20 ema',
    leave: 'the price is above the 20 ema',
  },
};
const about = (line: string): Record<Side, OurRule> => ({
  long: { enter: `the price is above the ${line}`, leave: `the price is below the ${line}` },
  short: { enter: `the price is below the ${line}`, leave: `the price is above the ${line}` },
});
/** "Below the 200 day average", bought or sold on from the other side than usual. */
const across = (line: string): Record<Side, OurRule> => ({ long: about(line).short, short: about(line).long });
const DOWNWARD =
  'below|under|beneath|down|downwards?|downtrend|fades?|fading|slows?|slowing|weakens?|exhausted|falling|falls?|drops?|dropping|weak|weaker|weakness|negative|bearish|lower|red|death|<|<=';
const UPWARD = 'above|over|up|upwards?|uptrend|rising|rises?|climbs?|strong|stronger|strength|positive|bullish|higher|green|golden|>|>=';
const moved = (percent: string, time: string): Record<'fallen' | 'risen', OurRule> => ({
  fallen: { enter: `the price falls ${percent} percent in ${time}`, leave: 'the price is above the 20 ema' },
  risen: { enter: `the price rises ${percent} percent in ${time}`, leave: 'the price is below the 20 ema' },
});

const has = (text: string, words: string): boolean => new RegExp(`(?<!\\w)(?:${words})(?!\\w)`).test(text);
const LOW =
  'dips?|goes down|down|going down|lows?|dipped|falls?|falling|fell|drops?|dropped|dropping|crash\\w*|dumps?|dumped|slips?|slides?|sinks?|declin\\w*|decreas\\w*|loses|panics?|panicking|fear|scared|cheap\\w*|bottom\\w*|support|discount|pullbacks?|pulls back|blood\\w*|oversold';
const HIGH =
  'goes up|up|going up|break\\w*|broke|highs?|strong|strength|rall\\w+|increas\\w*|jumps?|surges?|pump\\w*|rises?|rising|climb\\w*|moon\\w*|resistance|top|tops|topped|peaks?|overheated|rejected';

const OF_PRICE =
  /^(when|if|whenever|once|after|while|and|or|but|on|at|in|the|a|an|its?|this|that|their|my|price|chart|market|coin|close|closes|candle|bar|trend|renko|everyone|everybody|people|there|is|are|has|have|been|gets?|got|goes|looks?|makes?|starts?|holds?|sweeps?|keeps?|think|so|also|within|overnight|yesterdays|local|lowest|highest|days|already|really|just|suddenly|finally|to|of|by|for|from|with|out|back|new|big|strong|hard|lot|bit|first|next|last|time|day|hour|week|month|dip|low|high|lower|higher|\d.*|percent|[:,]|buy|long|short|enter|i|we|you|they|get|then|not|more|than|least|\S+\/\S+)$/;
/** "Gas is cheap" and "the dominance falls" say nothing about the price of the coin. */
function isOfPrice(text: string, move: string, isCoin: (word: string) => boolean): boolean {
  const m = new RegExp(`^(.*?)\\b(?:${move})\\b`).exec(text);
  const lead = (m?.[1] ?? '').split(/\b(?:when|if|whenever|once|after|while)\b|[.;]/).at(-1) ?? '';
  return lead.split(' ').every((word) => word === '' || OF_PRICE.test(word) || isCoin(word));
}

/** The nearest of our rules to these words, the nearest first. None where the words name nothing we know. */
export function oursFor(words: string, side: Side, isCoin: (word: string) => boolean): OurRule[] {
  // "Sell when it is up 5%" says nothing about when to buy.
  const out = side === 'long' ? 'sell|exit' : 'cover|exit|buy';
  const text = words
    // "If it falls 2% close it"
    .replace(
      new RegExp(`(?:(?!\\b(?:and|then|buy|short)\\b)[^.;,])*\\b(?:${out}|close) (?:it|them|all|everything)(?=\\s*(?:[.,;]|$))`, 'g'),
      '',
    )
    .replace(new RegExp(`(?:\\b(?:${out})|(?:^|\\b(?:and|then) )(?:close|out))\\b[^.;,]*`, 'g'), '');
  const found: OurRule[] = [];
  const add = (rule: Record<Side, OurRule>): void => void found.push(rule[side]);
  // "Within 2% of its low" is no move of 2%.
  const percent = /(?<!\d |within )\b(\d+(?:\.\d+)?) percent\b/.exec(text)?.[1] ?? '5';
  const time =
    /percent (?:or more )?(?:in|within|over) (?:an? |the last )?((?:an?|\d+) (?:minute|min|hour|day|week|h|d)s?)\b/.exec(text)?.[1] ??
    'a day';
  const { fallen, risen } = moved(Number(percent) < 50 ? percent : '5', time);
  // The same indicator the other way round is not near: a high volume for one that dries up, or an oversold RSI for a strong one.
  const isDown = has(text, DOWNWARD);
  const isUp = has(text, UPWARD);
  const isAgainst = side === 'long' ? isDown && !isUp : isUp && !isDown;
  const isTurn = side === 'long' ? isUp && !isDown : isDown && !isUp;
  const isQuiet =
    /\bvolume\b[^.;,]*\b(?:dr(?:y|ies)|low|lower|quiet|flat|falls?|falling|drops?|below|less|under|thin|shrinks?|<)\b|\b(?:low|thin|falling|less|no|little|quiet) volume\b|\bvolume [^.;,]*</.test(
      text,
    );
  if (has(text, 'volume') && !isQuiet) add(LOUD);
  if (has(text, 'macd') && !isAgainst && !(isUp && isDown)) add(MACD);
  if (has(text, 'rsi|stoch\\w*|oversold|overbought|divergence|cci|mfi') && !(isTurn && !has(text, 'oversold|overbought|divergence')))
    add(RSI);
  if (has(text, 'bollinger|bands?|bb|keltner|deviations?|reversion|grid|range|ranges|ranging|sideways')) {
    // Above the upper band or below the lower one, as they said it. Where they did not: a break goes with the price, all else against it.
    const isBreak = has(text, 'break\\w*|broke|bursts?|expan\\w*|squeeze|jumps?|pumps?|explodes');
    const isWith = isUp !== isDown ? isUp === (side === 'long') : isBreak;
    if (!(isUp && isDown)) add(isWith ? BEYOND : BANDS);
  }
  const line = /\b(\d{1,3}) (?:(?:day|week|hour|bar|candle|period|exponential|simple|moving) )*(?:ema|sma|ma|average)\b/.exec(text);
  const isLine = line !== null && Number(line[1]) > 1 && !has(text, 'cross\\w*');
  if (isLine) add(isAgainst && has(text, side === 'long' ? 'below|under|beneath' : 'above|over') ? across(line[0]) : about(line[0]));
  if (has(text, 'vwap')) add(about('20 ema'));
  if (
    !isLine &&
    !has(text, 'volume') &&
    has(text, 'trends?|trending|supertrend|adx|ichimoku|heikin|renko|momentum|slopes?|cross\\w*|averages?|ema|sma|golden')
  )
    if (!isAgainst) add(TREND);
  // "RSI down by 1%" is no move of the price.
  if (found.length > 0 && !has(text, 'price|break\\w*|broke')) return found.slice(0, 3);
  const isLow = has(text, LOW) && isOfPrice(text, LOW, isCoin);
  const isHigh = has(text, HIGH) && isOfPrice(text, HIGH, isCoin);
  // First down and then up: which of the two it buys on, only they know.
  if (has(text, LOW) && has(text, HIGH)) return found.slice(0, 3);
  if (side === 'long') {
    if (isLow) found.push(fallen, RSI.long);
    else if (isHigh && !has(text, LOW)) found.push(HIGHS.long, risen);
  } else {
    // Somebody who sells short on strength expects it to turn, and on weakness expects it to go on.
    if (isHigh) found.push(risen, RSI.short);
    else if (isLow) found.push(HIGHS.short);
  }

  return found.filter((rule, i) => found.findIndex((r) => r.enter === rule.enter) === i).slice(0, 3);
}

/** For whoever named no rule at all: one that follows a trend, one that buys weakness, one that buys strength. */
export const toStart = (side: Side): readonly OurRule[] => [TREND[side], RSI[side], HIGHS[side]];
