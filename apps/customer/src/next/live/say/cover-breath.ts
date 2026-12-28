/**
 * What is said in one breath, the way a voice comes in: without a comma. Orders in steps ("three bites, four at 66 four at 72 and the last four at 79"), margin
 * put behind a new trade, a trade named inside its own condition ("if my Bitcoin trade loses 30 percent of its margin get me out"), and a word taken back
 * ("one share, not one, two"). Each is put in plain words, and only where every word that is left has its place.
 */
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { compileSpokenNumbers } from './numbers-spoken';

const re = (body: string, flags = 'iu'): RegExp => new RegExp(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, flags),
  names = (sentence: string): string[] =>
    [...sentence.replace(new RegExp(`(?<![\\p{L}\\d])(?!coins)(${NAMES})s(?!\\p{L})`, 'giu'), '$1').matchAll(re(NAMES, 'giu'))].map(
      (m) => m[0],
    ),
  one = (sentence: string): string | null => {
    const all = new Set(names(sentence).map((x) => x.toLowerCase()));
    return all.size === 1 ? names(sentence)[0]! : null;
  };
const FIG = '\\d[\\d.,]*\\d|\\d',
  PAIR = new RegExp(
    `(?<![\\p{L}\\d.,])(?:(?:the |die |and |und |then |dann )*(?:remaining|other|last|anderen|restlichen|übrigen|letzten|rest|another|weitere) )?(?<d>\\$ ?)?(?<n>${FIG})(?<u> ?(?:\\$|dollars?|bucks))?(?: (?:coins?|stück|sells?|verkaufen|verkauf|tokens?|${NAMES}|worth|davon|of them))* (?:at|bei|zu|für|for|@) (?:\\$ ?)?(?<at>${FIG})(?: ?(?:\\$|dollars?))?(?![\\p{L}\\d%])`,
    'giu',
  ),
  STOP_AT =
    /(?<!\p{L})(?:(?:both|each|all|beide|alle|jeweils|with|mit|and|und|a|an|einem|einen?|the) )*stopp?(?:ed|s|ing)?(?: ?loss)?(?: (?:out|for|für|on|both|each|all|beide|alle|jeweils|them))* (?:at|bei|auf) \$?(?<p>\d[\d.,]*\d|\d)(?:(?: for| on| für| bei)? (?:both|each|all|beide|alle))?/iu,
  AIM_AT =
    /(?<!\p{L})(?:(?:both|each|all|beide|alle|with|mit|and|und|a|einem|the) )*(?:target|ziel|take profit)(?: (?:for|für|on|both|each|all|beide|alle|them))* (?:at|bei|auf) \$?(?<p>\d[\d.,]*\d|\d)/iu,
  SELLS =
    /(?<!\p{L})(?:sells?|selling|sale|scale|unload|offload|split|dump|gib|gebe|aufteilen|abladen|abstoßen|abstossen|stoß|verk(?:auf|äuf)\p{L}*|raus|los)(?!\p{L})/iu,
  COIN = /(?<!\p{L})(?:coins?|münzen|spot|tokens?|real|actual|echte\p{L}*|physical)(?!\p{L})/iu,
  COUNTS: Readonly<Record<string, number>> = { two: 2, zwei: 2, zweimal: 2, twice: 2, dreimal: 3, beide: 2, both: 2, three: 3, drei: 3, four: 4, vier: 4, five: 5, fünf: 5, '2': 2, '3': 3, '4': 4, '5': 5 }, // prettier-ignore
  STEP_WORDS =
    /^(?:my|the|a|an|of|in|into|out|off|up|away|to|on|for|and|und|then|dann|with|mit|von|auf|ab|rein|die|der|den|das|de[mr]|mein(?:e[nmrs]?)?|bitte|please|mal|me|mir|i|ich|want|will|möchte|limit|limits?|orders?|sells?|selling|sell|sale|scale|unload|offload|split|dump|gib|gebe|aufteilen|abladen|abstoßen|abstossen|stoß|verkauf\p{L}*|verkäufe\p{L}*|raus|los|coins?|münzen|spot|tokens?|real|actual|echte\p{L}*|physical|step|steps|stufen?|schritten?|tranchen?|tranches|parts?|teilen?|portion(?:s|en)?|bites?|clips?|chunks?|slices?|lots?|pieces?|halves|hälften|equal|gleich\p{L}*|stagger(?:ed)?|limit|gestaffelt\p{L}*|laddered?|ladder|leiter|each|jeweils|je|exit|exits|entry|entries|einstiege?n?|zweimal|dreimal|twice|gehen|times|mal|buys?|longs?|shorts?|open|set|setz\p{L}*|stell\p{L}*|leg\p{L}*|place|put|mach|go|geh|all|alle|now|jetzt|at|bei|so|it|them|sie|davon|worth|total|insgesamt|own|eigenen?)$/iu;

/** "0,01 bei 53.000" as it is written in German. */
const figure = (x: string, german: boolean): string =>
  german && /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$|^\d+,\d+$/.test(x) ? x.replace(/\./g, '').replace(',', '.') : x;
const joined = (lines: readonly string[]): string => lines.join(', ').replace(/, (?=[^,]*$)/u, ' and ');
/** Several sales of coins, or several ways in, each with a price of its own. */
function ladder(sentence: string): string {
  if (/\?\s*$/.test(sentence)) return sentence;
  const s = compileSpokenNumbers(sentence),
    stop = STOP_AT.exec(s),
    noStop = stop ? s.replace(stop[0], ' ') : s,
    aim = stop ? AIM_AT.exec(noStop) : null,
    body = aim ? noStop.replace(aim[0], ' ') : noStop,
    pairs = [...body.matchAll(PAIR)].map((m) => m.groups!);
  if (pairs.length < 2 || pairs.length > 5) return sentence;
  const name = one(s) ?? /(?<=(?:on|auf|in|for|für) )(?:Micro)?Strategy(?!\p{L})/u.exec(s)?.[0] ?? null;
  if (!name) return sentence;
  const german = /(?<!\p{L})(?:bei|zu|für|meine[nr]?|und|verkauf\p{L}*|auf)(?!\p{L})/iu.test(s),
    fig = (x: string): string => figure(x, german),
    front = body.replace(PAIR, ' ').replace(new RegExp(`(?<![\\p{L}\\d])(?!coins)${NAMES}s?(?!\\p{L})`, 'giu'), ' '),
    lev = /(?<![\d.])(?<n>\d+(?:[.,]\d+)?)(?:x| ?mal|[- ]?fach\p{L}*)/iu.exec(front),
    rest = lev ? front.replace(lev[0], ' ') : front,
    figures = [...rest.matchAll(/(?<![\d.,])(?:\d[\d.,]*\d|\d)/g)].map((m) => fig(m[0])).filter((x) => x !== String(pairs.length)),
    words = (rest.match(/\p{L}+/gu) ?? []).filter((x) => COUNTS[x.toLowerCase()] === undefined && x !== 'Strategy'),
    counts = [...rest.matchAll(re('two|zwei|zweimal|twice|dreimal|both|beide|three|drei|four|vier|five|fünf', 'giu'))].map(
      (m) => COUNTS[m[0].toLowerCase()]!,
    );
  if (!words.every((x) => STEP_WORDS.test(x)) || !counts.every((n) => n === pairs.length)) return sentence;
  const dollars = pairs.filter((p) => p['d'] || p['u']).length,
    side = [/(?<!\p{L})longs?(?!\p{L})/iu.test(rest), /(?<!\p{L})shorts?(?!\p{L})/iu.test(rest)];
  // How many there are of them may be said too: it is that many, or the steps are a part of them.
  if (SELLS.test(rest) && COIN.test(s) && !side[0] && !side[1] && !stop && !lev && !dollars) {
    if (figures.length > 2 || figures.some((x) => !/^\d+(?:\.\d+)?$/.test(x))) return sentence;
    return joined(pairs.map((p) => `sell ${fig(p['n']!)} of my ${name} coins at ${fig(p['at']!)}`));
  }
  if (side[0] !== side[1] && lev && stop && dollars && !figures.length && !COIN.test(s) && !re('my|mein\\p{L}*').test(rest))
    return pairs
      .map(
        (p) =>
          `${side[0] ? 'long' : 'short'} $${fig(p['n']!)} of ${name} at ${fig(p['at']!)} with ${lev.groups!['n']!}x and a stop at ${fig(stop.groups!['p']!)}${aim ? ` and a target at ${fig(aim.groups!['p']!)}` : ''}`,
      )
      .join(' and ');
  return sentence;
}

/** "One share, not one, two": the second one counts. */
const NOT_THIS = new RegExp(`,? (?:no,? )?(?:not|nicht) (?<a>${NUMBER}),? (?:(?:but|sondern) )?(?<b>${NUMBER})[\\s.!]*$`, 'iu');
function corrected(sentence: string): string {
  const m = NOT_THIS.exec(sentence)?.groups;
  if (!m) return sentence;
  const a = m['a']!.trim(),
    b = m['b']!.trim(),
    before = sentence.slice(0, NOT_THIS.exec(sentence)!.index),
    found = [...before.matchAll(new RegExp(`(?<![\\p{L}\\d.,])${a.replace(/\./g, '\\.')}(?![\\p{L}\\d])`, 'giu'))];
  return found.length === 1 && a !== b ? before.replace(found[0]![0], b) : sentence;
}

const KIND = '(?<k>long|short|trade|position|bet|wette)',
  WHEN = '(?<w>if|when|once|as soon as|wenn|sobald|falls)',
  /** "If my Bitcoin trade loses …", "wenn ich beim Bitcoin-Long … verliere". */
  INSIDE = new RegExp(
    `(?<!\\p{L})${WHEN} (?<i>ich (?:bei|mit|in) (?:meinem |dem )?|ich beim )?(?:(?:my|the|mein\\p{L}*|der|die|das) )?(?<x>${NAMES})[- ]${KIND}(?!\\p{L})`,
    'iu',
  );
function lifted(sentence: string): string {
  const m = INSIDE.exec(sentence);
  if (!m || names(sentence).length !== 1 || /\?\s*$/.test(sentence)) return sentence;
  const g = m.groups!,
    german = /wenn|sobald|falls/iu.test(g['w']!),
    rest = `${sentence.slice(0, m.index)}${g['w']!} ${g['i'] ? 'ich' : german ? 'er' : 'it'}${sentence.slice(m.index + m[0].length)}`;
  return `my ${g['x']!} ${g['k']!}, ${rest}`;
}

/** "Sell 0.4 of my real Ether coins, the Ether long let run": what stays as it is says no more than that. */
const STAYS = new RegExp(
  `(?:,|;| [–—-])? ?(?:(?:and|und|but|aber) )?(?:(?:leave|keep|let|lass(?:e|t)?) (?:my |the |den |meinen |mein |das )?(?<x>${NAMES})[- ](?:long|short|trade)(?: (?:alone|open|running|run|laufen|offen|in ruhe|untouched|stehen|weiterlaufen|as it is))+|(?:my |the |den |meinen |mein |der |das )(?<y>${NAMES})[- ](?:long|short|trade) (?:(?:lass(?:e)?|bleibt|stays|soll|kann|keeps)(?: (?:laufen|offen|open|weiter|weiterlaufen|stehen|running|bleiben|as it is))*))[\\s.!]*$`,
  'iu',
);
/** "Close only the Bitcoin long, my 0.003 real BTC coins stay". */
const COINS_STAY = new RegExp(
  `(?:,|;|:) ?(?:(?:and|und|but|aber) )?(?:(?:leave|keep|lass(?:e|t)?|behalte?) )?(?:my|the|meine|die) (?:(?:${NUMBER}|real|actual|spot|physical|own|echten?|eigenen) )*(?:${NAMES}[- ])?(?:coins?|münzen)(?: (?:stay|stays|alone|untouched|put|where they are|bleiben|liegen|in ruhe|behalte ich|behalten|as they are|sollen|unberührt|unangetastet|da|dort|remain))+[\\s.!]*$`,
  'iu',
);
function kept(whole: string): string {
  const coins = COINS_STAY.exec(whole),
    before = coins ? whole.slice(0, coins.index).trim() : '',
    sentence = coins && names(before).length > 0 && !COIN.test(before) && re('trade|long|short|position').test(before) ? before : whole;
  const m = STAYS.exec(sentence),
    x = m && (m.groups!['x'] ?? m.groups!['y'])!.toLowerCase(),
    front = m ? sentence.slice(0, m.index).trim() : '';
  if (!m || front.length < 8) return sentence;
  // Of the same market the coins have to be named, or what is left could mean the trade that stays.
  const same = names(front).some((y) => y.toLowerCase() === x);
  return !same || (COIN.test(front) && !re('trade|long|short|position|margin|everything|alles|all').test(front)) ? front : sentence;
}

/** "Put $300 of margin behind a 5x ZEC short stopping out at 860 and targeting 710". */
const BEHIND = new RegExp(
  `^(?:please |bitte )?(?:(?:put|steck|leg|pack|stick|throw|use|nimm|setz)(?:e)? )?(?:\\$ ?)?(?<n>${NUMBER}) ?(?:\\$|dollars?|bucks)? ?(?:of )?(?:my |own |meiner |eigene[nr]? |eigenes )*(?:margin|money|geld|einsatz|sicherheit|collateral) (?:behind|for|on|into|in|für|auf|hinter) (?:(?:a|an|einen|einem|nen|ein) )?(?<l>\\d+(?:[.,]\\d+)?(?:x|[- ]?fach\\p{L}*)|(?:double|triple|(?:zwei|drei|vier|fünf|sechs|acht|zehn)fach\\p{L}*))[- ](?:(?<x>${NAMES})[- ](?<s>long|short)|(?<t>long|short) (?:on|auf|in|im|bei|für) (?:the |den )?(?<y>${NAMES}))(?<rest>(?:,| ).*)?$`,
    'iu',
  ),
  TIMES: Readonly<Record<string, string>> = { double: '2', triple: '3', zwei: '2', drei: '3', vier: '4', fünf: '5', sechs: '6', acht: '8', zehn: '10' }; // prettier-ignore
function opening(sentence: string): string {
  const g = BEHIND.exec(sentence)?.groups;
  if (!g) return sentence;
  const l = /^\d+(?:[.,]\d+)?/.exec(g['l']!)?.[0] ?? TIMES[g['l']!.toLowerCase().replace(/fach.*$/u, '')],
    rest = (g['rest'] ?? '')
      .replace(/(?<!\p{L})stopping(?: (?:it |me )?out)? at /giu, 'stop at ')
      .replace(/(?<!\p{L})targeting /giu, 'target at ')
      .replace(/[\s.!]+$/u, '');
  if (!l || !/^(?:,? (?:(?:and|und|with|mit|a|einem) )*(?:stopp?|target|ziel)(?: loss)? (?:at |bei |auf )?\$?\d[\d.,]*\d?)*$/iu.test(rest))
    return sentence;
  return `${(g['s'] ?? g['t'])!.toLowerCase()} ${g['x'] ?? g['y']!} with ${g['n']!.trim()} dollars of margin at ${l}x${rest ? `, ${rest.replace(/^,? (?:(?:and|und|with|mit|a|einem) )*/iu, '')}` : ''}`;
}

/** "Nee stopp, mach nur sechzig draus": it takes a word back, and is no stop. */
const HOLD_ON = /(?<!\p{L})(nee?|nein|no|halt|wait|ach|oh),? stopp?(?=[ ,])(?! ?(?:loss|at|bei|auf|on|von|to|zu|\d|\$))/giu;

export const inOneBreath = (sentence: string): string =>
  [corrected, kept, opening, ladder, lifted].reduce((s, step) => step(s), sentence.replace(HOLD_ON, '$1'));
