/**
 * "Momentum", which is the change of the price over so many candles. It is also a word that changes nothing ("a momentum strategy"), so
 * where it is what a rule is about it needs its length: left out as small talk, it would put the price in its place.
 */

const UNIT = '(?:candle|minute|hour|day|week|month)';
/** What follows a line that a rule is about. */
const RULE = '(?:is|was|has|goes|gets|turns|flips|crosses|rises|falls|drops|hits|makes|reaches|stays|closes|above|below|over|under|[<>]=?)';
/** Where a rule ends. */
const END = String.raw`(?= (?:[.,;:|)]|and|or|then|buy|sell|short|exit|with|stop)(?: |$)|[.,;:|)]|$)`;
const LAST = '(?:(?:the|last|past|previous) )*';
const HAS_LENGTH = String.raw`\b\d+ (?:${UNIT} )?(?:price )?`;

const SHORT_NAME = new RegExp(String.raw`(?<=\b\d+ ${UNIT} )mom\b|\bmom(?= \( \d)`, 'g');
const LENGTH_NAMED = /\bmomentum (?:\( )?(?:with )?(?:an? )?(?:length|period|lookback|candle)(?: of)? (\d+)(?: \))?(?= )/g;
const LENGTH_BEHIND = new RegExp(
  String.raw`\bmomentum (?:(?:over|of|in|for|during|since|across) (?:${LAST}(?<n>\d+|an?|one)|the (?:last|past|previous)) (?<unit>candle|hour|day|week)|(?:on|with|from) ${LAST}(?<candles>\d+) candle)(?= ${RULE}(?: |$))`,
  'g',
);
const LENGTH_AT_END = new RegExp(
  String.raw`(?<!${HAS_LENGTH})\bmomentum (?<is>(?:is )?(?:above|below|over|under|at least|at most|more than|less than|[<>]=?) (?:-|minus )?\d[\d.]*(?: %)?) (?:over|in|within|during) (?:${LAST}(?<n>\d+|an?|one)|the (?:last|past|previous)) (?<unit>candle|hour|day|week)${END}`,
  'g',
);
const NAMED = new RegExp(String.raw`\b(\d+) (${UNIT}) (?:price )?momentum\b|\bmomentum \( (\d+)(?: (${UNIT}))? \)`, 'g');
const AGAIN = new RegExp(String.raw`\b(when|whenever|if|once|while|and|or) (?:(?:the|its|that) )*momentum(?= ${RULE} )`, 'g');

type Groups = Readonly<Record<string, string | undefined>>;
const lengthOf = ({ n = '1', unit = 'candle', candles }: Groups): string => `${candles ?? (/^\d/.test(n) ? n : '1')} ${unit}`;
/** Writes each stretch anew from the parts of it that have a name. */
function rewritten(s: string, what: RegExp, to: (parts: Groups) => string): string {
  let [done, from] = ['', 0];
  for (const m of s.matchAll(what)) {
    done += s.slice(from, m.index) + to(m.groups ?? {});
    from = m.index + m[0].length;
  }
  return done + s.slice(from);
}

/**
 * Puts the length before the name, wherever it was said: "momentum over the last 10 days is above 5%", "momentum is above 5% over 10 days".
 * Who named one length and speaks of "momentum" again means the same one.
 */
export function momentumOverItsLength(s: string): string {
  const inFront = rewritten(
    s.replace(SHORT_NAME, 'momentum').replace(LENGTH_NAMED, 'momentum ( $1 )'),
    LENGTH_BEHIND,
    (parts) => `${lengthOf(parts)} momentum`,
  );
  const said = rewritten(inFront, LENGTH_AT_END, (parts) => `${lengthOf(parts)} momentum ${parts['is'] ?? ''}`);
  const named = [...said.matchAll(NAMED)];
  const lengths = new Set(named.map(([, n, unit, behind, its = 'candle']) => `${n ?? behind ?? ''} ${unit ?? its}`));
  const [first] = named;
  const [length] = lengths;
  if (first === undefined || length === undefined || lengths.size > 1) return said;
  const to = first.index + first[0].length;
  return said.slice(0, to) + said.slice(to).replace(AGAIN, `$1 ${length} momentum`);
}

/** How a line gets somewhere, or stays there. */
const GOES =
  '(?:is|are|was|were|be|has|have|had|been|not|no longer|now|still|just|really|already|back|again|goes|went|gets|got|moves|moved|turns|turned|flips|flipped|becomes|became|crosses|crossed|crossing|rises|rose|rising|climbs|climbed|jumps|jumped|increases|increased|gains|gained|falls|fell|falling|drops|dropped|dips|dipped|sinks|slips|decreases|decreased|breaks|broke|breaks out|hits|hit|touches|touched|reaches|reached|makes|made|making|sets|closes|closed|stays|stayed|holds|remains|stands|sits|bounces|equals|to|from|by|off|through)';
const BEYOND =
  '(?:above|below|over|under|beyond|between|higher than|lower than|greater than|more than|less than|at least|at most|exceeds|surpasses|loses|reclaims|[<>]=?|=)';
const NUMBER = String.raw`(?:-|minus )?\d[\d.]*(?: %)?`;
const NAME = String.raw`(?<!${HAS_LENGTH}|\b(?:rsi|macd|volume|my|your|his|her|our) )\b(?:momentum|mom|roc)\b`;
/** Of what, or on which candles: "of SOL", "on the 4 hour chart". */
const OF = String.raw`(?: (?:of|for|on|in) (?:(?:the|its|this) )*(?:coin_\w+|coin|price|market|(?:\d+ (?:minute|hour|day|week)|daily|hourly|weekly)(?: (?:chart|candle|timeframe))?))?`;
const COMPARED = String.raw`${BEYOND} (?=[-\d$]|minus|zero|its|the|a|yesterday)`;
const EXTREME = String.raw`(?:(?:at|near|a|an|its|the|new|fresh|\d+|${UNIT}) )+(?:high|low|highest|lowest)\b`;
/** The name stands where only what a rule is about can stand. In "buy SOL on momentum at the 20 day high" it is the price that is there. */
const ABOUT = String.raw`(?<=(?:^|[.,;:|] |\b(?:when|whenever|if|once|while|until|and|or|but) )(?:(?:the|its|both|price|coin_\w+) )*)`;
const NO_LENGTH = new RegExp(
  [
    // "Momentum is above 5", "momentum hits a 20 candle low", "momentum turns positive".
    String.raw`${NAME}${OF}(?: ${GOES})+ (?:${COMPARED}|${EXTREME}|(?:(?:up |down |higher |lower )?(?:by )?${NUMBER}|positive|negative|up|down|rising|falling|higher|lower)(?= ))`,
    // "When momentum > 5", "when momentum: above 5", "when momentum at its lowest in 20 candles".
    String.raw`${ABOUT}${NAME}${OF}(?: (?::|trades)(?= ${BEYOND}))? (?:${COMPARED}|${EXTREME})`,
    // "It has momentum above 5". Not "gains momentum above the 20 EMA", which is where the price is.
    String.raw`${NAME} ${BEYOND} ${NUMBER}(?! ?(?:[\d.%]|${UNIT}|ema|sma|ma|average))`,
    // "At momentum 5", "it has a momentum of more than 5%".
    String.raw`\bat (?:(?:a|the) )?(?:momentum|roc) ${NUMBER}(?! ?[\d.%])`,
    String.raw`${NAME} of (?:${BEYOND} )?${NUMBER}(?! ?(?:[\d.%]|${UNIT}|(?:in|over|within) (?:an?|one|the|\d+) ))`,
    // "The 20 candle low of momentum", "above 5 momentum".
    String.raw`\b(?:highest|lowest|high|low)(?: (?:value|point|level|reading))? of (?:the |its )?(?:momentum|roc)\b(?! (?:\( )?\d)`,
    String.raw`\b${BEYOND} ${NUMBER} (?:of )?momentum(?= (?:[.,;|)]|and|or|then|stop|sell|buy)(?: |$))`,
  ].join('|'),
);
/** The name of a momentum that a rule is about and that has no length. Only the name: the words around it are no longer those that were typed. */
export const momentumWithoutLength = (heard: string): string | null =>
  /\b(?:momentum|mom|roc)\b/.exec(NO_LENGTH.exec(heard)?.[0] ?? '')?.[0] ?? null;
