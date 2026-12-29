/**
 * A new trade by the money of their own that goes in: "fifty dollars of my own margin on a 2x Tesla short, stop up at 409", "Mit 320 Dollar eigenem Geld als
 * Margin vierfach gegen ZEC shorten, raus bei 860, Ziel 710". In whatever order it is said there is one market, one way, one leverage, one sum, and where it
 * ends. Every word has to be one of those that such a sentence needs; with any other it stays as it was. Money for a trade that is open ("on my Tesla
 * short") is none of these.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';

const FIG = '\\d[\\d.,]*\\d|\\d',
  NAME = patterned(`(?<![\\p{L}\\d])(?:(?:Micro)?Strategy|${NAMES})(?![\\p{L}\\d])`, 'giu'),
  OWN = '(?:(?:of|my|own|meiner|meine[mn]?|eigene[nmrs]?|von|as|als|of|worth|the|in|down) )*',
  MARGIN = '(?:margin|marge|collateral|sicherheit)',
  SUM = patterned(
    `(?<!\\d)(?:\\$ ?(?<a>${FIG})|(?<b>${FIG}) ?(?:\\$|dollars?|bucks|usdc?|usd)) ${OWN}(?:(?:money|cash|geld|kohle|funds) ${OWN})?${MARGIN}(?!\\p{L})`,
    'iu',
  ),
  LEV = /(?<![\d.])(?<n>\d+(?:[.,]\d+)?)(?:x| ?mal|[- ]?fach\p{L}*)(?!\p{L})|(?<!\p{L})(?<w>double|triple|quadruple|doppelte[mnr]?|dreifache?[mnr]?|zweifache?[mnr]?|vierfache?[mnr]?|fünffache?[mnr]?|zehnfache?[mnr]?)(?:-leveraged)?(?!\p{L})/iu,
  TIMES: Readonly<Record<string, string>> = { double: '2', triple: '3', quadruple: '4', doppelt: '2', zweifach: '2', dreifach: '3', vierfach: '4', fünffach: '5', zehnfach: '10' }; // prettier-ignore
const USD = '(?:\\$|dollars?|bucks|usdc?|usd)',
  /** "Ten dollars at risk", "zwölf Dollar Risiko", "risking $70": what may be lost, and the stop says how much of it that is. */
  RISK = patterned(
    `(?<!\\d)(?:(?:maximal|höchstens|max|at most|only|nur) )?(?:\\$ ?(?<a>${FIG})|(?<b>${FIG}) ?${USD}) (?:(?:of|at|an|aufs?|in|zu) )?(?:risk|risiko|riskieren|spiel(?: setzen)?)(?!\\p{L})|(?<!\\p{L})(?:risk|risking|riskier\\p{L}*|risiko)(?: (?:von|of|only|nur|max|maximal|höchstens|at most))*:? (?:\\$ ?(?<c>${FIG})|(?<d>${FIG}) ?${USD})`,
    'iu',
  ),
  /** "Target 2R", as the ways before this one put "das doppelte Risiko als Ziel". */
  MULTIPLE =
    /(?<!\p{L})(?:(?:with|mit|a|als|and|und) )*(?:target(?:ing)?|ziel|tp|take profit) (?:(?:at|of|bei|auf|ist) )?(?<r>\d+(?:[.,]\d+)?) ?R(?![\p{L}\d])/iu;
const P = `\\$?(?<p>${FIG})(?! ?(?:%|percent|prozent|x|\\$|dollars?|bucks))(?![\\p{L}\\d])`,
  AT = '(?:(?:at|bei|auf|oben|unten|up|down|above|below|zieh|ich|liegt|kommt) )*',
  STOP = patterned(
    `(?<!\\p{L})(?:(?:(?:with|mit) )?(?:an? |einem? |einen |the )?(?:stopp?(?:s|ped|ping)?|sl|rei(?:ß|ss)leine|notbremse|absicherung|invalidation|getting stopped|get stopped|getting out|bailing|bail)(?:[- ]?loss)?(?: out)?|(?:exit(?:ing)?|ausstieg|aussteigen|raus|out)) (?:(?:if|when|once|falls|wenn|sobald) (?:it|price|the price|es|er|der kurs|der preis) (?:hits?|climbs? to|rises? to|falls? to|drops? to|reach(?:es)?|touch(?:es)?|auf|bei)? ?)?${AT}${P}(?: (?:steigt|fällt|erreicht|raus|sofort raus|setzen|ziehen))*`,
    'iu',
  ),
  OUT = patterned(
    `(?<!\\p{L})(?:bei|at) ${P} (?:(?:sofort|gleich|direkt|automatisch|wieder) )*(?:raus|aussteigen|schluss|out)(?!\\p{L})`,
    'iu',
  ),
  AIM = patterned(
    `(?<!\\p{L})(?:(?:with|mit) )?(?:an? |einem? |ein |the )?(?:target(?:ing|s)?|ziel(?:e)?|tp|take[- ]?profits?|taking profits?|gewinnziel|kursziel|cash(?:ing)? in|cash(?:ing)? out|gewinnmitnahme) ${AT}${P}(?: (?:setzen|mitnehmen))*`,
    'iu',
  ),
  SHORT = /(?<!\p{L})(?:shorts?|shorten|shorting|gegen|against|fade|bearish)(?!\p{L})/giu,
  LONG = /(?<!\p{L})(?:longs?|bullish)(?!\p{L})/giu,
  /** One that is open: then the money goes to it, and that has readers of its own. */
  OPEN = patterned(
    `(?<!\\p{L})(?:my|mein\\p{L}*|the|den|dem|der|laufende\\p{L}*|open|offene\\p{L}*) (?:${NAMES})[- ]?(?:long|short|trade|position)?`,
    'iu',
  ),
  WORDS =
    /^(?:sie|ein|wir|uns|let|lets|us|put|use|commit|stake|risk|throw|stick|pack|steck|setz(?:en|e)?|leg|nimm|nehme?|ich|i|möchte|will|want|to|gern|einsetzen|for|für|on|onto|into|in|auf|a|an|the|nen|einen|einem|eine|ne|nem|and|und|with|mit|at|bei|bitte|please|open|go|gehen|geh|eröffnen|eröffne|hebel|leverage|leveraged|behind|hinter|of|it|den|die|das|dem|limit|position|trade|just|nur|then|dann|als|as|hau|mach|rein|sofort|wetten|bet|new|neuen?|down)$/iu;
const plain = (x: string, german: boolean): string =>
  (german && /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$|^\d+,\d+$/.test(x) ? x.replace(/\./g, '').replace(',', '.') : x.replace(/,(?=\d{3}(?!\d))/g, '')).replace(/[.,]+$/, ''); // prettier-ignore

export function ownMoney(sentence: string): string {
  if (
    /\?\s*$/.test(sentence) ||
    sentence.length > 240 ||
    !/(?<!\p{L})(?:margin|marge|collateral|sicherheit|risks?|risking|risiko|riskier\p{L}*|spiel)(?!\p{L})/iu.test(sentence)
  )
    return sentence;
  const s = compileSpokenNumbers(sentence),
    names = [...s.matchAll(NAME)].map((m) => m[0]);
  if (names.length !== 1 || OPEN.test(s)) return sentence;
  const german = /(?<!\p{L})(?:bei|für|auf|mit|und|gegen|eigene[nmrs]?|stopp|ziel)(?!\p{L})/iu.test(s);
  let left = s;
  const took = (one: RegExp): string | null => {
    const m = one.exec(left);
    if (!m) return null;
    left = `${left.slice(0, m.index)} ; ${left.slice(m.index + m[0].length)}`;
    const g = m.groups!;
    return plain((g['p'] ?? g['a'] ?? g['b'] ?? g['c'] ?? g['d'] ?? g['r'])!, german);
  };
  const multiple = took(MULTIPLE),
    own = took(SUM),
    sum = own ?? took(RISK);
  if (!sum || (own && multiple)) return sentence;
  const aim = multiple ? null : took(AIM),
    stop = took(STOP) ?? took(OUT),
    lev = LEV.exec(left);
  // Their own money needs the leverage, and what is at risk the stop it is measured by.
  if (own ? !lev : !stop) return sentence;
  if (lev) left = left.replace(lev[0], ' ');
  const times = lev
      ? (lev.groups!['n']?.replace(',', '.') ?? TIMES[lev.groups!['w']!.toLowerCase().replace(/(?<=t|fach)e[mnr]?$/u, '')])
      : null,
    short = left.match(SHORT) !== null,
    long = left.match(LONG) !== null;
  if ((lev && !times) || short === long) return sentence;
  left = left.replace(SHORT, ' ').replace(LONG, ' ').replace(NAME, ' ');
  if (/\d|[%$]/.test(left) || !(left.match(/\p{L}+/gu) ?? []).every((x) => WORDS.test(x))) return sentence;
  const way = `${short ? 'short' : 'long'} ${names[0]!}`,
    aims = multiple ? `, target ${multiple}R` : aim ? `, target at ${aim}` : '';
  return own
    ? `${way} with ${sum} dollars of margin at ${times!}x${stop ? `, stop at ${stop}` : ''}${aims}`
    : `${way}${times ? ` at ${times}x` : ''}, risk $${sum}, stop at ${stop!}${aims}`;
}
