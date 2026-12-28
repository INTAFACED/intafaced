/**
 * Questions that are said in other words than the ones the answers listen to. "What would a 10% drop cost me" asks what they would lose and not what
 * things cost, and "what changed since yesterday" is the last 24 hours. Each goes on as the question that has its answer already, so nothing is worked out
 * here. Only where the whole line says that and nothing else, and never about fees: one word more and it stays as it is.
 */
const N = String.raw`(\d+(?:[.,]\d{1,2})?)\s*-?(?:%|percent|per cent|prozent(?:ige[rnms]?)?)`,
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

/** The question as the answers know it, or the line as it was typed. */
export function inOurWords(typed: string): string {
  const text = typed
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[\s?!.]+$/, '');
  // Home's own answer to what became of everything in 24 hours, whichever way it went. It says itself which time that is.
  if (SINCE.test(text)) return 'why am i up today';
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
