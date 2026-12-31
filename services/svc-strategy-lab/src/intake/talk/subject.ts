import { isSmallTalk } from './gist.js';

/**
 * Whom a rule is about. "Performance", "winrate" and "trend" are small talk beside a rule ("a trend strategy"). Where one of them is what
 * has to be above a number, leaving it out would put the price in its place, or the line named before it.
 */

/** What may stand right before "is above 5" and still leave the price there, or the line before it: every other word of small talk is asked about. */
const SAYS_NOTHING = new Set(
  // The price itself, by other names. Whoever has named a line can also mean that one.
  (
    'it its this that these those they he she market coin coins altcoin altcoins pair asset symbol perp perps perpetual perpetuals futures spot usdt usdc candle bar chart close ' +
    'reading value level line number indicator signal thing one both all ' +
    // Read by its own name, and asked about in `momentum.ts` where its length is missing.
    'momentum mom roc ' +
    // Who speaks, and what only leads up to the rule.
    'i im ive id ill we you me my your us a an the to of on in at for by as with from into out than then so and or but if when whenever once where what which ' +
    'is are was were be been being am do does did has have had will would can could should may might get gets got go goes going make makes made keep keeps kept hold holding ' +
    'say says said saying tell tells told think thinks thinking thought believe believes guess guessing hope hoping wish know knows see hear heard read feel feels feeling felt ' +
    'seem seems seemed notice noticed wonder wondering wondered curious find check checking show figure suppose imagine want wants wanted love loves like likes liked hate ' +
    'need try trying test testing look looking wait use using used run follow following given sits sit stays stay remains remain stands stand ' +
    'buy buying bought sell selling sold short shorted long enter exit cash off end done ' +
    // How it is said.
    'just also too only still already always ever often again now today tonight nowadays lately recently finally eventually suddenly quickly quick usually normally generally ' +
    'really actually basically essentially literally honestly simply clearly obviously apparently personally frankly seriously specifically exactly totally quite pretty fairly ' +
    'right well maybe perhaps probably possibly kind sorta kinda bit little some more please pls plz kindly thanks thank thx cheers though although anyway because cause here there theres ' +
    'um uh uhm hmm er oh ah aha lol haha hey hi hello yo yeah yes yep yup nah no ok okay alright alrighty dude man mate bro fam sir boss buddy guys folks team dear damn god'
  ).split(' '),
);

const OFTEN =
  '(?:now|still|just|really|already|again|then|finally|first|also|only|actually|currently|always|clearly|both|all|well|far|way|slightly|today|lately|recently|usually|probably)';
const IS =
  '(?:is|are|was|were|be|been|being|has|have|had|stays|stayed|holds|remains|sits|stands|keeps|reads|trades|gets|got|becomes|became|will|would|can|could|should|may|might|must)';
const MOVES =
  '(?:goes|went|moves|moved|turns|turned|flips|flipped|crosses|crossed|crossing|rises|rose|rising|climbs|climbed|jumps|jumped|increases|increased|gains|gained|falls|fell|falling|drops|dropped|dips|dipped|sinks|slips|decreases|decreased|breaks|broke|closes|closed|bounces|hits|hit|touches|touched|reaches|reached|makes|made|sets|comes)';
const BEYOND =
  '(?:(?:at or )?(?:above|below|over|under)|beyond|between|past|(?:higher|lower|greater|more|less|bigger|smaller|larger) than|at least|at most|exceeds|exceeding|surpasses|[<>]=?)';
const NUMBER = String.raw`(?:minus |plus |-)?\d[\d.]*(?: %| usd)?(?= )`;
/** "Over 5 days" is a time, and "over the 5 day average" a line. */
const A_TIME = String.raw`(?!(?:minus )?\d[\d.]* (?:candle|minute|hour|day|week|month|year)s? (?!(?:high|low|average|ema|sma|ma|vwap|hma|wma)\b))`;
/** "Above 5 % profit" is what a trade has made. */
const WON = String.raw`(?!\d[\d.]* (?:% |usd )?(?:in |of )?(?:profit|gain|loss|up|down))`;
const A_LINE = String.raw`(?:the|its|a|an|zero|yesterday|last|previous|vwap|upper|lower|support|resistance|average|ema|sma|ma|coin_\w+)(?= )(?! (?:past|last|next|weekend|week|month|year)\b)`;
const EXTREME = String.raw`(?:(?:at|near|to|a|an|its|the|new|fresh|\d+|candle|minute|hour|day|week|month) )+(?:high|low|highest|lowest)\b`;

/** "Performance of SOL", "the trend on the 4 hour chart". */
const OF = String.raw`(?: (?:of|for|on|in) (?:(?:the|its|this|my) )*(?:coin_\w+|coin|price|market|(?:\d+ (?:minute|hour|day|week)|daily|hourly|weekly)(?: (?:chart|candle|timeframe))?))?`;
const WORD = '(?<word>[a-z][a-z-]+)';
const VERB = `(?: ${OFTEN})*(?: (?:not|${IS}|${MOVES}))(?: (?:not|no longer|back|up|down|to|by|${OFTEN}|${IS}|${MOVES}))*`;
/** `plain-text.ts` writes "is at its lowest in 20 candles" as this. */
const NEW_LOW = String.raw`it makes a new (?:\d+ (?:candle|minute|hour|day|week) )?(?:low|high)\b`;
/** With a number behind it. "See if the strategy beats the market" is no rule. */
const BEATS = `(?:beats|tops|passes|clears|overtakes) ${NUMBER}`;
const RIGHT = `${BEYOND} ${A_TIME}${WON}(?:${NUMBER}|${A_LINE})`;
/** A comparison without a verb is only one where nothing but its subject can stand: "when performance > 5", "and the trend above 5". */
const ABOUT = String.raw`(?<=(?:^|\b(?:when|whenever|if|once|while|until|unless|and|or|but|plus|with) )(?:(?:the|its|my|a|both) )*)`;

const COMPARED = new RegExp(String.raw`(?<= |^)${WORD}${OF}${VERB} ${RIGHT}`, 'g');
const PATTERNS = [
  COMPARED,
  new RegExp(String.raw`(?<= |^)${WORD}${OF}${VERB} (?:${NUMBER}|${EXTREME})`, 'g'),
  new RegExp(String.raw`${ABOUT}${WORD}${OF}(?: :)? (?:${RIGHT}|${BEATS}|${NEW_LOW})`, 'g'),
  // "When above 5 performance".
  new RegExp(
    String.raw`(?<=\b(?:when|whenever|if|once) )${BEYOND} ${NUMBER} (?:of )?${WORD}(?= (?:[.,;|)]|(?:and|or|then|stop|sell|buy) |$))`,
    'g',
  ),
];

/**
 * "The trade is up 5%" is a way out, and "the breakout holds above 150" and "the swing falls below the 20 EMA" are the price. Only "the trade
 * is above 5" is asked about.
 */
const MINE = /^(?:trades?|trading|position|order|entry|breakout|pullback|reversal|crossover|swing|scalp)$/;
const IS_BEYOND_NUMBER = new RegExp(`(?: ${OFTEN})* (?:is|are|was|be|has been) (?:${OFTEN} )*${BEYOND} (?:minus |plus |-)?\\d`);
const isAbout = (word: string): boolean => !SAYS_NOTHING.has(word) && isSmallTalk(word);

/** The small talk that stands where the subject of a rule belongs, or null. */
export function noLine(heard: string): string | null {
  for (const pattern of PATTERNS)
    for (const { 0: all, groups } of heard.matchAll(pattern)) {
      const word = groups?.['word'] ?? '';
      if (isAbout(word) && (!MINE.test(word) || (pattern === COMPARED && IS_BEYOND_NUMBER.test(all)))) return word;
    }
  return null;
}
