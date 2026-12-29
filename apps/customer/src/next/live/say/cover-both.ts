/**
 * The coins and the trade of one market in one breath: "Verkauf alles, was Bitcoin ist, die Wette und die Münzen", "sell half the coins and half the
 * trade", "close it all, coins and trades". And coins brought down to so many: "reduce my BTC coins to 0.002" sells the rest of them, and never 0.002.
 * Which ones they are stands in their account. Every word has to be one of those such a sentence needs; with any other it stays as it was.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';
import { parse, text, ZERO, type Mine } from './seen';
import { take } from './talk-words';
import type { Market } from '../../plug';

const w = (body: string, flags = 'iu'): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, flags),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  NAME = patterned(`(?<![\\p{L}\\d])(?!coins?(?!\\p{L}))${NAMES}(?![\\p{L}\\d])`, 'giu');
const COIN = w('coins?|münzen?|tokens?|spot(?:[- ]?(?:coins?|münzen|bestand))?|stash|coinbestand|münzbestand'),
  TRADE = w('\\p{L}*trades?|longs?|shorts?|positions?|positionen|bets?|\\p{L}*wetten?'),
  BOTH = w(
    'both|beide[sn]?|sowohl|as well|too|auch|samt|mitsamt|along with|together|zusammen|everything|all|it all|alles?|and|und|ob|whether|plus',
  ),
  HALF = w('half|halve|halving|50 ?%|(?:die |der )?hälfte|halbe[nrs]?|halbier(?:e|en)?', 'giu'),
  CLOSES = w(
    'sell|selling|close|closing|shut|dump|cash|exit|flatten|out|off|gone|away|liquidate|get rid|rid|halve|kill|unload|verkauf(?:e|en|t)?|schlie(?:ß|ss)(?:e|en|t)?|raus|weg|zu|dicht|mach(?:e|en)?|abstoßen|auflösen|lös(?:e|en)?|halbier(?:e|en)?|loswerden|los|beend(?:e|en)|glatt(?:stellen)?|platt',
  ),
  STAYS =
    /(?<!\p{L})(?:keep|leave|hold|bleib\p{L}*|behalt\p{L}*|lass\p{L}*|except|außer|ausser|but|aber|not|nicht|without|ohne|only|nur|just the|(?<!(?:whether|ob)[^.;!?]{0,40})(?:or|oder))(?!\p{L})/iu,
  WORD =
    /^(?:please|bitte|now|jetzt|sofort|mal|mir|me|my|mein(?:e[nmrs]?)?|the|die|der|das|de[nmr]|of|von|vom|in|an|on|auf|at|it|its|them|i|ich|we|want|will|möchte|need|brauche?|cash|geld|money|have|habe?|hab|got|own|besitze|was|what|whatever|ever(?:ything)?|thats?|that[’']?s|is|ist|are|sind|both|beide[sn]?|sowohl|as|well|too|auch|samt|mitsamt|along|with|mit|together|zusammen|all|alles?|ganze[nrs]?|komplett(?:e[nrs]?)?|whole|entire|completely|complete|full|and|und|ob|whether|or|oder|plus|then|dann|also|each|jeweils|so|ok|okay|hey|yo|things?|stuff|sachen|zeug|get|get rid|rid|do|to|be|can|kann|können|soll(?:en)?|should|go|get out|positionen?|real|actual|echte[nrs]?|my|open|offene[nrs]?|everything|down|up|einmal|gleich|right|away|immediately|together|for)$/iu;

const lines = (of: readonly string[]): string => of.join(', ').replace(/, (?=[^,]*$)/u, ' and ');

/** What is sold where so many are to be left. */
const DOWN_TO = patterned(
  `^(?:(?:please|bitte|hey|ok|now|jetzt|so)[, ]+)*(?:(?:reduce|bring|trim|cut|lower|shrink|take|get|scale|reduzier(?:e|en)?|verringer(?:e|n)?|verkleiner(?:e|n)?|senk(?:e|en)?|kürz(?:e|en)?|bring(?:e|en)?|fahr(?:e|en)?) )?(?:(?:my|the|mein(?:e[nmrs]?)?|die|den|das) )?(?<kind>(?:spot|real|actual|echte[nrs]?)[- ])?(?<x>${NAMES})(?<coins>[- ](?:coins?|münzen|spot|bestand|coinbestand|münzbestand|holdings?|stash))?(?: (?:back|down|runter|zurück))? (?:to|auf)(?: just| only| nur)? (?<n>\\d[\\d.,]*\\d|\\d)(?: (?:coins?|münzen|stück|\\p{L}{2,6}))?(?<v>(?: (?:reduzieren|verringern|verkleinern|senken|kürzen|runter|runterfahren|bringen|down|please|bitte|zurückfahren))*)[\\s.!]*$`,
  'iu',
);
/** "Von meinen acht Hype bitte nur zwei behalten", "keep only 2 of my 8 Hype coins": the others go. */
const KEEP_SO_MANY: readonly RegExp[] = [
  patterned(
    `^(?:(?:please|bitte|just|ich will|i want to|i[’']ll|let[’']s) )*(?:keep|hold|behalte?|lass) (?:only |just |nur |bitte )*(?<n>\\d[\\d.,]*) (?:of|von) (?:my|mein\\p{L}*) (?:(?<m>\\d[\\d.,]*) )?(?:spot |real )?(?<x>${NAMES})(?:[- ](?:coins?|münzen))?(?:,? (?:and |und )?(?:sell|dump|verkauf\\p{L}*) (?:the |den |die )?(?:rest|others?))?[\\s.!]*$`,
    'iu',
  ),
  patterned(
    `^(?:von|of) (?:my|mein\\p{L}*) (?:(?<m>\\d[\\d.,]*) )?(?<x>${NAMES})(?:[- ](?:coins?|münzen))?,? (?:(?:bitte|nur|only|just|please|will ich|möchte ich|i want to|noch|keep) )+(?<n>\\d[\\d.,]*)(?: (?:behalten|haben|halten|keep))?[\\s.!]*$`,
    'iu',
  ),
];
function keepSo(s: Mine, all: readonly Market[], sentence: string): string {
  const said = compileSpokenNumbers(sentence),
    g = KEEP_SO_MANY.map((one) => one.exec(said)?.groups).find((x) => x);
  if (!g || s.coinsUnread || !/(?<!\p{L})(?:keep|behalte?n?|hold|halten|haben|lass)(?!\p{L})/iu.test(said)) return sentence;
  const ids = new Set(take(`my ${g['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => baseOf(m.id)))),
    c = s.coins.find((k) => ids.has(baseOf(k.market))),
    of = (x: string): bigint => parse(x.replace(/[.,]$/, '').replace(',', '.'));
  // How many there are has to be how many they have, and a trade of so many is no coins.
  if (!c || (g['m'] && of(g['m']) !== c.amount) || (!g['m'] && s.pos.some((p) => ids.has(baseOf(p.market))))) return sentence;
  const left = of(g['n']!);
  return left > ZERO && left < c.amount ? `sell ${text(c.amount - left)} of my ${baseOf(c.market)} coins` : sentence;
}
function downTo(s: Mine, all: readonly Market[], sentence: string): string {
  const g = DOWN_TO.exec(compileSpokenNumbers(sentence))?.groups;
  if (!g || !(g['kind'] || g['coins']) || s.coinsUnread) return sentence;
  if (!w('reduc\\p{L}*|bring\\p{L}*|trim|cut|lower|shrink|scale|down|reduzier\\p{L}*|verringer\\p{L}*|verkleiner\\p{L}*|senk\\p{L}*|kürz\\p{L}*|fahr\\p{L}*|runter\\p{L}*|zurückfahren').test(sentence)) return sentence; // prettier-ignore
  const ids = new Set(take(`my ${g['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => baseOf(m.id)))),
    c = s.coins.find((k) => ids.has(baseOf(k.market)));
  if (!c) return sentence;
  const left = parse(g['n']!.replace(/,(?=\d{3}(?!\d))(?<=[1-9]\d{0,2},)/g, '').replace(',', '.'));
  return left > ZERO && left < c.amount ? `sell ${text(c.amount - left)} of my ${baseOf(c.market)} coins` : sentence;
}

export function together(s: Mine, all: readonly Market[], sentence: string): string {
  if (/\?\s*$/.test(sentence) || sentence.length > 200 || s.unread || s.coinsUnread) return sentence;
  const down = downTo(s, all, keepSo(s, all, sentence));
  if (down !== sentence) return down;
  if (!COIN.test(sentence) || !BOTH.test(sentence) || STAYS.test(sentence)) return sentence;
  const halves = [...sentence.matchAll(HALF)].length,
    named = [...new Set([...sentence.matchAll(NAME)].map((m) => m[0].toLowerCase()))],
    bare = sentence.replace(NAME, ' ').replace(HALF, ' ');
  if (named.length > 1 || (!CLOSES.test(bare) && !halves) || /[\d%$]/.test(bare)) return sentence;
  const ofAll = w('everything|alle|all|alles').test(sentence),
    trade = TRADE.test(bare);
  if (!(bare.match(/[\p{L}’']+/gu) ?? []).every((x) => WORD.test(x) || COIN.test(x) || TRADE.test(x) || CLOSES.test(x))) return sentence;
  const held = s.coins.filter((c) => c.amount > ZERO),
    ids = named.length ? new Set(take(`my ${named[0]!}`, all).coins.flatMap((c) => c.ms.map((m) => baseOf(m.id)))) : null,
    pos = s.pos.filter((p) => !ids || ids.has(baseOf(p.market))),
    coins = held.filter((c) => !ids || ids.has(baseOf(c.market)));
  // "Everything out, the coins too" is said of the trades as well; "sell all my coins" is not.
  if (!trade && !(ofAll && w('too|auch|as well|samt|mitsamt|along with|plus').test(sentence))) return sentence;
  if (!pos.length || !coins.length || pos.length > 6 || coins.length > 4) return sentence;
  // Without a name it is one trade and one coin, or all there is.
  if (!ids && (pos.length > 1 || coins.length > 1) && !ofAll) return sentence;
  // A word for one side, where the trade is the other way.
  if (w('longs?').test(bare) && pos.some((p) => p.dir !== 1)) return sentence;
  if (w('shorts?').test(bare) && pos.some((p) => p.dir !== -1)) return sentence;
  // Half of the one, and nothing said of the other.
  if (halves === 1 && !w('both|beide[sn]?|alles?|all|everything|each|jeweils').test(sentence)) {
    const at = sentence.search(HALF),
      first = Math.min(...[sentence.search(COIN), sentence.search(TRADE)].filter((x) => x >= 0));
    if (!(at < first)) return sentence;
  }
  const how = halves ? 'half' : 'all';
  if (pos.length > 1 && !halves) return lines(['close all my trades', ...coins.map((c) => `sell all of my ${baseOf(c.market)} coins`)]);
  if (pos.length > 1) return sentence;
  // In the order they were said in.
  const shut = `close ${halves ? 'half of ' : ''}my ${baseOf(pos[0]!.market)} trade`,
    sold = `sell ${how} of my ${coins.map((c) => baseOf(c.market)).join(` coins and ${how} of my `)} coins`,
    [c, t] = [bare.search(COIN), bare.search(TRADE)];
  return c >= 0 && t >= 0 && c < t ? `${sold} and ${shut}` : `${shut} and ${sold}`;
}
