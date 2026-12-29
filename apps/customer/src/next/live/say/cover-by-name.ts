/**
 * Whatever is said around the order, or of it by another name, put by its own: "half my oldest trade and move the stop to entry", "my top winner and my
 * worst loser", "300 of my 900 XRP", "instead of closing my Ether long, cut its leverage", "… and grab BNB, no, skip BNB". Which trade that is stands in
 * their account, and only one may fit. An alert behind an order is read on its own. Nothing that says something of the order is ever left out here: what
 * goes is what was taken back, or what was to stay as it is.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';
import { parse, ZERO, type Amount, type Mine, type Pos } from './seen';
import { take } from './talk-words';

const re = (body: string, flags = 'iu'): RegExp => patterned(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, flags),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  MY = '(?:my|the|mein(?:e[nmrs]?)?|de[nmr]|die|das)',
  TRADE = '(?:trades?|positions?|positionen?|bets?|wetten?)',
  NAME = `(?!coins?(?!\\p{L}))${NAMES}`,
  FIG = '\\d[\\d.,]*\\d|\\d';
const made = (p: Pos): Amount | null => p.profit ?? null,
  minus = (a: Amount | null): Amount | null => (a === null ? null : -a),
  won = (p: Pos): Amount | null => ((made(p) ?? ZERO) > ZERO ? made(p) : null),
  lost = (p: Pos): Amount | null => ((made(p) ?? ZERO) < ZERO ? minus(made(p)) : null);
interface Top {
  readonly said: RegExp;
  by(p: Pos): Amount | null;
}
const MOST = '(?:biggest|largest|best|top|größte[nrms]?|beste[nrms]?|dickste[nrms]?|fetteste[nrms]?)',
  WORST = '(?:biggest|largest|worst|schlimmste[nrms]?|größte[nrms]?|schlechteste[nrms]?|dickste[nrms]?|übelste[nrms]?)',
  OPEN = '(?:(?:open|current|running|offene[nrms]?|laufende[nrms]?) )?';
/** One trade, by the thing it has more of than any other. */
const TOPS: readonly Top[] = [
  {
    said: re(`${MY} (?:oldest|älteste[nrms]?) ${OPEN}(?<k>${TRADE}|longs?|shorts?)`, 'giu'),
    by: (p) => (p.since === undefined ? null : BigInt(-p.since)),
  },
  {
    said: re(`${MY} (?:newest|latest|youngest|most recent|neueste[nrms]?|jüngste[nrms]?) ${OPEN}(?<k>${TRADE}|longs?|shorts?)`, 'giu'),
    by: (p) => (p.since === undefined ? null : BigInt(p.since)),
  },
  { said: re(`${MY} ${MOST} ${OPEN}(?:winner|gewinner|gewinntrade|winning ${TRADE})`, 'giu'), by: won },
  { said: re(`${MY} ${WORST} ${OPEN}(?:loser|verlierer|verlusttrade|losing ${TRADE})`, 'giu'), by: lost },
  {
    said: re(
      `(?:${MY} )(?<k>${TRADE}|longs?|shorts?),? (?:(?:that|which)(?:[’']s| is)?|der|die) (?:(?:mir|me|gerade|grad|aktuell|currently|right now) )*(?:am meisten (?:verlust|minus)(?: (?:macht|bringt|einfährt|schreibt|ist))?|am tiefsten im minus (?:ist|steht|hängt)|losing (?:me )?(?:the )?most(?: money)?|costing (?:me )?(?:the )?most(?: money)?|most in the red)`,
      'giu',
    ),
    by: lost,
  },
  {
    said: re(
      `(?:${MY} )(?<k>${TRADE}|longs?|shorts?)(?:,? (?:with|mit|that has|der|die))? (?:the |de[mnr] )?(?:highest|most|biggest|höchsten|größten) (?:leverage|hebel)(?: (?:hat|fährt|läuft))?|${MY} (?:highest|most|höchst)[- ](?:leverage[d]?|gehebelte[nrms]?) (?<k2>${TRADE}|longs?|shorts?)`,
      'giu',
    ),
    by: (p) => p.lev,
  },
  {
    said: re(
      `(?:${MY} )(?<k>${TRADE}|longs?|shorts?)(?:,? (?:with|mit|that has|der|die))? (?:the |de[mnr] )?(?:lowest|least|smallest|niedrigsten|kleinsten) (?:leverage|hebel)(?: (?:hat|fährt|läuft))?|${MY} (?:lowest|least)[- ]leverage[d]? (?<k2>${TRADE}|longs?|shorts?)`,
      'giu',
    ),
    by: (p) => -p.lev,
  },
];
function tops(s: Mine, sentence: string): string {
  if (s.unread || s.pos.length < 2) return sentence;
  let out = sentence;
  for (const top of TOPS)
    out = out.replace(top.said, (...a) => {
      const whole = a[0] as string,
        g = a.at(-1) as Record<string, string | undefined>,
        k = g['k'] ?? g['k2'] ?? '';
      // "My two oldest trades" are two of them.
      if (/^(?:trades|positions|positionen|bets|wetten|longs|shorts)$/iu.test(k)) return whole;
      const those = s.pos.filter((p) => (/^long/iu.test(k) ? p.dir === 1 : /^short/iu.test(k) ? p.dir === -1 : true)),
        by = those.map((p) => top.by(p));
      if (/since/.test(String(top.by)) && by.some((x) => x === null)) return whole;
      const known = by.filter((x): x is Amount => x !== null),
        most = known.reduce<Amount | null>((x, y) => (x === null || y > x ? y : x), null);
      if (most === null || known.filter((x) => x === most).length !== 1) return whole;
      const p = those[by.indexOf(most)]!;
      return /^(?:mein|de|die|das)/iu.test(whole)
        ? `meinen ${baseOf(p.market)}-${p.dir === 1 ? 'Long' : 'Short'}`
        : `my ${baseOf(p.market)} ${p.dir === 1 ? 'long' : 'short'}`;
    });
  return out;
}

const ids = (name: string, all: readonly Market[]): Set<string> =>
    new Set(take(`my ${name}`, all).coins.flatMap((c) => c.ms.map((m) => baseOf(m.id)))),
  figure = (x: string): Amount | null => {
    const n = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(x) ? x.replace(/,/g, '') : x.replace(',', '.');
    return /^\d+(?:\.\d+)?$/.test(n) ? parse(n) : null;
  };
/** "6 of my 12 spot SOL", "all 45 of my Link coins": how many there are is how many they have, and says nothing more. */
const OF_SO_MANY = patterned(
    `(?<![\\p{L}\\d.,$])(?<n>(?:${FIG})|all|alle|half|die hälfte|halbe) (?:(?:of|von|aus) )?(?<my>my|mein(?:e[nmrs]?)?) (?<all>${FIG}) (?<r>(?:real|actual|spot|echten?|physical)[- ])?(?<x>${NAME})(?:s(?!\\p{L}))?(?<c>[- ](?:coins?|münzen|tokens?))?(?![\\p{L}\\d]|[- ](?:long|short|trade))`,
    'giu',
  ),
  ALL_SO_MANY = patterned(
    `(?<![\\p{L}\\d.,$])(?:all|alle|sämtliche) (?<all>${FIG})(?: of)?(?: (?:my|mein(?:e[nmrs]?)?))? (?<r>(?:real|actual|spot|echten?|physical)[- ])?(?<x>${NAME})(?:s(?!\\p{L}))?[- ](?:coins?|münzen|tokens?)(?!\\p{L})`,
    'giu',
  );
function counted(s: Mine, all: readonly Market[], typed: string): string {
  if (s.coinsUnread || !s.coins.length) return typed;
  const theirs = (x: string, n: string): string | null => {
    const is = ids(x, all),
      c = s.coins.find((k) => is.has(baseOf(k.market)));
    return c && figure(n) === c.amount ? baseOf(c.market) : null;
  };
  const sentence = /\d/.test(typed) ? typed : compileSpokenNumbers(typed),
    out = sentence
      .replace(OF_SO_MANY, (...a) => {
        const g = a.at(-1) as Record<string, string | undefined>,
          base = theirs(g['x']!, g['all']!),
          n = /^(?:half|die hälfte|halbe)$/iu.test(g['n']!) ? 'half' : /^all/iu.test(g['n']!) ? 'all' : g['n']!;
        return base ? `${n} of my ${base} coins` : (a[0] as string);
      })
      .replace(ALL_SO_MANY, (...a) => {
        const g = a.at(-1) as Record<string, string | undefined>,
          base = theirs(g['x']!, g['all']!);
        return base ? `all of my ${base} coins` : (a[0] as string);
      });
  return out === sentence ? typed : out;
}

/** "…, keeping my 0.6 spot Eth", "nur meine 0,6 Spot-Eth behalt ich": it stays, where nothing before it was about that one. */
const KEPT_TAIL = patterned(
    `,? (?:(?:and|but|und|aber|while|nur|only) )*(?:(?:keep(?:ing)?|leav(?:e|ing)|hold(?:ing)?(?: on to)?|behalte?|lass) (?<a>(?:[^,;:.!?]|(?<=\\d)[.,](?=\\d)){2,50}?)(?: (?:alone|untouched|as (?:it is|they are)|where (?:it is|they are)|liegen|in ruhe))?|(?<b>${MY} (?:[^,;:!?]|(?<=\\d),(?=\\d)){2,40}?) (?:behalte? ich|bleib(?:t|en)(?: (?:liegen|da))?|stays?(?: put)?|stay))[\\s.!]*$`,
    'iu',
  ),
  KEPT_HEAD = patterned(
    `^(?:keep|leave|hold on to|lass|behalte?) (?<a>[^,;:.!?]{2,40}?(?:coins?|münzen))(?: (?:alone|untouched|sitting|liegen|in ruhe|where they are|as they are))*(?: (?:in|on|im) (?:my |the |meinem |meiner )?(?:wallet|account|konto|depot))?,? (?:and |und |but |aber )?(?:just |only |nur )*(?=(?:close|shut|exit|schlie(?:ß|ss)|mach|beende|kill|flatten)(?:e|en)? )`,
    'iu',
  ),
  KEPT_FRAME = re(`${MY}|and|und|\\d[\\d.,]*|real|actual|spot|echten?|coins?|münzen|tokens?|all|alle|of|von`, 'giu');
const basesOf = (x: string, all: readonly Market[]): Set<string> =>
  new Set([...x.matchAll(re(NAME, 'giu'))].flatMap((m) => [...ids(m[0], all)]));
function keeps(s: Mine, all: readonly Market[], sentence: string): string {
  const only = (x: string): boolean => !/\p{L}/u.test(x.replace(re(`${NAME}s?`, 'giu'), ' ').replace(KEPT_FRAME, ' ')),
    head = KEPT_HEAD.exec(sentence);
  if (
    head &&
    only(head.groups!['a']!) &&
    basesOf(head.groups!['a']!, all).size &&
    re(`${TRADE}|longs?|shorts?`).test(sentence.slice(head[0].length))
  )
    return sentence.slice(head[0].length);
  // "Close my oldest and my newest trade, keeping the middle four": the others, and so many there are.
  const rest = /,? (?:(?:and|but|und|aber) )?(?:keep(?:ing)?|leav(?:e|ing)|behalte?) (?:the |die )?(?:middle|other|others|rest|mittleren|anderen|restlichen)(?: (?<n>\d|two|three|four|five|zwei|drei|vier|fünf))?(?: (?:trades?|open|running|alone|offen|laufen))*[\s.!]*$/iu.exec(sentence) ?? /,? (?:(?:and|but|und|aber) )?(?:the |die )(?:middle|other|others|rest|mittleren|anderen|restlichen)(?: (?<n>\d|two|three|four|five|zwei|drei|vier|fünf))? (?:bleiben|stays?|bleibt)(?: (?:open|running|offen|laufen|stehen))*[\s.!]*$/iu.exec(sentence); // prettier-ignore
  if (rest) {
    const front = sentence.slice(0, rest.index),
      n = rest.groups!['n'] && ({ two: 2, zwei: 2, three: 3, drei: 3, four: 4, vier: 4, five: 5, fünf: 5 }[rest.groups!['n'].toLowerCase()] ?? Number(rest.groups!['n'])), // prettier-ignore
      gone = s.pos.filter((p) => basesOf(front, all).has(baseOf(p.market))).length;
    if (gone && (!n || s.pos.length - gone === n) && !re('all|alle|everything|alles|every').test(front)) return front;
  }
  const tail = KEPT_TAIL.exec(sentence);
  if (!tail) return sentence;
  const kept = (tail.groups!['a'] ?? tail.groups!['b'])!,
    front = sentence.slice(0, tail.index),
    [stays, goes] = [basesOf(kept, all), basesOf(front, all)];
  return only(kept) && stays.size && goes.size && ![...stays].some((x) => goes.has(x)) && !re('all|alle|everything|alles|every|both|beide').test(front.replace(/(?:all|alle) (?:of )?(?:my|mein\p{L}*) (?:\p{L}+ )?coins/giu, '')) // prettier-ignore
    ? front
    : sentence;
}

/** "Instead of closing my Ether long, cut its leverage": what isn't done is left out, and "its" gets the name. */
const INSTEAD = patterned(
    `^(?:instead of|rather than) (?:\\p{L}+ing )(?<x>(?:[^,;:.!?]|(?<=\\d)[.,](?=\\d)){3,50}), (?<then>.{8,})$|^(?:anstatt|statt) (?<y>(?:[^,;:!?]|(?<=\\d),(?=\\d)){3,50}?) (?:(?:ganz |komplett )?(?:zu \\p{L}+|\\p{L}+zu\\p{L}+)),? (?<then2>.{8,})$`,
    'iu',
  ),
  ITS = /(?<!\p{L})(?:its|seinen?|dessen|deren|den|the) (?=(?:leverage|lev|hebel|stopp?|target|ziel|margin)(?!\p{L}))/giu,
  ALL_OF_IT = /(?<!\p{L})(?:all of (?:it|them)|it all|sie(?: alle)?(?: komplett)?|it|them|die)(?!\p{L})/iu;
function instead(s: Mine, all: readonly Market[], sentence: string): string {
  const g = INSTEAD.exec(sentence)?.groups;
  if (!g) return sentence;
  const [x, then] = [(g['x'] ?? g['y'])!, (g['then'] ?? g['then2'])!],
    names = [...x.matchAll(re(NAME, 'giu'))].map((m) => m[0]);
  if (names.length !== 1) return sentence;
  const is = ids(names[0]!, all),
    p = re('coins?|münzen|spot|real|echte\\p{L}*').test(x) ? undefined : s.pos.find((k) => is.has(baseOf(k.market))),
    c = s.coins.find((k) => is.has(baseOf(k.market)));
  if (p && (!c || re(`${TRADE}|long|short`).test(x)) && !(re('short').test(x) && p.dir === 1) && !(re('long').test(x) && p.dir === -1)) {
    const it = `my ${baseOf(p.market)} ${p.dir === 1 ? 'long' : 'short'}`,
      named = then.replace(ITS, `the `);
    // "Cut its leverage to 2x and set a stop": both are of that trade, and no other is named.
    if (basesOf(then, all).size) return sentence;
    const lev = /(?:leverage|lev|hebel) (?:down |up |runter |hoch )?(?:to|auf) (?<n>\d+)x/iu.exec(named),
      loss = patterned(`(?<!\\p{L})stopp? (?:at |bei |auf )?(?:[-–−]|minus) ?(?:\\$ ?(?<a>${FIG})|(?<b>${FIG}) ?(?:\\$|dollars?|bucks))|[-–−] ?\\$ ?(?<c>${FIG}) stopp?(?!\\p{L})`, 'iu').exec(named), // prettier-ignore
      left = [lev, loss].reduce((q, m) => (m ? q.replace(m[0], ' ') : q), named).replace(re('cut|set|and|und|setz(?:e|en)?|senk(?:e|en)?|lower|drop|reduce|a|nen|einen|the|den|put|bring|just|please|bitte', 'giu'), ' '); // prettier-ignore
    if ((lev || loss) && !/[\p{L}\d]/u.test(left))
      return [
        loss ? `set the stop of ${it} to a loss of ${(loss.groups!['a'] ?? loss.groups!['b'] ?? loss.groups!['c'])!} dollars` : '',
        lev ? `set the leverage of ${it} to ${lev.groups!['n']!}x` : '',
      ]
        .filter(Boolean)
        .join(' and ');
    return sentence;
  }
  if (
    c &&
    !p &&
    re('keep\\p{L}*|hold\\p{L}*|halten|behalten').test(sentence.slice(0, sentence.length - then.length)) &&
    /(?:sell|verkauf|dump)/iu.test(then)
  )
    return then.replace(ALL_OF_IT, `all of my ${baseOf(c.market)} coins`).replace(/(?<=coins) (?:komplett|completely|entirely)/iu, '');
  return sentence;
}

/** "Close my SOL short and grab BNB, no, skip BNB, just bin SOL": the part that was taken back, and what repeats the rest. */
const TAKEN_BACK = patterned(
    `^(?<a>.{6,120}?)(?:,| and| und|, and|, und) (?<b>[^,;.!?–—]{2,40}?)(?: ?[–—]| -|,|\\.) ?(?:(?:actually|no|nah|nee|nein|ach|doch|wait|warte|oh|on second thought)[, ]*)+(?:skip|forget|vergiss|leave out|drop|lass|scratch|no) (?:the |das |den |die |it with )?(?<y>${NAME})(?: (?:weg|sein|raus|mal))?(?:[,;.] ?(?<c>[^,;]{2,60}?))?[\\s.!]*$`,
    'iu',
  ),
  FORGET = patterned(
    `^(?:forget|skip|never mind|vergiss|nix mit|nichts mit)(?: about)?(?: (?:buying|selling|going|the|that|das|den|die|long|short|\\p{L}+ing))* (?<x>${NAME})(?: (?:kaufen|instead))?(?: ?[–—,;:.]| -) ?(?<then>\\p{L}.{8,})$`,
    'iu',
  );
function takenBack(s: Mine, all: readonly Market[], sentence: string): string {
  const g = TAKEN_BACK.exec(sentence)?.groups;
  if (g) {
    const y = ids(g['y']!, all),
      same = (one: string): boolean => [...basesOf(one, all)].every((x) => y.has(x)) && basesOf(one, all).size > 0,
      front = basesOf(g['a']!, all);
    if (
      same(g['b']!) &&
      ![...front].some((x) => y.has(x)) &&
      front.size &&
      (!g['c'] || ([...basesOf(g['c'], all)].every((x) => front.has(x)) && !/\d|%/.test(g['c'])))
    )
      return g['a']!;
  }
  const f = FORGET.exec(sentence)?.groups;
  if (f) {
    const x = ids(f['x']!, all),
      then = basesOf(f['then']!, all);
    // An order or a trade of theirs in it might be what they want gone.
    if (then.size && ![...then].some((k) => x.has(k)) && ![...s.orders, ...s.pos].some((k) => x.has(baseOf(k.market)))) return f['then']!.replace(/ (?:instead|stattdessen)(?=[ ,.!]|$)/iu, ''); // prettier-ignore
  }
  return sentence;
}

const isStock = (id: string): boolean => id.includes(':') && !/GOLD|SILVER|OIL|CL|GAS|SP500|XYZ100|COPPER|PLAT|PALL/.test(id),
  A_KIND = re(
    `${MY} (?:(?:only|one|einzige[nrms]?) )?(?<g>stock|share|aktien|index|indices|oil|öl|metal|metall|crypto|krypto)[- ](?<k>trade|position|long|short|bet|wette)`,
    'giu',
  );
const KIND_LEFT = re('stocks?|shares?|aktien?|index|indices|oil|öl|metal|metall|metals|crypto|krypto|\\p{L}+-?(?:aktie|krypto)');
/** "My stock trade and my index trade": there is one of each. */
function kinds(s: Mine, sentence: string): string {
  if (s.unread) return sentence;
  const now = sentence.replace(A_KIND, (...a) => {
    const g = a.at(-1) as Record<string, string>,
      is = /^(?:stock|share|aktien)$/iu.test(g['g']!)
        ? isStock
        : /^ind/iu.test(g['g']!)
          ? (id: string): boolean => /SP500|XYZ100/.test(id)
          : /^metal/iu.test(g['g']!)
            ? (id: string): boolean => /GOLD|SILVER|COPPER|PLAT|PALL/.test(id)
            : /^(?:oil|öl)$/iu.test(g['g']!)
              ? (id: string): boolean => /OIL|:CL-/.test(id)
              : (id: string): boolean => !id.includes(':'),
      those = s.pos.filter((p) => is(p.market)),
      one = those.length === 1 ? those[0]! : null;
    if (!one || (/^long$/iu.test(g['k']!) && one.dir !== 1) || (/^short$/iu.test(g['k']!) && one.dir !== -1)) return a[0] as string;
    return /^my|^the/iu.test(a[0] as string)
      ? `my ${baseOf(one.market)} ${one.dir === 1 ? 'long' : 'short'}`
      : `meinen ${baseOf(one.market)}-${one.dir === 1 ? 'Long' : 'Short'}`;
  });
  // "The share and the metal trade": both of them are found, or none is put by its name.
  return KIND_LEFT.test(now) ? sentence : now;
}

/** "Shut the Solana short, take the 32 dollars": what it has made, and it says so itself. */
const POCKET = patterned(
  `(?:,|[.;]| and| und)+ ?(?:(?:then|dann) )?(?:take|nimm|bank|pocket|grab|sack|cash)(?: (?:in|ein))? (?:the|that|those|my|die|das|meine) (?:\\$ ?)?(?<n>${FIG})(?: ?(?:\\$|dollars?|bucks))?(?: (?:profit|gewinn|gain|win|mit))*[\\s.!]*$`,
  'iu',
);
function pocket(s: Mine, all: readonly Market[], sentence: string): string {
  const m = POCKET.exec(sentence);
  if (!m) return sentence;
  const front = sentence.slice(0, m.index),
    named = basesOf(front, all),
    p = s.pos.filter((x) => named.has(baseOf(x.market))),
    n = figure(m.groups!['n']!),
    won = p.length === 1 ? (p[0]!.profit ?? null) : null;
  if (named.size !== 1 || n === null || won === null || won <= ZERO || /\d|%/.test(front)) return sentence;
  const off = won > n ? won - n : n - won;
  return off * 4n <= won ? front : sentence;
}

/** Said of the one trade that was named before: "…, add 18 dollars of margin to what is left and set a target at 54,200". */
function ofIt(s: Mine, all: readonly Market[], sentence: string): string {
  const it = [...sentence.matchAll(patterned(`(?<![\\p{L}\\d])(?<x>${NAME})[- ](?<k>long|short|trade)(?!\\p{L})`, 'giu'))],
    named = basesOf(sentence, all);
  if (it.length !== 1 || named.size !== 1 || re('coins?|münzen|spot').test(sentence) || !s.pos.some((p) => named.has(baseOf(p.market))))
    return sentence;
  const cut = it[0]!.index + it[0]![0].length,
    my = `my ${it[0]!.groups!['x']!} ${it[0]!.groups!['k']!}`,
    MONEY = `(?:\\$ ?)?(?:${FIG})(?: ?(?:\\$|dollars?|bucks))?`,
    DE = re('und|auf|den|setz|pack|bei').test(sentence);
  const rest = sentence
    .slice(cut)
    .replace(
      patterned(
        `(?<=(?:,|and|und) )(?:then |dann )?(?:add|put|chuck|throw|stick|slap|pop|bung|pack|leg|tu|whack|drop|toss)(?:e|en)? (?<n>${MONEY}) (?:of )?margin (?:(?:on|in|to|into|onto|auf|zu) (?:it|that|what[’']?s left|whatever is left|the rest|the remainder|den rest|das was bleibt)|on top|on|in|drauf|dazu|rein)(?= ?(?:[,;.!]|$| and | und ))`,
        'giu',
      ),
      (...a) => `add ${(a.at(-1) as Record<string, string>)['n']!} margin to ${my}`,
    )
    .replace(
      patterned(
        `(?<=(?:,|and|und) )(?:then |dann )?(?:pull|take|hol|zieh|nimm|draw|get)(?:e|en)? (?<n>${MONEY}) (?:of )?margin (?:(?:out of|from|aus) (?:it|what[’']?s left|the rest|dem rest)|daraus|davon|out|raus|back)(?: (?:zurück|raus|back))?(?= ?(?:[,;.!]|$| and | und ))`,
        'giu',
      ),
      (...a) => `remove ${(a.at(-1) as Record<string, string>)['n']!} margin from ${my}`,
    );
  const changed = rest !== sentence.slice(cut),
    end = rest.replace(
      patterned(
        `(?<=(?:,|and|und) )(?:then |dann )?(?:set|put|place|setz|leg|stell)(?:e|en)? (?:a|an|its|the|ein|einen|nen|den|das) (?<w>stopp?|target|ziel) (?:at|to|bei|auf) (?<p>\\$?${FIG})(?=[\\s.!]*$)`,
        'iu',
      ),
      (...a) => {
        const g = a.at(-1) as Record<string, string>,
          p = DE && /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(g['p']!) ? g['p']!.replace(/\./g, '') : g['p']!;
        return `set the ${/^s/iu.test(g['w']!) ? 'stop' : 'target'} of ${my} to ${p}`;
      },
    );
  return changed ? sentence.slice(0, cut) + end : sentence;
}

/** "My two biggest winners, Bitcoin and Solana": the names say which. */
function apposition(s: Mine, all: readonly Market[], sentence: string): string {
  const m = patterned(`(?<!\\p{L})${MY} (?:two|three|2|3|zwei|beiden|drei) (?:biggest|best|top|größten|besten) (?:winners?|gewinner),? (?<list>${NAME}(?:,? (?:and|und) |, )${NAME}(?:(?:,? (?:and|und) |, )${NAME})?)`, 'iu').exec(sentence); // prettier-ignore
  if (!m) return sentence;
  const named = basesOf(m.groups!['list']!, all),
    count = /two|2|zwei|beiden/iu.test(m[0]) ? 2 : 3,
    best = s.pos
      .filter((p) => (p.profit ?? ZERO) > ZERO)
      .sort((a, b) => (a.profit! > b.profit! ? -1 : 1))
      .slice(0, count);
  return best.length === count && best.every((p) => named.has(baseOf(p.market))) ? sentence.replace(m[0], m.groups!['list']!) : sentence;
}

/** An alert behind the order: it has nothing to do with it, and both are read on their own. */
const ALERT = patterned(
  `(?:,? (?:plus|and|und|then|dann)|,|[.;])(?: (?:and|und|then|dann|also|auch|please|bitte))* (?:(?:(?:an? |nen |einen |set (?:an? )?|setz(?:e)? (?:mir )?(?:einen |nen )?)?(?:price )?(?:alert|alarm)(?: me)?(?: (?:on|for|auf|für|bei|when|if|wenn|sobald))?|(?:ping|tell|notify|text|warn|let) (?:me )?(?:know )?(?:when|if|once)|(?:meld(?:e)?|gib|sag|melde) (?:dich|mir|bescheid|alarm|ne meldung| )*(?:,? ?(?:wenn|sobald|falls|bei)))) (?:(?:my|the|der|die|das|den) )?(?<x>${NAME})?(?<how>(?: ?(?:hits?|reach(?:es)?|touch(?:es)?|gets? to|at|bei|auf|erreicht|to|crosses|is at|knackt|berührt|trifft|goes to|drops? to|falls? to|rises? to|climbs? to|fällt|steigt|geht))*)? ?(?<p>\\$?${FIG})(?: (?:erreicht|knackt|berührt|trifft|fällt|steigt|geht|dollars?|kostet|steht))*[\\s.!]*$`,
  'iu',
);
export const aside =
  (one: (sentence: string) => string) =>
  (sentence: string): string => {
    const m = ALERT.exec(sentence);
    if (!m || m.index < 10 || /\?\s*$/.test(sentence)) return one(sentence);
    const front = sentence.slice(0, m.index),
      named = [...front.matchAll(re(`${NAME}s?`, 'giu'))].map((x) => x[0]),
      x = m.groups!['x'] ?? (new Set(named.map((k) => k.toLowerCase())).size === 1 ? named[0]! : null),
      now = one(front);
    if (!x || (now === front && !re('(?:alert|alarm) (?:on|for|auf|für|bei)').test(m[0]))) return one(sentence);
    // "1.720" as it is written in German is no 1.72.
    const at = m.groups!['p']!,
      german = re('und|bei|auf|wenn|sobald|mein\\p{L}*').test(sentence);
    return `${now} and alert me when ${x} hits ${german && /^\$?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(at) ? at.replace(/\./g, '').replace(',', '.') : german && /^\$?\d+,\d{1,2}$/.test(at) ? at.replace(',', '.') : at}`;
  };

/** "400 Dollar 3x long auf Coinbase, korrigiere, 600 Dollar auf 3x, Stopp 91": the second sum counts, and the first is no figure of the order any more. */
const SUM = `(?:\\$ ?(?:${FIG})|(?:${FIG}) ?(?:\\$|dollars?|bucks))`,
  REVISED = patterned(
    `^(?<v>(?:\\p{L}+ ){0,4})(?<a>${SUM})(?: (?<m>[^,;]*?))?(?: ?[–—]| -|,|\\.) ?(?:(?:korrigiere|korrektur|correction|correct that|scratch that|make that|nee|nein|no|nah|wait|warte|actually|sorry)[,: ]*)+(?:(?:make it|make that|mach|lieber|auf) )?(?<b>${SUM})(?: (?:at|auf|bei|mit) (?<l>\\d+)x)?(?=[,.;]|$| with | mit )`,
    'iu',
  );
const revised = (sentence: string): string =>
  sentence.replace(REVISED, (...a) => {
    const g = a.at(-1) as Record<string, string | undefined>,
      had = /(?<![\d.])(\d+)x/iu.exec(g['m'] ?? '')?.[1];
    return g['l'] && had !== g['l'] ? (a[0] as string) : `${g['v'] ?? ''}${g['b']!}${g['m'] ? ` ${g['m']}` : ''}`;
  });
/** "I want more leverage", by somebody with one trade: on that one. */
const hebel = (s: Mine, sentence: string): string =>
  s.pos.length === 1 &&
  !/\d/.test(sentence) &&
  /^(?:(?:please|bitte|ok|ja|yes)[, ]+)*(?:(?:i(?: want|[’']d like| need)|ich (?:will|möchte|brauche|hätte gern)) )?(?:(?:to have|a bit|etwas) )?(?:more|less|higher|lower|mehr|weniger|höheren|niedrigeren|raise the|lower the|change the)(?: of)? (?:leverage|hebel)(?: (?:please|bitte|haben))?[\s.!]*$/iu.test(
    sentence,
  )
    ? `change the leverage on my ${baseOf(s.pos[0]!.market)} trade`
    : sentence;

export const byName = (s: Mine, all: readonly Market[], sentence: string): string =>
  sentence.length > 320 || /\?\s*$/.test(sentence)
    ? sentence
    : [
        revised,
        (x: string) => hebel(s, x),
        (x: string) => apposition(s, all, x),
        (x: string) => takenBack(s, all, x),
        (x: string) => tops(s, x),
        (x: string) => kinds(s, x),
        (x: string) => counted(s, all, x),
        (x: string) => pocket(s, all, x),
        (x: string) => ofIt(s, all, x),
        (x: string) => instead(s, all, x),
        (x: string) => keeps(s, all, x),
      ].reduce((x, step) => step(x), sentence);
