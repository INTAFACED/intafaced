/**
 * Typed in a hurry: "clsoe my gldo shrot", "seel 5 of my sopt sol conis". Two letters that changed places, or one that is missing or too many, in a word an
 * order hangs on. Only a word that is none itself is put right, and only where one single word can be meant. The figures stay as they were typed.
 */
import { everyday } from '../../base/command/everyday';
import { flat, KNOWN_WORDS } from './talk-words';

const MEANT = (
  'sell link sold close cancel spot real coin coins short shorts long longs order orders gold silver doge ether bitcoin solana tesla nvidia palantir google apple litecoin cardano chainlink stop stops margin target leverage trade trades position bucks dollar dollars proceeds winners winner losers loser half scrub delete remove limit open waiting ' +
  'verkauf verkaufe verkaufen kauf kaufe kaufen kauforder kaufauftrag verkaufsorder verkaufsorders verkaufsauftrag schließ schließe schließen schieb schiebe streich streiche streichen lösch lösche löschen storniere wartende wartenden wartender offenen offene meine meiner meinen meinem echte echten münzen komplett gewinner gewinnern verlierer verlierern erlös hebel hälfte aufträge auftrag prozent dollar ziel setze setz halbier halbiere'
).split(' ');
/** Words of their own, one slip away from one of those. */
const OWN =
  /^(?:sliver|trial|trail|angel|cola|loan|lone|clam|form|seal|feel|self|shell|gods|dog|dodge|dose|teals|reals?|reel|rear|cons?|corns?|coil|coils|icons?|sport|sports|spots?|slot|step|steps|short(?:e|ed|er)|shot|shots|longer|along|gone|open(?:s|ed)?|older|border|closed?|closes|closer|clone|chose|lose|loose|cell|tell|well|bell|hell|sells|selling|kaufen|laufe?n?|zeil|zeile|hebe|halb|haelfte|meint?|meines?|mein|eine[rnms]?|setzt|setzte|goldes?|target(?:s|ed)|traded?|trader|half|calf|halt|erst|echt|echter|gewinne|orders?|margins?|dealer|teller|offen|offener|offenes)$/iu;
const letters = (x: string): string => [...x].sort().join('');
/** Two neighbours changed places, or in a longer word one letter is missing or typed twice. */
function slipped(typed: string, meant: string): boolean {
  if (typed.length === meant.length) {
    if (letters(typed) !== letters(meant)) return false;
    const at = [...typed].flatMap((c, i) => (c === meant[i] ? [] : [i]));
    return at.length === 2 && at[1]! - at[0]! === 1;
  }
  const [long, short] = typed.length > meant.length ? [typed, meant] : [meant, typed];
  if (long.length !== short.length + 1 || short.length < 5 || long[0] !== short[0]) return false;
  // One too many only where it is typed twice, or "seel" would be anything.
  let i = 0;
  while (i < short.length && long[i] === short[i]) i++;
  return long.slice(i + 1) === short.slice(i) && (long === meant || long[i] === long[i - 1]);
}
const SPECIAL: Readonly<Record<string, string>> = { seel: 'sell', sreitch: 'streich', sreich: 'streich', shcließ: 'schließ', sel: 'sell', buey: 'buy', bui: 'buy', bukcs: 'bucks', dollers: 'dollars', doller: 'dollar', shrots: 'shorts', cancle: 'cancel', blebit: 'bleibt', belibt: 'bleibt', kuaf: 'kauf', kaufoder: 'kauforder', kauforer: 'kauforder', kaufodrer: 'kauforder', kauforders: 'kauforders', pleas: 'please', leverge: 'leverage', levrage: 'leverage', kompeltt: 'komplett', odrers: 'orders', leveage: 'leverage', xpr: 'xrp', bct: 'btc', eht: 'eth' }; // prettier-ignore
/** ".003 out". */
const NO_NOUGHT = /(?<=^|[\s$(])\.(?=\d)/g,
  /** "4 at 66 4 at 72": the next step begins there, and "66 4" is no figure. */
  NEXT_STEP = /((?<!\p{L})(?:at|bei|zu) \d+(?:[.,]\d+)?) (?=(?:\d+(?:[.,]\d+)?|one|two|three|four|five|six|ten) (?:more )?(?:at|bei|zu) \d)/giu,
  /** "Bitte 1.200 auf den S&P": twelve hundred, where German is spoken and it is no price. */
  THOUSANDS = /(?<=^|\s)(?<!(?:bei|at|auf|unter|über|stopp?|ziel|target|zu) )([1-9]\d{0,2})\.(\d{3})(?= ?(?:dollar(?!s)|euro)| (?:auf|für|von|statt|stück|münzen|aktien) )/giu,
  /** "Stornieren Sie", "bitte schließen Sie": the deed itself. */
  FORMAL =
    /(?<=^\W*|(?:bitte|und|dann|jetzt),? )(stornier|schließ|schliess|verkauf|kauf|setz|stell|leg|zieh|lösch|streich|halbier|dreh|senk|erhöh|verschieb|investier|mach|pack|steck|eröffn|öffn|platzier|entfern|beend|reduzier|verdoppel|heb)en Sie(?: bitte| mal| mir)*(?!\p{L})/giu,
  /** "Eine Viertelunze", "a quarter ounce", "half a barrel": so much of one. */
  PART_OF_ONE =
    /(?<!\p{L})(?:(?:an?|one|eine?r?|nen?) )?(?:(?<q>viertel[- ]?|quarter(?: of an?)?[- ])|(?<h>half an? |half[- ]|halbe[nrs]? )|(?<z>zehntel[- ]?|tenth(?: of an?)?[- ])|(?<f>fünftel[- ]?|fifth(?: of an?)?[- ])|(?<a>achtel[- ]?|eighth(?: of an?)?[- ]))(?<u>unze|ounce|oz|barrel|fass|aktie|share)(?!\p{L})/giu,
  UNITS: Readonly<Record<string, string>> = { unze: 'ounces', ounce: 'ounces', oz: 'ounces', barrel: 'barrels', fass: 'barrels', aktie: 'shares', share: 'shares' }; // prettier-ignore
export const spelled = (sentence: string): string =>
  sentence
    .replace(NO_NOUGHT, '0.')
    .replace(NEXT_STEP, '$1, ')
    .replace(THOUSANDS, '$1$2')
    .replace(FORMAL, '$1e')
    .replace(PART_OF_ONE, (...m) => {
      const g = m.at(-1) as Record<string, string | undefined>;
      return `${g['q'] ? '0.25' : g['z'] ? '0.1' : g['f'] ? '0.2' : g['a'] ? '0.125' : '0.5'} ${UNITS[g['u']!.toLowerCase()]!}`;
    })
    .replace(/(?<![\p{L}\d'’.-])\p{L}{3,}(?![\p{L}\d'’])/gu, (word) => {
      const low = word.toLowerCase(),
        put = (to: string): string => (/^\p{Lu}/u.test(word) ? to[0]!.toUpperCase() + to.slice(1) : to);
      if (SPECIAL[low]) return put(SPECIAL[low]!);
      if (low.length < 4 || OWN.test(low) || MEANT.includes(low)) return word;
      const plain = flat(low),
        real = KNOWN_WORDS.has(plain) || everyday(plain);
      if (real) return word;
      const near = [...new Set(MEANT.filter((m) => slipped(low, m)))],
        // "Gldo": all of its letters are there, and the first one stands where it belongs.
        hits = near.length ? near : MEANT.filter((m) => m.length === low.length && m[0] === low[0] && letters(m) === letters(low));
      return hits.length === 1 ? put(hits[0]!) : word;
    });
