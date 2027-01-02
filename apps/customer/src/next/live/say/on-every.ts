import { ALL_TO_ENTRY, asksAllToEntry } from '../../base/command/our-words.ts';

/**
 * "Put a 5% stop on all my trades", "5 percent stop loss on every open position", "stop on btc 5%": the same wish in another order of words. It goes on as
 * "stop on everything 5%" or "btc stop 5%", and whoever reads the words again is told so. Only where the whole line says that and nothing else: one word
 * more and it stays as it was typed.
 */
const FAR = String.raw`(\d+(?:\.\d+|,\d{1,2})?)\s*(?:%|percent|per\s+cent|prozent)`;
const ASK = String.raw`(?:please\s+)?(?:(?:put|set|place|add|give|use|setz\w*|leg\w*)\s+)?(?:(?:me|a|an|the|my|all|einen?|den|die|meinen?)\s+)*`;
const STOP = String.raw`(?:stops?|stopp?s?|stop[\s-]?loss(?:es)?|sls?)`;
const ON = String.raw`(?:on|for|to|under|behind|across|auf|bei|für|fuer)`;
const OPEN = String.raw`(?:(?:of|my|the|our|these|those|single|open|perp|meiner?|offenen?)\s+)*`;
const GROUP = String.raw`(everything|(?:all|both|each|every(?:\s+one)?)(?:\s+of\s+(?:them|these|those))?|alles|(?:all|both|each|every|alle)\s+${OPEN}(?:trades?|positions?|bets?|positionen)|${OPEN}(?:trades|positions)|(?:all\s+)?${OPEN}(longs?|shorts?)(?:\s+(?:trades?|positions?))?)`;
const AT = String.raw`(?:(?:at|to|of|with|bei|von)\s+)?`;
const AWAY = String.raw`(?:\s+(?:away|below|from\s+(?:here|now|the\s+price)|entfernt|darunter))?`;
const line = (...parts: string[]): RegExp => new RegExp(`^${parts.join('')}\\s*[.!]?$`, 'i');

const EVERY = [
  line(ASK, FAR, AWAY, String.raw`\s+`, STOP, String.raw`\s+`, ON, String.raw`\s+`, GROUP),
  line(ASK, STOP, String.raw`\s+(?:of\s+)?`, FAR, AWAY, String.raw`\s+`, ON, String.raw`\s+`, GROUP),
];
const THEN = line(ASK, STOP, String.raw`\s+(?:`, ON, String.raw`\s+)?`, GROUP, String.raw`\s+`, AT, FAR, AWAY);
const ONE = [
  line(ASK, FAR, AWAY, String.raw`\s+`, STOP, String.raw`\s+`, ON, String.raw`\s+(?:my\s+|the\s+)?([a-z][a-z0-9:]*)`),
  line(ASK, STOP, String.raw`\s+(?:of\s+)?`, FAR, AWAY, String.raw`\s+`, ON, String.raw`\s+(?:my\s+|the\s+)?([a-z][a-z0-9:]*)`),
];
const ONE_THEN = line(ASK, STOP, String.raw`\s+`, ON, String.raw`\s+(?:my\s+|the\s+)?([a-z][a-z0-9:]*)\s+`, AT, FAR, AWAY);

/** "Move the stop on btc and eth to entry": each of them to its own. */
const SOME_TO_ENTRY = line(
  String.raw`(?:please\s+)?(?:(?:move|put|set|bring|get|pull|take)\s+)?(?:(?:my|the|both)\s+)*`,
  STOP,
  String.raw`\s+(?:on|of|for)\s+(?:my\s+|the\s+)?([a-z][a-z0-9:]*(?:(?:\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+)(?:my\s+)?[a-z][a-z0-9:]*)+)\s+to\s+(?:entry|be|break[\s-]?even)`,
);
const BETWEEN = /\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+/i;

/** "2,5" is two and a half. */
const point = (far: string): string => far.replace(',', '.');
const every = (far: string, side: string | undefined): string => {
  const what = side && (/^short/i.test(side) ? 'all shorts' : 'all longs');
  return `stop on ${what || 'everything'} ${point(far)}%`;
};

/** `coin`: a word that names a market. `open`: how many trades there are, because "both" is two. The line itself where it says anything else. */
export function onEvery(typed: string, coin: (word: string) => boolean, open: number): string {
  const text = typed.trim();
  if (asksAllToEntry(text)) return ALL_TO_ENTRY;
  const some = SOME_TO_ENTRY.exec(text)?.[1]
    ?.split(BETWEEN)
    .map((word) => word.replace(/^my\s+/i, '').toLowerCase());
  if (some?.every(coin)) return `${some.join(' and ')} stop to entry`;
  // Said the short way already, or no stop in it at all: nothing to do, and that is nearly always so.
  if (!/\b(?:stop|sl)/i.test(text) || /^stop on (?:everything|all (?:longs|shorts)) \d+(?:\.\d+)?%$/i.test(text)) return typed;
  if (open !== 2 && /\bboth\b/i.test(text)) return typed;
  for (const one of EVERY) {
    const hit = one.exec(text);
    if (hit) return every(hit[1]!, hit[3]);
  }
  const then = THEN.exec(text);
  if (then) return every(then[3]!, then[2]);
  for (const one of ONE) {
    const hit = one.exec(text);
    if (hit && coin(hit[2]!.toLowerCase())) return `${hit[2]!.toLowerCase()} stop ${point(hit[1]!)}%`;
  }
  const single = ONE_THEN.exec(text);
  return single && coin(single[1]!.toLowerCase()) ? `${single[1]!.toLowerCase()} stop ${point(single[2]!)}%` : typed;
}
