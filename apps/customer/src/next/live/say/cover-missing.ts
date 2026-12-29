/**
 * What is left to ask where no reader found an order: the one thing that is missing, by the words that are there. "Tighten the stop" lacks the trade and
 * the price, "put three hundred on Tesla" the way. It prepares nothing and never guesses.
 */
import type { Market } from '../../plug';
import type { Heard } from '../../plug/heard';
import { wordsIn } from './cover';
import type { Sort } from './cover-words';
import { NAMES } from './cover-lists';
import { patterned } from './patterns';
import { type Mine } from './seen';
import { take } from './talk-words';

/** "Can you …", "könnten Sie …": asked, and still a wish. Any other question is for whoever answers questions. */
const WISH =
  /^\W*(?:(?:hey|hi|ok|okay|and|und|so|please|bitte|also|well)[, ]+)*(?:can|could|would|will|may|kann|kannst|könn\p{L}*|würd\p{L}*|magst|darf|(?:is|would) it (?:be )?possible|(?:ist|wäre) es (?:möglich|machbar))(?!\p{L})(?! (?:i|ich) (?:lose|make|earn|get|see|know|ask|verlier|verdien|wissen|sehen|fragen))/iu;
const ASKS =
  /^\W*(?:(?:hey|hi|ok|okay|and|und|so|also|well)[, ]+)*(?:how|what|which|where|when|why|who|is|are|am|do|does|did|have|has|wie\p{L}*|was|welche\p{L}*|wo|wann|warum|wer|ist|sind|bin|hab\p{L}*|gibt|should|soll|sollte)(?!\p{L})/iu;
const ABROAD = /(?<!\p{L})(?:in|paid in) (?:euros?|pounds|pfund|francs|franken)(?!\p{L})/iu;
/** What the box does besides trading. */
const ELSEWHERE =
  /(?<!\p{L})(?:send|sent|pay|schick\p{L}*|sende\p{L}*|überweis\p{L}*|bezahl\p{L}*|zahl\p{L}*|withdraw\p{L}*|deposit\p{L}*|auszahl\p{L}*|einzahl\p{L}*|abheb\p{L}*|borrow\p{L}*|lend|leih\p{L}*|transfer\p{L}*|account|konto|card|karte|wallet|bank|open|öffne|show|zeig\p{L}*|copy|kopier\p{L}*|chart)(?!\p{L})/iu;
/** Words of an order, but nothing meant now. */
const NOT_NOW =
  /(?<!\p{L})(?:not|don['’]?t|never|nicht|nie|kein\p{L}*|wait|warte|later|später|tomorrow|morgen|maybe|vielleicht|if|wenn|falls|when|ob|yesterday|gestern|was going to|wollte|had|hatte)(?!\p{L})/iu;

const MOVED = patterned(
    `^(?:please |bitte )?(?:move|shift|push|set|bring|put|verschieb(?:e)?|schieb(?:e)?|setz(?:e)?) (?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die |das )?(?<x>${NAMES}) (?:up |down |over |hoch |runter )?(?:to|auf) \\$?\\d[\\d.,]*$`,
    'iu',
  ),
  plain = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');
export function missing(s: Mine, all: readonly Market[], sentence: string): Heard | null {
  if (sentence.length > 300) return null;
  const asked = /\?\s*$/.test(sentence) || ASKS.test(sentence);
  if ((asked && !WISH.test(sentence)) || (ELSEWHERE.test(sentence) && !ABROAD.test(sentence) && !/sent me/i.test(sentence))) return null;
  // "Top it up": of which, and with how much.
  if (
    /^\W*(?:please |bitte )?(?:top (?:it|that|this) up|add (?:some )?more(?: to it)?|leg (?:mal |bitte )?(?:was |etwas )?nach|nachlegen)(?: please| bitte)?\W*$/iu.test(
      sentence,
    )
  )
    return { wants: [{ is: 'ask', words: 'Which trade, and how much?', next: [] }], sure: 2 };
  // "Five times is too much for me."
  if (
    /(?:\d+ ?x|fach|times|hebel|leverage)(?!\p{L}).{0,20}?(?:zu (?:viel|hoch|krass|heiß|heftig)|too (?:much|high|hot|rich))(?: \p{L}+){0,2}\W*$/iu.test(
      sentence,
    )
  )
    return {
      wants: [
        { is: 'ask', words: s.pos.length === 1 ? 'Which leverage instead?' : 'On which trade, and which leverage instead?', next: [] },
      ],
      sure: 2,
    };
  // "Move Tesla to 415": the order, the stop or the target of it?
  const to = MOVED.exec(sentence.trim())?.groups;
  if (to) {
    const ids = new Set(take(to['x']!, all).coins.flatMap((c) => c.ms.map((m) => plain(m.id)))),
      open = s.pos.some((p) => ids.has(plain(p.market))),
      waits = s.orders.filter((o) => ids.has(plain(o.market)));
    if (open || waits.length > 1)
      return {
        wants: [
          {
            is: 'ask',
            words: `${waits.length ? 'The order, the stop or the target' : 'The stop or the target'} of ${plain((s.pos.find((p) => ids.has(plain(p.market))) ?? waits[0]!).market)}?`,
            next: [],
          },
        ],
        sure: 2,
      };
  }
  const words = wordsIn(sentence, all);
  if (!Array.isArray(words) || words.filter((w) => w.sort !== 'end').length < 3) return null;
  const ask = (q: string): Heard => ({ wants: [{ is: 'ask', words: q, next: [] }], sure: 2 }),
    is = (...k: Sort[]): boolean => words.some((w) => k.includes(w.sort)),
    markets = [...new Map(words.flatMap((w) => (w.coin?.ms[0] ? [[w.coin.ms[0].base, w.coin] as const] : []))).keys()],
    figure = words.some((w) => w.fig),
    way = is('long', 'short', 'up', 'down'),
    goes = is('buy', 'do', 'add') || way,
    chosen = is('win', 'lose', 'oldest', 'newest', 'biggest', 'smallest', 'best', 'worst', 'toplever', 'lowlever', 'stock', 'crypto', 'goods', 'trade', 'trades'); // prettier-ignore
  // Money that isn't dollars: what it is worth isn't known here, and is never made up.
  if (words.some((w) => w.fig?.is === 'F') || (figure && ABROAD.test(sentence) && !words.some((w) => w.fig?.is === 'D')))
    return ask(markets.length || is('add') ? 'How much is that in dollars?' : 'Which market, and how much is that in dollars?');
  // More than one name, or a time and a condition: which part is the one that isn't understood can't be told.
  if (markets.length > 1) return null;
  const name = markets[0],
    held = !!name && s.pos.some((p) => p.market.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '') === name),
    where = name ? '' : 'On which trade';
  // "Long or short, I don't know yet."
  if (name && is('long', 'up') && is('short', 'down') && !is('close', 'flip', 'stop', 'target') && figure) return ask('Up or down?');
  if (NOT_NOW.test(sentence)) return null;
  if (is('cancel')) return name || figure ? null : s.orders.length ? ask('Which order?') : null;
  if (is('stop', 'target') && !figure) {
    const what = is('stop') ? 'stop' : 'target';
    return ask(name ? `Where should the ${what} of ${name} go?` : `${where}, and where should the ${what} go?`);
  }
  if (is('lever') && !figure) return ask(name ? `Which leverage for ${name}?` : `${where}, and which leverage?`);
  if (is('margin') && !name) return ask(figure ? 'To which trade?' : 'To which trade, and how much?');
  if (is('margin') && name && held && !figure) return ask(`How much margin for ${name}?`);
  const less =
    is('halve') ||
    /(?<!\p{L})(?:smaller|reduce|trim|lighter|kleiner|verkleiner\p{L}*|reduzier\p{L}*|safer|sicherer|less risk\p{L}*|weniger risiko)(?!\p{L})/iu.test(
      sentence,
    );
  if (less && !name && !figure) return ask(is('halve') ? 'Which one?' : 'Which trade, and how much of it?');
  if (less && name && !figure) return ask(`How much of ${name}?`);
  // "Do something about the losing one."
  if (
    !figure &&
    /(?<!\p{L})(?:something|etwas|was|irgendwas) (?:about|with|mit|bei|gegen|wegen|tun|machen|unternehmen)(?!\p{L})/iu.test(sentence) &&
    (name || chosen)
  )
    return ask(name ? `What should happen with ${name}?` : 'Which trade, and what should happen to it?');
  if (
    !name &&
    !figure &&
    /(?<!\p{L})(?:gewinne?n?|profits?|gains?)(?!\p{L})/iu.test(sentence) &&
    /(?<!\p{L})(?:take|bank|lock|nehm\p{L}*|nimm|mitnehmen|sicher\p{L}*|some|etwas|bisschen)(?!\p{L})/iu.test(sentence)
  )
    return ask('Which trade, and how much of it?');
  if (is('close', 'sell', 'out') && !name && (chosen || !figure)) return ask('Which one?');
  if (is('sell') && name && !figure && is('some')) return ask(`How much of ${name}?`);
  // "200 dollars into some AI stock."
  if (
    !name &&
    figure &&
    /(?<!\p{L})(?:irgend\p{L}*|some|any|eine?n?|a|an) (?:\p{L}+ ){0,2}(?:stock|share|aktie|coin|krypto|crypto|company|firma)(?!\p{L})/iu.test(
      sentence,
    )
  )
    return ask('Which market?');
  if (!name) return goes && figure && !chosen ? ask('Which market?') : null;
  if (is('close', 'sell', 'out', 'flip', 'alert')) return null;
  if (goes && !figure && !held) return ask(way || is('buy') ? `How much ${name}?` : 'Up or down, and how much?');
  if (goes && figure && !way && !is('buy', 'coin')) return ask('Up or down?');
  return null;
}
/** A question that only says it wasn't understood, or an order in dollars for money that isn't. */
export const lost = (h: Heard | null, sentence: string): boolean =>
  (!!h && ABROAD.test(sentence) && h.wants.some((w) => w.is === 'ask' && w.next.length > 0)) ||
  !h ||
  (!h.wants.length && !h.fact) ||
  (h.wants.length === 1 &&
    h.wants[0]!.is === 'ask' &&
    !h.wants[0]!.next.length &&
    /Say it once more, shorter\.$|^I don’t know “[^”]+” here\. Is this what you mean\?$/.test(h.wants[0]!.words));
