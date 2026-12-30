/** What a sentence itself says: its figures, its directions and its names. An order somebody else made of the sentence is held against this. */
import { plain } from '../../base/command/match';
import { mul, ONE, parse, ZERO, type Amount } from './seen';
import { compileSpokenNumbers } from './numbers-spoken';

const HUNDRED = 100n * ONE;
/** A part of something, and what its figure can be. */
export const FRACTIONS: readonly (readonly [RegExp, string])[] = [
  [/\b(?:hal(?:f|ve|ves|b|be|ben|ber|bes|bier\w*)|halfte|haelfte|midpoint|mitte|fifty fifty)\b/, '50 0.5 2'],
  [/\b(?:quarters?|viertel\w*)\b/, '25 75 4 0.25 0.75 3'],
  [/\b(?:thirds?|drittel\w*)\b/, '3 2 100 33 33.3 33.33 33.333 33.3333 66 66.6 66.66 66.67 66.667 66.6667 67'],
  [/\b(?:fifths?|funftel|fuenftel)\b/, '5 20 40 60 80'],
  [/\b(?:tenths?|zehntel)\b/, '10 0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8 0.9'],
];
/** Words that are a figure. More than one: any of them may be meant. */
const FIGURES: readonly (readonly [RegExp, string])[] = [
  ...FRACTIONS,
  [/\b(?:doubl\w*|twice|verdoppel\w*|doppelt\w*|zweimal)\b/, '2 100 200'],
  [/\b(?:tripl\w*|thrice|verdreifach\w*|dreifach\w*)\b/, '3 200 300'],
  [/\b(?:a|an|one|ein|eine|einen|einem|einer|nen|ne|single|another|noch)\b/, '1'],
  [/\b(?:couple|pair|paar|beide\w*|both)\b/, '2'],
  [/\b(?:anderthalb\w*|eineinhalb\w*|one and a half)\b/, '1.5'],
  [/\b(?:dozen|dutzend)\b/, '12'],
  [
    /\b(?:(?:not?|without|zero) (?:leveraged?|borrowing)|unleveraged|unlevered|ohne (?:hebel|leverage)|(?:kein\w*|nix mit) (?:hebel|leverage)|nicht gehebelt)\b/,
    '1',
  ],
  [/\b(?:trio|drei\w*)\b/, '3'],
  [/\b(?:hunni|hunderter|hundert|hundred)\b/, '100'],
  [/\b(?:fuffi|fuffz\w*|funfziger|fuenfziger)\b/, '50'],
  [/\b(?:zwanni|zwanziger)\b/, '20'],
  [/\b(?:zehner|tenner)\b/, '10'],
  [/\b(?:funfer|fuenfer|fiver)\b/, '5'],
  [/\b(?:tausender|grand|mille|riese)\b/, '1000'],
  [/\b(?:all|everything|entire|whole|full|alles|ganz\w*|komplett\w*|gesamt\w*|voll\w*|rest)\b/, '100'],
];
const THOUSAND = /^\s?(?:k|thousand|tausend|grand|mille|riesen|t)\b/i;

/** One figure as it was written, with everything it can stand for. */
export interface Told {
  readonly at: number;
  readonly means: readonly Amount[];
  /** The money that stands beside it, where one does. */
  readonly money: 'dollars' | 'other' | null;
  /** "With 50", "50 into": it is money although nobody says dollars. */
  readonly spent: boolean;
  /** "200 of my own", "Einsatz 200": what goes in, and not the whole trade. */
  readonly own: boolean;
  /** "20 percent", "20 coins". */
  readonly of: 'percent' | 'units' | null;
}

const DOLLARS = /\$\s?#|#\s?(?:k\s)?(?:\$|dollars?\b|usd|bucks)/i,
  OTHERS = /[€£]\s?#|#\s?(?:k\s)?(?:[€£]|eur|pounds?\b|gbp|pfund|quid|chf|franken|francs?\b)/i;
const SPENT =
  /(?:\b(?:mit|with|use|using|nimm|nehme|für|fuer|for|at|in|into|auf|um|bet|bets?|put|throw|stick|setze?|leg|steck|pack|spend|noch ?mal|another|more|margin|einsatz|eigenkapital)\s(?:(?:nur|just|only|about|around|etwa|rund|so|noch|another|nochmal|of|a|an|je)\s)*#)|,\s?#\s?(?:,|$)|#\s?(?:k\s)?(?:into|in|of|worth|margin|einsatz|own|eigen\w*|more|mehr|rein|drauf|auf|on|each|je)\b/i;
const OWN =
  /\b(?:margin|einsatz|eigenkapital|collateral)\s(?:(?:von|of|is|sind|nur|only)\s)?\$?#|#\s?(?:k\s)?(?:\$|€)?(?:dollars?|bucks|usd|euros?)?\s?(?:(?:of|von|aus)\s)?(?:my\s|mein\w*\s)?(?:own|margin|marge|marsch|marsh|march|mar[dt]?schin|einsatz|eigen\w*|collateral)\b/i;
const PERCENT = /^\s?(?:%|percent|per cent|prozent|pct)/i,
  UNITS =
    /^\s?(?:k\s)?(?:[\p{L}.]+\s)?(?:coins?|st(?:ü|ue)ck|shares?|aktien?|anteile|ounces?|oz|unzen?|barrels?|fass|f(?:ä|ae)sser|tokens?)(?![\p{L}])/iu;
const value = (written: string): Amount | null => (/^\d{1,24}(?:\.\d{1,18})?$/.test(written) ? parse(written) : null);

function told(text: string): Told[] {
  const inThousands = /\d\s?k\b/i.test(text),
    inCents = /\d\s?(?:cents?|ct)\b/i.test(text);
  return [...text.matchAll(/\d+(?:[.,']\d+)*/g)].map((hit, i, all) => {
    const one = hit[0],
      groups = one.split(/[.,']/),
      joined = groups.join(''),
      // "1.500" is fifteen hundred to one half of the world and one and a half to the other.
      ways = [joined, groups.length > 1 ? `${groups.slice(0, -1).join('')}.${groups.at(-1)!}` : null],
      apart = groups.length === 2 && groups[1]!.length !== 3 ? [ways[1]!] : groups.length === 1 ? [joined] : ways,
      after = text.slice(hit.index + one.length),
      means = apart.flatMap((way) => {
        const v = way === null ? null : value(way);
        if (v === null) return [];
        if (/^\s(?:and a half|einhalb)\s(?:k|thousand|tausend|grand)\b/i.test(after)) return [v * 1000n + 500n * ONE];
        if (THOUSAND.test(after)) return [v * 1000n, v];
        // "Breaks 51k, stop 49 and a half".
        if (/^\s(?:and a half|einhalb|und (?:ein )?halb)\b/i.test(after)) {
          const half = v + ONE / 2n;
          return [half, v, ...(inThousands && v < 1000n * ONE ? [half * 1000n] : [])];
        }
        if (/^\s(?:hundred|hundert)\b/i.test(after)) return [v * 100n, v];
        if (/^\s?(?:m|mio|million\w*)\b/i.test(after)) return [v * 1_000_000n, v];
        if (/^\s?(?:cents?|ct)\b/i.test(after)) return [v / 100n, v];
        // "At 48k, another at 47": both are thousands.
        return inThousands && v < 1000n * ONE ? [v, v * 1000n] : inCents && v <= HUNDRED ? [v, v / 100n] : [v];
      }),
      // "Forty eight two" is 48,200 to who says a price, "fifteen eighty" 1,580 and "two ninety" 2.90.
      pair = (a: RegExpMatchArray | undefined, b: RegExpMatchArray | undefined): Amount[] =>
        a && b && /^\d{1,3}$/.test(a[0]) && /^\d{1,3}$/.test(b[0]) && /^[ -]$/.test(text.slice(a.index! + a[0].length, b.index))
          ? [parse(`${a[0]}${b[0].length === 1 ? `${b[0]}00` : b[0]}`), ...(b[0].length === 2 ? [parse(`${a[0]}.${b[0]}`)] : [])]
          : [];
    // Each half stands for the whole.
    means.push(...pair(hit, all[i + 1]), ...pair(all[i - 1], hit));
    const near = `${text.slice(Math.max(0, hit.index - 2), hit.index)}#${text.slice(hit.index + one.length, hit.index + one.length + 12)}`;
    const beside = `${text.slice(Math.max(0, hit.index - 30), hit.index)}#${after.slice(0, 26)}`;
    return {
      at: hit.index,
      means,
      money: DOLLARS.test(near) ? 'dollars' : OTHERS.test(near) ? 'other' : null,
      spent: SPENT.test(beside),
      own: OWN.test(beside),
      of: PERCENT.test(after) ? 'percent' : UNITS.test(after) ? 'units' : null,
    };
  });
}

const ONES =
    'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
      ' ',
    ),
  EINS =
    'ein|eins zwei|zwo drei vier fünf|fuenf sechs sieben acht neun zehn elf zwölf|zwoelf dreizehn vierzehn fünfzehn|fuenfzehn sechzehn siebzehn achtzehn neunzehn'.split(
      ' ',
    ),
  TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' '),
  ZIGS = 'zwanzig dreißig|dreissig vierzig fünfzig|fuenfzig sechzig siebzig achtzig neunzig'.split(' ');
const SMALL = new Map<string, number>([
  ...[ONES, EINS].flatMap((l) => l.flatMap((w, i) => w.split('|').map((x) => [x, i + 1] as const))),
  ...[TENS, ZIGS].flatMap((l) => l.flatMap((w, i) => w.split('|').map((x) => [x, i * 10 + 20] as const))),
]);
/** "Eins null acht fünf": one digit after the other, with the point wherever it belongs. */
function digits(text: string): Amount[] {
  const one = (w: string): number | undefined => (/^(?:null|zero|oh)$/.test(w) ? 0 : SMALL.get(w)),
    out: Amount[] = [];
  let row = '';
  for (const w of [...text.toLowerCase().split(/[^\p{L}\d]+/u), '']) {
    const n = one(w);
    if (n !== undefined && n < 10) row += n;
    else {
      if (row.length > 2 && row.includes('0'))
        for (let i = 1; i <= row.length; i++) out.push(parse(i === row.length ? row : `${row.slice(0, i)}.${row.slice(i)}`));
      row = '';
    }
  }
  return out;
}
/** "Three fifteen" is 315 to one and 3.15 to another, "zwei neunzig" 290 or 2.90. A sum of the two is neither. */
function besides(text: string): Amount[] {
  const list = text
      .toLowerCase()
      // "A dollar ten", "zwei Dollar vierzig".
      .replace(/\b(?:a|einen?) dollar(?= \w)/g, 'one')
      .replace(/ dollars?(?= \w)/g, '')
      // "Seven twenty, four grand": what stands behind a comma is another figure.
      .replace(/-/g, ' ')
      .replace(/,/g, ' , ')
      .split(/\s+/)
      .map((w) => w.replace(/[.!?;:]+$/, '')),
    /** Whole numbers below a hundred, with how many words each takes. */
    at = (i: number): readonly [number, number] | null => {
      const a = SMALL.get(list[i] ?? ''),
        b = SMALL.get(list[i + 1] ?? ''),
        und = /^(.+)und(.+)$/.exec(list[i] ?? ''),
        [one, ten] = und ? [SMALL.get(und[1]!), SMALL.get(und[2]!)] : [];
      if (one && ten && one < 10 && ten >= 20) return [ten + one, 1];
      return a === undefined ? null : a >= 20 && b !== undefined && b < 10 ? [a + b, 2] : [a, 1];
    };
  return list.flatMap((_, i) => {
    const a = at(i),
      b = a && at(i + a[1]);
    return a && b && b[0] >= 10 ? [parse(`${a[0]}${b[0]}`), parse(`${a[0]}.${b[0]}`)] : [];
  });
}

export interface Words {
  /** The sentence in small letters, without marks. */
  readonly said: string;
  /** Every figure the sentence can hold. */
  readonly figures: ReadonlySet<Amount>;
  /** Those that stand in it as figures. */
  readonly told: readonly Told[];
  /** Two number words beside each other that stand for one figure: "three fifteen". */
  readonly paired: readonly Amount[];
  /** Those and the spelled ones, as they stand in `spoken`: the sentence with its number words written as figures. */
  readonly counted: readonly Told[];
  readonly spoken: string;
  /** As it was written, without the figures that belong to a name. */
  readonly bare: string;
  readonly up: boolean;
  readonly down: boolean;
  /** Whether a name is in it, also written a little wrong. */
  names(name: string): boolean;
}

const UP =
    /\b(?:i d like|would like|hatte?(?: ich)?(?: \w+)? gern\w*|long\w*|buy\w*|bought|get|getting|grab|purchas\w*|pick up|scoop|stack|load\w*|add\w*|accumulat\w*|invest\w*|own|have|want|put|stick|throw|drop|chuck|toss|spend|into|in|up|ups?ide|rise\w*|rising|ris|grow\w*|rall\w*|pump\w*|moon\w*|climb\w*|upwards?|higher|bull\w*|green|recover\w*|bounce\w*|(?:ein|nach|zu|auf)?(?:ge)?kauf\w*|(?:ein|zu)?steig\w*|hol\w*|nehm\w*|nimm|rein|steck\w*|pack\w*|(?:an)?leg\w*|investier\w*|steig\w*|hoch\w*|hoher|rauf|nauf|auffi|aufwarts|oben|kletter\w*|einsteig\w*|einstieg|gewinn\w*|erhol\w*|besorg\w*|gonn\w*|gib|\w*stock\w*(?: \w+){0,6} auf|aufstock\w*|aufgestockt|will|mocht\w*|setz\w*|tu\w*|hau\w*|schieb\w*|zieh\w*)\b/,
  DOWN =
    /\b(?:s(?:ch)?hort\w*|schort\w*|sell\w*|sold|down\w*|fall\w*|fell|drop\w*|dump\w*|crash\w*|tank\w*|sink\w*|lower|bear\w*|against|decline\w*|collaps\w*|weak\w*|bleed\w*|slid\w*|plung\w*|overpriced|overvalued|verkauf\w*|fall\w*|fallt|sink\w*|runter\w*|abwarts|nach unten|gegen|absturz\w*|absturz\w*|absturzt|sturz\w*|abschmier\w*|schmier\w*|einbrech\w*|einbricht|bricht|abkack\w*|leerverkauf\w*|nachgeb\w*|nachgibt|schwach\w*|geht unter|uberbewertet)\b/;

/** A word as it sounds: "dotsch" is doge, and dash is neither. */
const sound = (word: string): string =>
  word
    .replace(/ß/g, 's')
    .replace(/tsch|dsch|sch|sh|dge|dg|g(?=[eiy])|j|ch(?=[eiy])/g, 'S')
    .replace(/ph|v|w/g, 'f')
    .replace(/ck|c|q/g, 'k')
    .replace(/h|e$/g, '')
    .replace(/ie|ee|ei|y/g, 'i')
    .replace(/z/g, 's')
    .replace(/(.)\1+/g, '$1');

/** How many letters differ. Stops counting after `most`. */
function apart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const now = [i];
    for (let k = 1; k <= b.length; k++) now[k] = Math.min(last[k]! + 1, now[k - 1]! + 1, last[k - 1]! + (a[i - 1] === b[k - 1] ? 0 : 1));
    if (Math.min(...now) > most) return most + 1;
    last = now;
  }
  return last[b.length]!;
}

/** A name with whatever people put between its parts: "S&P 500", "S&P-500", "sp500". */
export const asWritten = (name: string): RegExp => new RegExp(`${name.replace(/[^\p{L}\d]+/gu, '[^\\p{L}\\d]*')}(?!\\d)`, 'giu');

const DE_UNIT = '(?:zwei|zwo|drei|vier|f(?:ü|ue)nf|sechs|sieben|acht|neun|ein)',
  DE_BELOW = `(?:(?:${DE_UNIT}und)?(?:zwanzig|drei(?:ß|ss)ig|vierzig|f(?:ü|ue)nfzig|sechzig|siebzig|achtzig|neunzig)|\\p{L}{3,6}zehn|zehn|elf|zw(?:ö|oe)lf|${DE_UNIT})`,
  DE_THOUSANDS = new RegExp(
    `(?<!\\p{L})(?:${DE_UNIT} ?hundert ?)?(?:${DE_BELOW} ?)?tausend(?: ?${DE_UNIT} ?hundert(?: ?${DE_BELOW})?)?(?!\\p{L})`,
    'giu',
  );
/** `names` are those of the markets that have a figure in them, such as S&P 500: there it is no figure. */
export function wordsOf(written: string, names: readonly string[] = []): Words {
  const text = written
    .replace(/fuffz(?=ig|ehn)/gi, 'fünfz')
    // "At for times leverage".
    .replace(/\b(for|to|too) (?=(?:times|x)\b(?! (?:like|when|to come|of)\b))/gi, (_, one: string) =>
      one.toLowerCase() === 'for' ? 'four ' : 'two ',
    )
    // "Achtundzwanzig tausend fünf hundert": one figure, that is written in one word.
    .replace(DE_THOUSANDS, (all: string) => all.replaceAll(' ', ''))
    // "48 komma 5k".
    .replace(/(\d) (?:komma|punkt|point) (?=\d)/gi, '$1.')
    // "54tausend".
    .replace(/(\d)(tausend|hundert)\b/gi, '$1 $2')
    // "Fifteen hundred four x": the last word is how many times.
    .replace(/\b(hundred|thousand|grand|hundert|tausend) (\w+) (x|times|fach)\b/gi, '$1, $2 $3')
    // "Es und pe fünfhundert", as it is heard.
    .replace(/\bes (?:(?:&|and|und|n) )?pee? (?=500|five ?hundred|f(?:ü|ue)nf ?hundert)/gi, 's und p ')
    // The figure belongs to the name.
    .replace(/\b(s ?(?:&|and|und|n) ?p) (?:500|five ?hundred|f(?:ü|ue)nf ?hundert)\b/gi, '$1');
  const bare = names.reduce((t, n) => t.replace(asWritten(n), (x) => x.replace(/\d/g, ' ')), text),
    said = plain(text),
    list = said.split(' ').filter(Boolean),
    spoken = compileSpokenNumbers(text),
    figures = new Set<Amount>(),
    numbers = told(bare);
  for (const one of [...told(text), ...told(spoken)]) for (const v of one.means) figures.add(v);
  const paired = [...besides(text), ...digits(text)];
  for (const v of paired) figures.add(v);
  for (const [re, all] of FIGURES) if (re.test(said)) for (const v of all.split(' ')) figures.add(parse(v));
  // "Twentyfold".
  for (const [, one] of said.matchAll(/\b(\w+?)fold\b/g)) if (SMALL.has(one!)) figures.add(BigInt(SMALL.get(one!)!) * ONE);
  // Two words beside each other are one name to somebody who only heard it: "ether real", "poly gone".
  const heard = [
    ...list,
    // "Ölpreis", "Goldkurs".
    ...list.flatMap((w) => /^(.+)(?:preis|kurs)$/.exec(w)?.[1] ?? []),
    ...list.slice(1).map((w, i) => list[i]! + w),
    ...list.slice(2).map((w, i) => list[i]! + list[i + 1]! + w),
  ];
  return {
    said,
    figures,
    told: numbers,
    bare,
    paired,
    counted: told(compileSpokenNumbers(bare)),
    spoken: compileSpokenNumbers(bare),
    up: UP.test(said),
    down: DOWN.test(said),
    names(name) {
      const n = plain(name).replaceAll(' ', '');
      if (!n) return false;
      const most = n.length < 4 ? 0 : n.length < 7 ? 1 : 2;
      return heard.some(
        (w) =>
          w === n ||
          (n.length > 2 && w.startsWith(n)) ||
          (n.length > 3 && w.includes(n)) ||
          (n.length > 3 && w.length > 3 && sound(w) === sound(n)) ||
          // "Tessler", "solaner".
          (n.length > 3 && n.endsWith('a') && w.length > 4 && sound(w.replace(/er$/, 'a')) === sound(n)) ||
          // "Pallentier", "pal and tier", "naß deck".
          (n.length > 5 && w.length > 6 && apart(sound(w), sound(n), 1) <= 1) ||
          (most > 0 && w.length > 2 && apart(w, n, most) <= most),
      );
    },
  };
}

// ---------------------------------------------------------------- a sum

/** What a sum comes to, and the figures it is made of. "49300-5%" takes five percent off. Null: it is no sum. */
export function sumOf(typed: string): { readonly value: Amount; readonly of: readonly Amount[] } | null {
  const parts =
      typed
        .replace(/[\s$,_]/g, '')
        .replace(/^([-+])/, '0$1')
        .match(/\d+(?:\.\d+)?%?|[-+*/()]|./g) ?? [],
    of: Amount[] = [];
  let at = 0;
  type Part = { v: Amount; share: boolean };
  const one = (): Part | null => {
    const p = parts[at++];
    if (p === '(') {
      const inner = sum();
      return inner && parts[at++] === ')' ? inner : null;
    }
    const n = p === undefined ? null : value(p.replace('%', ''));
    if (n === null) return null;
    of.push(n);
    return { v: n, share: p!.endsWith('%') };
  };
  const product = (): Part | null => {
    let a = one();
    while (a && (parts[at] === '*' || parts[at] === '/')) {
      const times = parts[at++] === '*',
        b = one();
      if (!b) return null;
      const by = b.share ? b.v / 100n : b.v;
      if (!times && by <= ZERO) return null;
      a = { v: times ? mul(a.v, by, 'floor') : (a.v * ONE) / by, share: a.share };
    }
    return a;
  };
  const sum = (): Part | null => {
    let a = product();
    while (a && (parts[at] === '+' || parts[at] === '-')) {
      const plus = parts[at++] === '+',
        b = product();
      if (!b) return null;
      const by = b.share && !a.share ? (a.v * b.v) / HUNDRED : b.v;
      a = { v: plus ? a.v + by : a.v - by, share: a.share };
    }
    return a;
  };
  const all = sum();
  return all && at === parts.length ? { value: all.v, of } : null;
}
