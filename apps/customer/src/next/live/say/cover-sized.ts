/**
 * A trade that is to be so many dollars big: "bring Nvidia down to 500 dollars", "make it a 1,000 dollar position". What has to go or come is the
 * difference to what it is worth now, never the figure that was said.
 */
import type { Market } from '../../plug';
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';
import { mul, parse, round, text, ZERO, type Look, type Mine } from './seen';
import { take } from './talk-words';

const MY = '(?:my |the |mein(?:e[nmrs]?)? |den |die |das |dem )?',
  X = `(?<x>${NAMES})`,
  KIND = "(?<k>[- ](?:trade|position|long|short|bet|wette|perp|future))?(?:[’']?s size| size|[- ]größe)?",
  N = '\\$ ?(?<a>\\d[\\d.,]*\\d|\\d)|(?<b>\\d[\\d.,]*\\d|\\d) ?(?:\\$|dollars?|bucks|usd)',
  ONLY = '(?:(?:just|only|about|around|a total of|nur(?: noch)?|noch|etwa|rund|insgesamt|genau|exactly|ungefähr) )*',
  FRONT =
    '^(?:(?:please|bitte|hey|ok|okay|now|jetzt|so|just|kannst du|can you|could you|let[’\\x27]?s|i want to|i[’\\x27]?d like to|ich will|ich möchte) )*',
  BACK = '(?:,? (?:please|bitte|now|jetzt|in total|total|overall|insgesamt|gesamt|in size|big|groß|worth|wert))*[\\s.!]*$',
  VERB =
    '(?:reduce|bring|trim|cut|lower|shrink|take|get|scale|size|make|raise|increase|grow|build|reduzier(?:e|en)?|verringer(?:e|n)?|verkleiner(?:e|n)?|senk(?:e|en)?|kürz(?:e|en)?|bring(?:e|en)?|fahr(?:e|en)?|erhöh(?:e|en)?|vergrößer(?:e|n)?|stock(?:e|en)?|mach(?:e|en)?)',
  AFTER =
    '(?:reduzieren|verringern|verkleinern|senken|kürzen|bringen|runterfahren|zurückfahren|runter|hoch|herunter|rauf|erhöhen|vergrößern|aufstocken|runterbringen|hochfahren|ausbauen|abbauen|eindampfen|stutzen|trimmen)',
  TO: readonly RegExp[] = [
    `${FRONT}${VERB} ${MY}${X}${KIND} (?:back |down |up |runter |hoch |zurück )?(?:to|auf) ${ONLY}(?:${N})(?: ${AFTER})?${BACK}`,
    `${FRONT}${MY}${X}${KIND} (?:back |down |up |bitte |wieder )*(?:to|auf) ${ONLY}(?:${N}) ${AFTER}${BACK}`,
    `${FRONT}(?:make|turn) ${MY}${X}${KIND} (?:into )?an? (?:${N})[- ](?:position|trade|long|short|bet)${BACK}`,
    `${FRONT}(?:i want )?${MY}${X}${KIND} (?:to be|should be|has to be|soll) ${ONLY}(?:${N}|worth ${ONLY}(?:${N.replace('<a>', '<a2>').replace('<b>', '<b2>')}|(?<c>\\d[\\d.,]*\\d)))(?: (?:groß|wert|big|worth))*(?: sein)?${BACK}`,
  ].map((one) => new RegExp(one, 'iu'));

/** "Buy Tesla back at 370": out of the short they have, and with none it is bought. */
const BACK_AGAIN: readonly RegExp[] = [
  `${FRONT}buy (?:back ${MY}(?:(?<n>\\d[\\d.,]*|half|all)(?: of)? (?:of )?(?:my |the )?)?${X}|${MY}(?:(?<n2>\\d[\\d.,]*|half|all)(?: of)? (?:of )?(?:my |the )?)?${X.replace('<x>', '<x2>')} back)(?<c> (?:coins?|short|trade|position))?(?<e>(?: (?:at|for|if|when) .*)?)${BACK}`,
  `${FRONT}kauf(?:e)? ${MY}(?:(?<n>\\d[\\d.,]*|hälfte)(?: von| der)? )?${X}(?<c> (?:coins?|münzen|short|trade|position))? (?:zurück|wieder)(?<e>(?: (?:bei|für|wenn) .*)?)${BACK}`,
].map((one) => new RegExp(one, 'iu'));
export function boughtBack(s: Mine, all: readonly Market[], sentence: string): string {
  if (sentence.length > 120 || s.unread) return sentence;
  const g = BACK_AGAIN.map((one) => one.exec(sentence)?.groups).find((x) => x);
  if (!g) return sentence;
  const base = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    x = (g['x'] ?? g['x2'])!,
    n = (g['n'] ?? g['n2'] ?? '').trim(),
    ids = new Set(take(`my ${x}`, all).coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    p = s.pos.find((one) => ids.has(base(one.market))),
    coin = /coin|münze/iu.test(g['c'] ?? '');
  if (p?.dir === -1 && !coin)
    return `close ${/^\d/.test(n) ? `${n} of ` : /half|hälfte/iu.test(n) ? 'half of ' : ''}my ${x} short${g['e'] ?? ''}`;
  return /^(?:half|hälfte|all)$/iu.test(n) ? sentence : `buy ${n ? `${n} ` : ''}${x}${n || coin ? ' coins' : ''}${g['e'] ?? ''}`;
}

export function sized(s: Mine, look: Look, all: readonly Market[], sentence: string): string {
  if (sentence.length > 140 || s.unread || !s.pos.length) return sentence;
  const said = compileSpokenNumbers(sentence),
    g = TO.map((one) => one.exec(said)?.groups).find((x) => x);
  if (!g) return sentence;
  const base = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    ids = new Set(take(`my ${g['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    p = s.pos.find((one) => ids.has(base(one.market))),
    mark = p && look.mark(p.market),
    is = (g['k'] ?? '').trim().replace('-', '').toLowerCase();
  // The coins of the same name may be meant, or a trade that goes the other way.
  if (!p || !mark || (!is && (s.coinsUnread || s.coins.some((c) => ids.has(base(c.market)))))) return sentence;
  if ((is === 'long' && p.dir !== 1) || (is === 'short' && p.dir !== -1)) return sentence;
  const wanted = parse((g['a'] ?? g['b'] ?? g['a2'] ?? g['b2'] ?? g['c'])!.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.')),
    // To the cent, to the nearest: the price moves on by more than that before anybody has pressed.
    worth = round(mul(p.size, mark), 2),
    name = `my ${base(p.market)} trade`;
  if (wanted === worth || wanted <= ZERO) return sentence;
  return wanted < worth ? `close ${text(worth - wanted)} dollars of ${name}` : `add ${text(wanted - worth)} dollars to ${name}`;
}
