/**
 * Where a trade ends, said in what it wins or loses: "exit my Bitcoin long if it loses $18, or lock in profit once it makes $35", "raus, wenn 20 Prozent der
 * Margin weg sind". And what is said before the order or in one breath for several: "with 2x leverage and a stop at 105, go short …", "300 at 0.90, 300 at
 * 1.00". Put in the plain words the reader that goes word by word knows, and only where every word that is left has its place; otherwise it stays as it was.
 */
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { wishes } from './cover-wishes';

const re = (body: string, flags = 'iu'): RegExp => new RegExp(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, flags),
  names = (sentence: string): string[] => [...sentence.matchAll(re(NAMES, 'giu'))].map((m) => m[0]),
  same = (all: readonly string[]): boolean => new Set(all.map((x) => x.toLowerCase())).size === 1;

/** So many dollars, or so much of the margin. A bare percentage is neither: of what, only they can say. */
const MUCH = `(?:\\$ ?(?<d>${NUMBER})|(?<n>${NUMBER}) ?(?:\\$|dollars?|bucks|usdc?)|(?<p>${NUMBER}) ?(?:%|percent|prozent) (?:(?:of|on|der|von|vom|auf|meiner|my|the|its|own|eigenen|die|meine|meinem) )*(?:margin|marge|sicherheit|collateral|stake|einsatz(?:es)?))`,
  IF = '(?:if|when|once|whenever|as soon as|wenn|sobald|falls)',
  IT =
    "(?:it|that|this|i|we|the (?:trade|position|long|short)|er|ich|es|das|wir|der (?:trade|long|short)|die position)(?:[’']?(?:s|m|ve))?",
  AT = '(?:(?<=(?:or|oder|and|und) )|(?:at|bei|on|with|mit|auf|ab|after|nach) (?:an? |einem |etwa |about )?)',
  LOSS: readonly RegExp[] = [
    re(`${IF} ${IT} (?:(?:is|am|has|have|ever|ist|bin|hat) )?(?:loses?|lost|losing|down|minus)(?: by)? ${MUCH}`, 'giu'),
    re(`${IF} (?:i|we|the (?:trade|position)) (?:drops?|falls?|swings? down)(?: by)?(?: (?:another|a further))? ${MUCH}`, 'giu'),
    re(`${IF} (?:down|under)(?: by)? ${MUCH}`, 'giu'),
    re(`${AT}(?:minus |loss of |verlust von |[-–−] ?)${MUCH}`, 'giu'),
    re(`${AT}${MUCH} (?:of )?(?:loss|verlust|minus|miesen?)`, 'giu'),
    re(
      `${IF} ${MUCH} (?:(?:is|are|has been|have been|sind|ist) )?(?:lost|gone|weg|verloren|futsch|burned|burnt|aufgebraucht)(?: (?:sind|ist))?`,
      'giu',
    ),
    re(
      `${IF} ${IT} ${MUCH} (?:verliert|verliere|verloren (?:hat|habe)|im minus (?:ist|steht|liegt|bin)|minus (?:macht|ist|mache|hat)|hinten (?:ist|liegt))`,
      'giu',
    ),
  ],
  GAIN: readonly RegExp[] = [
    re(
      `${IF} ${IT} (?:(?:is|am|has|have|ever|ist|bin|hat) )?(?:makes?|made|making|(?:swings? |goes |climbs )?up|gains?|gained|earns?|earned|plus|ahead)(?: by)? ${MUCH}(?: (?:of |in )?(?:profit|gains?|plus))?`,
      'giu',
    ),
    re(`${IF} (?:up|ahead)(?: by)? ${MUCH}`, 'giu'),
    re(`${IF} ${MUCH} (?:drin|gemacht|verdient|gewonnen|in the bag|made|gained)(?: (?:sind|ist|are|is))?`, 'giu'),
    re(`${AT}(?:plus |(?:profit|gain|gewinn) (?:of|von) |\\+ ?)${MUCH}(?: (?:of |in )?(?:profit|gains?|gewinn|plus))?`, 'giu'),
    re(`${AT}${MUCH} (?:of |in )?(?:profit|gains?|gewinn|plus)`, 'giu'),
    re(
      `${IF} ${IT} ${MUCH} (?:macht|mache|verdient|gewinnt|im plus (?:ist|steht|liegt|bin)|(?:plus|gewinn) (?:macht|hat|ist|bringt)|vorne (?:liegt|ist))`,
      'giu',
    ),
  ],
  PRICED = new RegExp(
    `(?<!\\p{L})(?<k>stopp?(?:ing|ed)?(?:[- ]?loss)?|sl|target|ziel|tp|tak(?:e|ing) profits?|cash(?:ing)? out)(?: (?:it|me|out))* (?:at|bei|auf|@) \\$?(?<v>\\d[\\d.,]*\\d|\\d)(?! ?(?:%|percent|prozent|\\$|dollars?|bucks|usd|x(?!\\p{L})|[\\d]))`,
    'giu',
  );
/** What may be left of a sentence that only says where the trade ends. */
const ENDS =
    /^(?:of|from|out|get|gets|me|close|exit|bail|shut|sell|take|taking|taken|profits?|lock|locking|book|secure|in|if|or|and|und|oder|bei|beim|meine[mnr]?|mein|raus|automatisch|automatically|auto|schließen|schließe?|schliess\p{L}*|zu|mach|mache|dicht|on|my|the|once|when|sobald|wenn|stopp?|put|set|setz|setze|leg|an?|with|mit|it|please|bitte|either|entweder|gewinne?|mitnehmen|sichern|nimm|einen?|de[nmr]|die|das|at|for|to|target|ziel|cut|loss|losses|automatic|exits?|geh|hol|mich|soll|should|bot[eh]|für|auf|cash|end|then|dann)$/iu,
  LEAD =
    /(?:[,;:]|\s|(?<!\p{L})(?:and|or|und|oder|but|aber|with|mit|stopp?(?:ing|ed)?(?:[- ]?loss)?(?: (?:it|me|out))*|sl|tp|exit|raus|(?:get|bail|cash|cashing)(?: me)? out|cash(?:ing)? in|out|close(?: it)?(?: (?:for|in|with|at) (?:a )?profit)?|(?:take|taking|lock in|locking in|book|booking|secure|securing) (?:the |my )?(?:profits?|gains?)|gewinne? (?:sichern|mitnehmen)|(?:nimm|sicher) (?:den )?gewinne?(?: mit)?|an?|einen?|ein|target|ziel))+$/iu,
  MINE = new RegExp(
    `(?:(?<!\\p{L})(?:my|the|mein\\p{L}*|de[nrm]|die|das|beim|on|of) )?(?<![\\p{L}\\d])(?<x>${NAMES})[- ](?<k>longs?|shorts?|\\p{L}*trade|position|bet|wette)(?!\\p{L})`,
    'iu',
  );
interface End {
  readonly from: number;
  readonly to: number;
  readonly is: 'stop' | 'target';
  readonly how: string;
  readonly priced: boolean;
}
export function ends(sentence: string): readonly End[] {
  const found: End[] = [];
  const add = (one: End): void => {
    // Two that lie over each other are one: the longer of the two says more.
    const over = found.findIndex((x) => x.from < one.to && one.from < x.to);
    if (over < 0) found.push(one);
    else if (one.to - one.from > found[over]!.to - found[over]!.from) found[over] = one;
  };
  for (const [is, of] of [
    ['stop', LOSS],
    ['target', GAIN],
  ] as const)
    for (const one of of)
      for (const m of sentence.matchAll(one)) {
        const { d, n, p } = m.groups as Record<'d' | 'n' | 'p', string | undefined>,
          much = p
            ? `${p.trim()}${/\d$/.test(p) ? '%' : ' percent'} of margin`
            : `a ${is === 'stop' ? 'loss' : 'profit'} of ${(d ?? n)!.trim()} dollars`;
        add({ from: m.index, to: m.index + m[0].length, is, how: `${is} at ${much}`, priced: false });
      }
  if (!found.length) return [];
  for (const m of sentence.matchAll(PRICED)) {
    const is = /^(?:stop|sl)/iu.test(m.groups!['k']!) ? 'stop' : 'target';
    if (!found.some((x) => x.from < m.index + m[0].length && m.index < x.to))
      found.push({ from: m.index, to: m.index + m[0].length, is, how: `${is} at ${m.groups!['v']!}`, priced: true });
  }
  return found.sort((a, b) => a.from - b.from);
}
function bounds(sentence: string): string {
  const of = ends(sentence);
  if (!of.length || of.length > 2 || (of.length === 2 && of[0]!.is === of[1]!.is) || !same(names(sentence)) || /\?\s*$/.test(sentence))
    return sentence;
  const plain = [...of].sort((a, b) => a.is.localeCompare(b.is)).map((x) => x.how);
  let rest = '',
    at = 0;
  for (const x of of) {
    rest += `${sentence.slice(at, x.from)} § `;
    at = x.to;
  }
  rest += sentence.slice(at);
  const mine = MINE.exec(rest),
    left = (mine ? rest.replace(mine[0], ' ') : rest).match(/[\p{L}\d$%]+/gu) ?? [],
    kind = mine && /long|short/iu.exec(mine.groups!['k']!)?.[0].toLowerCase(),
    it = mine ? `my ${mine.groups!['x']!} ${kind ?? 'trade'}` : null;
  if (it && left.every((x) => ENDS.test(x))) return `${it}: ${plain.join(', ')}`;
  // "… and cash out at": what led to it goes with it.
  const kept = rest
    .split('§')
    .map((part, i, all) => (i < all.length - 1 ? part.replace(LEAD, '') : part.replace(/^[\s.!,]+$/u, '')))
    .filter((part) => part.trim().length > 0)
    .join(' ')
    .replace(/[\s.!,;]+$/u, '')
    .trim();
  if (!kept || !names(kept).length) return sentence;
  if (
    it &&
    /(?<!\p{L})(?:margin|sicherheit|collateral|leverage|\p{L}*hebel)(?!\p{L})/iu.test(kept) &&
    /(?<!\p{L})(?:my|mein\p{L}*|beim|the|de[nrm])(?!\p{L})/iu.test(kept)
  )
    return `${kept} and ${of.map((x) => `set the ${x.is} of ${it} ${x.how.replace(/^(?:stop|target) /, '')}`).join(' and ')}`;
  return !/(?<!\p{L})(?:my|mein\p{L}*|beim|close|exit|cancel|sell all|schlie(?:ß|ss)\p{L}*)(?!\p{L})/iu.test(
    kept.replace(/of my (?:own|margin|money)[^,]*/iu, ''),
  ) &&
    /(?<!\p{L})(?:long|short|buy|kauf\p{L}*|shares?|aktien?)(?!\p{L})/iu.test(kept) &&
    re(NUMBER).test(kept)
    ? `${kept}, ${plain.join(', ')}`
    : sentence;
}

const TIMES: Readonly<Record<string, string>> = { double: '2x', triple: '3x', doppeltem: '2x', dreifachem: '3x', zweifachem: '2x', vierfachem: '4x', fünffachem: '5x' }; // prettier-ignore
/** "At double leverage, short …", "with 2x leverage and a stop at 105, go short …": how, said before what. */
const BEFORE = new RegExp(
    `^(?:with|at|using|on|mit|bei) (?<how>[^;:!?]{2,70}?), (?<deed>(?:please |bitte )?(?:(?:go|geh|open|put|öffne) [^;:!?]*?(?:long|short)|short|long|buy|kauf\\p{L}*|shorte)(?!\\p{L})[^;:!?]*)$`,
    'iu',
  ),
  HOW = /(?:\dx|leverage|hebel|stopp?|target|ziel|margin)/iu;
const first = (sentence: string): string => {
  const said = sentence
      .replace(
        /(?<!\p{L})(double|triple|doppeltem|dreifachem|zweifachem|vierfachem|fünffachem) (?=leverage|hebel)/giu,
        (_, x: string) => `${TIMES[x.toLowerCase()]!} `,
      )
      .replace(/(?<!\p{L})using (?=(?:only |just |about |a )?(?:\$ ?)?\d|double|triple)/giu, 'with ')
      .replace(/(?:,? and |, )?(?<!\p{L})taking profits? at (?=\$?\d)/giu, ', target at ')
      .replace(/(?:,? and |, )?(?<!\p{L})stopping(?: (?:it |me )?out)? at (?=\$?\d)/giu, ', stop at '),
    m = BEFORE.exec(said);
  if (!m?.groups || !HOW.test(m.groups['how']!)) return said;
  return `${m.groups['deed']!.replace(/[\s.!,]+$/u, '')} with ${m.groups['how']!}`;
};

/** "Add $140 margin to my Tesla short and put a 3.5% stop on it": there is one thing it can be. */
const ON_IT = /(?<=(?:stopp?|target|ziel|margin|sicherheit)[^,.;]{0,12}) (?<how>on|to|for|from|of) it(?=[\s,.!]*$)/iu;
const itIs = (sentence: string): string => {
  const it = ON_IT.exec(sentence),
    mine = it && MINE.exec(sentence.slice(0, it.index));
  return it && mine && same(names(sentence)) && !/(?<!\p{L})(?:coins?|münzen|spot)(?!\p{L})/iu.test(sentence)
    ? `${sentence.slice(0, it.index)} ${it.groups!['how']!} my ${mine.groups!['x']!} ${mine.groups!['k']!}`
    : sentence;
};

/** "Steck das Geld, das frei wird, in echte Ether-Coins." */
const FREED =
  /(?:steck|pack|leg|investier|schieb|tu)(?:e|en)? (?:mir )?(?:das|die|den|alles)(?: (?:freie|freiwerdende|ganze))? ?(?:geld|kohle|erl(?:ö|oe)s|betrag|summe)?,? (?:das|die|der|was) (?:(?:dabei|dadurch|dann|daraus) )?(?:frei|rein|raus|rum|übrig)[- ]?(?:wird|kommt|bleibt|werdende),? (?:direkt |komplett |gleich )?(?:in|für)(?!\p{L})/iu;

/**
 * "… and yeet it into SUI coins", "… und das ganze Cash direkt in echte Litecoins stecken": what the sale before it brings in, and what is sold, both in plain
 * words. Every word on both sides has to be known here, or the sentence stays as it was.
 */
const CASH =
    '(?:cash|money|geld|kohle|funds|erl(?:ö|oe)se?s?|proceeds|rückfluss(?:es)?|payout|returns?|gegenwert|betrag|summe|takings|dollars?|(?:whatever|was)(?: (?:it|that|this|dabei|da))? (?:returns|comes back|comes out|brings(?: in)?|raises|makes|rauskommt|reinkommt|frei wird))',
  INTO = new RegExp(
    `^(?<front>.{8,140}?)(?:,? (?:and|und)(?: (?:then|dann|danach))?|,(?: (?:then|dann|danach))?| then| dann) (?<mid>[^,;:.!?]{2,70}?) ?(?:in|into|to|für|for) (?<coin>(?:some |a bit of )?(?:real|actual|spot|physical|echte\\p{L}*)[- ])?(?<x>${NAMES})s?(?<c>[- ](?:coins?|münzen|tokens?))?(?: (?:stecken|packen|investieren|schieben|legen|anlegen|tauschen|umschichten|umtauschen|tun|schicken|umwandeln|instead|stattdessen|with it|damit|please|bitte))*[\\s.!]*$`,
    'iu',
  ),
  FROM = new RegExp(
    `^(?<front>.{8,140}?)(?:,? (?:and|und)(?: (?:then|dann|danach))?|,(?: (?:then|dann|danach))?| then| dann) (?<mid>(?:hol|kauf|buy|get|grab)(?:e|en)? (?:mir |me )?[^,;:.!?]{2,60}?) ?(?<coin>(?:some |a bit of )?(?:real|actual|spot|physical|echte\\p{L}*)[- ])?(?<x>${NAMES})s?(?<c>[- ](?:coins?|münzen|tokens?))?[\\s.!]*$`,
    'iu',
  ),
  MOVED =
    /^(?:schieb|steck|pack|leg|investier|tu|schick|put|yeet|throw|move|roll|direct|funnel|shove|stick|sink|plough|stuff|channel|toss|chuck|invest|pour|park|send|swap|turn|convert|use|take|hol|kauf|buy|get|grab|lob|bung|whack|feed|plow)(?:e|en)?$/iu,
  MONEY_WORDS =
    /^(?:the|das|die|der|den|dem|des|all|of|it|that|them|everything|alles|ganze[nrms]?|komplette[nrms]?|gesamte[nrms]?|whole|entire|full|resulting|freed(?:[- ]?up)?|up|frei|gewordene[nrms]?|freigewordene[nrms]?|freie[nrms]?|von|vom|mit|from|with|for|für|out|daraus|davon|dafür|damit|direkt|direct(?:ly)?|gleich|sofort|straight|right|komplett|immediately|now|jetzt|then|dann|mir|me|just|back|half|hälfte|halbe[nrs]?|über|over)$/iu;
const SHUT_WORDS =
    /^(?:sell|sold|close|closing|dump|cash|out|exit|flatten|offload|unload|flog|ditch|kill|get|rid|verkauf(?:e|en)?|schlie(?:ß|ss)(?:e|en)?|mach(?:e|en)?|stoß(?:e|en)?|stoss|abstoßen|lös(?:e|en)?|auflösen|auf|beende(?:n)?|gib|abgeben|ab|zu|dicht|raus|weg|platt|glatt|flat|glattstellen|please|bitte|now|jetzt|mal|my|mein(?:e[nmrs]?)?|the|die|der|das|de[nmr]|of|von|vom|off|all|alle|ganze[nrs]?|entire|whole|komplett(?:e[nrs]?)?|laufende[nrs]?|running|open|offene[nrs]?|current|just|direkt|sofort|own|i|ok|okay|so|hey|then|bei|beim|take|nimm|hol)$/iu,
  COIN_WORDS = /^(?:coins?|münzen|tokens?|spot|real|actual|physical|echte[nrms]?|bestand|held)$/iu,
  TRADE_WORDS = /^(?:\p{L}*trade|long|short|position|bet|wette|perp|future)$/iu,
  HALF_WORD = re('half|hälfte|halbe[nrs]?|50 ?%|50 (?:percent|prozent)|fünfzig prozent|fifty percent', 'giu');
/** Null: it can't be put in plain words. An empty text: there it doesn't say whether the coins or the trade go. */
function soldPlain(whole: string): string | null {
  const front = whole.replace(new RegExp(`(?<![\\p{L}\\d])(?!coins)(${NAMES})s(?!\\p{L})`, 'giu'), '$1'),
    said = names(front);
  if (new Set(said.map((x) => x.toLowerCase())).size !== 1) return null;
  const words = (x: string): string[] => x.match(/[\p{L}\d%$]+(?:[.,]\d+)*/gu) ?? [],
    half = front.match(HALF_WORD) !== null,
    // "Thirty of my forty-five coins": the first figure goes, the second is what is there.
    rest = front.replace(re(NAMES, 'giu'), ' ').replace(HALF_WORD, ' '),
    figures = [...rest.matchAll(re(NUMBER, 'giu'))].map((m) => m[0].trim()),
    left = words(rest.replace(re(NUMBER, 'giu'), ' ')),
    coin = left.some((x) => COIN_WORDS.test(x)),
    trade = left.some((x) => TRADE_WORDS.test(x));
  if ((coin && trade) || !left.every((x) => SHUT_WORDS.test(x) || COIN_WORDS.test(x) || TRADE_WORDS.test(x))) return null;
  if (!left.some((x) => /^(?:sell|sold|close|closing|dump|cash|exit|flatten|offload|unload|flog|ditch|kill|rid|verkauf|schlie|mach|sto|lös|auflösen|beende|gib|ab|raus|weg|take|nimm|hol)/iu.test(x))) return null; // prettier-ignore
  if (figures.length > 2 || (half && figures.length) || (trade && figures.length)) return null;
  if (figures.length === 2 && !new RegExp(`${figures[0]!} (?:of|von|mein\\p{L}*|der|my) `, 'iu').test(front)) return null;
  const x = said[0]!;
  if (!coin && !trade) return '';
  if (trade) return half ? `close half of my ${x} trade` : `close my ${x} trade`;
  return half ? `sell half of my ${x} coins` : figures.length ? `sell ${figures[0]!} of my ${x} coins` : `sell all of my ${x} coins`;
}
const proceeds = (sentence: string): string => {
  if (/\?\s*$|[:;]/.test(sentence)) return sentence;
  for (const one of [INTO, FROM]) {
    const m = one.exec(sentence)?.groups;
    if (!m) continue;
    const mid = m['mid']!.replace(new RegExp(`(?<!\\p{L})${CASH}(?!\\p{L})`, 'iu'), ' § '),
      left: readonly string[] = mid.match(/[\p{L}\d%$§]+/gu) ?? [],
      money = left.includes('§') || (one === INTO && left.some((x) => /^(?:it|them|that|alles|everything)$/iu.test(x)));
    if (!money || !left.every((x) => x === '§' || MOVED.test(x) || MONEY_WORDS.test(x)) || /(?<!\p{L})free|my(?!\p{L})/iu.test(m['mid']!))
      continue;
    const front = soldPlain(m['front']!);
    if (front === null) continue;
    return `${front || m['front']!} and put ${/(?<!\p{L})(?:half|hälfte|halbe[nrs]?)(?!\p{L})/iu.test(mid) ? 'half of ' : ''}the proceeds into ${m['coin'] || m['c'] ? `${m['x']!} coins` : m['x']!}`;
  }
  return sentence;
};

/** "300 at 0.90, 300 at 1.00 and 300 at 1.10". */
const THE_OTHER = '(?:(?:the |die )?(?:remaining|other|last|anderen|restlichen|übrigen|letzten) )?';
const STEP = `${THE_OTHER}(?:\\$ ?)?${NUMBER}(?: ?(?:\\$|dollars?|bucks|coins?|stück|\\p{L}{2,5}))? ?(?:at|for|bei|zu|für|auf|@) \\$?\\d[\\d.,]*\\d|${THE_OTHER}(?:\\$ ?)?${NUMBER} (?:at|bei) \\d`,
  STEPS_OF = `(?<list>(?:${STEP})(?:(?:, (?:and |und |then )?| and | und )(?:${STEP})){1,4})`,
  SOLD = new RegExp(
    `^(?<front>[^:;]*?(?:my|mein\\p{L}*|the|die) (?:${NUMBER} )?(?:(?:spot|real|actual|physical|echte\\p{L}*)[- ](?<x>${NAMES})s?(?:[- ](?:coins?|münzen|tokens?))?|(?<y>${NAMES})[- ](?:coins?|münzen|tokens?))[^:;\\d]*?)(?:[:;,]| [—–-]) ${STEPS_OF}[\\s.!]*$`,
    'iu',
  ),
  ENTERED = new RegExp(
    `^(?<front>[^:;]*?)(?::|;| [—–-]) ${STEPS_OF},? (?:(?:both|each|all|beide|alle|jeweils|with|mit|and|und) )*(?:(?:a |an |einem )?stopp?(?:ed|s)?(?: loss)?) (?:out )?(?:at|bei|auf) (?<stop>\\d[\\d.,]*\\d|\\d)[\\s.!]*$`,
    'iu',
  );
const each = (list: string): { much: string; at: string }[] =>
  list.split(/, (?:and |und |then )?| and | und /iu).flatMap((x) => {
    const m =
      /^(?:(?:the |die )?(?:remaining|other|last|anderen|restlichen|übrigen|letzten) )?(?<much>.+?) ?(?:at|for|bei|zu|für|auf|@) \$?(?<at>\d[\d.,]*)$/iu.exec(
        x.trim(),
      );
    return m?.groups ? [{ much: m.groups['much']!.trim(), at: m.groups['at']! }] : [];
  });
/** "0,01 bei 53.000" as it is written in German. */
const figure = (x: string, german: boolean): string =>
  german && /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$|^\d+,\d+$/.test(x) ? x.replace(/\./g, '').replace(',', '.') : x;
function ladder(sentence: string): string {
  const sold = SOLD.exec(sentence)?.groups;
  if (
    sold &&
    /(?<!\p{L})(?:sells?|sale|scale|unload|offload|split|gib|gebe|aufteilen|abladen|abstoßen|abstossen|verk(?:auf|äuf)\p{L}*|out|raus|los)(?!\p{L})/iu.test(
      sold['front']!,
    ) &&
    names(sentence).length <= 1
  ) {
    const german = /(?<!\p{L})(?:bei|zu|für|meine[nr]?|und|verkauf\p{L}*)(?!\p{L})/iu.test(sentence),
      steps = each(sold['list']!).map((x) => ({ much: figure(x.much, german), at: figure(x.at, german) }));
    const many = steps.map((x) => x.much.replace(/ ?(?:coins?|stück|sell|sells|verkaufen|tokens?|xrp|sol|eth|btc)$/iu, ''));
    if (steps.length > 1 && many.every((x) => new RegExp(`^${NUMBER}$`, 'iu').test(x)))
      return steps
        .map((x, i) => `sell ${many[i]!} of my ${sold['x'] ?? sold['y']!} coins at ${x.at}`)
        .join(', ')
        .replace(/, (?=[^,]*$)/u, ' and ');
  }
  const into = ENTERED.exec(sentence)?.groups;
  if (into && names(sentence).length === 1 && !/(?<!\p{L})(?:my|mein\p{L}*|coins?|münzen|spot)(?!\p{L})/iu.test(into['front']!)) {
    const front = into['front']!,
      side = [/(?<!\p{L})(?:\p{L}*[- ])?long/iu.test(front), /(?<!\p{L})(?:\p{L}*[- ])?short/iu.test(front)],
      lev = /(?<![\d.])(?<n>\d+(?:[.,]\d+)?)(?:x|[- ]?fach\p{L}*)/iu.exec(front)?.groups!['n'],
      steps = each(into['list']!),
      count = /(?<!\p{L})(?:two|zwei|three|drei|four|vier)(?!\p{L})/iu.exec(front)?.[0].toLowerCase(),
      n = count ? { two: 2, zwei: 2, three: 3, drei: 3, four: 4, vier: 4 }[count] : undefined,
      dollars = steps.some((x) => /\$|dollar|bucks/iu.test(x.much));
    if (
      side[0] !== side[1] &&
      lev &&
      steps.length > 1 &&
      dollars &&
      (n === undefined || n === steps.length) &&
      steps.every((x) => /^(?:\$ ?)?\d[\d.,]*(?: ?(?:\$|dollars?|bucks))?$/iu.test(x.much))
    )
      return steps
        .map(
          (x) =>
            `${side[0] ? 'long' : 'short'} $${x.much.replace(/[^\d.,]/g, '')} of ${names(front)[0]!} at ${x.at} with ${lev}x and a stop at ${into['stop']!}`,
        )
        .join(' and ');
  }
  return sentence;
}

/** "Sell 6 of my 12 spot SOL coins, keep the SOL long open and pull $140 margin out": the margin of that long. */
const COIN_AND_MARGIN = new RegExp(
  `^(?<a>(?:sell|verkauf\\p{L}*) [^,.;]*?(?<![\\p{L}\\d])(?<x>${NAMES})[- ](?:coins?|münzen)),? (?:and |und )?(?:keep|leave|lass(?:e)?|let) (?:my |the |den |meinen |mein )?(?<y>${NAMES})[- ](?<k>long|short|trade)(?: (?:open|running|run|laufen|offen|alone))*,? (?:and|und|but|aber) (?:pull|take|remove|withdraw|zieh(?:e)?|nimm|hol(?:e)?) (?<n>\\$ ?\\d[\\d.,]*|\\d[\\d.,]* ?(?:dollars?|bucks|\\$)) (?:of )?(?:margin|sicherheit)(?: (?:raus|out|ab|weg|(?:from|out of|off|aus|von) (?:it|ihm|that|dem)(?: raus| ab)?))*[\\s.!]*$`,
  'iu',
);
const besideIt = (sentence: string): string => {
  const g = COIN_AND_MARGIN.exec(sentence)?.groups;
  return g && g['x']!.toLowerCase() === g['y']!.toLowerCase()
    ? `${g['a']!} and remove $${g['n']!.replace(/[^\d.,]/g, '')} margin from my ${g['x']!} ${g['k']!}`
    : sentence;
};

/** "Rauswurf bei 278", "Gewinnmitnahme bei 3.860". */
const named = (sentence: string): string =>
  sentence
    .replace(
      /(?<!\p{L})(?:Rauswurf|Rei(?:ß|ss)leine|Notbremse|Notausstieg|Notausgang|Absicherung|Ausstieg im Verlust)(?= (?:bei|auf|at) \$?\d)/giu,
      'Stop',
    )
    .replace(/(?<!\p{L})(?:Gewinnmitnahme|Kasse machen|Gewinne? sichern)(?= (?:bei|auf|at) \$?\d)/giu, 'Ziel');

export const inPlainWords = (sentence: string): string =>
  [named, first, proceeds, besideIt, wishes, itIs, ladder, bounds].reduce(
    (s, step) => step(s),
    sentence.replace(FREED, 'steck den Erlös in'),
  );
