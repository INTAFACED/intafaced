/**
 * Which of their trades, said by what they are: "my two best performers", "den Short, der Geld kostet", "leave the DOGE, close the other shorts", "get me out
 * of anything without a stop". Up or down, winning or losing, crypto or stocks, with a stop or without, the first by some figure, how many, and which not:
 * together they are a set, and their account says what is in it. Each word has to be one of these, or part of the deed. With any other, nothing comes of it.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import { ZERO, type Mine, type Pos } from './seen';
import { take } from './talk-words';
import type { Market } from '../../plug';

const baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  g = (body: string): RegExp => patterned(`(?<![\\p{L}\\d¤])(?:${body})(?![\\p{L}\\d])`, 'giu'),
  NAME = patterned(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'giu');
const N = '(?<n>two|three|both|beiden?|zwei|drei|2|3)',
  MOST = '(?:biggest|largest|worst|größte[nmrs]?|schlimmste[nmrs]?|schlechteste[nmrs]?|dickste[nmrs]?)',
  LOST =
    '(?:losing(?: money)?|losers?|loss(?:es)?|in the red|under ?water|red|(?:going|running|moving) against me|gegen mich (?:läuft|laufen|geht|gehen)|im minus|im verlust|ins minus|verlierern?|verluste?|rote[nrs]?|(?:mich )?geld kostet|kostet (?:mich )?geld|cost(?:s|ing)? me(?: money)?|bleeding|negativen?|mit verlust|minus)',
  WON =
    '(?:winning|winners?|in (?:the )?(?:profit|green|black)|mak(?:es|ing) (?:me )?money|earning(?: money)?|(?:mir )?geld bringt|bringt (?:mir )?geld|im plus|im gewinn|gewinnern?|grüne[nrs]?|green|mit gewinn|positiven?|profitable|gains?|performers?)',
  STOP = '(?:an? |any |einen |nen |the |den )?(?:stopp?s?(?:[- ]?loss(?:es)?)?|protection|absicherung)',
  AIM = '(?:an? |any |ein |einen |the |das )?(?:targets?|ziel|kursziel|take[- ]?profits?)',
  NO =
    "(?:without|with no|has no|have no|has not|hasn[’']?t(?: got)?|haven[’']?t(?: got)?|doesn[’']?t have|don[’']?t have|got no|lack(?:s|ing)?|ohne|kein(?:en)?)",
  HAS = '(?:with|has|have|has got|have got|mit)',
  TAIL = '(?: (?:on them|in place|hat|haben|drin|gesetzt|yet|set|on|on it|ist|steht))*';
/** The words for each, the longer ones first. */
const SAID: readonly (readonly [RegExp, string])[] = [
  [g(`${NO} ${STOP}${TAIL}`), 'nostop'],
  [g(`${NO} ${AIM}${TAIL}`), 'noaim'],
  [
    g(
      `(?:bei denen|wo|die) (?:schon |bereits )?(?:einen? |nen )?(?:stopp?|absicherung) (?:schon |bereits )?(?:gesetzt |drin )?(?:ist|sind|steht|haben|hat)`,
    ),
    'stop',
  ],
  [g(`(?:which |that |die )?(?:already |schon |bereits )?${HAS} (?:already |schon |bereits )?${STOP}${TAIL}`), 'stop'],
  [g(`${HAS} ${AIM}${TAIL}`), 'aim'],
  [g('(?:mit )?(?:dem |the |with the |has the |hat den )?(?:highest|most|strongest|craziest|biggest|fattest|wildest|heaviest|höchste[nmr]?|stärkste[nmr]?|größte[nmr]?|meiste[nmr]?|fetteste[nmr]?|dickste[nmr]?|krasseste[nmr]?|heftigste[nmr]?|verrückteste[nmr]?) (?:leverage|hebel)(?: hat)?|most leveraged|am (?:höchsten|stärksten) gehebelt'), 'toplev'], // prettier-ignore
  [g('(?:mit )?(?:dem |the |with the |has the |hat den )?(?:lowest|least|smallest|niedrigste[nmr]?|kleinste[nmr]?|geringste[nmr]?) (?:leverage|hebel)(?: hat)?|least leveraged'), 'lowlev'], // prettier-ignore
  [g(`(?:has |have |hat |is |that[’']?s )?(?:lost|losing|costing|down|verloren|verliert)(?: me)? (?:the )?(?:most|meiste)(?: money| geld)?(?: hat)?|(?:am meisten|das meiste(?: geld)?) (?:verliert|verloren(?: hat)?|kostet|im minus(?: ist| liegt)?)`), 'toploss'], // prettier-ignore
  [g(`(?:has |have |hat |is |that[’']?s )?(?:made|making|earned|up|gewonnen)(?: me)? (?:the )?(?:most|meiste)(?: money| geld)?|(?:am meisten|das meiste(?: geld)?) (?:bringt|gebracht(?: hat)?|verdient|gewinnt|im plus(?: ist| liegt)?)`), 'topwin'], // prettier-ignore
  [g(`${MOST} ${N} ${LOST}|${N} ${MOST} ${LOST}`.replace('(?<n>two|three|both|beiden?|zwei|drei|2|3) (?:biggest', '(?<m>two|three|both|beiden?|zwei|drei|2|3) (?:biggest')), 'toploss'], // prettier-ignore
  [g(`${MOST} ${LOST}`), 'toploss'],
  [g(`(?:biggest|largest|größte[nmrs]?|beste[nmrs]?|best) ${WON}`), 'topwin'],
  [g('(?:kleinste[nmrs]?|smallest) (?:losers?|verlierern?|loss)'), 'lowloss'],
  [g('(?:kleinste[nmrs]?|smallest) (?:winners?|gewinnern?|gain|profit)'), 'lowwin'],
  [g('worst|cruell?est|nastiest|schlechteste[nmrs]?|schlimmste[nmrs]?'), 'toploss'],
  [g('best|beste[nmrs]?|kindest|sweetest'), 'topwin'],
  [
    g(
      'oldest|älteste[nmrs]?|open (?:the )?longest|am längsten offen|(?:i )?opened first|(?:ich )?zuerst eröffnet(?: habe)?|(?:i )?opened (?:the )?earliest',
    ),
    'old',
  ],
  [
    g(
      'newest|latest|most recent|youngest|neueste[nmrs]?|jüngste[nmrs]?|(?:i )?opened (?:most recently|last)|(?:ich )?zuletzt eröffnet(?: habe)?',
    ),
    'new',
  ],
  [g(LOST), 'lose'],
  [g(WON), 'win'],
  [g('(?:crypto|krypto)s?'), 'crypto'],
  [g('stocks?|shares?|aktien?'), 'stock'],
  [g('index|indices|indizes|indexes'), 'index'],
  [g('metals?|metalle?'), 'metal'],
  [g('only|sole|einzige[nrms]?'), 'only'],
  [g('longs?'), 'long'],
  [g('shorts?'), 'short'],
];
const DEEDS: readonly (readonly [RegExp, 'close' | 'half' | 'flip'])[] = [
  [
    g('halve|halbier(?:e|en|t)?|(?:cut |close |sell |take )?(?:in )?half(?: of| off)?|(?:zur |die |auf die |um die )?hälfte(?: von)?|halb'),
    'half',
  ],
  [g('flip|reverse|turn(?: (?:them|it))? (?:around|round)|umdreh(?:e|en)?|dreh(?:e|en)?(?:.*(?= um(?!\\p{L})))? um'), 'flip'],
  [g('close[sd]?|closing|shut(?: down)?|exit|get (?:me |us )?out(?: of)?|get rid of|(?:has|have|needs?) to go|must go|muss weg|kill|dump|end|finish(?: off)?|ditch|scrap|drop|cut|bin|raus(?:nehmen)?|zu(?:machen)?|weg|dicht(?:machen)?|schlie(?:ß|ss)(?:e|en|t)?|beende(?:n|t)?|glattstellen|auflösen|out(?: of)?|mach(?:e|en)?|off|stoßen'), 'close'], // prettier-ignore
];
const FILL =
    /^(?:my|the|of|an?|that|which|who|is|are|it|its|them|me|please|bitte|right|ok|okay|so|and|und|also|der|die|das|de[nmr]|was|ist|sind|mir|mich|mal|just|now|jetzt|one|ones|trades?|positions?|positionen|bets?|deals?|geschäfte?n?|wetten?|mein(?:e[nmrs]?)?|von|vom|on|in|to|this|these|those|dies(?:e[nmrs]?)?|genau|sie|du|läuft|laufen|liegt|liegen|steht|stehen|macht|machen|gerade|currently|right|open|offene[nmrs]?|only|nur|i|ich|want|will|gleich|sofort|then|dann|einfach|bei|welche[rs]?|aber|but|well|hey|all[- ]?together|for|komplett|completely)$/iu,
  EVERY = g('all|alle[nmrs]?|alles|everything|anything|any|each|every|jede[nmrs]?|whatever'),
  PLURAL = g(
    'trades|positions|positionen|bets|deals|geschäfte|wetten|ones|longs|shorts|winners|losers|gewinnern?|verlierern|cryptos|stocks|aktien|performers|those|these',
  ),
  REST = g('(?:the )?(?:other|others|rest|remaining|anderen?|übrigen?|restlichen?)'),
  COUNT = g('two|three|four|five|both|beiden?|zwei|drei|vier|fünf'),
  HOW_MANY: Readonly<Record<string, number>> = { two: 2, both: 2, beide: 2, beiden: 2, zwei: 2, '2': 2, three: 3, drei: 3, '3': 3, four: 4, vier: 4, five: 5, fünf: 5 }; // prettier-ignore
const STAYING =
    '(?:stays?|stay|survives?|bleib(?:t|en)|remains?|can (?:wait|stay)|(?:darf|dürfen|soll|sollen|kann|können) (?:offen |weiter ?)?(?:bleiben|laufen)|is left|keeps? running|läuft weiter)(?: (?:open|offen|running|as (?:it is|they are)|drin|stehen|put|laufen))?',
  X = '(?<x>[^.,;:!?\\d]{2,60}?)',
  /** What is not to go, in the ways it is said. `only`: everything beside it goes. */
  KEPT: readonly (readonly [RegExp, boolean])[] = [
    [patterned(`(?<!\\p{L})(?:only|nur|just) ${X} ${STAYING}(?!\\p{L})`, 'iu'), true],
    [
      patterned(`(?<!\\p{L})(?:only|nur|just) (?:keep ${X}(?=[.,;:!?]|$| and | und )|${X.replace('<x>', '<y>')} behalten(?!\\p{L}))`, 'iu'),
      true,
    ],
    [
      patterned(
        `(?<!\\p{L})(?:(?:and|but|und|aber) )?(?:leav(?:e|ing)|keep(?:ing)?|lass(?:e|t|en)?|behalte?|let(?:ting)?|except(?: for)?|bar|apart from|other than|außer|ausser|bis auf|(?:but |aber )?(?:not|nicht)) ${X}(?: (?:alone|open|running|run|be|untouched|as (?:it is|they are)|laufen|offen|stehen|in ruhe|behalten))*(?=[.,;:!?]|$| and | und | but | aber )`,
        'iu',
      ),
      false,
    ],
    [patterned(`(?:^|[,;.:] ?|(?:and|but|und|aber|while) )${X} (?:${STAYING}|behalten|behalte ich)(?!\\p{L})`, 'iu'), false],
  ];
const isStock = (id: string): boolean => id.includes(':') && !/GOLD|SILVER|OIL|CL|GAS|SP500|XYZ100|COPPER|PLAT|PALL/.test(id);

interface Set_ {
  readonly of: readonly Pos[];
  /** Nothing but filling words was said of them. */
  readonly bare: boolean;
  readonly many: boolean;
  /** Something sets them apart: a side, a kind, what they earn. */
  readonly apart: boolean;
}
/** The trades a phrase stands for, or null where a word in it is none of these. */
function described(s: Mine, phrase: string, minus: readonly Pos[]): Set_ | null {
  let left = ` ${phrase.toLowerCase().replace(/[.,;:!?"“”„()—–]/g, ' ').replace(/\s+/g, ' ')} `; // prettier-ignore
  const is = new Set<string>();
  let n: number | null = null;
  for (const [said, mark] of SAID)
    left = left.replace(said, (...found) => {
      const at = found.at(-1) as Record<string, string | undefined> | undefined,
        many = typeof at === 'object' ? (at['n'] ?? at['m']) : undefined;
      if (many) n = HOW_MANY[many] ?? null;
      is.add(mark);
      return ' ';
    });
  const whole = `${phrase.toLowerCase()} `,
    every = whole.match(EVERY) !== null,
    many = every || whole.match(PLURAL) !== null,
    rest = left.match(REST) !== null;
  left = left.replace(REST, ' ').replace(EVERY, ' ').replace(g('whichever|which'), ' ');
  left = left.replace(COUNT, (x) => {
    n = HOW_MANY[x.trim()] ?? n;
    return ' ';
  });
  if (!(left.match(/[\p{L}\d$%']+/gu) ?? []).every((x) => FILL.test(x))) return null;
  if ((is.has('long') && is.has('short')) || (is.has('win') && is.has('lose')) || (is.has('crypto') && is.has('stock'))) return null;
  let of = s.pos.filter(
    (p) =>
      !minus.includes(p) &&
      (!is.has('long') || p.dir === 1) &&
      (!is.has('short') || p.dir === -1) &&
      (!is.has('win') || (p.profit ?? ZERO) > ZERO) &&
      (!is.has('lose') || (p.profit ?? ZERO) < ZERO) &&
      (!is.has('crypto') || !p.market.includes(':')) &&
      (!is.has('stock') || isStock(p.market)) &&
      (!is.has('index') || /SP500|XYZ100|JP225|KR200/.test(p.market)) &&
      (!is.has('metal') || /GOLD|SILVER|COPPER|PLAT|PALL/.test(p.market)) &&
      (!is.has('stop') || p.stop !== null) &&
      (!is.has('nostop') || p.stop === null) &&
      (!is.has('aim') || p.target !== null) &&
      (!is.has('noaim') || p.target === null),
  );
  const ranks = [...is].filter((x) => /^(?:top|low|old|new)/.test(x));
  if (ranks.length > 1) return null;
  if (ranks.length) {
    const by = ranks[0]!,
      lost = by.endsWith('loss'),
      worth = (p: Pos): bigint | null =>
        by.endsWith('lev')
          ? by === 'toplev'
            ? p.lev
            : -p.lev
          : by === 'old' || by === 'new'
            ? p.since === undefined
              ? null
              : BigInt(by === 'new' ? p.since : -p.since)
            : p.profit === undefined || (lost ? p.profit >= ZERO : p.profit <= ZERO)
              ? null
              : (lost ? -p.profit : p.profit) * (by.startsWith('top') ? 1n : -1n);
    if ((by === 'old' || by === 'new') && of.some((p) => worth(p) === null)) return null;
    const sorted = of
        .flatMap((p) => {
          const v = worth(p);
          return v === null ? [] : [{ p, v }];
        })
        .sort((a, b) => (a.v > b.v ? -1 : a.v < b.v ? 1 : 0)),
      count = n ?? 1;
    // As many as were asked for, and nobody else just as far.
    if (sorted.length < count || (sorted[count] && sorted[count].v === sorted[count - 1]!.v)) return null;
    // "The worst ones": how many of them?
    if (n === null && whole.match(PLURAL) && !/(?<!\p{L})(?:of|von|unter|among)(?!\p{L})/u.test(whole)) return null;
    of = sorted.slice(0, count).map((x) => x.p);
    return { of, bare: false, many: count > 1, apart: true };
  }
  if ((n !== null && n !== of.length) || (is.has('only') && of.length !== 1)) return null;
  return { of, bare: is.size === 0 && !rest && !(every && minus.length > 0), many: many || n !== null || rest, apart: is.size > 0 };
}

const REST_OF = '(?:other |anderen |übrigen |remaining |restlichen )?(?:two |three |four |five |zwei |drei |vier |fünf |rest )?';
/** "… leaving the four middle ones running": nobody spoke of them, so they stay anyway. */
const OTHERS_STAY = patterned(
    `[,;]? (?:and |und )?(?:(?:leav(?:e|ing)|keep(?:ing)?|lass(?:e|t)?) (?:the |die )${REST_OF}(?:middle )?(?:ones |trades |positions |in the middle |in der mitte )?(?:running|open|alone|laufen|offen|in ruhe)|(?:the|die) ${REST_OF}(?:in der mitte |in the middle |middle ones )?(?:bleiben|stay|remain|bleibt|stays)(?: (?:offen|open|running|laufen))?)(?=[\\s.!]*$)`,
    'iu',
  ),
  TOGETHER = g('(?:both )?(?:at the same time|at once|in one go|gleichzeitig|auf einmal|in einem rutsch)'),
  /** "Except my two biggest winners, Bitcoin and Solana": their names say it. */
  BY_NAME = patterned(
    `(?<=(?:except(?: for)?|außer|ausser|bis auf|apart from) )(?:my |mein\\p{L}* |the |den |die )?(?:two|three|zwei|drei|beiden) (?:\\p{L}+ ){0,2}(?:winners?|losers?|gewinnern?|verlierern?|trades?|positions?|positionen|longs?|shorts?)[,:]? (?=(?:${NAMES})(?!\\p{L}))`,
    'iu',
  );
/** Said beside it, and changes nothing: they are the ones that are open now. */
const ADDED = g('currently|derzeit|momentan|aktuell|zurzeit|at the moment|right now|(?:that )?(?:i have|i hold|i[’\']ve got|ich habe|ich halte)(?= (?:that|which|die|der|without|with|ohne|mit)(?!\\p{L}))'); // prettier-ignore
export function which(s: Mine, all: readonly Market[], whole: string): string {
  const now = picksOf(s, all, whole.replace(ADDED, ' ').replace(/ {2,}/g, ' '));
  return now === whole.replace(ADDED, ' ').replace(/ {2,}/g, ' ') ? whole : now;
}
function picksOf(s: Mine, all: readonly Market[], sentence: string): string {
  if (s.unread || s.pos.length < 2 || sentence.length > 180 || /\?\s*$|\d/.test(sentence)) return sentence;
  if (
    g('coins?|münzen|spot|orders?|aufträge?|auftrag|margin|sicherheit|if|wenn|when|sobald|falls|proceeds|erlös|buy|kauf\\p{L}*').test(
      sentence,
    )
  )
    return sentence;
  const theirs = (said: string): Pos[] | null => {
    const found = [...said.matchAll(NAME)].map((m) => {
      const is = new Set(take(`my ${m[0]}`, all).coins.flatMap((c) => c.ms.map((x) => baseOf(x.id))));
      return s.pos.find((p) => is.has(baseOf(p.market))) ?? null;
    });
    return found.some((p) => p === null) ? null : (found as Pos[]);
  };
  let main = sentence.replace(OTHERS_STAY, '').replace(TOGETHER, ' ').replace(BY_NAME, ''),
    byKind = false,
    kept: Pos[] = [],
    only = false;
  for (const [said, alone] of KEPT) {
    const m = said.exec(main);
    if (!m) continue;
    const x = m.groups!['x'] ?? m.groups!['y'] ?? '',
      named = theirs(x);
    if (!named) return sentence;
    const left = x.replace(NAME, ' ');
    // "The Ether short": what is said beside the name has to be so.
    const as = described(s, left, []);
    if (!as) return sentence;
    if (named.length ? named.some((p) => !as.of.includes(p)) : as.bare) return sentence;
    kept = [...kept, ...(named.length ? named : as.of)];
    byKind = !named.length;
    only ||= alone;
    main = `${main.slice(0, m.index)} , ${main.slice(m.index + m[0].length)}`;
    break;
  }
  // The ones that go are said by what they are. With their names they have readers of their own.
  if ([...main.matchAll(NAME)].length) return sentence;
  let deed: 'close' | 'half' | 'flip' | null = null,
    left = ` ${main.toLowerCase().replace(/\s+/g, ' ')} `;
  // A stop or a target that is only spoken of ("anything without a stop") is no deed, and "in the red" is no "red".
  for (const [said, does] of DEEDS) {
    const now = left.replace(said, ' ');
    if (now !== left) deed ??= does;
    left = now;
  }
  if (!deed && only && kept.length) deed = 'close';
  if (!deed) return sentence;
  // "My only stock trade and my only index trade", "the share and the metal trade": one of each.
  if (!kept.length) {
    const two = left.replace(/(?<!\p{L})(?:together|beide|both|zusammen)(?!\p{L})/giu, ' ').split(/(?<!\p{L})(?:and|und)(?!\p{L})/iu),
      each = two.length === 2 ? two.flatMap((x) => described(s, x, []) ?? []) : [];
    if (each.length === 2 && each.every((x) => x.apart && x.of.length === 1) && each[0]!.of[0] !== each[1]!.of[0])
      return each
        .map(({ of: [p] }) => `${deed === 'half' ? 'close half of' : deed} my ${baseOf(p!.market)} ${p!.dir === 1 ? 'long' : 'short'}`)
        .join(' and ');
  }
  // "Of the three longs only Nvidia survives, close the other two": how many of them there were, and how many go.
  const parts = left.split(/[,;.:!]/).filter((x) => x.trim()),
    sets = parts.map((x) => described(s, x.replace(COUNT, ' '), []));
  if (sets.some((x) => x === null)) return sentence;
  const counted = [...left.matchAll(COUNT)].map((m) => HOW_MANY[m[0].trim()]!),
    ranked = /(?<!\p{L})(?:worst|best|biggest|größte\p{L}*|beste\p{L}*|schlechteste\p{L}*|schlimmste\p{L}*)(?!\p{L})/u.test(left),
    one = described(s, kept.length ? left.replace(COUNT, ' ') : left, kept);
  if (!one || one.bare || !one.of.length || one.of.length > 5) return sentence;
  if (kept.length && !ranked && counted.length) {
    const before = one.of.length + kept.length;
    if (!counted.every((n) => n === before || n === one.of.length)) return sentence;
  }
  if (one.of.length > 1 && !one.many) return sentence;
  // "One of my longs" is none of them yet, and never all.
  if (
    one.of.length > 1 &&
    /(?<!\p{L})(?:one|some|any|eine[nrms]?|einige|paar|few) (?:of|von|my|mein\p{L}*|the|der|den)(?!\p{L})/iu.test(sentence)
  )
    return sentence;
  // All of them but these has its own words.
  if (deed === 'close' && !one.apart && kept.length + one.of.length === s.pos.length)
    return byKind ? `close everything except ${kept.map((p) => baseOf(p.market)).join(' and ')}` : sentence;
  const says = { close: 'close my', half: 'close half of my', flip: 'flip my' }[deed];
  return one.of
    .map((p) => `${says} ${baseOf(p.market)} ${p.dir === 1 ? 'long' : 'short'}`)
    .join(', ')
    .replace(/, (?=[^,]*$)/u, ' and ');
}
