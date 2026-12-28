/**
 * What is said in one breath, the way a voice comes in: without a comma. Orders in steps ("three bites, four at 66 four at 72 and the last four at 79"), margin
 * put behind a new trade, a trade named inside its own condition ("if my Bitcoin trade loses 30 percent of its margin get me out"), and a word taken back
 * ("one share, not one, two"). Each is put in plain words, and only where every word that is left has its place.
 */
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { ownMoney } from './cover-own';
import { steps } from './cover-steps';

const re = (body: string, flags = 'iu'): RegExp => new RegExp(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, flags),
  names = (sentence: string): string[] =>
    [...sentence.replace(new RegExp(`(?<![\\p{L}\\d])(?!coins)(${NAMES})s(?!\\p{L})`, 'giu'), '$1').matchAll(re(NAMES, 'giu'))].map(
      (m) => m[0],
    ),
  one = (sentence: string): string | null => {
    const all = new Set(names(sentence).map((x) => x.toLowerCase()));
    return all.size === 1 ? names(sentence)[0]! : null;
  },
  COIN = /(?<!\p{L})(?:coins?|münzen|spot|tokens?|real|actual|echte\p{L}*|physical)(?!\p{L})/iu;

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
    `(?<!\\p{L})${WHEN} (?<i>ich (?:bei|mit|in) (?:meinem |dem )?|ich beim |(?<b>beim |bei (?:meinem |dem )?))?(?:(?:my|the|mein\\p{L}*|der|die|das) )?(?<x>${NAMES})[- ]${KIND}(?!\\p{L})`,
    'iu',
  );
function lifted(sentence: string): string {
  const m = INSIDE.exec(sentence);
  if (!m || names(sentence).length !== 1 || /\?\s*$/.test(sentence)) return sentence;
  const g = m.groups!,
    german = /wenn|sobald|falls/iu.test(g['w']!),
    rest = `${sentence.slice(0, m.index)}${g['w']!} ${g['b'] ? '' : g['i'] ? 'ich' : german ? 'er' : 'it'}${sentence.slice(m.index + m[0].length)}`;
  return `my ${g['x']!} ${g['k']!}, ${rest}`;
}

/** "Sell 0.4 of my real Ether coins, the Ether long let run": what stays as it is says no more than that. */
const STAYS = new RegExp(
  `(?:,|;| [–—-])? ?(?:(?:and|und|but|aber) )?(?:(?:leave|leaving|keep|keeping|let|letting|lass(?:e|t)?) (?:my |the |den |meinen |mein |das )?(?<x>${NAMES})[- ](?:long|short|trade)(?: (?:alone|open|running|run|laufen|offen|in ruhe|untouched|stehen|weiterlaufen|as it is))+|(?:my |the |den |meinen |mein |der |das )(?<y>${NAMES})[- ](?:long|short|trade) (?:(?:lass(?:e)?|bleibt|stays|soll|kann|keeps)(?: (?:laufen|offen|open|weiter|weiterlaufen|stehen|running|bleiben|as it is))*))[\\s.!]*$`,
  'iu',
);
/** "Close only the Bitcoin long, my 0.003 real BTC coins stay". */
const COINS_STAY = new RegExp(
  `(?:,|;|:) ?(?:(?:and|und|but|aber) )?(?:(?:leave|leaving|keep|keeping|lass(?:e|t)?|behalte?) )?(?:my|the|meine|die) (?:(?:${NUMBER}|real|actual|spot|physical|own|echten?|eigenen) )*(?:${NAMES}[- ])?(?:coins?|münzen)(?: (?:stay|stays|alone|untouched|put|where they are|bleiben|liegen|in ruhe|behalte ich|behalten|as they are|sollen|unberührt|unangetastet|da|dort|remain))+[\\s.!]*$`,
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
  [corrected, kept, opening, ownMoney, steps, lifted].reduce((s, step) => step(s), sentence.replace(HOLD_ON, '$1'));
