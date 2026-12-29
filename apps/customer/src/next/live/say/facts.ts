/**
 * The plain answers about one's own account and about a price: "how is my gold trade doing", "wo liegt der Stopp", "what's silver at". Each figure is
 * read from the account and the market as they are now, and none is worked out from a guess: what isn't read has no answer here, and the question goes
 * on to whoever else can tell. Nothing in here makes an order, and words that ask for one get no answer.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import { asPlain, mayBePlain } from '../../base/command/shared-words';
import { abs, div, mul, num, parse, ZERO, type Amount, type Look, type Mine, type PastTrade, type Pos } from './seen';
import { take, type Coin } from './talk-words';

export interface Fact {
  readonly words: string;
  /** It is about their own account, so somebody without one gets another answer. */
  readonly own: boolean;
}
export const w = (body: string): RegExp => patterned(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, 'u');
const DAY = 86_400_000;
export const baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');

/** Words that only lead up to a question. */
const LEADS =
  'and|so|also|und|aber|denn|wait|warte|hey|hi|ok(?:ay)?|na|ja|yeah|hm+|ab|auf|bei|in|mit|von|for|at|with|on|um|sag(?:e)?|sagt|schau\\w*|guck|mal|schnell|gschwind|just|quick(?: one)?|please|bitte|eigentlich|jetzt|genau|real|now|tell me|remind me|remember|mir|me|doch|kurz|sorry|sir';
/** The words a question begins with: the first of the sentence or of a part of it. */
const OPENS = patterned(
  `(?:^|[,.:;?!–—-]\\s*)(?:(?:${LEADS}) )*(?:how|what|what'?s|where|where'?s|which|who|when|wie|wieviel|was|wat|wo|wann|welche[rsnm]?|is|are|am i|do (?:i|we|my|any|you)|does (?:my|any|the)|did (?:i|we|my|any|\\p{L}+ (?:cost|make|lose|earn))|have (?:i|we)|has (?:my|the|any)|got any|any|ist|sind|bin ich|hab(?:e)? ich|hat (?:mein|der|die|das)|steht|liegt|gibt es|gibt's|kostet|state|remind me|list|walk me through|run me through|take me through|talk me through|net|reicht|reichen|genügt|bringt|bringen|macht (?:der|die|das|mein\\w*)|lohnt)(?![\\p{L}])`,
  'u',
);
/** "Could you close it" is asked and yet wanted; "could you tell me" isn't. */
const TELLS = w(
    "(?:can|could|would|will|may|might) (?:you|u|i) (?:please |quickly |just )?(?:tell me|check|see|know|ask|inquire|remind me|show me)|(?:kannst|können|könnten|könntest) (?:du|sie) mir (?:bitte |mal |kurz )?(?:sagen|zeigen|verraten)|dürfte ich (?:fragen|wissen)|mich würde interessieren|i(?:'d| would) like to (?:know|see)|ich (?:möchte|würde) (?:gern\\w* )?wissen",
  ),
  WANTS = w(
    "(?:can|could|would|will|may|might|shall) (?:we|you|u|i|the|my|it|that|\\S+ \\S+ (?:be|go))|(?:kannst|könn\\w*|würdest|würden) (?:du|sie|wir|ich)|let's|geht (?:das|es)",
  );
/** It is asked, and what stands before the question is only talk: no market, no figure and nothing to do. */
function askedIn(sentence: string, t: string, names: readonly string[]): boolean {
  if (TELLS.test(t)) return true;
  const low = sentence.toLowerCase().replace(/[’‘`´]/g, "'"),
    at = OPENS.exec(low),
    before = at ? low.slice(0, at.index) : '',
    first = !!at && !/\d/.test(before) && !names.some((n) => before.includes(n)) && before.split(/\s+/).filter(Boolean).length < 8;
  // "How much can I still spend" begins as a question. "Can I get 200 of it" is none.
  if (first && /^\W*(?:(?:\p{L}+) ){0,3}(?:how|what|which|wie|was|welche)/u.test(low.slice(at!.index))) return true;
  if (WANTS.test(t)) return false;
  if (first) return true;
  return /\?\s*$/.test(sentence) || (names.length === 1 && w('price|preis|kurs').test(t) && t.trim().split(' ').length < 5);
}

export interface Seen {
  readonly s: Mine;
  readonly look: Look;
  readonly all: readonly Market[];
  readonly de: boolean;
  readonly now: number;
}
const swap = (x: string): string => x.replace(/[.,]/g, (c) => (c === '.' ? ',' : '.'));
/** "$1,896.00", and "1.896,00 USD" in German. */
export function cash({ de }: Seen, a: Amount): string {
  const [whole = '0', part = ''] = num(abs(a), 2).split('.'),
    said = `${whole}.${part.padEnd(2, '0')}`;
  return de ? `${swap(said)} USD` : `$${said}`;
}
/** A price or an amount with the digits it has. */
export const figure = ({ de }: Seen, a: Amount, places = 8): string => (de ? swap(num(a, places)) : num(a, places));
export const price = (x: Seen, a: Amount): string => (x.de ? `${figure(x, a)} USD` : `$${figure(x, a)}`);
export const listed = ({ de }: Seen, all: readonly string[]): string =>
  all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} ${de ? 'und' : 'and'} ${all.at(-1)!}`;
const nameOf = (p: Pick<Pos, 'market' | 'dir'>): string => `${baseOf(p.market)} ${p.dir === 1 ? 'long' : 'short'}`;
const capital = (name: string): string => name.replace(/ (long|short)$/, (_, side: string) => ` ${side[0]!.toUpperCase()}${side.slice(1)}`);
export const trade = (x: Seen, p: Pick<Pos, 'market' | 'dir'>): string => (x.de ? capital(nameOf(p)) : nameOf(p));
/** "up $27.00", "27,00 USD im Plus". */
const stands = (x: Seen, a: Amount): string =>
  a === ZERO
    ? x.de
      ? 'bei null'
      : 'even'
    : x.de
      ? `${cash(x, a)} im ${a > ZERO ? 'Plus' : 'Minus'}`
      : `${a > ZERO ? 'up' : 'down'} ${cash(x, a)}`;
const signed = (x: Seen, a: Amount): string => `${a > ZERO ? '+' : a < ZERO ? '−' : ''}${cash(x, a)}`;
export const sum = (all: readonly Amount[]): Amount => all.reduce((a, b) => a + b, ZERO);

/** "Gold is at $3,644, the stop at $3,720: $76 away, 2.1%." */
function levelOf(x: Seen, p: Pos, what: 'stop' | 'target'): string {
  const at = p[what]?.price,
    mark = x.look.mark(p.market),
    word = x.de ? (what === 'stop' ? 'Stopp' : 'Ziel') : what;
  if (at === undefined)
    return x.de ? `Dein ${trade(x, p)} hat ${what === 'stop' ? 'keinen' : 'kein'} ${word}.` : `Your ${trade(x, p)} has no ${word}.`;
  const away = mark ? abs(mark - at) : null,
    far =
      away !== null && mark
        ? `${price(x, away)} ${x.de ? 'entfernt' : 'away'}, ${figure(x, div(away * 100n, mark), 1)}${x.de ? ' ' : ''}%`
        : '';
  return x.de
    ? `${what === 'stop' ? 'Der Stopp' : 'Das Ziel'} von deinem ${trade(x, p)} liegt bei ${price(x, at)}.${mark ? ` ${baseOf(p.market)} steht bei ${price(x, mark)}: ${far}.` : ''}`
    : `The ${word} on your ${trade(x, p)} is at ${price(x, at)}.${mark ? ` ${baseOf(p.market)} is at ${price(x, mark)}: ${far}.` : ''}`;
}
/** All that one of their trades is, in two sentences. */
export function statusOf(x: Seen, p: Pos): string {
  const mark = x.look.mark(p.market),
    worth = mark && mul(p.size, mark),
    entry = p.size > ZERO ? div(p.cost, p.size) : null,
    unit = `${figure(x, p.size)} ${baseOf(p.market)}`,
    own = worth && p.lev > ZERO ? (p.iso ?? div(worth, p.lev)) : null;
  const facts = x.de
    ? [
        `${unit} mit ${figure(x, p.lev)}× Hebel`,
        ...(worth ? [`${cash(x, worth)} groß`] : []),
        ...(own ? [`${cash(x, own)} davon dein Geld`] : []),
        ...(entry ? [`eingestiegen bei ${price(x, roundTo(x, p, entry))}`] : []),
        ...(mark ? [`Preis jetzt ${price(x, mark)}`] : []),
        p.stop ? `Stopp bei ${price(x, p.stop.price)}` : 'kein Stopp',
        ...(p.target ? [`Ziel bei ${price(x, p.target.price)}`] : []),
      ]
    : [
        `${unit} at ${figure(x, p.lev)}×`,
        ...(worth ? [`worth ${cash(x, worth)}`] : []),
        ...(own ? [`${cash(x, own)} of it yours`] : []),
        ...(entry ? [`in at ${price(x, roundTo(x, p, entry))}`] : []),
        ...(mark ? [`price now ${price(x, mark)}`] : []),
        p.stop ? `stop at ${price(x, p.stop.price)}` : 'no stop',
        ...(p.target ? [`target at ${price(x, p.target.price)}`] : []),
      ];
  const head =
    p.profit === undefined ? (x.de ? 'ist offen' : 'is open') : x.de ? `liegt ${stands(x, p.profit)}` : `is ${stands(x, p.profit)}`;
  return `${x.de ? 'Dein' : 'Your'} ${trade(x, p)} ${head}: ${facts.join(', ')}.`;
}
/** Where they got in is an average, with more digits than anybody reads. */
function roundTo(x: Seen, p: Pos, entry: Amount): Amount {
  const m = x.look.market(p.market);
  if (!m) return entry;
  const step = parse(m.priceStep(num(entry, 12).replace(/,/g, '')));
  return step > ZERO ? ((entry + step / 2n) / step) * step : entry;
}
/** "NVDA long +$27.00, ETH long −$58.00", and what it comes to. */
export function together(x: Seen, list: readonly Pos[], which: 'all' | 'win' | 'lose'): string | null {
  if (list.some((p) => p.profit === undefined)) return null;
  const all = [...list].sort((a, b) => (a.profit! > b.profit! ? -1 : 1)),
    total = sum(all.map((p) => p.profit!)),
    each = all.map((p) => `${trade(x, p)} ${signed(x, p.profit!)}`).join(', ');
  if (all.length === 1) return statusOf(x, all[0]!);
  const head = x.de
    ? which === 'all'
      ? `Deine ${all.length} offenen Trades liegen zusammen ${stands(x, total)}`
      : `${all.length} Trades liegen im ${which === 'win' ? 'Plus' : 'Minus'}, zusammen ${signed(x, total)}`
    : which === 'all'
      ? `Your ${all.length} open trades are ${stands(x, total)} together`
      : `${all.length} trades are ${which === 'win' ? 'winning' : 'losing'}, ${signed(x, total)} together`;
  return `${head}: ${each}.`;
}
function orderOf(x: Seen, o: Mine['orders'][number]): string {
  const m = x.look.market(o.market),
    coin = m?.kind === 'spot',
    side = o.side === 'buy' ? (x.de ? 'Kauf' : 'buy') : coin ? (x.de ? 'Verkauf' : 'sell') : x.de ? 'Verkauf (short)' : 'sell (short)';
  return `${side} ${o.size ? `${figure(x, parse(o.size))} ` : ''}${baseOf(o.market)}${coin ? (x.de ? ' Coins' : ' coins') : ''} ${x.de ? 'bei' : 'at'} ${price(x, parse(o.price!))}`;
}
export function waiting(x: Seen, of: readonly Market[], far: boolean): string {
  const ids = new Set(of.map((m) => m.base)),
    list = x.s.orders.filter((o) => !of.length || ids.has(baseOf(o.market))),
    known = list.filter((o) => o.price && o.side),
    more = list.length - known.length,
    where = of.length ? ` ${x.de ? 'für' : 'for'} ${listed(x, [...ids])}` : '';
  if (!known.length)
    return more
      ? x.de
        ? `Es wartet kein Kauf oder Verkauf${where}, nur ${more} Stopps, Ziele oder andere Aufträge.`
        : `No buy or sell is waiting${where}, only ${more} stops, targets or other orders.`
      : x.de
        ? `Es wartet kein Auftrag${where}.`
        : `No order is waiting${where}.`;
  const says = known.map((o) => {
      const mark = x.look.mark(o.market);
      if (!far || !mark) return orderOf(x, o);
      const at = parse(o.price!),
        away = abs(mark - at);
      return `${orderOf(x, o)}, ${price(x, away)} ${x.de ? 'vom Preis jetzt entfernt' : 'away from the price now'} (${price(x, mark)}, ${figure(x, div(away * 100n, mark), 1)}%)`;
    }),
    tail = more ? (x.de ? ` Dazu ${more} Stopps, Ziele oder andere.` : ` Besides them ${more} stops, targets or others.`) : '';
  return x.de
    ? `${known.length === 1 ? 'Ein Auftrag wartet' : `${known.length} Aufträge warten`}: ${says.join('; ')}.${tail}`
    : `${known.length === 1 ? 'One order is waiting' : `${known.length} orders are waiting`}: ${says.join('; ')}.${tail}`;
}
export function owned(x: Seen, of: readonly Market[]): string | null {
  const bases = of.map((m) => m.base),
    list = x.s.coins.filter((c) => !of.length || bases.includes(baseOf(c.market))),
    each = list.map((c) => ({ c, mark: x.look.mark(c.market) }));
  if (!list.length)
    return of.length
      ? x.de
        ? `Du hast keine ${listed(x, bases)} Coins.`
        : `You hold no ${listed(x, bases)} coins.`
      : x.de
        ? 'Du hast keine Coins.'
        : 'You hold no coins.';
  if (each.some((e) => !e.mark)) return null;
  const says = each.map(({ c, mark }) => {
      const sells = of.length ? x.s.orders.filter((o) => o.market === c.market && o.side === 'sell' && o.price && o.size) : [],
        sale = sells.length
          ? x.de
            ? `, davon ${figure(x, sum(sells.map((o) => parse(o.size!))))} zum Verkauf bei ${sells.map((o) => price(x, parse(o.price!))).join(', ')}`
            : `, ${figure(x, sum(sells.map((o) => parse(o.size!))))} of them waiting to sell at ${sells.map((o) => price(x, parse(o.price!))).join(', ')}`
          : '';
      return `${figure(x, c.amount)} ${baseOf(c.market)} ${x.de ? 'im Wert von' : 'worth'} ${cash(x, mul(c.amount, mark!))} ${x.de ? 'bei' : 'at'} ${price(x, mark!)}${sale}`;
    }),
    total = cash(x, sum(each.map(({ c, mark }) => mul(c.amount, mark!))));
  if (list.length === 1) return `${x.de ? 'Du hast' : 'You hold'} ${says[0]!}.`;
  return x.de
    ? `Deine Coins sind zusammen ${total} wert: ${says.join('; ')}.`
    : `Your coins are worth ${total} together: ${says.join('; ')}.`;
}
/** Their trades that ended, in the days that were asked for. */
export function past(x: Seen, of: readonly Market[], t: string): string | null {
  if (!x.s.trades) {
    if (x.s.tradesWhy) return null;
    x.look.readTrades?.();
    return x.de ? 'Deine beendeten Trades werden gerade gelesen …' : 'Reading your ended trades…';
  }
  const offset = (x.s.dayOffsetMin ?? -new Date(x.now).getTimezoneOffset()) * 60_000,
    dayOf = (at: number): number => Math.floor((at + offset) / DAY),
    today = dayOf(x.now),
    ago = (p: PastTrade): number => today - dayOf(p.closedAt),
    span = w('yesterday|gestern').test(t)
      ? 'yesterday'
      : w('today|heute').test(t) && !of.length
        ? 'today'
        : w('weeks?|wochen?').test(t) || !of.length
          ? 'week'
          : null,
    names = of.map((m) => m.base),
    list = x.s.trades.filter(
      (p) =>
        (!of.length || names.includes(baseOf(p.market))) &&
        (span === 'yesterday' ? ago(p) === 1 : span === 'today' ? ago(p) === 0 : span === 'week' ? ago(p) < 7 : true),
    ),
    when = (n: number): string =>
      x.de ? (n === 0 ? 'heute' : n === 1 ? 'gestern' : `vor ${n} Tagen`) : n === 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`,
    time =
      span === 'yesterday'
        ? x.de
          ? 'gestern'
          : 'yesterday'
        : span === 'today'
          ? x.de
            ? 'heute'
            : 'today'
          : x.de
            ? 'in den letzten 7 Tagen'
            : 'in the last 7 days',
    where = of.length ? `${x.de ? ' in ' : ' in '}${listed(x, names)}` : '';
  if (!list.length)
    return x.de ? `Kein Trade${where} ging ${span ? time : 'bisher'} zu Ende.` : `No trade${where} ended${span ? ` ${time}` : ' so far'}.`;
  if (list.some((p) => p.result === undefined)) return null;
  const amount = (a: Amount): string =>
    a === ZERO
      ? x.de
        ? 'bei null'
        : 'even'
      : x.de
        ? `mit ${cash(x, a)} ${a > ZERO ? 'Gewinn' : 'Verlust'}`
        : `with a ${a > ZERO ? 'profit' : 'loss'} of ${cash(x, a)}`;
  // Of one market and no time, the last one is meant.
  const shown = of.length && !span ? list.slice(0, 1) : list;
  if (shown.length === 1) {
    const p = shown[0]!;
    return x.de
      ? `Dein ${trade(x, p)} ging ${when(ago(p))} ${amount(p.result!)} zu Ende.`
      : `Your ${trade(x, p)} ended ${when(ago(p))} ${amount(p.result!)}.`;
  }
  const total = sum(shown.map((p) => p.result!)),
    each = shown.slice(0, 6).map((p) => `${trade(x, p)} ${signed(x, p.result!)} (${when(ago(p))})`),
    rest = shown.length - each.length;
  return x.de
    ? `${shown.length} Trades${where} gingen ${time} zu Ende, zusammen ${signed(x, total)}: ${each.join(', ')}${rest ? ` und ${rest} weitere` : ''}.`
    : `${shown.length} trades${where} ended ${time}, ${signed(x, total)} together: ${each.join(', ')}${rest ? ` and ${rest} more` : ''}.`;
}

/** The market that a name means for its price: the one they trade, and else the one that everybody means by it. */
export function marketFor(x: Seen, c: Coin): Market | null {
  const perps = c.ms.filter((m) => m.kind === 'perp'),
    list = perps.length ? perps : c.ms,
    bases = [...new Set(list.map((m) => m.base))];
  if (bases.length === 1) return list[0]!;
  return (
    (/^spx$/i.test(c.said)
      ? list.find((m) => m.base === 'SP500')
      : /^(?:oil|öl|oel|crude|wti)$/i.test(c.said.trim())
        ? list.find((m) => m.base === 'CL')
        : undefined) ??
    list.find((m) => x.s.pos.some((p) => p.market === m.id)) ??
    null
  );
}

/** The one of theirs that has the most or the least of something. Null: two are the same there, or it isn't read. */
export function topOf(list: readonly Pos[], of: (p: Pos) => Amount | number | null | undefined, most: boolean): Pos | null {
  const got = list.map((p) => ({ p, v: of(p) }));
  if (!got.length || got.some((g) => g.v === null || g.v === undefined)) return null;
  got.sort((a, b) => (a.v! < b.v! ? -1 : a.v! > b.v! ? 1 : 0));
  if (most) got.reverse();
  return got[1] && got[1].v === got[0]!.v ? null : got[0]!.p;
}

export const GERMAN = w(
  'ich|mein(?:e[mnrs]?)?|mir|mich|wie|wieviel|was|wo|wann|welche[rsnm]?|hab|habe|ist|sind|bin|steht|liegt|läuft|gerade|grad|gibt|kostet|der|dem|den|das|beim|noch|keinen?|und|auf|ohne|im|bei|sag|dein|heute|gestern|viel|preis|kurs',
);
export const ENGLISH = w(
  "how|what|what's|whats|where|which|is|are|am|do|does|did|my|the|i|me|have|has|on|of|price|and|with|for|much|many|a|to|now",
);
export const count = (re: RegExp, t: string): number => t.split(/\s+/).filter((one) => re.test(one)).length;

/** The answer, or null where these words ask for something else. */
/** What a trade costs while it is open: nobody here knows it, and how it stands is no answer to that. */
export const RUNNING_COST =
  /(?<!\p{L})(?:cost|costs|pay|paying|charged?|kostet|kosten|zahle?n?)(?!\p{L}).*(?<!\p{L})(?:(?:per|a|each|every|pro|am|jeden) (?:day|hour|week|tag|stunde|woche)|overnight|über nacht)(?!\p{L})|(?<!\p{L})(?:funding|finanzierung\p{L}*)(?!\p{L})/iu;
export function factOf(s: Mine, look: Look, all: readonly Market[], asked: string): Fact | null {
  // "Wie viel Link hab ich": the coin, by its longer name.
  const sentence = asked
    .replace(/(?<=(?<!\p{L})(?:wie ?viele?|how (?:many|much)|my|meine?) )link(?!\p{L})/iu, 'Chainlink')
    // "My Bitcoin trade, how's it look", "how much did I put in", "wie viel kann ich noch handeln".
    .replace(
      /^\W*((?:my|mein\p{L}*) [\p{L} ]{2,40}?), ?(how(?:['’]?s| is)|wie) (?:it|he|she|that|steht er|läuft er|steht es|läuft es)(?: (?:look|looking|doing|going|do))?\W*$/iu,
      (_, x: string, h: string) => (/^wie/i.test(h) ? `wie läuft ${x}` : `how is ${x} doing`),
    )
    .replace(/(?<=how much )(?:did i|have i|i(?:['’]ve)?) put in(?: so far| already| myself)?(?=\W*$)/iu, 'of my own money is in it')
    .replace(/kann ich (?:noch |gerade |jetzt )*(?:handeln|traden|einsetzen)(?=\W*$)/iu, 'hab ich noch frei')
    // "The price of Brent versus oil": both prices.
    .replace(/(?<=(?<!\p{L})(?:price|preis|kurs)(?!\p{L}).*) (?:vs\.?|versus|compared (?:to|with)) /iu, ' and ');
  if (!mayBePlain(sentence) || RUNNING_COST.test(sentence)) return null;
  // "How does leverage work", "was bedeutet Funding": how something works is no question about their account.
  if (
    /^\W*(?:how (?:does|do) .* work|what does .* mean|what(?:['’]?s| is) (?:the difference between .*|(?:a |an )?(?:leverage|margin|perp(?:etual)?|spot|stop loss|liquidation|limit order))|wie funktionier\p{L}* .*|was (?:bedeutet|heißt) .*|was ist (?:der unterschied .*|(?:ein(?:e|en)? )?(?:hebel|margin|perp|spot|stop ?loss|liquidation|limit ?order)))\W*$/iu.test(
      sentence,
    )
  )
    return null;
  // "Is there any way to get the long down to 2x" wants it done.
  if (/(?<!\p{L})(?:any|a) (?:way|chance) (?:of|to|you|i|we)(?!\p{L})/iu.test(sentence)) return null;
  const t = asPlain(sentence);
  const x: Seen = { s, look, all, de: count(GERMAN, t) > count(ENGLISH, t), now: s.now ?? Date.now() },
    // "Where is Strategy": beside a price the word is the company.
    { coins, unlisted } = take(sentence.replace(/\bStrategy\b(?! MSTR)/g, 'MSTR'), all);
  if (
    unlisted.length ||
    !askedIn(
      sentence,
      t,
      coins.map((c) => c.said.toLowerCase()),
    )
  )
    return null;
  const of = coins.map((c) => marketFor(x, c)),
    named = [...new Map(of.flatMap((m) => (m ? [[m.base, m] as const] : []))).values()];
  if (of.some((m) => !m) || named.length > 4) return null;
  const has = (body: string): boolean => w(body).test(t),
    own = (words: string | null): Fact | null => (words === null ? null : { words, own: true }),
    open = !s.unread && s.money !== null,
    prices = (): string | null => {
      const marks = named.map((m) => ({ m, at: look.mark(m.id) }));
      if (!marks.length || marks.some((k) => !k.at)) return null;
      const said = marks.map(({ m, at }) => `${m.base} ${x.de ? 'steht bei' : 'is at'} ${price(x, at!)}`),
        [a, b] = marks;
      return marks.length === 2
        ? `${listed(x, said)}, ${x.de ? 'ein Unterschied von' : 'a difference of'} ${price(x, abs(a!.at! - b!.at!))}.`
        : `${listed(x, said)}.`;
    };
  const yours = has("my|mine|mein(?:e[mnrs]?)?|i|i'm|im|ich|me|mir|we|unser\\w*"),
    held = named.map((m) => s.pos.find((p) => baseOf(p.market) === m.base) ?? null),
    asksPrice = has(
      "price\\w*|pric(?:y|ier)|preis\\w*|goldpreis|kurs|kostet|kosten|cost|trading|trades? at|teu(?:er|rer)|expensive|cheap\\w*|billig\\w*|above|below|over|under|über|unter|wo (?:\\S+ ){0,2}steht|where(?:'s| is| are)?(?: \\S+){1,5} (?:at|now|today|sitting|trading)|what(?:'s| is|s)(?: \\S+){1,4} at|an ounce|a barrel|unze|fass|wert|worth",
    );

  // "Am I winning", "how's my Bitcoin trade look", "how much of my own money is in my trades".
  const low = sentence.toLowerCase().replace(/[’‘`´]/g, "'"),
    mineIn =
      !has('coins?|münzen|spot') &&
      /(?:(?:how much|wie ?viel).*(?:did i put in|have i put in|is tied up|(?:my )?own money|money do i have in|money (?:is )?in (?:my )?(?:open )?(?:trades|positions)|margin (?:is|am|do) .*us|eingesetzt|eigenes geld|geld (?:steckt|liegt|ist) in|steckt in))(?!\p{L})/u.test(
        low,
      );
  if (open && s.pos.length && mineIn && !(named.length && !held.every(Boolean))) {
    const those = named.length ? held.flatMap((p) => (p ? [p] : [])) : s.pos,
      each1 = those.map((p) => {
        const at = look.mark(p.market);
        return p.iso ?? (at && p.lev > ZERO ? div(mul(p.size, at), p.lev) : null);
      });
    if (those.length === 1) return own(statusOf(x, those[0]!));
    if (each1.every((v) => v !== null)) {
      const sum = each1.reduce<Amount>((a, v) => a + v!, ZERO),
        parts = those.map((p, i) => `${trade(x, p)} ${cash(x, each1[i]!)}`).join(', ');
      return own(
        x.de
          ? `In deinen ${those.length} offenen Trades stecken zusammen ${cash(x, sum)} von deinem Geld: ${parts}.`
          : `${cash(x, sum)} of your own money is in your ${those.length} open trades: ${parts}.`,
      );
    }
  }
  if (open && !named.length && s.pos.length && /^\W*(?:so |and |und |hey |also )*(?:am i|are we|bin ich|sind wir) (?:currently |gerade |overall |even |insgesamt |still |noch )*(?:winning|losing|ahead|behind|green|red|in (?:the )?(?:green|red|black|profit|plus)|im (?:grünen|roten|plus|minus)|vorne|hinten)(?!\p{L})/u.test(low)) return own(s.pos.length === 1 ? statusOf(x, s.pos[0]!) : together(x, s.pos, 'all')); // prettier-ignore
  // "What's my whole account worth, open positions included": all of it, which `facts-more.ts` adds up.
  if (!named.length && has('(?:whole|entire|total|ganzes?|gesamtes?) (?:account|konto|portfolio|depot)') && has('worth|wert')) return null;
  // "Which of my open trades is making the most money": the one that is furthest up, and never the largest.
  if (!named.length && open && s.pos.length > 1 && has('which|welche[rnms]?|what') && has('most|meiste[nrs]?')) {
    const up = has('making|makes|earning|earns|winning|bringing|brings|bringt|bringen|verdient|gewinn\\w*|gewinnt|plus|profit\\w*|up'),
      down = has('losing|loses|lost|costing|costs|verliert|kostet|verlust\\w*|minus|down|red'),
      p = up !== down ? topOf(s.pos, (k) => k.profit, up) : null;
    if (p?.profit !== undefined && p.profit > ZERO === up) return own(statusOf(x, p));
  }
  // How much is free, and how many of something it buys.
  if (
    has(
      '(?:can|could) i (?:still |even )?(?:buy|get)|kann ich (?:\\S+ ){0,5}(?:kaufen|holen|kriegen)|free|frei(?:e[snmr]?)?|spare|verfügbar\\w*|available|spend|ausgeben|left (?:for|to)|money (?:do i have )?left|geld (?:noch )?übrig|leisten|afford|(?:not|\\w+n[\x27]t|nicht) (?:\\S+ ){0,2}(?:tied up|tied|locked up|locked|gebunden|in trades|in use|festgelegt)',
    ) &&
    has('money|cash|funds?|geld\\w*|guthaben|dollars?|konto|account|balance|spend|ausgeben|how much|wie ?viel\\w*|leisten|afford|was') &&
    !has('trade?s? (?:\\S+ )?free|risikofrei')
  ) {
    const free = s.money?.cash ?? null;
    if (free === null) return null;
    const says = x.de ? `Du hast ${cash(x, free)} frei für neue Trades` : `You have ${cash(x, free)} free for new trades`;
    if (named.length > 1) return null;
    if (named.length === 1) {
      const m = named[0]!,
        at = look.mark(m.id);
      if (!at || held[0]) return null;
      const n = div(free, at);
      return own(
        `${says}. ${m.base} ${x.de ? 'steht bei' : 'is at'} ${price(x, at)}${x.de ? `: Das reicht ohne Hebel und vor Gebühren für etwa ${figure(x, n, 2)} ${m.base}` : `: that buys about ${figure(x, n, 2)} ${m.base} without leverage, before fees`}.`,
      );
    }
    const whole = has('total|altogether|gesamt\\w*|insgesamt|in all|whole');
    return own(
      whole
        ? `${says}. ${x.de ? 'Dein Konto für Trades steht insgesamt bei' : 'Your trading account stands at'} ${cash(x, s.money!.equity)}${x.de ? '' : ' in all'}.`
        : `${says}.`,
    );
  }
  const stop = has(
      'stop(?:p|s|ps)?|stop[- ]?loss(?:es)?|sl|absicherung|protection|protective|schutz|safety net|sicherheitsnetz|fliegt (?:\\S+ ){0,6}raus|stopped',
    ),
    target = has('targets?|ziele?|take[- ]?profits?|tp|kursziel'),
    order = has(
      'orders?|auftr[aä]ge?|aufträge|kauf(?:order|auftrag)\\w*|verkaufs?(?:order|auftrag)\\w*|limit[- ]orders?|limits?|waiting|pending|wartet|warten|anything (?:in|resting)|auslösen',
    );
  // What waits, all of it or for one market.
  if (order && !stop && !target && open && !s.ordersUnread) {
    if (has('today|yesterday|gestern|filled|ausgeführt|history|last|letzte\\w*')) return null;
    return own(waiting(x, named, has('how far|wie (?:weit|far)|away|weg|entfernt|distance|abstand')));
  }
  if ((stop || target) && !(stop && has('ausgelöst|triggered|hit|sold|verkauft|erreicht')) && open && !order) {
    const what = stop ? 'stop' : 'target',
      none = has("no|without|lack\\w*|missing|don't|doesn't|dont|haven't|keine?[nr]?|ohne|fehlt|fehlen|not"),
      which = has('which|welche[rnms]?|any|gibt es|list|show|what (?:trades|positions)');
    if (named.length) {
      if (held.every(Boolean))
        return own(
          held.map((p) => (stop && target ? `${levelOf(x, p!, 'stop')} ${levelOf(x, p!, 'target')}` : levelOf(x, p!, what))).join(' '),
        );
      if (held.some(Boolean)) return null;
      return own(
        x.de
          ? `Du hast keinen offenen Trade in ${listed(
              x,
              named.map((m) => m.base),
            )}.`
          : `You have no open trade in ${listed(
              x,
              named.map((m) => m.base),
            )}.`,
      );
    }
    if (!s.pos.length) return null;
    if (s.pos.length === 1) return own(levelOf(x, s.pos[0]!, what));
    if (which && !(stop && target)) {
      const [with_, bare] = [s.pos.filter((p) => p[what]), s.pos.filter((p) => !p[what])],
        word = x.de ? (stop ? 'Stopp' : 'Ziel') : what,
        a = (list: readonly Pos[]): string =>
          listed(
            x,
            list.map((p) => (list === with_ ? `${trade(x, p)} (${price(x, p[what]!.price)})` : trade(x, p))),
          );
      if (none)
        return own(
          bare.length
            ? x.de
              ? `${bare.length} von ${s.pos.length} Trades ${bare.length === 1 ? 'hat' : 'haben'} ${stop ? 'keinen' : 'kein'} ${word}: ${a(bare)}.`
              : `${bare.length} of your ${s.pos.length} trades ${bare.length === 1 ? 'has' : 'have'} no ${word}: ${a(bare)}.`
            : x.de
              ? `Jeder deiner ${s.pos.length} Trades hat ${stop ? 'einen' : 'ein'} ${word}.`
              : `Each of your ${s.pos.length} trades has a ${word}.`,
        );
      return own(
        with_.length
          ? x.de
            ? `Einen ${word} ${with_.length === 1 ? 'hat' : 'haben'} ${a(with_)}.${bare.length ? ` Ohne: ${a(bare)}.` : ''}`.replace(
                /^Einen Ziel/,
                'Ein Ziel',
              )
            : `${a(with_)} ${with_.length === 1 ? 'has' : 'have'} a ${word}.${bare.length ? ` Without one: ${a(bare)}.` : ''}`
          : x.de
            ? `Keiner deiner Trades hat ${stop ? 'einen' : 'ein'} ${word}.`
            : `None of your trades has a ${word}.`,
      );
    }
    return null;
  }
  const lose = has('los(?:e|ing|er|ers|t)|down|red|underwater|minus|verlust\\w*|verlier\\w*|hinten|rot'),
    win = has('winn(?:er|ers|ing)|up|green|plus|gewinn\\w*|grün|in profit|vorne'),
    over =
      has(
        'yesterday|gestern|week|wochen?|neulich|recently|lately|closed|geschlossen\\w*|abgeschlossen\\w*|beendet\\w*|ended|in the end|(?:work|pay|paid|pan|turn)(?:ed)? (?:out|off)|(?:sich )?(?:gelohnt|aufgegangen|ausgezahlt)|(?:did|have) (?:i|we) (?:make|lose|lost|made|earn)|(?:cost|costed|earned?) me|earn me|(?:hab|habe) ich (?:\\S+ ){0,6}(?:gemacht|verloren|gelassen|gesetzt|verdient|gewonnen)|mich (?:\\S+ ){0,4}gekostet|mir (?:\\S+ ){0,4}gekostet|gekostet|i lost|i made|venture|what (?:became|happened)|became of|happened (?:to|with)|was wurde aus|geworden aus|wurde (?:\\S+ )?aus|passiert mit|did (?:\\S+ ){1,3}cost me',
      ) ||
      (has('when|wann') && (lose || win));
  if (
    over &&
    open &&
    !has('open|offen\\w*|unrealis\\w*|unrealiz\\w*|so far|yet|bis jetzt|bisher|best(?:er|e|es)?|worst|schlechtest\\w*|biggest|größt\\w*')
  ) {
    // "What did I make on gold", with the trade still open and nothing ended there: that one is meant.
    if (
      named.length === 1 &&
      held[0] &&
      !has('yesterday|gestern|week|wochen?|closed|geschlossen\\w*|abgeschlossen\\w*|beendet\\w*|ended')
    ) {
      const done = s.trades?.some((p) => baseOf(p.market) === named[0]!.base);
      if (s.trades && !done) return own(statusOf(x, held[0]));
    }
    return own(past(x, named, t));
  }
  if (!open) return named.length && asksPrice && !yours ? ((words) => (words ? { words, own: false } : null))(prices()) : null;

  const many =
      has('trades|positions?|positionen|bets|wetten|dinger[n]?|ones|stuff|meine?[nr]? offenen?|of mine|all') || has('which|welche[rs]?'),
    coin = has('coins?|münzen?|spot|tokens?|own|besitze?|holdings?');
  // One of all their trades: the best, the oldest, the largest.
  if (!named.length && s.pos.length && (many || has('trade|position|one|winner|loser|gewinner|verlierer|leverage|hebel'))) {
    const worth = (p: Pos): Amount | null => ((k) => k && mul(p.size, k))(look.mark(p.market)),
      big = has('biggest|largest|größte[rsn]?|groesste[rsn]?|highest|höchste[rsn]?|most|craziest|top|max'),
      pick =
        has('leverage|hebel|levered|gehebelt\\w*') ?
          big ? topOf(s.pos, (p) => p.lev, true) : has('lowest|smallest|least|niedrigste[rsn]?|kleinste[rsn]?') ? topOf(s.pos, (p) => p.lev, false) : undefined
        : has('oldest|longest|älteste[rsn]?|aelteste[rsn]?|first') ? topOf(s.pos, (p) => p.since, false)
        : has('newest|latest|neu(?:e)?ste[rsn]?|most recent|youngest|jüngste[rsn]?|last') ? topOf(s.pos, (p) => p.since, true)
        : has('best(?:e[rsn]?)?|am besten|hardest') || (big && win) ? topOf(s.pos, (p) => p.profit, true)
        : has('worst|schlechteste[rsn]?|am schlechtesten|schlimmste[rsn]?') || (big && lose) ? topOf(s.pos, (p) => p.profit, false)
        : big && has('own money|my money|eigene[sn]? gelde?s?|von mir|margin|collateral|einsatz') ? topOf(s.pos, (p) => p.iso ?? ((v) => v && p.lev > ZERO ? div(v, p.lev) : null)(worth(p)), true)
        : big ? topOf(s.pos, worth, true)
        : has('smallest|kleinste[rsn]?') ? topOf(s.pos, worth, false)
        : undefined; // prettier-ignore
    if (pick) return own(statusOf(x, pick));
    if (pick === null) return null;
    if (has('leverage|hebel'))
      return own(`${x.de ? 'Deine Hebel' : 'Your leverage'}: ${s.pos.map((p) => `${trade(x, p)} ${figure(x, p.lev)}×`).join(', ')}.`);
  }
  // "Which of my trades are short?"
  const [longs, shorts] = [has('longs?'), has('shorts?')];
  if (
    !named.length &&
    longs !== shorts &&
    has('which|welche[rnms]?|any|gibt es') &&
    has('trades|positions|positionen|mine|meine[rn]?|are|sind|shorts|longs') &&
    !stop &&
    !target
  ) {
    const list = s.pos.filter((p) => p.dir === (longs ? 1 : -1));
    return own(
      list.length
        ? list.length === 1
          ? statusOf(x, list[0]!)
          : list.some((p) => p.profit === undefined)
            ? `${listed(
                x,
                list.map((p) => trade(x, p)),
              )}.`
            : `${x.de ? `${list.length} deiner Trades sind` : `${list.length} of your trades are`} ${longs ? 'long' : 'short'}: ${list.map((p) => `${trade(x, p)} ${signed(x, p.profit!)}`).join(', ')}.`
        : x.de
          ? `Keiner deiner offenen Trades ist ${longs ? 'long' : 'short'}.`
          : `None of your open trades is ${longs ? 'long' : 'short'}.`,
    );
  }
  // "What's losing at the moment", "was ist gerade im Plus": each of them, by name.
  const only =
    /^ (?:and |und |so |also )?(?:what(?:'s| is|s)?|which(?: ones?)?(?: is| are)?|was|welche[rs]?)(?: (?:is|are|ist|sind|liegt|liegen|läuft|steht|stehen|of mine|von meinen|currently|gerade|aktuell|gerade so|right now))* (?:(?<l>losing(?: money)?|down|bleeding|under ?water|in (?:the )?red|im minus|im verlust|rot)|(?<w>winning|up|making (?:me )?money|in (?:the )?(?:green|profit|black)|im plus|im gewinn|grün))(?: (?:at the moment|right now|now|currently|today|gerade|aktuell|momentan|im moment|jetzt|ist|sind|liegt|steht))* $/u.exec(
      t,
    )?.groups;
  if (only && !named.length && s.pos.length) {
    const up = !!only['w'],
      list = s.pos.filter((p) => p.profit !== undefined && (up ? p.profit > ZERO : p.profit < ZERO));
    return own(
      list.length
        ? together(x, list, up ? 'win' : 'lose')
        : x.de
          ? `Gerade liegt keiner deiner Trades im ${up ? 'Plus' : 'Minus'}.`
          : `None of your trades is ${up ? 'winning' : 'losing'} right now.`,
    );
  }
  const amount = has(
      'profit|pnl|p&l|gain|loss|gewinn|verlust|result|ergebnis|plus|minus|up|down|unrealis\\w*|unrealiz\\w*|doing|stand|steh\\w*|steht|losing|winning|winners?|losers?|green|red|gebracht|made|gewinner\\w*|verlierer\\w*',
    ),
    openOnes = has('open|offen\\w*|unrealis\\w*|unrealiz\\w*|trades|positions|positionen|stuff');
  if (!named.length && !coin && amount && s.pos.length && (openOnes || has('bin ich|steh ich|steh(?:e)? ich'))) {
    const both = win && lose,
      ids = has('which|welche[rnms]?|winners?|losers?|gewinner\\w*|verlierer\\w*|(?:winning|losing) (?:trades|positions|ones)');
    // "Which one is furthest in the red": the one.
    if (
      !both &&
      (win || lose) &&
      has('am weitesten|am meisten|am tiefsten|am höchsten|am stärksten|the most|furthest|deepest|the deepest')
    ) {
      const p = topOf(s.pos, (k) => k.profit, win);
      if (p) return own(statusOf(x, p));
    }
    if (ids && !both && (win || lose)) {
      const list = s.pos.filter((p) => p.profit !== undefined && (win ? p.profit > ZERO : p.profit < ZERO));
      return own(
        list.length
          ? together(x, list, win ? 'win' : 'lose')
          : x.de
            ? `Gerade liegt keiner deiner Trades im ${win ? 'Plus' : 'Minus'}.`
            : `None of your trades is ${win ? 'winning' : 'losing'} right now.`,
      );
    }
    return own(together(x, s.pos, 'all'));
  }
  // The coins that are held, all or one.
  if (coin && (yours || has('own|spot coins')) && !(named.length && held.some(Boolean) && has('trade|position|long|short')))
    return own(owned(x, named));
  if (!named.length) {
    if (
      has(
        "what(?:'s| is| am| do)? (?:i'm |i am |i )?(?:currently )?(?:hold(?:ing)?|have open|have on)|what i'm holding|through what|was (?:hab|halte?) ich (?:\\S+ ){0,3}(?:offen|laufen|im depot)",
      )
    ) {
      const trades = s.pos.length ? together(x, s.pos, 'all') : x.de ? 'Du hast keinen offenen Trade.' : 'You have no open trade.';
      return own(trades && [trades, s.coins.length ? owned(x, []) : null].filter(Boolean).join(' '));
    }
    return null;
  }
  // One trade: how it stands, how large it is, with which leverage.
  const its = has('trade|trades|position|positionen|long|short|handel|wette|bet'),
    about = has(
      "trade|trades|position|long|short|bet|wette|deal|leverage|hebel|margin|doing|does|macht|made|made anything|läuft|laufen|up|down|plus|minus|profit|pnl|gewinn|verlust|gebracht|hinten|vorne|how (?:is|are|'s|s)|how's|hows|shares|aktien|groß|big|size|handel|thing|holding|halte|halten|ugly|under ?water|bringt|einbringt|gain|loss",
    );
  if (held.every(Boolean) && about && (its || !asksPrice || yours)) return own(held.map((p) => statusOf(x, p!)).join(' '));
  if (yours && !held.some(Boolean)) {
    const has1 = s.coins.some((c) => named.some((m) => m.base === baseOf(c.market)));
    if (has1) return own(owned(x, named));
    if (!asksPrice || about) {
      const last = s.trades?.find((p) => baseOf(p.market) === named[0]!.base),
        none = x.de
          ? `Du hast keinen offenen Trade in ${listed(
              x,
              named.map((m) => m.base),
            )}.`
          : `You have no open trade in ${listed(
              x,
              named.map((m) => m.base),
            )}.`;
      return own(last && last.result !== undefined && named.length === 1 ? `${none} ${past(x, named, t)}` : none);
    }
  }
  if (asksPrice || (about && !yours)) {
    const words = prices();
    // "How much are my ETH worth", held as a coin and as a trade: the coins are what has a worth.
    if (yours && has('worth|wert')) return own(owned(x, named));
    return words ? { words, own: false } : null;
  }
  return null;
}
