/**
 * Portfolio-relative ("close half of everything that's red", "close my biggest position",
 * "leave ethereum alone and close the rest") and history-relative ("same as yesterday",
 * "same as yesterday but smaller") resolvers.
 *
 * Design law: NEVER default to 100% if an unrecognized number/fraction is present; NEVER
 * invert an exclusion ("leave X alone and close the rest") into closing X!
 */
import type { Draft, Market, MarketId, Said } from '../../plug';
import { whichOf } from '../../base/command/which';
import { coinOf as shortName } from '../orders/words';
import { abs, div, mul, num, ONE, parse, text, toStep, ZERO, type Amount, type Look, type Mine, type PastTrade, type Pos } from './seen';

const DAY_MS = 86_400_000;

/** ASCII-fold German umlauts & ß for reliable `\b` regex word boundaries. */
const foldDe = (s: string): string => s.toLowerCase().replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue');

function stopResult(field: 'market' | 'size' | 'stop' | 'price' | 'account', words: string, next: readonly string[] = []): Said {
  return { draft: null, parts: [], problems: [{ field, words, weight: 'stops' }], next };
}

function posValue(p: Pos, look: Look): Amount | null {
  const mark = look.mark(p.market);
  return mark === null ? null : mul(p.size, mark);
}

function shareWord(share: Amount): string {
  if (share === ONE) return '';
  if (share === ONE / 2n) return 'half ';
  if (share === ONE / 4n) return '25% ';
  return `${num((share * 100n) / ONE, 2)}% `;
}

const RANK_WORD_PAT =
  '(?:biggest|largest|smallest|worst|best|highest|lowest|top|bottom|most|least|losing|winning|loser|winner|groesst\\w*|kleinst\\w*|schlechtest\\w*|beste\\w*|verlierer\\w*|gewinner\\w*)';
const ORDINAL_RANK_RE = new RegExp(
  `\\b(?:(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|quarter|1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|next|other|runner[- ]?up|(?:erst|zweit|dritt|viert|fuenft|naechst)(?:e[nsr]?)?)\\s*(?:-\\s*)?${RANK_WORD_PAT}|(?:my|the|mein\\w*|der|die|das)\\s+(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|next|(?:erst|zweit|dritt|viert|fuenft|naechst)e[nsr]?)\\s+(?:open\\s+)?(?:position|positions|positionen|trade|trades|long|short|red|green)|(?:top|bottom|first|last)\\s+\\d+|\\d+\\s+${RANK_WORD_PAT})\\b`,
);
const ORDINAL_SHARE_BLOCK_RE = new RegExp(
  `\\b(?:quarter|third|viertel|drittel)\\s*(?:-\\s*)?(?:${RANK_WORD_PAT}|(?:open\\s+)?(?:position|positions|positionen|trade|trades|long|short))\\b`,
);

/** Extract an explicit close share from a portfolio-close utterance. Returns null when full close (100%), or 'vague' when vague/unrecognized fraction or unconsumed number. */
function extractShare(low: string): Amount | 'vague' | null {
  // Strip unrelated commentary percentages and digit-containing tickers BEFORE scanning close share ("phone's on 2%", "market is down 4% today", "I'm down 5%", "sp500", "kr200").
  // NEVER strip bare "down 5%" / "up 5%" without an explicit commentary subject (e.g. "close all positions down 5%" is a P&L threshold filter, NOT commentary!).
  const cleaned = low
    .replace(/\b(?:my\s+|the\s+)?(?:phone|battery|laptop|akku)(?:'?s|\s+is)?\s+(?:at|on)\s+(?:like\s+|about\s+)?\d+(?:\.\d+)?%/g, ' ')
    .replace(
      /\b(?:i'?m|i\s+am|we'?re|we\s+are|it'?s|it\s+is|(?:the\s+)?market(?:'?s|\s+is)?|crypto(?:'?s|\s+is)?|(?:the\s+)?(?:whole\s+)?(?:book|account|portfolio)(?:'?s|\s+is)?)\s+(?:down|up|dropped|fell|rose|pumped|dumped|rallied|crashed|moved|off\s+the\s+highs?|from\s+the\s+highs?)\s+(?:by\s+|like\s+|about\s+)?\d+(?:\.\d+)?%/g,
      ' ',
    )
    .replace(/\b(?:sp500|kr200)\b/g, ' ');

  // Ordinals like "third biggest" or "quarter worst" are rank qualifiers, never fractional shares.
  if (ORDINAL_RANK_RE.test(cleaned) || ORDINAL_SHARE_BLOCK_RE.test(cleaned)) {
    return 'vague';
  }

  if (
    /\b(?:some|a bit|little bit|most|part of|partially|etwas|bisschen|grossteil|meiste|teil)\b/.test(cleaned) &&
    !/\d+(?:\.\d+)?%|\b(?:half|halve|quarter|third|haelfte|halb|viertel|drittel|making\s+(?:me\s+)?the\s+most|bleeding\s+(?:me\s+)?the\s+most|losing\s+(?:me\s+)?the\s+most|hurting\s+(?:me\s+)?(?:the\s+)?most)\b/.test(
      cleaned,
    )
  ) {
    return 'vague';
  }
  if (
    /\b(?:trim|reduce|shave|lighten|scale out|teilweise)\b/.test(cleaned) &&
    !/\d+(?:\.\d+)?%|\b(?:half|halve|quarter|third|haelfte|halb|viertel|drittel|all|everything|komplett|ganz)\b/.test(cleaned)
  ) {
    return 'vague';
  }

  let share: Amount | null = null;
  let remainder = cleaned;

  // A close-share percentage must be syntactically tied to closing (e.g. "close 25% of", "take 40% off", "cut by 30%", "25% of my losers")!
  const tiedPct =
    /(?:close|exit|flatten|cut|chop|sell|dump|liquidate|unwind|kill|cover|bank|shave|trim|reduce|pare\s+back|take|lock\s+in|nimm|schliess\w*|verkauf\w*|glattstell\w*|stell\w*|by|um)\s+(?:off\s+|out\s+)?(\d+(?:\.\d+)?)\s*%/.exec(
      cleaned,
    ) ?? /(\d+(?:\.\d+)?)\s*%\s*(?:off|of|von|aus|raus|weg|der|meiner|aller|every|each|all|my|the)\b/.exec(cleaned);
  if (tiedPct) {
    const v = parse(tiedPct[1]!);
    if (v <= ZERO || v > 100n * ONE) return 'vague';
    // IRON SAFETY LAW: if both a partial share (<100%) AND an explicit full-close phrase appear, NEVER guess!
    if (v < 100n * ONE && /\b(?:all\s+the\s+way\s+out|completely\s+out|komplett\s+zu|ganz\s+zu)\b/.test(cleaned)) {
      return 'vague';
    }
    share = v / 100n;
    remainder = cleaned.slice(0, tiedPct.index) + ' ' + cleaned.slice(tiedPct.index + tiedPct[0].length);
  } else if (/\b(?:halve|half|in half|haelfte|die haelfte|halb)\b/.test(cleaned)) {
    share = ONE / 2n;
  } else if (/\b(?:a quarter|quarter|ein viertel|viertel)\b/.test(cleaned) && !ORDINAL_SHARE_BLOCK_RE.test(cleaned)) {
    share = ONE / 4n;
  } else if (/\b(?:a third|third|ein drittel|drittel)\b/.test(cleaned) && !ORDINAL_SHARE_BLOCK_RE.test(cleaned)) {
    share = ONE / 3n;
  }

  // IRON SAFETY INVARIANT: unconditionally refuse when ANY unconsumed number (e.g. "at 60", "at 46000", second %) or fraction word remains!
  if (
    /\b(?:fifth|fifths|sixth|sixths|seventh|sevenths|eighth|eighths|ninth|tenth|fuenftel|sechstel|siebtel|achtel|zehntel)\b|\d/.test(
      remainder,
    )
  ) {
    return 'vague';
  }
  return share;
}

const CLOSE_VERB =
  /(?:\b(?:close|exit|flatten|cut|chop|sell|dump|liquidate|unwind|kill|cover|bank|halve|shave|pare\s+back|buy\s+back|lock\s+in|take\s+(?:half|a\s+quarter|quarter|a\s+third|third|profit)|get\s+rid\s+of|nimm|mitnehmen|hau\w*\s+.*?\braus|schliess\w*|mach\w*\s+.*?\b(?:zu|dicht)|dicht\s*machen|raus\s+aus|aus\s+.*?\braus|verkauf\w*|glattstell\w*|stell\w*\s+.*?\bglatt|get\s+(?:me\s+)?(?:completely\s+)?out\s+of|pull\s+(?:me\s+)?out\s+of)\b|\btake\s+\d+(?:\.\d+)?%)/;

/** Ordinary words that happen to be listed tickers and must NEVER be matched as coin names in portfolio/history clauses. */
const ORDINARY_TICKERS = new Set(['me', 'not', 'move', 's']);

/** Match held positions from a clause naming one or more excluded markets ("ethereum", "the Solana trade"). */
function findHeldMarketsInClause(clause: string, s: Mine, all: readonly Market[]): { ids: MarketId[]; unknown: string | null } {
  const words = clause
    .replace(/\b(?:and|und)\b|,/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const ids: MarketId[] = [];
  for (const w of words) {
    if (
      /^(?:for|me|my|the|now|please|position|positions|positionen|right|here|long|short|perp|perps|spot|trade|trades|alone|untouched|open|offen|offenen|as|is|are|that|of|in|on|off|only|just|all|alle|other|others|rest|keep|leave|spare|touch|running|meine|meinen|meiner|die|den|das|der|noch)$/.test(
        w,
      )
    )
      continue;
    if (ORDINARY_TICKERS.has(w)) continue;
    const ms = all.filter((m) => m.base.toLowerCase() === w || m.id.toLowerCase() === w || m.name?.toLowerCase() === w);
    const held = ms.filter((m) => s.pos.some((p) => p.market === m.id));
    if (!held.length) return { ids: [], unknown: w };
    ids.push(...held.map((m) => m.id));
  }
  return { ids: [...new Set(ids)], unknown: null };
}

const MULTI_ACTION_RE =
  /\b(?:and|und|then|dann|plus)\s+(?:also\s+|auch\s+)?(?:go\s+|open\s+|put\s+|place\s+|set\s+)?(?:long|short|buy|sell|close|cancel|flip|reverse|add\s+\$?\d+\s+margin|take\s+\$?\d+\s+margin|kauf\w*|verkauf\w*|schliess\w*|stornier\w*)\b/;

const SAFE_POST_GROUP_WORDS = new Set([
  // Supported P&L & direction filter words actually enforced by resolvePortfolioClose
  'red',
  'green',
  'losing',
  'winning',
  'loser',
  'losers',
  'winner',
  'winners',
  'underwater',
  'profitable',
  'profit',
  'profits',
  'loss',
  'negative',
  'positive',
  'bleeding',
  'longs',
  'shorts',
  'biggest',
  'largest',
  'smallest',
  'worst',
  'best',
  'rot',
  'rote',
  'roten',
  'gruen',
  'gruene',
  'gruenen',
  'minus',
  'plus',
  'verlust',
  'gewinn',
  'verlierer',
  'gewinner',
  'groesste',
  'kleinste',
  'schlechteste',
  'beste',
  // Trivial open-state, completeness, execution & politeness tokens (never narrow the set)
  'open',
  'active',
  'live',
  'running',
  'still',
  'currently',
  'actually',
  'completely',
  'entirely',
  'fully',
  'totally',
  'wholly',
  'alone',
  'untouched',
  'included',
  'else',
  'offen',
  'offene',
  'offenen',
  'laufen',
  'gerade',
  'aktuell',
  'noch',
  'market',
  'order',
  'orders',
  'half',
  'quarter',
  'third',
  'haelfte',
  'halb',
  'viertel',
  'drittel',
  'position',
  'positions',
  'positionen',
  'perp',
  'perps',
  'trade',
  'trades',
  'book',
  'account',
  'screen',
  'a',
  'an',
  'the',
  'is',
  'are',
  'be',
  'being',
  'am',
  's',
  've',
  're',
  'that',
  'which',
  'in',
  'on',
  'of',
  'to',
  'for',
  'me',
  'my',
  'mine',
  'i',
  'we',
  'it',
  'them',
  'those',
  'these',
  'one',
  'ones',
  'all',
  'both',
  'each',
  'every',
  'everything',
  'very',
  'so',
  'too',
  'way',
  'really',
  'pretty',
  'super',
  'deep',
  'deeply',
  'just',
  'only',
  'right',
  'now',
  'here',
  'there',
  'please',
  'pls',
  'man',
  'bro',
  'okay',
  'ok',
  'yeah',
  'yep',
  'well',
  'like',
  'uh',
  'um',
  'and',
  'or',
  'und',
  'oder',
  'im',
  'am',
  'der',
  'die',
  'das',
  'den',
  'dem',
  'ein',
  'eine',
  'einen',
  'einem',
  'sind',
  'ist',
  'sehr',
  'echt',
  'komplett',
  'ganz',
  'einfach',
  'mal',
  'bitte',
  'jetzt',
  'ich',
  'wir',
  'mir',
  'habe',
  'hab',
  'halten',
  'halte',
  'off',
  'out',
  'zu',
  'dicht',
  'weg',
  'raus',
  'glatt',
  'mitnehmen',
  'schliessen',
  'verkaufen',
]);

const GROUP_NOUN_PAT =
  '(?:positions?|positionen|trades?|everything|losers?|winners?|longs|shorts|book|perps?|ones?|alles|verlierer\\w*|gewinner\\w*)';

/**
 * Strict post-group-noun allow-list: any unconsumed words trailing a portfolio group noun
 * (e.g. "positions down 5%", "positions up 5%", "positions older than a week", "positions that are stocks",
 * "losers that I opened today", "positions in shib", "positions worth over 1000") are refused instead of
 * silently widening the close to the whole book.
 */
function findUnknownPostGroupTail(clause: string): string | null {
  // Choose which portion of the clause carries the close target:
  // If a group noun appears AFTER the close verb ("my losers are killing me, take half off each position that's in the red"),
  // inspect from the close verb onward so narrative commentary before the close verb doesn't false-positive.
  // If the group noun is fronted BEFORE the close verb ("everything that's stocks, close it"), inspect the whole clause.
  const verbMatch = CLOSE_VERB.exec(clause);
  const afterVerb = verbMatch ? clause.slice(verbMatch.index) : clause;
  const hasGroupAfterVerb = new RegExp(`\\b${GROUP_NOUN_PAT}\\b`).test(afterVerb);
  const scan = hasGroupAfterVerb ? afterVerb : clause;

  const tails: string[] = [];
  const groupRe = new RegExp(`\\b${GROUP_NOUN_PAT}\\b\\s+([^,.!?;]+)`, 'g');
  let m: RegExpExecArray | null;
  while ((m = groupRe.exec(scan)) !== null) tails.push(m[1]!);
  // Also inspect post-comma relative clauses ("alle Positionen, die Aktien sind", "all positions, which are stocks")
  // and appositive ", only ..." / ", ... only" clauses ("close all my positions, stocks only").
  const relAfterCommaRe =
    /,\s*(?:die|welche[rs]?|deren|that(?:'?s|\s+(?:is|are|have|has|had|were|was))?|which(?:\s+(?:is|are|have|has|were|was))?|where|whose|who)\s+([^,.!?;]+)/g;
  while ((m = relAfterCommaRe.exec(scan)) !== null) tails.push(m[1]!);
  const appositiveRe = /,\s*(?:(?:only|just)\s+[^,.!?;]+|[^,.!?;]+\s+only)\b/g;
  while ((m = appositiveRe.exec(scan)) !== null) tails.push(m[0]!.replace(/^,\s*/, ''));

  for (const rawTail of tails) {
    let tail = rawTail.trim();
    // Stop before explicit exclusions (handled separately by except / leaveMatch)
    tail = tail
      .replace(
        /\b(?:except(?:\s+for)?|but|besides|apart\s+from|other\s+than|excluding|aside\s+from|save(?:\s+for)?|ausser|abgesehen\s+von)\b.*$/,
        '',
      )
      // Stop before an independent commentary or second-action clause
      .replace(
        /\b(?:i'?m\s+(?:tired|done|sick|bored|over|ready|scared|worried|nervous|happy|good|so\s+sick)|i\s+can'?t\s+look|it'?s\s+not\s+worth|its\s+not\s+worth|before\s+it\s+gets|just\s+(?:close|exit|flatten|cut|kill|dump|sell|get\s+me\s+out|take\s+)|please\s+(?:close|exit|flatten|cut|kill|dump|sell|get\s+me\s+out)|get\s+(?:me\s+)?(?:all\s+the\s+way\s+)?out|pull\s+(?:me\s+)?out|close|exit|flatten|cut|kill|dump|sell|halve|bank|take\s+(?:half|a\s+quarter|quarter|a\s+third|third|one\s+fifth|the\s+profits?|\d+(?:\.\d+)?%)|schliess\w*|mach\w*)\b.*$/,
        '',
      )
      .trim();
    if (!tail) continue;

    // Strip known multi-word phrases whose semantics are enforced by resolvePortfolioClose (or trivial open-state / execution / share phrases).
    const reduced = tail
      .replace(
        /\b(?:(?:that(?:'?s|\s+(?:is|are))|which\s+(?:is|are))\s+(?:a\s+)?(?:long|short)|in\s+the\s+(?:red|green)|showing\s+(?:a\s+)?(?:profit|red|green)|in\s+(?:a\s+)?(?:profit|loss)|under\s+water|up\s+money|making\s+money|losing\s+(?:me\s+)?money|(?:is\s+|that(?:'?s|\s+is)\s+)?(?:made|making|losing|bleeding|hurting|costing|down|up)\s+(?:me\s+)?(?:the\s+)?most(?:\s+(?:in\s+)?(?:dollars|money))?|with\s+the\s+highest\s+(?:dollar\s+)?(?:p\s+and\s+l|pnl|profit)|mit\s+dem\s+(?:groessten|hoechsten)\s+(?:offenen\s+)?(?:buch)?(?:verlust|gewinn)(?:\s+in\s+dollar)?|by\s+(?:dollar\s+value|dollars?|notional|value)|in\s+dollars|vom\s+dollarwert\s+her|in\s+half|in\s+full|in\s+one\s+go|in\s+total|by\s+\d+(?:\.\d+)?%|for\s+(?:the\s+day|now|me|today|sure|good)|(?:on|in|from)\s+(?:my\s+|the\s+)?(?:positions?\s+)?(?:account|book|screen|board|table)|across\s+the\s+board|with\s+(?:a\s+)?market(?:\s+order)?|at\s+(?:the\s+moment|market)|all\s+the\s+way\s+out|i(?:'?ve|\s+have)\s+got(?:\s+(?:open|on|running))?|i\s+(?:have|hold|am\s+holding|'?m\s+holding)(?:\s+(?:open|on|running))?|im\s+(?:minus|plus|verlust|gewinn)|as\s+is|how\s+they\s+are)\b/g,
        ' ',
      )
      .trim();
    const tokens = reduced.split(/[^a-z0-9:-]+/).filter(Boolean);
    const unknown = tokens.find((tok) => !SAFE_POST_GROUP_WORDS.has(tok));
    if (unknown) return tail;
  }

  return null;
}

/**
 * Resolve portfolio-relative closes ("close half of everything that's red", "close all my losers",
 * "leave ethereum alone and close the rest", "close my biggest position", "cut half of my worst position").
 * Returns null if the utterance is NOT a portfolio-relative close.
 */
const ALL =
  '(?:all|everything|(?:all|every) (?:of )?(?:my |the )?(?:open )?(?:trades?|positions?)|alle?s?|alle (?:meine )?(?:trades|positionen))';
const WAITS =
  '(?:all|everything|(?:all )?(?:of )?(?:my |the )?(?:open |waiting |resting )?orders|alles?|alle (?:meine )?(?:orders|auftraege))';
/** "close all and cancel all", and the same the other way round. */
const FLAT_RE = new RegExp(
  `^(?:(?:close|flatten|exit) ${ALL}(?: and| und|,| &| \\+)? cancel ${WAITS}|cancel ${WAITS}(?: and| und|,| &| \\+)? (?:close|flatten|exit) ${ALL})[.!]?$`,
);
/** Both halves are about all of it, so it is one press with one review. Any other word in it, and it is read like every other line. */
export function closesAndCancels(s: Mine, line: string): Said | null {
  const cleaned = line.trim();
  if (!FLAT_RE.test(foldDe(cleaned))) return null;
  if (s.unread) return stopResult('market', 'Your positions can’t be read right now. Try again in a moment.');
  return { draft: { do: 'close all', orders: 'cancel' }, parts: [{ text: cleaned, means: 'close' }], problems: [], next: [] };
}
export function resolvePortfolioClose(s: Mine, look: Look, all: readonly Market[], cleaned: string): Said | null {
  const low = foldDe(cleaned);
  // IRON SAFETY GUARD 1: NEVER turn a limit / stop(s) / target(s) / take-profit order / order-cancel / spot-only / multi-action request into a market perp close!
  const hasSpecificGroup =
    /\b(?:red|green|losers?|losing|winners?|winning|underwater|under\s+water|in\s+profit|profitable|in\s+a\s+loss|negative|positive|up\s+money|making\s+money|bleeding\s+the\s+most|hurting\s+(?:me\s+)?(?:the\s+)?most|making\s+(?:me\s+)?the\s+most|highest\s+(?:dollar\s+)?(?:p\s+and\s+l|pnl|profit)|biggest|largest|smallest|worst|best|longs|short\s+(?:positions?|positionen|trades?|perps?)|long\s+(?:positions?|positionen|trades?|perps?)|shorts|whole\s+(?:perp\s+)?book|entire\s+(?:perp\s+)?book|all\s+(?:of\s+)?(?:my\s+|the\s+)?(?:other\s+)?(?:perp\s+)?positions?|every\s+(?:open\s+)?(?:perp\s+)?position|alle\s+(?:meine\s+)?positionen|im\s+minus|im\s+plus|rot\w*|gruen\w*|verlierer\w*|gewinner\w*|verlust\w*|gewinn\w*|groesst\w*|kleinst\w*|schlechtest\w*|beste\w*)\b/.test(
      low,
    );
  const hasPortfolioGroup = hasSpecificGroup || /\b(?:everything|alles|allem|all|alle|every|each|saemtliche\w*)\b/.test(low);
  const guardLow = low.replace(/\b(?:market\s+orders?|at\s+market)\b/g, ' ');
  const isTakeProfitOrder =
    /\b(?:put|set|add|place|move|raise|lower|trail\w*|tighten|widen|adjust|change|update|cancel|remove|delete|drop|clear|kill|cut|pull|setz\w*|leg\w*|stell\w*|aender\w*|verschieb\w*|loesch\w*|stornier\w*|a|an|the|my|their|our|new|ein\w*|den|das|mein\w*)\s+(?:(?:a|an|the|my|their|our|new|ein\w*|den|das|mein\w*)\s+)?take[- ]?profits?\b/.test(
      guardLow,
    ) || /\btake[- ]?profits?\b[^,.]{0,40}\b(?:at|to|bei|auf)\s+\$?\d/.test(guardLow);
  const isProtection =
    isTakeProfitOrder ||
    /\b(?:limits?|targets?|tps?|stopp?s?|stop[- ]?loss(?:es)?|sls?|triggers?|brackets?|trailing|breakeven|break\s+even)\b/.test(guardLow);
  const isOrderOp = /\b(?:orders?|auftr(?:ag|aege))\b/.test(guardLow);
  const beforeExceptGuard = low.replace(
    /\b(?:except(?:\s+for)?|but|besides|apart\s+from|other\s+than|excluding|aside\s+from|save(?:\s+for)?|ausser|abgesehen\s+von)\b.*$/,
    '',
  );
  const hasNamedMarketGuard = beforeExceptGuard.split(/[^a-z0-9:-]+/).some((w) => {
    if (!w || w.length < 2 || ORDINARY_TICKERS.has(w)) return false;
    return all.some((m) => m.base.toLowerCase() === w || m.id.toLowerCase() === w || m.name?.toLowerCase() === w);
  });
  if (isProtection || (isOrderOp && (hasSpecificGroup || CLOSE_VERB.test(low)))) {
    // If a portfolio group (with no single named target market) was targeted ("put a take profit on my winners", "kill the stops on my losers",
    // "cut the targets on my winners"), refuse explicitly here so it can NEVER prepare a market close OR fall through to `here`!
    if (!hasNamedMarketGuard && ((isProtection && hasPortfolioGroup) || (isOrderOp && hasSpecificGroup))) {
      return stopResult('stop', 'Stop losses, take profits and orders are set one market at a time.');
    }
    return null;
  }
  if (!CLOSE_VERB.test(low)) return null;
  if (/\bspot\b/.test(low) && !/\bperps?\b/.test(low)) return null;
  if (/\b(?:all|alle)\s+\d+(?:\.\d+)?\b/.test(low)) return null;
  if (MULTI_ACTION_RE.test(low) && !/\b(?:leave|keep|spare|hands\s+off|lass\w*|laesst)\b/.test(low)) {
    const m = MULTI_ACTION_RE.exec(low)!;
    const beforeAnd = low.slice(0, m.index);
    const hadPriorAction =
      CLOSE_VERB.test(beforeAnd) ||
      /\b(?:long|short|buy|sell|open|cancel|flip|reverse|margin|kauf\w*|verkauf\w*|schliess\w*|stornier\w*)\b/.test(beforeAnd);
    // Allow redundant same-group reinforcement ("cut every loser and close all the red ones") and single-action "go ahead and close ..."
    const redundantRed = /\b(?:losers?|red)\b/.test(low) && /\b(?:red\s+ones?|losers?)\s*$/.test(low);
    const redundantGreen = /\b(?:winners?|green)\b/.test(low) && /\b(?:green\s+ones?|winners?)\s*$/.test(low);
    if (hadPriorAction && !redundantRed && !redundantGreen) return stopResult('account', 'Enter one action per line.');
  }

  // 0. Check "leave/keep/spare/hands off/hold onto <X> [alone/untouched/open] and close/halve the rest / all the other positions" FIRST!
  // Match explicit `alone|untouched|open|running|as is` BEFORE the shorter `keep <X> and close the rest` fallback so "leave X and Y alone and close the rest" never splits on the first "and"!
  const leaveMatch =
    /\b(?:leave|keep|hold\s+onto)\s+(?:my\s+|the\s+)?(.+?)\s+(?:alone|untouched|open|running|as\s+is)\s*(?:,?\s*(?:and|&)\s+|,\s*)?(.+)$/.exec(
      low,
    ) ??
    /\b(?:leave|keep|hold\s+onto)\s+(?:my\s+|the\s+)?(.+)\s*(?:,?\s*(?:and|&)\s+|,\s*)([^,&]*\b(?:rest|other|others|everything\s+else)\b.*)$/.exec(
      low,
    ) ??
    /\b(?:spare|hands\s+off|don'?t\s+touch)\s+(?:my\s+|the\s+)?(.+?)\s*(?:,?\s*(?:and|&)\s+|,\s*)(.+)$/.exec(low) ??
    /\b(?:lass\w*|laesst)\s+(?:(?:du|mal|bitte)\s+)*(?:mein\w*\s+|den\s+|die\s+)?(.+?)\s+(?:(?:du|mal|bitte)\s+)*(?:offen|stehen|in\s+ruhe)\s*(?:,?\s*(?:und)\s+)?(.+)$/.exec(
      low,
    ) ??
    /\b(?:den|die|meinen?)\s+([a-z0-9:-]+(?:\s+(?:long|short|position))?)\s+(?:laesst|lass\w*)\s+(?:(?:du|mal|bitte)\s+)*(?:offen|stehen|in\s+ruhe)\s*(?:,?\s*(?:und)\s+)?(.+)$/.exec(
      low,
    );
  if (leaveMatch) {
    const keepPart = leaveMatch[1]!.trim();
    const closePart = leaveMatch[2]!.trim();
    const closesRest = /\b(?:rest|other|others|everything\s+else|alle\s+anderen|den\s+rest)\b/.test(closePart);
    if (closesRest && CLOSE_VERB.test(closePart)) {
      if (s.unread) return stopResult('market', 'Your positions can’t be read right now. Try again in a moment.');
      if (s.old) return stopResult('market', 'Checking what you have open.');
      const shareVal = extractShare(closePart);
      if (shareVal === 'vague') {
        return stopResult('size', 'How much of the other positions do you want to close?', [
          'close half of everything',
          'close everything',
        ]);
      }
      const share = shareVal ?? ONE;
      if (
        ORDINAL_RANK_RE.test(keepPart) ||
        /\b(?:biggest|largest|smallest|worst|best|groesst\w*|kleinst\w*|schlechtest\w*|beste\w*)\b/.test(keepPart)
      ) {
        return stopResult('market', 'Name the specific position you want to keep.');
      }
      if (/\d|\b(?:half|halve|quarter|third|haelfte|halb|viertel|drittel|some|most|part|partly|partially)\b/.test(keepPart)) {
        return stopResult('market', 'Choose which whole positions to keep, or name the percentage to close.');
      }
      if (
        ORDINAL_RANK_RE.test(closePart) ||
        /\b(?:biggest|largest|smallest|worst|best|groesst\w*|kleinst\w*|schlechtest\w*|beste\w*|isolated|cross|isoliert|margin|leverage|hebel|\d+x)\b/.test(
          closePart,
        )
      ) {
        return stopResult('market', 'Which of the remaining positions do you want to close?');
      }
      const closePartMod =
        /\b(?:all|every|each|other|others|rest|half|quarter|third|\d+(?:\.\d+)?%|alle|alles|saemtliche\w*)\s+(?:of\s+)?(?:all\s+)?(?:of\s+)?(?:my\s+|the\s+|meine\w*\s+|die\s+|den\s+)?(?:other\s+)?([a-z][a-z0-9-]+)\b/.exec(
          closePart,
        );
      if (closePartMod) {
        const cm = closePartMod[1]!;
        const safeCloseMod =
          /^(?:open|active|live|current|remaining|other|others|rest|perp|perps|long|longs|short|shorts|red|green|losing|winning|loser|losers|winner|winners|profitable|underwater|negative|positive|position|positions|positionen|trade|trades|book|everything|all|them|those|these|else|mine|my|the|of|off|in|on|at|now|please|way|half|quarter|third|offene|offenen|rote|roten|gruene|gruenen|verlierer|verlierern|gewinner|gewinnern|meine|meinen|meiner|alle|alles|anderen|im|minus|plus|verlust|gewinn)$/.test(
            cm,
          );
        if (!safeCloseMod) {
          return stopResult(
            'market',
            `I don’t know how to filter positions by “${cm}”. Name the markets, longs/shorts, or winners/losers.`,
          );
        }
      }
      const leaveUnknown = findUnknownPostGroupTail(closePart) ?? findUnknownPostGroupTail(keepPart);
      if (leaveUnknown) {
        return stopResult(
          'market',
          `I don’t know how to filter positions by “${leaveUnknown}”. Name the markets, longs/shorts, or winners/losers.`,
        );
      }

      const keepWinners = /\b(?:winners?|green|in\s+profit|profitable|gewinner\w*|im\s+plus|gruen\w*)\b/.test(keepPart);
      const keepLosers = /\b(?:losers?|red|underwater|in\s+a\s+loss|verlierer\w*|im\s+minus|rot\w*)\b/.test(keepPart);
      const keepLongs = /\b(?:longs|long\s+(?:positions?|positionen|trades?|perps?))\b/.test(keepPart);
      const keepShorts = /\b(?:shorts|short\s+(?:positions?|positionen|trades?|perps?))\b/.test(keepPart);
      const hasKeepGroup = keepWinners || keepLosers || keepLongs || keepShorts;
      if ((keepWinners && keepLosers) || (keepLongs && keepShorts) || ((keepWinners || keepLosers) && (keepLongs || keepShorts))) {
        return stopResult('market', 'Choose one group of positions to keep.');
      }

      const closeWinners = /\b(?:winners?|green|in\s+profit|profitable|gewinner\w*|im\s+plus|gruen\w*)\b/.test(closePart);
      const closeLosers = /\b(?:losers?|red|underwater|in\s+a\s+loss|verlierer\w*|im\s+minus|rot\w*)\b/.test(closePart);
      const closeLongs = /\b(?:longs|long\s+(?:positions?|positionen|trades?|perps?))\b/.test(closePart);
      const closeShorts = /\b(?:shorts|short\s+(?:positions?|positionen|trades?|perps?))\b/.test(closePart);
      const hasCloseGroup = closeWinners || closeLosers || closeLongs || closeShorts;
      if ((closeWinners && closeLosers) || (closeLongs && closeShorts)) {
        return stopResult('market', 'Choose one group of positions to close.');
      }

      if ((keepWinners || keepLosers || closeWinners || closeLosers) && s.pos.some((p) => p.profit === undefined)) {
        return stopResult('market', 'Open profit for your positions isn’t known right now.');
      }

      const keptSet = new Set<MarketId>();
      if (hasKeepGroup) {
        for (const p of s.pos) {
          const match = keepWinners ? p.profit! > ZERO : keepLosers ? p.profit! < ZERO : keepLongs ? p.dir === 1 : p.dir === -1;
          if (match) keptSet.add(p.market);
        }
        // Also resolve any named markets combined with the group ("leave solana and my winners alone and close the rest")
        // and refuse any unrecognized words left in keepPart!
        const keepRemainder = keepPart
          .replace(
            /\b(?:winners?|green|in\s+profit|profitable|gewinner\w*|im\s+plus|gruen\w*|losers?|red|underwater|in\s+a\s+loss|verlierer\w*|im\s+minus|rot\w*|longs|long\s+(?:positions?|positionen|trades?|perps?)|shorts|short\s+(?:positions?|positionen|trades?|perps?))\b/g,
            ' ',
          )
          .trim();
        if (keepRemainder) {
          const extraKept = findHeldMarketsInClause(keepRemainder, s, all);
          if (extraKept.unknown) {
            return stopResult('market', `You hold no ${extraKept.unknown.toUpperCase()} position, so nothing is closed.`);
          }
          for (const id of extraKept.ids) keptSet.add(id);
        }
      } else {
        const kept = findHeldMarketsInClause(keepPart, s, all);
        if (kept.unknown || kept.ids.length === 0) {
          return stopResult('market', `You hold no ${(kept.unknown ?? keepPart).toUpperCase()} position, so nothing is closed.`);
        }
        for (const id of kept.ids) keptSet.add(id);
      }

      let remaining = s.pos.filter((p) => !keptSet.has(p.market));
      if (closeWinners) remaining = remaining.filter((p) => p.profit! > ZERO);
      if (closeLosers) remaining = remaining.filter((p) => p.profit! < ZERO);
      if (closeLongs) remaining = remaining.filter((p) => p.dir === 1);
      if (closeShorts) remaining = remaining.filter((p) => p.dir === -1);
      if (remaining.length === 0) return stopResult('market', 'Nothing else is open.');
      const shareText = text(share);
      if (remaining.length === 1) {
        return {
          draft: { do: 'close', market: remaining[0]!.market, share: shareText, kind: 'market' },
          parts: [{ text: cleaned, means: 'close' }],
          problems: [],
          next: [],
        };
      }
      const keptIds = [...keptSet];
      const draft: Draft =
        !hasCloseGroup && keptIds.length > 0
          ? { do: 'close all', except: keptIds, ...(share < ONE ? { share: shareText } : {}) }
          : { do: 'close all', only: remaining.map((p) => p.market), ...(share < ONE ? { share: shareText } : {}) };
      return { draft, parts: [{ text: cleaned, means: 'close' }], problems: [], next: [] };
    }
  }

  // IRON SAFETY GUARD 1b: If the utterance targets a portfolio group and asks to keep/leave/spare something that `leaveMatch` did NOT resolve,
  // NEVER fall through and close the very positions the person asked to keep!
  if (
    hasPortfolioGroup &&
    !hasNamedMarketGuard &&
    /\b(?:keep|leave|spare|hands\s+off|hold\s+onto|don'?t\s+touch|in\s+ruhe|weiterlaufen)\b|\blass\w*\s+.*?(?:offen|stehen|laufen)\b/.test(
      low,
    )
  ) {
    return stopResult('market', 'Which positions do you want to close?');
  }

  // IRON SAFETY GUARD 1c: Refuse any negation scoping over a portfolio close or group filter ("I don't want to close my losers", "close everything that isn't red", "close all positions that are not in profit", "non-profitable").
  const lowWithoutWorth = low.replace(/\bnot\s+(?:even\s+)?worth\b/g, ' ');
  if (
    hasPortfolioGroup &&
    !hasNamedMarketGuard &&
    /\b(?:don'?t|do\s+not|doesn'?t|didn'?t|won'?t|will\s+not|wouldn'?t|would\s+not|shouldn'?t|should\s+not|isn'?t|aren'?t|wasn'?t|weren'?t|never|rather\s+not|prefer\s+not|better\s+not|non-[a-z]+|non\s+[a-z]+|not|nicht|niemals)\b/.test(
      lowWithoutWorth,
    )
  ) {
    return stopResult('account', 'This sounds negated, so nothing was prepared.');
  }

  // IRON SAFETY GUARD 1c-2: Refuse ordinals or multi-rank qualifiers ("second biggest", "third worst", "2nd largest", "next best", "top 2", "quarter worst")
  // BEFORE share extraction so "third biggest" is NEVER misread as a 1/3 share of the biggest position!
  if (ORDINAL_RANK_RE.test(low)) {
    const which = whichOf(
      'Which position do you want to close?',
      s.unread || s.old ? [] : s.pos.map((p) => `close ${shortName(p.market).toLowerCase()}`),
    );
    return stopResult('market', which.words, which.next);
  }

  // Non-portfolio single-market lines (e.g. "sell 500 dollars of eth 10x stop 1500") belong to the core reader, not portfolio filters.
  if (!hasPortfolioGroup) return null;

  // IRON SAFETY GUARD 1d: NEVER widen an unrecognized group/category filter ("close all my stock positions", "close half of all my memecoins") into closing EVERY position!
  const ALLOWED_GROUP_MODS = new Set([
    'open',
    'active',
    'live',
    'current',
    'remaining',
    'other',
    'others',
    'perp',
    'perps',
    'long',
    'longs',
    'short',
    'shorts',
    'red',
    'green',
    'losing',
    'winning',
    'loser',
    'losers',
    'winner',
    'winners',
    'profitable',
    'underwater',
    'negative',
    'positive',
    'biggest',
    'largest',
    'smallest',
    'worst',
    'best',
    'position',
    'positions',
    'positionen',
    'trade',
    'trades',
    'order',
    'orders',
    'book',
    'everything',
    'all',
    'them',
    'those',
    'these',
    'mine',
    'my',
    'the',
    'of',
    'off',
    'in',
    'on',
    'at',
    'that',
    'which',
    'are',
    'is',
    'still',
    'currently',
    'actually',
    'right',
    'now',
    'please',
    'way',
    'offene',
    'offenen',
    'rote',
    'roten',
    'gruene',
    'gruenen',
    'verlierer',
    'verlierern',
    'gewinner',
    'gewinnern',
    'verlustpositionen',
    'gewinnpositionen',
    'meine',
    'meinen',
    'meiner',
    'alle',
    'alles',
    'der',
    'die',
    'das',
    'den',
    'von',
    'vom',
    'im',
    'minus',
    'plus',
    'verlust',
    'gewinn',
    'groesste',
    'groessten',
    'kleinste',
    'kleinsten',
    'schlechteste',
    'schlechtesten',
    'beste',
    'besten',
  ]);
  const groupModMatch =
    /\b(?:all|every|each|half|quarter|third|\d+(?:\.\d+)?%|alle|alles|saemtliche\w*)\s+(?:of\s+)?(?:all\s+)?(?:of\s+)?(?:my\s+|the\s+|meine\w*\s+|die\s+|den\s+)?([a-z][a-z0-9-]+)\s+(?:positions?|positionen|trades?|perps?|longs|shorts)\b/.exec(
      low,
    ) ?? /\b(?:all|every|alle|saemtliche\w*)\s+(?:of\s+)?(?:my\s+|the\s+|meine\w*\s+)([a-z][a-z0-9-]+)\b/.exec(low);
  if (groupModMatch) {
    const mod = groupModMatch[1]!;
    const isListed = all.some((m) => m.base.toLowerCase() === mod || m.name?.toLowerCase() === mod);
    if (!ALLOWED_GROUP_MODS.has(mod) && !isListed) {
      return stopResult('market', `I don’t know how to filter positions by “${mod}”. Name the markets, longs/shorts, or winners/losers.`);
    }
  }

  // IRON SAFETY GUARD 1f: NEVER silently drop ANY unconsumed qualifier after a portfolio group noun
  // ("close all positions down 5%", "close all positions up 5%", "close all positions older than a week",
  // "close all positions that are stocks", "close all my losers that I opened today", "close all my positions in shib")!
  // Only applies when a portfolio group (with no single named target market) is being filtered.
  if (!hasNamedMarketGuard && /\b(?:isolated|cross|isoliert|margin|leverage|hebel|\d+x)\b/.test(low)) {
    return stopResult('market', 'I can’t filter positions by margin mode or leverage. Name the markets, longs/shorts, or winners/losers.');
  }
  const unknownTail = !hasNamedMarketGuard ? findUnknownPostGroupTail(low) : null;
  if (unknownTail) {
    return stopResult(
      'market',
      `I don’t know how to filter positions by “${unknownTail}”. Name the markets, longs/shorts, or winners/losers.`,
    );
  }

  // Split into inclusion (`beforeExcept`) and exclusion (`afterExcept`) clauses AFTER the first portfolio group token
  // so exclusion words ("except red shorts", "except half of btc") NEVER leak into or invert inclusion filters!
  const firstGroupHit =
    /\b(?:everything|all|alle|alles|allem|every|each|saemtliche\w*|positions?|positionen|trades?|losers?|winners?|longs|shorts|book|perps?|ones?|verlierer\w*|gewinner\w*)\b/.exec(
      low,
    );
  const exceptSearchStart = firstGroupHit ? firstGroupHit.index + firstGroupHit[0].length : 0;
  const exceptRel =
    /\b(?:except(?:\s+for)?|but|besides|apart\s+from|other\s+than|excluding|aside\s+from|save(?:\s+for)?|ausser|abgesehen\s+von)\s+(.+)$/.exec(
      low.slice(exceptSearchStart),
    );
  const beforeExcept = exceptRel ? low.slice(0, exceptSearchStart + exceptRel.index).trim() : low;
  const rawAfterExcept = exceptRel ? exceptRel[1]!.trim() : null;

  // IRON SAFETY GUARD 1g: Refuse union of two distinct groups joined by "and" ("close my winners and my shorts", "close my losers and my longs")
  // instead of silently intersecting them into a tiny subset!
  const pnlGroupPat =
    '(?:winners?|winning(?:\\s+(?:positions?|trades?|perps?|ones?))?|green(?:\\s+(?:positions?|trades?|perps?|ones?))?|profitable(?:\\s+(?:positions?|trades?|perps?|ones?))?|losers?|losing(?:\\s+(?:positions?|trades?|perps?|ones?))?|red(?:\\s+(?:positions?|trades?|perps?|ones?))?|underwater(?:\\s+(?:positions?|trades?|perps?|ones?))?|gewinner\\w*|verlierer\\w*|rote\\w*(?:\\s+positionen)?|gruene\\w*(?:\\s+positionen)?)';
  const sideGroupPat = '(?:longs|shorts|(?:long|short)\\s+(?:positions?|positionen|trades?|perps?|ones?))';
  const detPat = '(?:(?:all|every|each|half|quarter|third|alle|alles)\\s+(?:of\\s+)?)?(?:my|the|meine\\w*|die|den)\\s+';
  const twoGroupsAndRe = new RegExp(
    `\\b(?:${pnlGroupPat}\\s*(?:,?\\s*(?:and|und|&|plus))\\s+(?:${detPat})?${sideGroupPat}|${sideGroupPat}\\s*(?:,?\\s*(?:and|und|&|plus))\\s+(?:${detPat})?${pnlGroupPat})\\b`,
  );
  if (twoGroupsAndRe.test(beforeExcept)) {
    return stopResult('market', 'Close one group at a time, or close everything.', [
      'close all winners',
      'close all losers',
      'close everything',
    ]);
  }

  // Detect inclusion filter strictly on `beforeExcept`
  const isWorst =
    /\b(?:worst|biggest\s+loser|biggest\s+loss|bleeding\s+the\s+most|losing\s+(?:me\s+)?the\s+most|hurting\s+(?:me\s+)?(?:the\s+)?most|costing\s+(?:me\s+)?(?:the\s+)?most|down\s+the\s+most|hoechsten\s+(?:offenen\s+)?(?:buch)?verlust|groessten\s+(?:offenen\s+)?(?:buch)?verlust|schlechteste\w*|groesste\w*\s+verlierer)\b/.test(
      beforeExcept,
    );
  const isBest =
    /\b(?:best|biggest\s+winner|making\s+(?:me\s+)?the\s+most|made\s+(?:me\s+)?the\s+most|up\s+the\s+most|highest\s+(?:dollar\s+)?(?:p\s+and\s+l|pnl|profit)|groessten\s+(?:offenen\s+)?(?:buch)?gewinn|hoechsten\s+(?:offenen\s+)?(?:buch)?gewinn|beste\w*|groesste\w*\s+gewinner)\b/.test(
      beforeExcept,
    );
  const isRed =
    !isWorst &&
    /\b(?:red|in the red|showing red|losers?|losing|bleeding|underwater|under\s+water|negative|in a loss|im minus|rot|rote|roten|verlustpositionen|verlierern?|im verlust)\b/.test(
      beforeExcept,
    );
  const isGreen =
    !isBest &&
    /\b(?:green|in the green|showing green|showing\s+(?:a\s+)?profit|winners?|winning|in profit|ones in profit|up money|making money|profitable|positive|im plus|gruen|gruene|gruenen|gewinnpositionen|gewinnern?|im gewinn)\b/.test(
      beforeExcept,
    );
  const isBiggest = !isWorst && !isBest && /\b(?:biggest|largest|groesste\w*)\b/.test(beforeExcept);
  const isSmallest = /\b(?:smallest|kleinste\w*)\b/.test(beforeExcept);
  const isLongs =
    /\b(?:longs|long\s+(?:positions?|positionen|trades?|perps?)|long-positionen|saemtlichen\s+long|every\s+long|each\s+long)\b/.test(
      beforeExcept,
    ) ||
    /\b(?:that(?:'?s|\s+(?:is|are))|which\s+(?:is|are))\s+(?:a\s+)?longs?\b/.test(beforeExcept) ||
    /\b(?:biggest|largest|smallest|worst|best|losing|winning|red|green|underwater|profitable|negative|positive|groesste\w*|kleinste\w*|schlechteste\w*|beste\w*|rote\w*|gruene\w*)\s+long\b/.test(
      beforeExcept,
    ) ||
    /\blong\s+(?:in\s+(?:the\s+)?(?:red|green|profit|a\s+loss)|that(?:'?s|\s+is)\s+(?:red|green|losing|winning|underwater)|im\s+(?:minus|plus|verlust|gewinn))\b/.test(
      beforeExcept,
    );
  const isShorts =
    /\b(?:shorts|short\s+(?:positions?|positionen|trades?|perps?)|short-positionen|saemtlichen\s+short|every\s+short|each\s+short)\b/.test(
      beforeExcept,
    ) ||
    /\b(?:that(?:'?s|\s+(?:is|are))|which\s+(?:is|are))\s+(?:a\s+)?shorts?\b/.test(beforeExcept) ||
    /\b(?:biggest|largest|smallest|worst|best|losing|winning|red|green|underwater|profitable|negative|positive|groesste\w*|kleinste\w*|schlechteste\w*|beste\w*|rote\w*|gruene\w*)\s+short\b/.test(
      beforeExcept,
    ) ||
    /\bshort\s+(?:in\s+(?:the\s+)?(?:red|green|profit|a\s+loss)|that(?:'?s|\s+is)\s+(?:red|green|losing|winning|underwater)|im\s+(?:minus|plus|verlust|gewinn))\b/.test(
      beforeExcept,
    );
  const isWholeBook =
    /\b(?:whole\s+(?:perp\s+)?book|entire\s+(?:perp\s+)?book|all\s+(?:of\s+)?(?:my\s+|the\s+)?(?:other\s+)?(?:perp\s+)?(?:positions?|trades?)|every\s+(?:open\s+)?(?:perp\s+)?(?:position|trade)|alle\s+(?:meine\s+)?positionen|saemtlichen\s+(?:long|short)\s+positionen)\b/.test(
      beforeExcept,
    );
  const isAll = isWholeBook || /\b(?:everything|all|alle|alles|allem|every|each|saemtlichen)\b/.test(beforeExcept);

  // Refuse ANY share/fraction/number inside the exclusion clause ("close everything except half of btc", "close all but 20% of my btc")!
  if (
    rawAfterExcept !== null &&
    /\d|\b(?:half|halve|quarter|third|haelfte|halb|viertel|drittel|some|most|part|partly|partially|portion|slice|piece)\b/.test(
      rawAfterExcept,
    )
  ) {
    return stopResult('size', 'Close a share of one market on its own, or keep the whole market out with “except”.');
  }

  // Parse `rawAfterExcept` strictly as a complete exclusion expression (markets, single groups, or compound groups like "red shorts").
  type ExcludeSpec =
    | { readonly kind: 'market'; readonly id: MarketId }
    | { readonly kind: 'group'; readonly pnl: 'red' | 'green' | null; readonly dir: 1 | -1 | null };
  const excludeSpecs: ExcludeSpec[] = [];
  let hasExceptGroup = false;
  let exceptNeedsProfit = false;
  if (rawAfterExcept !== null) {
    const cleanAfter = rawAfterExcept
      .replace(
        /(?:,?\s*that\s+one\s+i'?m\s+keeping|,?\s*exactly\s+where\s+they\s+are|,?\s*where\s+they\s+are|,?\s*how\s+they\s+are|,?\s*as\s+is|,?\s*die\s+beiden\s+lass\s+ich\s+laufen|,?\s*lass\s+ich\s+laufen|,?\s*please|,?\s*bitte|,?\s*thanks|,?\s*danke)\s*$/,
        '',
      )
      .replace(/^(?:not\s+|keep\s+|leave\s+|spare\s+)+/, '')
      .replace(/[.!?]+$/, '')
      .trim();
    if (!cleanAfter) {
      return stopResult('market', 'Which positions do you want to exclude?');
    }
    if (
      ORDINAL_RANK_RE.test(cleanAfter) ||
      /\b(?:biggest|largest|smallest|worst|best|groesst\w*|kleinst\w*|schlechtest\w*|beste\w*|isolated|cross|isoliert|margin|leverage|hebel|everything|alles)\b/.test(
        cleanAfter,
      )
    ) {
      return stopResult('market', 'Name the specific markets or groups you want to exclude.');
    }
    const parts = cleanAfter
      .split(/\s*(?:,|\b(?:and|und)\b)\s*/)
      .map((x) => x.trim())
      .filter(Boolean);
    for (const part of parts) {
      const partClean = part.replace(/^(?:not\s+|keep\s+|leave\s+|spare\s+)+/, '').trim();
      if (!partClean) continue;
      // Check if this sub-clause names a listed market first (e.g. "my ethereum short", "btc", "the chainlink")
      const hasMarketTok = partClean.split(/[^a-z0-9:-]+/).some((w) => {
        if (!w || w.length < 2 || ORDINARY_TICKERS.has(w)) return false;
        return all.some((m) => m.base.toLowerCase() === w || m.id.toLowerCase() === w || m.name?.toLowerCase() === w);
      });
      if (hasMarketTok) {
        const found = findHeldMarketsInClause(partClean, s, all);
        if (found.unknown) return stopResult('market', `You hold no ${found.unknown.toUpperCase()} position, so nothing is closed.`);
        for (const id of found.ids) excludeSpecs.push({ kind: 'market', id });
        continue;
      }
      const cRed =
        /\b(?:red|in\s+the\s+red|losers?|losing|bleeding|underwater|negative|im\s+minus|rot|rote|roten|verlierer\w*|verlust\w*)\b/.test(
          partClean,
        );
      const cGreen =
        /\b(?:green|in\s+the\s+green|winners?|winning|in\s+profit|profitable|positive|im\s+plus|gruen|gruene|gruenen|gewinner\w*|gewinn\w*)\b/.test(
          partClean,
        );
      const cLongs = /\b(?:longs|long\s+(?:positions?|positionen|trades?|perps?|ones?))\b/.test(partClean);
      const cShorts = /\b(?:shorts|short\s+(?:positions?|positionen|trades?|perps?|ones?))\b/.test(partClean);
      if ((cRed && cGreen) || (cLongs && cShorts)) {
        return stopResult('market', 'Choose one group of positions to exclude.');
      }
      if (cRed || cGreen || cLongs || cShorts) {
        const leftoverEx = partClean
          .replace(
            /\b(?:red|in\s+the\s+red|losers?|losing|bleeding|underwater|negative|im\s+minus|rot|rote|roten|verlierer\w*|verlust\w*|green|in\s+the\s+green|winners?|winning|in\s+profit|profitable|positive|im\s+plus|gruen|gruene|gruenen|gewinner\w*|gewinn\w*|longs|long\s+(?:positions?|positionen|trades?|perps?|ones?)|shorts|short\s+(?:positions?|positionen|trades?|perps?|ones?)|my|the|all|any|open|active|perp|perps|positions?|positionen|trades?|ones?|meine\w*|die|den|der|das|alle|offene\w*|alone|untouched|running|for|me|now)\b/g,
            ' ',
          )
          .replace(/[^a-z0-9:-]+/g, ' ')
          .trim();
        if (leftoverEx) {
          return stopResult('market', `I don’t know how to exclude “${leftoverEx}”. Name the markets, longs/shorts, or winners/losers.`);
        }
        hasExceptGroup = true;
        if (cRed || cGreen) exceptNeedsProfit = true;
        excludeSpecs.push({ kind: 'group', pnl: cRed ? 'red' : cGreen ? 'green' : null, dir: cLongs ? 1 : cShorts ? -1 : null });
        continue;
      }
      // Fallback: check as an unheld market name or unrecognized exclusion word
      const found = findHeldMarketsInClause(partClean, s, all);
      if (found.unknown) return stopResult('market', `You hold no ${found.unknown.toUpperCase()} position, so nothing is closed.`);
      if (!found.ids.length) return stopResult('market', `I don’t know how to exclude “${partClean}”.`);
      for (const id of found.ids) excludeSpecs.push({ kind: 'market', id });
    }
  }

  const hasInclusionFilter = isRed || isGreen || isBiggest || isSmallest || isWorst || isBest;
  const hasFilter = hasInclusionFilter || hasExceptGroup;
  const shareVal = extractShare(beforeExcept);
  const isMultiPartial = (isAll || isLongs || isShorts) && shareVal !== null && shareVal !== ONE;
  const isAllOfSide = (isLongs || isShorts) && isAll;

  if (!hasFilter && !isMultiPartial && !isWholeBook && !isAllOfSide) return null;

  // Guard conflicting inclusion filters (evaluated strictly on `beforeExcept`)
  if ((isRed && isGreen) || (isBiggest && isSmallest) || (isWorst && isBest) || (isLongs && isShorts)) {
    return stopResult('market', 'Choose one group of positions to close.', ['close all losers', 'close all winners', 'close everything']);
  }

  if (s.unread) return stopResult('market', 'Your positions can’t be read right now. Try again in a moment.');
  if (s.old) return stopResult('market', 'Checking what you have open.');

  if (shareVal === 'vague') {
    const label = isRed
      ? 'red positions'
      : isGreen
        ? 'green positions'
        : isWorst
          ? 'worst position'
          : isBiggest
            ? 'biggest position'
            : 'positions';
    return stopResult('size', `How much of your ${label} do you want to close?`, [
      `close half of ${label}`,
      `close 25% of ${label}`,
      `close all ${label}`,
    ]);
  }
  const share = shareVal ?? ONE;

  const wantsOnlyOne =
    /\b(?:one\s+of|any\s+one\s+of|einen\s+(?:meiner|der)|eine\s+(?:meiner|der))\b/.test(beforeExcept) ||
    // "The losing one", "the trade that's in the green": one of them is meant, however many there are.
    /\b(?:the|my|that|this|den|der|die|das|mein\w*)\s+(?:open\s+|offene\w*\s+)?(?:losing|winning|red|green|profitable|negative|positive|underwater|rote\w*|gruene\w*)\s+(?:one|trade|position|perp|long|short)\b/.test(
      beforeExcept,
    ) ||
    /\b(?:the|my|that|den|meinen)\s+(?:loser|winner|verlierer|gewinner)\b/.test(beforeExcept) ||
    (!/\b(?:all|every|each|everything|alle\w*|jede\w*)\b/.test(low) &&
      /\b(?:one|trade|position)\s+(?:(?:(?:that|which)(?:\W?s|\s+is)?|is)\s+|(?:der|die)\s+)?(?:in\s+(?:the\s+)?)?(?:im\s+)?(?:red|green|profit|losing|winning|underwater|plus|minus)\b/.test(
        low,
      ));

  // IRON SAFETY GUARD 1e: If an unrecognized exclusion phrase ("apart from", "other than", "excluding", "aside from", "without", "ohne") appears and was NOT resolved, NEVER close the excluded group!
  if (
    excludeSpecs.length === 0 &&
    /\b(?:apart\s+from|other\s+than|exclud\w*|aside\s+from|save\s+for|abgesehen\s+von|without|ohne)\b/.test(low)
  ) {
    return stopResult('market', 'Which positions do you want to exclude?');
  }

  // IRON SAFETY GUARD 2: If a specific listed market is named OUTSIDE an exclusion clause (e.g. "close my entire ethereum short position, just close all"),
  // NEVER turn a single-market close into a portfolio-wide `close all` / `close all shorts`!
  const namedNonExcluded = beforeExcept.split(/[^a-z0-9:-]+/).some((w) => {
    if (!w || w.length < 2 || ORDINARY_TICKERS.has(w)) return false;
    return all.some((m) => m.base.toLowerCase() === w || m.id.toLowerCase() === w || m.name?.toLowerCase() === w);
  });
  if (namedNonExcluded) return null;

  if ((isRed || isGreen || isWorst || isBest || exceptNeedsProfit) && s.pos.some((p) => p.profit === undefined)) {
    return stopResult('market', `Open profit for your ${isRed ? 'losers' : isGreen ? 'winners' : 'positions'} isn’t known right now.`);
  }

  const isExcluded = (p: Pos): boolean =>
    excludeSpecs.some((spec) => {
      if (spec.kind === 'market') return spec.id === p.market;
      const pnlOk = spec.pnl === null ? true : spec.pnl === 'red' ? p.profit! < ZERO : p.profit! > ZERO;
      const dirOk = spec.dir === null ? true : p.dir === spec.dir;
      return pnlOk && dirOk;
    });

  let pool = s.pos.filter((p) => !isExcluded(p));
  if (isLongs) pool = pool.filter((p) => p.dir === 1);
  if (isShorts) pool = pool.filter((p) => p.dir === -1);
  if (isRed) pool = pool.filter((p) => p.profit! < ZERO);
  if (isGreen) pool = pool.filter((p) => p.profit! > ZERO);

  if (isBiggest || isSmallest) {
    const valued = pool.map((p) => ({ p, v: posValue(p, look) }));
    if (valued.some((x) => x.v === null)) return stopResult('market', 'Prices for all open positions aren’t known yet.');
    if (!valued.length) {
      const what = isRed ? 'red positions' : isGreen ? 'green positions' : isLongs ? 'longs' : isShorts ? 'shorts' : 'open positions';
      return stopResult('market', `You have no ${what} to close.`);
    }
    valued.sort((a, b) => (isBiggest ? (b.v! > a.v! ? 1 : b.v! < a.v! ? -1 : 0) : a.v! > b.v! ? 1 : a.v! < b.v! ? -1 : 0));
    if (valued.length > 1 && valued[0]!.v === valued[1]!.v) {
      return stopResult(
        'market',
        `Two positions are tied for ${isBiggest ? 'biggest' : 'smallest'}. Which one?`,
        valued.slice(0, 2).map((x) => `close ${shareWord(share)}${shortName(x.p.market).toLowerCase()}`),
      );
    }
    pool = [valued[0]!.p];
  } else if (isWorst || isBest) {
    if (isBest && !isRed) pool = pool.filter((p) => p.profit! > ZERO);
    if (isWorst && !isGreen) pool = pool.filter((p) => p.profit! < ZERO);
    if (!pool.length) {
      const what =
        isBest && !isRed
          ? isLongs
            ? 'winning longs'
            : isShorts
              ? 'winning shorts'
              : 'winning positions'
          : isWorst && !isGreen
            ? isLongs
              ? 'losing longs'
              : isShorts
                ? 'losing shorts'
                : 'losing positions'
            : 'open positions';
      return stopResult('market', `You have no ${what} to close.`);
    }
    const ranked = [...pool].sort((a, b) =>
      isWorst ? (a.profit! < b.profit! ? -1 : a.profit! > b.profit! ? 1 : 0) : b.profit! < a.profit! ? -1 : b.profit! > a.profit! ? 1 : 0,
    );
    if (ranked.length > 1 && ranked[0]!.profit === ranked[1]!.profit) {
      return stopResult(
        'market',
        `Two positions have the same profit. Which one?`,
        ranked.slice(0, 2).map((p) => `close ${shareWord(share)}${shortName(p.market).toLowerCase()}`),
      );
    }
    pool = [ranked[0]!];
  }

  if (pool.length === 0) {
    const what = isRed ? 'red positions' : isGreen ? 'green positions' : isLongs ? 'longs' : isShorts ? 'shorts' : 'open positions';
    return stopResult('market', `You have no ${what} to close.`);
  }

  if (wantsOnlyOne && pool.length > 1) {
    const which = whichOf(
      'Which one do you want to close?',
      pool.map((p) => `close ${shareWord(share)}${shortName(p.market).toLowerCase()}`),
    );
    return stopResult('market', which.words, which.next);
  }

  const shareText = text(share);
  if (pool.length === 1) {
    const draft: Draft = { do: 'close', market: pool[0]!.market, share: shareText, kind: 'market' };
    return { draft, parts: [{ text: cleaned, means: 'close' }], problems: [], next: [] };
  }

  const only = pool.map((p) => p.market);
  const excludedIds = s.pos.filter((p) => isExcluded(p)).map((p) => p.market);
  const hasAnyInclusion = hasInclusionFilter || isLongs || isShorts;
  const isEveryPosition = !hasAnyInclusion && excludedIds.length === 0;
  const draft: Draft = isEveryPosition
    ? { do: 'close all', ...(share < ONE ? { share: shareText } : {}) }
    : !hasAnyInclusion && excludedIds.length > 0
      ? { do: 'close all', except: excludedIds, ...(share < ONE ? { share: shareText } : {}) }
      : { do: 'close all', only, ...(share < ONE ? { share: shareText } : {}) };
  return { draft, parts: [{ text: cleaned, means: 'close' }], problems: [], next: [] };
}

const HISTORY_CUE =
  /\b(?:same\s+(?:trade\s+|thing\s+)?(?:as|i\s+did)\s+yesterday|yesterday(?:'?s)?\s+(?:[a-z]+\s+){0,2}(?:trade|long|short)|yesterday\s+worked|(?:trade|one)\s+(?:i\s+(?:closed|did|took|had|put\s+on|traded)\s+|from\s+)?yesterday|that\s+one\s+from\s+yesterday|like\s+yesterday|repeat\s+(?:what\s+i\s+(?:traded|did)\s+yesterday|(?:the\s+|my\s+)?(?:most\s+recent\s+closed\s+trade|(?:trade\s+(?:i\s+(?:closed|did|took)\s+|from\s+)?)?(?:yesterday|last)))|run\s+(?:it\s+back|back\s+yesterday(?:'?s)?|yesterday(?:'?s)?\s+trade\s+(?:back|again))|run\s+yesterday(?:'?s)?|do\s+yesterday(?:'?s)?|do\s+my\s+last(?:\s+closed)?\s+trade|same\s+as\s+(?:my\s+)?last(?!\s+(?:week|month|year|quarter|session|night|evening|morning|afternoon|monday|tuesday|wednesday|thursday|friday|saturday|sunday|time|weekend)\b)|wie\s+gestern|trades?\s+von\s+gestern|von\s+den\s+trades\s+gestern|gestern\s+nochmal|nochmal\s+(?:wie\s+gestern|den\s+(?:letzten\s+)?trade)|den\s+gleichen\s+trade\s+wie\s+gestern|copy\s+my\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d+(?:st|nd|rd|th)?\s+trade)\b/;

/** Calendar-day start in the person's local timezone (or explicit UTC+offsetMin when supplied). */
const localDayStart = (ms: number, offsetMin?: number): number => {
  if (offsetMin !== undefined) {
    const off = offsetMin * 60_000;
    const shifted = ms + off;
    return shifted - (((shifted % DAY_MS) + DAY_MS) % DAY_MS) - off;
  }
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** True only when the past stop sat strictly on the losing side of entry (below for a long, above for a short). */
const isLosingSideStop = (t: PastTrade): boolean =>
  t.stop !== null && t.entry > ZERO && (t.dir === 1 ? t.stop < t.entry : t.stop > t.entry);

function formatPastChoice(t: PastTrade, scale: Amount, look: Look, overrideStopPct?: string): string {
  const m = look.market(t.market);
  const coin = (m?.base ?? shortName(t.market)).toLowerCase();
  const side = t.dir === 1 ? 'long' : 'short';
  const sz = num(mul(t.size, scale), 6).replace(/,/g, '');
  let stopPart = '';
  if (overrideStopPct !== undefined) {
    stopPart = ` stop ${overrideStopPct}`;
  } else if (isLosingSideStop(t)) {
    const pct = mul(div(abs(t.entry - t.stop!), t.entry), 100n * ONE);
    stopPart = ` stop ${num(pct, 2)}%`;
  }
  return `${side} ${sz} ${coin}${stopPart}`;
}

/**
 * Resolve history-relative trades ("same as yesterday", "same as yesterday but half",
 * "same as yesterday but smaller" -> UNCLEAR with clickable choices, "repeat my last BTC trade").
 */
export function resolveHistoryTrade(
  s: Mine,
  look: Look,
  all: readonly Market[],
  cleaned: string,
  reparse: (line: string) => Said,
): Said | null {
  const low = foldDe(cleaned);
  if (/\byesterday(?:'?s)?\s+(?:high|low|close|open|range|candle|level)\b/.test(low)) return null;
  if (
    /\b(?:same\s+(?:trade\s+|thing\s+)?as|repeat|copy|like|wie)\s+(?:my\s+|the\s+)?(?:last\s+(?:week|month|year|quarter|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|day\s+before\s+yesterday|two\s+days\s+ago|\d+\s+days\s+ago|letzte\w*\s+(?:woche|monat|jahr)|vorgestern)\b/.test(
      low,
    )
  ) {
    return stopResult('account', 'Only yesterday’s trade or your last closed trade can be repeated here.');
  }
  if (!HISTORY_CUE.test(low)) return null;

  // IRON SAFETY GUARD: refuse multi-action sentences ("same as yesterday and close btc"), negated history repeats ("don't repeat yesterday's trade"),
  // and non-repeat verbs targeting yesterday's trade ("close yesterday's sol trade", "exit the trade from yesterday", "cancel yesterday's trade", "flip yesterday's trade")!
  if (MULTI_ACTION_RE.test(low)) {
    return stopResult('account', 'Enter one action per line.');
  }
  if (
    /\b(?:don'?t|do\s+not|doesn'?t|didn'?t|won'?t|will\s+not|wouldn'?t|would\s+not|shouldn'?t|should\s+not|never|rather\s+not|prefer\s+not|better\s+not|not\b|nicht\b|niemals|nie\b|kein\w*)\b/.test(
      low,
    )
  ) {
    return stopResult('account', 'This sounds negated, so nothing was prepared.');
  }
  if (
    /\b(?:(?:second|third|fourth|fifth|2nd|3rd|4th|5th|(?:zweit|dritt|viert)e[nsr]?)\s+(?:trade|long|short|position|one|to\s+last|from\s+last)|second[- ]to[- ]last|next[- ]to[- ]last|penultimate|vorletzte\w*)\b/.test(
      low,
    )
  ) {
    return stopResult('account', 'Which past trade do you want to repeat?');
  }
  const lowForAction = low
    .replace(/\b(?:that\s+|which\s+)?i\s+(?:closed|exited|sold|covered|cancelled|canceled)\b/g, ' ')
    .replace(/\b(?:last|most\s+recent)\s+closed\s+(?:trade|position)\b/g, ' ');
  if (
    /\b(?:close|exit|flatten|liquidate|unwind|kill|dump|sell|cover|cancel|stornier\w*|schliess\w*|beend\w*|verkauf\w*|glattstell\w*|raus\s+aus|mach\w*\s+.*?\b(?:zu|dicht)|get\s+(?:me\s+)?out\s+of|pull\s+(?:me\s+)?out\s+of)\b/.test(
      lowForAction,
    )
  ) {
    return stopResult('account', 'Yesterday’s trade is already closed. Name an open position or order instead.');
  }
  const targetsOpenPos =
    /\b(?:set|put|move|change|adjust|update|raise|lower|bring|trail|place|remove|delete|clear|drop|pull|setz\w*|leg\w*|verschieb\w*|aender\w*|loesch\w*)\s+(?:(?:a|an|the|my|den|das|mein\w*)\s+)?(?:(?:[a-z0-9:-]+\s+)?(?:stop(?:[- ]?loss)?|sl|target|tp|take[- ]?profit|stopp?))\s+(?:on|for|of|auf|fuer)\s+(?:my|the|mein\w*)\b/.test(
      lowForAction,
    ) ||
    /^(?:(?:uh+|um+|hey|so|okay|ok|yo|please|bitte|eh|also)\s*,?\s*)*(?:set|put|move|change|adjust|update|raise|lower|bring|trail|flip\w*|revers\w*|invert\w*|add\s+margin|remove\s+margin|(?:change|switch|set)\s+(?:my\s+|the\s+)?(?:[a-z0-9:-]+\s+)?leverage|(?:cut|chop|halve|trim|reduce|shave)\s+(?:my|the|half\s+of\s+my)\s+(?:current\s+|open\s+)?[a-z0-9:-]+\s+(?:position|long|short)|setz\w*|verschieb\w*|aender\w*|dreh\w*)\b/.test(
      lowForAction,
    );
  const hasExplicitRepeat =
    /\b(?:same\s+(?:(?:trade|thing|one|long|short|position)\s+)?(?:as|from|i\s+did)\s+(?:yesterday|my\s+last|last)|same\s+trade\b|like\s+yesterday|repeat|again|back\s+on|back\s+into|run\s+(?:[a-z']+\s+){0,3}back|run\s+yesterday|do\s+(?:yesterday|my\s+last)|re-?enter|copy|yesterday\s+worked|one\s+more\s+time|noch\s*mal|wie\s+gestern|gleichen\s+trade|noch\s+einmal)\b/.test(
      low,
    ) ||
    /^(?:(?:uh+|um+|hey|so|okay|ok|yo|please|bitte)\s*,?\s*)*(?:the\s+exact\s+)?(?:yesterday(?:'?s)?\s+(?:[a-z]+\s+){0,2}(?:trade|long|short)|trade\s+i\s+did\s+yesterday)\s*(?:,?\s*(?:but|with)\b)/.test(
      low,
    );
  if (targetsOpenPos) {
    return stopResult('account', 'Do you want to repeat yesterday’s trade, or change an open position?');
  }
  if (!hasExplicitRepeat) {
    return stopResult('account', 'Do you want to repeat yesterday’s trade? Say “same as yesterday” or “repeat yesterday’s trade”.');
  }

  if (s.trades === undefined) {
    look.readTrades?.();
    return stopResult('account', s.tradesWhy ?? 'Your trade history hasn’t loaded yet. Try again in a moment.');
  }
  const trades = s.trades;
  const now = s.now ?? Date.now();
  const isYesterday =
    /\b(?:yesterday|yesterdays|gestern)\b/.test(low) ||
    /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d+(?:st|nd|rd|th)?\s+trade\b/.test(low);

  let namedCoin: string | null = null;
  for (const m of all) {
    const b = m.base.toLowerCase();
    const n = m.name?.toLowerCase();
    if (b.length >= 3 && !ORDINARY_TICKERS.has(b) && new RegExp(`\\b${b}\\b`).test(low)) {
      namedCoin = m.base;
      break;
    }
    if (n && n.length >= 4 && !ORDINARY_TICKERS.has(n) && new RegExp(`\\b${n}\\b`).test(low)) {
      namedCoin = m.base;
      break;
    }
  }

  // Named historical side ("yesterday's [coin] short", "last [closed] [coin] long", "same short as yesterday", "den [coin] short von gestern")
  // Never cross "but"/"aber"/"except" so "same as yesterday but short" flips the side instead of filtering for yesterday's short!
  const pastShort =
    /\b(?:yesterday(?:'?s)?|last(?:\s+closed)?|most\s+recent(?:\s+closed)?)\s+(?:(?!but\b|aber\b|except\b|instead\b)[a-z0-9:-]+\s+){0,2}short\b/.test(
      low,
    ) ||
    /\bsame\s+(?:[a-z0-9:-]+\s+)?short\s+(?:as|from)\s+yesterday\b/.test(low) ||
    /\bshort\s+(?:trade\s+)?(?:from\s+yesterday|von\s+gestern)\b/.test(low);
  const pastLong =
    /\b(?:yesterday(?:'?s)?|last(?:\s+closed)?|most\s+recent(?:\s+closed)?)\s+(?:(?!but\b|aber\b|except\b|instead\b)[a-z0-9:-]+\s+){0,2}long\b/.test(
      low,
    ) ||
    /\bsame\s+(?:[a-z0-9:-]+\s+)?long\s+(?:as|from)\s+yesterday\b/.test(low) ||
    /\blong\s+(?:trade\s+)?(?:from\s+yesterday|von\s+gestern)\b/.test(low);
  if (pastLong && pastShort) {
    return stopResult('account', 'Long or short? Keep one.');
  }
  const namedDir: 1 | -1 | null = pastLong ? 1 : pastShort ? -1 : null;

  // Refuse if an unlisted coin was explicitly named in "yesterday's <X> trade/long/short"
  const histCoinSlot =
    /\b(?:yesterday(?:'?s)?|last(?:\s+closed)?|most\s+recent(?:\s+closed)?)\s+([a-z][a-z0-9:-]{1,12})\s+(?:trade|long|short|position)\b/.exec(
      low,
    );
  if (histCoinSlot && !namedCoin) {
    const tok = histCoinSlot[1]!;
    if (
      !/^(?:closed|winning|losing|big|small|good|bad|first|second|only|exact|same|full|whole|perp|spot|but|aber|just|only|actually|except|with|without|and|or|then|now|here|also)$/.test(
        tok,
      )
    ) {
      return stopResult('market', `No ${tok.toUpperCase()} trade from yesterday was found.`);
    }
  }

  let matches: readonly PastTrade[];
  if (isYesterday) {
    const today0 = localDayStart(now, s.dayOffsetMin);
    const yest0 = today0 - DAY_MS;
    matches = trades.filter((t) => {
      const ref = t.closedAt || t.openedAt;
      const inDay = ref >= yest0 && ref < today0;
      if (!inDay) return false;
      if (namedCoin && look.market(t.market)?.base !== namedCoin) return false;
      if (namedDir !== null && t.dir !== namedDir) return false;
      return true;
    });
  } else {
    const filtered = trades.filter(
      (t) => (!namedCoin || look.market(t.market)?.base === namedCoin) && (namedDir === null || t.dir === namedDir),
    );
    matches = filtered.length > 0 ? [filtered[0]!] : [];
  }

  if (matches.length === 0) {
    const sideLabel = namedDir === 1 ? 'long ' : namedDir === -1 ? 'short ' : '';
    return stopResult(
      'account',
      isYesterday ? `No ${sideLabel}trade from yesterday was found.` : `No recent closed ${sideLabel}trade was found.`,
    );
  }
  if (matches.length > 1) {
    return stopResult(
      'market',
      'You had more than one trade yesterday. Which one?',
      matches.slice(0, 4).map((t) => formatPastChoice(t, ONE, look)),
    );
  }

  const prev = matches[0]!;
  const m = look.market(prev.market);
  if (!m) return stopResult('market', `Market ${prev.market} is no longer listed.`);

  // IRON SAFETY GUARD: never silently drop margin mode ("isolated" / "cross") on a history repeat!
  if (/\b(?:isolated|cross|isoliert)\b/.test(low)) {
    return stopResult('account', 'Change margin mode (“isolated” / “cross”) separately, not on a repeated trade.');
  }

  // IRON SAFETY GUARD: never misread scaled stop/target/risk ("half the stop", "double the stop", "half the risk") as trade size!
  if (
    /\b(?:half|halve|quarter|third|double|twice|triple|\d+(?:\.\d+)?x|halb\w*|haelfte|doppelt\w*|dreifach\w*)\s+(?:the\s+|my\s+|a\s+|den\s+|die\s+)?(?:stopp?|sl|target|tp|take\s+profit|risk|risiko)\b/.test(
      low,
    )
  ) {
    return stopResult('stop', 'Say the exact stop percentage or risk amount (for example “stop 2%” or “risk $50”).');
  }

  // IRON SAFETY GUARD: never treat "3x the size" / bare "2x" without explicit "leverage"/"lev"/"hebel" as leverage!
  const explicitLevMatch =
    /\b(\d+)x\s+(?:leverage|lev|hebel)\b/.exec(low) ?? /\b(?:leverage|lev|hebel)\s+(?:at\s+|to\s+|of\s+|auf\s+)?(\d+)x?\b/.exec(low);
  if (!explicitLevMatch && /\b\d+(?:\.\d+)?x\b/.test(low)) {
    const mult = /\b(\d+(?:\.\d+)?)x\b/.exec(low)![1]!;
    if (
      /\b\d+(?:\.\d+)?x\s+(?:the\s+)?(?:size|coins?|amount|notional|position|as\s+big|as\s+much)\b|\b(?:size|coins?|amount)\s+\d+(?:\.\d+)?x\b/.test(
        low,
      )
    ) {
      return stopResult(
        'size',
        `Say the exact coin or dollar size (for example “${num(mul(prev.size, parse(mult)), 6).replace(/,/g, '')} ${m.base.toLowerCase()}”).`,
        [formatPastChoice(prev, parse(mult), look)],
      );
    }
    return stopResult('size', `Did you mean ${mult}× the size or ${mult}× leverage?`, [
      formatPastChoice(prev, parse(mult), look),
      `${formatPastChoice(prev, ONE, look)} ${mult}x`,
    ]);
  }

  const noStop = /\b(?:no stop|without (?:a )?stop|ohne stopp?)\b/.test(low);
  const stopPctRaw =
    /\b(?:stopp?|sl)\b[^%,.;!?]{0,30}?(?<!\b(?:than|als)\s)(\d+(?:\.\d+)?)\s*%(?!\s+(?:felt|was|were|seemed|war|is\s+too|was\s+too)\b)/.exec(
      low,
    ) ?? /(?<!\b(?:than|als)\s)(\d+(?:\.\d+)?)\s*%\s*(?:stopp?|sl)\b/.exec(low);
  const stopPct = stopPctRaw;
  const stopAbs =
    /\b(?:stopp?|sl)\b[^,.]{0,28}?(?:at|to|bei|auf)\s*\$?(\d+(?:\.\d+)?)\b(?!\s*%)/.exec(low) ??
    /\b(?:stopp?|sl)\s+\$?(\d+(?:\.\d+)?)\b(?!\s*%)/.exec(low);
  const hasExplicitStop = noStop || !!stopPct || !!stopAbs;

  // IRON SAFETY LAW: ANY relative/vague stop word anywhere on a history repeat without an explicit numeric stop -> NEVER reuse old stop!
  const isVagueStop = /\b(?:tighter|wider|closer|looser|narrower|further|farther|safer|better|enger\w*|weiter\w*|knapper\w*|naeher)\b/.test(
    low,
  );
  if (isVagueStop && !hasExplicitStop) {
    return stopResult('stop', 'Where should the new stop be?', [
      formatPastChoice(prev, ONE, look, '2%'),
      formatPastChoice(prev, ONE, look, '1.5%'),
      formatPastChoice(prev, ONE, look, '1%'),
    ]);
  }

  // Target override — use the EXACT SAME pattern as sizeScan so a take-profit can NEVER be stripped without being captured!
  const targetMatch =
    /\b(?:target|tp|take\s+profit|ziel)\b[^,.]{0,24}?(?:(?:at|to|of|bei|auf)\s*)?\$?(\d+(?:\.\d+)?[r%]?)\b/.exec(low) ??
    /\b(\d+(?:\.\d+)?r)\s*(?:target|tp|take\s+profit)\b/.exec(low);
  const mentionsTarget =
    /\b(?:target|tp|take\s+profit|ziel)\b/.test(low) &&
    !/\b(?:no|ohne|kein\w*|same|gleiche\w*|keep|leave)\s+(?:target|tp|take\s+profit|ziel)\b/.test(low);
  if (mentionsTarget && !targetMatch) {
    return stopResult('stop', 'At which take profit price?');
  }
  const targetClause = targetMatch ? `target ${targetMatch[1]}` : '';

  // Limit entry override ("limit at 56", "at 56") — NEVER silently drop an explicit limit word!
  const limitMatch = /\blimit\b[^,.]{0,16}?(?:at|bei|zu)?\s*\$?(\d+(?:\.\d+)?)\b(?!\s*%)/.exec(low);
  if (/\blimit\b/.test(low) && !limitMatch) {
    return stopResult('size', 'At which exact limit price?');
  }
  const limitClause = limitMatch ? `limit ${limitMatch[1]}` : '';

  // Risk-sizing override ("risk $50 same as yesterday stop 2%", "same as yesterday risk 1%") checked BEFORE notional dollar/base sizing!
  const riskDollarMatch =
    /\b(?:risk|risking|risiko|riskier\w*)\s+\$(\d+(?:\.\d+)?)\b/.exec(low) ?? /\$(\d+(?:\.\d+)?)\s+(?:risk|risiko)\b/.exec(low);
  const riskPctMatch =
    /\b(?:risk|risking|risiko|riskier\w*)\s+(\d+(?:\.\d+)?%)/.exec(low) ?? /(\d+(?:\.\d+)?%)\s+(?:risk|risiko)\b/.exec(low);
  if (
    /\b(?:risk|risking|risiko|riskier\w*|free|available|equity|account|kontowert|konto)\b/.test(low) &&
    !riskDollarMatch &&
    !riskPctMatch
  ) {
    return stopResult('size', 'Say an exact risk amount (for example “risk $50” or “risk 1%”).');
  }

  // Strip matched stop/target/limit/leverage/risk clauses BEFORE scanning for dollar/base size overrides so "$55" on a stop/limit or "risk $50" NEVER hijacks notional size!
  let sizeScan = low
    .replace(/\b(?:stopp?|sl)\b[^,.]{0,28}?(?:at|to|bei|auf)\s*\$?\d+(?:\.\d+)?%?/g, ' ')
    .replace(/\b(?:stopp?|sl)\s+\$?\d+(?:\.\d+)?%?/g, ' ')
    .replace(/\b(?:target|tp|take\s+profit|ziel)\b[^,.]{0,24}?(?:(?:at|to|of|bei|auf)\s*)?\$?\d+(?:\.\d+)?[r%]?/g, ' ')
    .replace(/\blimit\b[^,.]{0,16}?(?:at|bei|zu)?\s*\$?\d+(?:\.\d+)?/g, ' ');
  if (explicitLevMatch) sizeScan = sizeScan.replace(explicitLevMatch[0], ' ');
  if (riskDollarMatch) sizeScan = sizeScan.replace(riskDollarMatch[0], ' ');
  if (riskPctMatch) sizeScan = sizeScan.replace(riskPctMatch[0], ' ');

  const coinPat = m.name ? `(?:${m.base.toLowerCase()}|${m.name.toLowerCase()})` : m.base.toLowerCase();
  const baseSizeMatch = new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s+${coinPat}\\b`).exec(sizeScan);
  const dollarSizeMatch = /\$(\d+(?:\.\d+)?)/.exec(sizeScan);
  const hasRiskSize = !!riskDollarMatch || !!riskPctMatch;
  if (hasRiskSize && (dollarSizeMatch || baseSizeMatch)) {
    return stopResult('size', 'Two sizes were given. Keep one.');
  }

  // Side override check ("same as yesterday but short", "same as yesterday but on the other side", "same as yesterday but the other way", "opposite side", "reversed", "umgekehrt", "andersrum")
  const wantsFlip =
    /\b(?:opposite\s+side|other\s+side|other\s+way(?:\s+(?:round|around))?|revers\w*|flipp?\w*|andersrum|umgekehrt|gegenteil)\b/.test(low);
  const lowWithoutPastSide = low
    .replace(
      /\b(?:yesterday(?:'?s)?|last(?:\s+closed)?|most\s+recent(?:\s+closed)?)\s+(?:(?!but\b|aber\b|except\b|instead\b)[a-z0-9:-]+\s+){0,2}(?:long|short)\b/g,
      ' ',
    )
    .replace(/\bsame\s+(?:[a-z0-9:-]+\s+)?(?:long|short)\s+(?:as|from)\s+yesterday\b/g, ' ')
    .replace(/\b(?:long|short)\s+(?:trade\s+)?(?:from\s+yesterday|von\s+gestern)\b/g, ' ');
  const explicitShort = /\bshort\b/.test(lowWithoutPastSide);
  const explicitLong = /\blong\b/.test(lowWithoutPastSide);
  if (explicitLong && explicitShort) {
    return stopResult('account', 'Long or short? Keep one.');
  }
  const effectiveDir = explicitShort ? -1 : explicitLong ? 1 : wantsFlip ? (prev.dir === 1 ? -1 : 1) : prev.dir;

  const isVagueSmaller =
    /\b(?:smaller|less|lighter|tiny|kleiner|weniger|reduced|modest|slightly|a\s+(?:touch|hair|notch|shade|tad|little|bit)|(?:dial\w*|scale\w*|trim\w*|cut\w*|pull\w*|tone\w*)\s+(?:(?:the|my|it|that)\s+)?(?:size\s+)?(?:back|down)|size\s+(?:it\s+)?down|ease\s+(?:back|off)|etwas\s+weniger|bisschen\s+weniger|zurueckfahren)\b/.test(
      low,
    );
  const isVagueBigger =
    /\b(?:bigger|larger|more|heavier|groesser|mehr|(?:size|scale\w*|bump\w*|dial\w*|push\w*|step\w*)\s+(?:(?:the|my|it|that)\s+)?(?:size\s+)?up|etwas\s+mehr|bisschen\s+mehr)\b/.test(
      low,
    );
  const overridesScaleVaguely =
    /\b(?:(?:smaller|bigger|larger|less|more|kleiner|groesser)\s+(?:than|als)|you\s+pick|up\s+to\s+you|no\s+wait|wait\b|sorry\b)\b/.test(
      low,
    );
  const hasExplicitScale =
    !overridesScaleVaguely &&
    (hasRiskSize ||
      !!baseSizeMatch ||
      !!dollarSizeMatch ||
      /\b(?:half|halb\w*|haelfte|50%|quarter|viertel|25%|third|drittel|double|twice|doppelt\w*|triple|dreifach\w*)\b/.test(low) ||
      /\b\d+(?:\.\d+)?%\s*(?:of\s+(?:the\s+)?(?:number|size|coins|original)|size)\b/.test(low));

  if ((isVagueSmaller || isVagueBigger) && !hasExplicitScale) {
    const coin = m.base;
    const side = prev.dir === 1 ? 'long' : 'short';
    const sz = num(prev.size, 6);
    const q = isVagueSmaller
      ? `How much smaller than yesterday’s ${coin} ${side} (${sz} ${coin})?`
      : `How much bigger than yesterday’s ${coin} ${side} (${sz} ${coin})?`;
    const choices = isVagueSmaller
      ? [formatPastChoice(prev, ONE / 2n, look), formatPastChoice(prev, ONE / 4n, look), formatPastChoice(prev, ONE, look)]
      : [formatPastChoice(prev, 2n * ONE, look), formatPastChoice(prev, (3n * ONE) / 2n, look), formatPastChoice(prev, ONE, look)];
    return stopResult('size', q, choices);
  }

  let scale = ONE;
  const pctSize =
    /\b(\d+(?:\.\d+)?)\s*%\s*(?:of\s+(?:the\s+)?(?:number|size|coins|original)|size|groesse|stueckzahl)\b/.exec(low) ??
    /\bat\s+(\d+(?:\.\d+)?)\s*%\s*(?:size)?\b/.exec(low);
  const hasScaleWord =
    /\b(?:half|halb\w*|haelfte|quarter|viertel|third|drittel|double|twice|doppelt\w*|zweifach\w*|triple|dreifach\w*)\b/.test(low) ||
    !!pctSize;
  if (hasScaleWord && (hasRiskSize || dollarSizeMatch || baseSizeMatch)) {
    return stopResult('size', 'Two sizes were given. Keep one.');
  }
  if (/\b(?:half|halb\w*|haelfte)\b/.test(low)) scale = ONE / 2n;
  else if (/\b(?:quarter|viertel)\b/.test(low)) scale = ONE / 4n;
  else if (/\b(?:third|drittel)\b/.test(low)) scale = ONE / 3n;
  else if (/\b(?:double|twice|doppelt\w*|zweifach\w*)\b/.test(low)) scale = 2n * ONE;
  else if (/\b(?:triple|dreifach\w*)\b/.test(low)) scale = 3n * ONE;
  else if (pctSize) {
    const p = parse(pctSize[1]!);
    if (p <= ZERO) return stopResult('size', 'Enter a size above zero.');
    scale = p / 100n;
  }

  // IRON SAFETY INVARIANT: unconditionally check for ANY unconsumed number/price/fraction left over
  // (e.g. "same as yesterday but half at 56", "same as yesterday double size 100") even when a scale word or size override matched!
  let leftover = sizeScan
    .replace(/\d+(?:\.\d+)?%\s*(?:stopp?|sl)\b/g, ' ')
    .replace(/\b(?:stopp?|sl)\b[^%]{0,30}?\d+(?:\.\d+)?\s*%/g, ' ')
    .replace(/\b\d+(?:\.\d+)?r\s*(?:target|tp|take\s+profit)?/g, ' ')
    .replace(/\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d+(?:st|nd|rd|th)?\b/g, ' ')
    .replace(/\b(?:sp500|kr200)\b/g, ' ');
  if (pctSize) leftover = leftover.replace(pctSize[0], ' ');
  if (baseSizeMatch) leftover = leftover.replace(baseSizeMatch[0], ' ');
  if (dollarSizeMatch) leftover = leftover.replace(dollarSizeMatch[0], ' ');
  if (/\d|\b(?:fifth|sixth|seventh|eighth|ninth|tenth|fuenftel|achtel|zehntel)\b/.test(leftover)) {
    if (/\b(?:at|@|bei)\s*\$?\d/.test(leftover)) {
      return stopResult('price', 'Do you want a limit price or a market order?');
    }
    return stopResult('size', 'How big should the repeated trade be?', [
      formatPastChoice(prev, ONE / 2n, look),
      formatPastChoice(prev, ONE, look),
    ]);
  }

  let stopClause = '';
  if (noStop) {
    stopClause = 'no stop';
  } else if (stopPct) {
    stopClause = `stop ${stopPct[1]}%`;
  } else if (stopAbs) {
    stopClause = `stop ${stopAbs[1]}`;
  } else if (prev.stop !== null && prev.entry > ZERO) {
    // Only reuse the historical stop distance when the last stop was strictly on the losing side of entry
    // (never turn a trailed-into-profit or breakeven stop into a fabricated loss stop).
    if (!isLosingSideStop(prev)) {
      return stopResult('stop', 'Yesterday’s stop was moved to entry or profit, so it can’t set a new stop. Where should the stop be?', [
        formatPastChoice(prev, scale, look, '2%'),
        formatPastChoice(prev, scale, look, '3%'),
      ]);
    }
    const mark = look.mark(m.id);
    if (mark === null) return stopResult('market', `No price for ${m.base} yet.`);
    const b = look.best(m.id);
    const start = limitMatch ? parse(limitMatch[1]!) : ((effectiveDir === 1 ? b.ask : b.bid) ?? mark);
    const dist = div(abs(prev.entry - prev.stop), prev.entry);
    const away = effectiveDir === 1 ? -1n : 1n;
    const computedStop = toStep(m, start + away * mul(start, dist));
    stopClause = `stop ${text(computedStop)}`;
  }

  const levClause = explicitLevMatch ? `${explicitLevMatch[1]}x` : '';

  const sideWord = effectiveDir === 1 ? 'long' : 'short';
  const sizeExpr = riskDollarMatch
    ? `${m.id} risk $${riskDollarMatch[1]}`
    : riskPctMatch
      ? `${m.id} risk ${riskPctMatch[1]}`
      : dollarSizeMatch
        ? `${m.id} $${dollarSizeMatch[1]}`
        : baseSizeMatch
          ? `${baseSizeMatch[1]} ${m.id}`
          : `${text(mul(prev.size, scale))} ${m.id}`;

  const canonical = [sideWord, sizeExpr, limitClause, levClause, stopClause, targetClause].filter(Boolean).join(' ');

  return reparse(canonical);
}
