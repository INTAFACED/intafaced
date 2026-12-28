/**
 * Why somebody wants it is no part of the order: "because Gold runs at 20x, close it completely before I go to bed", "my friend won't stop talking about
 * Avalanche, so throw 50 dollars into it", "…, damit wieder mehr Ruhe drin ist". The reason goes, and what it alone names ("it") is put by its name. A
 * reason that says when, how much or on what terms is none, and stays.
 */
import { NAMES } from './cover-lists';

const w = (body: string): RegExp => new RegExp(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  names = (x: string): string[] => [...x.matchAll(new RegExp(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'giu'))].map((m) => m[0]),
  DEED =
    '(?:close|sell|buy|short|long|put|set|move|cut|add|take|trim|halve|reduce|raise|lower|drop|pull|cancel|open|go|get|throw|stick|book|flip|turn|swap|alert|ping|tighten|shut|exit|dump|scrap|remove|double|give|make|schließ|schliess|verkauf|kauf|setz|stell|leg|zieh|nimm|mach|streich|lösch|halbier|senk|heb|erhöh|dreh|tausch|geh|hol|pack|steck|gib|beend|eröffn|öffn|reduzier|storn|schieb|verschieb|investier|besorg)(?:e|en|ier|iere)?',
  /** Said before it: a cause, and then the deed. */
  CAUSE = new RegExp(
    `^(?:weil|da|because|since|as|now that|given that|nachdem|heading into|going into|before|bevor) (?!soon|long as|well)(?<why>[^,;:]{5,120})(?:, (?:so |also |dann |then |please |bitte |just |mal )*| so )(?<then>${DEED}(?!\\p{L}).+)$`,
    'iu',
  ),
  /** A remark, and then "so" and the deed. */
  SO = new RegExp(
    `^(?<why>[^,;:.!?$%\\d]{8,110}),? (?:so|also|deshalb|deswegen|therefore|darum) (?:please |bitte |just |mal |lets |let[’']s )*(?<then>${DEED}(?!\\p{L}).+)$`,
    'iu',
  ),
  /** Said behind it: what for. */
  FOR =
    /(?:,| )\s*(?:(?:so(?: that)?|damit|sodass) (?:i|my|ich|wieder|mein\p{L}*|we|things|it(?:[’']s| is)|there(?:[’']s| is)|es|die|der|das)(?!\p{L})(?<x>[^,;]{2,70})|(?:before|bevor|vor) (?:i |ich |dem |the )?(?:go(?:ing)? to )?(?:bed|sleep|schlafen(?:gehen)?|schlafen gehe|ins bett gehe|leave|fly|holiday|urlaub|weekend|wochenende))[\s.!]*$/iu,
  /** What makes it more than a reason. */
  TERMS = w(
    'if|when|once|unless|until|wenn|falls|sobald|bis|only|nur|except|außer|half|hälfte|halb|all|alles|stopp?|target|ziel|dollars?|bucks|prozent|percent|leverage to|hebel auf',
  ),
  ORDERS = new RegExp(`^(?:(?:please|bitte|ok|hey|just|so|i want to|i want|ich will|ich möchte) )*${DEED}(?!\\p{L})`, 'iu'),
  IT = /(?<!\p{L})(?:it|that one|that|them|es|ihn|sie|das ding|das teil|den|das)(?!\p{L})(?! \p{L}+(?:s|t)?(?:trade|coins?))/iu;

export function withoutReason(sentence: string): string {
  if (/\?\s*$/.test(sentence) || sentence.length > 320) return sentence;
  let said = sentence;
  const m = CAUSE.exec(said)?.groups ?? SO.exec(said)?.groups;
  if (m && !ORDERS.test(m['why']!)) {
    const why = names(m['why']!),
      then = m['then']!;
    if (names(then).length || !why.length) said = then;
    else if (new Set(why.map((x) => x.toLowerCase())).size === 1 && IT.test(then)) said = then.replace(IT, `my ${why[0]!} trade`);
  }
  const end = FOR.exec(said);
  if (end && !names(end[0]).length && !/\d/.test(end[0]) && !TERMS.test(end[0])) {
    const front = said.slice(0, end.index).trim();
    if (front.length >= 8) said = front;
  }
  return said;
}
