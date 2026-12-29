/**
 * What their own account has to say before it is an order: "double my Link coins" is as many again, "50 more on every long" is one order for each of them,
 * and "Solana, out at 55" is a price where 55 of them would be more than there are.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';
import { parse, text, ZERO, type Look, type Mine, type Pos } from './seen';
import { take } from './talk-words';

const X = `(?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die |das )?(?<x>${NAMES})`,
  FRONT = '^(?:(?:please|bitte|hey|ok|okay|now|jetzt|so|just) )*',
  BACK = '(?:,? (?:please|bitte|now|jetzt))*[\\s.!]*$',
  COINS = '(?<c>[- ](?:coins?|münzen|stack|bag|bestand|holdings?))?(?<k>[- ](?:trade|position|long|short|bet|wette))?',
  TIMES = '(?<t>double|triple|quadruple|verdoppel\\p{L}*|verdopple|verdreifach\\p{L}*|vervierfach\\p{L}*)',
  FACTOR: readonly (readonly [RegExp, bigint])[] = [
    [/^(?:double|verdop)/iu, 1n],
    [/^(?:triple|verdrei)/iu, 2n],
    [/^(?:quad|vervier)/iu, 3n],
  ],
  N = '(?:\\$ ?)?(?<n>\\d[\\d.,]*\\d|\\d)(?: ?(?:\\$|dollars?|bucks|usd))?',
  GROUP =
    '(?<g>winners?|winning (?:trades?|positions?|ones?)|gewinner\\p{L}*|losers?|losing (?:trades?|positions?|ones?)|verlierer\\p{L}*|longs?|shorts?|trades?|positions?|positionen|open trades?|of them)';
const re = (body: string): RegExp => patterned(body, 'iu');
const MULTIPLY = [re(`${FRONT}${TIMES} ${X}${COINS}${BACK}`), re(`${FRONT}${X}${COINS} ${TIMES.replace('double', 'doubled?')}${BACK}`)],
  EACH = [
    re(
      `${FRONT}(?:add|put|pack(?:e)?|leg(?:e)?|steck(?:e)?) ${N}(?: more| mehr| extra)? (?:to|into|on|onto|auf|in|zu) (?:each|every|all|jede[nrs]?|alle)(?: (?:one|of))?(?: (?:my|the|meine[rn]?|die|der))? ${GROUP}(?: (?:drauf|dazu|rein))?${BACK}`,
    ),
    re(`${FRONT}(?:add|put) (?:more )?(?:to|into|on) (?:all )?(?:my|the) ${GROUP},? ${N} (?:each|every|apiece|per trade)${BACK}`),
    re(
      `${FRONT}${N} (?:more|mehr|extra|dazu|drauf) (?:to|into|on|onto|in|auf|for|für) (?:each|every|jede[nrs]?|alle)(?: (?:of|one))?(?: (?:my|the|meine[rn]?|die|der))? ${GROUP}${BACK}`,
    ),
  ],
  OUT_AT = [
    re(
      `${FRONT}${X}(?<k>[- ](?:trade|position|long|short))?[:,]? (?:exit|out|get out|sell|close|raus|zu|verkaufen|schließen|aussteigen)(?: (?:at|bei|auf))? ${N}${BACK}`,
    ),
    re(
      `${FRONT}${X}(?<k>[- ](?:trade|position|long|short))?[:,]? (?:(?:at|bei|auf) )?${N} (?:exit|out|raus|zu|verkaufen|schließen|aussteigen)${BACK}`,
    ),
  ],
  HALVES = re(
    `${FRONT}(?:sell|verkauf(?:e)?) ${X}(?<c>[- ](?:coins?|münzen))? (?:in (?:two )?(?:halves|parts)|half and half|halb und halb|in zwei (?:hälften|teilen)),? (?:at|bei|zu) (?<a>[\\d.,]*\\d) (?:and|und|&|,) (?:at |bei )?(?<b>[\\d.,]*\\d)${BACK}`,
  );
const STOPS_TO_ENTRY = re(
  `${FRONT}(?:(?:move|set|put|bring|pull|take|zieh(?:e)?|setz(?:e)?|schieb(?:e)?) )?(?:all|alle)(?: of)?(?: (?:my|the|meine|die))? stopp?s (?:(?:up|down|over|nach) )?(?:to|at|auf|zum) (?:the |my |den |dem )?(?:entr(?:y|ies)|break[- ]?even|einst(?:and|ieg)|entry prices?)(?: (?:ziehen|setzen|schieben|nachziehen))?${BACK}`,
);
/** "Double the Bitcoin order", "make the XRP order half": as many as wait there, times that. */
const ORDER_TIMES = [
  re(
    `${FRONT}(?:(?<t>double|halve|verdoppel\\p{L}*|verdopple|halbier\\p{L}*) ${X}(?: (?:buy|sell|limit))?[- ](?:order|auftrag)|(?:make|cut|mach(?:e)?) ${X.replace('<x>', '<x2>')}(?: (?:buy|sell|limit))?[- ](?:order|auftrag) (?:(?:to|in|by|auf) )?(?<t2>half|double|doppelt|twice)(?: (?:as|so) (?:big|large|groß)| the size| the amount| its size| of it)?)${BACK}`,
  ),
  re(`${FRONT}${X}(?: (?:buy|sell|limit))?[- ](?:order|auftrag) (?<t>double|halve|verdoppeln|halbieren)${BACK}`),
  re(
    `${FRONT}(?<t>double|halve|verdoppel\\p{L}*|verdopple|halbier\\p{L}*) (?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die )?(?:(?:waiting|open|wartenden?|offenen?) )?(?:(?:buy|sell|limit)[- ]?)?(?:(?:ver)?kaufs?-?)?(?:order|auftrag|bid) (?:for|on|in|bei|für|auf|zu) ${X}${BACK}`,
  ),
];
const baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  figure = (x: string): bigint => parse(/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(x) ? x.replace(/,/g, '') : x.replace(',', '.')),
  side = (p: Pos): string => (p.dir === 1 ? 'long' : 'short'),
  joined = (lines: readonly string[]): string => lines.join(' and ');

export function brought(s: Mine, look: Look, all: readonly Market[], sentence: string): string {
  if (sentence.length > 100 || s.unread) return sentence;
  const said = compileSpokenNumbers(sentence),
    find = (of: readonly RegExp[]) => of.map((one) => one.exec(said)?.groups).find((g) => g),
    ids = (x: string): Set<string> => new Set(take(`my ${x}`, all).coins.flatMap((c) => c.ms.map((m) => baseOf(m.id)))),
    of = (x: string) => {
      const those = ids(x);
      return {
        p: s.pos.find((one) => those.has(baseOf(one.market))),
        c: s.coinsUnread ? undefined : s.coins.find((one) => those.has(baseOf(one.market)) && one.amount > ZERO),
      };
    };
  // "All stops to entry": the ones there are, and no new one on the others.
  const stopped = s.pos.filter((p) => p.stop);
  if (STOPS_TO_ENTRY.test(sentence) && stopped.length && stopped.length < s.pos.length)
    return joined(stopped.map((p) => `move the stop of my ${baseOf(p.market)} ${side(p)} to entry`));
  const waits = s.ordersUnread ? undefined : find(ORDER_TIMES);
  if (waits) {
    const those = ids((waits['x'] ?? waits['x2'])!),
      mine = s.orders.filter((o) => those.has(baseOf(o.market)) && o.size),
      n = mine.length === 1 ? parse(mine[0]!.size!) : null;
    return n
      ? `change the ${baseOf(mine[0]!.market)} order to ${text(/^(?:hal)/iu.test((waits['t'] ?? waits['t2'])!) ? n / 2n : n * 2n)}`
      : sentence;
  }
  const more = find(MULTIPLY);
  if (more) {
    const { p, c } = of(more['x']!),
      n = FACTOR.find(([is]) => is.test(more['t']!))?.[1],
      kind = (more['k'] ?? '').trim().replace('-', '').toLowerCase();
    if (!n || s.coinsUnread) return sentence;
    // Both of the same name: then it is asked which.
    if (c && !kind && (!p || more['c'])) return `buy ${text(c.amount * n)} units of ${baseOf(c.market)} spot`;
    if (p && !more['c'] && (kind || !c) && !(/^(?:long|short)$/.test(kind) && kind !== side(p)))
      return `${side(p)} ${text(p.size * n)} units of ${baseOf(p.market)}`;
    return sentence;
  }
  const each = find(EACH);
  if (each) {
    const g = each['g']!.toLowerCase(),
      known = s.pos.every((p) => p.profit !== undefined),
      those = /^(?:win|gewinn)/.test(g)
        ? known && s.pos.filter((p) => p.profit! > ZERO)
        : /^(?:los|verlier)/.test(g)
          ? known && s.pos.filter((p) => p.profit! < ZERO)
          : g.startsWith('long')
            ? s.pos.filter((p) => p.dir === 1)
            : g.startsWith('short')
              ? s.pos.filter((p) => p.dir === -1)
              : s.pos;
    return those && those.length && those.length <= 6 && figure(each['n']!) > ZERO
      ? joined(those.map((p) => `add ${text(figure(each['n']!))} dollars to my ${baseOf(p.market)} ${side(p)}`))
      : sentence;
  }
  const out = find(OUT_AT);
  if (out) {
    const { p, c } = of(out['x']!),
      n = figure(out['n']!),
      one = p ?? c,
      mark = one && look.mark(one.market),
      has = p ? p.size : c?.amount;
    // More than they have, and near the price there is: that is where it goes.
    return one && (!p || !c) && mark && has !== undefined && n > has && n * 2n > mark && n < mark * 2n
      ? `close my ${baseOf(one.market)} ${p ? side(p) : 'coins'} at ${text(n)}`
      : sentence;
  }
  const halves = HALVES.exec(said)?.groups;
  if (halves) {
    const { p, c } = of(halves['x']!),
      what = c && (!p || halves['c']) ? `${baseOf(c.market)} coins` : p && !c ? `${baseOf(p.market)} ${side(p)}` : null;
    return what
      ? `sell half of my ${what} at ${text(figure(halves['a']!))} and sell half of my ${what} at ${text(figure(halves['b']!))}`
      : sentence;
  }
  return sentence;
}
