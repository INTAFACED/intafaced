/**
 * Finds the Spanish of an English text that is about to stand on a page. English is its own key, with a {gap} for whatever is filled in, so nobody who
 * writes a screen has to think of it: what isn't on the list stays English, whole.
 */
import { inDollars } from '../dollars.ts';

/** Stands for an element in the middle of a sentence: "We sent a code to <b>…</b>." */
const FIRST = 0xe000,
  ELEMENT = /[\ue000-\uefff]/;
/** Stands for a name that somebody typed, while the sentence around it is looked for. */
const TYPED = 0xf000,
  TYPED_MANY = 0x800,
  IS_TYPED = /[\uf000-\uf7ff]/g;
const LETTERS = /\p{L}{2}/u;
/** "≈" as a word, before a figure (`plain`, `ui/columns/kit.tsx`). */
const ABOUT = /\babout (?=−?\u2060?[$\d])/,
  ABOUT_ALL = new RegExp(ABOUT, 'g');
/** A sentence that has ended, and the elements behind it. */
const ENDED = /^([^]*[.?!])(\s*[\ue000-\uefff]+)$/;
/** A word of English that isn't a name: what is filled in may not hold one, or half a sentence would be Spanish and half of it not. */
const ENGLISH_WORD = /(?:^|[\s(“"‘/])[a-z]{2,}/;
/** Everything a gap for a stop or a target can hold. */
const IS_EXIT =
  /^(?:an? |your |its )?(?:(?:trailing |spot |coin )?stops?(?:[ -]loss(?:es)?)?|(?:take )?profits?(?: targets?)?|take profits?|targets?)(?: (?:and|or) (?:take profits?|targets?|stop loss(?:es)?))?$/i;
/** The number of an order, "da2d09bc-1-3": no word, whichever letters it begins with. */
const IS_ID = /^(?=\S*\d)[\da-f]{6,}(?:-\d+)*$/;
/** A word that stands for something else is no name either: "It has no stop" isn't about a coin called It. */
const PRONOUN =
  /(?:^|\s)(?:It|They|This|That|These|Those|You|We|One|Both|Each|None|Nothing|Nobody|The|Your|Its|Their|Our)$|^(?:The|Your|Its|Their|Our|This|That|No)\s/;
/** A sentence that ends and another one that begins: what is filled in holds no such place. */
const REACHES = /(?:\p{L}{2}|\d)[.?!] [\p{Lu}\d$]/u;
/** The mark between two labels, also where the sentence took the space beside it: "Paid · Taxi" isn't "Paid {who}". */
const BETWEEN_LABELS = /(?:^| )·(?: |$)/;
const GAP = /\{(\w+)\}/g;
/** "0x1111…1111", "@test_ana" and "an•••@mail.com": what stands in them is no word. */
const ADDRESS = /\b0x\w*…?\w*|[\w.+•-]*@\w[\w.-]*/g;
/** Words as they stand, without the marks around them. */
const WORDS = /[\p{L}’']+/gu;
/** A mark that only says where a long word may break is no letter. */
const flat = (text: string): string => text.replaceAll('\u00ad', '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- days
const DAYS: Readonly<Record<string, string>> = {
  ...{ Mon: 'lun', Tue: 'mar', Wed: 'mié', Thu: 'jue', Fri: 'vie', Sat: 'sáb', Sun: 'dom' },
  ...{
    Monday: 'lunes',
    Tuesday: 'martes',
    Wednesday: 'miércoles',
    Thursday: 'jueves',
    Friday: 'viernes',
    Saturday: 'sábado',
    Sunday: 'domingo',
  },
};
const MONTHS: Readonly<Record<string, string>> = {
  ...{ Jan: 'ene', Feb: 'feb', Mar: 'mar', Apr: 'abr', May: 'may', Jun: 'jun', Jul: 'jul', Aug: 'ago', Sep: 'sep', Sept: 'sep' },
  ...{ Oct: 'oct', Nov: 'nov', Dec: 'dic', January: 'enero', February: 'febrero', March: 'marzo', April: 'abril', June: 'junio' },
  ...{ July: 'julio', August: 'agosto', September: 'septiembre', October: 'octubre', November: 'noviembre', December: 'diciembre' },
};
const names = (all: object): string =>
  Object.keys(all)
    .sort((a, b) => b.length - a.length)
    .join('|');
const DAY = new RegExp(
  `^(?:(${names(DAYS)})(,?)(?: |$))?(?:(\\d{1,2})(?: (${names(MONTHS)}))?|(${names(MONTHS)})(?: (\\d{1,2}))?)?(,? \\d{4})?((?:,| at)? \\d{1,2}:\\d{2}(?::\\d{2})?)?( UTC)?$`,
);
/** "Fri 2 Jan, 14:05" is "vie 2 ene, 14:05": the same day, and no figure is touched. */
function dayOf(text: string): string | null {
  const [, weekday, comma = '', d1, m1, m2, d2, year = '', time = '', zone = ''] = DAY.exec(text) ?? [],
    month = m1 ?? m2,
    day = d1 ?? d2;
  if (!weekday && !month) return null;
  const long = !!month && MONTHS[month]!.length > 3,
    said = [day, month ? `${day && long ? 'de ' : ''}${MONTHS[month]!}` : ''].filter(Boolean).join(' ');
  return (
    [weekday ? DAYS[weekday]! + comma : '', said].filter(Boolean).join(' ') +
    (long ? year.replace(/^,? /, ' de ') : year) +
    time.replace(' at ', ' a las ') +
    zone
  );
}

// ---------------------------------------------------------------- the list
interface Pattern {
  /** The same sentence, cut in every way it can be. Where two gaps stand side by side, "US Oil stop loss" is "US Oil" and "stop loss", and not "US" and the rest. */
  readonly tests: readonly RegExp[];
  readonly gaps: readonly string[];
  readonly says: string;
  /** The gaps behind "a las": only a time of day stands there, and no price. "At 14:05" is "a las 14:05", and "at 47,037" isn't. */
  readonly clocks: ReadonlySet<string>;
  /** The gaps behind "el" that are a day: "on 3 Jan" is "el 3 ene", and "on Base" isn't. */
  readonly days: ReadonlySet<string>;
  /** The gaps that count stop losses: "2 stop losses", and no name. Elsewhere the same gap holds what stops somebody, as in "Your passkey blocks it". */
  readonly counts: ReadonlySet<string>;
  /** The gaps before minutes, hours or days: in "used 14 min ago" that is "14", and "used 14" belongs to another sentence. An element may stand there too. */
  readonly lasts: ReadonlySet<string>;
  /** It is several labels with " · " between them. In any other one a gap holds no such mark, or it would reach into the label beside it. */
  readonly labels: boolean;
  /** The gaps that stand for sentences of their own: "Then our fee: {words}". In any other one a gap ends where its sentence ends. */
  readonly whole: ReadonlySet<string>;
  /** The gaps in “quotation marks”. */
  readonly quoted: ReadonlySet<string>;
  /** How much of it stands written. The one that says most is the one that is meant. */
  readonly weight: number;
}
export interface Said {
  /** The text in the list's language, or the very same text. */
  (text: string): string;
  /** Like it, and null where a word of it isn't on the list. */
  whole(text: string): string | null;
  /**
   * A word that means something else on a button: "Ask" beside "Pay" asks somebody for money, and in an order book it is a price.
   * Where such a word stands in an element inside the button, that element says so with `data-verb`.
   */
  press(text: string): string | null;
  /** For what is written past React: what was said already is left alone. */
  late(text: string): string;
  /** Names that people typed, all there are now: none of them is ever said in another language, by itself or in a sentence. */
  keep(names: ReadonlySet<string>): void;
  /** What was asked for and stayed English. */
  readonly missed: ReadonlySet<string>;
}
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** "SOL order" is "Orden de SOL" by itself, and in the middle of a sentence "tu orden de SOL". */
const LABEL = /^(?:Orden|Órdenes|Stop|Take|Objetivo|Objetivos)(?= )/;
/** What becomes of one trade in "what if", and what isn't in that sum. */
const EACH =
  /^\S.* (?:is liquidated|ends at its [a-z ]+|isn’t counted|isn’t in this|be ruled out)$|^(?:what|a part of what) you own can’t be read now$/;
const MOST = 6_000;
/** As many signs stand written in a pattern that is a sentence by itself. */
const SENTENCE = 14;

/** `markets`: names that are an English word too, such as Gold or Strategy. `day`: a day in the list's language. */
export function saidBy(list: Readonly<Record<string, string>>, markets: readonly string[] = [], day: typeof dayOf = dayOf): Said {
  const names = new Set(markets),
    /** Every word the screens write small. "Review" in "Review order" is one of them, so it is no coin, and that order isn't "orden de Review". */
    plain = new Set(
      Object.keys(list).flatMap(
        (key) =>
          key
            .replace(GAP, ' ')
            .match(WORDS)
            ?.filter((word) => word === word.toLowerCase()) ?? [],
      ),
    ),
    /** True: what is filled in is a word of the sentence and no name, so the sentence isn't the one on the list. `own`: a person may call something Will. */
    speaks = (text: string, own: boolean): boolean =>
      !names.has(text) &&
      (text.replace(ADDRESS, ' ').match(WORDS) ?? []).some((word) =>
        word === word.toLowerCase() ? plain.has(word) : !own && word !== word.toUpperCase() && plain.has(word.toLowerCase()),
      ),
    exact = new Map<string, string>(),
    byWord = new Map<string, Pattern[]>(),
    bare: Pattern[] = [],
    found = new Map<string, string | null>(),
    missed = new Set<string>(),
    told = new Set<string>();
  let typed: ReadonlySet<string> = new Set(),
    /**
     * The ones that are looked for inside a sentence too, the longest first. A single small word such as "rent" is mostly a word of ours there, and a note
     * that says "BTC" means the coin.
     */
    inside: readonly string[] = [];
  for (const [key, says] of Object.entries(list)) {
    const english = flat(key);
    if (!english.includes('{')) {
      exact.set(english, says);
      continue;
    }
    const written = english.split(/\{\w+\}/),
      gaps = [...english.matchAll(GAP)].map(([, name]) => name!),
      pattern: Pattern = {
        // "Me{badge}" is a word with something behind it, and not the beginning of "Meta".
        tests: [1, ...(written.slice(1, -1).includes(' ') ? [2, 3, 4] : [])].map(
          (words) =>
            new RegExp(
              `^${written
                .map((part, i) => {
                  if (i === gaps.length) return escaped(part);
                  const many = words > 1 && written[i + 1] === ' ' && i + 1 < gaps.length;
                  // Two gaps side by side never cut a word in two: "left Spending" isn't "left S" and "pending".
                  const apart = i > 0 && part === '' ? '(?<!\\p{L}(?=\\p{L}))' : '';
                  return `${escaped(part)}${apart}${/\p{L}$/u.test(part) ? '(?!\\p{L})' : ''}(${many ? `\\S+(?: \\S+){${words - 1}}` : '[^]+?'})`;
                })
                .join('')}$`,
              'u',
            ),
        ),
        gaps,
        says,
        clocks: new Set([...says.matchAll(/\b(?:a|desde|hasta) las? \{(\w+)\}/g)].map(([, name]) => name!)),
        days: new Set([...says.matchAll(/\bel \{((?:\w*[dD]ay\w*|date\w*|when|until|billTime)\d*)\}/g)].map(([, name]) => name!)),
        whole: new Set(gaps.filter((_, i) => /(?:^|[:.?!] )$/.test(written[i]!) && /^(?: \p{Lu}|$)/u.test(written[i + 1]!))),
        counts: new Set([...english.matchAll(/\{(stops\d*)\} stop loss/g)].map(([, name]) => name!)),
        lasts: new Set([...english.matchAll(/\{(\w+)\} (?:min|h|d|s|minutes|hours|days|seconds)(?![\p{L}\d])/gu)].map(([, name]) => name!)),
        labels: english.includes(' · '),
        quoted: new Set([...english.matchAll(/“\{(\w+)\}”/g)].map(([, name]) => name!)),
        weight: written.join('').length,
      };
    // Looked for by its longest word that stands free, so that a new price in a sentence doesn't try the whole list.
    const [word] = written
      .flatMap((part, i) =>
        [...part.matchAll(/[\p{L}’']+/gu)]
          .filter((m) => (m.index > 0 || i === 0) && (m.index + m[0].length < part.length || i === written.length - 1))
          .map((m) => m[0]),
      )
      .sort((a, b) => b.length - a.length);
    if (!word) bare.push(pattern);
    else byWord.set(word, [...(byWord.get(word) ?? []), pattern]);
  }

  /** What is filled in: a figure and a name stay, a word that is on the list is said, and with any other word the sentence isn't ours. */
  const gap = (text: string, as: string): string | null => {
    const name = as.replace(/\d+$/, '');
    // "At Late Opening" isn't "At {price}".
    if ((name === 'price' || name === 'shown') && (typed.has(text) || text.search(IS_TYPED) >= 0)) return null;
    if (typed.has(text)) return text;
    // A market keeps the name its own row has: "US Oil" is "Petróleo de EE. UU." in a sentence too.
    if (/^(?:name|nameOf|coin|base|baseOf|market|symbol)$/.test(name) && names.has(text)) return exact.get(text) ?? text;
    // "…f2fa50" is the end of a receipt's number, whatever letter it begins with.
    if (/^(?:id|receipt)$/.test(name) && IS_ID.test(text.replace(/^…/, ''))) return text;
    // An address and somebody's @name hold no word of a sentence.
    if (/^(?:@\w+|0x\w+…?\w*)$/.test(text)) return text;
    // Somebody's own name, or "the leader" where there is none.
    // "Saturday 2 Jan was your worst day": that is a day, whoever may be called like one.
    if (name === 'name' && /\d/.test(text) && day(text)) return day(text);
    if (name === 'name') return /^the /.test(text) ? whole(text) : speaks(text, true) ? null : text;
    if (/^(?:coin|base|market|symbol)(?:Of)?$/.test(name))
      return /^\S+(?: \S+){0,3}$/.test(text) &&
        /\p{L}/u.test(text) &&
        !/[.?!] /.test(text) &&
        !PRONOUN.test(text) &&
        !ENGLISH_WORD.test(text) &&
        !speaks(text, false)
        ? text
        : null;
    // "Checking your orders…": what is waited for, and it has to be on the list itself.
    if (name === 'awaited') return whole(text);
    if (name === 'booked' && !/[\d•]/.test(text)) return null;
    // A line that Search offers holds a name as somebody types it: "close half of btc", "send 20 to mara".
    if (name === 'typedAs')
      return /^\S+(?: \S+){0,2}$/.test(text) &&
        !/^(?:my|your|the|it|them|all|every\w*|each|half|this|that|these|those|several)\b/.test(text)
        ? text
        : null;
    // What ends a trade, by its name: "Oil stop loss" is none, and "Your US Oil stop loss is gone" is about US Oil.
    if (/^(?:guard|stopNoun|stopCap)$/.test(name) && !IS_EXIT.test(text)) return null;
    // "That is $5 in BTC, $2 in savings and $1 in ETH": each of them by itself.
    if (name === 'items') {
      const apart = text.includes('; '),
        and = / or \S+(?: \S+)?$/.test(text) ? 'o' : 'y',
        parts = text.split(apart ? '; ' : /, | (?:and|or) /).map((part) => whole(part) ?? gap(part, 'coin'));
      if (parts.some((part) => part === null)) return null;
      return apart || parts.length < 2 ? parts.join('; ') : `${parts.slice(0, -1).join(', ')} ${and} ${parts.at(-1)!}`;
    }
    // "close half of BTC, at 62,000": what a waiting order does, each part of it from the list.
    if (name === 'act') {
      const parts = text.split(', ').map((part) => whole(part) ?? (/^[\d.,]+(?:×| [\p{Lu}\d]+)$/u.test(part) ? part : null));
      return parts.some((part) => part === null) ? null : parts.join(', ');
    }
    // An example of what can be typed stays as it is typed: an order is read in English.
    if (name === 'line') return text;
    // Only what a refund on Home comes to, written as the till writes it: the two name the same one. Every other amount keeps the app's own way.
    if (name === 'refund') return LETTERS.test(text) && !/^Rp /.test(text) ? null : inDollars(text);
    if (!LETTERS.test(text)) return text;
    // "This account: the stop loss on BTC …" goes on with a sentence that begins large where it stands alone.
    if (name === 'words' && /^\p{Ll}/u.test(text)) {
      const sentence = whole(text) ?? whole(text[0]!.toUpperCase() + text.slice(1));
      if (sentence) return sentence[0]!.toLowerCase() + sentence.slice(1);
    }
    return whole(text) ?? (name === 'words' || ENGLISH_WORD.test(text) || speaks(text, false) ? null : text);
  };
  const look = (text: string): string | null => {
    const hit = exact.get(text) ?? day(text);
    if (hit !== null && hit !== undefined) return hit;
    // "↓ Buy 0.0075" on a chart is the label of a level that lies further down than the picture.
    if (/^[↑↓] \p{Lu}/u.test(text)) {
      const label = whole(text.slice(2));
      return label && text.slice(0, 2) + label;
    }
    const first = text[0]!,
      other = first === first.toLowerCase() ? first.toUpperCase() : first.toLowerCase(),
      same = exact.get(other + text.slice(1));
    // "stop loss" in the middle of a line is the "Stop loss" of a label.
    if (same && text.length > 1) return (first === first.toLowerCase() ? same[0]!.toLowerCase() : same[0]!.toUpperCase()) + same.slice(1);
    const near = [...new Set(text.match(/[\p{L}’']+/gu))].flatMap((word) => byWord.get(word) ?? []);
    for (const { test, gaps, says, weight, clocks, days, counts, lasts, labels, whole: free, quoted } of [...near, ...bare]
      .sort((a, b) => b.weight - a.weight)
      .flatMap((one) => one.tests.map((test) => ({ ...one, test })))) {
      const [, ...by] = test.exec(text) ?? [];
      if (!by.length || (!labels && by.some((it) => BETWEEN_LABELS.test(it)))) continue;
      // "Last {when}" is no sentence yet: with a word filled in, "Last week" has to be on the list itself, or it would be glued from two halves.
      if (
        weight < SENTENCE &&
        !gaps.includes('line') &&
        !gaps.includes('typedAs') &&
        !gaps.includes('awaited') &&
        !by.some((it) => !LETTERS.test(it) || /\d/.test(it) || names.has(it) || !speaks(it, false))
      )
        continue;
      const filled = new Map<string, string>();
      if (
        !gaps.every((name, i) => {
          if (counts.has(name) && !/[\d•]/.test(by[i]!)) return false;
          // ", $5 went out" goes on behind another sum: its comma stays in front, also where the Spanish begins with the verb.
          // A fee at the end brings its own comma, and keeps its place there.
          if (/^[,;] /.test(by[i]!) && text.startsWith(by[i]!)) return false;
          // "4.36 left" is an amount: with the label before it, its words would stand in front of that label.
          if (name === 'left' && /(?:^| )· /.test(by[i]!)) return false;
          if (lasts.has(name) && !/^[^\p{L}]*[\d•\ue000-\uefff]/u.test(by[i]!)) return false;
          // What stands in quotation marks is somebody's own name for a thing, or one of ours.
          if (!(free.has(name) && /[.?!]$/.test(by[i]!)) && !quoted.has(name) && name !== 'words' && REACHES.test(by[i]!)) return false;
          const it =
            quoted.has(name) && !/[“”]/.test(by[i]!)
              ? (whole(by[i]!) ?? by[i]!)
              : clocks.has(name) && !/\d:\d\d/.test(by[i]!)
                ? null
                : days.has(name) && !/^(?:[A-Z][a-z]+,? )?\d(?!\d?:\d)/.test(by[i]!)
                  ? /^\S+(?: \S+){0,5}$/.test(by[i]!)
                    ? whole(by[i]!)
                    : null
                  : gap(by[i]!, name);
          // "Close {part}everything": the space before the next word is in the gap.
          if (it !== null) filled.set(name, /^\s*/.exec(by[i]!)![0] + it.trim() + /\s*$/.exec(by[i]!)![0]);
          return it !== null;
        })
      )
        continue;
      return says.replace(GAP, (_, name: string, at: number) => {
        const it = filled.get(name) ?? '';
        return /[\p{L},] $/u.test(says.slice(0, at)) ? it.replace(LABEL, (word) => word.toLowerCase()) : it;
      });
    }
    // "Long · 5× · BTC" is three labels, and two sentences are two.
    for (const [cut, glue] of [
      [' · ', ' · '],
      [/(?<=[.?!]) (?=[\p{Lu}\d“$≈])/u, ' '],
    ] as const) {
      const parts = text.split(cut);
      if (parts.length < 2) continue;
      const all = parts.map((part) =>
        LETTERS.test(part) && !IS_ID.test(part) ? (whole(part) ?? (ENGLISH_WORD.test(part) || PRONOUN.test(part) ? null : part)) : part,
      );
      if (all.every((part) => part !== null) && all.some((part, i) => part !== parts[i])) return all.join(glue);
    }
    // Two sentences that stand on the list as one, with a third behind them.
    const all = text.split(/(?<=[.?!]) (?=[\p{Lu}\d“$≈])/u);
    if (all.length > 2 && all.length < 9)
      for (let cut = all.length - 1; cut > 0; cut--) {
        const ahead = whole(all.slice(0, cut).join(' ')),
          behind = ahead && whole(all.slice(cut).join(' '));
        if (behind) return `${ahead} ${behind}`;
      }
    // "BTC is liquidated, ETH ends at its stop loss": what happens to each trade, one after the other. Each has to be on the list.
    const each = text.split(', ');
    if (each.length > 1 && each.every((part) => EACH.test(part))) {
      const all = each.map(whole);
      if (all.every((part) => part !== null)) return all.join(', ');
    }
    if (text.endsWith(':')) {
      const label = whole(text.slice(0, -1));
      if (label) return `${label}:`;
    }
    // An answer is put together from sentences that are kept without their full stop.
    if (/[^.]\.$/.test(text)) {
      const sentence = whole(text.slice(0, -1));
      if (sentence) return /[.?!]$/.test(sentence) ? sentence : `${sentence}.`;
    }
    if (/^[,;] /.test(text)) {
      const part = whole(text.slice(2));
      if (part) return text.slice(0, 2) + part[0]!.toLowerCase() + part.slice(1);
    }
    // "about −$27" is "≈−$27" that a screen wrote out, and the list has the sign.
    if (ABOUT.test(text)) {
      const sign = whole(text.replace(ABOUT_ALL, '≈'));
      if (sign) return sign.replace(/≈/g, 'aprox. ');
    }
    // "Puts your BTC long in danger. [Cut to $400]": a button behind a sentence that has ended is none of its words.
    const [, sentence, button] = ENDED.exec(text) ?? [],
      told = sentence && whole(sentence);
    if (told) return told + button!;
    return null;
  };
  /** "Opening" is a word of ours and Late Opening is a shop: its name is taken out of the sentence first, and put back as it was typed. */
  const lookAround = (text: string): string | null => {
    const here = inside.filter((name) => text.includes(name));
    if (!here.length) return look(text);
    const names: string[] = [],
      masked = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${here.map(escaped).join('|')})(?![\\p{L}\\p{N}])`, 'gu'), (name) =>
        names.length < TYPED_MANY ? String.fromCharCode(TYPED + names.push(name) - 1) : name,
      );
    if (!names.length) return look(text);
    const it = LETTERS.test(masked) ? look(masked) : null;
    if (it !== null) return it.replace(IS_TYPED, (sign) => names[sign.charCodeAt(0) - TYPED]!);
    // A note may also be "Bitcoin", and "Buy Bitcoin" is still a sentence of ours. It counts only with every name in it as it was.
    const plainly = look(text);
    return plainly !== null && names.every((name) => plainly.includes(name)) ? plainly : null;
  };
  function whole(text: string): string | null {
    const key = flat(text);
    if (!LETTERS.test(key)) return null;
    if (typed.has(key)) return key;
    let it = found.get(key);
    if (it === undefined) {
      it = lookAround(key);
      if (found.size > MOST) {
        found.clear();
        told.clear();
      }
      found.set(key, it);
      if (it !== null) told.add(it);
      if (it === null && missed.size < MOST && key.search(IS_TYPED) < 0) missed.add(key);
    }
    return it;
  }
  const said = (text: string): string => {
    const it = whole(text);
    // The space around it belongs to what stands beside it; an identity match leaves non-breaking spaces untouched.
    return it === null || it === flat(text) ? text : /^\s*/.exec(text)![0] + it + /\s*$/.exec(text)![0];
  };
  return Object.assign(said, {
    whole,
    missed,
    keep: (names: ReadonlySet<string>) => {
      const was = typed;
      typed = new Set([...names].map(flat).filter((name) => LETTERS.test(name)));
      inside = [...typed]
        .filter((name) => /\s/.test(name) || !(plain.has(name) || /^[A-Z\d]{2,10}$/.test(name)))
        .sort((a, b) => b.length - a.length);
      const other = [...typed].filter((name) => !was.has(name)).concat([...was].filter((name) => !typed.has(name)));
      for (const text of found.keys()) if (other.some((name) => text.includes(name))) found.delete(text);
    },
    press: (text: string) => (typed.has(flat(text)) ? null : (exact.get(`button: ${text}`) ?? null)),
    late: (text: string) => (told.has(flat(text)) ? text : said(text)),
  });
}

// ---------------------------------------------------------------- an element
/** What a person reads or hears beside the text itself. */
const HEARD = [
  'aria-label',
  'aria-description',
  'aria-valuetext',
  'aria-roledescription',
  'aria-placeholder',
  'title',
  'placeholder',
  'alt',
  'label',
  // A column's name that the style sheet writes in front of its figure on a narrow screen.
  'data-name',
];
/** What stands in these is no text of ours. */
export const OWN: ReadonlySet<string> = new Set(['style', 'script', 'textarea', 'input', 'code', 'pre']);

/** The children of an element with their words said. Each element keeps its place among them, so none is built anew and no field loses the hand. */
export function childrenSaid(all: readonly unknown[], said: Said): readonly unknown[] {
  const isText = (it: unknown): it is string | number => typeof it === 'string' || typeof it === 'number',
    elements: unknown[] = [],
    line = all
      .map((it) => {
        if (isText(it)) return String(it);
        if (it === null || it === undefined || typeof it === 'boolean') return '';
        elements.push(it);
        return String.fromCharCode(FIRST + elements.length - 1);
      })
      .join('');
  if (!all.some((it) => typeof it === 'string' && LETTERS.test(it))) return all;
  const whole = elements.length && elements.length < 900 ? said.whole(line) : null;
  if (whole !== null) {
    const order = [...whole].filter((c) => ELEMENT.test(c)).map((c) => c.charCodeAt(0) - FIRST),
      around = (/^\s*/.exec(line)![0] + whole + /\s*$/.exec(line)![0]).split(ELEMENT);
    if (order.length === elements.length && order.every((n, i) => n === i)) {
      // The same order: what is written between two elements goes into the first place between them.
      const next: unknown[] = all.map(() => null);
      let at = 0,
        open = -1,
        fits = true;
      const close = (): void => {
        const text = around[at++]!;
        if (!text) return;
        if (open < 0) fits = false;
        else next[open] = text;
        open = -1;
      };
      all.forEach((it, i) => {
        if (isText(it) || it === null || it === undefined || typeof it === 'boolean') {
          if (open < 0) open = i;
          return;
        }
        close();
        next[i] = it;
        open = -1;
      });
      close();
      if (fits) return next;
    }
    if (order.length === elements.length) return around.flatMap((text, i) => (i < order.length ? [text, elements[order[i]!]] : [text]));
  }
  // Otherwise each stretch of text between two elements is a label of its own.
  const next = [...all];
  for (let i = 0; i < all.length; i++) {
    if (!isText(all[i])) continue;
    let end = i;
    while (
      end + 1 < all.length &&
      (isText(all[end + 1]) || all[end + 1] === null || typeof all[end + 1] === 'boolean' || all[end + 1] === undefined)
    )
      end++;
    const text = all
        .slice(i, end + 1)
        .filter(isText)
        .join(''),
      it = said(text);
    if (it !== text) {
      next[i] = it;
      next.fill(null, i + 1, end + 1);
    }
    i = end;
  }
  return next;
}
/** What an element of the page gets, in Spanish. What a component gets stays as it is: it may reckon with it, and hands it on to an element. */
export function propsSaid(type: unknown, props: Record<string, unknown>, said: Said, fragment: unknown): Record<string, unknown> {
  if (typeof type !== 'string' && type !== fragment) return props;
  if (!props || props.translate === 'no') return props;
  let next = props;
  const put = (name: string, value: unknown): void => {
    if (value === props[name]) return;
    if (next === props) next = { ...props };
    next[name] = value;
  };
  if (type !== fragment) for (const name of HEARD) if (typeof props[name] === 'string') put(name, said(props[name]));
  const { children } = props;
  // The app presses some of its own buttons by their name (`ui/desk/wishes.ts`), and that is the English one.
  if (type === 'button' || type === 'input') {
    const name = props['aria-label'] ?? children;
    if (typeof name === 'string' && said(name) !== name) put('data-en', name);
  }
  if (children === undefined || children === null || (typeof type === 'string' && OWN.has(type))) return next;
  // A choice without a value has its text as its value: what the app is told stays what it was.
  if (type === 'option' && props.value === undefined && (typeof children === 'string' || Array.isArray(children)))
    put('value', Array.isArray(children) ? children.filter((it) => it !== null && typeof it !== 'boolean').join('') : children);
  if (typeof children === 'string')
    put('children', (type === 'button' || props['data-verb'] ? said.press(children) : null) ?? said(children));
  else if (Array.isArray(children)) {
    // Words that were handed on by a component stand among the others as a list of their own.
    const inner = children.map((it) => (Array.isArray(it) ? same(it, childrenSaid(it, said)) : it));
    put('children', same(children, childrenSaid(same(children, inner), said)));
  }
  return next;
}
const same = <T>(was: readonly T[], is: readonly T[]): readonly T[] =>
  was.length === is.length && was.every((it, i) => it === is[i]) ? was : is;
