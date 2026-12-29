/**
 * Several trades in one breath. One of them is taken back or changed: "200 of eth and 300 of sol, no, only the sol", "forget the silver", "make the eth 250".
 * Or the next is said in short: "same for sol, but short", "100 each at 48k, 47k and 46k". The wish is written out the way it stands in the end, before any
 * reader sees it.
 */
import { patterned } from './patterns';
import { ONE, ZERO } from './seen';
import type { Coin, Figure } from './talk-words';

const SO =
    '(?: (?:,|[.;]|and|und|but|aber|no|nee|nein|noe|ne|nah|nope|wait|warte|ach|oh|aeh|uh|actually|sorry|quatsch|hang on|hold on|moment|halt|stop|hmm|or|oder|rather|well|naja|na|ok|okay|eigentlich|ehrlich gesagt|on second thought|on second thoughts|you know what|weisst du was|i mean|ich meine|then|dann))*',
  ART =
    '(?: (?:the|den|die|das|der|dem|my|mein\\w*|bei|beim|on|for|mit|with|in|into|fuer|auf|of|von|vom|do|mach|nimm|take|buy|one|trade|teil|part|bit))*',
  END =
    '(?: (?:please|bitte|pls|though|actually|doch|mal|instead|for now|erstmal|jetzt|now|then|dann|lieber|reicht|genuegt|is enough|is plenty|will do|only|nur|alone|allein|thanks|danke|trade|one|part|teil|order))*(?: [.!,])* $',
  ONLY = patterned(
    `${SO}(?: (?:only|just|nur|bloss|blos|make it|lets|let us|do|mach|keep|behalt|behalte|noch|doch|lieber|the|please|bitte))*? (?:only|just|nur|bloss|blos)(?: (?:do|mach|take|nimm|buy|keep|noch|doch|lieber|please|bitte))*${ART} M(\\d+)${END}`,
  ),
  /** "Three bnb and two litecoin, no, just the two litecoin." */
  ONLY_SO_MUCH = patterned(
    `${SO}(?: (?:make it|lets|do|mach|noch|doch|lieber|the|please|bitte))*? (?:only|just|nur|bloss|blos)${ART} ([DN]\\d+)(?: (?:dollars?|bucks|usd|coins?|stueck|worth))?${ART} M(\\d+)${END}`,
  ),
  /** "Vergiss das mit den 40 Dollar": which one that is, comes after it. */
  LEFT_OUT =
    / (?:[,.;]|and|und)(?: (?:ach|no|nee|and|und))* (?:vergiss|forget|scratch|skip|lass|streich)(?: (?:about|das|the|mit|den|die|thing|one|with|of|dollars?|[DN]\d+))+ $/,
  NOT = [
    // "Forget the sol", "skip silver", "without the eth", "ach ohne sol", "leave the hype alone".
    patterned(
      `${SO}(?: (?:please|bitte|just|lets|doch|lieber|mal))* (?:forget|scratch|skip|drop|leave out|leave|not|without|ohne|nicht|vergiss|lass|lasse|streich|never mind|nevermind|minus|except|ausser|kein|keine|keinen)(?: (?:about|out|mal|doch|bitte|lieber))*${ART} M(\\d+)(?: (?:weg|out|off|aus|raus|sein|bleiben|in ruhe|fallen|stecken|as it is|wie er ist|wie es ist|alone|be|open|offen|laufen|running))*${END}`,
    ),
    // "Sol doch nicht", "hype lass mal", "ach den eth weglassen".
    patterned(
      `${SO}${ART} M(\\d+)(?: (?:doch|lieber|lass|lasse|mal|bitte|besser|wir|ich|dann|erstmal|weg|out|sein|aus))* (?:nicht|lass|mal|weg|weglassen|streichen|vergessen|sein|not|out|aus)${END}`,
    ),
  ],
  WHICH =
    '(first|erste\\w*|second|zweite\\w*|third|dritte\\w*|last|letzte\\w*)((?: (?:one|two|beiden|zwei|N\\d+|order|trade|buy|kauf|teil|part|davon|of them|of those))*)',
  ONLY_WHICH = patterned(
    `${SO}(?: (?:make it|lets|do|mach|noch|doch|lieber|the|please|bitte))*? (?:only|just|nur|bloss|blos)${ART} ${WHICH}${END}`,
  ),
  NOT_WHICH = [
    patterned(
      `${SO}(?: (?:please|bitte|just|lets|doch|lieber|mal))* (?:forget|scratch|scrap|skip|drop|leave out|leave|not|without|ohne|nicht|vergiss|lass|lasse|streich|never mind|nevermind)(?: (?:about|out|mal|doch|bitte|lieber))*${ART} ${WHICH}(?: (?:weg|out|off|aus|raus|sein|fallen|stecken|alone|be))*${END}`,
    ),
    patterned(
      `${SO}${ART} ${WHICH}(?: (?:doch|lieber|lass|lasse|mal|bitte|besser|wir|ich|dann|erstmal|weg|out|sein|aus))* (?:nicht|lass|mal|weg|weglassen|streichen|vergessen|sein|not|out|aus)${END}`,
    ),
  ],
  /** "No, 400 of sol", "make the eth 250", "bei gold lieber schon bei 3680". */
  OTHER = patterned(
    `((?: (?:,|[.;]|no|nee|nein|noe|ne|nah|wait|warte|ach|oh|aeh|uh|actually|sorry|quatsch|hang on|hold on|moment|halt|hmm|rather|i mean|ich meine|make|mach|lieber|doch|but|aber|and|und))+)((?: (?:the|den|die|das|der|dem|my|mein\\w*|bei|beim|on|for|mit|with|in|into|fuer|auf|of|von|vom|at|to|make|make it|mach|lieber|rather|schon|doch|instead|stattdessen|nur|only|just|worth|please|bitte|one|statt|it|soll|should be|be|dollars?|bucks|M\\d+|[DNCSX]\\d+))+)(?: [.!,])* $`,
  ),
  CORRECTS =
    / (?:no|nee|nein|noe|ne|nah|wait|warte|ach|actually|sorry|quatsch|hang on|hold on|moment|halt|rather|i mean|ich meine|lieber|make|instead|stattdessen|doch) /,
  SEP = /^(?:and|und|,|plus|sowie|[.;])$/,
  SMALL =
    /^(?:the|a|an|my|mein\w*|den|die|das|der|dem|auch|also|then|dann|noch|both|for|fuer|in|into|on|of|von|bei|beim|with|mit|auf|some|worth)$/,
  VERB =
    /^(?:buy|sell|long|short|close|kauf\w*|verkauf\w*|schliess\w*|mach|nimm|take|tell|sag|set|setz\w*|put|pack|steck\w*|leg|open|cancel|storniere?|loesch\w*|get|grab|hol|ping|alert|move|bring|flip|dreh|halve|halbier\w*|reduce|add|go|geh)$/,
  FIG = /^[A-LN-Z]\d+$/,
  NAME = /^M(\d+)$/;

/** The words of `head` without the wish about this market. Null: it isn't clear what would be left. */
function drop(head: readonly string[], gone: number, same: (a: number, b: number) => boolean): string[] | null {
  const names = head.flatMap((w, i) => (NAME.test(w) ? [{ i, n: Number(NAME.exec(w)![1]) }] : [])),
    k = names.findIndex((x) => same(x.n, gone));
  if (k < 0 || names.length < 2 || names.filter((x) => same(x.n, gone)).length > 1) return null;
  // Between two names the last "and" or comma parts them.
  const cuts: number[] = [];
  for (let j = 1; j < names.length; j++) {
    let at = -1;
    for (let i = names[j - 1]!.i + 1; i < names[j]!.i; i++) if (SEP.test(head[i]!)) at = i;
    if (at < 0) return null;
    cuts.push(at);
  }
  const from = (j: number): number => (j === 0 ? 0 : cuts[j - 1]!),
    to = (j: number): number => cuts[j] ?? head.length,
    start = (j: number): number => {
      let i = from(j);
      while (i < head.length && SEP.test(head[i]!)) i++;
      return i;
    },
    // Nothing of its own: "eth and [my hype]", with what is said of both around it.
    bare = (a: number, b: number): boolean => head.slice(a, b).every((w) => SMALL.test(w) || NAME.test(w) || SEP.test(w)),
    tidy = (words: string[]): string[] => {
      let i = words.length;
      while (i > 0 && SEP.test(words[i - 1]!)) i--;
      return words.slice(0, i);
    };
  // "Sui for 20, link for 100": each has an amount of its own.
  const own = (a: number, b: number): boolean => [a, b].every((j) => head.slice(from(j), to(j)).some((w) => FIG.test(w)));
  let end = names[k]!.i + 1;
  if (k > 0) {
    let begin = from(k);
    while (begin > 0 && SEP.test(head[begin - 1]!)) begin--;
    // "Close eth and hype both", "mach eth und hype zu": what comes after a bare name is said of the others too.
    if (!own(k, k - 1) && bare(from(k), end) && head.slice(names[k - 1]!.i + 1, from(k)).every((w) => SMALL.test(w) || SEP.test(w))) {
      const left = [...head.slice(0, begin), ...head.slice(end)];
      return tidy(left);
    }
    if (k < names.length - 1) return tidy([...head.slice(0, begin), ...head.slice(from(k + 1))]);
    const zu = /^(?:zu|dicht|weg|raus)$/.test(head.at(-1)!) && !head.slice(0, begin).includes(head.at(-1)!) ? [head.at(-1)!] : [];
    return tidy([...head.slice(0, begin), ...zu]);
  }
  // The first of them goes: what stood before it for both has to stay.
  const next = start(1);
  if (!own(0, 1) && head.slice(end, next).every((w) => SEP.test(w)) && bare(next, names[1]!.i + 1)) {
    let begin = names[0]!.i;
    while (begin > 0 && /^(?:the|my|mein\w*|den|die|das|der|dem|bei|beim)$/.test(head[begin - 1]!) && SMALL.test(head[next]!)) begin--;
    return tidy([...head.slice(0, begin), ...head.slice(next)]);
  }
  end = to(0);
  if (VERB.test(head[next]!)) {
    // "Tell me when gold …": who is to be told stays.
    return tidy(head.slice(next));
  }
  const like = (a: string, b: string): boolean => a === b || (FIG.test(a) && FIG.test(b)) || (NAME.test(a) && NAME.test(b)),
    at = head.slice(0, end).findIndex((w) => like(w, head[next]!));
  // "Long sol for 75, 250 of nvidia": what stands before the name that goes is said of the next one too.
  const until = Math.min(names[0]!.i, ...head.flatMap((w, i) => (FIG.test(w) ? [i] : [])));
  if (at > names[0]!.i || (own(0, 1) && at > until))
    return tidy([...head.slice(0, until).filter((w) => !SMALL.test(w)), ...head.slice(next)]);
  return at < 0 ? null : tidy([...head.slice(0, at), ...head.slice(next)]);
}

const SAME =
    '(?:(?:do |make |mach )?(?:the |das |die |den )?(?:exact |exactly |genau )?(?:same|likewise|ditto|dito|gleiche|selbe|dasselbe|dieselbe|gleiches|selbes|genauso|ebenso)(?: (?:thing|again|deal|trade|order|goes|nochmal|noch mal|nochmals|auch|bitte|please|noch|mal|einmal|once more|for me))*)',
  TOO = '(?:too|as well|likewise|ditto|dito|auch|genauso|ebenso|ebenfalls|dasselbe|das gleiche|the same|same)',
  WITH = '(?: (?:for|on|with|in|into|bei|beim|mit|auf|fuer|to|my|mein\\w*|the|den|die|das|dem|der|again|nochmal|auch|bitte|please))*',
  /** What may differ the second time: "but short", "aber nur 100", "with target 40". */
  BUT =
    '((?: (?:but|aber|only|nur|just|with|mit|at|bei|for|fuer|and|und|a|an|einem?|ein|dollars?|bucks|long|short|stop|stopp|sl|target|tp|ziel|hebel|leverage|instead|stattdessen|though|dafuer|als|as|,|[NDCXSR]\\d+))*)',
  AGAIN = [
    patterned(
      `(?: (?:,|[.;]|and|und|then|dann))+ ${SAME}((?: (?:with|mit|for|fuer|only|nur|but|aber|[ND]\\d+|dollars?|bucks))*?)${WITH} M(\\d+)${BUT}(?: (?:please|bitte|danke|thanks|too|auch))*(?: [.!])* $`,
    ),
    patterned(
      `(?: (?:,|[.;]|and|und|then|dann))+()(?: (?:my|mein\\w*|bei|beim|for|on|the|den|die|das|dem|der|with|mit|in|auf|fuer))* M(\\d+) ${TOO}${BUT}(?: (?:please|bitte|danke|thanks|too|auch))*(?: [.!])* $`,
    ),
  ],
  AT =
    /^(?:at|bei|auf|to|zu|hits|below|above|under|over|unter|ueber|reaches|stop|stopp|sl|target|tp|ziel|limit|erreicht|until|till|bis|ab|von|from)$/,
  EXIT = { stop: /^(?:stop|stopp|sl|stoploss)$/, target: /^(?:target|tp|ziel|kursziel)$/ };

/** "Long eth for 200 with 3x and a 3 percent stop, same for sol but short": the second one in full. */
function again(text: string, figures: Figure[], same: (a: number, b: number) => boolean): string {
  const m = AGAIN.map((x) => x.exec(text)).find((x) => !!x);
  if (!m) return text;
  const first = text.slice(0, m.index).trim().split(' '),
    names = first.flatMap((w) => (NAME.test(w) ? [Number(NAME.exec(w)![1])] : [])),
    other = Number(m[2]);
  if (!names.length || names.some((n) => !same(n, names[0]!)) || same(names[0]!, other)) return text;
  // Which figure of the first one is what: a price said for one market is none for the other.
  const small = (i: number): string => {
      let k = i - 1;
      while (
        k >= 0 &&
        /^(?:a|an|the|einem?|ein|mein\w*|my|loss|auf|at|bei|to|zu|of|von|is|liegt|with|mit)$/.test(first[k]!) &&
        i - k < 3 &&
        !(AT.test(first[k]!) && !/^(?:auf|at|bei|to|zu)$/.test(first[k]!))
      )
        k--;
      return first[k] ?? '';
    },
    use = (i: number): 'stop' | 'target' | 'price' | 'lever' | 'size' => {
      const w = first[i]!;
      if (EXIT.stop.test(small(i)) || (w[0] === 'C' && EXIT.stop.test(first[i + 1] ?? ''))) return 'stop';
      if (EXIT.target.test(small(i)) || (w[0] === 'C' && EXIT.target.test(first[i + 1] ?? ''))) return 'target';
      if (w[0] === 'X') return 'lever';
      return /^[ND]/.test(w) && AT.test(first[i - 1] ?? '') ? 'price' : 'size';
    },
    uses = new Map(first.flatMap((w, i) => (FIG.test(w) ? [[i, use(i)] as const] : []))),
    copy = [...first];
  // Two amounts: more than one wish stands there.
  if ([...uses.values()].filter((x) => x === 'size').length > 1) return text;
  for (const [i, x] of uses)
    if (x === 'size') {
      const w = inDollars(` ${first.join(' ')} `, first[i]!, figures);
      first[i] = w;
      copy[i] = w;
    }
  const done = new Set<number>(),
    put = (as: string, fig: string): boolean => {
      const those = [...uses].filter(([, x]) => x === as).map(([i]) => i);
      if (those.length > 1) return false;
      if (those.length) {
        copy[those[0]!] = fig;
        done.add(those[0]!);
      } else
        copy.push(...(as === 'stop' || as === 'target' ? [as, fig] : as === 'price' ? ['at', fig] : as === 'lever' ? ['with', fig] : []));
      return !!those.length || as !== 'size';
    },
    differs = `${m[1]} ${m[3]}`.trim().split(/ +/).filter(Boolean);
  for (const [i, w] of differs.entries()) {
    if (/^(?:long|short)$/.test(w)) {
      const sides = first.flatMap((x, k) => (/^(?:long|short|buy|kauf\w*)$/.test(x) ? [k] : []));
      if (sides.length > 1) return text;
      if (sides.length) copy[sides[0]!] = w;
      else copy.unshift(w);
    }
    if (!FIG.test(w)) continue;
    let k = i - 1;
    while (k >= 0 && /^(?:a|an|at|bei|auf|einem?|ein)$/.test(differs[k]!) && i - k < 3) k--;
    const near = [differs[k] ?? '', w[0] === 'C' ? (differs[i + 1] ?? '') : ''],
      as = near.some((x) => EXIT.stop.test(x))
        ? 'stop'
        : near.some((x) => EXIT.target.test(x))
          ? 'target'
          : w[0] === 'X'
            ? 'lever'
            : /^(?:at|bei)$/.test(differs[i - 1] ?? '')
              ? 'price'
              : 'size';
    if (as === 'size' && w[0] === 'S') {
      const was = [...uses].filter(([, x]) => x === 'size').map(([at]) => figures[Number(first[at]!.slice(1))]!);
      if (was.length !== 1 || !/^[ND]$/.test(was[0]!.is)) return text;
      if (
        !put('size', `${was[0]!.is}${figures.push({ is: was[0]!.is, v: (was[0]!.v * figures[Number(w.slice(1))]!.v) / ONE, or: [] }) - 1}`)
      )
        return text;
    } else if (!put(as, w)) return text;
  }
  for (const [i, x] of uses)
    if (!done.has(i) && (x === 'price' || ((x === 'stop' || x === 'target') && /^[ND]/.test(first[i]!)))) return text;
  return ` ${[...first, 'and', ...copy.map((w) => (NAME.test(w) ? `M${other}` : w))].join(' ')} `;
}

/** "For 200", "200 of sol", "sol 200": so many dollars. Two or more orders are written out of it, and each has to say so. */
function inDollars(text: string, w: string, figures: Figure[]): string {
  if (w[0] !== 'N' || / (?:coins?|stueck|shares?|tokens|units|stk) /.test(text)) return w;
  return patterned(
    ` (?:for|fuer|with|mit|total|insgesamt|zusammen|put|steck\\w*|pack|M\\d+) ${w} | ${w} (?:of|in|on|auf|into|worth|total|insgesamt|zusammen|each|jeweils) `,
  ).test(text)
    ? `D${figures.push({ ...figures[Number(w.slice(1))]!, is: 'D' }) - 1}`
    : w;
}
const PRICES =
    / (?:at|bei|zu|auf|over|across|between|zwischen|ueber|on|to)((?: (?:at|bei|zu|auf|,|and|und|then|dann|also|auch|another|[ND]\d+))+)(?= )/g,
  EACH = / (?:each|apiece|jeweils|je|jede\w*|each time|every time)(?= )/g,
  SPREAD =
    / (?:(?:gleichmaessig |evenly |equally )?(?:split|spread|verteilt|verteil\w*|aufgeteilt|aufteil\w*|teil\w*|divided|gleichmaessig|evenly|equally|insgesamt|in total|total|altogether|zusammen)(?: (?:evenly|equally|gleichmaessig|up|out|auf|equal parts))?)(?= )/g,
  OPENS = / (?:buy|kauf\w*|long|short|put|hol|nimm|limit|limits|order|orders|bids?|get|grab|invest\w*|ladder|leg|pack|steck) /;
/** "Btc 100 at 48k 100 at 47k 100 at 46k", "eth 1500 1450 1400 je 50 dollar kaufen": each price with its amount. */
const PAIRS =
    /^((?: (?!M\d|[A-Z]\d)\S+)*?) (M\d+)((?: (?!M\d|[A-Z]\d)\S+)*?)((?:(?: (?:,|and|und|then|dann|another|noch|nochmal|more|also))* [ND]\d+(?: (?:dollars?|bucks|worth))? (?:at|bei|zu|when it hits) [ND]\d+){2,5})((?: (?:please|bitte|kaufen|long|short|[.!]))*) $/,
  EACH_AT =
    /^((?: (?!M\d|[A-Z]\d)\S+)*?) (M\d+)((?: (?:at|bei|zu|limit|limits|long|short|kaufen|buy|kauf|orders?|on))*)((?:(?: (?:,|and|und))* [ND]\d+){2,5})(?: ,)? (?:je|jeweils|each)(?: (?:for|fuer|mit|with))? ([ND]\d+)((?: (?:dollars?|bucks|please|bitte|kaufen|long|short|worth|each|[.!]))*) $/;
function listed(text: string, figures: Figure[]): string {
  if (
    / (?:close|sell|verkauf\w*|schliess\w*|stop|stopp|sl|target|tp|ziel|alert|tell|sag|bescheid|move|cancel|if|wenn|my|mein\w*|split|total|insgesamt) /.test(
      text,
    )
  )
    return text;
  const a = PAIRS.exec(text),
    b = a ? null : EACH_AT.exec(text),
    m = a ?? b;
  if (!m) return text;
  const said = `${m[1]!} ${m[3]!} ${(a ? m[5] : m[6])!} `,
    side = / short\w* | down | runter /.test(said) ? 'short' : / long /.test(said) ? 'long' : 'buy',
    figs = (a ? m[4]! : m[4]!).match(/[ND]\d+/g) ?? [],
    v = (w: string): bigint => figures[Number(w.slice(1))]!.v,
    pairs = a ? figs.flatMap((w, i) => (i % 2 ? [[figs[i - 1]!, w] as const] : [])) : figs.map((w) => [m[5]!, w] as const),
    at = pairs.map((x) => v(x[1])),
    [low, high] = [at.reduce((x, y) => (x < y ? x : y)), at.reduce((x, y) => (x > y ? x : y))];
  if (
    low <= ZERO ||
    high * 2n > low * 3n ||
    new Set(at).size !== at.length ||
    (!!b && pairs.some((x) => v(x[0]) * 2n >= low && x[0]![0] === 'N'))
  )
    return text;
  return ` ${pairs.map(([sum, price]) => `${side} ${m[2]!} for D${figures.push({ ...figures[Number(sum.slice(1))]!, is: 'D' }) - 1} at ${price}`).join(' and ')} `;
}
/** "100 of btc at 48k, 47k and 46k each", "300 split over 48k, 47k and 46k": one order for each price. */
function ladder(given: string, figures: Figure[]): string {
  const text = listed(inParts(given, figures), figures);
  if (
    (text.match(/ M\d+(?= )/g) ?? []).length !== 1 ||
    !(OPENS.test(text) || /^ [ND]\d+ (?:of |dollars? |bucks |in |auf )*M\d+ /.test(text)) ||
    / (?:close|sell|verkauf\w*|schliess\w*|stop|stopp|sl|target|tp|ziel|alert|tell|sag|bescheid|move|cancel) /.test(text)
  )
    return text;
  const v = (w: string): bigint => figures[Number(w.slice(1))]!.v;
  const each = EACH.test(text),
    spread = SPREAD.test(text);
  EACH.lastIndex = SPREAD.lastIndex = 0;
  if (each === spread) return text;
  for (const m of text.matchAll(PRICES)) {
    const at = m[1]!.match(/[ND]\d+/g) ?? [],
      all = at.map(v);
    if (at.length < 2 || at.length > 5) continue;
    const [low, high] = [all.reduce((a, b) => (a < b ? a : b)), all.reduce((a, b) => (a > b ? a : b))];
    if (low <= ZERO || high * 2n > low * 3n || new Set(all).size !== at.length) continue;
    const base = text
        .replace(m[0], ' ')
        .replace(EACH, ' ')
        .replace(SPREAD, ' ')
        .replace(/(?: (?:,|over|across|in|with|mit|auf|and|und))+ $/, ' ')
        .replace(/ +/g, ' ')
        .trim(),
      sums = ` ${base} `.match(/ [NDSCX]\d+(?= )/g) ?? [],
      sum = sums.filter((x) => /^ [ND]/.test(x)).map((x) => x.trim());
    if (sum.length !== 1 || sums.some((x) => /^ [SC]/.test(x))) return text;
    const cent = ONE / 100n,
      as = inDollars(text, sum[0]!, figures)[0] as 'N' | 'D',
      one = each
        ? inDollars(text, sum[0]!, figures)
        : `${as}${figures.push({ is: as, v: as === 'D' || v(sum[0]!) >= 10n * ONE ? (v(sum[0]!) / BigInt(at.length) / cent) * cent : v(sum[0]!) / BigInt(at.length), or: [] }) - 1}`;
    return ` ${at.map((x) => `${base.replace(sum[0]!, one)} at ${x}`).join(' and ')} `;
  }
  return text;
}

/** "Half now and half at 47k", "a third at 1700, a third at 1800 and let the rest run": one order for each part. */
const NOW = '(?:now|jetzt|right now|right away|sofort|gleich|direkt|at market|at the market|immediately|straight away)',
  PIECE = `(?:(?:a |an |the |my |die |den |das |ein |einen |another |andere |other |zweite |second |nochmal |noch |weitere )*(S\\d+|C\\d+|rest|remainder|others?|halbe)(?: (?:of it|davon|of that|of them))?)(?: (?:zu|weg|raus|off))?(?: (?:(?:at|bei|zu|auf|on|when it hits|wenn es|if it hits)(?: (?:about|around|etwa|rund))? ([ND]\\d+)|(${NOW})))(?: (?:zu|weg|raus))?`,
  PIECES = patterned(` ${PIECE}(?: (?:,|and|und|then|dann|aber|but))+ ${PIECE}(?:(?: (?:,|and|und|then|dann|aber|but))+ ${PIECE})?(?= )`),
  RUNS =
    /(?: (?:,|and|und|then|dann|aber|but))+ (?:(?:let|lass|leave|keep)(?: (?:the|den|die|das))* (?:rest|remainder)(?: (?:run|laufen|open|offen|on|running|weiterlaufen|stehen|alone|going))*|(?:the |den |der )?(?:rest|remainder) (?:runs|bleibt|laeuft|stays)(?: (?:open|offen|weiter|on))?)(?= )/;
function inParts(given: string, figures: Figure[]): string {
  // "Eth zur hälfte jetzt zu und den rest bei 1700".
  const text = given.replace(
    /^ (?:(?:bitte|mach\w*|schliess\w*|verkauf\w*|mir|mal|den|die|das|mein\w*|sell|close|my) )*(M\d+)(?: (?:long|short|trade|position|zur|auf|bitte|mal))* (S\d+)(?: (?:zu|jetzt|gleich|sofort|direkt|raus|weg|verkaufen|schliessen|zumachen|now))+(?: ,)? (?:und|and)(?: (?:dann|then))? (?:den|der|die|das|the) (?:rest|andere\w*|other)(?: (?:haelfte|S\d+|half))? (?:bei|at|auf|ab) ([ND]\d+)(?: (?:zu|raus|weg|verkaufen|schliessen|zumachen))?(?=(?: [.!])* $)/,
    ' close $2 of $1 and close $1 at $3',
  );
  if ((text.match(/ M\d+(?= )/g) ?? []).length !== 1 || / (?:stop|stopp|sl|target|tp|ziel|alert|tell|sag|bescheid|cancel|move) /.test(text))
    return text;
  // The name between the first part and its price: "half of my eth now".
  const named =
      /( (?:S\d+|C\d+))((?: (?:off|of|from|on|von|vom|bei|beim|my|mein\w*|the|den|die|das|dem|der))* M\d+(?: (?:long|short|trade|position|coins?))*)((?: (?:off|zu|weg|raus))?)(?= )/.exec(
        text,
      ),
    closes = / (?:close|sell|verkauf\w*|schliess\w*|cash|take|raus|trim|zu|off|cut|exit)(?= )/.test(text),
    said = closes && named ? text.replace(named[0], `${named[1]!}${named[3]!}`).replace(RUNS, '') : text,
    m = PIECES.exec(said);
  if (!m) return text;
  const parts = [1, 4, 7].flatMap((i) => (m[i] ? [{ what: m[i]!, at: m[i + 1], now: !!m[i + 2] }] : [])),
    v = (w: string): bigint =>
      w === 'halbe'
        ? ONE / 2n
        : /^[SC]/.test(w)
          ? w[0] === 'C'
            ? figures[Number(w.slice(1))]!.v / 100n
            : figures[Number(w.slice(1))]!.v
          : ZERO,
    rest = parts.filter((p) => !/\d/.test(p.what) && p.what !== 'halbe');
  if (parts.length < 2 || rest.length > 1 || (rest.length && rest[0] !== parts.at(-1))) return text;
  const sum = parts.reduce((x, p) => x + v(p.what), ZERO);
  if (sum > ONE + 1000n || (rest.length && sum >= ONE)) return text;
  if (closes) {
    if (!named) return text;
    const M = /M\d+/.exec(named[2]!)![0],
      other = said
        .replace(m[0], ' ')
        .replace(
          / (?:close|sell|verkauf\w*|schliess\w*|cash|take|raus|trim|zu|off|cut|exit|please|bitte|mach|mir|me|out|mal|of|my|jeweils|each|[,.!])(?= )/g,
          ' ',
        )
        .trim();
    // Something else is said as well.
    if (other || !parts.some((p) => p.at)) return text;
    // Each part is one of the whole as it is now: after "half now" the rest is all of what is left.
    const lines = parts.map((p) => {
      const share = !rest.length || p !== rest[0] ? ` S${figures.push({ is: 'S', v: v(p.what), or: [] }) - 1} of` : '';
      return `close${share} ${M}${p.at ? ` at ${p.at}` : ''}`;
    });
    // Two parts now and later: the second one would be a share of what is left by then.
    return parts.filter((p) => p.now).length > 1 ? text : ` ${lines.join(' and ')} `;
  }
  if (!OPENS.test(said) && !/^ [ND]\d+ (?:of |dollars? |bucks |in |auf |worth of )*M\d+ /.test(said)) return text;
  const left = said
      .replace(m[0], ' ')
      .replace(/ +/g, ' ')
      .replace(/(?: (?:,|and|und))+ $/, ' ')
      .trim(),
    sums = (` ${left} `.match(/ [ND]\d+(?= )/g) ?? []).map((x) => x.trim());
  if (sums.length !== 1 || / [SC]\d+ /.test(` ${left} `)) return text;
  const whole = figures[Number(inDollars(text, sums[0]!, figures).slice(1))]!,
    cent = ONE / 100n;
  let gone = ZERO;
  const lines = parts.map((p, i) => {
    const part = (whole.v * v(p.what)) / ONE,
      // The last one takes what the cents of the others left.
      n = p === rest[0] || (i === parts.length - 1 && sum >= ONE - 1000n) ? whole.v - gone : ((part + cent / 2n) / cent) * cent;
    gone += n;
    return `${left.replace(sums[0]!, `${whole.is}${figures.push({ is: whole.is, v: n, or: [] }) - 1}`)}${p.at ? ` at ${p.at}` : ''}`;
  });
  return ` ${lines.join(' and ')} `;
}

const PLACE: readonly [RegExp, number][] = [
  [/^(?:first|erst)/, 0],
  [/^(?:second|zweit)/, 1],
  [/^(?:third|dritt)/, 2],
  [/^(?:last|letzt)/, -1],
];
const EVENLY =
    /^(?:split|teilen?|evenly|equally|gleich|gleichmaessig|gleichen|gleiche|teilen|teile|verteil\w*|aufgeteilt|aufteilen|aufteil\w*|even|equal|parts|amounts|zu|between|among|zwischen|them|the|total|insgesamt|zusammen|together|altogether|it|each|jeweils|beide|both|,|up|auf|divided|divide|over|across)$/,
  SPLIT =
    / (?:split|teile?|evenly|equally|gleich verteilt|gleichmaessig|gleichen teilen|gleiche teile|verteil\w*|aufgeteilt|aufteil\w*|equal parts|equal amounts|divide|divided) /,
  /** The same for each: "50 each on btc, eth and sol". */
  EACH_OF = / (?:each|jeweils|apiece|je|per coin|a piece|pro stueck|every one|each one) /,
  SUMMED = / (?:davon|of that|of which|of it|with|mit|zusammen|insgesamt|together|total|in total|between them|altogether) /,
  REST =
    / (?:(?:the|den|der|das|all the) )?(?:rest|remainder|remaining|uebrige\w*|other half|andere haelfte)(?: (?:of it|davon|goes|geht|kommt|soll|bitte|please|then|dann|all))* (?:into|in|for|fuer|auf|on|bei|to|goes to)(?: (?:the|den|die|das))? (M\d+)(?= )/,
  /** What only says that the coins themselves are meant. */
  KEPT =
    /^(?:both|beide\w*|beides|all|alle|spot|for|fuer|zum|to|behalten|hold|keep|coins?|actual|direkt|kaufen|direct\w*|please|bitte|die|the|as|als|echte|real|thanks|danke|,|[.!])$/;
/** "500 for the two of them, 350 of it in xrp", "a third in xrp and the rest in bnb", "5 percent, split evenly": so much for each. */
function shared(given: string, figures: Figure[], same: (a: number, b: number) => boolean): string {
  const text = given.replace(/ (?:a |the )?S(\d+)(?: (?:in|on|for))? (?:each|jeweils|apiece|je|both)(?= )/, (hit, n: string) => {
    const many = BigInt(given.match(/ M\d+(?= )/g)?.length ?? 0),
      off = figures[Number(n)]!.v * many - ONE;
    return many > 1n && off < 10n && off > -10n ? ' evenly' : hit;
  });
  const words = text.trim().split(' '),
    figs = words.flatMap((w, i) => (/^[NDCS]\d+$/.test(w) ? [{ i, w }] : [])),
    names = words.flatMap((w, i) => (NAME.test(w) ? [{ i, w, n: Number(NAME.exec(w)![1]) }] : [])),
    of = (w: string): Figure => figures[Number(w.slice(1))]!,
    cent = ONE / 100n,
    add = (is: Figure['is'], v: bigint): string => `${is}${figures.push({ is, v, or: [] }) - 1}`,
    list = (from: readonly { i: number }[]): boolean =>
      from.every((x, k) => k === 0 || words.slice(from[k - 1]!.i + 1, x.i).every((w) => SEP.test(w) || SMALL.test(w))),
    side = / short\w* | fallende\w* | down /.test(text)
      ? / long | buy | kauf\w* /.test(text)
        ? null
        : 'short'
      : / long /.test(text)
        ? 'long'
        : 'buy',
    exits =
      / (?:stops?|stopp|sl|target|tp|ziel|at|bei|if|wenn|when|X\d+|close|sell|verkauf\w*|schliess\w*) (?!M\d)/.test(
        text.replace(REST, ' '),
      ) || / X\d+ /.test(text);
  if (names.length < 2) return text;
  const total = figs[0];
  // ---- the rest
  const rest = REST.exec(text);
  if (rest && side && total && /^[ND]/.test(total.w) && !exits && figs.length > 1 && figs.length === names.length) {
    const last = Number(NAME.exec(rest[1]!)![1]),
      tail = text
        .slice(rest.index + rest[0].length)
        .trim()
        .split(' ')
        .filter(Boolean),
      parts = figs.slice(1).map((f, k) => ({ f, m: names[k]! }));
    if (
      names.at(-1)!.n === last &&
      tail.every((w) => KEPT.test(w)) &&
      parts.every((p) => /^[NDS]/.test(p.f.w) && Math.abs(p.m.i - p.f.i) < 6) &&
      !names.some((x, k) => names.some((y, j) => j < k && same(x.n, y.n)))
    ) {
      const whole = of(total.w).v,
        each = parts.map((p) => (p.f.w[0] === 'S' ? (((whole * of(p.f.w).v) / ONE + cent / 2n) / cent) * cent : of(p.f.w).v)),
        left = whole - each.reduce((a, b) => a + b, ZERO);
      if (left > ZERO)
        return ` ${[...parts.map((p, k) => `${side} ${p.m.w} for ${add('D', each[k]!)}`), `${side} M${last} for ${add('D', left)}`].join(' and ')} `;
    }
  }
  // ---- so much of it in one of the two
  if (
    total &&
    /^[ND]/.test(total.w) &&
    figs.length === 2 &&
    names.length === 3 &&
    same(names[2]!.n, names[0]!.n) !== same(names[2]!.n, names[1]!.n) &&
    !same(names[0]!.n, names[1]!.n) &&
    list(names.slice(0, 2)) &&
    figs[1]!.i > names[1]!.i &&
    names[2]!.i > figs[1]!.i &&
    total.i < figs[1]!.i &&
    SUMMED.test(text) &&
    !exits
  ) {
    const part = figs[1]!.w,
      whole = of(total.w).v,
      x = part[0] === 'S' ? (((whole * of(part).v) / ONE + cent / 2n) / cent) * cent : of(part).v;
    if (/^[NDS]/.test(part) && x > ZERO && x < whole && side)
      return ` ${names
        .slice(0, 2)
        .map((m) => `${side} ${m.w} for ${add('D', same(m.n, names[2]!.n) ? x : whole - x)}`)
        .join(' and ')} `;
  }
  // ---- as much for each of them
  const each =
    !SPLIT.test(text) &&
    EACH_OF.test(text) &&
    !/ (?:my|mein\w*|add|margin|marge|order|orders|coins?|stueck|shares?|C\d+ (?:each|jeweils|apiece|je)|(?:je|jeweils) C\d+|zu|dicht|raus|weg|off|out|close|sell|verkauf\w*|schliess\w*|reduce|cut|trim|take|nimm|mach|lever\w*|hebel) /.test(
      text.replace(/ (?:(?:hebel|leverage) (?=X\d)|pro stueck(?= ))/g, ' '),
    );
  if ((SPLIT.test(text) || each) && names.length <= 5 && !names.some((x, k) => names.some((y, j) => j < k && same(x.n, y.n)))) {
    const use = (i: number): string => ` ${words.slice(Math.max(0, i - 2), i).join(' ')} `,
      isExit = (i: number): boolean =>
        / (?:stops?|stopp|sl|target|targets|tp|ziel) /.test(` ${words.slice(Math.max(0, i - 2), i + 2).join(' ')} `),
      sizes = figs.filter((f) => !isExit(f.i) && !/ (?:at|bei) $/.test(use(f.i)));
    if (sizes.length !== 1 || sizes[0]!.w[0] === 'S') return text;
    const f = sizes[0]!,
      v = of(f.w).v,
      k = BigInt(names.length),
      risk = / (?:risk\w*|riskier\w*) /.test(` ${words.slice(Math.max(0, f.i - 3), f.i + 3).join(' ')} `),
      free = f.w[0] === 'C' && !risk,
      part = add(
        f.w[0] === 'N' && !/ (?:coins?|stueck|shares?|tokens|units) /.test(text) ? 'D' : of(f.w).is,
        each ? v : f.w[0] === 'C' ? v / k : (v / k / cent) * cent,
      ),
      amount = risk ? `risk ${part}` : free ? `with ${part} of my free money` : `for ${part}`,
      ends = figs
        .filter((x) => x.i !== f.i)
        .map((x) => {
          const said =
            words.slice(Math.max(0, x.i - 2), x.i).findLast((w) => /^(?:targets?|tp|ziel|stops?|stopp|sl)$/.test(w)) ??
            words[x.i + 1] ??
            '';
          return ` ${/^(?:targets?|tp|ziel)$/.test(said) ? 'target' : 'stop'} ${x.w}`;
        }),
      more = words.filter((w) => /^[XR]\d+$/.test(w)).map((w) => (w[0] === 'X' ? ` ${w}` : ` target ${w}`)),
      // "Long link and short avax": each with a side of its own.
      own = names.map((m) => {
        const way = (w: string | undefined): 'long' | 'short' | null => (w === 'long' || w === 'short' ? w : null);
        // "Google long und apple short": the word behind each of them.
        if (names.every((x) => way(words[x.i + 1]))) return way(words[m.i + 1]);
        return (
          way(words[m.i - 1]) ??
          (NAME.test(words[m.i - 1] ?? '') ? null : way(words[m.i - 2])) ??
          (NAME.test(words[m.i + 2] ?? '') ? null : way(words[m.i + 1]))
        );
      }),
      sides = own.every((x) => x) ? own : side ? names.map(() => side) : null;
    if (
      sides &&
      v > ZERO &&
      (list(names) || own.every((x) => x)) &&
      figs.length - 1 <= 2 &&
      !/ (?:at|bei|if|wenn|when|close|sell|verkauf\w*|schliess\w*) (?!M\d)/.test(text)
    ) {
      const known = words.every(
        (w, i) =>
          EVENLY.test(w) ||
          SMALL.test(w) ||
          KEPT.test(w) ||
          (each &&
            /^(?:apiece|je|pro|stueck|shorten|longen|away|weg|entfernt|entfernung|abstand|dollars?|bucks|usd|every|one|piece|per|coin|with|mit|a|leverage|hebel|just|only|nur|please|bitte|ich|will|i|want|lets|open|eroeffne\w*|me|mir)$/.test(
              w,
            )) ||
          /^[A-Z]\d+$/.test(w) ||
          VERB.test(w) ||
          /^(?:long|short|stops?|stopp|targets?|tp|sl|ziel|risk\w*|riskier\w*|percent|free|freie\w*|freiem|geld|money|cash|funds|available|spare|guthaben|vom|von|of|meinem|my|use|nimm|with|fallende\w*|kurse|je|equal|leverage|hebel|and|und|for|now|jetzt|go|geh|in|to|buy|kauf\w*)$/.test(
            w,
          ) ||
          i === f.i,
      );
      if (known) return ` ${names.map((m, i) => `${sides[i]!} ${m.w} ${amount}${ends.join('')}${more.join('')}`).join(' and ')} `;
    }
  }
  return text;
}
/** "Tesla and apple, 300 short each, three percent stop only on apple": where the end belongs. */
const ONLY_THERE =
  / (?:(?:,|[.;]|and|und|but|aber|with|mit|a|an|einem?|ein|the) )*(?:([NDC]\d+) (stop|stopp|target|ziel|tp|sl)|(stop|stopp|target|ziel|tp|sl)(?: (?:at|bei|auf|of|von))? ([NDC]\d+))(?: (?:but|aber))? (?:only|just|nur|bloss)(?: (?:on|for|bei|fuer|beim|auf|with|mit))+(?: (?:the|den|die|das|dem|my))* (?:(M\d+)|(first|second|third|last|erste\w*|zweite\w*|dritte\w*|letzte\w*)(?: (?:one|trade|order))?)(?: (?:please|bitte|trade|position))*(?: [.!])* $/;
function onlyThere(text: string, same: (a: number, b: number) => boolean): string {
  const m = ONLY_THERE.exec(text);
  if (!m) return text;
  const head = text.slice(0, m.index).trim().split(' '),
    names = head.flatMap((w, i) => (NAME.test(w) ? [{ i, n: Number(NAME.exec(w)![1]) }] : [])),
    place = m[6] ? PLACE.find(([w]) => w.test(m[6]!))![1] : 0,
    k = m[5] ? names.findIndex((x) => same(x.n, Number(m[5]!.slice(1)))) : place < 0 ? names.length - 1 : place,
    end = `${/^(?:target|ziel|tp)$/.test((m[2] ?? m[3])!) ? 'target' : 'stop'} ${m[1] ?? m[4]}`;
  if (
    names.length < 2 ||
    names.length > 4 ||
    k < 0 ||
    k >= names.length ||
    names.some((x, a) => names.some((y, b) => b < a && same(x.n, y.n)))
  )
    return text;
  const list = names.every((x, a) => a === 0 || head.slice(names[a - 1]!.i + 1, x.i).every((w) => SEP.test(w) || SMALL.test(w)));
  if (list && head.some((w) => /^(?:each|je|jeweils|apiece)$/.test(w))) {
    const [a, b] = [names[0]!.i, names.at(-1)!.i];
    return ` ${names.map((x, at) => `${[...head.slice(0, a), `M${x.n}`, ...head.slice(b + 1)].filter((w) => !/^(?:each|je|jeweils|apiece|both|beide)$/.test(w)).join(' ')}${at === k ? ` ${end}` : ''}`).join(' and ')} `;
  }
  if (list) return text;
  const cuts = names.slice(1).map((x, a) => head.findLastIndex((w, i) => i < x.i && i > names[a]!.i && SEP.test(w)));
  if (cuts.includes(-1)) return text;
  const clauses = names.map((_, a) => head.slice(a === 0 ? 0 : cuts[a - 1]! + 1, cuts[a] ?? head.length).filter((w) => !SEP.test(w))),
    side = clauses[0]!.find((w) => /^(?:long|short|buy|kauf\w*)$/.test(w));
  // The one it is for comes first: said last, it would sound like something for both.
  const lines = clauses.map(
    (c, a) => `${a > 0 && side && !c.some((w) => VERB.test(w)) ? `${side} ` : ''}${c.join(' ')}${a === k ? ` ${end}` : ''}`,
  );
  return ` ${[lines[k]!, ...lines.filter((_, a) => a !== k)].join(' and ')} `;
}
/** "Statt ada doch avax", "instead of sol take btc": one name in the place of another. */
const RENAMED = patterned(
  `${SO} (?:statt|anstatt|anstelle von|instead of|in place of)${ART} (M\\d+)(?: ,)?(?: (?:doch|lieber|dann|nimm|take|do|buy|kauf|rather|mach|the|bitte|please|get|make it|in))* (M\\d+)${END}`,
);
/** "Close hype instead of eth", "don't close eth, close hype": the one that is meant, without the one that isn't. */
const INSTEAD =
    / (M\d+)((?: (?:trade|position|long|short|coins?|zu|,))*) (?:instead of|statt|anstatt|rather than|and not|und nicht|but not|aber nicht|not|nicht)(?: (?:the|my|mein\w*|den|die|das|dem|der|on|bei|from|von|with|mit|in|into))* (M\d+)(?: (?:trade|position|long|short|coins?))*(?= )/,
  RATHER_THAN =
    /^((?: (?:hey|ok|please|bitte|so|und|and))*) (?:(?:dont|do not|not|never) [a-z]+|(?:mach|kauf|verkauf|schliess|nimm|setz|schliesse|kaufe|verkaufe)(?: bitte)? nicht)(?: (?:the|my|mein\w*|den|die|das|dem|der|of|on|bei|in|zu))* (M\d+)(?: (?:trade|position|long|short|coins?|zu))*(?: (?:,|[.;]|but|and|sondern|und|just|instead))+(?= )/;
/** "Short ada for 1000, ether for 150 and 25 of bnb": all of them are shorts. */
function carried(text: string): string {
  const first = / (long|short) /.exec(text);
  if (!first || (text.match(/ (?:long|short|buy|sell|close|kauf\w*|verkauf\w*|schliess\w*) /g) ?? []).length !== 1) return text;
  const words = text.trim().split(' '),
    clauses: string[][] = [[]],
    seps: string[][] = [];
  for (const w of words) {
    if (!SEP.test(w)) clauses.at(-1)!.push(w);
    else if (clauses.at(-1)!.length) {
      seps.push([w]);
      clauses.push([]);
    } else seps.at(-1)?.push(w);
  }
  if (!clauses.at(-1)!.length) {
    clauses.pop();
    seps.pop();
  }
  const whole = (c: readonly string[]): boolean =>
    c.filter((w) => NAME.test(w)).length === 1 && c.filter((w) => FIG.test(w)).length === 1 && c.some((w) => /^[ND]\d+$/.test(w));
  if (
    clauses.length < 2 ||
    !clauses[0]!.includes(first[1]!) ||
    !whole(clauses[0]!) ||
    !clauses
      .slice(1)
      .every(
        (c) =>
          whole(c) &&
          c.every(
            (w) =>
              NAME.test(w) || FIG.test(w) || /^(?:of|for|with|mit|fuer|in|auf|on|the|my|a|dollars?|bucks|worth|den|die|das|von)$/.test(w),
          ),
      )
  )
    return text;
  return ` ${clauses.map((c, i) => (i === 0 ? c.join(' ') : `${seps[i - 1]!.join(' ')} ${first[1]} ${c.join(' ')}`)).join(' ')} `;
}
/** What stays when all is said. */
export const settled = (given: string, figures: Figure[], coins: readonly Coin[]): string => carried(stands(given, figures, coins));
function stands(given0: string, figures: Figure[], coins: readonly Coin[]): string {
  const alike = (a: string, b: string): boolean => coins[Number(a.slice(1))]?.ms[0]?.base === coins[Number(b.slice(1))]?.ms[0]?.base,
    renamed = ((): string => {
      const m = RENAMED.exec(given0);
      if (!m) return given0;
      const head = given0.slice(0, m.index).trim().split(' ');
      return head.some((w) => NAME.test(w) && alike(w, m[1]!))
        ? ` ${head.map((w) => (NAME.test(w) && alike(w, m[1]!) ? m[2]! : w)).join(' ')} `
        : given0;
    })(),
    given = renamed
      // "50 on btc, 50 on eth and 100 on sol, all long".
      .replace(
        /^(.* M\d+ .*)(?: ,| \.)? (?:all|alle|both|beide|beides|alles|all of them|both of them)(?: (?:of them|davon|as|als|going|sollen))* (long|short)s?(?= (?:[.!]|$|please|bitte|with|mit|at))/,
        (hit, before: string, way: string) =>
          / (?:long|short|longs|shorts|close|schliess\w*|sell|verkauf\w*|my|mein\w*|zu|raus|if|wenn|stop|tell|bescheid|flip|cancel) /.test(
            `${before} `,
          ) || !/ [ND]\d+ /.test(before)
            ? hit
            : ` ${way}${before.replace(/ (?:buy|kaufe?)(?= )/, '')}`,
      )
      .replace(INSTEAD, (hit, a: string, mid: string, b: string) => (alike(a, b) ? hit : ` ${a}${mid}`))
      .replace(RATHER_THAN, (hit, before: string, b: string, at: number, whole: string) => {
        const rest = whole
          .slice(at + hit.length)
          .trim()
          .split(' ');
        return VERB.test(rest[0] ?? '') && rest.some((w) => NAME.test(w) && !alike(w, b)) && !rest.some((w) => NAME.test(w) && alike(w, b))
          ? before
          : hit;
      }),
    ladders = ladder(given, figures);
  const same = (a: number, b: number): boolean => a === b || (!!coins[a]?.ms[0] && coins[a]!.ms[0]!.base === coins[b]?.ms[0]?.base),
    text = ladders === given ? onlyThere(shared(given, figures, same), same) : ladders,
    tail = (of: RegExp): { head: string[]; n: number; at: number } | null => {
      const m = of.exec(text);
      if (!m) return null;
      const head = text.slice(0, m.index).trim().split(' ');
      return { head, n: Number(m[1]), at: m.index };
    },
    names = (head: readonly string[]): number[] => {
      const all = head.flatMap((w) => (NAME.test(w) ? [Number(NAME.exec(w)![1])] : []));
      return all.filter((n, i) => all.findIndex((x) => same(x, n)) === i);
    },
    written = (words: readonly string[]): string => ` ${words.join(' ')} `,
    // "The first two", "das letzte": their places among what was said.
    placed = (m: RegExpExecArray, head: readonly string[]): number[] => {
      const all = names(head),
        two =
          / (?:two|beiden|zwei) ?/.test(` ${m[2]} `) || (/N\d+/.test(m[2]!) && figures[Number(/N(\d+)/.exec(m[2]!)![1])]!.v === 2n * ONE),
        at = PLACE.find(([w]) => w.test(m[1]!))![1];
      return two ? (at < 0 ? all.slice(-2) : at === 0 ? all.slice(0, 2) : []) : at < 0 ? all.slice(-1) : all.slice(at, at + 1);
    };
  // "… with a 3 percent stop just on the second one": that says where the stop goes, and takes nothing back.
  const where = (at: number): boolean => {
    const said = text.slice(at),
      last =
        text
          .slice(0, at)
          .split(/ (?:,|[.;]|and|und) /)
          .at(-1) ?? '';
    return (
      !/^ (?:,|[.;]|no|nee|nein|noe|ne|nah|wait|warte|ach|oh|actually|sorry|quatsch|moment|halt|hmm|but|aber) /.test(said) ||
      (!CORRECTS.test(said) && / (?:stop|stopp|sl|target|tp|ziel|X\d+|leverage|hebel) /.test(` ${last} `))
    );
  };
  for (const [of, keeps] of [[ONLY_WHICH, true], ...NOT_WHICH.map((x) => [x, false] as const)] as const) {
    const m = of.exec(text);
    if (!m || (keeps && where(m.index))) continue;
    const head = text.slice(0, m.index).trim().split(' '),
      those = placed(m, head),
      gone = names(head).filter((n) => those.includes(n) !== keeps);
    if (!those.length || !gone.length || gone.length === names(head).length) break;
    let left: string[] | null = head;
    for (const n of gone) left = left && drop(left, n, same);
    return left ? written(left) : text;
  }
  const only = tail(ONLY);
  if (only && !where(only.at)) {
    const others = names(only.head).filter((n) => !same(n, only.n));
    if (!others.length || others.length === names(only.head).length) return text;
    let left: string[] | null = written(only.head).replace(LEFT_OUT, ' ').trim().split(' ');
    for (const n of others) left = left && drop(left, n, same);
    return left ? written(left) : text;
  }
  const much = ONLY_SO_MUCH.exec(text);
  if (much) {
    const head = text.slice(0, much.index).trim().split(' '),
      n = Number(much[2]),
      v = figures[Number(much[1]!.slice(1))]!.v,
      others = names(head).filter((x) => !same(x, n));
    if (
      others.length &&
      others.length < names(head).length &&
      head.some((w) => /^[DN]\d+$/.test(w) && figures[Number(w.slice(1))]!.v === v)
    ) {
      let left: string[] | null = head;
      for (const x of others) left = left && drop(left, x, same);
      if (left?.some((w) => /^[DN]\d+$/.test(w) && figures[Number(w.slice(1))]!.v === v)) return written(left);
    }
  }
  for (const of of NOT) {
    const not = tail(of);
    if (!not || !names(not.head).some((n) => same(n, not.n))) continue;
    // "Out of all but sol": that isn't one taken back.
    const left = drop(not.head, not.n, same);
    return left ? written(left) : text;
  }
  const other = OTHER.exec(text);
  if (other && CORRECTS.test(`${other[0]} `)) {
    const said = other[2]!.trim().split(' '),
      whose = said.filter((w) => NAME.test(w)).map((w) => Number(NAME.exec(w)![1])),
      figs = said.filter((w) => FIG.test(w)),
      head = text.slice(0, other.index).trim().split(' '),
      all = head.flatMap((w, i) => (NAME.test(w) ? [{ i, n: Number(NAME.exec(w)![1]) }] : [])),
      k = whose.length === 1 ? all.findIndex((x) => same(x.n, whose[0]!)) : -1;
    if (k >= 0 && figs.length === 1 && all.length > 1 && names(head).length === all.length) {
      const cut = (j: number): number => {
          let at = -1;
          for (let i = all[j - 1]!.i + 1; i < all[j]!.i; i++) if (SEP.test(head[i]!)) at = i;
          return at;
        },
        a = k === 0 ? 0 : cut(k),
        b = k === all.length - 1 ? head.length : cut(k + 1),
        // Which of its figures: the one of the same kind, where there is just one.
        kind = (w: string): string => (/^[ND]/.test(w) ? 'N' : w[0]!),
        those = a < 0 || b < 0 ? [] : head.flatMap((w, i) => (i >= a && i < b && FIG.test(w) && kind(w) === kind(figs[0]!) ? [i] : []));
      if (those.length === 1) return written(head.map((w, i) => (i === those[0] ? figs[0]! : w)));
    }
  }
  return again(text, figures, same);
}
