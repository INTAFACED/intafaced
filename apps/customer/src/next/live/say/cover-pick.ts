/**
 * Which of the orders that wait, or which of their coins, said by what goes and what stays: "leave the Bitcoin order, the other two can go", "the buys want
 * cancelling, the sell stays", "all coins except the Ether". Each part of the sentence either goes or stays, and names its ones, a side, all or the others.
 * Any word that is none of that, and the sentence stays as it was.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import type { Mine } from './seen';
import { take } from './talk-words';
import type { Market } from '../../plug';

const g = (body: string): RegExp => patterned(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, 'giu'),
  has = (s: string, x: RegExp): boolean => s.match(x) !== null,
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  NAME = patterned(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'giu');
/** "Litecoins", "my three Teslas". */
const PLURAL = patterned(`(?<![\\p{L}\\d])(?!coins)(${NAMES})s(?!\\p{L})`, 'giu');
/** What the names in a sentence stand for. */
export const said = (sentence: string, all: readonly Market[]): Set<string> =>
  new Set(
    [
      ...take(sentence, all).coins,
      ...[...sentence.replace(PLURAL, '$1').matchAll(NAME)].flatMap((m) => take(`my ${m[0]}`, all).coins),
    ].flatMap((c) => c.ms.map((x) => baseOf(x.id))),
  );
const SPLIT = /[,;:.!–—]+(?!\d)|(?<!\p{L})(?:and|und|but|aber|while|während)(?!\p{L})/giu,
  NOT_THIS = g(
    '(?:that |which |die )?(?:have |has |had )?(?:nothing|nichts) (?:to do with|mit)|except(?: for)?|apart from|other than|besides|excluding|but not|bar|save(?: for)?|außer|ausser|bis auf|ohne|nur nicht|nicht|not',
  ),
  STAY = g(
    'keep(?:ing)?|leave|leaving|retain|spare|let|lass(?:e|t|en)?|behalt(?:e|en)?|(?:can |may |should |shall |must |to )?(?:stays?|stay put|remain(?:s)?)|(?:darf|dürfen|soll|sollen|kann|können)? ?(?:stehen |liegen |drin )?bleib(?:t|en)|(?:zu tun haben)',
  ),
  LEFT = g('alone|standing|open|as (?:they are|it is|is)|stehen|liegen|in ruhe|untouched|offen|drin|where (?:it is|they are)|be|in place'),
  GO_ORDER = g(
    'cancel(?:l?ing|led|n|e|t)?|scrap(?:ped)?|kill|delete|remove|pull|bin|drop|clear|scrub|axe|withdraw|nix|void|lösch(?:e|en|t)?|streich(?:e|en)?|stornier(?:e|en|t)?|nimm|raus(?:nehmen)?|weg|zurückziehen|zieh|zurück|(?:can |may |should |must |have to |has to |needs? to )?go(?:es)?|off|out|(?:kann|können|soll|sollen|muss|müssen) (?:weg|raus)|gone',
  ),
  GO_COIN = g(
    'sell(?:ing)?|sold|dump|offload|unload|liquidate|flog|ditch|cash(?: (?:in|out))?|get rid of|verkauf(?:e|en|t)?|verticken|vertick|abstoßen|abstossen|loswerden|raus|weg|los|out|(?:can |should |must |have to )?go(?:es)?|zu (?:geld|dollars?|cash|usdc) machen|zu (?:geld|dollars?|cash|usdc)|(?:in)?to (?:cash|dollars?|usdc)|into (?:cash|dollars?)|mach(?:e|en)?|turn|versilber(?:n|e)?',
  ),
  ORDER = g(
    '(?:kauf|verkaufs?|limit|buy|sell)?[- ]?(?:orders?|aufträgen?|auftrag|limits?)|bids?|offers?|buys?|sells?|(?:buy|sell)[- ]side|käufe?n?|verkäufen?|verkauf|kauf',
  ),
  BUYS = /(?<!\p{L})(?:buys?|bids?|kauf|käuf)/iu,
  SELLS = /(?<!\p{L})(?:sells?|offers?|verkauf|verkäuf)/iu,
  COIN = g('coins?|münzen|spot|tokens?|holdings?|bestände?'),
  A_TRADE = g(
    '\\p{L}*trades?|positions?|\\p{L}*positionen|longs?|shorts?|bets?|wetten?|\\p{L}*hebel\\p{L}*|leveraged?|margin|perps?|futures?|stopp?s?|targets?|proceeds|erlös|if|when|wenn|falls|sobald|half|hälfte|halbe?',
  ),
  ALL = g('all|alle[nrms]?|alles|everything|every(?:one)?|each|jede[nrms]?|sämtliche[nr]?|whole|ganzen?|any|lot|both|beiden?|beides?'),
  OTHERS = g('others?|rest|remaining|anderen?|übrigen?|restlichen?|everything else|alles andere'),
  COUNT = g('two|three|four|zwei|drei|vier|both|beiden?|beides'),
  MANY: Readonly<Record<string, number>> = {
    two: 2,
    both: 2,
    beide: 2,
    beiden: 2,
    beides: 2,
    zwei: 2,
    three: 3,
    drei: 3,
    four: 4,
    vier: 4,
  },
  FILL =
    /^(?:please|pls|bitte|ok|okay|hey|so|the|my|a|an|die|der|das|den|dem|meine[nrms]?|mein|of|von|to|for|on|auf|in|for|für|that|which|is|are|was|ist|sind|just|only|nur|now|jetzt|mal|then|dann|also|too|auch|waiting|pending|open|offenen?|offene|wartenden?|wartende|resting|one|ones|it|them|want|wants|need|needs|i|ich|will|would|like|du|can|kann|könntest|could|you|mir|noch|still|there|da|at|actual|real|echten?|own|have|hold|habe|besitze|go|ahead|sofort|bitte|komplett|completely|with|mit|its?)$/iu;

interface Item {
  readonly base: string;
  readonly side?: 'buy' | 'sell' | undefined;
}
const FIRST =
  /^\s*(?:(?:and|but|please|bitte|just|only|nur|aber|und) )*(?:keep|leave|spare|let|lass|behalte?|cancel|kill|remove|delete|scrap|lösch|streich|stornier)(?:e|t)?(?!\p{L})/iu;
/** The ones that go, or null where a word of it has no place here. */
function picked(items: readonly Item[], all: readonly Market[], sentence: string, go: RegExp, kind: RegExp): readonly Item[] | null {
  const marked = sentence
      .replace(NOT_THIS, ' ¬ ')
      .replace(SPLIT, ' ¦ ')
      .replace(/ ¬ (?:¦ )?/g, ' ¦ ¬ '),
    raw = marked.split('¦').filter((x) => /[\p{L}\d¬]/u.test(x));
  // "LINK and HYPE out": a name alone belongs to what comes after it, or else to what came before.
  const parts: string[] = [];
  let held = '';
  for (const x of raw) {
    if (has(x, go) || has(x, STAY) || x.includes('¬')) {
      // "…, my LINK buy, keep the Tesla one": the verb stands first, and what came before it belongs to the last one.
      if (held && parts.length && FIRST.test(x)) {
        parts[parts.length - 1] += held;
        held = '';
      }
      parts.push(`${held} ${x}`);
      held = '';
    } else held += ` ${x}`;
  }
  if (held.trim()) {
    if (!parts.length) return null;
    parts[parts.length - 1] += held;
  }
  const out = new Set<Item>(),
    stay = new Set<Item>();
  let left = false,
    counted = 0;
  const go1: { of: readonly Item[] | null; n: number | null }[] = [];
  for (const x of parts) {
    const not = x.includes('¬'),
      stays = not || has(x, STAY),
      goes = !not && has(x.replace(STAY, ' '), go);
    if (stays === goes) return null;
    const names = [...x.matchAll(NAME)].map((m) => new Set(take(`my ${m[0]}`, all).coins.flatMap((c) => c.ms.map((y) => baseOf(y.id))))),
      words = x.replace(NAME, ' '),
      sided = go === GO_ORDER ? (BUYS.test(words) ? 'buy' : SELLS.test(words) ? 'sell' : null) : null;
    if (go === GO_ORDER && BUYS.test(words) && SELLS.test(words)) return null;
    const n = words.match(COUNT)?.map((y) => MANY[y.toLowerCase()] ?? 0)[0] ?? null,
      rest = has(words, OTHERS),
      bare = words
        .replace('¬', ' ')
        .replace(STAY, ' ')
        .replace(go, ' ')
        .replace(LEFT, ' ')
        .replace(kind, ' ')
        .replace(OTHERS, ' ')
        .replace(COUNT, ' ')
        .replace(ALL, ' ');
    if (!(bare.match(/[\p{L}\d$%]+/gu) ?? []).every((y) => FILL.test(y))) return null;
    let of: readonly Item[] | null = null;
    if (names.length) {
      if (rest) return null;
      of = items.filter((i) => names.some((y) => y.has(i.base)) && (!sided || i.side === sided));
      if (!names.every((y) => of!.some((i) => y.has(i.base)))) return null;
    } else if (sided) of = rest ? null : items.filter((i) => i.side === sided);
    else if (stays && !rest) return null;
    if (sided && items.some((i) => !i.side)) return null;
    if (stays) {
      if (rest) left = true;
      else for (const i of of!) stay.add(i);
      if (n !== null && !rest && of!.length !== n) return null;
    } else {
      go1.push({ of, n });
      counted++;
      // "Cancel the order", and three of them wait.
      if (!of && !rest && !has(words, ALL) && n === null && !/(?:s|e|en|ä\p{L}*)(?!\p{L})/iu.test(words.match(kind)?.join(' ') ?? ''))
        return null;
      if (sided && of!.length > 1 && n === null && !has(words, ALL) && !/(?:buys|sells|bids|offers|orders|käufe|aufträge)/iu.test(words))
        return null;
    }
  }
  if (!counted) return null;
  for (const { of, n } of go1) {
    const mine = of ?? items.filter((i) => !stay.has(i));
    if (of?.some((i) => stay.has(i)) || (n !== null && mine.length !== n)) return null;
    for (const i of mine) out.add(i);
  }
  if (left && out.size === items.length) return null;
  return [...out];
}
const joined = (lines: readonly string[]): string => lines.join(', ').replace(/, (?=[^,]*$)/u, ' and ');

export function pickedOrders(s: Mine, all: readonly Market[], sentence: string): string {
  if (s.ordersUnread || s.orders.length < 2 || !has(sentence, ORDER) || !has(sentence, GO_ORDER) || /\?\s*$|\d/.test(sentence) || sentence.length > 140) return sentence; // prettier-ignore
  const items = s.orders.map((o): Item => ({ base: baseOf(o.market), side: o.side })),
    go = picked(items, all, sentence, GO_ORDER, ORDER);
  // All of them has its own words, and two in one market can't be told apart by its name.
  if (!go?.length || go.length === items.length || new Set(items.map((i) => i.base)).size !== items.length) return sentence;
  return joined(go.map((i) => `cancel my ${i.base} order`));
}
export function pickedCoins(s: Mine, all: readonly Market[], sentence: string): string {
  if (s.coinsUnread || s.unread || s.coins.length < 2 || !has(sentence, COIN) || has(sentence, A_TRADE) || /\?\s*$|\d/.test(sentence) || sentence.length > 140) return sentence; // prettier-ignore
  const go = picked(
    s.coins.map((c) => ({ base: baseOf(c.market) })),
    all,
    sentence,
    GO_COIN,
    COIN,
  );
  return go?.length ? joined(go.map((i) => `sell all of my ${i.base} coins`)) : sentence;
}

const TRADE = g('\\p{L}*trades?|positions?|position|longs?|shorts?|bets?|wetten?|perps?|futures?');
/** "The SOL trade stays, the SOL coins go", by somebody with both. */
export function pickedKind(s: Mine, all: readonly Market[], sentence: string): string {
  if (s.unread || s.coinsUnread || !has(sentence, COIN) || !has(sentence, TRADE) || /\?\s*$|\d/.test(sentence) || sentence.length > 140)
    return sentence;
  const names = [...sentence.matchAll(NAME)].map((m) => m[0].toLowerCase());
  if (new Set(names).size !== 1) return sentence;
  const is = new Set(take(`my ${names[0]!}`, all).coins.flatMap((c) => c.ms.map((y) => baseOf(y.id)))),
    coin = s.coins.find((c) => is.has(baseOf(c.market))),
    pos = s.pos.find((p) => is.has(baseOf(p.market))),
    parts = sentence
      .replace(SPLIT, '¦')
      .split('¦')
      .filter((x) => /\p{L}/u.test(x));
  if (!coin || !pos || parts.length !== 2) return sentence;
  const each = parts.map((x) => ({
    coin: has(x, COIN),
    trade: has(x, TRADE),
    stays: has(x, STAY),
    goes: has(x.replace(STAY, ' '), GO_COIN) || has(x, g('close|shut|schlie(?:ß|ss)(?:e|en|t)?|zu|dicht')),
    left: x.replace(NAME, ' ').replace(STAY, ' ').replace(LEFT, ' ').replace(GO_COIN, ' ').replace(COIN, ' ').replace(TRADE, ' ').replace(g('close|shut|schlie(?:ß|ss)(?:e|en|t)?|zu|dicht|running|laufen'), ' '), // prettier-ignore
  }));
  if (each.some((x) => x.coin === x.trade || x.stays === x.goes || !(x.left.match(/[\p{L}\d$%]+/gu) ?? []).every((y) => FILL.test(y))))
    return sentence;
  if (each[0]!.coin === each[1]!.coin || each[0]!.stays === each[1]!.stays) return sentence;
  return each.find((x) => x.goes)!.coin ? `sell all of my ${baseOf(coin.market)} coins` : `close my ${baseOf(pos.market)} trade`;
}
