/**
 * Several of theirs by what they have in common, where their account says which: "all my coins but LINK", "the two orders that have nothing to do with
 * Bitcoin", "scrap my buy orders", "turn everything that is short". And the one of two that a figure tells apart: "the 0.6 Ether" of somebody with 0.6 of the
 * coins and 1.2 in the trade. Each is put by its name into plain words; where a word has no place in them, the sentence stays as it was.
 */
import { patterned } from './patterns';
import { kinds2 } from './cover-kinds';
import { NAMES } from './cover-lists';
import { ends } from './cover-bounds';
import { pickedCoins, pickedKind, pickedOrders } from './cover-pick';
import { together } from './cover-both';
import { which } from './cover-which';
import { apart, whose } from './cover-which-of';
import { parse, type Mine } from './seen';
import { take } from './talk-words';
import type { Market } from '../../plug';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  words = (left: string): readonly string[] => left.match(/[\p{L}\d$%]+/gu) ?? [],
  NAME = patterned(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'giu');
const joined = (lines: readonly string[]): string => lines.join(', ').replace(/, (?=[^,]*$)/u, ' and ');
const bases = (said: string, all: readonly Market[]): Set<string> =>
  new Set([...said.matchAll(NAME)].flatMap((m) => take(`my ${m[0]}`, all).coins.flatMap((c) => c.ms.map((x) => baseOf(x.id)))));

/** "Except", "but keep", "nothing to do with": the ones named after it are not meant. */
const NOT_THESE =
  /(?:,? ?(?:(?:and |but |und |aber )?(?:not|except(?: for)?|apart from|other than|excluding|außer|ausser|bis auf|ohne|nur nicht|keep|leave|behalte?|lass(?:e)?)|(?:that|which|die) (?:(?:have|has|had) )?(?:nothing|nichts) (?:to do with|mit)|(?:that|which) (?:aren[’']?t|are not)(?: about| for| on| in)?|die nicht|aber|but)) (?<x>(?:(?:my|the|mein\p{L}*|die|den|in|for|on|auf|für) )*[^.,;!?]*?)(?: (?:zu tun haben|behalten|behalt(?:e)? ich|bleib(?:t|en)|sind|stehen|alone|nicht|liegen|lassen))*[\s.!]*$/iu;

const SOME_COINS =
    /(?<!\p{L})(?:(?<h>half|die hälfte) (?:of |von )?)?(?:all|every|each|alle|alles an|sämtliche|jede[nr]?|meine ganzen|my entire)(?: (?:of|meine[rn]?|my|the|der|die|of my))* ?(?:spot |real |echten? )?(?:coins?|münzen)(?: (?:i|that i|die ich) (?:own|hold|have|habe|besitze|halte))?(?!\p{L})/iu,
  SELLS = /(?<!\p{L})(?:sell|sold|dump|liquidate|cash (?:in|out)|get rid of|verkauf\p{L}*|raus|weg|los|abstoßen)(?!\p{L})/giu,
  AROUND =
    /^(?:please|bitte|mal|now|jetzt|just|mir|and|und|ok|okay|sofort|alle|all|komplett|completely|everything|of|the|my|half|die|hälfte|von|to|nur|only)$/iu;
function coins(s: Mine, all: readonly Market[], sentence: string): string {
  const m = SOME_COINS.exec(sentence);
  if (!m || s.unread || s.coinsUnread || s.coins.length < 2 || !sentence.match(SELLS) || /\?\s*$/.test(sentence)) return sentence;
  const out = NOT_THESE.exec(sentence.slice(m.index + m[0].length)),
    after = sentence.slice(m.index + m[0].length),
    rest = `${sentence.slice(0, m.index)} ${out ? after.slice(0, out.index) : after}`.replace(SELLS, ' '),
    not = out ? bases(out.groups!['x']!, all) : new Set<string>();
  if (out && !not.size) return sentence;
  if (
    out &&
    words(out.groups!['x']!.replace(NAME, ' ')).some((x) => !/^(?:my|the|mein\p{L}*|die|den|and|und|coins?|münzen|all|alle)$/iu.test(x))
  )
    return sentence;
  if (!words(rest).every((x) => AROUND.test(x))) return sentence;
  const go = s.coins.filter((c) => !not.has(baseOf(c.market)));
  return go.length && go.length <= 5
    ? joined(go.map((c) => `sell ${m.groups!['h'] ? 'half' : 'all'} of my ${baseOf(c.market)} coins`))
    : sentence;
}

const DROPS =
    /(?<!\p{L})(?:cancel|scrap|kill|delete|remove|pull|bin|drop|clear|scrub|lösch\p{L}*|streich\p{L}*|stornier\p{L}*|nimm|raus|weg|zurück)(?!\p{L})/giu,
  ORDERS =
    /(?<!\p{L})(?<n>two|both|beiden?|zwei|three|drei|\d )? ?(?:waiting |open |offenen? |wartenden? |pending )?(?<side>(?:buy|buying|kauf|sell|selling|verkaufs?)[- ]?)?(?:limit[- ]?)?(?:orders?|aufträge|auftrag|bids?|käufe|verkäufe)(?!\p{L})/iu;
function orders(s: Mine, all: readonly Market[], sentence: string): string {
  const m = ORDERS.exec(sentence);
  if (!m || s.ordersUnread || s.orders.length < 2 || !sentence.match(DROPS) || /\?\s*$/.test(sentence)) return sentence;
  const cut = sentence
      .replace(
        /(?:,|;)? ?(?:and |und |but |aber )?(?:(?:leave|keep|lass(?:e|t)?) )?(?:the |my |die |meine )?(?:buys?|sells?|käufe|verkäufe|others?|anderen?|rest)(?: (?:order|orders))? ?(?:lass(?:e|t)?|bleib(?:t|en)|stays?|stehen|alone|as (?:they are|is)|open|stand)+(?: (?:stehen|alone|standing|open))?(?=[\s.!]*$)/iu,
        '',
      )
      .trim(),
    from = ORDERS.exec(cut);
  if (!from) return sentence;
  const after = cut.slice(from.index + from[0].length),
    out = NOT_THESE.exec(after),
    not = out ? bases(out.groups!['x']!, all) : new Set<string>(),
    side = /verkauf|verkäuf|sell/iu.test(from[0]) ? 'sell' : /kauf|käuf|buy|bid/iu.test(from[0]) ? 'buy' : null,
    many = /orders|aufträge|bids|käufe|(?<!\p{L})(?:both|beide\p{L}*|two|zwei|three|drei)(?!\p{L})/iu.test(cut);
  // Only what a side or an exception says is worked out here: "cancel all" has its own words.
  if ((!side && !not.size) || (out && !not.size)) return sentence;
  const rest = `${cut.slice(0, from.index)} ${out ? after.slice(0, out.index) : after}`.replace(DROPS, ' ');
  if (
    !words(rest).every((x) =>
      /^(?:please|bitte|mal|my|the|die|den|meine[nr]?|all|alle|both|beiden?|now|jetzt|just|only|nur|of|every|each|jede|of|und|and|off|out|one)$/iu.test(
        x,
      ),
    )
  )
    return sentence;
  if (s.orders.some((o) => side && !o.side)) return sentence;
  const go = s.orders.filter((o) => (!side || o.side === side) && !not.has(baseOf(o.market))),
    count = from.groups!['n']?.trim().toLowerCase(),
    n = count ? ({ two: 2, both: 2, beide: 2, beiden: 2, zwei: 2, three: 3, drei: 3 }[count] ?? Number(count)) : undefined;
  if (!go.length || (n !== undefined && n !== go.length) || (!many && go.length !== 1)) return sentence;
  // Two in one market can't be told apart by its name.
  if (
    new Set(go.map((o) => o.market)).size !== go.length ||
    go.some((o) => s.orders.some((x) => x !== o && baseOf(x.market) === baseOf(o.market)))
  )
    return sentence;
  return joined(go.map((o) => `cancel my ${baseOf(o.market)} order`));
}

/** "Alles, was short ist, drehen", "flip all my shorts". */
const TURN = /(?<!\p{L})(?:flip|reverse|turn|dreh(?:e|en)?|umdreh(?:e|en)?|um|around|round)(?!\p{L})/giu;
function turns(s: Mine, sentence: string): string {
  if (!/(?<!\p{L})(?:flip|reverse|turn|dreh(?:e|en)?|umdreh(?:e|en)?)(?!\p{L})/iu.test(sentence) || s.unread || /\?\s*$/.test(sentence))
    return sentence;
  const m =
    /(?<!\p{L})(?:all(?:es)?|everything|every|alle)(?:,? (?:my|meine|the|of|was|that|which|that[’']?s|trade))* (?<k>long|short)s?(?: (?:ist|is|trades?|positionen|positions?))?(?!\p{L})/iu.exec(
      sentence,
    );
  if (!m || !words(sentence.replace(m[0], ' ').replace(TURN, ' ')).every((x) => AROUND.test(x))) return sentence;
  const go = s.pos.filter((p) => (p.dir === 1) === /long/iu.test(m.groups!['k']!));
  return go.length && go.length <= 5 ? joined(go.map((p) => `flip my ${baseOf(p.market)} ${p.dir === 1 ? 'long' : 'short'}`)) : sentence;
}

/** The coins, said by what they are not, or by whose they are: "the loan-free stuff", "the 12 SOL I actually hold", "coins, not a bet". */
const OWNED = patterned(
    `(?<n>\\d[\\d.,]*|(?:\\p{L}+ ){1,2}?)(?<x>${NAMES})(?:,? (?:that )?(?:i|die mir|die ich) (?:actually |really |outright |wirklich |tatsächlich |selbst |auch )*(?:own|hold|have|got|gehören|besitze|halte|habe)(?: (?:outright|for real))?),?`,
    'iu',
  ),
  ANY_TRADE = w('\\p{L}*trades?|longs?|shorts?|positions?|positionen|\\p{L}*hebel\\p{L}*|leverage\\p{L}*|gehebelt\\p{L}*|perps?|futures?|coins?|münzen|spot|echte\\p{L}*|real|bets?|wette\\p{L}*'), // prettier-ignore
  TO_KEEP = w('to keep|to hold|for keeps|auf halde|zum behalten|zum halten|zum liegen ?lassen|for the long haul|fürs depot|ins depot');
function told(s: Mine, all: readonly Market[], sentence: string): string {
  const own = OWNED.exec(sentence);
  if (own && !ANY_TRADE.test(sentence) && [...bases(own.groups!['x']!, all)].some((b) => s.coins.some((c) => baseOf(c.market) === b)))
    return sentence.replace(own[0], `${own.groups!['n']!}${own.groups!['x']!} coins`);
  // "Get me 4 more SOL to keep": what is kept is owned.
  if (TO_KEEP.test(sentence) && !ANY_TRADE.test(sentence) && w('buy|get|grab|add|kauf\\p{L}*|hol\\p{L}*|more|noch').test(sentence)) {
    const found = [...sentence.matchAll(NAME)];
    if (found.length === 1)
      return `${sentence.slice(0, found[0]!.index)}${found[0]![0]} coins${sentence.slice(found[0]!.index + found[0]![0].length)}`.replace(
        /,? ?(?:to keep|to hold|for keeps|auf halde|zum behalten|zum halten|zum liegen ?lassen|for the long haul)/iu,
        '',
      );
  }
  // A figure that is all of the one, and not of the other.
  if (s.unread || s.coinsUnread || /\?\s*$/.test(sentence)) return sentence;
  const said = [
    ...sentence.matchAll(
      patterned(`(?<![\\d.,$€])(?<n>\\d[\\d.,]*\\d|\\d) (?<x>${NAMES})(?![\\p{L}\\d]|[- ](?:coins?|münzen|long|short|trade))`, 'giu'),
    ),
  ];
  if (said.length !== 1 || [...sentence.matchAll(NAME)].length !== 1 || [...sentence.matchAll(/\d[\d.,]*/gu)].length !== 1) return sentence;
  const { n, x } = said[0]!.groups as Record<'n' | 'x', string>,
    is = bases(x, all),
    coin = s.coins.find((c) => is.has(baseOf(c.market))),
    pos = s.pos.find((p) => is.has(baseOf(p.market)));
  if (!coin || !pos || coin.amount === pos.size) return sentence;
  const figure =
    /^\d+,\d+$/.test(n) && !/^\d{1,3},\d{3}$/.test(n)
      ? n.replace(',', '.')
      : /^0,\d+$/.test(n)
        ? n.replace(',', '.')
        : n.replace(/,(?=\d{3})/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(figure)) return sentence;
  const v = parse(figure),
    kind = v === coin.amount ? 'coins' : v === pos.size ? (pos.dir === 1 ? 'long' : 'short') : null;
  if (!kind || (kind === 'coins' ? w('\\p{L}*trades?|longs?|shorts?|positions?|\\p{L}*hebel\\p{L}*|leverage\\p{L}*|gehebelt\\p{L}*') : w('coins?|münzen|spot|echte\\p{L}*|real')).test(sentence)) return sentence; // prettier-ignore
  const at = said[0]!.index + said[0]![0].length;
  return kind === 'coins'
    ? `${sentence.slice(0, at)} coins${sentence.slice(at)}`
    : `${sentence.slice(0, said[0]!.index)}${x} ${kind}${sentence.slice(at)}`.replace(/(?<!\p{L})(?:gehebelten?|leveraged) /iu, '');
}

/** "Both my Bitcoin things", "Bitcoin komplett raus, beides", "close it, coins too": the trade and the coins, where they have both. */
function bothOf(s: Mine, all: readonly Market[], sentence: string): string {
  if (
    !w(
      'both|beides?|coins? too|coins? as well|auch die (?:coins?|münzen)|(?:coins?|münzen) auch|(?:trade|long|short|wette|bet|leveraged|position) (?:and|und|plus|samt) (?:the |die |den )?(?:coins?|münzen|spot|bestand)|(?:coins?|münzen|spot|bestand) (?:and|und|plus|samt) (?:the |den |die )?(?:trade|long|short|wette|bet|leveraged|position)',
    ).test(sentence)
  )
    // prettier-ignore
    return sentence;
  const found = [...sentence.matchAll(NAME)];
  if (new Set(found.map((m) => m[0].toLowerCase())).size !== 1 || /\d|\?\s*$/.test(sentence)) return sentence;
  const is = bases(found[0]![0], all),
    coin = s.coins.find((c) => is.has(baseOf(c.market))),
    pos = s.pos.find((p) => is.has(baseOf(p.market)));
  if (!coin || !pos) return sentence;
  const left = sentence
    .replace(NAME, ' ')
    .replace(
      /(?<!\p{L})(?:close|sell|dump|exit|get (?:me )?out|get rid|schlie(?:ß|ss)\p{L}*|verkauf\p{L}*|raus|weg|zu|zumachen|dichtmachen|mach|dicht|out|cash|end|beenden|auflösen|dump|flatten)(?!\p{L})/giu,
      ' ',
    );
  if (left.replace(/\s+/g, '') === sentence.replace(NAME, ' ').replace(/\s+/g, '')) return sentence;
  return words(left).every((x) =>
    /^(?:my|the|mein\p{L}*|die|den|das|both|beides?|coins?|münzen|too|as|well|auch|and|und|trade|long|short|things?|stuff|sachen|positions?|of|in|with|mit|alles|everything|all|it|them|komplett|completely|ganz|now|jetzt|please|bitte|ones?|kram|also|exposure|story|whole|ganze[nrs]?|posten|bestand|wette|bet|plus|samt|spot|leveraged|bei|entire|b|s)$/iu.test(
      x,
    ),
  )
    ? `close my ${baseOf(pos.market)} trade and sell all of my ${baseOf(coin.market)} coins`
    : sentence;
}

/** "Sell half of all winners", "take profit bei allen Winnern, halbe Position". */
function halves(sentence: string): string {
  const m =
    /(?<!\p{L})(?:all|alle[nr]?|every|each|jede[nmr]?)(?: (?:my|of|the|meine[nr]?|den|der))* (?:(?<w>winn(?:ers?|ern|ing)|gewinner[n]?|green ones|grünen)|(?<l>los(?:ers?|ern|ing)|verlierer[n]?|red ones|roten))(?: (?:trades?|ones|positions?|positionen))?(?!\p{L})/iu.exec(
      sentence,
    );
  if (!m || !w('half|halbe[nrs]?|hälfte|halbier\\p{L}*').test(sentence) || /\d|\?\s*$/.test(sentence)) return sentence;
  const left = sentence
    .replace(m[0], ' ')
    .replace(
      /(?<!\p{L})(?:take|taking|profits?|gewinne?|mitnehmen|close|sell|halve|half|halbe[nrs]?|hälfte|halbier\p{L}*|schlie(?:ß|ss)\p{L}*|verkauf\p{L}*|mach|zu|raus|position|size|größe|on|off|von|bei|an|by|in|at|um|zur|cut|trim|book|it|them|out)(?!\p{L})/giu,
      ' ',
    );
  return words(left).every((x) => AROUND.test(x)) ? `close half of all my ${m.groups!['w'] ? 'winning' : 'losing'} trades` : sentence;
}

/** "Get rid of LINK and HYPE, keep the ETH": only the coins are theirs there, so it is the coins. */
const RID = patterned(
  `^(?:please |bitte |ok |okay )?(?:get rid of|sell|dump|ditch|offload|cash (?:in|out)|verkauf(?:e|en)?|weg mit) (?:my |the |all |mein\\p{L}* |die |den |dem )*(?<list>${NAMES}(?:(?:, (?:and |und )?| and | und | & )(?:my |the |mein\\p{L}* )?${NAMES}){1,4})(?:,? (?:but |and |aber |und )?(?:keep|leave|behalte?|lass) (?<not>[^.,;!?]+?)(?: alone| liegen)?)?[\\s.!]*$`,
  'iu',
);
function rid(s: Mine, all: readonly Market[], sentence: string): string {
  const g = RID.exec(sentence)?.groups;
  if (!g || s.unread || s.coinsUnread) return sentence;
  const go = [...bases(g['list']!, all)],
    not = g['not'] ? bases(g['not'], all) : new Set<string>();
  if (
    go.length < 2 ||
    go.some((b) => not.has(b) || !s.coins.some((c) => baseOf(c.market) === b) || s.pos.some((p) => baseOf(p.market) === b))
  )
    return sentence;
  return joined(go.map((b) => `sell all of my ${b} coins`));
}

const isStock = (id: string): boolean => id.includes(':') && !/GOLD|SILVER|OIL|CL|GAS|SP500|XYZ100|COPPER|PLAT|PALL/.test(id),
  NO_STOP =
    /(?<!\p{L})(?:(?:every(?:where|thing)?|every|each|all|überall|bei allen|bei jedem|jede[mrns]?|alles|alle[nm]?)(?!\p{L})[^.;!?\d]{0,40}?(?:(?:that|which|who|wo|die|der|das|with|without)(?: (?:has|have|is|are|still|noch|yet|doesn[’']?t have|don[’']?t have|hat|haben))* ?(?:none|no stop(?:s| loss)?|not one|a stop|one|(?:noch )?kein\p{L}*(?: stopp?)?(?: (?:ist|hat|haben|drin|steht|gesetzt(?: ist)?))?|ohne(?: stopp?)?)(?: yet| hat| haben| ist)?))(?!\p{L})/iu;
/** "A 6 percent stop wherever there is none yet": on these. */
function unprotected(s: Mine, typed: string): string {
  const aims = /(?<!\p{L})(?:targets?|ziele?|tp)(?!\p{L})/iu.test(typed) && !/(?<!\p{L})stopp?s?(?!\p{L})/iu.test(typed),
    sentence = aims ? typed.replace(/(?<!\p{L})(?:targets?|ziele?|tp)(?!\p{L})/giu, 'stop') : typed,
    now = without(s, sentence, aims);
  return now === sentence ? typed : now;
}
function without(s: Mine, sentence: string, aims: boolean): string {
  const m = NO_STOP.exec(sentence);
  if (!m || s.unread || /\?\s*$/.test(sentence) || !/(?:no |none|without|n[’']?t|kein|ohne)/iu.test(m[0])) return sentence;
  const much = [...sentence.matchAll(/(?<n>\d+(?:[.,]\d+)?) ?(?:%|percent|prozent)/giu)],
    left = sentence
      .replace(m[0], ' ')
      .replace(/\d+(?:[.,]\d+)? ?(?:%|percent|prozent)/giu, ' ')
      .replace(
        /(?<!\p{L})(?:stell\p{L}*|setz\p{L}*|put|set|add|give|gib|leg|einen?|ein|a|an|stopp?s?(?: loss)?|bei|at|on|auf|rein|below|entry|dran|trades?|it|von|with|gets?|kriegt|bekommt|one|eins|everything|alles|jeder?|a[wm]ay)(?!\p{L})/giu,
        ' ',
      );
  if (much.length !== 1 || [...sentence.matchAll(/\d[\d.,]*/g)].length !== 1 || !words(left).every((x) => AROUND.test(x))) return sentence;
  const go = s.pos.filter((p) => (aims ? p.target : p.stop) === null);
  return go.length && go.length <= 6
    ? joined(
        go.map(
          (p) =>
            `put a ${much[0]!.groups!['n']!.replace(',', '.')}% ${aims ? 'target' : 'stop'} on my ${baseOf(p.market)} ${p.dir === 1 ? 'long' : 'short'}`,
        ),
      ).replaceAll(', put', ' and put')
    : sentence;
}

/** "Close the crypto trades and leave the stock and index stuff", "I only want crypto trades, close the other two". */
const GROUP =
    /(?<!\p{L})(?:krypto|crypto|aktien|stock|share)s?(?:[- ]?(?:trades?|positions?|positionen|stuff|sachen|ones|things|longs|shorts))(?: i (?:have|got)(?: (?:open|running))?)?(?!\p{L})/iu,
  STAY_TAIL =
    /,? (?:(?:and|but|und|aber|while) )?(?:(?:leav(?:e|ing)|keep(?:ing)?|lass(?:e|t)?|let) (?<a>[^.;!?\d]{3,60}?)(?: (?:alone|untouched|unberührt|running|open|be|laufen|offen|stehen|in ruhe))?|(?<b>[^.;!?\d,]{3,60}?) (?:bleib(?:t|en)|stays?|laufen|läuft)(?: (?:offen|open|laufen|weiter|stehen|drin|wie sie sind))?)[\s.!]*$/iu,
  ONLY_THEM =
    /^(?:ich will |i(?: only| just)? want (?:to (?:keep|have) )?|i(?:[’']d)? (?:only |just )?like |nur |only |just )+(?:noch |to keep |my |the |meine |die |nur |only )*(?<g>(?:krypto|crypto|aktien|stock|share)s?)[- ]?(?:trades?|positionen|positions)(?: (?:haben|behalten|left|open))?[,;.—–-]+ ?(?:so |also )?(?:close|schließ\p{L}*|schliess\p{L}*|mach|sell|dump) (?:the |die |all )*(?:other|others|anderen?|rest|übrigen)(?: (?<n>two|three|zwei|beiden|drei|one))?(?: (?:trades?|ones))?(?: (?:zu|dicht|raus))?[\s.!]*$/iu;
function groups(s: Mine, all: readonly Market[], typed: string): string {
  const now = grouped(s, all, typed.replace(/S&P ?500/giu, 'SPX'));
  return now === typed.replace(/S&P ?500/giu, 'SPX') ? typed : now;
}
function grouped(s: Mine, all: readonly Market[], sentence: string): string {
  if (s.unread) return sentence;
  const only = ONLY_THEM.exec(sentence)?.groups;
  if (only) {
    const crypto = /krypto|crypto/iu.test(only['g']!),
      go = s.pos.filter((p) => (crypto ? p.market.includes(':') : !isStock(p.market))),
      n = only['n'] ? { two: 2, zwei: 2, beiden: 2, three: 3, drei: 3, one: 1 }[only['n'].toLowerCase()] : undefined;
    return go.length && go.length <= 5 && (n === undefined || n === go.length)
      ? joined(go.map((p) => `close my ${baseOf(p.market)} ${p.dir === 1 ? 'long' : 'short'}`))
      : sentence;
  }
  const tail = STAY_TAIL.exec(sentence);
  if (!tail) return sentence;
  const front = sentence.slice(0, tail.index),
    group = GROUP.exec(front),
    kept = tail.groups!['a'] ?? tail.groups!['b'] ?? '';
  if (!group || [...front.matchAll(NAME)].length || !w('close|schlie(?:ß|ss)\\p{L}*|dicht|zu|raus|weg|out|dump|exit|sell').test(front))
    return sentence;
  const crypto = /krypto|crypto/iu.test(group[0]),
    theirs = bases(kept, all),
    inIt = s.pos.filter((p) => (crypto ? !p.market.includes(':') : isStock(p.market)));
  if (
    theirs.size
      ? inIt.some((p) => theirs.has(baseOf(p.market)))
      : !(crypto ? w('stocks?|aktien\\p{L}*|shares?|index|indices|metals?|gold') : w('krypto\\p{L}*|crypto')).test(kept)
  )
    return sentence;
  return `close all my ${crypto ? 'crypto' : 'stock'} trades`;
}

/** "Cash in when up 25 dollars": with one trade open there is one it can be. */
const THEIR_ONE = /(?<!\p{L})(?:my|the|mein(?:e[nmrs]?)?|de[nmr]|die) (?:open |offene[nr]? )?(?:long|short|trade|position)(?!\p{L})/iu,
  WAY_OF_IT = /long|short/iu,
  theOne = (s: Mine): string => `my ${baseOf(s.pos[0]!.market)} ${s.pos[0]!.dir === 1 ? 'long' : 'short'}`;
const alone = (s: Mine, sentence: string): string =>
  s.pos.length === 1 && !s.unread && !/\?\s*$/.test(sentence) && ![...sentence.matchAll(NAME)].length && ends(sentence).length
    ? THEIR_ONE.test(sentence)
      ? sentence.replace(THEIR_ONE, (x) =>
          WAY_OF_IT.exec(x)?.[0].toLowerCase() === (s.pos[0]!.dir === 1 ? 'short' : 'long') ? x : theOne(s),
        )
      : `${sentence.replace(/[\s.!]+$/u, '')} on ${theOne(s)}`
    : sentence;

/** "The LINK order: 50 now, not 30", "beim Solana-Verkauf lieber 70 als 75": the one of the two that stands there today is the size or the price of an order. */
const RATHER =
  /(?<![\d.,$])(?<a>\d[\d.,]*\d|\d)(?: ?(?:\$|dollars?|stück|coins?|shares?|units?|aktien?))?,? (?:instead of|statt|anstatt|anstelle von|not|nicht|rather than|als|than) (?:the )?(?:\$ ?)?(?<b>\d[\d.,]*\d|\d)(?![\d.,]*\d|x|%)/iu;
function rather(s: Mine, all: readonly Market[], sentence: string): string {
  const g = RATHER.exec(sentence)?.groups;
  if (!g || s.ordersUnread || w('new|neue\\p{L}*|another|stopp?|target|ziel|leverage|\\p{L}*hebel|trade|long|short|margin').test(sentence)) return sentence; // prettier-ignore
  const [a, b] = [g['a']!, g['b']!].map((x) => x.replace(/,(?=\d{3})/g, '').replace(',', '.')) as [string, string],
    is = bases(sentence, all),
    mine = s.orders.filter((o) => is.has(baseOf(o.market)));
  if (is.size !== 1 || mine.length !== 1 || [a, b].some((x) => !/^\d+(?:\.\d+)?$/.test(x)) || a === b) return sentence;
  if ([...sentence.matchAll(/\d[\d.,]*/g)].length !== 2) return sentence;
  const { size, price, market } = mine[0]!,
    byPrice = !!price && parse(price) === parse(b),
    bySize = !!size && parse(size) === parse(b);
  if (byPrice === bySize) return sentence;
  return byPrice ? `move my ${baseOf(market)} order to ${a}` : `change my ${baseOf(market)} order to ${a} coins`;
}

export function many(s: Mine, all: readonly Market[], sentence: string): string {
  if (sentence.length > 260) return sentence;
  for (const now of [
    apart(s, sentence),
    whose(s, all, sentence),
    together(s, all, sentence),
    rather(s, all, sentence),
    bothOf(s, all, sentence),
    kinds2(s, all, sentence),
    which(s, all, sentence),
    coins(s, all, sentence),
    pickedCoins(s, all, sentence),
    pickedKind(s, all, sentence),
    orders(s, all, sentence),
    pickedOrders(s, all, sentence),
    turns(s, sentence),
    halves(sentence),
    rid(s, all, sentence),
    unprotected(s, sentence),
    groups(s, all, sentence),
    told(s, all, sentence),
    alone(s, sentence),
  ])
    if (now !== sentence) return now;
  return sentence;
}
