/**
 * Questions that are said in other words than the ones the answers listen to. "What would a 10% drop cost me" asks what they would lose and not what
 * things cost, "what changed since yesterday" is the last 24 hours, and "what would a $1,000 trade cost me" is what a trade costs. Each goes on as the
 * question that has its answer already, a trade's cost with the size that was typed, so nothing is worked out here. Only where the whole line says that
 * and nothing else: one word more and it stays as it is.
 */
import type { Dec } from '../../plug.ts';
import { cmp, isDec, mul, places } from '../dec.ts';
import { dottedThousands } from './numbers.ts';
import { plainly } from './number-read.ts';
import { tradersWords } from './traders-words.ts';

const PERCENT = /%|percent|per cent|prozent(?:ige[rnms]?)?/,
  N = String.raw`(\d+(?:[.,]\d{1,2})?)\s*-?(?:${PERCENT.source})`,
  DOWN = 'drop|fall|dip|crash|decline|decrease|slide|slump|plunge|correction|sell-?off',
  UP = 'rise|gain|increase|jump|rally|climb|pump',
  MOVE = `(?:(${DOWN})|(${UP}))`,
  /** Up to three words: a coin, a company, or everything. */ NAME = String.raw`([\p{L}\p{N}][\p{L}\p{N}.&'-]*(?: [\p{L}\p{N}][\p{L}\p{N}.&'-]*){0,2}?)`,
  ASK = '(?:what|how much) (?:would|will|could|might|does|do|can)',
  HIT = '(?:cost(?: me)?|(?:do|mean) (?:to|for) (?:me|my (?:account|money|trades|portfolio)))(?: (?:right )?now| today)?',
  FALLING = 'falling|dropping|crashing',
  RISING = 'rising|jumping|climbing',
  AB = 'fall|kursfall|rückgang|kursrutsch|absturz|einbruch|kurssturz',
  AUF = 'anstieg|kursanstieg|kursgewinn',
  EIN = 'eine?[nrms]?',
  VON = `(?: (?:bei|von|in|im) ${NAME})?`;
const line = (...parts: string[]): RegExp => new RegExp(`^${parts.join('')}$`, 'u');

/** What is said, and where its number, its way down, its way up and its names stand. */
const SAID: readonly (readonly [RegExp, n: number, down: number, up: number, names: readonly number[]])[] = [
  // "what would a 10% drop (in btc) cost me", "what would a 10% btc drop cost me"
  [line(`${ASK} an? ${N} (?:${NAME} )?${MOVE}(?: (?:in|of|on) ${NAME})? ${HIT}`), 1, 3, 4, [2, 5]],
  // "what would a drop of 10% (in btc) cost me", "what would a drop in btc of 10% cost me"
  [line(`${ASK} an? ${MOVE} (?:of|by) ${N}(?: (?:in|of|on) ${NAME})? ${HIT}`), 3, 1, 2, [4]],
  [line(`${ASK} an? ${MOVE} (?:in|of|on) ${NAME} (?:of|by) ${N} ${HIT}`), 4, 1, 2, [3]],
  // "what would btc falling 10% cost me"
  [line(`${ASK} ${NAME} (?:(${FALLING})|(${RISING})) (?:by )?${N} ${HIT}`), 4, 2, 3, [1]],
  // "what do i lose if everything drops 10%"
  [
    line(
      `${ASK} i (?:lose|make|gain|win|earn) (?:if|when) ${NAME} (?:(falls?|drops?|crash(?:es)?|goes down|go down)|(rises?|jumps?|climbs?|goes up|go up)) (?:by )?${N}`,
    ),
    4,
    2,
    3,
    [1],
  ],
  // "what do i lose in a 10% drop (in btc)"
  [line(`${ASK} i (?:lose|make|gain|win|earn) (?:in|on|with|from|after) an? ${N} ${MOVE}(?: (?:in|of|on) ${NAME})?`), 1, 2, 3, [4]],
  // "was kostet mich ein Fall (bei btc) um 10 %", "… um 10 % bei btc", "was kostet mich ein 10%iger Fall"
  [line(`was (?:kostet|würde) (?:mich )?${EIN} (?:(${AB})|(${AUF}))${VON} (?:um|von) ${N}${VON}(?: kosten)?`), 4, 1, 2, [3, 5]],
  [line(`was (?:kostet|würde) (?:mich )?${EIN} ${N}(?:ige[rnms]?)? (?:(${AB})|(${AUF}))${VON}(?: kosten)?`), 1, 2, 3, [4]],
  // "was verliere ich, wenn alles um 10 % fällt"
  [
    line(
      `(?:was|wie ?viel) (?:verliere|gewinne) ich,? wenn ${NAME} (?:um )?${N} (?:(fällt|sinkt|abstürzt|verliert)|(steigt|zulegt|gewinnt))`,
    ),
    2,
    3,
    4,
    [1],
  ],
];
const EVERYTHING =
  /^(?:everything|all|(?:all |the )?prices?|(?:the |whole |the whole )?markets?|alles|alle[nm]?|(?:alle |den )?kursen?|(?:der |dem )?markt)$/;
/** What costs something by itself, or is a part of a trade: a move of that is no move of a price. */
const OTHER = /\b(?:fees?|commissions?|costs?|funding|spreads?|rates?|leverage|margin|size|gebühr\p{L}*|kosten|hebel)(?!\p{L})/u;

const SINCE =
  /^(?:(?:what(?: has|'s| is|s)?|has anything|did anything) changed? (?:today|since yesterday|in (?:the )?(?:last|past) 24 hours)|what(?:'s| is|s) (?:different|new) since yesterday|was hat sich (?:heute|seit gestern) (?:ge|ver)ändert)$/;

/** "Can I leave?", "going to bed", "going out": whether the trades can be left alone, as "Can I walk away?" asks it. */
const FOR_BED = 'to (?:bed|sleep)',
  LEAVES = line(
    '[¿¡]?(?:(?:ok|okay|so|right|well|hey),? )*(?:',
    [
      `(?:can|could|may) i (?:just |safely |now )?(?:leave|walk away|step (?:away|out)|head (?:out|off)|log off|be away|go(?: (?:out|away|home|${FOR_BED}))?)`,
      `is it (?:ok|okay|safe|fine) (?:for me )?to (?:leave|walk away|step (?:away|out)|head out|log off|sleep|go(?: (?:out|away|home|${FOR_BED}))?)`,
      `(?:i'?m |i am )?(?:just )?(?:(?:going|heading|about to go) (?:out|away|home|${FOR_BED})|off ${FOR_BED}|stepping (?:away|out)|walking away)`,
      `(?:i'?m |i am )leaving|leaving now|bed ?time|good ?night`,
      `(?:me )?puedo (?:ir(?:me)?|dormir)(?: a (?:dormir|la cama)| tranquil[oa])?|(?:ya )?me voy(?: a (?:dormir|la cama))?|buenas noches`,
    ].join('|'),
    ')(?: (?:now|tonight|for (?:the (?:night|day|weekend)|a (?:while|bit)|now)|ahora|ya))?',
  );

/** "Move all stops to breakeven", "everything to entry", "stops on all my trades to be": each open trade's stop to its own entry, in one review. */
const STOPS = '(?:stops?|stop[- ]?loss(?:es)?|sls?)',
  TO_ENTRY = String.raw`(?:to|at|auf|a) (?:(?:my|the|their|its|la|el) )?(?:entry|entries|entry prices?|break[- ]?even|be|entrada|einstand)`,
  DO = '(?:please )?(?:(?:move|put|set|bring|get|pull|take|mueve|pon|setz\\p{L}*) )?',
  THEM = '(?:my |the |open |mis |las |los )*',
  ALL_OF = `(?:everything|all of them|(?:all|every|each|both) (?:of )?${THEM}(?:trades?|positions?)|todo|alles)`,
  EVERY_TO_ENTRY = line(
    DO,
    '(?:',
    [
      `(?:(?:all|every|each|both|todos|alle) (?:of )?${THEM}${STOPS}|${THEM}(?:stops|stop[- ]?losses|sls)) ${TO_ENTRY}(?: (?:on|for) ${ALL_OF})?`,
      `${THEM}${STOPS} (?:on|of|for) ${ALL_OF} ${TO_ENTRY}`,
      `${THEM}${STOPS} ${TO_ENTRY} (?:on|for) ${ALL_OF}`,
      `${ALL_OF} ${TO_ENTRY}`,
      `break[- ]?even (?:on |for )?${ALL_OF}`,
    ].join('|'),
    ')(?: now)?',
  );
/** As whoever reads trades knows it. */
export const ALL_TO_ENTRY = 'stop to entry on everything';
export const asksAllToEntry = (words: string): boolean => EVERY_TO_ENTRY.test(lowered(words));

/** What a trade costs, as the answers know that question. */
const TRADE_COST = 'what does a trade cost';
/** What a trade costs, asked with a size or without one. Its answer reads Bitcoin's fee, so a trade in anything else stays as it was typed. */
const SUM = String.raw`(?:\$ ?)?\d[\d.,]*k?(?: ?(?:\$|usdc?|dollars?|bucks))?`,
  BTC = '(?:btc|bitcoins?)',
  ONE_TRADE = `(?:an? (?:${SUM} )?(?:${BTC} )?trade|(?:${BTC} )?trades)(?: (?:of|for|worth|over) ${SUM})?(?: (?:in|on|of|with) ${BTC})?`,
  EIN_TRADE = `(?:${EIN} )?(?:${SUM} )?(?:${BTC}[ -])?trade(?: (?:über|von|für|mit|um) ${SUM})?(?: (?:in|mit|auf|bei|von) ${BTC})?`;
const TRADE: readonly RegExp[] = [
  line(`${ASK} ${ONE_TRADE} cost(?: me)?(?: here)?(?: (?:right )?now| today)?`),
  line(`(?:what|how much)(?: (?:is|are)|'s) the (?:costs?|fees?) (?:of|for|on) ${ONE_TRADE}`),
  line(`(?:was|wie ?viel) kostet (?:mich )?${EIN_TRADE}(?: hier)?`),
  line(`(?:was|wie ?viel) würde (?:mich )?${EIN_TRADE} (?:mich )?kosten`),
];
const lowered = (typed: string): string =>
  typed
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[\s?!.]+$/, '');
/**
 * The one size in it, in dollars. Null: there is none, or it is no clear amount in dollars and cents. A dollar sum has no three decimals, so "5.000 USD"
 * is five thousand.
 */
function sizeIn(text: string): Dec | null {
  const [one, second] = [...text.matchAll(/(\d[\d.,]*)(k?)/g)];
  if (!one || second) return null;
  const [, typed = '', k] = one,
    n = (k ? null : dottedThousands(typed)) ?? plainly(typed);
  if (!isDec(n)) return null;
  const size = k ? mul(n, '1000', 'half-up') : n;
  return cmp(size, '0') > 0 && places(size) <= 2 ? size : null;
}
/** Asks what a trade costs, in whichever of these words. */
export const asksTradeCost = (typed: string): boolean => {
  const text = lowered(typed);
  return text.includes('trade') && TRADE.some((one) => one.test(text));
};
/** The size in dollars whose cost is asked for. Null: none was typed that can be read. */
export const tradeCostSize = (typed: string): Dec | null => (asksTradeCost(typed) ? sizeIn(lowered(typed)) : null);

/** "Is this real money", "am I trading with play money", "can I lose real money here", "whose money is this". */
const REAL = '(?:real|fake|play|pretend|virtual|paper|test|demo|actual|true)',
  CASH = '(?:money|cash|dollars?|usdc?|funds|balance|account)',
  REAL_MONEY = line(
    '(?:(?:so|wait|hey|but|ok|and),? )*(?:',
    [
      `(?:is|are|was) (?:this|that|it|these|the|my|all this|all of this)(?: (?:my|the))?(?: ${CASH})?(?: here| in here)? (?:all |just |only |actually )?(?:a )?${REAL}(?: ${CASH})?(?: or (?:not|just )?(?:a )?(?:${REAL})?(?: ${CASH})?)?`,
      `(?:am i|are we) (?:trading|using|playing|betting|buying|risking)(?: with| for)? (?:my )?(?:own )?${REAL} ${CASH}`,
      `(?:can|could|will|do) i (?:really )?(?:lose|risk|win|make|earn) (?:any )?(?:my )?(?:own |real |actual ){1,2}${CASH}`,
      `(?:whose|what) money is (?:this|that|it)`,
      `where (?:does|did) (?:this|the|my) (?:money|balance|cash) come from`,
      `(?:real|fake|play) money`,
      `paper[ -]?trad(?:e|es|ing)`,
      `ist (?:das|es|hier)(?: hier)? (?:echtes|richtiges|falsches) geld|ist (?:das|mein) geld (?:hier )?echt`,
    ].join('|'),
    ')(?: here| in here| now)?',
  ),
  REAL_PRICES = line(`(?:are|is) (?:the |these |those )?(?:prices?|charts?|markets?)(?: here)? ${REAL}|sind die (?:preise|kurse) echt`);
export const asksRealMoney = (typed: string): boolean => REAL_MONEY.test(lowered(typed));
export const asksRealPrices = (typed: string): boolean => REAL_PRICES.test(lowered(typed));

/**
 * "How do I close my trade": who asks how to do that is shown the thing itself, which is read and confirmed like any other. "How do I sell ETH" may as well
 * ask where, or whether, and stays a question.
 */
const HOW =
    /^(?:(?:ok|so|hey|and|but),? )*(?:how (?:do|can|would|could|should) (?:i|we|you)|how to|where (?:do|can) i|show me how to|tell me how to) /,
  CLOSES = line(
    String.raw`(?:close|exit|end|stop|get out of|leave)(?: out)?(?: (?:of )?(?:my|the|an?|this|that|it|all my|open)){0,2}(?: ([a-z][a-z0-9]*))?(?: (trades?|positions?|longs?|shorts?))?|get (?:me )?out`,
  ),
  SHOWN = line(
    '(?:(?:close|delete|freeze) my account|withdraw|deposit|add (?:some )?money|cancel (?:my |an |the )?orders?|set (?:an? )?(?:price )?alerts?|set (?:a |my )?stop)',
  );
/** The same as an order in as few words, or the line as it was typed. */
const shown = (typed: string): string => {
  const text = lowered(typed),
    does = HOW.test(text) ? text.replace(HOW, '') : null;
  if (!does) return typed;
  if (SHOWN.test(does)) return does;
  const closes = CLOSES.exec(does);
  if (!closes) return typed;
  // "Close my position": the last word is what it is, and no coin.
  const bare = /^(?:trades?|positions?)$/.test(closes[1] ?? ''),
    [coin, what] = bare ? [undefined, closes[1]] : [closes[1], closes[2]];
  // "Close my account", "stop losing", "end my day" name no trade.
  if (!what && does !== 'get out' && does !== 'get me out') return typed;
  return `close ${coin ? `my ${coin} ` : 'my '}${/^(?:trade|position)s$/.test(what ?? '') ? 'trades' : (what ?? 'trade')}`;
};

/** It asks how to do a thing that can be shown. Then the thing answers, and never a sentence about it. */
export const asksHow = (typed: string): boolean => shown(typed) !== typed;
/** It asks how to do something, whether or not that can be shown in its place. */
export const asksToDo = (typed: string): boolean => HOW.test(lowered(typed));

/** The question as the answers know it, or the line as it was typed. */
export function inOurWords(words: string): string {
  const typed = shown(tradersWords(words));
  const text = lowered(typed);
  // Home's own answer to what became of everything in 24 hours, whichever way it went. It says itself which time that is.
  if (SINCE.test(text)) return 'why am i up today';
  if (LEAVES.test(text)) return 'can i walk away';
  if (EVERY_TO_ENTRY.test(text)) return ALL_TO_ENTRY;
  if (asksTradeCost(text)) {
    const size = sizeIn(text);
    return size ? `what does a $${size} trade cost` : TRADE_COST;
  }
  // Every move requires a percentage. Keep the full name patterns off the first keystroke of unrelated commands.
  if (!PERCENT.test(text)) return typed;
  for (const [said, n, down, , names] of SAID) {
    const m = said.exec(text);
    if (!m) continue;
    const name = names
      .flatMap((i) => m[i] ?? [])
      .join(' ')
      .replace(/^(?:my|the|meine[mnr]?|de[mnr]) /, '');
    if (OTHER.test(name)) return typed;
    return `what if ${!name || EVERYTHING.test(name) ? 'everything' : name} ${m[down] ? 'falls' : 'rises'} ${m[n]!.replace(',', '.')}%`;
  }
  return typed;
}
