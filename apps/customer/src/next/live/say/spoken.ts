/**
 * Bilingual (English + German + Denglisch) compositional speech compiler, self-correction resolver,
 * context-aware dictation homophone fixer, strict safety veto scanner, and open-vocabulary chatter filter.
 *
 * Design law: NEVER guess a side, a size, a coin, or a price.
 * Every number, every market/asset-slot token, every trade keyword, and every danger/veto token
 * is strictly preserved and audited. Only non-semantic conversational chatter outside trade slots
 * is dropped — so unseen human rambling generalizes without a brittle dictionary whitelist.
 */
import type { Market } from '../../plug';
import { laterIn } from '../../base/command/lines';
import { FOREIGN_WORDS } from '../../base/foreign-money';
import { compileSpokenNumbers } from './numbers-spoken';
import { corrects, eitherIn, restated } from './restate';

export const MARGIN_SIZE = 'Margin and order value differ with leverage. Enter the order value in dollars or use % max on the ticket.';

const FOREIGN_AMOUNT = new RegExp(`(?:[€£¥₹₩]\\s*\\d|\\b\\d+(?:\\.\\d+)?\\s*(?:${FOREIGN_WORDS})\\b)`, 'i');

export interface DictationFix {
  readonly from: string;
  readonly to: string;
}

export type SpokenOutcome =
  | {
      readonly kind: 'ok';
      readonly canonical: string;
      /** Post-correction, post-number, pre-chatter-strip text for portfolio/history phrase matchers. */
      readonly preFillers: string;
      readonly fixes: readonly DictationFix[];
      readonly ownsSpot?: boolean;
      /** The sentence once every correction in it is made. Null: one is left that nobody could read. */
      readonly meant: string | null;
      /** A correction was read as a whole, so what was typed isn't what was meant. */
      readonly turned?: true;
    }
  | {
      readonly kind: 'veto';
      readonly field: 'account' | 'market' | 'size' | 'price' | 'stop';
      readonly words: string;
      readonly next: readonly string[];
      readonly meant: string | null;
    };

/** Multi-word dictation homophones (checked before single-word ones, only when target market exists). */
const PHRASE_HOMOPHONES: readonly (readonly [RegExp, string, string])[] = [
  [/\bbit\s+coins?\b/gi, 'BTC', 'bit coin'],
  [/\bbig\s+coin\b/gi, 'BTC', 'big coin'],
  [/\bchain\s+links?\b/gi, 'LINK', 'chain link'],
  [/\bpolka\s+dots?\b/gi, 'DOT', 'polka dot'],
  [/\buni\s+swaps?\b/gi, 'UNI', 'uni swap'],
  [/\bcard\s+an+o\b/gi, 'ADA', 'card anno'],
  [/\ba\s+vax\b/gi, 'AVAX', 'a vax'],
  [/\bhyper\s+liquid\b/gi, 'HYPE', 'hyper liquid'],
  [/\bdoge\s+coins?\b/gi, 'DOGE', 'doge coin'],
  [/\bdoggy\s+coins?\b/gi, 'DOGE', 'doggy coin'],
  [/\bpepe\s+coins?\b/gi, 'kPEPE', 'pepe coin'],
  [/\bsui\s+coins?\b/gi, 'SUI', 'sui coin'],
  [/\bso\s+lana\b/gi, 'SOL', 'so lana'],
  [/\bsol\s+ana\b/gi, 'SOL', 'sol ana'],
  [/\bsoul\s+ana\b/gi, 'SOL', 'soul ana'],
  [/\bn\s+vidia\b/gi, 'NVDA', 'n vidia'],
  [/\bin\s+vidia\b/gi, 'NVDA', 'in vidia'],
  [/\ben\s+vidia\b/gi, 'NVDA', 'en vidia'],
  [/\bs\s+and\s+p(?:\s+500)?\b/gi, 'SP500', 's and p'],
  [/\bex\s+rp\b/gi, 'XRP', 'ex rp'],
  [/\bb\s+t\s+c\b/gi, 'BTC', 'b t c'],
  [/\be\s+t\s+h\b/gi, 'ETH', 'e t h'],
  [/\bs\s+o\s+l\b/gi, 'SOL', 's o l'],
  [/\bx\s+r\s+p\b/gi, 'XRP', 'x r p'],
  [/\ba\s+d\s+a\b/gi, 'ADA', 'a d a'],
  [/\bd\s+o\s+t\b/gi, 'DOT', 'd o t'],
  [/\bu\s+n\s+i\b/gi, 'UNI', 'u n i'],
  [/\bs\s+u\s+i\b/gi, 'SUI', 's u i'],
  [/\ba\s+v\s+a\s+x\b/gi, 'AVAX', 'a v a x'],
  [/\bl\s+i\s+n\s+k\b/gi, 'LINK', 'l i n k'],
  [/\bd\s+o\s+g\s+e\b/gi, 'DOGE', 'd o g e'],
  [/\bh\s+y\s+p\s+e\b/gi, 'HYPE', 'h y p e'],
  [/\bn\s+v\s+d\s+a\b/gi, 'NVDA', 'n v d a'],
  [/\ba\s+a\s+v\s+e\b/gi, 'AAVE', 'a a v e'],
  [/\bus\s+oil\b/gi, 'CL', 'us oil'],
  [/\bcrude\s+oil\b/gi, 'CL', 'crude oil'],
  [/\bbrent\s+oil\b/gi, 'BRENTOIL', 'brent oil'],
];

/** Single-word dictation homophones (only applied if the raw word is NOT itself a listed market base). */
const WORD_HOMOPHONES: Readonly<Record<string, string>> = {
  sole: 'SOL',
  soul: 'SOL',
  soulana: 'SOL',
  solona: 'SOL',
  solanna: 'SOL',
  etherium: 'ETH',
  aetherium: 'ETH',
  ethereums: 'ETH',
  eeth: 'ETH',
  eath: 'ETH',
  eether: 'ETH',
  bitcoins: 'BTC',
  bitcon: 'BTC',
  btcperp: 'BTC-PERP',
  ethperp: 'ETH-PERP',
  solperp: 'SOL-PERP',
  suey: 'SUI',
  sooey: 'SUI',
  sooy: 'SUI',
  doje: 'DOGE',
  doja: 'DOGE',
  dodge: 'DOGE',
  doggy: 'DOGE',
  cardono: 'ADA',
  cardeno: 'ADA',
  avalanch: 'AVAX',
  avalanche: 'AVAX',
  chainlinks: 'LINK',
  polkadots: 'DOT',
  uniswaps: 'UNI',
  ripples: 'XRP',
  peppy: 'kPEPE',
  silber: 'SILVER',
  rohöl: 'CL',
  rohoel: 'CL',
  öl: 'CL',
  oel: 'CL',
};

/**
 * CLOSED SET of safety-critical danger/veto/order-flag/exclusion words that MUST NEVER
 * be silently dropped as conversational chatter.
 */
const PROTECTED_DANGER_WORDS = new Set([
  // Negation & abort
  'not',
  "isn't",
  'isnt',
  "aren't",
  'arent',
  "wasn't",
  'wasnt',
  "weren't",
  'werent',
  'non',
  'apart',
  'excluding',
  'aside',
  'without',
  "don't",
  'dont',
  "doesn't",
  "didn't",
  'never',
  'nevermind',
  'nicht',
  'nichts',
  'kein',
  'keine',
  'keinen',
  'keiner',
  'keinem',
  'abort',
  'scrap',
  'avoid',
  'avoiding',
  'refrain',
  'refraining',
  'regret',
  'regretting',
  'forbid',
  'prevent',
  'vermeide',
  'vermeiden',
  'bereue',
  'vergiss',
  'abbrechen',
  'skip',
  // Uncertainty / speculation / hesitation / pause / questions
  'maybe',
  'perhaps',
  'might',
  'possibly',
  'dunno',
  'unsure',
  'thinking',
  'tempted',
  'considering',
  'consider',
  'debating',
  'debate',
  'whether',
  'wonder',
  'wondering',
  'unless',
  'until',
  'soon',
  'evening',
  'afternoon',
  'midnight',
  'noon',
  'abend',
  'nachmittag',
  'nachher',
  'sobald',
  'sofern',
  'solange',
  'assuming',
  'provided',
  'suppose',
  'supposing',
  'imagine',
  'hypothetically',
  'hypothetical',
  'vielleicht',
  'eventuell',
  'überlege',
  'ueberlege',
  'überleg',
  'ueberleg',
  'überlegen',
  'ueberlegen',
  'ob',
  'soll',
  'sollte',
  'würdest',
  'wuerdest',
  'könnte',
  'koennte',
  'hold',
  'hang',
  'sec',
  'moment',
  'wrong',
  'minus',
  'negative',
  'negativ',
  // Vague quantities / placeholders / proportions / fraction denominators / time units
  'few',
  'couple',
  'several',
  'bunch',
  'chunk',
  'piece',
  'pieces',
  'handful',
  'dozen',
  'usual',
  'slightly',
  'tad',
  'marginally',
  'partially',
  'partly',
  'partial',
  'part',
  'parts',
  'portion',
  'portions',
  'majority',
  'minority',
  'bulk',
  'fraction',
  'fractions',
  'slice',
  'slices',
  'share',
  'shares',
  'percentage',
  'small',
  'tiny',
  'little',
  'big',
  'large',
  'huge',
  'halfway',
  'remainder',
  'bit',
  'bits',
  'halves',
  'thirds',
  'fourth',
  'fourths',
  'fifth',
  'fifths',
  'sixth',
  'sixths',
  'seventh',
  'sevenths',
  'eighth',
  'eighths',
  'ninth',
  'ninths',
  'tenth',
  'tenths',
  'eleventh',
  'elevenths',
  'twelfth',
  'twelfths',
  'drittel',
  'viertel',
  'fünftel',
  'fuenftel',
  'sechstel',
  'siebtel',
  'achtel',
  'neuntel',
  'zehntel',
  'teil',
  'teile',
  'anteil',
  'mehrheit',
  'bruchteil',
  'klein',
  'kleinen',
  'großen',
  'grossen',
  'meisten',
  'second',
  'seconds',
  'secs',
  'minute',
  'minutes',
  'min',
  'mins',
  'hour',
  'hours',
  'hr',
  'hrs',
  'day',
  'days',
  'week',
  'weeks',
  'month',
  'months',
  'sekunde',
  'sekunden',
  'minuten',
  'stunde',
  'stunden',
  'tag',
  'tage',
  'tagen',
  'woche',
  'wochen',
  'monat',
  'monate',
  'monaten',
  'etwa',
  'rund',
  'knapp',
  'teilweise',
  'paar',
  'etliche',
  'einige',
  'üblich',
  'ueblich',
  'spare',
  // Conditionals & time / algos
  'if',
  'when',
  'once',
  'whenever',
  'unless',
  'until',
  'till',
  'during',
  'following',
  'upon',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'montag',
  'dienstag',
  'mittwoch',
  'donnerstag',
  'freitag',
  'samstag',
  'sonntag',
  'weekend',
  'wochenende',
  'cpi',
  'fomc',
  'nfp',
  'ppi',
  'pce',
  'gdp',
  'earnings',
  'bell',
  'settlement',
  'expiry',
  'expiration',
  'eod',
  'moc',
  'moo',
  'midnight',
  'noon',
  'wenn',
  'falls',
  'sobald',
  'tomorrow',
  'tonight',
  'morgen',
  'übermorgen',
  'später',
  'spaeter',
  'later',
  'twap',
  'vwap',
  'dca',
  'weekly',
  'daily',
  'monthly',
  'trailing',
  'trail',
  'oco',
  'ladder',
  'grid',
  'iceberg',
  'scalp',
  // Unsupported order flags & signal status words
  'post',
  'gtc',
  'alo',
  'tif',
  'fok',
  'ioc',
  'hidden',
  'reduceonly',
  'closed',
  'filled',
  'cancelled',
  'expired',
  // Vague size / price modifiers
  'around',
  'roughly',
  'approx',
  'approximately',
  'ungefähr',
  'ungefaehr',
  'circa',
  'ca',
  'some',
  'most',
  'smaller',
  'bigger',
  'larger',
  'less',
  'more',
  'tighter',
  'wider',
  'closer',
  'looser',
  'kleiner',
  'größer',
  'groesser',
  'enger',
  'weiter',
  'etwas',
  'bisschen',
  'großteil',
  'grossteil',
  'meiste',
  'dip',
  'cheaper',
  'günstiger',
  'guenstiger',
  // Foreign currencies & non-US dollar qualifiers
  'eur',
  'euro',
  'euros',
  'gbp',
  'pound',
  'pounds',
  'sterling',
  'quid',
  'pfund',
  'chf',
  'franc',
  'francs',
  'franken',
  'sfr',
  'swiss',
  'canadian',
  'australian',
  'aussie',
  'singapore',
  'yen',
  'jpy',
  'aud',
  'cad',
  'nzd',
  'sgd',
  'hkd',
  'idr',
  'rupiah',
  'rmb',
  'cny',
  'yuan',
  'inr',
  'rupee',
  'rupees',
  'krw',
  'won',
  'brl',
  'mxn',
  'peso',
  'pesos',
  'baht',
  'thb',
  'ringgit',
  'myr',
  'dirham',
  'dirhams',
  'aed',
  'lira',
  'rand',
  'zar',
  'krone',
  'kroner',
  'kronor',
  'zloty',
  'forint',
  'shekel',
  'shekels',
  'pln',
  'sek',
  'nok',
  'dkk',
  // Exclusion & keep-open words (NEVER drop silently — e.g. "leave ethereum alone and close the rest"!)
  'leave',
  'alone',
  'untouched',
  'keep',
  'rest',
  'other',
  'others',
  'except',
  'besides',
  'außer',
  'ausser',
  // Unresolved self-correction / choice markers
  'or',
  'oder',
  'vs',
  'versus',
  'wait',
  'sorry',
  'meant',
  'scratch',
  'correction',
  'korrektur',
  'warte',
  'nee',
  'nein',
  'stattdessen',
  'no',
  // Asset-class / group filter words (NEVER drop silently on close-all / cancel-all lines!)
  'stock',
  'stocks',
  'equity',
  'equities',
  'crypto',
  'cryptos',
  'alt',
  'alts',
  'altcoin',
  'altcoins',
  'meme',
  'memes',
  'memecoin',
  'memecoins',
  'major',
  'majors',
  'defi',
  'commodity',
  'commodities',
  'metal',
  'metals',
  'index',
  'indices',
  'forex',
  'fx',
  'tech',
  'aktien',
  'krypto',
  // Portfolio / history words that shouldn't silently disappear if unresolved
  'losers',
  'loser',
  'winners',
  'winner',
  'yesterday',
  'gestern',
  'red',
  'green',
  'worst',
  'best',
  'biggest',
  'smallest',
  'sole',
  'double',
  'triple',
  'quadruple',
  'halve',
  'doppelt',
  'verdoppel',
  'verdoppeln',
  'dreifach',
  // Reduce / increase / unsupported action verbs (NEVER drop in prose so "decrease/lighten/unload/lower my btc long by $500" cannot become an open!)
  'decrease',
  'decreasing',
  'decreased',
  'lighten',
  'lightening',
  'unload',
  'unloading',
  'offload',
  'offloading',
  'lower',
  'lowering',
  'shrink',
  'shrinking',
  'shed',
  'shedding',
  'peel',
  'peeling',
  'pare',
  'paring',
  'derisk',
  'de-risk',
  'slash',
  'slashing',
  'shave',
  'shaving',
  'deduct',
  'subtract',
  'increase',
  'increasing',
  'boost',
  'boosting',
  'expand',
  'expanding',
  'accumulate',
  'accumulating',
  'pyramid',
  'pyramiding',
  'hedge',
  'hedging',
  'borrow',
  'borrowing',
  'repay',
  'repaying',
  'stake',
  'staking',
  'unstake',
  'unstaking',
  'bridge',
  'bridging',
  'transfer',
  'transferring',
  'deposit',
  'depositing',
  'claim',
  'claiming',
  'mint',
  'minting',
  'burn',
  'burning',
  'lend',
  'lending',
  'verringern',
  'verringere',
  'reduzieren',
  'reduziere',
  'reduzier',
  'abbauen',
  'senken',
  'senke',
  'verkleinern',
  'verkleinere',
  'abstoßen',
  'abstossen',
  'erhöhen',
  'erhoehen',
  'erhöhe',
  'erhoehe',
  'aufstocken',
  'vergrößern',
  'vergroessern',
]);

/** Common function words / articles / pronouns / prepositions that can legitimately stand between a verb and an asset (NOT unknown coin names!). */
const SAFE_FUNCTION_WORDS = new Set([
  'a',
  'an',
  'the',
  'my',
  'our',
  'your',
  'this',
  'that',
  'these',
  'those',
  'it',
  'its',
  'them',
  'me',
  'us',
  'i',
  'im',
  'ive',
  'id',
  'ill',
  'we',
  'were',
  'weve',
  'you',
  'youre',
  'of',
  'on',
  'in',
  'into',
  'onto',
  'at',
  'to',
  'for',
  'from',
  'with',
  'by',
  'off',
  'out',
  'up',
  'down',
  'over',
  'under',
  'below',
  'above',
  'and',
  'then',
  'so',
  'just',
  'really',
  'like',
  'uh',
  'um',
  'umm',
  'uhh',
  'er',
  'ah',
  'hm',
  'hmm',
  'mm',
  'mhm',
  'oh',
  'please',
  'pls',
  'now',
  'here',
  'there',
  'right',
  'today',
  'position',
  'positions',
  'trade',
  'trades',
  'order',
  'orders',
  'coin',
  'coins',
  'worth',
  'size',
  'amount',
  'notional',
  'value',
  'balance',
  'equity',
  'available',
  'free',
  'funds',
  'account',
  'open',
  'enter',
  'go',
  'going',
  'get',
  'getting',
  'got',
  'put',
  'putting',
  'making',
  'give',
  'take',
  'taking',
  'use',
  'using',
  'let',
  'lets',
  'wanna',
  'want',
  'gonna',
  'need',
  'can',
  'could',
  'would',
  'will',
  'be',
  'am',
  'is',
  'are',
  'was',
  'new',
  'fresh',
  'another',
  'actual',
  'real',
  'entire',
  'whole',
  'full',
  'complete',
  'completely',
  'every',
  'each',
  'single',
  'resting',
  'working',
  'protective',
  'hard',
  // German function words
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'nen',
  'ne',
  'nem',
  'mein',
  'meine',
  'meinen',
  'meiner',
  'meinem',
  'ich',
  'mir',
  'mich',
  'wir',
  'uns',
  'du',
  'es',
  'mal',
  'bitte',
  'jetzt',
  'sofort',
  'gleich',
  'einfach',
  'ganz',
  'ganze',
  'ganzen',
  'gesamt',
  'gesamte',
  'gesamten',
  'komplett',
  'komplette',
  'kompletten',
  'aktuelle',
  'aktuellen',
  'volle',
  'vollen',
  'noch',
  'nochmal',
  'wieder',
  'auf',
  'bei',
  'beim',
  'von',
  'vom',
  'zu',
  'zum',
  'zur',
  'mit',
  'für',
  'fuer',
  'in',
  'im',
  'aus',
  'an',
  'und',
  'aber',
  'da',
  'hier',
  'positionen',
  'offene',
  'offenen',
  'stück',
  'stueck',
  'guthaben',
  'kontowert',
  'konto',
  'freien',
  'frei',
  'maximal',
  'direkt',
  'groß',
  'gross',
  'äh',
  'ähm',
  'aeh',
  'aehm',
  'ey',
  'boah',
  'also',
  'halt',
  'eben',
  'ja',
  'genau',
  'ok',
  'okay',
  'alright',
]);

/** Trade keywords recognized by `reader.ts`. */
const TRADE_KEYWORDS = new Set([
  'long',
  'short',
  'buy',
  'sell',
  'bid',
  'close',
  'exit',
  'out',
  'reduce',
  'trim',
  'take',
  'flip',
  'reverse',
  'cancel',
  'add',
  'stop',
  'sl',
  'target',
  'tp',
  'entry',
  'limit',
  'market',
  'risk',
  'leverage',
  'lev',
  'margin',
  'cross',
  'isolated',
  'half',
  'third',
  'quarter',
  'all',
  'everything',
  'except',
  'but',
  'no',
  'none',
  'without',
  'longs',
  'shorts',
  'withdraw',
  'send',
  'move',
  'set',
  'or',
  'vs',
  'versus',
  'xyz',
  'io',
]);

/** Whether the reader knows this word as talk, or as a part of a trade. */
export const isSaid = (w: string): boolean => SAFE_FUNCTION_WORDS.has(w) || TRADE_KEYWORDS.has(w) || PROTECTED_DANGER_WORDS.has(w);
/** Build lookup set of listed markets (bases, names, ids, full-name -> base map). */
function marketLookup(all: readonly Market[]): {
  exact: Set<string>;
  bases: Set<string>;
  hasSpot: Set<string>;
  hasPerp: Set<string>;
  toBase: Map<string, string>;
  dexes: Set<string>;
} {
  const exact = new Set<string>(),
    bases = new Set<string>(),
    hasSpot = new Set<string>(),
    hasPerp = new Set<string>(),
    toBase = new Map<string, string>(),
    dexes = new Set<string>();
  for (const m of all) {
    const b = m.base.toLowerCase();
    bases.add(b);
    exact.add(b);
    exact.add(m.id.toLowerCase());
    toBase.set(b, m.base);
    if (m.id.includes(':')) dexes.add(m.id.split(':')[0]!.toLowerCase());
    if (m.name) {
      const nl = m.name.toLowerCase();
      exact.add(nl);
      exact.add(nl.replace(/\s+/g, ''));
      toBase.set(nl, m.base);
      toBase.set(nl.replace(/\s+/g, ''), m.base);
    }
    if (m.kind === 'spot' && m.quote === 'USDC') hasSpot.add(b);
    if (m.kind === 'perp') hasPerp.add(b);
  }
  const extraAliases: readonly [string, string][] = [
    ['ether', 'ETH'],
    ['ripple', 'XRP'],
    ['pepe', 'kPEPE'],
    ['nvidia', 'NVDA'],
    ['brent', 'BRENTOIL'],
    ['wti', 'CL'],
    ['crude', 'CL'],
    ['gold', 'GOLD'],
    ['silver', 'SILVER'],
    ['sp500', 'SP500'],
    ['s&p', 'SP500'],
    ['korea', 'KR200'],
  ];
  for (const [alias, base] of extraAliases) {
    exact.add(alias);
    toBase.set(alias, base);
  }
  exact.add('oil');
  return { exact, bases, hasSpot, hasPerp, toBase, dexes };
}

/** Detect whether a string contains any trade action or market reference. */
function hasTradeSignal(clause: string, marketNames: ReadonlySet<string>): boolean {
  if (/\d/.test(clause)) return true;
  if (
    /(?<![a-zäöüß])(?:long\w*|short\w*|buy\w*|sell\w*|close\w*|exit\w*|flatten|flip\w*|reverse\w*|cancel\w*|cover\w*|stop\w*|sl|target\w*|tp|limit|risk\w*|risikier\w*|margin|leverage|lev|hebel|kauf\w*|verkauf\w*|schließ\w*|schliess\w*|stornier\w*|dreh\w*|einstand|breakeven|half|halve|quarter|third|hälfte|haelfte|halb|viertel|everything|all|alles|alle|losers?|winners?|red|green|minus|plus|yesterday|gestern|orders?|weg|wipe)(?![a-zäöüß])/i.test(
      clause,
    )
  )
    return true;
  for (const w of clause.toLowerCase().split(/[^a-z0-9:-]+/)) {
    if (w && w.length >= 2 && marketNames.has(w)) return true;
  }
  return false;
}

/** Strip harmless idiomatic self-talk phrases that contain false-positive danger words ("not gonna lie", "keep some powder dry", "leave the stop where it is"). */
function stripSafeIdiomsAndPreamble(text: string, marketNames: ReadonlySet<string>): string {
  let s = text.replace(/\ball\s+right\b/gi, 'alright');

  const hasExplicitExcept = (str: string): boolean =>
    /\b(?:except|besides|apart\s+from|other\s+than|excluding|aside\s+from|save\s+for|außer|ausser|abgesehen\s+von)\b/i.test(str);
  const hasPartialOrSubset = (str: string): boolean =>
    hasExplicitExcept(str) ||
    /\b(?:half|halve|quarter|third|hälfte|haelfte|halb|viertel|drittel|red|green|losers?|winners?|longs|shorts|biggest|largest|smallest|worst|best)\b|\d+(?:\.\d+)?%|\b\d+(?:\.\d+)?\s+[a-z]{2,}\b/i.test(
      str,
    );

  // 1. Safe discourse idioms that contain "not" / "don't" / "some" / "leave" / "keep" / "yesterday's high" WITHOUT scoping over any trade!
  s = s
    // Split German hyphenated trade compounds ("Bitcoin-Long", "Gold-Short", "Perp-Positionen") without touching market IDs ("BTC-PERP", "BTC-USDC")
    .replace(/\b([a-zäöüß0-9]+)-(long|short|position\w*|stopp?|order\w*)\b/gi, '$1 $2')
    .replace(/\bnot\s+gonna\s+lie\b/gi, ' ')
    .replace(/\b(?:look\s+)?i\s+(?:don'?t|do\s+not)\s+normally\s+do\s+this(?:\s+but)?\b/gi, ' ')
    .replace(
      /\b(?:don'?t|do\s+not)\s+(?:laugh|worry|overthink(?:\s+it)?|judge(?:\s+me)?|ask|care|really\s+care(?:\s+about\s+the\s+thesis)?|mind(?:\s+me)?|lecture(?:\s+me)?)\b/gi,
      ' ',
    )
    .replace(/\bi\s+(?:don'?t|do\s+not)\s+(?:even\s+remember\s+why\s+i\s+put\s+them\s+in|know\s+why\s+i\s+keep\s+\w+)\b/gi, ' ')
    .replace(/\bi(?:'?m|\s+am)\s+not\s+(?:gonna|going\s+to)\s+overthink\s+it\b/gi, ' ')
    .replace(/\bi\s+(?:really\s+)?(?:don'?t|do\s+not)\s+want\s+to\s+babysit(?:\s+(?:this|the)\s+chart(?:\s+from\s+\w+)?|\s+it)?\b/gi, ' ')
    .replace(/\bi\s+(?:can'?t|cannot)\s+(?:watch\s+it\s+bleed(?:\s+again)?|take\s+it\s+anymore)\b/gi, ' ')
    .replace(/\bso\s+i\s+can\s+stop\s+(?:worrying|staring|watching|checking|stressing|babysitting)(?:\s+about\s+it)?\b/gi, ' ')
    .replace(/\bjust\s+keep\s+it\s+simple\b/gi, ' ')
    .replace(/\b(?:that\s+one'?s\s+)?for\s+the\s+long\s+(?:run|term|haul)\b/gi, (m, _off: number, str: string) =>
      /\b(?:buy|kauf\w*)\b/i.test(str) && !/\b(?:close|short|sell|cancel|flip|verkauf\w*|schließ\w*|schliess\w*)\b/i.test(str) ? 'spot' : m,
    )
    .replace(/\bjust\s+to\s+hold\b/gi, (m, _off: number, str: string) =>
      /\b(?:buy|kauf\w*)\b/i.test(str) && !/\b(?:close|short|sell|cancel|flip|verkauf\w*|schließ\w*|schliess\w*)\b/i.test(str) ? 'spot' : m,
    )
    .replace(/\bthe\s+whole\s+(?:bag|lot)\b/gi, 'all')
    .replace(/\bmakes?\s+0\s+sense(?:\s+to\s+me)?\b/gi, ' ')
    .replace(/\b(?:boah\s+)?kein\s+bock\s+mehr(?:\s+auf\s+[^,.]{1,30})?/gi, ' ')
    .replace(/\bdie\s+beiden\s+können\s+(?:einfach\s+)?weiterlaufen\b/gi, (m, _off: number, str: string) =>
      hasExplicitExcept(str) ? ' ' : m,
    )
    .replace(
      /\bdie\s+(?:2|3|zwei|drei|beiden)\s+lass(?:e)?\s+ich\s+(?:noch\s+)?(?:laufen|offen|stehen)\b/gi,
      (m, _off: number, str: string) => (hasExplicitExcept(str) ? ' ' : m),
    )
    .replace(/\bthe\s+rest\s+can\s+run\b/gi, (m, _off: number, str: string) => (hasPartialOrSubset(str) ? ' ' : m))
    .replace(/\ball\s+through\s+[a-z]+(?:\s+[a-z]+)?\b/gi, ' ')
    .replace(/\bdie\s+positionsgröße\s+bleibt\s+so\b/gi, ' ')
    .replace(/\bich\s+halt\s+das\s+nicht\s+mehr\s+aus\b/gi, ' ')
    .replace(/\b(?:ich\s+)?will\s+kein\s+risiko\s+mehr\b/gi, ' ')
    .replace(/\b(?:der\s+)?rest\s+bleibt\s+so\b/gi, (m, _off: number, str: string) => (hasPartialOrSubset(str) ? ' ' : m))
    .replace(/\bnot\s+the\s+other\s+(?:venue|one|exchange)\b/gi, ' ')
    .replace(/\b(?:die\s+)?brauch\s+ich\s+nicht\s+mehr\b/gi, ' ')
    .replace(/\bja\s+(isolated|cross)\s+nicht\s+(?:isolated|cross)\b/gi, '$1')
    .replace(/\bja\s+ich\s+wei(?:ß|ss)\s*,?\s*keine?\s+stopp?\s*,?\s*ist\s+absicht\b/gi, ' ')
    .replace(/\b(?:yeah|yes)\s+no\s+(?=(?:so|basically|i\s+need|i\s+want|let'?s|close|long|short|buy|sell))/gi, ' ')
    .replace(/\bno\s+(?:worries|problem)\b/gi, ' ')
    .replace(/\b(?:i'?ve\s+got\s+to\s+|gotta\s+)?keep\s+some\s+powder\s+dry(?:\s+for\s+(?:later|tomorrow|next\s+week|dips|now))?/gi, ' ')
    // Safe non-trade numeric idioms in conversational commentary (chart timeframes, past-tense narrative clock times, phone battery, crowd counts, price-per-unit talk)
    .replace(/\b\d+\s*(?:hour|hr)s?\s+(?:candle|chart|bar)\b/gi, ' ')
    .replace(
      /\b(?:(?:at|till|until|since)\s+(?:like\s+)?)?\d{1,2}(?::\d\d)?\s*(?:in\s+the\s+(?:morning|afternoon|evening)|o'?clock)\b/gi,
      (match, offset: number, str: string) => {
        const before = str.slice(0, offset);
        const after = str.slice(offset + match.length);
        const orderVerbRe = /\b(?:long|short|buy|sell|bid|close|exit|limit|stop|sl|target|tp|kauf\w*|verkauf\w*|schließ\w*|schliess\w*)\b/i;
        const pastNarrativeRe =
          /\b(?:woke|got\s+up|was\s+up|up\s+till|over\s+till|read|staring|watching|mowing|slept|since|before\s+my\b|call|alarm|flight)\b/i;
        // ONLY strip clock times when they are clear past-tense narration BEFORE any order verb and an order follows later!
        return !orderVerbRe.test(before) && orderVerbRe.test(after) && pastNarrativeRe.test(before + ' ' + after.slice(0, 15))
          ? ' '
          : match;
      },
    )
    .replace(/\b(?:my\s+|the\s+)?(?:phone|battery|laptop|akku)(?:'?s|\s+is)?\s+(?:at|on)\s+(?:like\s+|about\s+)?\d+(?:\.\d+)?%/gi, ' ')
    // Commentary P&L / market-move percentages ("close everything, im down 5%", "close btc im up 5%", "btc is down 4% today, long ...")
    // — NEVER strip conditional/stop clauses ("if it drops 5%", "stop 5% down"), explicit size reductions ("trim btc down by 25%"),
    // or portfolio P&L filters ("everything down 5%, close it", "all my positions down 5% close them")!
    .replace(
      /(?:\b(?:i'?m|im|i\s+am|we'?re|we\s+are|it'?s|its|it\s+is|already|currently|now)\s+)?\b(?:up|down|dropped|fell|rose|pumped|dumped|rallied|crashed|lost|made|gained|off\s+the\s+highs?|from\s+the\s+highs?)\s+(?:by\s+|like\s+|about\s+)?\d+(?:\.\d+)?%(?:\s+(?:today|on\s+the\s+day|so\s+far|already|this\s+week|since\s+[a-z]+))?/gi,
      (match, offset: number, str: string) => {
        const before = str.slice(Math.max(0, offset - 50), offset);
        const sameClause = before.slice(Math.max(before.lastIndexOf(','), before.lastIndexOf('.')) + 1);
        if (/\b(?:if|when|wenn|falls|stopp?|sl|target|tp)\b/i.test(sameClause)) return match;
        const isExplicitSubjectCommentary = /^\s*(?:i'?m|im|i\s+am|we'?re|we\s+are|it'?s|its|it\s+is)\b/i.test(match);
        // Never strip a percentage in the same clause as a closing/reducing verb or a portfolio group noun
        // unless it has an explicit commentary subject ("I'm up 5%", "it's down 5%").
        if (
          !isExplicitSubjectCommentary &&
          /\b(?:cut|trim|reduce|scale|pare|bring|size|knock|shave|chop|close|sell|exit|take|dump|pull|flatten|unwind|liquidate|everything|all|every|each|positions?|positionen|trades?|perps?|ones?|losers?|winners?|longs|shorts|book|alles|alle)\b/i.test(
            sameClause,
          )
        ) {
          return match;
        }
        return ' ';
      },
    )
    .replace(
      /(?:\b(?:ich\s+)?bin\s+|\b(?:es\s+)?ist\s+)?\d+(?:\.\d+)?%\s+(?:im\s+(?:plus|minus|gewinn|verlust)|gefallen|gestiegen)\b/gi,
      (match, offset: number, str: string) => {
        const before = str.slice(Math.max(0, offset - 50), offset);
        const sameClause = before.slice(Math.max(before.lastIndexOf(','), before.lastIndexOf('.')) + 1);
        if (/\b(?:bei|wenn|falls|stopp?|sl)\b/i.test(sameClause)) return match;
        const isExplicitSubject = /^\s*(?:(?:ich\s+)?bin|(?:es\s+)?ist)\b/i.test(match);
        if (
          !isExplicitSubject &&
          /\b(?:schließ\w*|schliess\w*|mach\w*|verkauf\w*|glatt\w*|cut|trim|reduce|close|sell|exit|alles|alle|position\w*|trades?|perps?|longs|shorts|verlierer\w*|gewinner\w*)\b/i.test(
            sameClause,
          )
        ) {
          return match;
        }
        return ' ';
      },
    )
    .replace(
      /\b(?:overvalued|undervalued|overpriced|underpriced|expensive|cheap|rich|trading|sitting|hovering|stuck)\s+at\s+\$?\d+(?:\.\d+)?\b/gi,
      (match, offset: number, str: string) => {
        const before = str.slice(0, offset);
        const after = str.slice(offset + match.length);
        const orderVerbRe = /\b(?:long|short|buy|sell|bid|close|exit|limit|stop|sl|target|tp|kauf\w*|verkauf\w*|schließ\w*|schliess\w*)\b/i;
        // ONLY strip commentary price references when no order verb has started yet AND an order clause follows later!
        return !orderVerbRe.test(before) && orderVerbRe.test(after) ? ' ' : match;
      },
    )
    .replace(/\b(?:and\s+)?it\s+(?:just\s+)?sits?\s+there\s+being\s+(?:red|green)\b/gi, ' ')
    .replace(/\bkeep\s+(?:staring|watching|looking|waiting|checking|going|getting|doing|mixing)\b/gi, ' ')
    .replace(/\b(?:got\s+cold|rang|called|checked|tried)\s+(?:twice|once)\b/gi, ' ')
    .replace(/\b(?:i'?ve\s+)?got\s+(?:about\s+|like\s+)?\d+\s+(?:seconds?|secs?|minutes?|mins?)\b/gi, ' ')
    .replace(/\bslept\s+\d+\s+hours?\b/gi, ' ')
    .replace(/\ba\s+day\s+or\s+2\b/gi, ' ')
    .replace(/\b\d+\s+(?:different\s+)?(?:people|guys|friends|analysts|traders)\b/gi, ' ')
    .replace(/\b\$\d+(?:\.\d+)?\s+a\s+(?:barrel|ounce|oz|share)\b/gi, ' ')
    .replace(/\bairport\s+in\s+(?:like\s+)?\d+\s+minutes?\b/gi, ' ')
    .replace(
      /\bstop\s+(?:it|pulling|barking|yelling|crying|doing\s+that|worrying|staring|watching|checking|stressing|babysitting)\b/gi,
      ' ',
    )
    .replace(/\b(?:i\s+)?keep\s+going\s+back\s+and\s+forth\b/gi, ' ')
    // Leading real-world distraction preamble ("hold on let me mute slack ... okay go long ...", "hang on the dog's barking ... okay um yeah I want to short ..."):
    // ONLY when NO trade verb/number precedes the recovery cue AND a clear trade verb follows!
    .replace(
      /^\s*(?:(?:ugh|uh|um|yo)\s+)?(?:(?:hold\s+on|hang\s+on|one\s+sec|wait\s+a\s+sec|sorry)\b[^0-9]{0,120}?|[^0-9]{0,60}?\b(?:one\s+sec|hold\s+on|hang\s+on)\b[^0-9]{0,60}?)(?:\b(?:okay|ok|alright|right|so|anyway|anyways)\b[\s,]*(?:yeah\s+|sorry\s+|um\s+|uh\s+|look\s+|please\s+)*)+(?=(?:so\s+|just\s+|let'?s\s+|i\s+want\s+to\s+|go\s+|put\s+|set\s+|long|short|buy|sell|close|cancel|flip|those\s+orders))/gi,
      (all) =>
        /\b(?:long|short|buy|sell|close|cancel|flip|stop|limit|risk|if|when|maybe|never|don'?t\s+(?:buy|long|short|sell|close))\b/i.test(
          all,
        )
          ? all
          : '',
    )
    .replace(/\b(?:leave\s+the\s+(?:rest|balance|remainder)\s+running)\b/gi, (m, _off: number, str: string) =>
      hasPartialOrSubset(str) ? ' ' : m,
    )
    .replace(/\bbecause\s+of\s+some\s+meme(?:\s+again)?\b/gi, ' ')
    .replace(/\b(?:we'?re|we\s+are)\s+still\s+(?:below|above)\s+yesterday(?:'?s)?\s+(?:high|low)\b/gi, ' ')
    .replace(
      /\b(?:leave|keep)\s+(?:the\s+|my\s+)?(?:stop|sl|take\s+profit|tp|target)\s+(?:where\s+it\s+is|alone|as\s+is|untouched)\b/gi,
      ' ',
    )
    .replace(/\b(?:stopp?|sl|take\s+profit|tp|target)\s+(?:bleibt(?:\s+(?:so|drin))?|lassen)\b/gi, ' ')
    .replace(/\b(?:above|below|down\s+from|up\s+from)\s+(?:where\s+i\s+get\s+in|the\s+ask|the\s+bid|entry)\b/gi, ' ')
    .replace(
      /\b(?:before\s+i\s+forget|topped\s+out|just\s+vibes|that'?s\s+final|living\s+dangerously|whatever\s+it'?s?\s+called|and\s+if\s+i\s+change\s+my\s+mind\s+i'?ll\s+yell\s+at\s+you\s+later|my\s+bag\s+from\s+\d{4}\s+says\s+hi|maybe\s+this\s+time\s+it'?ll\s+work\s+out|the\s+s\s+thing)\b/gi,
      ' ',
    )
    .replace(
      /\b(?:let\s+it\s+run|mir\s+wird\s+das\s+zu\s+hei(?:ß|ss)|sicher\s+ist\s+sicher|mal\s+sehen\s+was\s+wird|der\s+frosch\s+soll(?:'?s)?\s+richten|ich\s+glaub\s+die\s+drehen\s+gleich|jetzt\s+reicht(?:'?s)?)\b/gi,
      ' ',
    )
    .replace(/\bi\s+already\s+have\s+some\s+but\s+i\s+want\s+more\b/gi, ' ')
    .replace(/\blast\s+time\s+i\s+forgot\b/gi, ' ')
    .replace(/\b(?:leave\s+(?:me\s+)?alone\s+about\s+it|whatever\s+just\s+do\s+it)\b/gi, ' ')
    .replace(
      /\bi(?:'?m|\s+am)\s+(?:just\s+)?(?:tired\s+of\s+looking\s+at\s+it|done\s+with\s+(?:them|it|this)|done\s+bleeding|done\s+for\s+the\s+day)\b/gi,
      ' ',
    )
    .replace(
      /\b(?:that'?s\s+the\s+whole\s+plan|that'?s\s+it|let'?s\s+go|take\s+the\s+money\s+and\s+run|ich\s+muss\s+gleich\s+weg|ja\s+genau\s+so|ganz\s+einfach|in\s+one\s+go|on\s+this\s+chart|on\s+my\s+other\s+screen|the\s+other\s+feed(?:'?s)?\s+lagging)\b/gi,
      ' ',
    )
    .replace(
      /\b(?:all\s+morning|all\s+day|all\s+night|while\s+i'?m\s+driving|before\s+i\s+lose\s+you|for\s+the\s+day|across\s+the\s+board|right\s+here|right\s+now|by\s+notional)\b/gi,
      ' ',
    )
    .replace(/\byeah\s+i\s+know\s*,?\s*i\s+know\b/gi, ' ')
    .replace(/\b(?:same\s+size\s+(?:and\s+)?(?:same\s+)?stop)\b/gi, ' ')
    // "bin noch im Bitcoin Chart, kauf mir ... Ethereum": strip chart-watching preamble ONLY when followed by a DIFFERENT market trade!
    .replace(/\bbin\s+noch\s+im\s+[a-z0-9]+\s+chart\s*,\s*(?=(?:kauf|verkauf|long|short|buy|sell))/gi, '')
    // "sorry, dog's barking, uh, where was I, right, long ..." — leading conversational "sorry" with NO prior trade!
    .replace(
      /^\s*(?:sorry|hang\s+on|hold\s+on)\s*,?\s*(?=[^,]{2,40},\s*(?:uh\s*,?\s*)?(?:where\s+was\s+i\s*,?\s*)?(?:right\s*,?\s*)?(?:long|short|buy|sell|close|cancel|use\s+(?:xyz|io)))/gi,
      '',
    );

  // Only strip redundant "on the other side / the other way" when an explicit flip/reverse verb is already present and NOT on a history/repeat line.
  if (
    /\b(?:flip|reverse)\b/i.test(s) &&
    !/\b(?:yesterday|yesterdays|gestern|same\s+(?:trade\s+|thing\s+)?as|repeat|wie\s+gestern)\b/i.test(s)
  ) {
    s = s.replace(/\bon\s+the\s+other\s+side(?:\s+of\s+(?:that|this)(?:\s+one)?)?\b/gi, ' ').replace(/\bthe\s+other\s+way\b/gi, ' ');
  }

  // 2. Pure narrative preamble extraction (IRON LAW: strict zero-number, zero-filter, zero-portfolio/history, zero-veto, zero-trade-verb preamble;
  //    AND `after` MUST name an explicit market/group — NEVER drop `before` when `after` relies on pronoun "it"/"all of it"/"that one"!)
  const PREAMBLE_VETO =
    /\b(?:if|when|once|whenever|wenn|falls|sobald|maybe|perhaps|might|dunno|not\s+sure|should\s+(?:i|we)|(?:i|we)\s+should|reckon|what\s+if|soll\w*\s+ich|vielleicht|tomorrow|morgen|twap|dca|trailing|don'?t\s+(?:ever\s+)?(?:go\s+)?(?:long|short|buy|sell|close|cancel|flip)|do\s+not\s+(?:ever\s+)?(?:go\s+)?(?:long|short|buy|sell|close|cancel|flip)|never\s+(?:long|short|buy|sell|close)|losers?|winners?|losing|winning|making|bleeding|hurting|profit|loss|pnl|whichever|position|positions|trade|trades|yesterday|gestern|most|least|highest|lowest|top|bottom|red|green|underwater|biggest|smallest|worst|best|longs|shorts|half|quarter|third|leave|keep|alone|untouched|get\s+rid\s+of|close|exit|flatten|cancel|flip|reverse|long|short|buy|sell|risk|stop|sl|target|tp|limit)\b|\d/i;
  const IMPERATIVE_PIVOT =
    /(?:\b(?:so\s+just|so\s+let'?s|so\s+lets|so|right\s+now\s+just|over\s+here|after\s+that\s+pop|this\s+rally\s+feels\s+\w+|um|uh|im\s+gonna|i'?m\s+gonna|anyway|anyways)\s+|,\s*|\.\s+)(?=(?:let'?s\s+(?:go\s+|do\s+)?|lets\s+(?:go\s+|do\s+)?|just\s+|im\s+gonna\s+|i'?m\s+gonna\s+)?(?:long|short|buy|sell|close|cancel|flip|reverse|risk\s+\d|put\s+\d+(?:\.\d+)?%|use\s+(?:xyz|io)\b|it(?:'?s)?\s+(?:us\s+oil|brent\s+oil))\b)/gi;
  for (const pm of s.matchAll(IMPERATIVE_PIVOT)) {
    const idx = pm.index! + pm[0].length;
    const before = s.slice(0, pm.index!).trim();
    const after = s.slice(idx).trim();
    if (before.split(/\s+/).length < 3) continue;
    if (PREAMBLE_VETO.test(before)) continue;
    const afterWithoutAllOfIt = after.replace(/\ball\s+of\s+it\b/gi, ' ');
    const afterWords = afterWithoutAllOfIt.toLowerCase().split(/[^a-z0-9:&-]+/);
    const afterHasMarket =
      /\b(?:everything|red|green|losers?|winners?|all\s+(?:of\s+)?(?:my\s+|the\s+)?(?:open\s+)?(?:positions?|orders?|longs|shorts))\b/i.test(
        afterWithoutAllOfIt,
      ) || afterWords.some((w) => w.length >= 2 && marketNames.has(w) && !/^(?:me|not|move|s)$/.test(w));
    const afterHasSizeOrOp = /\d|\b(?:half|quarter|third|everything|cancel|flip|reverse|stop|entry|breakeven)\b/i.test(afterWithoutAllOfIt);
    if (afterHasMarket && afterHasSizeOrOp) {
      s = after;
      break;
    }
  }

  // 3. Explicit discourse pivots ("anyway", "screw it") when preamble is pure chat
  const pivot = /\b(?:anyway|anyways|whatever|screw it|fine fine|alright listen)\b[,.!\s]*/i.exec(s);
  if (pivot && pivot.index > 0) {
    const after = s.slice(pivot.index + pivot[0].length).trim();
    const before = s.slice(0, pivot.index).trim();
    const dangerousBefore =
      /\b(?:if|when|wenn|falls)\s+[a-z0-9]+\s+(?:hits?|reaches?|breaks?|closes?|drops?\s+to|rises?\s+to|fällt\s+auf)/i.test(before);
    const beforeHasMarket = before
      .toLowerCase()
      .split(/[^a-z0-9:&-]+/)
      .some((w) => w.length >= 2 && marketNames.has(w) && !/^(?:me|not|move|s)$/.test(w));
    const afterHasMarket = after
      .toLowerCase()
      .split(/[^a-z0-9:&-]+/)
      .some((w) => w.length >= 2 && marketNames.has(w) && !/^(?:me|not|move|s)$/.test(w));
    if (after && hasTradeSignal(after, marketNames) && !dangerousBefore && (!beforeHasMarket || afterHasMarket)) {
      s = after;
    }
  }

  s = s.replace(/\b(?:anyway|anyways|whatever)\b/gi, ' ');

  // 4. Drop pure non-trade sentences separated by hard sentence punctuation (. ! —) — NEVER drop any sentence with a protected danger, pause, timing, or abort word!
  const sentences = s
    .split(/(?:\.\.\.|[.!]+(?=\s|$)|—)/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (sentences.length > 1) {
    const hasProtectedDanger = (sent: string): boolean => {
      if (
        /\b(?:don'?t|do\s+not|do\s+nothing|never|never\s*mind|forget|leave|scratch|skip|pass|stand\s+down|hold\s+on|hang\s+on|hold\s+off|hold\s+it|stop\s+that|not\s+yet|noch\s+nicht|nicht|nichts|maybe|perhaps|vielleicht|tomorrow|morgen|later|später|spaeter|wait|warte|should\s+i|what\s+if|dunno|not\s+sure|vergiss|abort|cancel|halt\s+stopp?|weiterlaufen)\b/i.test(
          sent,
        )
      ) {
        return true;
      }
      for (const rawTok of sent.toLowerCase().split(/[^a-zäöüß0-9'’-]+/)) {
        if (!rawTok) continue;
        const clean = rawTok.replace(/^['’]+|['’]+$/g, '');
        const noApos = clean.replace(/['’]/g, '');
        const folded = noApos.replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue');
        if (PROTECTED_DANGER_WORDS.has(clean) || PROTECTED_DANGER_WORDS.has(noApos) || PROTECTED_DANGER_WORDS.has(folded)) {
          return true;
        }
      }
      return false;
    };
    const kept = sentences.filter((sent) => hasTradeSignal(sent, marketNames) || hasProtectedDanger(sent));
    if (kept.length > 0) s = kept.join(', ');
  }

  return s.replace(/\s+/g, ' ').trim();
}

const countAllNumbers = (s: string): number => (s.match(/\$?\d+(?:\.\d+)?(?:%|x|r)?/gi) ?? []).length;

/**
 * Resolve mid-sentence self-corrections and restarts with STRICT ZERO-AMBIGUITY guarantees.
 */
function resolveSelfCorrections(
  input: string,
  lookup: ReturnType<typeof marketLookup>,
): { text: string; abort?: string; ambiguous?: { words: string; next: string[] } } {
  let s = input;

  // 1. Abort markers (EN + DE) — IRON LAW: unconditional abort phrases abort ANYWHERE in the sentence, even with trailing chatter ("forget it, leave it, i'm gonna go eat")!
  const UNCONDITIONAL_ABORT =
    /\b(?:forget\s+(?:it|about\s+it|the\s+whole\s+thing|everything|all\s+of\s+it)|scrap\s+(?:that|it|the\s+whole\s+thing|everything)|drop\s+(?:it|that|the\s+whole\s+thing)|call\s+it\s+off|bin\s+(?:it|that)|toss\s+(?:it|that)|leave\s+it\s+be|don'?t\s+bother|cancel\s+that\s+thought|skip\s+(?:it|that)|pass\s+on\s+(?:that|it)|i'?ll\s+pass|i\s+don'?t\s+think\s+so|keep\s+it\s+open|don'?t\s+do\s+(?:it|anything)|do\s+nothing|leave\s+everything\s+open|stand\s+down|abort|vergiss\s+(?:es|das|den\s+\w+)|doch\s+(?:lieber\s+)?nicht|doch\s+keinen?\s+trade|lass\s+(?:es|mal)(?:\s+(?:lieber|stecken))?|nein\s+doch\s+nicht|nee\s+doch\s+nicht|mach\s+doch\s+nicht|lieber\s+nicht|streich\s+das|abbrechen|halt\s+stopp?|mach\s+gar\s+nichts|gar\s+nichts|nichts\s+machen|lass\s+alles\s+offen|alles\s+offen\s+lassen|auf\s+keinen\s+fall|blo(?:ß|ss)\s+nicht)\b/i;
  if (
    UNCONDITIONAL_ABORT.test(s) ||
    /\b(?:actually\s+)?(?:never\s*mind|forget\s+that|scratch\s+(?:that|it)|cancel\s+that)\s*[.!?]*$/i.test(s) ||
    // "Buy 500 of eth, actually no": whoever ends on "no" took it back.
    /(?:\b(?:actually|wait|oh|ah)[\s,]+|,\s*)(?:no|nope|nah|nein|nee)\s*[.!]*$/i.test(s)
  ) {
    return { text: s, abort: 'Cancelled — nothing was prepared.' };
  }
  // Also catch "never mind / forget that / scratch that" followed only by non-trade chatter (no new trade verb + market after it!)
  const softAbort = /\b(?:never\s*mind|forget\s+that|scratch\s+(?:that|it)(?!\s+(?:stop|target|sl|tp|price|size|entry)))\b/i.exec(s);
  if (softAbort) {
    const afterAbort = s.slice(softAbort.index + softAbort[0].length).trim();
    const restartsTrade =
      /\b(?:long|short|buy|sell|close|exit|flip|cancel|wipe|margin|kauf\w*|verkauf\w*|schließ\w*|schliess\w*)\b/i.test(afterAbort) ||
      /\$\d+|\d+%/.test(afterAbort);
    if (!restartsTrade) {
      return { text: s, abort: 'Cancelled — nothing was prepared.' };
    }
  }

  // 2. Full restart markers & spoken corrections
  const FULL_RESTART =
    /\b(?:scratch\s+that(?!\s+(?:stop|target|sl|tp|price|size|entry))|scratch\s+the\s+limit|forget\s+that|never\s*mind|ignore\s+that|start\s+over|nein\s+warte\s+mach|nee\s+mach\s+lieber|äh\s+nee\s+andersrum|nee\s+andersrum)\b[,;:\s-]*/i;
  const fr = FULL_RESTART.exec(s);
  if (fr) {
    const after = s
      .slice(fr.index + fr[0].length)
      .trim()
      .replace(/^(?:just\s+hit\s+|just\s+|lieber\s+|schieb\s+lieber\s+)/i, (m) => (/schieb/i.test(m) ? 'schieb ' : ''));
    const afterHasVerb =
      /\b(?:long|short|buy|sell|close|exit|flip|cancel|wipe|margin|schieb|add|take|kauf\w*|verkauf\w*|schließ\w*|schliess\w*)\b/i.test(
        after,
      );
    const afterHasMarketOrAll =
      /\b(?:everything|all|every|alles|red|green|losers?|winners?)\b/i.test(after) ||
      after
        .toLowerCase()
        .split(/[^a-z0-9:-]+/)
        .some((w) => lookup.exact.has(w) || w in WORD_HOMOPHONES) ||
      /\b(?:market\s+(?:long|short))\b/i.test(after);
    if (afterHasVerb && afterHasMarketOrAll) {
      s = after;
    }
  }

  // 2a. Explicit side flip inside self-correction ("short doge $300 stop 5%, oh crap, other way round, I want to be long" or "buy 45 AVAX long, shit, other way round, I want to short 45 AVAX...")
  const owr =
    /(?:,\s*|\s+)(?:(?:oh\s+crap|oops|shit|uh|wait)\s*,?\s*)*other\s+way\s+(?:round|around)(?:\s*,?\s*(?:i\s+want\s+to\s+(?:be\s+)?)(long|short)\b)?/i.exec(
      s,
    );
  if (owr) {
    const before = s.slice(0, owr.index).trim();
    const after = s.slice(owr.index + owr[0].length).trim();
    const explicitSide = owr[1]?.toLowerCase();
    // If `after` itself repeats the full trade (e.g. "I want to short 45 AVAX with a 2% stop"), restart from `explicitSide + after`!
    if (
      explicitSide &&
      /\d/.test(after) &&
      after
        .toLowerCase()
        .split(/[^a-z0-9:-]+/)
        .some((w) => lookup.exact.has(w) || w in WORD_HOMOPHONES)
    ) {
      s = `${explicitSide} ${after}`.trim();
    } else if (explicitSide) {
      s = `${before.replace(/\b(?:long|short|buy|sell)\b(?!.*\b(?:long|short|buy|sell)\b)/i, explicitSide)} ${after}`.trim();
    } else if (/\b(?:long|buy)\b/i.test(before)) {
      s = `${before.replace(/\b(?:long|buy)\b(?!.*\b(?:long|buy)\b)/i, 'short')} ${after}`.trim();
    } else if (/\b(?:short|sell)\b/i.test(before)) {
      s = `${before.replace(/\b(?:short|sell)\b(?!.*\b(?:short|sell)\b)/i, 'long')} ${after}`.trim();
    }
  }

  // 2b. Inline clarifications & coin/unit/venue restarts:
  //   - "three hundred of sui, dollars I mean, not coins" -> "$300 sui"
  s = s
    .replace(/\b(\d+(?:\.\d+)?)\s+(?:of\s+)?([a-z0-9-]+)\s*,\s*dollars?\s+i\s+mean\s*,?\s*not\s+coins?\b/gi, '$2 $$$1')
    .replace(/\breal\s+([a-z0-9-]+)\s*,\s*the\s+coin\s*,\s*not\s+the\s+perp\b/gi, '$1 spot')
    // "Long eth, sorry, I keep mixing those up, it's bitcoin I want, ..." -> "Long bitcoin, ..."
    .replace(/,\s*sorry\s*,\s*i\s+keep\s+mixing\s+those\s+up\s*,\s*it(?:'?s)?\s+([a-z0-9-]+)\s+i\s+want\b/gi, ', no wait, $1')
    // "scratch the one, risk 0.75%" -> full restart on risk
    .replace(/,\s*scratch\s+the\s+(?:one|1)\s*,\s*(?=risk\b)/gi, ', scratch_risk ')
    // "trim 37.5% of Avalanche, sorry I'm reading the units column, close 37.5 AVAX out of the long" -> restart at "close 37.5 AVAX..."
    .replace(/,\s*sorry\s+i'?m\s+reading\s+the\s+units\s+column\s*,\s*(?=(?:close|sell)\b)/gi, ', scratch_restart ')
    // "no scratch the limit just hit market long..." -> normalize "no scratch the limit" so FULL_RESTART/MARKER sees it cleanly
    .replace(/\b(?:no\s+)?scratch\s+the\s+limit\b/gi, ', scratch_restart ')
    // "wipe the btc orders, or no, you know what, wipe every order..." -> restart at "wipe every order..."
    .replace(/,\s*(?:or\s+no|nah)\s*,\s*you\s+know\s+what\s*,\s*(?=(?:wipe|cancel|close|long|short|buy|sell)\b)/gi, ', scratch_restart ')
    // "oh wrong tab, change venue to xyz for that order" -> replace io/xyz dex!
    .replace(/,\s*(?:oh\s+)?wrong\s+tab\s*,\s*change\s+venue\s+to\s+(xyz|io)(?:\s+for\s+that\s+order)?/gi, ', change_venue_$1 ')
    // "wait not link, sui, buy 600 dollars of sui..."
    .replace(/,\s*(?:wait\s+)?not\s+([a-z0-9-]+)\s*,\s*([a-z0-9-]+)\s*,\s*(?=(?:buy|long|short|sell|close)\b)/gi, ', scratch_restart ')
    .replace(/,\s*(?:oh\s+)?(?:hang\s+on|hold\s+on)\s*,\s*i\s+said\s+(?:long|short|buy|sell)\s*,\s*i\s+mean\s+/gi, ', scratch_restart ')
    .replace(/,\s*wait\s+i\s+said\s+\w+\s*,\s*i\s+meant\s+[^,]+,\s*(?=\d)/gi, ', scratch_restart ')
    .replace(/,\s*i\s+said\s+(?:longs?|shorts?)\s+didn'?t\s+i\s*,\s*meant\s+(?:longs?|shorts?)[.,\s]+/gi, ', scratch_restart ')
    .replace(/(?:,\s*|\s+)(?:oh\s+)?wait\s+not\s+([a-z0-9-]+)\s+/gi, ', no wait ');

  // Apply venue replacement ("$960 long Nvidia on io, change_venue_xyz, stop 133.80" -> "$960 long Nvidia on xyz, stop 133.80")
  const cv = /,\s*change_venue_(xyz|io)\s*/i.exec(s);
  if (cv) {
    const newDex = cv[1]!.toLowerCase();
    const before = s.slice(0, cv.index).replace(/\b(?:xyz|io)\b/gi, newDex);
    const after = s.slice(cv.index + cv[0].length);
    s = `${before} ${after}`.trim();
  }
  // Apply risk replacement ("size this off 1% risk, scratch_risk risk 0.75% ...")
  const srisk = /,\s*scratch_risk\s+/i.exec(s);
  if (srisk) {
    s = s.slice(srisk.index + srisk[0].length).trim();
  }
  const sr = /,\s*scratch_restart\s+/i.exec(s);
  if (sr) {
    s = s
      .slice(sr.index + sr[0].length)
      .trim()
      .replace(/^(?:just\s+hit\s+|just\s+)/i, '');
  }

  // 3. Targeted mid-sentence slot repairs (up to 6 sequential corrections)
  const MARKER =
    /(?:,\s*|\.\s+|\s+)(?:and\s*,?\s*)?(?:(?:uh+|um+|hmm+|oh|ah)\s*,?\s*)*(?:no\s+wait|no\s*,?\s*(?:hang\s+on|hold\s+on)|no\s+no|no\s+wrong\s+row|wait\s+no(?:\s+thats?\s+dumb)?|wait\s+actually|no\s+actually|nah\s+you\s+know\s+what|give\s+it\s+room|no\s+sorry|no\s+scratch\s+that|actually\s+scratch\s+that|sorry\s*,?\s*(?:i\s+meant|make\s+it|make\s+that)?|i\s+meant|i\s+mean|actually\s+no|actually\s+leave\s+the\s+stop\s+off(?:\s+altogether)?|scratch\s+that\s+(?:stop\s+price|stop|target|sl|tp|price|size)|whoa\s+decimal\s+place|hang\s+on(?=\s*,?\s*(?:make|set|change|move|put|i\s+mean|i\s+meant|that'?s?\s+a\s+bit\s+rich))|wait\s+too\s+spicy|ah\s+hell\s+just|correction|korrektur|nein\s+warte|nee\s+warte|nein\s+mach(?!\s+(?:doch\s+)?(?:nicht|nichts|kein))|nee\s+mach(?!\s+(?:doch\s+)?(?:nicht|nichts|kein))|nee\s+sorry|ach\s+nee|ich\s+meine|ich\s+meinte|nein\s+doch|oder\s+nee|stattdessen|actually|wait|make\s+it|make\s+that|make\s+the\s+(?:order|stop|target|size|sl|tp)|mach\s+daraus|lieber)\b[,;:\s-]*|,\s*(?:(?:uh+|um+|hmm+|oh)\s+)?no\b[,;:\s-]+|\s+no\s+(?=(?:make|set|change|move|put)\s+(?:the\s+|my\s+)?(?:stop|sl|target|tp|limit|size|order)\b)/i;

  for (let step = 0; step < 6; step++) {
    const m = MARKER.exec(s);
    if (!m) break;
    const before = s.slice(0, m.index).trim();
    let afterAll = s.slice(m.index + m[0].length).trim();
    const markerLow = m[0].toLowerCase();

    // Strip non-numeric human self-talk explanation immediately after a correction marker ONLY when followed by an explicit replacement!
    // e.g. "that's way too tight for this volatility give it a 5% stop", "i always mix those two up, aave", "forget doge make it sui", "i read the old lines off the chart stop 1520"
    const explSkip =
      /^(?:(?:that'?s?\s+(?:the\s+wrong\s+way\s+(?:round|around)|way\s+too\s+\w+(?:\s+for\s+[^,.0-9]{1,35})?|a\s+bit\s+rich)|i\s+(?:always\s+mix\s+those\s+(?:two\s+)?up|have\s+got\s+the\s+two\s+tabs\s+mixed\s+up|'?ve\s+got\s+the\s+two\s+tabs\s+mixed\s+up|read\s+the\s+old\s+lines\s+off\s+the\s+chart)|forget\s+[a-z0-9-]+)\s*[,;:\s-]*)+/i.exec(
        afterAll,
      );
    if (explSkip && explSkip[0].length < afterAll.length) {
      afterAll = afterAll.slice(explSkip[0].length).trim();
    }

    if (/leave\s+the\s+stop\s+off/i.test(markerLow)) {
      const replaced = before.replace(
        /\b(?:(?:stop|sl|stopp)\s*(?:loss)?\s*(?:at|to|bei|auf)?\s*\$?\d+(?:\.\d+)?(?:%|\b)|\d+(?:\.\d+)?%\s*(?:stop|sl|stopp)\b)(?!.*\b(?:stop|sl|stopp)\b)/i,
        'no stop',
      );
      s = `${replaced} ${afterAll}`.trim();
      continue;
    }

    if (!before || !afterAll) break;

    const afterRestart = afterAll.replace(/^(?:i\s+meant|i\s+mean|make\s+it|make\s+that|just|only)\s+/i, '').trim();
    if (/^close\s+(?:all\s+of\s+it|the\s+whole\s+thing)\b/i.test(afterRestart) && /(?:\b(?:half|quarter|third)\b|\d+%)/i.test(before)) {
      s =
        before.replace(/(?:\b(?:a\s+)?(?:half|quarter|third)\b|\d+%)\s*(?:of\s+|off\s+)?/i, '') +
        ' ' +
        afterRestart.replace(/^close\s+(?:all\s+of\s+it|the\s+whole\s+thing)\b/i, '');
      s = s.replace(/\s+/g, ' ').trim();
      continue;
    }
    if (
      /^(?:close|sell)\s+(?:a\s+)?(?:half|quarter|third|\d+%)\s+of\s+(?:it|the\s+position)\b/i.test(afterRestart) &&
      /(?:\b(?:half|quarter|third)\b|\d+%)/i.test(before)
    ) {
      const newPart = /(\b(?:half|quarter|third)\b|\d+%)/i.exec(afterRestart)![1]!;
      s = before.replace(/(?:\b(?:a\s+)?(?:half|quarter|third)\b|\d+%)/i, newPart);
      continue;
    }
    if (
      /^(?:long|short|buy|sell|close|exit)\b/i.test(afterRestart) &&
      (/\b(?:all|everything|red|green|losers?|winners?)\b/i.test(afterRestart) ||
        afterRestart
          .toLowerCase()
          .split(/[^a-z0-9:-]+/)
          .some((w) => lookup.exact.has(w) || w in WORD_HOMOPHONES))
    ) {
      const hasNewNumOrGroup = /\d|\b(?:all|everything|red|green|losers?|winners?|half|quarter)\b/i.test(afterRestart);
      if (hasNewNumOrGroup) {
        s = afterRestart;
        continue;
      }
      const scMatch = /^(long|short|buy|sell)\s+([a-z0-9-]+)\b/i.exec(afterRestart);
      if (scMatch && (lookup.exact.has(scMatch[2]!.toLowerCase()) || scMatch[2]!.toLowerCase() in WORD_HOMOPHONES)) {
        const rep = before.replace(/\b(?:long|short|buy|sell)\b(?!.*\b(?:long|short|buy|sell)\b)/i, scMatch[1]!.toLowerCase());
        const bToks = rep.split(/(\s+|[,;])/);
        for (let k = bToks.length - 1; k >= 0; k--) {
          const tk = bToks[k]!.toLowerCase();
          if (
            tk &&
            !/^(?:me|not|move|s|all|and|of|to|for|in|at|on|a|the|my|it|like|bucks|dollars|buy|long|short|sell|close)$/.test(tk) &&
            (lookup.exact.has(tk) || tk in WORD_HOMOPHONES)
          ) {
            bToks[k] = scMatch[2]!;
            break;
          }
        }
        s = `${bToks.join('')} ${afterRestart.slice(scMatch[0].length)}`.replace(/\binstead\b/gi, '').trim();
        continue;
      }
    }

    // Extract replacement span cleanly: NEVER split before the replacement payload itself has appeared!
    const splitRe =
      /(?:,\s*(?:and\s+)?|\.\s+|\s+and\s+|\s+with\s+(?:a\s+)?|\s+mit\s+(?:einem\s+|einer\s+)?|(?<=\S)\s+)(?=(?:get\s+(?:me\s+)?out|pull\s+(?:me\s+)?out|bail\s+(?:me\s+)?out|cut\s+it|(?:put|set|move|place|change|make)\s+(?:my\s+|the\s+|a\s+)?(?:stopp?|sl|target|tp|limit|order|size)|stopp?\b|sl\b|target\b|tp\b|take\s+profit|limit\b|at\s+\d|no\s+stop|ohne\s+stopp?|\d+(?:\.\d+)?\s*(?:%|percent|prozent)\s+stopp?|on\s+a\s+|keep\s+my\s+tp|same\s+(?:size|everything|stop|\$?\d+)|(?:actually\s+)?bump\s+(?:that|it|the\s+size)|go\s+(?:long|short)|make\s+(?:it|that)\s+\$\d|yeah\s+just\s+at\s+market))|,\s*(?=\$\d|\d+x\b)/gi;
    let splitIdx = -1;
    const FRAMING_ONLY =
      /^(?:make|set|change|put|move|keep|leave|give|bump|raise|lower|cut|drop|the|a|an|my|your|to|at|for|with|and|of|on|in|into|no|not|just|only|i|meant|mean|limit|stop|stopp|target|sl|tp|take|profit|price|order|size|that|it|actually|scratch|back|down|up|over|here|\s)+$/i;
    for (const sm of afterAll.matchAll(splitRe)) {
      const idx = sm.index!;
      if (idx <= 0) continue;
      const head = afterAll.slice(0, idx).trim();
      if (FRAMING_ONLY.test(head)) continue;
      if (/\b\d+(?:\.\d+)?%$/i.test(head) && /^\s*stop\b/i.test(afterAll.slice(idx))) continue;
      if (/\blimit(?:\s+order)?$/i.test(head) && /^\s*at\s+\d/i.test(afterAll.slice(idx))) continue;
      splitIdx = idx;
      break;
    }
    const repRaw = (splitIdx > 0 ? afterAll.slice(0, splitIdx) : afterAll).trim();
    const tail =
      splitIdx > 0
        ? afterAll
            .slice(splitIdx)
            .trim()
            .replace(/^(?:and\s+)?(?:actually\s+)?bump\s+(?:that|it|the\s+size)\s+(?:up\s+)?to\s+/i, ', make the size ')
            .replace(/^and\s+(?=move\s+(?:the\s+)?limit\b|take\s+profit\b|go\s+(?:long|short)\b)/i, ', make ')
            .replace(/^and\s+(?=stop\b)/i, ', make ')
        : '';

    // IRON SAFETY LAW: if the correction itself expresses uncertainty or alternatives ("3614 or 40", "maybe 500"), NEVER pick one silently!
    if (/\b(?:or|oder|vs|versus|maybe|either)\b|\?/i.test(repRaw)) {
      return { text: s, ambiguous: { words: 'Which exact value did you mean?', next: [] } };
    }

    const repDedup = repRaw
      .replace(/^(\$?\d+(?:\.\d+)?%?)\s*,\s*\1\b/i, '$1')
      .replace(/^(long|short|buy|sell)\s*,\s*(?:i\s+meant\s+|i\s+mean\s+)?\1\b/i, '$1')
      .replace(/^not\s+([a-z0-9-]+)\s*,\s*(?=[a-z0-9-]+)/i, (all, oldC: string) =>
        new RegExp(`\\b${oldC}\\b`, 'i').test(before) ? '' : all,
      )
      .replace(/(?:,\s*|\s+)not\s+([a-z0-9-]+)$/i, (all, oldC: string) => (new RegExp(`\\b${oldC}\\b`, 'i').test(before) ? '' : all));
    const repClean = repDedup
      .replace(
        /^(?:i\s+meant|i\s+mean|just|give\s+it\s+(?:a\s+)?|make\s+it|make\s+that|make\s+the\s+(?:order|stop|target|size|sl|tp)|change\s+(?:it|the\s+(?:limit\s+price|limit|stop|target|leverage))\s+(?:to|at)|cut\s+the\s+leverage\s+to|drop\s+the\s+leverage\s+to|put\s+a\s+|move\s+(?:it|the\s+(?:take\s+profit|tp|target|stop|sl|limit))\s+(?:(?:up|down)\s+)?(?:to|at)|set\s+(?:the\s+)?(?:sl|stop|tp|target)\s+(?:to|at)|mach\s+(?:daraus|es)|lieber|doch|actually|my|the|a)\s+/i,
        '',
      )
      .replace(/^(?:my|the|a)\s+/i, '')
      .replace(
        /(?:,\s*|\s+)(?:same\s+(?:everything|size(?:\s+and\s+stop)?|stop)|was\s+the\s+one\s+i\s+meant|instead|rather|please|bitte|on\s+it|at\s+all|i\s+want\s+to\s+ride\s+this\s+one)$/i,
        '',
      )
      .trim();

    // If a single-slot replacement contains >1 distinct numbers, NEVER pick the first and drop the second!
    const repNums = repClean.match(/\d+(?:\.\d+)?/g) ?? [];
    if (repNums.length > 1) {
      return { text: s, ambiguous: { words: 'More than one number was given in the correction. Say one exact value.', next: [] } };
    }

    // 3a. Explicit STOP repair ("make the stop 3%", "give it room, 5%", "set the SL to 55.1", "no stop")
    if (
      /\b(?:stop|sl|stopp|give\s+it\s+room)\b/i.test(markerLow) ||
      /\b(?:stop|sl|stopp|entry|breakeven|einstand)\b/i.test(repRaw) ||
      /^(?:no\s+stop|ohne\s+stop|leave\s+the\s+stop\s+off)\b/i.test(repClean)
    ) {
      const isEntry = /\b(?:entry|breakeven|be|einstand)\b/i.test(repClean);
      const isNoStop = /\b(?:no\s+stop|ohne\s+stop|leave\s+the\s+stop\s+off)\b/i.test(repClean);
      const valMatch = /(\d+(?:\.\d+)?(?:%|\b))/.exec(repClean);
      const newStop = isEntry ? 'stop entry' : isNoStop ? 'no stop' : valMatch ? `stop ${valMatch[1]}` : null;
      if (newStop) {
        const replaced = before.replace(
          /(?:\bno\s+stop\b|\bohne\s+stopp?\b|\b(?:stop|sl|stopp)\s*(?:loss)?\s*((?:on\s+\S+\s+)?)?(?:at|to|bei|auf)?\s*\$?\d+(?:\.\d+)?(?:%|\b)|\b\d+(?:\.\d+)?%\s*(?:stop|sl|stopp)\b)(?!.*\b(?:stop|sl|stopp)\b)/i,
          (_, onMarket?: string) => `${onMarket ?? ''}${newStop}`,
        );
        if (replaced !== before) {
          s = `${replaced} ${tail}`.trim();
          continue;
        }
      }
    }

    // 3a2. Explicit LIMIT/ORDER-KIND repair
    if (/\blimit\b/i.test(repRaw)) {
      const limVal = /(?:\bat\s+|\bto\s+|\blimit\s+(?:price\s+)?(?:at\s+|to\s+)?)?\$?(\d+(?:\.\d+)?)\b/.exec(repClean);
      if (limVal) {
        let replaced = before
          .replace(/\bat\s+market\b/gi, `limit ${limVal[1]}`)
          .replace(/\b(?:limit\s+(?:at\s+|to\s+)?|at\s+)\$?\d+(?:\.\d+)?\b(?!.*\b(?:limit|at)\s+\$?\d)/i, `limit ${limVal[1]}`);
        replaced = replaced.replace(/\blimit\s+(long|short|buy|sell)\b/gi, '$1');
        if (replaced !== before) {
          s = `${replaced} ${tail}`.trim();
          continue;
        }
      }
    }

    // 3b. Explicit TARGET repair
    if (/\b(?:target|tp|take\s+profit)\b/i.test(markerLow) || /\b(?:target|tp|take\s+profit)\b/i.test(repRaw)) {
      const valMatch = /(?:target|tp|take\s+profit)?\s*(?:at|to|bei|auf)?\s*\$?(\d+(?:\.\d+)?(?:r|%|(?=\b)))/i.exec(repClean);
      if (valMatch) {
        const replaced = before.replace(
          /\b(?:target|tp|take\s+profit)\s*(?:at|to|bei|auf)?\s*\$?\d+(?:\.\d+)?(?:r|%|\b)(?!.*\b(?:target|tp|take\s+profit)\b)/i,
          `target ${valMatch[1]}`,
        );
        if (replaced !== before) {
          s = `${replaced} ${tail}`.trim();
          continue;
        }
      }
    }

    // 3c. Explicit LEVERAGE (and optional margin mode) repair
    const levRep = /^(\d+)x(?:\s+(isolated|cross))?$/i.exec(repClean);
    if (levRep) {
      const repStr = levRep[2] ? `${levRep[1]}x ${levRep[2]}` : `${levRep[1]}x`;
      let replaced = before.replace(/\b\d+x(?:\s+(?:isolated|cross))?\b(?!.*\b\d+x\b)/i, repStr);
      if (replaced === before && /\b(?:leverage|lev|hebel)\s*(?:to|at|auf)?\s*\d+(?:\s+(?:isolated|cross))?\b/i.test(before)) {
        replaced = before.replace(/\b(?:leverage|lev|hebel)\s*(?:to|at|auf)?\s*\d+(?:\s+(?:isolated|cross))?\b/i, repStr);
      }
      if (replaced !== before) {
        s = `${replaced} ${tail}`.trim();
        continue;
      }
    }

    // 3d. Close share repair ("half", "quarter", "50" replacing "20%" when ONLY 1 number in `before`!)
    const shareRep = /^(half|quarter|third|all|\d+(?:\.\d+)?%)(?:\s+of\b.*)?$/i.exec(repClean);
    if (
      shareRep &&
      /\b(?:close|sell|exit|take|cut|trim|reduce|dump)\b/i.test(before) &&
      /(?:\b(?:half|quarter|third)\b|\d+(?:\.\d+)?%)/i.test(before)
    ) {
      const replaced = before.replace(
        /(?:\b(?:a\s+)?(?:half|quarter|third)\b|\d+(?:\.\d+)?%)(?!.*(?:\b(?:half|quarter|third)\b|\d+(?:\.\d+)?%))/i,
        shareRep[1]!,
      );
      if (replaced !== before) {
        const restAfterShare = repClean.slice(shareRep[1]!.length).trim();
        s = `${replaced}${restAfterShare ? ` ${restAfterShare}` : ''} ${tail}`.trim();
        continue;
      }
    }

    // 3e. Explicit PERCENT repair: ONLY unambiguous when `before` has EXACTLY ONE `%` number!
    const pctRep = /^(\d+(?:\.\d+)?)%$/i.exec(repClean);
    if (pctRep) {
      const allPcts = [...before.matchAll(/\d+(?:\.\d+)?%/g)];
      if (allPcts.length === 1) {
        const hit = allPcts[0]!;
        s = `${before.slice(0, hit.index!)}${pctRep[1]}%${before.slice(hit.index! + hit[0].length)} ${tail}`.trim();
        continue;
      }
      if (allPcts.length > 1) {
        return { text: s, ambiguous: { words: `Which percentage should be ${pctRep[1]}%?`, next: [] } };
      }
    }

    // 3f. Side repair
    const sideRep = /^(?:a\s+)?(long|short|buy|sell)(?:\s+it)?$/i.exec(repClean);
    if (sideRep) {
      const newSide = sideRep[1]!.toLowerCase();
      const replaced = before.replace(/\b(?:long|short|buy|sell)\b(?!.*\b(?:long|short|buy|sell)\b)/i, newSide);
      if (replaced !== before) {
        s = `${replaced} ${tail}`.trim();
        continue;
      }
    }

    // 3g. Coin (or coin + side, e.g. "aave long") repair
    const repWords = repClean.toLowerCase().split(/\s+/).filter(Boolean);
    if (repWords.length >= 1 && repWords.length <= 2 && !/\d/.test(repClean)) {
      const trailingSide = repWords.length === 2 && /^(?:long|short)$/.test(repWords[1]!) ? repWords[1]! : null;
      const candidate = trailingSide ? repWords[0]! : repWords.join(' ');
      const mapped =
        WORD_HOMOPHONES[candidate] ??
        (lookup.exact.has(candidate) ? candidate : lookup.exact.has(candidate.replace(/\s+/g, '')) ? candidate.replace(/\s+/g, '') : null);
      if (mapped) {
        let repBefore = trailingSide
          ? before.replace(/\b(?:long|short|buy|sell)\b(?!.*\b(?:long|short|buy|sell)\b)/i, trailingSide)
          : before;
        const beforeTokens = repBefore.split(/(\s+|[,;])/);
        let replacedIdx = -1;
        for (let k = beforeTokens.length - 1; k >= 0; k--) {
          const tk = beforeTokens[k]!.toLowerCase();
          if (!tk || /^\s+$|^[,;]$/.test(tk)) continue;
          if (/^(?:me|not|move|s|all|and|of|to|for|in|at|on|a|the|my|it|like|bucks|dollars|buy|long|short|sell|close)$/.test(tk)) continue;
          if (lookup.exact.has(tk) || tk in WORD_HOMOPHONES) {
            replacedIdx = k;
            break;
          }
        }
        if (replacedIdx >= 0) {
          beforeTokens[replacedIdx] = mapped;
          s = `${beforeTokens.join('')} ${tail}`.trim();
          continue;
        }
      }
    }

    // 3h. Explicit base-coin size repair
    const baseSizeRep = /^(\d+(?:\.\d+)?)\s+([a-z][a-z0-9-]*)$/i.exec(repClean);
    if (baseSizeRep && (lookup.exact.has(baseSizeRep[2]!.toLowerCase()) || baseSizeRep[2]!.toLowerCase() in WORD_HOMOPHONES)) {
      const rePrev = new RegExp(`\\b\\d+(?:\\.\\d+)?\\s+${baseSizeRep[2]}\\b`, 'i');
      if (rePrev.test(before)) {
        s = `${before.replace(rePrev, `${baseSizeRep[1]} ${baseSizeRep[2]}`)} ${tail}`.trim();
        continue;
      }
    }

    // 3i. Explicit DOLLAR or labeled SIZE/ORDER repair
    const dollarRep = /^\$(\d+(?:\.\d+)?)$/.exec(repClean);
    const labeledSize = /\b(?:size|order)\b/i.test(markerLow) || /\b(?:size|order)\b/i.test(repRaw);
    const bareNumRep = /^(\d+(?:\.\d+)?)$/.exec(repClean);

    if (dollarRep || (labeledSize && bareNumRep)) {
      const newSize = dollarRep ? `$${dollarRep[1]}` : bareNumRep![1]!;
      const euroRe = /\b\d+(?:\.\d+)?\s*(?:euros?|eur|gbp|pounds?|chf)\b/i;
      if (dollarRep && euroRe.test(before)) {
        s = `${before.replace(euroRe, newSize)} ${tail}`.trim();
        continue;
      }
      const allDollars = [...before.matchAll(/\$\d+(?:\.\d+)?/g)];
      if (allDollars.length === 1) {
        const hit = allDollars[0]!;
        const val = newSize.startsWith('$') ? newSize : `$${newSize}`;
        s = `${before.slice(0, hit.index!)}${val}${before.slice(hit.index! + hit[0].length)} ${tail}`.trim();
        continue;
      }
      const sizeHits = [...before.matchAll(/(?<!(?:stop|sl|target|tp|limit|at)\s)(?<!\d)\$?\d+(?:\.\d+)?(?![%xr])/gi)];
      if (sizeHits.length === 1) {
        const hit = sizeHits[0]!;
        const val = newSize.startsWith('$') ? newSize : `$${newSize}`;
        s = `${before.slice(0, hit.index!)}${val}${before.slice(hit.index! + hit[0].length)} ${tail}`.trim();
        continue;
      }
    }

    // 3j. BARE NUMBER repair — IRON RULE: ONLY unambiguous when `before` has EXACTLY ONE number total!
    //     Preserves its unit (`$` or `%`, e.g. "take 20% off solana, nah you know what, 50" -> "50%")!
    if (bareNumRep) {
      const totalNums = countAllNumbers(before);
      if (totalNums === 1) {
        const hit = /\$?\d+(?:\.\d+)?%?/.exec(before)!;
        const keepDollar = hit[0].startsWith('$');
        const keepPct = hit[0].endsWith('%');
        const val = keepDollar ? `$${bareNumRep[1]}` : keepPct ? `${bareNumRep[1]}%` : bareNumRep[1]!;
        s = `${before.slice(0, hit.index!)}${val}${before.slice(hit.index! + hit[0].length)} ${tail}`.trim();
        continue;
      }
      if (totalNums >= 2) {
        const allNums = [...before.matchAll(/\$?\d+(?:\.\d+)?(?:%|x|r)?/gi)];
        const choices = allNums.slice(0, 2).map((hit) => {
          const keepDollar = hit[0].startsWith('$');
          const val = keepDollar ? `$${bareNumRep[1]}` : bareNumRep[1]!;
          return `${before.slice(0, hit.index!)}${val}${before.slice(hit.index! + hit[0].length)}`.trim();
        });
        return {
          text: s,
          ambiguous: {
            words: `Which number should be changed to ${bareNumRep[1]}?`,
            next: [...new Set(choices)],
          },
        };
      }
    }

    break;
  }

  return { text: s };
}

/**
 * Rewrite natural English & German exit / stop / target / order phrases into canonical forms
 * BEFORE running the conditional-entry veto.
 */
function rewriteNaturalClauses(
  input: string,
  owns: boolean,
  lookup: ReturnType<typeof marketLookup>,
): { text: string; wantsSpot: boolean; wantsPerp: boolean; isBuyVerb: boolean } {
  let s = input;
  let wantsSpot = false;
  let wantsPerp = false;

  // Dictation homophones from on-device speech recognition:
  // 1. Leading (optionally after spoken fillers) "by <amount/coin>" -> "buy ..." (never mid-sentence "trim by 25%")
  s = s.replace(
    /^((?:(?:uh+|um+|oh|ah|yeah|so|okay|ok|hey|well|please)[,\s]+)*)by\s+(?=(?:\$?\d|half|a\s+|an\s+|spot\b|btc|eth|sol|link|avax|hype|sui|xrp|doge|ada|aave|near|uni|dot|pepe|bitcoin|ethereum|solana))/i,
    '$1buy ',
  );
  // 2. "stopped <price/pct/entry>" -> "stop ..." (never past-tense "got stopped at 43000" / "was stopped out")
  s = s.replace(
    /(?<!\b(?:got|get|getting|been|was|were|already|just)\s)\bstopped\s+(?=\$?\d+(?:[.,]\d+)?%?|entry\b|breakeven\b|break\s+even\b)/gi,
    'stop ',
  );

  // Detect explicit spot / perp indicators before stripping words
  if (
    (/\b(?:spot|the\s+coin|coin\s+itself|coins)\b/i.test(s) || (owns && /\bbag\b/i.test(s))) &&
    !/\b(?:perps?|perpetual|futures?|long|short|\d+x|leverage|hebel)\b/i.test(s)
  ) {
    wantsSpot = true;
  }
  if (/\b(?:perps?|perpetual|futures?)\b/i.test(s)) {
    wantsPerp = true;
  }
  // If user specifies "<N> coins" on a single named market (e.g. "limit bid on spot HYPE for 8 coins at 63.95"), attach the market base cleanly!
  const coinCountMatch = /\b(\d+(?:\.\d+)?)\s+coins?\b/i.exec(s);
  if (coinCountMatch) {
    const foundBases = new Set<string>();
    for (const w of s.toLowerCase().split(/[^a-z0-9-]+/)) {
      const b = lookup.toBase.get(w);
      if (b && !/^(?:me|not|move|s)$/.test(w)) foundBases.add(b);
    }
    if (foundBases.size === 1) {
      const onlyBase = [...foundBases][0]!;
      s = s.replace(
        /\b(\d+(?:\.\d+)?)\s+coins?\b/gi,
        `$1 ${wantsSpot && lookup.hasSpot.has(onlyBase.toLowerCase()) ? `${onlyBase}-USDC` : onlyBase}`,
      );
    }
  }

  // Rewrite "<coin> perps?" -> "<BASE>-PERP", "<coin> spot/coins" -> "<BASE>-USDC", and "use <dex> for <coin>" -> "<dex>:<BASE>-PERP"!
  s = s.replace(/\buse\s+(xyz|io)\s+(?:for|on)\s+([a-z][a-z0-9]*)\b/gi, (all, dex: string, coin: string) => {
    const base = lookup.toBase.get(coin.toLowerCase());
    return base ? `${dex.toLowerCase()}:${base}-PERP` : all;
  });
  s = s.replace(/\b([a-z][a-z0-9]*)\s+perps?\b/gi, (all, coin: string) => {
    const base = lookup.toBase.get(coin.toLowerCase());
    return base && lookup.hasPerp.has(base.toLowerCase()) ? `${base}-PERP` : all;
  });
  // Run "spot <coin>" BEFORE "<coin> spot|coins" so "of spot bitcoin" matches "spot bitcoin", NEVER "of spot"!
  s = s.replace(/\bspot\s+([a-z][a-z0-9]*)\b/gi, (all, coin: string) => {
    const base = lookup.toBase.get(coin.toLowerCase());
    return base && lookup.hasSpot.has(base.toLowerCase()) ? `${base}-USDC` : all;
  });
  s = s.replace(/\b([a-z][a-z0-9]*)\s+(?:spot|coins)\b/gi, (all, coin: string) => {
    const base = lookup.toBase.get(coin.toLowerCase());
    return base && lookup.hasSpot.has(base.toLowerCase()) ? `${base}-USDC` : all;
  });
  s = s.replace(/\b(?:in\s+(?:my\s+)?)?spot\s+wallet\b/gi, '');

  // 1. Natural stop/target-exit clauses (EN + DE) — side-aware! Adverse move -> `stop`, favourable move -> `target`, unknown side -> leave conditional untouched so safety veto refuses.
  const hasLongCue = /\b(?:long\w*|buy\w*|bid|kauf\w*|scoop\s+up|pick\s+(?:me\s+)?up|grab)\b/i.test(s);
  const hasShortCue = /\b(?:short\w*|sell\w*|verkauf\w*)\b/i.test(s);
  const sideDir: 'long' | 'short' | null = hasLongCue && !hasShortCue ? 'long' : hasShortCue && !hasLongCue ? 'short' : null;
  const exitKindForMove = (move: string, against: boolean): 'stop' | 'target' | null => {
    if (against) return 'stop';
    const m = move.trim().toLowerCase().replace(/\s+/g, ' ');
    const isDown =
      /^(?:drops?|falls?|dumps?|dips?|loses?|lose|goes? down|tanks?|crashes?|sells? off|fällt|faellt|dropped|droppt|sinkt|runtergeht)$/.test(
        m,
      );
    const isUp = /^(?:goes? up|rises?|pumps?|rips?|spikes?|rallies|steigt|hochgeht)$/.test(m);
    if (sideDir === 'long') return isDown ? 'stop' : isUp ? 'target' : null;
    if (sideDir === 'short') return isUp ? 'stop' : isDown ? 'target' : null;
    return null;
  };
  s = s
    .replace(/\bstop-loss\b/gi, 'stop')
    .replace(/\btake-profit\b/gi, 'target')
    // Require `%` on relative-move exit clauses ("drops 3%", NOT bare dollar offset "drops 20" which must NEVER become an absolute stop at $20!)
    .replace(
      /\b(?:and\s+)?(?:just\s+)?(?:get|pull|take|bail|cut|stop)\s*(?:me\s+)?(?:out\s+)?(?:if\s+(?:it|we)\s+|when\s+(?:it|we)\s+)?(drops?|falls?|dumps?|dips?|loses?|lose|goes?\s+down|goes?\s+up|rises?|pumps?|rips?|spikes?|rallies|tanks?|crashes?|sells?\s+off|reverses?|moves?)\s*(?:(?:by|uh+|um+|like)\s+)*(\d+(?:\.\d+)?%)(\s+against(?:\s+me)?)?/gi,
      (all, move: string, val: string, against?: string) => {
        const k = exitKindForMove(move, Boolean(against));
        return k ? `${k} ${val}` : all;
      },
    )
    .replace(
      /\b(?:and\s+)?(?:just\s+)?(?:cut|close)\s+it\s+(?:if\s+(?:it|we)\s+(drops?|falls?|dumps?|dips?|loses?|lose|goes?\s+down|goes?\s+up|rises?|pumps?)\s*(?:by\s+)?(\d+(?:\.\d+)?%)|at\s+(\$?\d+(?:\.\d+)?)(?!\s*(?:%|below|under|above|over|down|up|away)))/gi,
      (all, move: string | undefined, pctVal: string | undefined, absVal: string | undefined) => {
        if (absVal) return `stop ${absVal}`;
        const k = move ? exitKindForMove(move, false) : null;
        return k && pctVal ? `${k} ${pctVal}` : all;
      },
    )
    .replace(
      /\bif\s+(?:it|we)\s+(drops?|falls?|dumps?|dips?|loses?|lose|goes?\s+down|goes?\s+up|rises?|pumps?)\s*(?:by\s+)?(\d+(?:\.\d+)?%)\s*,?\s*(?:just\s+)?(?:get\s+(?:me\s+)?out|pull\s+(?:me\s+)?out|bail|cut\s+it|close\s+it|i\s+want\s+out)/gi,
      (all, move: string, val: string) => {
        const k = exitKindForMove(move, false);
        return k ? `${k} ${val}` : all;
      },
    )
    // "85.42 is where I'm wrong so put the stop there" / "7400 is my stop" / "132.45 on the stop" / "I'm out at 5.30"
    .replace(/\b(\$?\d+(?:\.\d+)?%?)\s+is\s+(?:my\s+stop|where\s+i'?m\s+wrong(?:\s+so\s+put\s+the\s+stop\s+there)?)\b/gi, 'stop $1')
    .replace(/\b(\$?\d+(?:\.\d+)?%?)\s+on\s+the\s+(?:stop|sl)\b/gi, 'stop $1')
    .replace(/\bi(?:'?m|\s+am)\s+out\s+at\s+(\$?\d+(?:\.\d+)?%?)(?!\s*(?:below|under|above|over|down|up|away))\b/gi, 'stop $1')
    .replace(/\b(?:get|pull)\s+(?:me\s+)?out\s+at\s+(\$?\d+(?:\.\d+)?)(?!\s*(?:%|below|under|above|over|down|up|away))\b/gi, 'stop $1')
    // German exit conditionals: side-aware ("wenn's 5% fällt bin ich raus" on long -> stop 5%, on short -> target 5%)
    .replace(
      /\b(?:und\s+)?wenn(?:'?s|\s+es|\s+s)?\s+(?:um\s+)?(\d+(?:\.\d+)?%)\s+(fällt|faellt|dropped|droppt|steigt|sinkt|runtergeht|hochgeht)\s*,?\s*(?:bin\s+ich\s+raus|geh\s+ich\s+raus|will\s+ich\s+raus|raus)/gi,
      (all, val: string, move: string) => {
        const k = exitKindForMove(move, false);
        return k ? `${k} ${val}` : all;
      },
    )
    .replace(/\bbei\s+(\d+(?:\.\d+)?%)\s+minus\s+(?:wieder\s+)?raus\b/gi, 'stop $1')
    .replace(/\bbei\s+\$?(\d+(?:\.\d+)?%?)\s+(?:bin\s+ich\s+(?:weg|raus)|absichern)\b/gi, 'stop $1')
    .replace(/\babsichern\s+(?:bei|auf)\s+\$?(\d+(?:\.\d+)?%?)/gi, 'stop $1')
    .replace(
      /\braus\s+wenn\s+(?:es\s+)?(?:um\s+)?(\d+(?:\.\d+)?%)\s+(fällt|faellt|steigt|sinkt|runtergeht|hochgeht)/gi,
      (all, val: string, move: string) => {
        const k = exitKindForMove(move, false);
        return k ? `${k} ${val}` : all;
      },
    )
    .replace(/\braus\s+bei\s+\$?(\d+(?:\.\d+)?%?)\b/gi, 'stop $1')
    // Remove stop / target ("take/pull/clear/scrap the stop/target off my sol")
    .replace(
      /\b(?:take|pull|remove|kill|clear|scrap)\s+(?:just\s+)?(?:the\s+|my\s+|whatever\s+)?(?:stop(?:\s*loss)?|sl|stopp)\s+(?:off|from|on|is\s+on)\s+(?:my\s+|the\s+)?([a-z0-9:-]+)(?:\s+(?:long|short|position))?\b/gi,
      '$1 no stop',
    )
    .replace(
      /\b(?:take|pull|remove|kill|clear|scrap)\s+(?:just\s+)?(?:the\s+|my\s+|whatever\s+)?(?:target|tp|take\s+profit)(?:\s+(?:is\s+on\s+there|on\s+there))?(?:\s+(?:off|from|on)\s+(?:my\s+|the\s+)?([a-z0-9:-]+)(?:\s+(?:long|short|position))?)?\b/gi,
      (_, c?: string) => (c ? `${c} no target` : 'no target'),
    )
    .replace(
      /\b(?:nimm|mach\w*|hau\w*)\s+(?:bei\s+)?(?:([a-z0-9:-]+)\s+)?(?:den\s+)?(?:take\s+profit|tp|ziel)(?:\s+komplett)?\s+raus\b/gi,
      (_, c?: string) => (c && !/^(?:den|das|die|der)$/i.test(c) ? `${c} no target` : 'no target'),
    )
    .replace(
      /\b(?:nimm|mach\w*|hau\w*)\s+(?:bei\s+)?(?:([a-z0-9:-]+)\s+)?(?:den\s+)?(?:stopp?|sl)(?:\s+komplett)?\s+raus\b/gi,
      (_, c?: string) => (c && !/^(?:den|das|die|der)$/i.test(c) ? `${c} no stop` : 'no stop'),
    )
    // "get a stop under my Chainlink long at 7.3" / "move the stop on my ether short down to 1498.6" / "move the stop on my sol to entry" -> "<coin> stop <price|entry>"
    .replace(
      /\b(?:get|put|set|move|slide|drag|tighten|shift|adjust)\s+(?:a\s+|the\s+|my\s+)?(?:stopp?|sl)\s+(?:under|below|above|over|on|of|for)\s+(?:my\s+|the\s+)?([a-z0-9:-]+)(?:\s+(?:long|short|position))?\s+(?:(?:up|down)\s+)?(?:at|to)\s+(?:(entry|breakeven|break\s*-?\s*even|einstand|einstieg)\b|\$?(\d+(?:\.\d+)?%?))/gi,
      (_, coin: string, be?: string, val?: string) => `${coin} stop ${be ? 'entry' : val}`,
    )
    // "stop 3% below the fill / above entry / unter einstieg" -> "stop 3%" (prevent "entry" from becoming a missing limit entry!)
    .replace(
      /\b((?:stopp?|sl)\s+\d+(?:\.\d+)?%)\s+(?:under|below|above|over|unter|über|ueber|darunter|darüber|down\s+from|up\s+from|away\s+from)\s+(?:the\s+)?(?:entry|fill|einstieg|einstand|market|ask|bid)\b/gi,
      '$1',
    )
    // "stop von btc auf einstand" / "den stop vom rest auf break even"
    .replace(
      /\b(?:stopp?|sl)\s+(?:on|of|for|von|vom|bei|auf)\s+(?:my\s+|the\s+|mein\w*\s+)?(?:rest\s+|([a-z0-9:-]+)(?:\s+(?:long|short|position))?\s+)(?:to|at|auf|bei)\s+(?:einstand|einstieg|break\s*-?\s*even|be|entry)(?:\s*,?\s*(?:break\s*-?\s*even|be|entry))?\b/gi,
      (_, coin?: string) => (coin ? `${coin} stop entry` : 'stop entry'),
    )
    .replace(
      /\b(?:stopp?|sl)\s+(?:auf|bei|to|at)\s+(?:einstand|einstieg|break\s*-?\s*even|be)(?:\s*,?\s*(?:break\s*-?\s*even|be|entry))?\b/gi,
      'stop entry',
    )
    // Only strip trailing direction words ("below", "above", "down", "away") after a PERCENTAGE stop ("stop 3% below"), NEVER after a plain/dollar number ("stop 20 below" = dollar offset!)
    .replace(
      /\b(?:stopp?|sl)\s+(?:goes?\s+(?:at|to)\s+|at\s+|to\s+|bei\s+|auf\s+|is\s+)?(?:uh\s+|um\s+)?(\d+(?:\.\d+)?%)(?:\s+(?:under|below|above|over|down|up|away|drunter|drüber|drueber|darunter|darüber)(?:\s+(?:entry|from\s+the\s+ask|from\s+the\s+bid|the\s+ask|the\s+bid))?\b)?/gi,
      'stop $1',
    )
    .replace(
      /\b(?:stopp?|sl)\s+(?:goes?\s+(?:at|to)\s+|at\s+|to\s+|bei\s+|auf\s+|is\s+)?(?:uh\s+|um\s+)?(\$?\d+(?:\.\d+)?)\b(?!\s*(?:%|under|below|above|over|down|up|away|drunter|drüber|drueber|darunter|darüber)\b)/gi,
      'stop $1',
    )
    .replace(
      /(?<![\d.$])(?<!\b(?:risk|risking|risiko)\s+)\b(\d+(?:\.\d+)?%)\s+(?:(?:protective|hard|downside|upside)\s+)?(?:stop(?:\s*loss)?|stopp|sl)\b(?!\s*(?:at|to|bei|auf|is|goes?)?\s*\$?\d)/gi,
      'stop $1',
    )
    .replace(/(?<![\d.$])\b(\d+(?:\.\d+)?)\s+stop\s+loss\b(?!\s*(?:at|to|bei|auf)?\s*\$?\d)/gi, 'stop $1')
    .replace(/\b(?:get|put|set)\s+(?:a\s+)?(?:stopp?|sl)\s+(?:under|below|above|over)\s+/gi, 'stop ')
    .replace(/\b(?:without\s+(?:a\s+)?stop(?:\s*loss)?|no\s+stop\s+(?:needed|required)|ohne\s+stopp?|keinen?\s+stopp?)\b/gi, 'no stop')
    .replace(
      /\b(?:no\s+(?:take\s+profit|tp|target)(?:\s+for\s+now)?|without\s+(?:a\s+)?(?:take\s+profit|tp|target)|ohne\s+(?:ziel|target|take\s+profit)|keinen?\s+(?:ziel|target|take\s+profit))\b/gi,
      'no target',
    );

  // 2. Natural target clauses (EN + DE) -> canonical `target <X>` (explicit "take profit/tp/ziel" BEFORE generic "bei <N>r"!)
  s = s
    .replace(
      /\b(?:take\s+profit|tp|ziel)\s+(?:bei|on|for|auf)\s+(?:my\s+|the\s+|meinem?\s+)?([a-z0-9:-]+)(?:\s+(?:long|short|position))?\s+(?:(?:up|down)\s+)?(?:at|to|bei|auf)\s+\$?(\d+(?:\.\d+)?(?:r|%|\b))/gi,
      '$1 target $2 ',
    )
    .replace(/\b(?:take\s+profit|tp|ziel)\s*(?:(?:up|down)\s+)?(?:at|to|bei|auf)?\s*\$?(\d+(?:\.\d+)?(?:r|%|\b))/gi, 'target $1 ')
    .replace(
      /\b(?:give(?:\s+me)?|aim\s+for|shoot\s+for|pay(?:\s+me)?\s+at|take(?:\s+the\s+lot\s+off\s+at)?|target\s+of|bei)\s+(\d+(?:\.\d+)?r)\s*(?:on\s+(?:the\s+)?(?:take\s*profit|target|tp)|(?:den\s+)?gewinn\s+mitnehmen|kasse\s+machen)?\b/gi,
      'target $1 ',
    )
    .replace(/\b(?:kasse\s+machen|gewinn\s+mitnehmen|gewinnmitnahme)\s+(?:bei|at)\s+\$?(\d+(?:\.\d+)?(?:r|%|\b))/gi, 'target $1 ')
    .replace(/\bbei\s+\$?(\d+(?:\.\d+)?)\s+glattstellen\b/gi, 'target $1 ')
    .replace(/\bcover\s+at\s+\$?(\d+(?:\.\d+)?)\b/gi, (all, p: string) => (/\bshort\b/i.test(s) ? `target ${p}` : all));

  // 3. Natural limit, cancel, flip, close, margin, leverage, & German verb translations
  s = s
    // Cancel orders (EN + DE)
    .replace(
      /\b(?:cancel|clear|pull|wipe|lösch\w*|loesch\w*|stornier\w*)\s+(?:(?:bitte|mal)\s+)*(?:all|every|alle|sämtliche|saemtliche)\s+(?:(?:my|the|open|resting|working|pending|active|offenen?)\s+)*([a-z0-9:-]+)\s+(?:orders?|aufträge|auftraege)\b/gi,
      'cancel $1',
    )
    .replace(
      /\b(?:cancel|clear|pull|wipe|lösch\w*|loesch\w*|stornier\w*)\s+(?:(?:bitte|mal)\s+)*(?:all|every|alle|sämtliche|saemtliche)\s+(?:(?:my|the|open|resting|working|pending|active|offenen?)\s+)*(?:orders?|aufträge|auftraege)\s+(?:on|for|in|auf|bei)\s+(?:dem\s+|den\s+|der\s+)?([a-z0-9:-]+)\b/gi,
      'cancel $1',
    )
    .replace(/\bthose\s+orders\b[^,.]{0,45}?\bon\s+([a-z0-9:-]+)\b[^,.]{0,30}?\bcancel\s+all(?:\s+of\s+them)?\b/gi, 'cancel $1')
    .replace(
      /\b(?:alle|sämtliche|saemtliche)\s+(?:(?:meine|offenen?)\s+)*(?:orders?|aufträge|auftraege)\s+(?:auf|bei|in)\s+(?:dem\s+)?([a-z0-9:-]+)\s+(?:rausnehmen|löschen|loeschen|stornieren|weg)\b/gi,
      'cancel $1',
    )
    .replace(/\b(?:pull|clear|wipe)\s+(?:all|every)\s+(?:(?:my|the|open|resting|working)\s+)*orders?\b/gi, 'cancel all')
    .replace(/\bwipe\s+(?:the\s+|my\s+)?([a-z0-9:-]+)\s+orders?\b/gi, 'cancel $1')
    .replace(/\bmach\w*\s+(?:bitte\s+)?(?:alle\s+(?:meine\s+|offenen\s+)?)(?:orders?|aufträge|auftraege)\s+weg\b/gi, 'cancel all')
    // Margin add / take (EN + DE)
    .replace(
      /\b(?:pull|take|release|withdraw|nimm|zieh\w*)\s+(?:(?:mir|mal)\s+)*(\$?\d+(?:\.\d+)?)\s+(?:(?:of|in|von\s+der)\s+)?margin\s+(?:out\s+of|from|aus|vom)\s+(?:my\s+|that\s+|the\s+|meinem\s+)?([a-z0-9:-]+)(?:\s+(?:long|short|trade|position))?(?:\s+(?:raus|ab))?\b/gi,
      'take $1 margin out of $2',
    )
    .replace(
      /\btop\s+up\s+(?:the\s+|my\s+)?margin\s+(?:on|for|in)\s+(?:my\s+|the\s+)?([a-z0-9:-]+)(?:\s+(?:long|short|trade|position))?\s+(?:by|with)\s+(\$?\d+(?:\.\d+)?)\b/gi,
      'add $2 margin to $1',
    )
    .replace(/\btop\s+up\s+(?:the\s+|my\s+)?([a-z0-9:-]+)\s+margin\s+(?:by|with)\s+(\$?\d+(?:\.\d+)?)\b/gi, 'add $2 margin to $1')
    .replace(
      /\b(?:add|pack|schieb)\s+(?:(?:mal|another)\s+)*(?:beim?\s+([a-z0-9:-]+)(?:\s+(?:long|short))?\s+(?:noch\s+)?)?(\$?\d+(?:\.\d+)?)\s+(?:(?:of|in|als)\s+)?margin(?:\s+(?:to|into|in|onto|on)\s+(?:my\s+|that\s+|the\s+|meinen?\s+)?([a-z0-9:-]+)(?:\s+(?:long|short|trade|position))?)?(?:\s+(?:dazu|rein))?\b/gi,
      (_, c1?: string, amt?: string, c2?: string) => `add ${amt} margin to ${c1 ?? c2 ?? ''}`,
    )
    .replace(/\badd\s+(?:another\s+)?(\$?\d+(?:\.\d+)?)\s+to\s+(?:its|the|my)\s+margin\b/gi, 'add $1 margin')
    // Leverage & margin mode (EN + DE)
    .replace(/\bisoliert\b/gi, 'isolated')
    .replace(
      /\b(?:switch|stell\w*|mach\w*)\s+(?:mir\s+)?(?:den\s+|mal\s+)?hebel\s+(?:bei|auf|für|fuer)\s+(?:meine\s+|den\s+|die\s+)?([a-z0-9:-]+)(?:\s+position)?\s+(?:auf\s+)?(\d+)x?\b/gi,
      '$1 $2x',
    )
    .replace(
      /\b(?:den\s+)?hebel\s+(?:bei|auf|für|fuer)\s+(?:meine\s+|den\s+|die\s+)?([a-z0-9:-]+)(?:\s+position)?\s+(?:auf\s+)?(\d+)x?\b/gi,
      '$1 $2x',
    )
    .replace(/\b(?:switch|set|bring)\s+([a-z0-9:-]+)\s+(?:leverage\s+)?(?:down\s+|up\s+)?(?:to\s+)?(\d+x)\b/gi, '$1 $2')
    .replace(/\bhebel\b/gi, 'leverage')
    // Flip (EN + DE)
    .replace(
      /\bswitch\s+(?:my\s+|the\s+)?([a-z0-9:-]+)(?:\s+position)?\s+(?:straight\s+)?from\s+(?:long\s+to\s+short|short\s+to\s+long)(?:,?\s*flip(?:\s+it)?)?/gi,
      'flip $1',
    )
    .replace(/\b(?:reverse|flip)\s+(?:my\s+|the\s+)?([a-z0-9:-]+)\s+(?:long|short)\b/gi, 'flip $1')
    .replace(
      /\bdreh\w*\s+(?:(?:mir|mal)\s+)*(?:meinen?\s+|den\s+)?([a-z0-9:-]+)(?:\s+(?:long|short))?(?:\s+(?:jetzt|bitte|einmal|komplett))*\s*(?:um(?:\s+auf\s+(?:long|short))?|auf\s+(?:long|short))\b/gi,
      'flip $1',
    )
    .replace(/\b(?:bei|auf)\s+([a-z0-9:-]+)\b[^,.]{0,30}?\bdreh\w*\b[^,.]{0,30}?\bum(?:\s+auf\s+(?:long|short))?\b/gi, 'flip $1')
    .replace(/\b(?:umdrehen|flippen)\b/gi, 'flip')
    // German partial exits: "von den 200 LINK im Long verkauf mir mal 65 Stück direkt aus der Position", "nimm beim avax mal die hälfte vom tisch"
    .replace(
      /\bvon\s+den\s+\d+(?:\.\d+)?\s+([a-z0-9:-]+)\s+im\s+(long|short)\s+verkauf\w*\s+(?:mir\s+)?(?:mal\s+)?(\d+(?:\.\d+)?)\s*(?:stück|stueck)?\s*(?:direkt\s+)?(?:aus\s+der\s+position)?/gi,
      'close $3 $1 $2',
    )
    .replace(
      /\bnimm\s+beim?\s+([a-z0-9:-]+)\s+(?:mal\s+)?(die\s+hälfte|hälfte|haelfte|half|quarter|ein\s+viertel|\d+%)\s+vom\s+tisch\b/gi,
      'close $2 $1',
    )
    .replace(
      /\bdeck\w*\s+(?:mal\s+)?(\d+(?:\.\d+)?\s+[a-z0-9:-]+)\s+(?:von\s+(?:meinem\s+)?(long|short)\s+)?ein\b/gi,
      (_, sz: string, side?: string) => `close ${sz}${side ? ` ${side}` : ''}`,
    )
    .replace(/\b(?:zum\s+verkauf(?:\s+rein)?)\b/gi, 'close')
    // Limit order phrasing — NEVER let leading "limit" steal the coin size when an explicit "at <price>" follows!
    .replace(/\blimit\s+(?:(?:order|in)\s+to\s+(?:go\s+)?)?(long|short|buy|sell|bid|close)\b(?=.*\bat\s+\$?\d)/gi, '$1')
    .replace(/\bpeel\s+(\d+(?:\.\d+)?%?\s+[a-z][a-z0-9-]*)\s+(?:off|from)\s+(?:my\s+|the\s+)?(?:perp\s+)?(long|short)\b/gi, 'close $1 $2')
    .replace(/\blimitorder\b(?=.*\b(?:long|short)\s+zu\s+\$?\d)/gi, '')
    .replace(/\blimitorder\b/gi, 'limit')
    .replace(/\b(long|short)\s+zu\s+(\$?\d+(?:\.\d+)?)\b/gi, '$1 limit $2')
    .replace(
      /\bput\s+a\s+limit\s+close\s+(?:for\s+|on\s+)?(\d+(?:\.\d+)?\s+[a-z0-9:-]+)\s+at\s+(\$?\d+(?:\.\d+)?)\b/gi,
      'close $1 limit $2',
    )
    .replace(/\b(at\s+\$?\d+(?:\.\d+)?)\s*(?:,?\s*limit(?:\s+order)?|\s+on\s+a\s+limit)\b/gi, '$1')
    .replace(
      /\blimit\s+(long|short|buy|sell)\s+(?:in\s+)?([a-z0-9:-]+)\s+(?:reinlegen\s+)?(?:at|bei)\s+(\$?\d+(?:\.\d+)?)/gi,
      '$1 $2 limit $3',
    )
    .replace(/\b(?:park\s+a\s+limit\s+to\s+cover|limit\s+to\s+cover)\b/gi, 'close limit')
    .replace(/\b(?:with\s+a\s+)?limit\s+(?:sell|buy|order)\s+(?:at\s+)?\$?(\d+(?:\.\d+)?)\b/gi, 'limit $1')
    .replace(/\bleave\s+(?:a\s+)?limit(?:\s+order)?\s+at\s+\$?(\d+(?:\.\d+)?)\b/gi, 'limit $1')
    .replace(/\bput\s+a\s+limit\s+close\s+(?:for\s+)?/gi, 'close limit ')
    .replace(/\bbuy\s+to\s+cover\b/gi, 'close')
    .replace(/\bsell\s+short\b/gi, 'short')
    .replace(/\blonging\b/gi, 'long')
    .replace(/\bshorting\b/gi, 'short')
    .replace(/\brisking\b/gi, 'risk')
    .replace(/\bbut\s+(?:keep|leave|spare)\b/gi, 'except')
    .replace(/\b(?:scoop\s+up|pick\s+(?:me\s+)?up|grab)\b/gi, 'buy')
    .replace(/\bprotect\s+it\s+(\d+(?:\.\d+)?%?)(?:\s+(?:below|under|above|over))?\b/gi, 'stop $1')
    .replace(/\bleave\s+an?\s+offer\s+to\s+short\b/gi, 'short')
    .replace(/\bleave\s+a\s+bid\b/gi, 'long')
    .replace(/\bto\s+the\s+(long|short)\s+side\b/gi, '$1')
    .replace(/\b(?:put|get)\s+me\s+(long|short)\b/gi, '$1')
    .replace(/\b(?:go|going)\s+(long|short)\b/gi, '$1')
    .replace(/\bmach\w*\s+(?:mal\s+)?(?:nen\s+|einen\s+)?([a-z0-9:-]+)\s+(long|short)\b(?:\s+auf)?/gi, '$2 $1')
    .replace(/\b(?:geh\w*)\s+(.+?)\s+(long|short)\b/gi, '$2 $1')
    .replace(/\b(?:geh\w*)\s+(long|short)\b/gi, '$1')
    .replace(/(?<![a-zäöüß])(?:shorten|shorte)(?![a-zäöüß])/gi, 'short')
    .replace(/(?<![a-zäöüß])(?:longen|longe)(?![a-zäöüß])/gi, 'long')
    .replace(/(?<![a-zäöüß])(?:kauf\w*)(?![a-zäöüß])/gi, 'buy')
    .replace(/(?<![a-zäöüß])(?:verkauf\w*)(?![a-zäöüß])/gi, 'sell')
    .replace(/(?<![a-zäöüß])(?:schließ\w*|schliess\w*|dicht\s*machen|zumachen|glattstell\w*|closen)(?![a-zäöüß])/gi, 'close')
    .replace(/\bmach\s+(?:mal\s+)?(.+?)\s+(?:zu|dicht)\b/gi, 'close $1')
    .replace(
      /\bnimm\s+(?:mir\s+)?(?:bitte\s+)?(die\s+hälfte|hälfte|haelfte|half|quarter|ein\s+viertel|\d+%)\s+(?:von\s+(?:der\s+|meiner\s+)?)?([a-z0-9:-]+)(?:\s+position)?\s+raus\b/gi,
      'close $1 $2',
    )
    .replace(/\braus\s+aus\b/gi, 'close')
    .replace(/(?<![a-zäöüß])(?:stornier\w*|lösch\w*|loesch\w*|streich\w*|nuke)(?![a-zäöüß])/gi, 'cancel')
    .replace(/\bkill\s+(?:all\s+(?:my\s+)?)?(?:orders?)\b/gi, 'cancel all')
    .replace(/(?<![a-zäöüß])(?:aufträge|auftraege|auftrag)(?![a-zäöüß])/gi, 'orders')
    .replace(/(?<![a-zäöüß])(?:risikier\w*|riskier\w*|risiko)(?![a-zäöüß])/gi, 'risk')
    .replace(/(?<![a-zäöüß])(?:außer|ausser)(?![a-zäöüß])/gi, 'except')
    .replace(/\b(?:apart\s+from|other\s+than|excluding|aside\s+from|save\s+for|abgesehen\s+von)\b/gi, 'except')
    .replace(/\b(?:einstand|einstieg|break\s*-?\s*even)\b/gi, 'entry')
    .replace(/(?<![a-zäöüß])(?:die\s+)?(?:hälfte|haelfte|halb)(?![a-zäöüß])/gi, 'half')
    .replace(/(?<![a-zäöüß])(?:ein\s+)?viertel(?![a-zäöüß])/gi, 'quarter')
    .replace(/(?<![a-zäöüß])(?:ein\s+)?drittel(?![a-zäöüß])/gi, 'third')
    .replace(/(?<![a-zäöüß])(?:alles|alle|allem|sämtliche|sämtlichen|saemtliche|saemtlichen)(?![a-zäöüß])/gi, 'all')
    .replace(/\b(?:flatten|dump|cut|chop|liquidate|unwind)\b/gi, 'close')
    .replace(/\bhalve\b/gi, 'close half')
    .replace(/\bcover\s+(?:all\s+(?:of\s+)?|every\s+)(?:my\s+)?shorts?\b/gi, 'close all shorts')
    .replace(/\bcover\s+(\d+(?:\.\d+)?%)\s+(?:of\s+)?(?:the\s+|my\s+)?([a-z0-9:-]+)(?:\s+short)?\b/gi, 'close $1 $2 short')
    .replace(/\bcover\s+(?:my\s+)?(entire\s+\S+\s+short|\S+\s+short)\b/gi, 'close $1')
    .replace(/\b(?:slide|drag|tighten|pull|shift|adjust)\s+(?=(?:the\s+|my\s+)?(?:stop|sl|target|tp|take\s+profit))/gi, 'move ')
    .replace(/\bsell\s+(\d+(?:\.\d+)?\s+[a-z][a-z0-9-]*)\s+out\s+of\s+(?:my\s+|the\s+)?(long|short)\b/gi, 'close $1 $2')
    .replace(/\btake\s+(?:off\s+)?(\d+(?:\.\d+)?%?\s+[a-z][a-z0-9-]*)\s+(?:off|from)\s+(?:my\s+|the\s+)?(long|short)\b/gi, 'close $1 $2')
    .replace(/\btake\s+off\s+(\d+(?:\.\d+)?%?\s+[a-z][a-z0-9-]*)\b/gi, 'close $1')
    .replace(/\b(?:pick\s+(?:me\s+)?up|grab)\b/gi, 'buy')
    .replace(
      /\b(half|quarter|third)\s+(?:of\s+)?(?:my\s+|the\s+)?(?:free|available)\s+(?:margin|balance|cash|money|funds|guthaben)\b/gi,
      (_, p: string) => (p.toLowerCase() === 'half' ? '50%' : p.toLowerCase() === 'quarter' ? '25%' : '33.33%'),
    )
    .replace(
      /\b(\d+(?:\.\d+)?%)\s+(?:of\s+|von\s+)?(?:dem\s+was\s+frei\s+ist|(?:what\s+i'?ve\s+got\s+|my\s+|the\s+|meinem\s+)?(?:free|available|freien)\s*(?:balance|margin|cash|money|funds|guthaben)?)\b/gi,
      '$1',
    )
    // "0.125% of equity is my risk on the ether short" -> "risk 0.125% short ether"
    .replace(/\b(\d+(?:\.\d+)?%)\s+(?:of\s+)?(?:my\s+|the\s+)?(?:account\s+)?(?:equity|account)\s+is\s+(?:my\s+)?risk\b/gi, 'risk $1')
    .replace(/\b(risk\s+\d+(?:\.\d+)?%)\s+(?:of\s+|vom\s+)?(?:my\s+|the\s+)?(?:account\s+)?(?:equity|account|kontowert|konto)\b/gi, '$1')
    .replace(/\b(\d+(?:\.\d+)?%)\s+(?:vom\s+|of\s+)?(?:kontowert|konto|equity|account)\s+risk\b/gi, 'risk $1')
    // 8. "add 0.1 btc long" -> put `long`/`short` BEFORE size+coin so `reader.ts` never misreads it as `protect`!
    .replace(/\badd\s+(\$?\d+(?:\.\d+)?\s+[a-z0-9:-]+)\s+(long|short)\b/gi, '$2 $1')
    .replace(/\ball\s+of\s+it\b/gi, '')
    .replace(/\b(?:with\s+)?(?:a\s+|my\s+|the\s+)?stop\s+at\s+/gi, 'stop ');

  // Only strip bare "perp/futures/spot/coins" modifiers when a named listed market is present (and never strip "spot"/"coins" on group closes like "close all my coins" / "close all spot"!).
  const nonExceptPart = s.replace(/\b(?:except|but|besides|apart\s+from|other\s+than|excluding|außer|ausser)\b.*$/i, '');
  const hasNamedMarket = nonExceptPart
    .toLowerCase()
    .split(/[^a-z0-9:-]+/)
    .some((w) => w.length >= 2 && lookup.exact.has(w) && !/^(?:me|not|move|s)$/.test(w));
  const hasGroup = /\b(?:all|everything|book|positions?|longs|shorts)\b/i.test(s);
  if (hasNamedMarket) {
    s = s.replace(/(?<!-)\b(?:perps?|perpetual|futures?|spot|coins)\b/gi, '');
  } else if (hasGroup) {
    s = s.replace(/(?<!-)\b(?:perps?|perpetual|futures?)\b/gi, '');
  }

  // Put `long`/`short` BEFORE the coin when written as "<coin> long/short <size>"
  s = s.replace(/\b([a-z0-9:-]+)\s+(long|short)\s+(?=(?:für\s+|fuer\s+|for\s+)?(?:\$\d|\d+(?:\.\d+)?%|\d+x|risk\b))/gi, '$2 $1 ');

  // Prevent "<N> of <COIN>" or "<N> on a <COIN>" from collapsing into base-coin "<N> <COIN>" (NEVER match decimal fraction after "."!)
  s = s.replace(/(?<![\d.$])\b(\d+(?:\.\d+)?)\s+(?:of|on(?:\s+a|\s+an)?)\s+([a-z][a-z0-9:-]*)\b/gi, (all, n: string, coin: string) => {
    const low = coin.toLowerCase();
    return lookup.exact.has(low) || lookup.toBase.has(low) ? `${coin} ${n}` : all;
  });

  const isBuyVerb = /\b(?:buy|buying)\b/i.test(s) && !/\b(?:long|short|sell|close|flip|cancel)\b/i.test(s);
  if (owns && isBuyVerb && !wantsPerp && !/\b(?:stop|sl|target|tp|\d+x|leverage|lev|risk)\b/i.test(s)) {
    wantsSpot = true;
  }

  return { text: s.replace(/\s+/g, ' ').trim(), wantsSpot, wantsPerp, isBuyVerb };
}

/** Protect ordinary English pronouns/words ("me", "not", "move", "s") from accidentally matching crypto tickers. */
function stripPronounMeAndContractions(input: string): string {
  return input
    .replace(
      /\b(buy|get|put|give|sell|show|tell|let|do|for|to|at|with|help|make|making|pay|pull|take|cut|stop|pick|remind|ping|notify|wake|reverse|flip|leave|costing|losing|hurting|earning|lecture|leave\s+a\s+bid\s+for|hi)\s+me\b/gi,
      (all, pre: string) => (all.endsWith(' ME') && input !== input.toUpperCase() ? all : pre),
    )
    .replace(/\bme\s+again\b/gi, '')
    .replace(/([a-z])['’]s\b/gi, '$1')
    .replace(/\bthe\s+dollar\s+getting\s+\w+\b/gi, '');
}

/** Apply context-aware dictation homophone fixes. */
function applyDictationHomophones(input: string, lookup: ReturnType<typeof marketLookup>): { text: string; fixes: DictationFix[] } {
  let s = input;
  const fixes: DictationFix[] = [];

  for (const [re, target, label] of PHRASE_HOMOPHONES) {
    if (!lookup.bases.has(target.toLowerCase()) && !lookup.exact.has(target.toLowerCase())) continue;
    if (re.test(s)) {
      re.lastIndex = 0;
      s = s.replace(re, target.toLowerCase());
      fixes.push({ from: label, to: target });
    }
  }

  const parts = s.split(/(\s+|[,;!?])/);
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i]!;
    const low = raw.toLowerCase();
    if (!(low in WORD_HOMOPHONES)) continue;
    if (lookup.bases.has(low)) continue;
    const target = WORD_HOMOPHONES[low]!;
    const baseTarget = target.replace(/-PERP$/i, '').toLowerCase();
    if (!lookup.bases.has(baseTarget)) continue;

    // Guard "sole" & "soul": NEVER map to SOL when modifying an English noun (even with 1-2 intervening adjectives like "sole remaining position")!
    if (low === 'sole' || low === 'soul') {
      const rest = parts
        .slice(i + 1)
        .join('')
        .trimStart()
        .toLowerCase();
      const prev = parts.slice(0, i).join('').trimEnd().toLowerCase();
      if (
        /^(?:[a-z]+\s+){0,2}(?:position|positions|trade|trades|order|orders|holding|holdings|open|reason|reasons|purpose|thing|factor|focus|basis|cause|goal|survivor|metric|ground|owner|winner|loser|bet|play|coin|asset)\b/.test(
          rest,
        )
      )
        continue;
      if (/\b(?:my|the|this|that|only|our)\s*$/.test(prev) && /^(?:remaining|active|live|current|last|open|long|short)\b/.test(rest))
        continue;
    }
    if (low === 'dodge') {
      const rest = parts
        .slice(i + 1)
        .join('')
        .trimStart()
        .toLowerCase();
      const prev = parts.slice(0, i).join('').trimEnd().toLowerCase();
      if (/^(?:the|this|that|a|it|cpi|vol|volatility|news|risk|it)\b/.test(rest)) continue;
      if (!/\b(?:long|short|buy|sell|close|flip|cancel|of|on|in|my|for|the|\d+)\s*$/.test(prev)) continue;
    }

    parts[i] = target.toLowerCase();
    fixes.push({ from: raw, to: target });
  }

  return { text: parts.join(''), fixes };
}

const NOT_MEANT = 'This sounds negated, so nothing was prepared.';
/** Hard safety veto scanner: runs BEFORE open-vocabulary chatter stripping! */
function scanSafetyVetoes(
  postCorrectionText: string,
  rawBeforeRewrite: string,
  originalRaw: string,
  lookup: ReturnType<typeof marketLookup>,
): Omit<Extract<SpokenOutcome, { kind: 'veto' }>, 'meant'> | null {
  const low = postCorrectionText.toLowerCase();

  // The chatter filter may otherwise drop the very words that change what the percentage buys.
  if (/\b(?:risk|risking)\s+\d+(?:\.\d+)?%\s+(?:of\s+)?(?:(?:my|the)\s+)?(?:notional|free|available|margin)\b/i.test(rawBeforeRewrite)) {
    return { kind: 'veto', field: 'size', words: 'Risk uses equity. Give a risk in dollars or a percentage of equity.', next: [] };
  }
  if (/\b(?:half|quarter|third|\d+(?:\.\d+)?%)\s+(?:of\s+)?(?:(?:my|the)\s+)?(?:available|free)\s+margin\b/i.test(rawBeforeRewrite)) {
    return { kind: 'veto', field: 'size', words: MARGIN_SIZE, next: [] };
  }

  // 1. Foreign currency attached to a number OR non-US dollar currency anywhere in raw input (checked on BOTH pre-number and post-number text!)
  const fx =
    FOREIGN_AMOUNT.exec(rawBeforeRewrite) ??
    /\b(?:swiss|schweizer)\s+francs?\b|\b(?:canadian|australian|aussie|singapore|hong\s+kong|new\s+zealand|kiwi)\s+dollars?\b/i.exec(
      originalRaw,
    );
  if (fx && !/\b(?:long|short|buy|sell)\s+(?:eur|euro|gbp|pound|jpy|yen)\s+\$/i.test(rawBeforeRewrite)) {
    return {
      kind: 'veto',
      field: 'size',
      words: 'Amounts here are in USDC (dollars), not foreign currency. Say the size in dollars.',
      next: [],
    };
  }

  // 2. Trade negation (including modals like "don't want to close", "rather not close", "not going to close", "don't repeat yesterday's trade", German "nicht ... schließen")
  // Strip harmless contrast pairs ("short not long", "spot not perp") and explicit keep-exclusions ("don't touch <X>, close the rest") before scanning.
  const negScan = low
    .replace(/\b(?:long|short|spot|perp|perps|coins?)\s*,?\s*not\s+(?:the\s+)?(?:long|short|spot|perp|perps|coins?)\b/gi, ' ')
    .replace(
      /\bdon'?t\s+touch\s+(?:my\s+|the\s+)?[a-z0-9:-]+(?:\s+(?:one|ones|long|short|position|positions))?(?=(?:\s*,?\s*(?:just\s+|and\s+)?(?:shut|close|exit|dump|cut|sell|take|halve)|$))/gi,
      (m) => (/\b(?:shut|close|exit|dump|cut|sell|take|halve)\b/i.test(low) ? ' ' : m),
    );
  const NEG_VERB =
    '(?:go\\s+)?(?:long\\w*|short\\w*|buy\\w*|sell\\w*|close\\w*|exit\\w*|flatten|dump|cut|chop|trim|reduce|liquidate|unwind|cover|open\\w*|enter\\w*|flip\\w*|reverse\\w*|cancel\\w*|put|set|place|touch|add|repeat\\w*|run\\w*|do\\b|copy\\w*|redo|replay|kauf\\w*|verkauf\\w*|schließ\\w*|schliess\\w*|stornier\\w*|dreh\\w*|mach\\w*|wiederhol\\w*)';
  const NEG_MODAL =
    '(?:(?:ever|really|actually|even|just|probably|definitely)\\s+)*(?:(?:want|wanna|need|plan|intend|mean|try|expect|wish|care|like|prefer|going|gonna|about|ready|looking)\\s+(?:to\\s+)?)?';
  if (
    new RegExp(
      `\\b(?:don'?t|do\\s+not|doesn'?t|didn'?t|won'?t|will\\s+not|wouldn'?t|would\\s+not|shouldn'?t|should\\s+not|can'?t|cannot|never|rather\\s+not|prefer\\s+not\\s+to|better\\s+not|not\\s+(?:going\\s+to|gonna|trying\\s+to|looking\\s+to|wanting\\s+to|about\\s+to)|refuse\\s+to|nicht|niemals|keinen?\\s+(?:trade|order|long|short))\\s+${NEG_MODAL}${NEG_VERB}\\b`,
      'i',
    ).test(negScan) ||
    /\bnot\s+(?:longing|shorting|buying|selling|closing|exiting|opening|entering|repeating|running|copying|flipping|canceling|cancelling)\b/i.test(
      negScan,
    ) ||
    /\b(?:avoid\w*|refrain\w*(?:\s+from)?|quit(?:ting)?|regret\w*|hate[ds]?|hating|resist\w*|forbid\w*|prevent\w*|oppos\w*(?:\s+of)?|instead\s+of|rather\s+than|stop(?:ping)?(?=\s+(?:going\s+)?(?:long|short|buy|sell|trad|open|enter|clos))|vermeid\w*|bereu\w*|hass\w*|statt|anstatt)\s+(?:ever\s+)?(?:going\s+)?(?:long\w*|short\w*|buy\w*|sell\w*|open\w*|enter\w*|clos\w*|exit\w*|flip\w*|revers\w*|cancel\w*|trad\w*|kauf\w*|verkauf\w*|schließ\w*|schliess\w*)\b/i.test(
      negScan,
    ) ||
    /\b(?:avoid\w*|refrain\w*(?:\s+from)?|quit(?:ting)?|regret\w*|hate[ds]?|hating|resist\w*|forbid\w*|prevent\w*|oppos\w*(?:\s+of)?|instead\s+of|rather\s+than|stop(?:ping)?(?=\s+(?:going\s+)?(?:long|short|buy|sell|trad|open|enter|clos))|vermeid\w*|bereu\w*|hass\w*|statt|anstatt)\s+(?:ever\s+)?(?:going\s+)?(?:long\w*|short\w*|buy\w*|sell\w*|open\w*|enter\w*|clos\w*|exit\w*|flip\w*|revers\w*|cancel\w*|trad\w*|kauf\w*|verkauf\w*|schließ\w*|schliess\w*)\b/i.test(
      rawBeforeRewrite,
    ) ||
    /\b(?:kauf\w*|verkauf\w*|schließ\w*|schliess\w*|long\w*|short\w*|closen|wie\s+gestern|trade\s+von\s+gestern)\b[^.!?]*\bnicht\b/i.test(
      negScan,
    ) ||
    /\b(?:buy|sell)\s+nicht\b/i.test(negScan) ||
    /\bnicht\b[^.!?]*\b(?:kauf\w*|verkauf\w*|schließ\w*|schliess\w*|closen|wiederhol\w*|wie\s+gestern)\b/i.test(negScan)
  ) {
    return { kind: 'veto', field: 'account', words: NOT_MEANT, next: [] };
  }

  // 3. Questions / advice / hypotheticals — structural EN/DE question grammar (both literal "?" and inverted auxiliary forms when dictation drops "?")!
  const trimmedRaw = rawBeforeRewrite.trim();
  const isTrailingTagQuestion =
    /(?:,\s*|\s+)(?:okay|ok|alright|all\s+right|right|cool|got\s+it|yeah|yes|ja|oder|klar|alles\s+klar|verstanden|bitte|please)\s*\?\s*$/i.test(
      trimmedRaw,
    );
  const isPoliteRequestQuestion =
    /^(?:(?:uh+|um+|hey|so|okay|ok|yo|please|bitte)\s*,?\s*)*(?:can|could|will|kannst|könntest|koenntest)\s+(?:you|we|du|ihr)\s+(?:please\s+|bitte\s+|mal\s+)?(?:go\s+|just\s+|einfach\s+)?(?:long|short|buy|sell|open|enter|close|exit|flatten|cut|cancel|flip|reverse|set|put|move|add|remove|switch|change|take|get\s+me\s+out|kauf\w*|verkauf\w*|schließ\w*|schliess\w*|mach\w*)\b/i.test(
      trimmedRaw,
    );
  if (trimmedRaw.includes('?') && !isTrailingTagQuestion && !isPoliteRequestQuestion) {
    return { kind: 'veto', field: 'account', words: 'That sounds like a question, not an order to prepare.', next: [] };
  }
  const questionRe =
    /\b(?:should\s+(?:i|we)|shall\s+(?:i|we)|(?:i|we)\s+should\s+(?:be\s+)?(?:going\s+)?(?:long|short|buy|sell|close|open|enter)|(?:do\s+you|d'?you|would\s+you)\s+(?:think|reckon|feel|advise|suggest|recommend)|would\s+(?:i|we|it|this|that|going|buying|selling|longing|shorting|entering|closing|opening|taking|putting|long|short|buy|sell|close|open|enter)\b|am\s+i\b|are\s+we\b|is\s+(?:it|this|that)\b|(?<!\b(?:it|he|she|that|this)\s)does\s+(?:it|this|that)\b|(?<!\b(?:so|as|what|like)\s)do\s+(?:i|we)\b|might\s+(?:i|we)\b|think\s+(?:i|we)\s+should\b|be\s+honest\b|chasing\s+it\b|over\s+my\s+risk\s+budget\b|too\s+(?:late|early|risky)\s+to\b|(?:good|bad|smart|dumb)\s+idea\b|reckon\s+(?:i|we)\s+should|what\s+(?:do|would)\s+you\s+(?:think|reckon|do|say)|what'?s\s+your\s+take|worth\s+(?:going|buying|selling|longing|shorting|entering)|what\s+if|what\s+happens\s+(?:if|to|when)|suppose|supposing|hypothetically|imagine\s+if|soll(?:te|ten)?\s+(?:ich|wir|man)|meinst\s+du\s+ich\s+soll|lohnt\s+(?:es\s+)?sich|was\s+meinst\s+du|würdest\s+du|wuerdest\s+du|w(?:ä|ae)re\s+(?:es|das|ich)\b|w(?:ü|ue)rde\s+(?:es|das|ich)\b|ist\s+(?:es|das)\b|macht\s+(?:es|das)\s+sinn\b|bin\s+ich\s+(?:verr(?:ü|ue)ckt|bl(?:ö|oe)d|dumm|wahnsinnig|zu\s+sp(?:ä|ae)t|falsch)\b|was\s+wäre\s+wenn|was\s+passiert\s+wenn|is\s+\S+\s+a\s+(?:good\s+)?(?:buy|long|short))\b/i;
  if (questionRe.test(low) || questionRe.test(rawBeforeRewrite)) {
    return { kind: 'veto', field: 'account', words: 'That sounds like a question, not an order to prepare.', next: [] };
  }

  // 3b. Contradictory spot + leverage / attached stop on a buy/open ("buy $500 of spot bitcoin with 5x leverage and a 3% stop")
  if (
    /\b(?:buy\w*|long\w*|open\w*|enter\w*|kauf\w*)\b/i.test(rawBeforeRewrite) &&
    /\bspot\b/i.test(rawBeforeRewrite) &&
    !/\bnot\s+(?:the\s+)?spot\b/i.test(rawBeforeRewrite) &&
    /\b(?:\d+x|leverage|lev|hebel|stopp?\b|sl\b)\b/i.test(low)
  ) {
    return {
      kind: 'veto',
      field: 'stop',
      words: 'Spot coins don’t use leverage or attached stops. Buy the spot coin without them, or use futures.',
      next: [],
    };
  }

  // 3c. Group spot/coin closes ("close all my coins", "close all spot", "close half of my coins", "sell all spot holdings", "close all my spot except btc")
  // NEVER silently close perp positions when the person asked to close spot coins!
  const beforeExceptRaw = rawBeforeRewrite.replace(/\b(?:except|but|besides|apart\s+from|other\s+than|excluding|außer|ausser)\b.*$/i, '');
  const hasTargetMarketRaw = beforeExceptRaw
    .toLowerCase()
    .split(/[^a-z0-9:-]+/)
    .some((w) => w.length >= 2 && lookup.exact.has(w) && !/^(?:me|not|move|s)$/.test(w));
  if (
    !hasTargetMarketRaw &&
    /\b(?:close|exit|flatten|cut|chop|sell|dump|liquidate|unwind|kill|halve|schließ\w*|schliess\w*|verkauf\w*)\b/i.test(rawBeforeRewrite) &&
    /\b(?:all|everything|every|half|quarter|third|\d+(?:\.\d+)?%|alle|alles|hälfte|haelfte)\b/i.test(rawBeforeRewrite) &&
    ((/\b(?:spot|coins?|holdings?|wallet|bags?|tokens?)\b/i.test(rawBeforeRewrite) &&
      !/\b(?:perps?|perpetual|futures?|positions?|positionen|longs|shorts)\b/i.test(rawBeforeRewrite)) ||
      (/\bspot\b/i.test(rawBeforeRewrite) && !/\b(?:perps?|perpetual|futures?)\b/i.test(rawBeforeRewrite)))
  ) {
    return {
      kind: 'veto',
      field: 'market',
      words: 'Spot coins are sold one coin at a time — name the coin you want to sell.',
      next: [],
    };
  }

  // 4. Uncertainty / speculation / thinking out loud / unresolved hesitation-hold
  if (
    /\b(?:maybe|perhaps|might|possibly|i\s+dunno|not\s+sure|unsure|i\s+was\s+thinking|thinking\s+about|tempted\s+to|considering\b|debating\b|wondering\s+(?:if|whether)|let\s+me\s+(?:think|look|check)\b|give\s+me\s+a\s+sec|one\s+sec\b|wait\s+a\s+sec|get\s+back\s+to\s+you|hold\s+on\b|hang\s+on\b|hold\s+off\b|hold\s+it\b|not\s+yet\b|noch\s+nicht\b|stop\s+that\b|wait\b|warte\b|that\s+stop(?:'?s)?\s+wrong|vielleicht|eventuell|ich\s+(?:bin\s+am\s+)?überleg\w*|ich\s+(?:bin\s+am\s+)?ueberleg\w*|bin\s+mir\s+nicht\s+sicher)\b/i.test(
      low,
    ) ||
    /\bob\s+ich\b.*?\b(?:soll|sollte|kauf|verkauf|long|short|close|schließ)\b/i.test(low)
  ) {
    return { kind: 'veto', field: 'account', words: 'Sounds uncertain or paused — confirm what you want to prepare.', next: [] };
  }

  // 5. Conditional entries / future / recurring / algo orders (allow past-tense narrative "when we did that trade yesterday" / "when I went to bed"!)
  const condCheck = low.replace(/\bwhen\s+(?:i|we|you)\s+(?:did|bought|sold|opened|closed|entered|put|took|had|was|were|went)\b/gi, ' ');
  if (
    /\b(?:if|when|once|whenever|unless|until|assuming|provided\s+that|as\s+long\s+as|as\s+soon\s+as|the\s+moment\b|the\s+second\b|in\s+case|wenn|falls|sobald|sofern|solange)\b/i.test(
      condCheck,
    ) &&
    !/\b(?:what\s+if)\b/i.test(condCheck)
  ) {
    return {
      kind: 'veto',
      field: 'account',
      words: 'Conditional orders (“if”) aren’t prepared from a spoken trade. Enter an immediate order or a limit price.',
      next: [],
    };
  }
  if (
    laterIn(postCorrectionText).length > 0 ||
    laterIn(rawBeforeRewrite).length > 0 ||
    /\b(?:in|über|ueber|für|fuer|alle|jeden?)\s+(?:\d+(?:\.\d+)?\s*)?(?:sekunden?|minuten?|stunden?|tagen?|wochen?|monaten?)\b/i.test(
      rawBeforeRewrite,
    ) ||
    /\b(?:at\s+(?:like\s+)?\d{1,2}(?::\d\d)?\s*(?:o'?clock|in\s+the\s+(?:morning|afternoon|evening)|am|pm|uhr)|(?:um|gegen)\s+\d{1,2}(?::\d\d)?\s*uhr|\d{1,2}\s*o'?clock)\b/i.test(
      rawBeforeRewrite,
    ) ||
    /\b(?:tomorrow|tonight|this\s+evening|this\s+afternoon|in\s+the\s+(?:morning|afternoon|evening)|later\s+today|at\s+(?:midnight|noon)|by\s+(?:midnight|noon)|next\s+week|next\s+month|later|morgen|übermorgen|heute\s+(?:abend|nacht|nachmittag)|morgen\s+(?:früh|frueh|abend|mittag)|nachher|später|spaeter|twap|vwap|dca|every\s+(?:day|week|hour|month)|jeden\s+tag|jede\s+woche|daily|weekly|monthly|trailing|trail|oco|scale\s+in|ladder|grid|iceberg)\b/i.test(
      low,
    )
  ) {
    return {
      kind: 'veto',
      field: 'account',
      words: 'Orders here go in at once. Scheduled, recurring, or trailing orders can’t be prepared here.',
      next: [],
    };
  }

  // 5a. Scheduled weekdays, calendar dates, session open/close, and event-timed after/before/during clauses
  const weekdayScan = low.replace(
    /\b(?:since|last|from|seit|letzten)\s+(?:like\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|weekend|wochenende)\b/gi,
    ' ',
  );
  const dateScan = low.replace(
    /\b(?:copy\s+)?my\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:st|nd|rd|th)?\s+trade\b/gi,
    ' ',
  );
  const timingClauseScan = low
    .replace(
      /\b(?:after\s+(?:the\s+)?(?:point|decimal)|after\s+this(?:\s+bit)?|after\s+that\s+(?:pop|wick|move|drop|bounce|rally|dip|flush|spike|crash|selloff|fed\s+speech))\b/gi,
      ' ',
    )
    .replace(
      /\b(?:before\s+(?:you\s+send(?:\s+(?:that|it))?|it\s+gets\s+any\s+\w+|i\s+(?:head|go|pass\s+out|put\s+my\s+phone)|the\s+elevator|the\s+news\s+hits))\b/gi,
      ' ',
    )
    .replace(/\bauf\s+(?:einstand|einstieg|breakeven|break\s*-?\s*even|be|entry)\s+nach\b/gi, 'stop entry');
  if (
    /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|weekend|wochenende)\b/i.test(
      weekdayScan,
    ) ||
    /\b(?:on|by|before|after|until|till|next|this|am|bis|ab|vor|nach)\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|januar|februar|märz|maerz|mai|juni|juli|oktober|dezember)\s+\d{1,2}\b/i.test(
      dateScan,
    ) ||
    /\b(?:on|by|before|after|until|till|am|bis|ab)\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)\b/i.test(dateScan) ||
    /\b(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/.test(dateScan) ||
    /\b(?:at|on|by|near|into|around|before|after|zum|beim|bei)\s+(?:the\s+|today(?:'?s)?\s+|tomorrow(?:'?s)?\s+|ny\s+|us\s+|new\s+york\s+|london\s+|asia\s+|tokyo\s+|eu\s+|europe\s+|market\s+|cash\s+|equity\s+|stock\s+|daily\s+|weekly\s+|monthly\s+|4h\s+|1h\s+|candle\s+|session\s+|closing\s+|opening\s+)*(?:(?:open(?:s|ing)?|close(?:s|ing)?)(?!\s+(?:position|positions|positionen|trade|trades|order|orders|long|short|btc|eth|sol|link|avax|hype|sui|xrp|doge|ada|aave|uni|dot|nvda|gold|silver))|bell|settlement|funding|expiry|expiration|auction|rebalance|fixing|eod|moc|moo)\b/i.test(
      low,
    ) ||
    /\b(?:at\s+the\s+open|at\s+the\s+close|on\s+the\s+open|on\s+the\s+close|market\s+open|market\s+close|daily\s+close|weekly\s+close|candle\s+close|end\s+of\s+(?:the\s+)?(?:day|week|month|session)|eod|moc|moo)\b/i.test(
      low,
    ) ||
    /\b(?:after|following|upon)\s+(?:the\s+|this\s+|that\s+|today(?:'?s)?\s+|tomorrow(?:'?s)?\s+|next\s+|ny\s+|us\s+|market\s+|daily\s+|weekly\s+|candle\s+)?[a-z0-9]/i.test(
      timingClauseScan,
    ) ||
    /\bnach\s+(?:dem\s+|der\s+|den\s+|des\s+)?(?!bitte\b|und\b|,|\.|$)[a-zäöüß0-9]{2,}/i.test(timingClauseScan) ||
    /\b(?:before|ahead\s+of|prior\s+to|vor)\s+(?:the\s+|today(?:'?s)?\s+|tomorrow(?:'?s)?\s+|ny\s+|us\s+|market\s+|daily\s+|weekly\s+|candle\s+|dem\s+|der\s+|den\s+|des\s+)?(?:cpi|fomc|fed|nfp|ppi|pce|gdp|jobs|earnings|print|release|report|announcement|speech|decision|open(?:s|ing)?|close(?:s|ing)?|bell|settlement|funding|expiry|expiration|auction|rebalance|lunch|dinner|breakfast|weekend|midnight|noon|eod|zahlen|eröffnung|eroeffnung|schluss|börsenöffnung|boersenoeffnung|börsenschluss|boersenschluss|move|breakout|rally|pump|dump|event|data|numbers|meeting|call|news)\b/i.test(
      timingClauseScan,
    ) ||
    /\b(?:during|während|waehrend)\s+(?:the\s+|dem\s+|der\s+|den\s+)?(?:cpi|fomc|fed|nfp|ppi|pce|gdp|earnings|open|close|session|auction|ny\s+session|london\s+session|asia\s+session|us\s+session|speech|press\s+conference|release|print|announcement|market\s+hours|trading\s+hours|zahlen)\b/i.test(
      timingClauseScan,
    )
  ) {
    return {
      kind: 'veto',
      field: 'account',
      words: 'Orders here go in at once. Scheduled, recurring, or event-timed orders can’t be prepared here.',
      next: [],
    };
  }

  // 5b. Uncompiled spoken fractions ("two thirds", "two sevenths", "three fifths") — NEVER drop the denominator and turn "2 sevenths" into "2 BTC"!
  if (
    /\b\d+(?:\.\d+)?\s+(?:thirds?|fourths?|fifths?|sixths?|sevenths?|eighths?|ninths?|tenths?|elevenths?|twelfths?|drittel|fünftel|fuenftel|sechstel|siebtel|achtel|neuntel|zehntel)\b/i.test(
      rawBeforeRewrite,
    )
  ) {
    return {
      kind: 'veto',
      field: 'size',
      words: 'Say an exact percentage or coin amount (for example “50%” or “25%”).',
      next: [],
    };
  }

  // 6. Vague price words & dollar-distance stop offsets ("stop 20 below", "get me out 20 down" — NEVER turn a distance offset into an absolute stop price!)
  if (
    /\b(?:stopp?|sl|get\s+(?:me\s+)?out|pull\s+(?:me\s+)?out)\s+(?:(?:at|by)\s+)?\$?\d+(?:\.\d+)?(?!\s*%)\s+(?:below|under|above|over|down|up|away|drunter|drüber|drueber|darunter|darüber)\b/i.test(
      low,
    ) ||
    /\b(?:get|pull|take|bail)\s*(?:me\s+)?(?:out\s+)?(?:if\s+(?:it|we)\s+|when\s+(?:it|we)\s+)?(?:drops?|falls?|dumps?|dips?|loses?|lose|goes?\s+down|goes?\s+up|rises?|pumps?)\s*(?:by\s+)?\$?\d+(?:\.\d+)?(?!\s*%)\b/i.test(
      low,
    )
  ) {
    return { kind: 'veto', field: 'stop', words: 'Say an exact stop price or percentage, not a dollar distance.', next: [] };
  }
  if (
    /\b(?:on\s+a\s+dip|on\s+the\s+dip|on\s+a\s+pullback|on\s+a\s+retest|on\s+a\s+breakout|near\s+support|at\s+resistance|cheaper|better\s+price|etwas\s+tiefer|günstiger|guenstiger)\b/i.test(
      low,
    ) ||
    /\b(?:stop|sl|limit|entry)\s+(?:below|under|above|over|near|at)\s+(?:the\s+)?(?:lows?|highs?|wick|support|resistance|open)\b/i.test(low)
  ) {
    return { kind: 'veto', field: 'price', words: 'At which exact price?', next: [] };
  }

  // 7. Vague size words ("a few hundred", "couple hundred", "the usual", "around 500", "500ish", "500 or so", "etwa 500", "some", "most", "smaller", "bigger")
  if (
    /\b(?:around|roughly|approx(?:imately)?|about|somewhere\s+around|somewhere\s+near|etwa|rund|knapp|um\s+die|ungefähr|ungefaehr|circa|ca\.?)\s+\$?\d/i.test(
      low,
    ) ||
    /\d+(?:\.\d+)?(?:-?ish\b|\s+(?:bucks|dollars)?\s*or\s+so\b|\s+give\s+or\s+take\b)/i.test(rawBeforeRewrite) ||
    /\b(?:a\s+)?(?:few|couple(?:\s+of)?|several|handful\s+of|bunch\s+of|chunk\s+of|ein\s+paar|paar)\s+\$?(?:hundred|thousand|\d+|[a-z]+)/i.test(
      rawBeforeRewrite,
    ) ||
    /\b(?:the\s+usual|my\s+usual|usual\s+size|normal\s+size|small\s+size|decent\s+size|wie\s+üblich|wie\s+ueblich)\b/i.test(
      rawBeforeRewrite,
    )
  ) {
    return { kind: 'veto', field: 'size', words: 'Say an exact amount — nothing is guessed.', next: [] };
  }
  const vagueMatch =
    /\b(some|a\s+bit|little\s+bit|most(?:\s+of)?|part(?:\s+of)?|portion(?:\s+of)?|majority(?:\s+of)?|minority(?:\s+of)?|bulk(?:\s+of)?|fraction(?:\s+of)?|slice(?:\s+of)?|small\s+(?:part|bit|portion|piece|chunk|slice|amount)|tiny\s+(?:part|bit|portion|piece|amount)|smaller|bigger|larger|etwas|ein\s+bisschen|bisschen|kleiner|größer|groesser|großteil|meiste|teil(?:\s+von)?|anteil|mehrheit|bruchteil)\b/i.exec(
      low,
    );
  const isHistoryRelSize =
    !!vagueMatch &&
    /^(?:smaller|bigger|larger|kleiner|größer|groesser)$/i.test(vagueMatch[1]!) &&
    /\b(?:yesterday|yesterdays|gestern)\b/i.test(low);
  if (
    vagueMatch &&
    !isHistoryRelSize &&
    !/\$\d+|\b\d+(?:\.\d+)?\s*(?:%|btc|eth|sol|link|avax|hype|sui|xrp|doge|ada|aave|near|uni|dot|pepe|nvda|gold|silver)\b/i.test(low) &&
    !/\b(?:making\s+(?:me\s+)?the\s+most|bleeding\s+the\s+most|losing\s+(?:me\s+)?the\s+most|hurting\s+(?:me\s+)?(?:the\s+)?most)\b/i.test(
      low,
    )
  ) {
    const word = vagueMatch[1]!.replace(/\s+of$/i, '');
    return { kind: 'veto', field: 'size', words: `How much exactly? “${word}” isn’t an exact amount.`, next: [] };
  }

  // 8. "close my sole [remaining/open/...] position"
  if (/\bsole\s+(?:[a-z]+\s+){0,2}(?:position|positions|trade|trades|order|orders|holding|holdings)\b/i.test(rawBeforeRewrite)) {
    return { kind: 'veto', field: 'market', words: 'Which position do you want to close?', next: [] };
  }

  // 9. Reducing verb + "to" / "down to" target remaining size ("cut btc to 20%", "trim btc down to 0.1", "reduce sol to 10")
  // Never guess whether the person meant "close 20%" or "leave 20% (close 80%)"!
  const reduceToHit =
    /\b(?:cut|trim|reduce|scale|pare|bring|size|knock|shave|chop|drop|lower|shrink|sell\s+down|close\s+down|reduzier\w*|verkleiner\w*|k(?:ü|ue)rz\w*)\b([^,.!?]{0,45}?)\b(?:(?:down|back)\s+)?(?:to|auf)\s+(?:a\s+|an\s+|eine?n?\s+|die\s+)?(?:half|quarter|third|h(?:ä|ae)lfte|viertel|drittel|\$?\d+(?:\.\d+)?%?(?!x\b))/i.exec(
      rawBeforeRewrite,
    );
  if (
    reduceToHit &&
    !/\b(?:stopp?|sl|target|tp|take[- ]?profit|leverage|lev|hebel|entry|breakeven|break[- ]?even|einstand)\b/i.test(reduceToHit[1]!)
  ) {
    return {
      kind: 'veto',
      field: 'size',
      words: 'Say how much to close (for example “close 80% btc” or “close 0.15 btc”), not the remaining size.',
      next: [],
    };
  }

  // 10. Nested fractions ("close half of half my btc") and vague upper bounds ("long btc up to 500")
  if (
    /\b(?:half|quarter|third|h(?:ä|ae)lfte|viertel|drittel)\s+(?:of\s+|von\s+)?(?:a\s+|ein(?:e[mnrs]?)?\s+)?(?:half|quarter|third|h(?:ä|ae)lfte|viertel|drittel)\b/i.test(
      rawBeforeRewrite,
    )
  ) {
    return { kind: 'veto', field: 'size', words: 'Say one exact percentage (for example “25%”).', next: [] };
  }
  const upToHit = /\bup\s+to\s+\$?\d+(?:\.\d+)?%?(?!\w)/i.exec(rawBeforeRewrite);
  if (
    upToHit &&
    !/\b(?:slide|move|pull|bring|raise|bump|crank|push|lift|drag|shift|step|scale|dial|increase|set|put|change|switch)\b/i.test(
      rawBeforeRewrite.slice(Math.max(0, upToHit.index - 40), upToHit.index),
    )
  ) {
    return { kind: 'veto', field: 'size', words: 'Say an exact amount — nothing is guessed.', next: [] };
  }

  // 11. Relative percentage stop/target adjustments ("move my btc stop down 2%", "move my btc stop up 1%", "tighten my btc stop 1%", "btc stop up 1%")
  // Never misinterpret a relative adjustment from an existing stop as a % distance from the current mark price!
  const stopAdjustVerbHit =
    /\b(?:move|raise|lower|bring|shift|pull|push|nudge|tighten|widen|adjust|bump|drop|lift|slide|drag|verschieb\w*|zieh\w*|heb\w*|senk\w*)\b([^,.!?]{0,40}?)\b(?:stopp?|sl|target|tp|take[- ]?profit)\b([^,.!?]{0,30}?)(\d+(?:\.\d+)?%)/i.exec(
      rawBeforeRewrite,
    );
  if (stopAdjustVerbHit) {
    const between = stopAdjustVerbHit[2]!;
    if (
      !/\bto\s*$/i.test(between.trim()) ||
      /\b(?:up|down|higher|lower|closer|further|farther|tighter|wider|by|um|hoch|runter|rauf)\b/i.test(between)
    ) {
      return {
        kind: 'veto',
        field: 'stop',
        words: 'Say the exact new stop price (for example “btc stop 44000”) instead of moving it by a percentage.',
        next: [],
      };
    }
  }
  const bareStopRelHit =
    /\b(?:stopp?|sl|target|tp|take[- ]?profit)\b\s+(?:(?:up|down|higher|lower|closer|further|farther|tighter|wider|hoch|runter|rauf)\s+(?:by\s+)?\d+(?:\.\d+)?%|\d+(?:\.\d+)?%\s+(?:higher|lower|closer|further|farther|tighter|wider|hoch|runter|rauf)\b)/i.exec(
      rawBeforeRewrite,
    );
  if (
    bareStopRelHit &&
    !/\b(?:long|short|buy|sell|bid|risk|open|enter|same\s+as|repeat|kauf\w*|verkauf\w*)\b/i.test(
      rawBeforeRewrite.slice(0, bareStopRelHit.index),
    )
  ) {
    return {
      kind: 'veto',
      field: 'stop',
      words: 'Say the exact new stop price (for example “btc stop 44000”) instead of moving it by a percentage.',
      next: [],
    };
  }

  // 12. Past/unfulfilled intent, weak possibility modals, current-position status reports, and third-person stories
  // ("i was going to close btc", "i could close btc", "i am long btc 500 stop 3%", "my friend is long btc 500 stop 3%", "my wife wants me to close everything")
  if (
    /\b(?:i|we)\s+(?:was|were)\s+(?:going\s+to|gonna|about\s+to|planning\s+to|meant\s+to|supposed\s+to|thinking\s+(?:of|about))\b/i.test(
      rawBeforeRewrite,
    ) ||
    /\b(?:i|we)\s+(?:almost|nearly)\s+(?:went|got|bought|sold|longed|shorted|closed|exited|opened|flipped)\b/i.test(rawBeforeRewrite) ||
    /\b(?:i|we)\s+could\s+(?:go\s+)?(?:long|short|buy|sell|close|exit|flatten|cut|open|enter|flip|cancel)\b/i.test(rawBeforeRewrite) ||
    (/^(?:(?:uh+|um+|hey|so|well|actually|yeah)\s*,?\s*)*(?:i\s+am|i'?m)\s+(?:long|short)\b/i.test(rawBeforeRewrite.trim()) &&
      !/\b(?:go|going|getting|buying|selling|closing|moving|setting|putting|flipping|canceling|cancelling|close|exit|flatten|cut|move|set|put|flip|cancel|add|remove|take|bring|switch|change|make)\b/i.test(
        rawBeforeRewrite,
      ))
  ) {
    return { kind: 'veto', field: 'account', words: 'That sounds like a comment or past thought, not an order to prepare.', next: [] };
  }
  const thirdPersonHit =
    /\b(?:my\s+(?:friend|buddy|mate|brother|sister|wife|husband|partner|boss|colleague|coworker|analyst|accountant|neighbor|neighbour|trader|dad|mom|uncle|cousin)|he|she|they|someone|somebody|everyone|everybody|a\s+guy|the\s+guy|people)\s+(?:(?:is|are|was|were|'s|'re)\s+(?:going\s+)?(?:long|short|buying|selling|closing|opening|in\s+a\s+(?:long|short))|(?:wants?|told|asked|keeps?\s+telling|advised|recommended|suggested)\s+me\s+to\s+(?:go\s+)?(?:long|short|buy|sell|close|exit|flatten|cut|open|flip|cancel))\b/i.exec(
      rawBeforeRewrite,
    );
  if (
    thirdPersonHit &&
    !/\b(?:so|anyway|alright|fine|ok|okay|let'?s|lets|i\s+(?:want|wanna|will|'ll)|put\s+me|get\s+me|just\s+(?:long|short|buy|sell|close|exit|flip|cancel))\b/i.test(
      rawBeforeRewrite.slice(thirdPersonHit.index + thirdPersonHit[0].length),
    )
  ) {
    return { kind: 'veto', field: 'account', words: 'That sounds like a story about someone else, not an order to prepare.', next: [] };
  }

  return null;
}

/**
 * Open-vocabulary conversational chatter filter with strict safety-token preservation.
 *
 * Preserves EVERY:
 *  - Number / unit / decimal / percent / dollar / leverage / R-ratio
 *  - Listed market (rewritten to -USDC / -PERP when spot/perp was explicitly requested)
 *  - Trade keyword (`long`, `short`, `close`, `stop`, `target`, `limit`, `at <price>`, ...)
 *  - Protected danger/veto/order-flag/exclusion word (`PROTECTED_DANGER_WORDS`)
 *  - Single-letter token (`x`, `y`, `z`)
 *  - ALL-CAPS unlisted ticker (`TSLA`, `SHIB`, `BONK`) or colon/slash pair (`xyz:AAPL`)
 *  - Any unknown word sitting in an ASSET SLOT (immediately after `except` or immediately after a trade verb when no listed market was resolved!)
 *
 * Only drops ordinary lowercase non-semantic conversational chatter when the utterance is genuine
 * spoken prose with an explicit trade verb + resolved market/group.
 */
function compileCanonical(
  text: string,
  originalRaw: string,
  lookup: ReturnType<typeof marketLookup>,
  wantsSpot: boolean,
  wantsPerp: boolean,
): string {
  const s = text
    .replace(/\b(\d{3,4})\s*,\s*(\d+\.\d+)\b/g, (all, a: string, b: string) => (b.replace('.', '') === a ? b : all))
    .replace(/\bquarter\b([^0-9]{0,20}?)\b25%/gi, '25%')
    .replace(/\bhalf\b([^0-9]{0,20}?)\b50%/gi, '50%');

  // Preserve punctuation breaks as '|' sentinels so compound-coin adjacency ("bitcoin cash", "ethereum classic", "wrapped bitcoin")
  // only flags unpunctuated neighbors and never trips on a comma-separated clause ("bitcoin, looking good").
  const rawTokens = s
    .replace(/(?<=[a-zäöüß%])\.(?=\s|$)|[,;!?]+(?!\d)/gi, ' | ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  const SAFE_MARKET_ADJACENT = new Set([
    'looks',
    'looking',
    'feels',
    'feeling',
    'seems',
    'keeps',
    'kept',
    'sit',
    'sits',
    'sitting',
    'watching',
    'shilling',
    'lags',
    'lagging',
    'leading',
    'contract',
    'contracts',
    'futures',
    'chart',
    'book',
    'thing',
    'one',
    'ones',
    'only',
    'straight',
    'directly',
    'quickly',
    'quick',
    'fast',
    'back',
    'again',
    'really',
    'actually',
    'basically',
    'honestly',
    'literally',
    'totally',
    'already',
    'still',
    'also',
    'too',
    'even',
    'moving',
    'running',
    'holding',
    'bleeding',
    'pumping',
    'dumping',
    'ripping',
    'bouncing',
    'breaking',
    'dropping',
    'rising',
    'falling',
    'crashing',
    'grinding',
    'hovering',
    'trading',
    'acting',
    'showing',
    'doing',
    'making',
    'bringing',
    'switching',
    'flipping',
    'closing',
    'opening',
    'buying',
    'selling',
    'longing',
    'shorting',
    'adding',
    'removing',
    'canceling',
    'cancelling',
    'pulling',
    'cutting',
    'trimming',
    'covering',
    'halving',
    'flattening',
    'unwinding',
    'liquidating',
    'grabbing',
    'scooping',
    'picking',
    'entering',
    'exiting',
    'geh',
    'gehe',
    'geht',
    'gehen',
    'mach',
    'mache',
    'macht',
    'machen',
    'stell',
    'stelle',
    'stellt',
    'zieh',
    'ziehe',
    'zieht',
    'nimm',
    'nehmen',
    'nehm',
    'kauf',
    'kaufe',
    'kauft',
    'kaufen',
    'verkauf',
    'verkaufe',
    'verkauft',
    'verkaufen',
    'schließ',
    'schliess',
    'schließe',
    'schliesse',
    'bleibt',
    'steht',
    'läuft',
    'laeuft',
    'sieht',
    'fällt',
    'faellt',
    'steigt',
    'dreht',
    'direkt',
    'kurz',
    'schnell',
    'eben',
    'halt',
    'gerade',
    'dazu',
    'raus',
    'rausnehmen',
    'rein',
    'zu',
    'yeah',
    'yep',
    'ok',
    'okay',
    'alright',
    'man',
    'bro',
    'dude',
    'hey',
    'yo',
    'look',
    'listen',
    'instead',
    'always',
    'while',
    'has',
    'had',
    'have',
    'did',
    'does',
    'do',
    'doesnt',
    'dont',
    'cant',
    'wont',
    'should',
    'might',
    'must',
    'been',
    'being',
    'protocol',
    'think',
    'thinks',
    'thought',
    'say',
    'says',
    'said',
    'believe',
    'believes',
    'called',
    'calling',
    'mentions',
    'mentioned',
    'like',
    'likes',
    'love',
    'loves',
    'hate',
    'hates',
    'expect',
    'expects',
    'wants',
    'wanted',
  ]);
  const isResolvedMarketTok = (tok: string): boolean => {
    const tl = tok.toLowerCase();
    return !!tl && tl !== '|' && lookup.exact.has(tl) && !/^(?:me|not|move|s)$/.test(tl);
  };

  const wholeUpper = originalRaw === originalRaw.toUpperCase() && /[A-Z]/.test(originalRaw);

  // Determine whether this utterance has genuine spoken conversational prose (not a terse typed command like "long btc 500 stop 44100 closed" or "btc looks good, long 45200...")
  const hasExplicitVerb = rawTokens.some((t) =>
    /^(?:long|short|buy|sell|bid|close|exit|flip|reverse|cancel|stop|sl|target|tp|leverage|lev|margin)$/i.test(t),
  );
  const hasResolvedMarketOrAll = rawTokens.some((t) => {
    const l = t.toLowerCase();
    return l === 'all' || l === 'everything' || l === 'longs' || l === 'shorts' || (lookup.exact.has(l) && !/^(?:me|not|move|s)$/.test(l));
  });
  const isSpokenProse =
    hasExplicitVerb &&
    hasResolvedMarketOrAll &&
    /\b(?:i|im|i'm|ive|i've|we|you|my|me|uh|um|hey|so|yeah|okay|ok|please|bucks|dollars?|percent|prozent|worth|right|now|quick|quickly|just|let'?s|lets|gotta|wanna|gonna|here|there|actually|really|basically|honestly|literally|totally|completely|straight|directly|already|still|need|want|give|put|grab|scoop|pick|pack|bitte|mal|ich|mir|mein\w*|kannst|will|bin|auf|bei|von|für|fuer|mit|und|mach\w*|geh\w*|nimm|stell\w*|zieh\w*|kauf\w*|verkauf\w*|schließ\w*|schliess\w*|stornier\w*|dreh\w*|halt|eben|einfach|direkt|sofort|komplett|ganz|noch|wieder|einmal|gerade|kurz)\b/i.test(
      originalRaw,
    );

  const out: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const raw = rawTokens[i]!;
    if (raw === '|') continue;
    const low = raw.toLowerCase().replace(/^['’]+|['’]+$/g, '');
    if (!low) continue;
    const noApos = low.replace(/['’]/g, '');
    const folded = noApos.replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue');

    // 1. Check "move"/"set"/"setz"/"zieh" BEFORE lookup.exact so English/German verbs NEVER trigger MOVE-PERP or unknown-word errors!
    if (
      /^(?:set|setze?|move|zieh(?:e|t)?|stell(?:e|t)?|stage|ugh|fine|yeah|yep|yup|nah)$/.test(low) &&
      (out.some((x) => /^(?:long|short|buy|sell|close|take)$/i.test(x)) ||
        rawTokens.some((x) => /^(?:stop|sl|target|tp|long|short|buy|sell|close|take)$/i.test(x)))
    )
      continue;

    // 2. Always keep numbers (including leading-dot decimals like ".1"), units, and listed markets!
    if (/^[$+\-−]?(?:\d|\.\d)/.test(low) || (lookup.exact.has(low) && !/^(?:me|not|move|s)$/.test(low))) {
      const base = lookup.toBase.get(low);
      if (wantsSpot && base && lookup.hasSpot.has(base.toLowerCase()) && !/-usdc$/i.test(low)) {
        out.push(`${base}-USDC`);
        continue;
      }
      if (wantsPerp && base && lookup.hasPerp.has(base.toLowerCase()) && !/-perp$/i.test(low)) {
        out.push(`${base}-PERP`);
        continue;
      }
      out.push(raw);
      continue;
    }

    // 3. Always keep trade keywords (with clean deduplication)!
    if (TRADE_KEYWORDS.has(low)) {
      if (low === 'no' && rawTokens[i + 1]?.toLowerCase() === 'stop' && out.join(' ').toLowerCase().includes('no stop')) {
        i++;
        continue;
      }
      if (low === 'no' && rawTokens[i + 1]?.toLowerCase() === 'target' && out.join(' ').toLowerCase().includes('no target')) {
        i++;
        continue;
      }
      if (low === 'out' && out.some((x) => /^(?:long|short|buy)$/i.test(x)) && !out.some((x) => /^margin$/i.test(x))) continue;
      if (low === 'but' && !out.some((x) => /^(?:all|everything)$/i.test(x))) continue;
      if (low === 'add' && rawTokens.some((x) => /^(?:long|short)$/i.test(x)) && !rawTokens.some((x) => /^margin$/i.test(x))) continue;
      if (low === 'half' && out.some((x) => x.toLowerCase() === 'half')) continue;
      if ((low === 'long' || low === 'short') && out.some((x) => x.toLowerCase() === low)) continue;
      if (low === 'long' && out.some((x) => x.toLowerCase() === 'buy')) {
        const idx = out.findIndex((x) => x.toLowerCase() === 'buy');
        out[idx] = 'long';
        continue;
      }
      if (low === 'buy' && out.some((x) => x.toLowerCase() === 'long')) continue;
      if (low === 'close' && out.some((x) => x.toLowerCase() === 'close')) continue;
      if (
        low === 'all' &&
        (out.some((x) => x.toLowerCase() === 'close') || out.some((x) => x.toLowerCase() === 'cancel')) &&
        !rawTokens.some((x) => /^(?:except|but|longs|shorts|buy|sell)$/i.test(x)) &&
        !(out.some((x) => x.toLowerCase() === 'close') && rawTokens.some((x) => /^orders?$/i.test(x)))
      ) {
        const singleNamedBases = new Set(
          rawTokens
            .map((x) => x.toLowerCase())
            .filter((xl) => lookup.exact.has(xl) && !/^(?:me|not|move|s)$/.test(xl))
            .map((xl) => lookup.toBase.get(xl) ?? xl),
        );
        if (singleNamedBases.size === 1) continue;
      }
      if (low === 'take' && /^(?:half|quarter|third|\d+%)$/.test(rawTokens[i + 1]?.toLowerCase() ?? '')) {
        out.push('close');
        continue;
      }
      out.push(low);
      continue;
    }

    // 4. Preserve "at" right before a limit price number ONLY after a trade verb/keyword has appeared!
    if (
      low === 'at' &&
      /^\$?\d/.test(rawTokens[i + 1] ?? '') &&
      out.some((x) => /^(?:long|short|buy|sell|bid|close|limit|stop|target|sl|tp)$/i.test(x)) &&
      !out.some((x) => /^(?:limit|at|stop|target|sl|tp)$/i.test(x))
    ) {
      out.push('at');
      continue;
    }

    // 5. ALWAYS PROTECT danger/veto/order-flag/exclusion words!
    if (PROTECTED_DANGER_WORDS.has(low) || PROTECTED_DANGER_WORDS.has(noApos) || PROTECTED_DANGER_WORDS.has(folded)) {
      out.push(raw);
      continue;
    }

    // 6. Drop known safe function words (articles, pronouns, prepositions, fillers)
    if (SAFE_FUNCTION_WORDS.has(low) || SAFE_FUNCTION_WORDS.has(noApos) || SAFE_FUNCTION_WORDS.has(folded)) {
      continue;
    }

    // 7. ALWAYS PROTECT unknown tokens that look like tickers, pairs, single letters, sit in an ASSET SLOT,
    //    immediately follow a bare unitless number (unknown units, fraction denominators, currencies, time units),
    //    OR sit in a GROUP-FILTER SLOT on a close/cancel-all line ("close all my stock positions", "close all my memecoins")!
    const prevOut = out.at(-1)?.toLowerCase() ?? '';
    const prevRaw = rawTokens[i - 1] ?? '';
    const prevRawLow = prevRaw.toLowerCase();
    const nextRawLow = (rawTokens[i + 1] ?? '').toLowerCase();
    const isAfterExcept = prevOut === 'except' || (out.includes('except') && !hasResolvedMarketOrAll);
    const isAfterBareNumber = /^\d+(?:\.\d+)?$/.test(prevRaw);
    const isCloseOrCancelAll =
      rawTokens.some((t) => /^(?:close|cancel|sell|exit)$/i.test(t)) &&
      rawTokens.some((t) => /^(?:all|everything|every|positions?|positionen|orders?|longs|shorts)$/i.test(t));
    const isGroupFilterSlot =
      isCloseOrCancelAll &&
      (/^(?:positions?|positionen|trades?|orders?|perps?|longs|shorts)$/.test(nextRawLow) ||
        /^(?:in|on|for|with|using|under|over|above|below|from|auf|mit|bei)$/.test(prevRawLow) ||
        (/^(?:all|every|my|the|meine\w*)$/.test(prevRawLow) &&
          rawTokens.slice(Math.max(0, i - 3), i).some((t) => /^(?:all|every|alle|saemtliche|sämtliche)$/i.test(t))));
    const isSingleLetter = low.length === 1;
    const isAllCapsTicker =
      !wholeUpper && /^[A-Z]{2,6}$/.test(raw) && !/^(?:US|UK|EU|OK|TV|AI|PC|PM|AM|HR|PNL|USD|USDC|USDT|SL|TP|BE|RR)$/.test(raw);
    const isTickerShape = /[:/]/.test(raw) || /-(?:perp|usdc|usdt)$/i.test(raw);
    const isUnresolvedAssetSlot =
      (!hasResolvedMarketOrAll && /^(?:long|short|buy|sell|close|flip|reverse|cancel|add)$/.test(prevOut)) ||
      (/^(?:long|short|buy|sell|close|flip|reverse|cancel)$/.test(prevOut) &&
        /^(?:long|short|buy|sell|close|flip|reverse|cancel|the|my|a|an|this|that|of|on|in|for|into|out)$/i.test(prevRawLow)) ||
      (/^(?:of|on|into)$/i.test(prevRawLow) && (prevOut.startsWith('$') || /^\d+(?:\.\d+)?$/.test(prevOut)));
    // NEVER drop an unrecognized word standing immediately before a trade verb ("avoid longing btc", "dread shorting eth", "postpone closing sol")!
    const next2RawLow = (rawTokens[i + 2] ?? '').toLowerCase();
    const isBeforeTradeVerb =
      /^(?:long|short|buy|sell|bid|close|exit|flip|reverse|cancel)$/.test(nextRawLow) ||
      (/^(?:from|of|to|on|into)$/.test(nextRawLow) && /^(?:long|short|buy|sell|bid|close|exit|flip|reverse|cancel)$/.test(next2RawLow));
    // NEVER drop an unknown word sitting unpunctuated immediately beside a resolved market name ("bitcoin cash", "ethereum classic", "wrapped bitcoin", "staked eth")!
    const isMarketAdjacent =
      (isResolvedMarketTok(prevRaw) || isResolvedMarketTok(rawTokens[i + 1] ?? '')) &&
      !SAFE_MARKET_ADJACENT.has(low) &&
      !SAFE_MARKET_ADJACENT.has(noApos) &&
      !SAFE_MARKET_ADJACENT.has(folded);
    // NEVER drop an unknown action verb sitting before a possessive position ("decrease/taper/lighten/unload/lower my btc long by $500")!
    const isPossessivePosActionSlot =
      !out.some((x) => /^(?:long|short|buy|sell|close|exit|flip|reverse|cancel|stop|target|limit|margin|leverage)$/i.test(x)) &&
      /^(?:my|the|this|that|mein\w*|den|die|das|\$?\d)/.test(nextRawLow) &&
      /\b(?:my|the|mein\w*|den|die)\s+(?:[a-z0-9:-]+\s+){1,2}(?:long|short|position|positionen)\b/i.test(s);

    if (
      isAfterExcept ||
      isAfterBareNumber ||
      isGroupFilterSlot ||
      isSingleLetter ||
      isAllCapsTicker ||
      isTickerShape ||
      isUnresolvedAssetSlot ||
      isBeforeTradeVerb ||
      isMarketAdjacent ||
      isPossessivePosActionSlot
    ) {
      out.push(raw);
      continue;
    }

    // 8. In genuine spoken prose where verb + market are already resolved and zero danger/ticker tokens are touched,
    //    safely drop open-vocabulary conversational chatter (e.g. "barking", "kitchen", "gorgeous", "whispering", "payroll")!
    if (isSpokenProse) {
      continue;
    }

    // Outside spoken prose (short terse typed lines), preserve unknown words so reader.ts refuses them transparently!
    out.push(raw);
  }

  return out.join(' ').replace(/\s+/g, ' ').trim();
}

/** Whether this word is a listed coin, by its ticker, its name or as dictation writes it. */
const isNamed = (w: string, lookup: ReturnType<typeof marketLookup>): boolean =>
  (lookup.exact.has(w) || w in WORD_HOMOPHONES) && !/^(?:me|not|move|s)$/.test(w) ? true : lookup.bases.has(w);
/**
 * "Buy 50 of ME": the four coins whose names the steps behind this one take for words go on under their market's own name. `ordinaryIn` has taken them out of
 * the list already where they are only words here.
 */
const coinByItsId = (text: string, lookup: ReturnType<typeof marketLookup>): string =>
  text.replace(/(?<![\w-])(\bof\s+|\$)?(me|not|move|s)\b(?![\w'’:-])/gi, (all, before: string | undefined, w: string) =>
    (before || (/^[A-Z]+$/.test(w) && text !== text.toUpperCase())) && lookup.hasPerp.has(w.toLowerCase())
      ? `${before === '$' ? '' : (before ?? '')}${w.toUpperCase()}-PERP`
      : all,
  );
/** "Buy half bitcoin", "long a quarter eth": a part of one coin, where nothing is held that it could be a part of. */
function partOfACoin(text: string, lookup: ReturnType<typeof marketLookup>): string {
  if (!/\b(?:buy|long)\b/i.test(text) || /\b(?:close|sell|short|exit|reduce|trim|cut)\b/i.test(text)) return text;
  return text.replace(
    /\b(?:an?\s+)?(half|quarter)\s+(?:an?\s+)?([a-z][\w-]*)\b(?!\s+(?:positions?|trades?|long|short|perp|orders?|bag|lot)\b)/gi,
    (all, part: string, coin: string) => (isNamed(coin.toLowerCase(), lookup) ? `${/^h/i.test(part) ? '0.5' : '0.25'} ${coin}` : all),
  );
}
/** "Put 500 in eth", "throw me 200 bucks into bitcoin": money goes in, so it is bought. */
const putIn = (text: string, lookup: ReturnType<typeof marketLookup>): string =>
  text.replace(
    /^(?:put|stick|throw|drop|park)\s+(?:me\s+)?\$?(\d+(?:\.\d+)?k?)(?:\s+(?:dollars?|bucks|usdc?))?\s+(?:in|into)\s+([a-z][\w-]*)(?=$|[\s,.!])/i,
    (all, n: string, coin: string) => (isNamed(coin.toLowerCase(), lookup) ? `buy $${n} ${coin}` : all),
  );

/**
 * Full spoken-trade normalization pipeline.
 */
export function normalizeSpoken(raw: string, all: readonly Market[], owns = false, nearMark?: (val: string) => boolean): SpokenOutcome {
  const trimmed = raw.replace(/\bnot (?:a )?financial advice\b|\b(?:nfa|dyor)\b/gi, ' ').trim();
  if (!trimmed) return { kind: 'ok', canonical: '', preFillers: '', fixes: [], meant: '' };

  const lookup = marketLookup(all);

  // Step 1: Exact bilingual numbers & fractions
  const numbered = compileSpokenNumbers(
    trimmed.replace(/…/g, '...').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–]/g, '-'),
    nearMark,
  );

  // Step 2: Shield pronoun "me" & possessive "'s"
  const shielded = putIn(partOfACoin(stripPronounMeAndContractions(coinByItsId(numbered, lookup)), lookup).trim(), lookup);

  // Step 3: Self-corrections, restarts & abort vetoes
  const again = restated(shielded, (w) => isNamed(w.toLowerCase(), lookup));
  if (again && 'ask' in again) return { kind: 'veto', field: 'size', words: again.ask, next: again.next, meant: null };
  const either = again ? null : eitherIn(shielded);
  if (either) {
    const { all, one, two } = either;
    return {
      kind: 'veto',
      field: 'size',
      words: `${one} or ${two}? Keep one.`,
      next: [one, two].map((n) => shielded.replace(all, n).replace(/\s+/g, ' ').trim()),
      meant: null,
    };
  }
  const corrected: ReturnType<typeof resolveSelfCorrections> = again ?? resolveSelfCorrections(shielded, lookup);
  if (corrected.abort) return { kind: 'veto', field: 'account', words: corrected.abort, next: [], meant: null };
  if (corrected.ambiguous)
    return { kind: 'veto', field: 'size', words: corrected.ambiguous.words, next: corrected.ambiguous.next, meant: null };

  // Step 4: Safe discourse idioms & pure-narrative preamble extraction
  const withoutRamble = stripSafeIdiomsAndPreamble(corrected.text, lookup.exact);

  // Step 5: Context-aware dictation homophones
  const { text: fixedDictation, fixes } = applyDictationHomophones(withoutRamble, lookup);

  // Step 6: Natural EN/DE trade phrase normalization
  const rewritten = rewriteNaturalClauses(fixedDictation, owns, lookup);

  // Step 7: Hard Safety Veto Scanner (runs BEFORE open-vocabulary chatter stripping!)
  const veto = scanSafetyVetoes(rewritten.text, fixedDictation, trimmed, lookup);
  // What still corrects itself wasn't read to its end, so nothing may be made of the words as they stand.
  const meant = corrects(fixedDictation) ? null : fixedDictation;
  if (veto) return { ...veto, meant: veto.words === NOT_MEANT ? null : meant };

  // Step 8: Open-vocabulary chatter filter with strict safety-token preservation
  const canonical = compileCanonical(rewritten.text, trimmed, lookup, rewritten.wantsSpot, rewritten.wantsPerp);

  return {
    kind: 'ok',
    canonical,
    preFillers: rewritten.text,
    fixes,
    meant,
    ...(again ? { turned: true as const } : {}),
    ...(rewritten.wantsSpot ? { ownsSpot: true } : {}),
  };
}
