/**
 * Orders in steps: "300 at 0.88, 300 at 0.98 and the last 300 at 1.08", "three $200 bids: at 0.12, 0.11 and 0.10", "400 now and 500 at 1.02", "two 2x shorts on
 * Tesla: $350 at 405 and $350 at 418, both stopped at 430". Each step is an order of its own, put in plain words. Every figure and every word beside the
 * steps has to have its place, or the sentence stays as it was: a step that is left out would be an order of another size.
 */
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { parse, ZERO } from './seen';
import { compileSpokenNumbers } from './numbers-spoken';

const re = (body: string, flags = 'iu'): RegExp => new RegExp(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, flags),
  /** COIN is a share, and "spot coins" are none. */
  NAMED = new RegExp(`(?<![\\p{L}\\d])(?:(?:Micro)?Strategy|COIN|(?!coins?(?!\\p{L}))${NAMES}s?)(?![\\p{L}\\d])`, 'gu'),
  LOWER = new RegExp(`(?<![\\p{L}\\d])(?!coins?(?!\\p{L}))${NAMES}s?(?![\\p{L}\\d])`, 'giu'),
  found = (sentence: string): string[] => {
    const exact = [...sentence.matchAll(NAMED)].map((m) => m[0]);
    return exact.length ? exact : [...sentence.matchAll(LOWER)].map((m) => m[0]);
  };
const FIG = '\\d[\\d.,]*\\d|\\d',
  WAS = '(?:(?:the|die|and|und|then|dann|remaining|other|last|final|first|another|weitere|anderen|restlichen|übrigen|letzten|ersten|rest|nochmals?|noch|mal|je|jeweils|each|place|put|sell|park(?:e|en)?|hang|flog|dump|rest(?:ing)?|stell|leg|häng|verkauf|auch|also) )*',
  UNIT = `(?: (?:coins?|stück|sells?|verkaufen|verkauf|tokens?|limits?|worth|davon|of them|raus|${NAMES}))*`,
  AT = '(?:at|bei|zu|für|for|@)',
  PAIR = new RegExp(`(?<![\\p{L}\\d.,])${WAS}(?<d>\\$ ?)?(?<n>${FIG})(?<u> ?(?:\\$|dollars?|bucks))?${UNIT} ${AT} (?:\\$ ?)?(?<at>${FIG})(?: ?(?:\\$|dollars?))?(?! ?%)(?![\\p{L}\\d])(?: (?:ab|rein|raus|ins buch|on the book))?`, 'giu'), // prettier-ignore
  /** "300 now", "sell 400 right away": at the market, before the others. */
  NOW = '(?:right now|right away|now|straight away|immediately|at market|jetzt|sofort|gleich|zum marktpreis)',
  FIRST = new RegExp(`(?<![\\p{L}\\d.,])(?<n>${FIG})(?<x>[^\\d;:]{0,40}?) ${NOW}(?!\\p{L})(?: (?:raus|ab|off|weg))?`, 'iu'),
  FIRST_OF = new RegExp(`(?<![\\p{L}\\d.,])(?<n>${FIG}) (?:(?:of|von|aus) )?(?:my|mein\\p{L}*|the|der|den|die) (?<all>${FIG}) (?<x>[^\\d;:]{0,40}?) ?${NOW}(?!\\p{L})(?: (?:raus|ab|off|weg))?`, 'iu'), // prettier-ignore
  /** "Three $200 bids: at a, b and c", "je 15 Stück bei a, b und c". */
  EVEN = new RegExp(
    `(?<![\\p{L}\\d.,])(?:(?<c>two|three|four|five|zwei|drei|vier|fünf|[2-5]) )?(?:(?:je|jeweils|each) )?(?<d>\\$ ?)?(?<n>${FIG})(?<u> ?(?:\\$|dollars?|bucks))?(?<w>(?: (?!at |bei |zu )[\\p{L}-]+){0,7}?)[:,]? ${AT} \\$?(?<p>(?:${FIG})(?:(?:, (?:and |und )?(?:${AT} )?| and (?:${AT} )?| und (?:${AT} )?)\\$?(?:${FIG})){1,4})(?![\\p{L}\\d%])`,
    'iu',
  ),
  STOP_AT =
    /(?<!\p{L})(?:(?:both|each|all|beide|alle|jeweils|with|mit|and|und|a|an|einem|nem|einen?|the|für|for|gilt) )*(?:stopp?(?:ed|s|ing)?|invalidat\p{L}*|absicherung|bailing|sl)(?: ?loss)?(?: (?:out|for|für|on|both|each|all|beide|alle|jeweils|them|entries|of them))* (?:(?:at|bei|auf) )?\$?(?<p>\d[\d.,]*\d|\d)(?! ?%)(?:(?: for| on| für| bei)? (?:both|each|all|beide|alle)(?!\p{L}))?/iu,
  AIM_AT =
    /(?<!\p{L})(?:(?:both|each|all|beide|alle|with|mit|and|und|a|einem|the) )*(?:target(?:ing)?|ziel|take profit|tp)(?: (?:for|für|on|both|each|all|beide|alle|them))* (?:(?:at|bei|auf) )?\$?(?<p>\d[\d.,]*\d|\d)(?! ?%)/iu,
  SELLS =
    /(?<!\p{L})(?:flog|shed|sells?|selling|sale|unload|offload|split|dump|unwind|gib|gebe|lade?|kipp|aufteilen|abladen|abstoßen|abstossen|stoß|\p{L}*verk(?:auf|äuf)\p{L}*|raus|los|take)(?!\p{L})/iu,
  BUYS =
    /(?<!\p{L})(?:buys?|buying|bids?|stash|catch|accumulate|pick up|scoop|kauf\p{L}*|käufe|gebote?n?|einsammeln|sammel|sammle|fisch|abholen|hol|abgreifen|nachkauf\p{L}*)(?!\p{L})/iu,
  COIN = /(?<!\p{L})(?:[Cc]oins?|[Mm]ünzen|[Ss]pot|[Tt]okens?|[Rr]eal|[Aa]ctual|[Ee]chte\p{L}*|[Pp]hysical)(?!\p{L})/u,
  AGAINST = /(?<!\p{L})(?:shorts?|shorten|gegen|against|fade)(?!\p{L})/iu,
  UP = /(?<!\p{L})longs?(?!\p{L})/iu,
  COUNTS: Readonly<Record<string, number>> = { two: 2, zwei: 2, zweimal: 2, twice: 2, dreimal: 3, beide: 2, both: 2, three: 3, drei: 3, four: 4, vier: 4, five: 5, fünf: 5, '2': 2, '3': 3, '4': 4, '5': 5 }, // prettier-ignore
  WORDS =
    /^(?:my|the|a|an|of|in|into|out|off|up|away|to|on|onto|over|across|for|and|und|then|dann|with|mit|von|vom|aus|auf|ab|rein|die|der|den|das|de[mr]|nen|mein(?:e[nmrs]?)?|bitte|please|mal|me|mir|i|ich|want|will|wanna|möchte|limit(?:iert|s)?|orders?|sells?|selling|sell|sale|sales|scale|unload|unwind|offload|split|dump|gib|gebe|lad|lade|kipp|aufteilen|abladen|abstoßen|abstossen|stoß|verkauf\p{L}*|verkäufe\p{L}*|raus|los|coins?|münzen|spot|tokens?|real|actual|echte\p{L}*|physical|step|steps|stufen?|schritten?|etappen|häppchen|paketen?|niveaus?|kurse?n?|marken?|preisen?|prices?|levels?|targets?|tranchen?|tranches|parts?|teilen?|portion(?:s|en)?|bites?|clips?|park(?:e|en)?|hang|flog|shed|chunks?|slices?|lots?|pieces?|halves|hälften|equal|different|verschiedenen?|gleich\p{L}*|stagger(?:ed)?|gestaffelt\p{L}*|staffel\p{L}*|laddered?|ladder|leiter|layer|stage|stash|catch|lay|build|enter|accumulate|scoop|pick|fisch|abholen|hol|einsammeln|sammle?|sammel|resting|waiting|pending|wartend\p{L}*|liegende\p{L}*|bids?|gebote?n?|way|down|pullbacks?|dips?|rücksetzern?|each|jeweils|je|exit|exits|entry|entries|einstiege?n?|zweimal|dreimal|twice|gehen|times|mal|buys?|kauf\p{L}*|käufe\p{L}*|longs?|shorts?|shorten|gegen|against|open|set|setz\p{L}*|stell\p{L}*|leg\p{L}*|anlegen|platzier\p{L}*|place|put|mach|go|geh|all|alle|at|bei|so|it|them|sie|davon|worth|total|insgesamt|own|eigenen?|wenn|es|zurücksetzt|weitere[nrs]?|leveraged?|hebel|take|bestand|verteil\p{L}*|just|right|get|stück|shares?|aktien|für|yep|yes|yeah|ja|ok|okay|so|leave|lass|stehen|hey|now|buch|book|bin|ins)$/iu,
  LEV = /(?<![\d.])(?<n>\d+(?:[.,]\d+)?)(?:x| ?mal|[- ]?fach\p{L}*)(?!\p{L})|(?<!\p{L})(?<w>double|triple|doppelte[mnr]?|dreifache[mnr]?|zweifache[mnr]?|vierfache[mnr]?|fünffache[mnr]?)(?:-leveraged)?(?!\p{L})/iu,
  TIMES: Readonly<Record<string, string>> = { double: '2', triple: '3', doppelte: '2', zweifache: '2', dreifache: '3', vierfache: '4', fünffache: '5' }; // prettier-ignore

/** "0,01 bei 53.000" as it is written in German. */
const figure = (x: string, german: boolean): string =>
    (german && /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$|^\d+,\d+$/.test(x)
      ? x.replace(/\./g, '').replace(',', '.')
      : x.replace(/,(?=\d{3}(?!\d))/g, '')
    ).replace(/[.,]+$/, ''),
  joined = (lines: readonly string[]): string => lines.join(', ').replace(/, (?=[^,]*$)/u, ' and '),
  isFigure = (x: string): boolean => /^\d+(?:\.\d+)?$/.test(x);
interface Step {
  readonly n: string;
  /** Null: at the market, now. */
  readonly at: string | null;
}
export function steps(sentence: string): string {
  if (/\?\s*$/.test(sentence) || sentence.length > 320) return sentence;
  const s = compileSpokenNumbers(sentence),
    names = new Set(found(s).map((x) => x.toLowerCase().replace(/s$/, '')));
  if (names.size !== 1) return sentence;
  const name = found(s)[0]!.replace(/(?<=[a-z]{3})s$/u, ''),
    german = /(?<!\p{L})(?:bei|zu|für|meine[nr]?|und|verkauf\p{L}*|auf)(?!\p{L})/iu.test(s),
    fig = (x: string): string => figure(x, german),
    stop = STOP_AT.exec(s),
    noStop = stop ? s.replace(stop[0], ' ') : s,
    aim = AIM_AT.exec(noStop),
    body = aim ? noStop.replace(aim[0], ' ') : noStop,
    pairs = [...body.matchAll(PAIR)].map((m) => m.groups!);
  let left = body.replace(PAIR, ' ; '),
    dollars = pairs.filter((p) => p['d'] || p['u']).length,
    of: Step[] = pairs.map((p) => ({ n: fig(p['n']!), at: fig(p['at']!) }));
  const totals: string[] = [];
  if (pairs.length < 2) {
    const even = EVEN.exec(body);
    if (even) {
      const g = even.groups!,
        prices = g['p']!.split(/, (?:and |und )?| and | und /iu).map((x) => fig(x.replace(/[^\d.,]/g, '')));
      if (g['c'] ? COUNTS[g['c'].toLowerCase()] !== prices.length : !/(?<!\p{L})(?:je|jeweils|each)(?!\p{L})/iu.test(body)) return sentence;
      of = prices.map((at) => ({ n: fig(g['n']!), at }));
      dollars = g['d'] || g['u'] ? of.length : 0;
      left = body.replace(even[0], ` ${g['w'] ?? ''} `);
    }
  }
  // Said to go at once, beside those that wait.
  const first = FIRST_OF.exec(left) ?? FIRST.exec(left);
  if (first && of.length && !dollars && !stop) {
    of = [{ n: fig(first.groups!['n']!), at: null }, ...of];
    if (first.groups!['all']) totals.push(fig(first.groups!['all']));
    left = left.replace(first[0], ` ${first.groups!['x'] ?? ''} `);
  }
  if (of.length < 2 || of.length > 5 || !of.every((x) => isFigure(x.n) && (x.at === null || isFigure(x.at)))) return sentence;
  const front = left.replace(NAMED, ' ').replace(LOWER, ' '),
    lev = LEV.exec(front),
    rest = (lev ? front.replace(lev[0], ' ') : front).replace(new RegExp(`(?<![\\d.,])${of.length}(?![\\d.,])`, 'u'), ' '),
    figures = [...rest.matchAll(/(?<![\d.,])(?:\d[\d.,]*\d|\d)/g)].map((m) => fig(m[0])),
    words = (rest.match(/\p{L}+/gu) ?? []).filter((x) => COUNTS[x.toLowerCase()] === undefined),
    counts = [...rest.matchAll(re(Object.keys(COUNTS).filter((x) => !/\d/.test(x)).join('|'), 'giu'))].map((m) => COUNTS[m[0].toLowerCase()]!); // prettier-ignore
  if (!words.every((x) => WORDS.test(x)) || !counts.every((n) => n === of.length || n === of.length - 1)) return sentence;
  // How many there are of them may be said too, and that is never less than the steps come to: then one of them would be missing here.
  const sum = of.reduce((a, x) => a + parse(x.n), ZERO);
  if ([...figures, ...totals].some((x) => !isFigure(x) || parse(x) < sum)) return sentence;
  const isCoin = COIN.test(s),
    long = UP.test(rest),
    short = AGAINST.test(rest),
    coins = isCoin ? `${name} coins` : name;
  if (!long && !short && !stop && !aim && !lev) {
    if (figures.length + totals.length > 1) return sentence;
    if (!dollars && SELLS.test(s) && !BUYS.test(rest.replace(SELLS, ' ')))
      return joined(of.map((x) => (x.at === null ? `sell ${x.n} of my ${coins} now` : `sell ${x.n} of my ${coins} at ${x.at}`)));
    if (isCoin && dollars && BUYS.test(rest) && !figures.length && of.every((x) => x.at !== null))
      return joined(of.map((x) => `buy $${x.n} of ${coins} at ${x.at!}`));
    return sentence;
  }
  if (long === short || !stop || !dollars || figures.length || re('my|mein\\p{L}*').test(rest) || of.some((x) => x.at === null))
    return sentence;
  if (isCoin && !/(?<!\p{L})COIN(?!\p{L})/u.test(s)) return sentence;
  const times = lev ? (lev.groups!['n'] ?? TIMES[lev.groups!['w']!.toLowerCase().replace(/(?<=e)[mnr]$/u, '')]) : null;
  if (lev && !times) return sentence;
  return joined(
    of.map(
      (x) =>
        `${long ? 'long' : 'short'} $${x.n} of ${name} at ${x.at!} with ${times ? `${times}x and ` : ''}a stop at ${fig(stop.groups!['p']!)}${aim ? ` and a target at ${fig(aim.groups!['p']!)}` : ''}`,
    ),
  );
}
