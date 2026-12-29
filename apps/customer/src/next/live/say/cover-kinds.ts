/**
 * The coins and the trade in one market, by somebody who has both: "my Ether coins stay, the leveraged part goes", "sell the trade, I mean the coins",
 * "both of it out, the bet and the coins". What stays and what goes is read off the words beside each, and any word that is none of that leaves the sentence
 * as it was.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import { NAMES } from './cover-lists';
import type { Mine } from './seen';
import { take } from './talk-words';

const baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  whole = (body: string): RegExp => patterned(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, 'giu');
type Mark = 'C' | 'T' | 'G' | 'S' | 'B' | 'X';
/** The longer ones first: each takes its words out of the sentence. */
const WORDS: readonly (readonly [Mark, RegExp])[] = [
  ['S', whole('(?:do not|don[’\']?t|never|nicht|not) (?:to )?(?:touch(?:ed)?|sell|close|anfassen|anrühren|berühren|verkaufen|schließen)|(?:fass|rühr)(?:e|t)? (?=(?:die|den|my|mein|the) ?(?:[\\p{L}]+ ){0,2}(?:nicht an))|nicht an')], // prettier-ignore
  ['C', whole('(?:that |which |the ones? )?(?:i|ich|die ich|die mir) (?:actually |really |wirklich |richtig |outright )*(?:paid for|bought outright|own(?: outright)?|gehören|besitze|gekauft habe?)|unleveraged|ungehebelte?[nrs]?|(?:spot |real |actual |echte[nrs]? )?(?:coins?|münzen?|tokens?|spot|holdings?|bestand)')], // prettier-ignore
  ['T', whole('(?:the |my |der |die |den |das )?(?:leveraged?|geared|gehebelte[nrs]?|borrowed) (?:part|bit|side|half|stuff|one|teil|kram|sache|trade|position|long|short|bet)|(?:leveraged |gehebelte[nrs]? )?(?:trades?|positions?|longs?|shorts?|bets?|wette[n]?|perps?|futures?|hebel\\p{L}*|leverage)')], // prettier-ignore
  ['S', whole('(?:i (?:am |will |want to |[’\']d like to |[’\']m )?)?(?:keep(?:ing)?|hold(?:ing)? on to|hang(?:ing)? on to)|leav(?:e|ing)|behalte?[nt]?|(?:can |may |should |shall |kann |darf |soll |will )?(?:stays?(?: put)?|remains?|carry on|carries on|go on|keep running|bleiben|bleibt|weiterlaufen|weiter laufen|laufen(?: lassen)?)|alone|untouched|unberührt|in ruhe|liegen(?: ?lassen)?|lass(?:e|en|t)?|as (?:it is|they are)|where (?:it is|they are)|running|open')], // prettier-ignore
  ['G', whole('(?:is|are|ist|sind) what i want (?:sold|closed|gone|out)|(?:has|have|needs?|ought|got) to (?:go|be (?:closed|sold|shut))|(?:can|may|should|must|kann|soll|muss|darf) (?:go|leave|weg|raus|be (?:sold|closed|shut|turned into (?:dollars|cash|money))|zu|verkauft werden|geschlossen werden)|close[sd]?|closing|shut|sell(?:ing)?|sold|dump(?:ed)?|exit|get rid of|kill|flatten|liquidate|ditch|out|gone|goes|off|(?:turned )?into (?:dollars|cash|money)|kommt (?:weg|raus)|weg(?:damit)?|raus|zu(?:machen)?|dicht(?:machen)?|schließ(?:e|en)?|schliess(?:e|en)?|verkauf(?:e|en|t)?|beend(?:e|en|et)?|loswerden|auflösen|abstoßen')], // prettier-ignore
  ['B', whole('both|beides?|beiden')],
];
const FILL = whole(
  'the|my|a|an|of|it|its|that|this|on|in|for|from|and|but|while|though|just|only|please|now|today|i|want|would|like|to|me|is|are|be|will|die|der|das|den|dem|des|mein(?:e[nmrs]?)?|ein(?:e[nmrs]?)?|von|vom|am|bei|beim|im|und|aber|doch|nur|bitte|jetzt|heute|mal|ich|möchte|will|mach(?:e|en)?|ist|sind|part|teil|side|stuff|completely|komplett|ganz|again|ok|okay|yes|ja|so|then|dann|auch|too|all|alles?',
);
/** "Sell the SOL trade, I mean the coins, not the trade": what was said last. */
const I_MEAN = patterned(
  `^(?<v>[^,;.!?–—\\d]{3,60}?)(?:,| ?[–—]|\\.| -)? (?:(?:no|nee|nein|sorry|wait|actually|quatsch|ach|i mean|i meant|ich meine|ich meinte|meine|rather|or rather|oder besser|besser gesagt)[, ]+)+(?:(?:sell|close|verkauf(?:e|en)?|schließ(?:e|en)?) )?(?:the |my |die |den |meine[n]? )?(?:${NAMES}[- ])?(?<k>coins?|münzen|spot|trade|position|long|short|bet|wette)(?:,? (?:and )?(?:not|nicht) (?:the |my |die |den |meine[n]? )?(?:${NAMES}[- ])?(?:coins?|münzen|spot|trade|position|long|short|bet|wette))?(?:,? (?:that[’\\x27]?s what i mean|sorry|please|bitte|verkaufen|schließen|zu))*[\\s.!]*$`,
  'iu',
);

export function kinds2(s: Mine, all: readonly Market[], sentence: string): string {
  if (s.unread || s.coinsUnread || sentence.length > 160 || /\d|\?\s*$|%/.test(sentence)) return sentence;
  const names = [
      ...sentence.matchAll(patterned(`(?<![\\p{L}\\d])(?!(?:coins?|tokens?|spot)(?!\\p{L}))${NAMES}(?![\\p{L}\\d])`, 'giu')),
    ].map((m) => m[0]),
    named = new Set(names.flatMap((x) => take(`my ${x}`, all).coins.flatMap((c) => c.ms.map((m) => baseOf(m.id))))),
    both = s.pos.filter((p) => s.coins.some((c) => baseOf(c.market) === baseOf(p.market))),
    theirs = names.length ? both.filter((p) => named.has(baseOf(p.market))) : both;
  if (theirs.length !== 1 || (names.length && s.pos.concat(s.coins as never).some((x) => named.has(baseOf(x.market)) && baseOf(x.market) !== baseOf(theirs[0]!.market)))) return sentence; // prettier-ignore
  const p = theirs[0]!,
    trade = `close my ${baseOf(p.market)} trade`,
    coins = `sell all of my ${baseOf(p.market)} coins`,
    wrong = (p.dir === 1 ? whole('shorts?') : whole('longs?')).test(sentence);
  if (wrong) return sentence;
  const meant = I_MEAN.exec(sentence)?.groups;
  if (meant && strip(meant['v']!, names).marks.includes('G')) {
    const left = strip(meant['v']!, names).rest;
    if (!/\p{L}/u.test(left)) return /^(?:coin|münz|spot)/iu.test(meant['k']!) ? coins : trade;
  }
  const { marks, rest } = strip(sentence, names);
  if (/\p{L}/u.test(rest)) return sentence;
  const kinds = marks.filter((x) => x === 'C' || x === 'T').filter((x, i, a) => x !== a[i - 1]),
    verbs = marks.filter((x) => x === 'G' || x === 'S').filter((x, i, a) => x !== a[i - 1]);
  if (kinds.length !== 2) return sentence;
  if (verbs.length === 1) return verbs[0] === 'G' && marks.includes('B') ? `${trade} and ${coins}` : sentence;
  if (verbs.length !== 2) return sentence;
  return kinds[verbs.indexOf('G')] === 'C' ? coins : trade;
}
function strip(sentence: string, names: readonly string[]): { marks: Mark[]; rest: string } {
  const at: { i: number; k: Mark }[] = [];
  let left = names.reduce((x, n) => x.replace(n, ''), sentence).replace(/ {2,}/g, ' ');
  for (const [k, x] of WORDS)
    left = left.replace(x, (...a) => {
      const all = a[0] as string,
        i = a.find((y, n) => n > 0 && typeof y === 'number') as number;
      at.push({ i, k });
      return '·'.repeat(all.length);
    });
  return { marks: at.sort((x, y) => x.i - y.i).map((x) => x.k), rest: left.replace(/·+/g, ' ').replace(FILL, ' ') };
}
