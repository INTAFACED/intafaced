/**
 * What the model on our server made of a sentence becomes lines that our own reader reads, so that the same form, the same sums and the same confirmation
 * follow as for a typed line. Nothing the model says is believed: it only names what was meant. Every amount is worked out here, and every figure,
 * market and direction has to stand in the sentence or in the account. What doesn't is asked.
 */
import type { SayFacts, SayOrder, SayRead } from '@intafaced/contracts/trade-say-procedures';
import type { Dec, Draft, Market, MarketId, Said } from '../../plug';
import type { HeardOrder, HeardSentence } from '../../plug/heard';
import { saidOf } from '../../base/command/markets';
import { plain } from '../../base/command/match';
import { NAMES, NAMED } from '../markets/words';
import { abs, div, mul, num, ONE, parse, text, toStep, ZERO, type Amount, type Look, type Mine, type Pos } from './seen';
import { doubtOf, LIKE, SAME } from './doubt';
import { asWritten, FRACTIONS, sumOf, wordsOf, type Words } from './words-of';

/** The rest of what is known of the account, which a typed line never needed. */
export interface Beside {
  readonly orders: readonly {
    readonly id: string;
    readonly market: MarketId;
    readonly side: 'buy' | 'sell';
    readonly size: Dec;
    readonly price: Dec | null;
    readonly role: 'entry' | 'close' | 'stop' | 'target' | null;
  }[];
  /** When each open trade was opened, for "my newest". */
  readonly opened: ReadonlyMap<MarketId, number>;
  readonly liquidation: ReadonlyMap<MarketId, Dec>;
  readonly ended: readonly {
    readonly market: MarketId;
    readonly side: 'long' | 'short';
    readonly result: Dec | null;
    readonly closedAt: number;
  }[];
}
export interface Seen {
  readonly mine: Mine;
  readonly look: Look;
  readonly all: readonly Market[];
  readonly beside: Beside;
}

const HUNDRED = 100n * ONE;
const share = (of: Amount, percent: Amount): Amount => mul(of, percent, 'floor') / 100n;
/** Down to a cent: never more than was said. */
const cents = (one: Amount): Amount => one - (one % (ONE / 100n));
/** For the model: as many digits as say something. */
const short = (one: Amount): string => {
  const whole = abs(one) / ONE;
  return num(one, whole >= 1000n ? 1 : whole >= 1n ? 4 : 8).replaceAll(',', '');
};

// ---------------------------------------------------------------- the names

interface Named {
  readonly name: string;
  readonly perp: Market | null;
  readonly coin: Market | null;
}
const kept = new WeakMap<readonly Market[], readonly Named[]>();
/** One name for each thing, however many markets it has here. */
function namesOf(all: readonly Market[]): readonly Named[] {
  let out = kept.get(all);
  if (!out) {
    const by = new Map<string, { name: string; perp: Market | null; coin: Market | null }>();
    // The exchange's own markets come first; a second one with the same ticker says where it is.
    for (const m of [...all].sort((a, b) => Number(a.id.includes(':')) - Number(b.id.includes(':')))) {
      if (m.kind === 'spot') {
        if (m.quote !== 'USDC') continue;
        const one = by.get(m.base);
        if (one) one.coin ??= m;
        else by.set(m.base, { name: m.base, perp: null, coin: m });
        continue;
      }
      const one = by.get(m.base);
      if (!one) by.set(m.base, { name: m.base, perp: m, coin: null });
      else if (!one.perp) one.perp = m;
      else by.set(m.id, { name: m.id.replace(/-[A-Z]+$/, ''), perp: m, coin: null });
    }
    kept.set(all, (out = [...by.values()]));
  }
  return out;
}
const calledOf = (m: Market): string | null => NAMED[m.id.replace(/-[A-Z]+$/, '')] ?? NAMED[m.base] ?? NAMES[m.base] ?? m.name;
/** What else people say, most of it only in German. */
const ALSO: Readonly<Record<string, string>> = {
  BNB: 'binance',
  LTC: 'lightcoin',
  NVDA: 'invidia invideo',
  CL: 'öl rohöl',
  BRENTOIL: 'öl',
  SILVER: 'silber',
  COPPER: 'kupfer',
  NATGAS: 'erdgas gas',
  PLATINUM: 'platin',
  GOOGL: 'google',
  SP500: 'sandp sundp snp spx spy',
  XYZ100: 'nasdaq naz nas ndx tech',
};

const callsOf = (m: Market): readonly string[] => [
  m.base.replace(/^k(?=[A-Z])/, ''),
  calledOf(m)?.replace(/ \(1000\)$/, '') ?? m.base,
  ...saidOf(m),
  ...(ALSO[m.base]?.split(' ') ?? []),
];
/** Names with a figure in them. */
const FIGURED = [
  'S&P 500',
  'S and P 500',
  'S und P 500',
  'SP500',
  'SPX 500',
  'SPX500',
  'US 500',
  'Nasdaq 100',
  'US Tech 100',
  'Russell 2000',
  'Nikkei 225',
  'Japan 225',
  'Magnificent 7',
  'Mag 7',
];
/** Money goes in, whether or not somebody says which. */
const SPENDS = /\b(?:dollars?|dollar\w*|usd\w*|bucks|worth|margin|einsatz|eigen\w*|tacken|kroten|mause|steine|okken)\b/;
/** They say that it goes in as their own money, and isn't the whole trade. */
const AS_MARGIN = /\b(?:margin\w*|einsatz\w*|einsetz\w*|eigen\w*|collateral|sicherheit\w*|own|stake)\b/;
/** The same of a sum in dollars. "10% of my money" only says which money. */
const OWN_MONEY = /\b(?:of mine|my (?:\w+ )?money|mein\w* (?:\w+ )?geld|von mir|put in|putting in)\b/;
const ownSaid = (words: Words): boolean => AS_MARGIN.test(words.said) || OWN_MONEY.test(words.said);
const FREE = /\b(?:free|frei\w*|available|verfugbar\w*|cash|left|leftover|rest\w*|spare|ubrig\w*|unused)\b/;
const ALL_OF_IT =
  /\b(?:all|alle\w*|total|entire|whole|everything|overall|account\w*|konto\w*|portfolio\w*|depot\w*|gesamt\w*|insgesamt|ganz\w*|equity|net worth|vermogen\w*|guthaben|balance|kapital\w*|capital)\b/;
/** More of the same. */
const MORE = /\b(?:more|another|new|add\w*|extra|mehr|noch|neue\w*|weitere\w*|nach\w*|dazu)\b/;
/** Words that point at something of their own. */
const THEIRS =
  /\b(?:my|mine|mein\w*|the (?:one|trade|position|coins?|winners?|losers?|long|short)|same|again|wieder|noch ?mals?|gleiche\w*|selbe\w*|dasselbe|last|letzte\w*|yesterday\w*|gestern\w*|\w+est|\w+ste[nmrs]?|previous|back in|back into|zuruck|more|mehr|add\w*|nach\w*|dazu|double|verdoppel\w*)\b/;
/** Whoever gets themselves three shares wants them to rise. */
const GETS = /\b(?:buy|kauf\w*|hol\w*|get me|grab|pick up|besorg\w*)\b/;
const ITSELF = /\b(?:actual|actually own|real|spot|physical\w*|wallet|echte\w*|physisch\w*|richtige\w*)\b/;
/** Words that tell a coin that lies there from an open trade in the same market. */
const WHICH =
  /\b(?:coins?|spot|real|echte\w*|wallet|physisch\w*|trades?|positions?|position\w*|long\w*|short\w*|lever\w*|hebel\w*|gehebelt\w*|\d+x|x|perps?|margin|profit\w*|gewinn\w*|plus|minus|loss\w*|verlust\w*|losing|losers?|win\w*|entry|einstand|stop\w*|target|ziel|hold\w*|halte|own|bought|gekauft|bags?|both|beide\w*|\w+est|\w+ste[nmrs]?)\b/;
/** "My biggest one": by what it is worth, or by the money in it. */
const BY_SIZE =
  /\b(biggest|largest|gro(?:ss|ß)te[nrsm]?|smallest|kleinste[nrsm]?)\b(?! (?:\w+ )?(?:win\w*|los\w*|gewinn\w*|verl\w*|leverage|hebel|profit|gain\w*|earn\w*|plus|minus|value|margin|einsatz|by|nach))/;
/** "The bad one": which of them, when more than one is? A word such as "worst" says it. */
const LOSING = /\b(?:bad|schlecht\w*|losing|loser|red|rot\w*|minus|down)\b/;
const WINNING = /\b(?:good|gut\w*|winning|winner|gewinner|green|grun\w*|plus)\b/;
const SINGLED =
  /\b(?:worst|best|most|least|only|one stock|first|last|\w+est|gro(?:ss|ß)te[nmrs]?|\w+ste[nmrs]?|einzige\w*|long\w*|short\w*|coins?|stocks?|shares?|aktien?|metal\w*|\d+x?|x|without|ohne|no)\b/;
/** Where a stop stands, said by its place on the price. */
const OF_PRICE =
  /\b(?:below|under\w*|beneath|above|over|unter\w*|uber\w*|dr(?:unter|uber)|dar(?:unter|uber)|away|weg|entfernt|from here|drop\w*|falls?|fall(?:en|t)|rise\w*|steig\w*|price|kurs\w*|preis\w*|entry|einstieg\w*|lower|higher|tiefer|hoher)\b/;
const isNamed = (n: Named, words: Words): boolean => callsOf((n.perp ?? n.coin)!).some((c) => words.names(c));

// ---------------------------------------------------------------- what goes along

/** Prices go along for what is held, what is followed, what the words can mean, and what is traded most. */
const WITH_PRICE = 60;

export function factsOf(s: Seen, sentence: string, here: MarketId | null, volume: ReadonlyMap<MarketId, number>): SayFacts {
  const { mine, look, all, beside } = s,
    names = namesOf(all),
    by = new Map(names.flatMap((n) => [n.perp, n.coin].flatMap((m) => (m ? [[m.id, n] as const] : [])))),
    of = (id: MarketId): string | undefined => by.get(id)?.name,
    words = wordsOf(sentence),
    mark = (id: MarketId | undefined): Amount | null => (id ? look.mark(id) : null),
    close = new Set<string | undefined>([
      ...mine.pos.map((p) => of(p.market)),
      ...mine.coins.map((c) => of(c.market)),
      ...beside.orders.map((o) => of(o.market)),
      ...beside.ended.map((e) => of(e.market)),
      ...mine.watch.map(of),
      here ? of(here) : undefined,
      ...[...volume].sort((a, b) => b[1] - a[1]).slice(0, WITH_PRICE).map(([id]) => of(id)), // prettier-ignore
    ]),
    called = new Set(names.filter((n) => isNamed(n, words)).map((n) => n.name));
  const trades = [...mine.pos].sort((a, b) => (beside.opened.get(a.market) ?? 0) - (beside.opened.get(b.market) ?? 0));
  const days = (at: number): number => Math.max(0, Math.floor(((mine.now ?? Date.now()) - at) / 86_400_000));
  return {
    markets: names.map((n) => {
      const m = (n.perp ?? n.coin)!,
        also = calledOf(m),
        price = close.has(n.name) || called.has(n.name) ? mark(m.id) : null;
      return {
        market: n.name,
        ...(also && also !== n.name ? { also: also.slice(0, 40) } : {}),
        ...(n.coin ? { coin: true as const } : {}),
        ...(price !== null ? { price: text(price) } : {}),
      };
    }),
    ...(here && of(here) ? { here: of(here)! } : {}),
    ...(mine.money ? { money: { all: short(mine.money.equity), free: short(freeOf(s) ?? ZERO) } } : {}),
    ...(mine.unread
      ? {}
      : {
          trades: trades.flatMap((p) => {
            const name = of(p.market),
              price = mark(p.market);
            if (!name || price === null || p.size <= ZERO) return [];
            const worth = mul(p.size, price),
              gone = beside.liquidation.get(p.market);
            return [
              {
                market: name,
                side: p.dir === 1 ? ('long' as const) : ('short' as const),
                size: text(p.size),
                value: num(worth, 2).replaceAll(',', ''),
                entry: short(div(p.cost, p.size)),
                leverage: text(p.lev),
                margin: num(marginOf(p), 2).replaceAll(',', ''),
                ...(p.profit !== undefined ? { profit: num(p.profit, 2).replaceAll(',', '') } : {}),
                ...(p.stop ? { stop: text(p.stop.price) } : {}),
                ...(p.target ? { target: text(p.target.price) } : {}),
                ...(gone ? { liquidation: short(parse(gone)) } : {}),
              },
            ];
          }),
          coins: mine.coins.flatMap((c) => {
            const name = of(c.market),
              price = mark(c.market);
            return name
              ? [
                  {
                    market: name,
                    amount: text(c.amount),
                    ...(price !== null ? { value: num(mul(c.amount, price), 2).replaceAll(',', '') } : {}),
                  },
                ]
              : [];
          }),
        }),
    orders: waiting(s).flatMap((o) => {
      const name = of(o.market);
      return name
        ? [
            {
              market: name,
              ...(by.get(o.market)?.coin?.id === o.market ? { coin: true as const } : {}),
              side: o.side,
              size: o.size,
              price: o.price!,
              does: o.role === null || o.role === 'entry' ? ('open' as const) : o.role,
            },
          ]
        : [];
    }),
    ended: beside.ended.slice(0, 10).flatMap((e) => {
      const name = of(e.market);
      return name && e.result !== null
        ? [{ market: name, side: e.side, result: num(parse(e.result), 2).replaceAll(',', ''), days: days(e.closedAt) }]
        : [];
    }),
  };
}
const marginOf = (p: Pos): Amount => (p.iso !== null ? p.iso : p.lev > ZERO ? div(p.cost, p.lev) : p.cost);
/** What they can still use, for a new trade as for a coin. */
const freeOf = (s: Seen): Amount | null => {
  const m = s.all.find((x) => x.kind === 'spot');
  return m ? (s.mine.money?.free(m, null, 'long') ?? null) : null;
};
/** The orders that wait at a price, in the order in which the model counts them. */
const waiting = (s: Seen): readonly Seen['beside']['orders'][number][] =>
  s.beside.orders.filter((o) => o.price !== null && s.look.market(o.market));

/** Which orders its numbers stand for. One of them may be gone by the time the answer comes. */
export const waitingIds = (s: Seen): readonly string[] => waiting(s).map((o) => o.id);

// ---------------------------------------------------------------- what comes back

/** It can't stand as an order: this is what has to be asked. */
class Ask extends Error {
  constructor(
    words: string,
    /** What each answer comes to, where that is known. */
    readonly orders: readonly SayOrder[] = [],
  ) {
    super(words);
  }
}
const ask = (words: string, orders?: readonly SayOrder[]): never => {
  throw new Ask(words, orders);
};
const plainSaid = (draft: Draft): Said => ({ draft, parts: [], problems: [], next: [] });

interface Reading {
  readonly s: Seen;
  readonly words: Words;
  /** Every figure of the account, for "back to where my stop was". */
  readonly known: ReadonlySet<Amount>;
  /** The figures an order was made of, to see afterwards which of the sentence's own nobody used. */
  readonly used: Set<Amount>;
  readonly all: readonly SayOrder[];
  readonly here: MarketId | null;
  /** The waiting orders as they were counted for the model. */
  readonly numbered: readonly string[];
  /** The person sees it as one of several answers and picks it, so nobody has to prove which one they meant. */
  readonly offered: boolean;
}

/** "One percent" written as 0.01. */
const hundredth = (r: Reading, v: Amount): boolean =>
  v < ONE && r.words.counted.some((x) => x.of === 'percent' && x.means.includes(v * 100n));

/** A figure they said or have, or a sum of such figures. Null: it comes from nowhere. */
function figure(r: Reading, typed: string | undefined): Amount | null {
  const one = typed === undefined ? null : sumOf(typed);
  // "2 percent of my free money", written out: the hundred is how percent are counted, and no figure of theirs.
  const percent = /^[\d.]+\*[\d.]+\/100$/.test((typed ?? '').replace(/\s/g, '')) && r.words.counted.some((x) => x.of === 'percent');
  if (!one || one.value < ZERO) return null;
  if (!one.of.every((v) => r.words.figures.has(v) || r.known.has(v) || (percent && v === HUNDRED) || hundredth(r, v))) return null;
  for (const v of one.of) r.used.add(hundredth(r, v) ? v * 100n : v);
  return one.value;
}

/** The same, where the account has nothing to give unless they point at it: twenty is the leverage of another trade, and no stop in percent. */
function toldOnly(r: Reading, typed: string | undefined): Amount | null {
  const v = figure(r, typed);
  return v === null || r.offered || LIKE.test(r.words.said) || sumOf(typed!)!.of.some((x) => r.words.figures.has(x)) ? v : null;
}

/** A price. "Down to 46" is 46,000 where the market stands near it. */
function priceSaid(r: Reading, typed: string, mark: Amount | null): Amount | null {
  const v = /^\d+000$/.test(typed) ? parse(typed) : null;
  if (v !== null && mark !== null && !r.words.figures.has(v) && r.words.figures.has(v / 1000n) && v * 2n > mark && v < mark * 2n) {
    r.used.add(v / 1000n);
    return v;
  }
  return toldOnly(r, typed);
}

/** Whether a figure is taken for what it was said of: "20 percent" is no 20 dollars, and "200 of my own" not the whole trade. */
function sized(r: Reading, o: SayOrder, v: Amount): void {
  if (r.offered) return;
  // Nor does the account hold a percentage.
  if (o.size_is?.startsWith('%') && toldOnly(r, o.size) === null) ask(o.do === 'close' ? 'How much of it?' : 'How much?');
  // A sum of the account is no amount they named, unless they speak of what they have.
  if (o.size_is !== 'proceeds' && !SAME.test(r.words.said) && !sumOf(o.size!)!.of.some((x) => r.words.figures.has(x) || hundredth(r, x)))
    ask('How much?');
  const all = r.words.counted.filter((x) => x.means.includes(v)),
    [t] = all;
  // "Half of it" is a share, and never 50 dollars.
  if (
    !t &&
    !o.size_is?.startsWith('%') &&
    v >= 20n * ONE &&
    FRACTIONS.some(([re, is]) => re.test(r.words.said) && is.split(' ').some((x) => parse(x) === v)) &&
    !/\b(?:fuffi|fuffz\w*|funfzi\w*|fuenfzi\w*|zwanzi\w*|zwanni|hunni|hundert\w*|hundred|fifty|twenty)\b/.test(r.words.said)
  )
    ask('How much of it?');
  if (all.length !== 1 || !t || !o.size_is || o.size_is === 'proceeds') return;
  const part = o.size_is.startsWith('%'),
    fits = part
      ? t.money === null && t.of !== 'units'
      : t.of !== 'percent' && !(o.size_is === 'units' ? t.money === 'dollars' : t.of === 'units' && t.money === null);
  if (!fits) ask(o.do === 'close' ? 'How much of it?' : 'How much?');
  // "20 link" and "300 of my xrp" are pieces.
  const after = ` ${plain(r.words.spoken.slice(t.at)).replace(/^[\d. ]+/, '')} `;
  if (
    !part &&
    o.size_is !== 'units' &&
    t.money === null &&
    !t.own &&
    o.markets?.length === 1 &&
    callsOf((things(r, o)[0]!.perp ?? things(r, o)[0]!.coin)!).some((c) =>
      [' ', ' of my ', ' von meine[nmr]? '].some((x) => new RegExp(`^${x}${plain(c)} `).test(after)),
    )
  )
    ask(
      `${num(v)} dollars, or ${num(v)} ${o.markets[0]!}?`,
      (['position', 'units'] as const).map((size_is) => ({ ...o, size_is })),
    );
  if (o.size_is === 'position' && t.own && (o.leverage !== undefined || (o.do === 'open' && o.what !== 'coin')))
    ask(
      `Is ${num(v)} your own money, or the whole trade?`,
      (['margin', 'position'] as const).map((size_is) => ({ ...o, size_is })),
    );
}

function things(r: Reading, o: SayOrder): readonly Named[] {
  const by = namesOf(r.s.all);
  return (o.markets ?? []).map(
    (said) =>
      by.find((n) => n.name === said) ??
      by.find((n) => n.name.toLowerCase() === said.toLowerCase()) ??
      ask(`“${said}” can’t be traded here.`),
  );
}
const nameOf = (r: Reading, id: MarketId): string => namesOf(r.s.all).find((n) => n.perp?.id === id || n.coin?.id === id)?.name ?? id;

/** What a stop or a target comes to, as our own reader takes it. */
function level(
  r: Reading,
  o: SayOrder,
  typed: string,
  what: 'stop' | 'target',
  at: { from: Amount; dir: 1 | -1; units: Amount | null; lev: Amount | null; market: Market; open: boolean },
): string {
  const t = typed.trim().toLowerCase(),
    say = what === 'stop' ? 'Where is the stop?' : 'Where is the target?';
  if (t === 'none') return 'none';
  if (t === 'entry') return what === 'stop' && at.open ? 'entry' : ask(say);
  const times = /^(.+?)\s*r$/.exec(t);
  if (times) return what === 'target' ? `${text(toldOnly(r, times[1]) ?? ask(say))}r` : ask(say);
  const way = what === 'stop' ? -at.dir : at.dir,
    away = (by: Amount): string => {
      const price = at.from + BigInt(way) * by;
      return price > ZERO ? text(toStep(at.market, price)) : ask(say);
    },
    dollars = /^(?:loss|gain|profit)\s+(.+)$/.exec(t);
  if (dollars) {
    const lost = toldOnly(r, dollars[1]);
    if (lost === null) return ask(say);
    return at.units && at.units > ZERO ? away(div(lost, at.units, 'floor')) : ask('How much do you want to put in?');
  }
  const ofMargin = /^(.+?)\s*%\s*of margin$/.exec(t);
  if (ofMargin) {
    const part = toldOnly(r, ofMargin[1]);
    if (part === null) return ask(say);
    return at.lev ? away(share(div(at.from, at.lev, 'floor'), part)) : ask('With what leverage?');
  }
  const percent = /^([\d.]+)\s*%$/.exec(t);
  if (percent) {
    const part = toldOnly(r, percent[1]) ?? ask(say),
      gone = at.lev === null ? ZERO : mul(part, at.lev, 'ceil');
    // "A 10 percent stop" at 10x: of the price it is the whole stake, of the money put in a tenth of it.
    if (
      !r.offered &&
      what === 'stop' &&
      gone >= 50n * ONE &&
      !OF_PRICE.test(r.words.said) &&
      (o.markets?.length ?? 0) < 2 &&
      r.all.length === 1
    )
      ask(
        gone < HUNDRED
          ? `${num(part)}% of the price, or of the money you put in?`
          : `At ${num(at.lev!)}x, ${num(part)}% of the price would take all the money you put in. Did you mean ${num(part)}% of that money?`,
        [{ ...o, stop: `${text(part)}% of margin` }, ...(gone < HUNDRED ? [{ ...o, stop: `${text(part)}%` }] : [])],
      );
    return `${text(part)}%`;
  }
  const price = priceSaid(r, t, at.from);
  if (price === null || price <= ZERO) return ask(say);
  const right = (price - at.from) * BigInt(way) > ZERO;
  // A stop that moved past the entry of an open trade is a fine thing, as long as the price isn't there yet.
  if (!right) ask(`The ${what} ${num(price)} is on the wrong side: ${at.market.base} is at ${num(at.from)}. Where should it be?`);
  return text(price);
}

/** What selling part of a trade or of a coin brings into the account, before fees. */
function proceeds(r: Reading, o: SayOrder): Amount {
  let sum = ZERO;
  for (const n of things(r, o)) {
    const coin = o.what === 'coin' ? r.s.mine.coins.find((c) => c.market === n.coin?.id) : undefined,
      p = o.what === 'coin' ? undefined : r.s.mine.pos.find((x) => x.market === n.perp?.id),
      mark = r.s.look.mark((coin ?? p)?.market ?? '');
    if (mark === null || !(coin || p)) return ask('Which money do you want to use?');
    const all = coin ? coin.amount : p!.size,
      part = closes(r, o, all, o.limit ? (figure(r, o.limit) ?? mark) : mark);
    if (coin) sum += mul(part, o.limit ? (figure(r, o.limit) ?? mark) : mark, 'floor');
    else {
      const whole = marginOf(p!) + (p!.profit ?? BigInt(p!.dir) * (mul(p!.size, mark, 'floor') - p!.cost));
      sum += (whole * part) / all;
    }
  }
  return sum > ZERO ? cents(sum) : ask('That sale brings nothing in. How much do you want to put in?');
}
/** How much of it they want to close, in the coin. */
function closes(r: Reading, o: SayOrder, all: Amount, price: Amount): Amount {
  if (o.size === undefined) return all;
  const n = figure(r, o.size) ?? ask('How much of it?');
  sized(r, o, n);
  const part =
    o.size_is === 'units'
      ? n
      : o.size_is === '% of it'
        ? share(all, n)
        : o.size_is === 'margin' || o.size_is === 'position'
          ? div(n, price, 'floor')
          : ask('How much of it?');
  return part > all + all / 200n ? ask(`That is more than you have: ${num(all, 6)}. How much of it?`) : part > all ? all : part;
}

function opens(r: Reading, o: SayOrder): string[] {
  const { s, words } = r;
  return things(r, o).map((n) => {
    // Who buys something that can't be held as a coin here gets it as a trade without borrowed money.
    const wants = !o.leverage && o.side !== 'short' && (o.what === 'coin' || (!n.coin && !words.long && o.side === 'long')),
      coin = wants && n.coin && (!o.stop || o.stop === 'none') && (!o.target || o.target === 'none') ? n.coin : null,
      m = coin ?? n.perp ?? ask(`${n.name} can only be bought as a coin here.`),
      mark = s.look.mark(m.id) ?? ask(`The price of ${n.name} isn’t known right now.`);
    // Who wants the thing itself is told that it can't be had here, and never gets something else without a word.
    if (!r.offered && wants && !n.coin && ITSELF.test(words.said))
      ask(`${n.name} can’t be held as a coin here, only traded. As a trade without borrowed money?`, [o]);
    // "Short it" may mean what they have, or what they were thinking of. "My biggest one" and "the same again" say it, and so does another wish of the same sentence.
    const known =
      (THEIRS.test(words.said) &&
        (s.beside.ended.some((e) => e.market === m.id) ||
          s.mine.pos.some((p) => p.market === m.id) ||
          s.mine.coins.some((c) => c.market === n.coin?.id))) ||
      r.all.some((x) => x !== o && x.markets?.includes(n.name));
    if (!r.offered && !isNamed(n, words) && !known && r.here !== m.id)
      ask(`Do you mean ${calledOf(m) ?? n.name}?`, [{ ...o, markets: [n.name] }]);
    // Nobody shorts a coin they buy. For a trade the way has to stand in their words.
    const both = (): never =>
      ask(
        `${calledOf(m) ?? n.name}: up or down?`,
        (['long', 'short'] as const).map((side) => ({ ...o, markets: [n.name], what: 'trade' as const, side })),
      );
    const side = o.side ?? (o.what === 'coin' || (GETS.test(words.said) && !words.down) ? 'long' : both()),
      dir = side === 'long' ? 1 : -1;
    const theirs =
      THEIRS.test(words.said) &&
      [...s.mine.pos, ...s.beside.ended].some((p) => p.market === m.id && ('dir' in p ? p.dir === dir : p.side === side));
    if (!r.offered && !theirs && (side === 'short' ? !words.down : !words.up && (words.down || !wants || !n.coin))) both();
    // "A hundred dollars margin" without a leverage: the one that this market is set to makes the size, so it stands in the order.
    const set = !wants && o.size_is === 'margin' && ownSaid(words) ? (s.mine.setting(m.id)?.lev ?? ask('With what leverage?')) : null;
    // More of a trade that is open goes in as that one stands: another leverage would change it as a whole.
    const adds = s.mine.pos.some((p) => p.market === m.id && p.dir === dir);
    const lev = o.leverage === undefined ? (wants && !coin && !adds ? ONE : set) : (toldOnly(r, o.leverage) ?? ask('With what leverage?'));
    if (lev !== null && m.maxLeverage !== null && lev > parse(String(m.maxLeverage)))
      ask(`${calledOf(m) ?? n.name} goes up to ${m.maxLeverage}x here. With what leverage?`, [{ ...o, leverage: String(m.maxLeverage) }]);
    const limit = o.limit === undefined ? null : (priceSaid(r, o.limit, mark) ?? ask('At what price?')),
      when = o.when_price === undefined ? null : (toldOnly(r, o.when_price) ?? ask('At what price?')),
      whenOn = o.when_market === undefined ? n : (things(r, { ...o, markets: [o.when_market] })[0] ?? n),
      from = limit ?? (when !== null && whenOn === n ? when : mark);
    if (limit !== null && (limit - mark) * BigInt(dir) > ZERO)
      ask(`${n.name} is at ${num(mark)}, so ${num(limit)} would ${side === 'long' ? 'buy' : 'sell'} at once. At what price?`);
    // One market holds one trade: against it, this only makes it smaller, and nothing is left for a stop or a target. Whoever says "buy tesla" may have forgotten it.
    if (
      !r.offered &&
      !coin &&
      s.mine.pos.some((p) => p.market === m.id && p.dir !== dir) &&
      !r.all.some((x) => (x.do === 'close' || x.do === 'flip') && (x.markets ?? []).includes(n.name))
    )
      ask(
        `You hold ${n.name} ${dir === 1 ? 'short' : 'long'}, and a ${side} makes that smaller first. Turn it round, or only make it smaller?`,
        [
          { do: 'flip', markets: [n.name] },
          { ...o, stop: undefined, target: undefined },
        ],
      );
    // "Short eth 2x" while an ether short is open: more of it, or that one with another leverage?
    if (
      !r.offered &&
      !coin &&
      lev !== null &&
      o.size === undefined &&
      limit === null &&
      when === null &&
      s.mine.pos.some((p) => p.market === m.id && p.dir === dir) &&
      !MORE.test(words.said)
    )
      ask(`You have a ${n.name} ${side} open already. Set that one to ${text(lev)}x, or open more?`, [
        { do: 'leverage', markets: [n.name], leverage: o.leverage },
        o,
      ]);
    const own = (dollars: Amount): Amount => (lev === null ? dollars : mul(dollars, lev, 'floor')),
      // A part of their money is a sum like any other: with a leverage it is the whole trade, unless they say that it goes in as their own.
      whole = (dollars: Amount): Amount => (AS_MARGIN.test(words.said) ? own(dollars) : dollars),
      free = s.mine.money?.free(m, lev, side) ?? null;
    let size: string | null = null,
      total: Amount | null = null;
    if (o.size !== undefined) {
      if (o.size_is === 'proceeds') {
        const source = r.all[(o.from ?? 0) - 1];
        if (!source || source === o || source.do !== 'close') ask('Which money do you want to use?');
        total = cents(whole(share(proceeds(r, source!), figure(r, o.size) ?? HUNDRED)));
        size = `$${text(total)}`;
      } else {
        const v = figure(r, o.size) ?? ask('How much?'),
          bare = words.counted.filter((x) => x.means.includes(v));
        sized(r, o, v);
        // "XRP long 50": nothing says whether that is dollars or coins, and both could be.
        if (
          !r.offered &&
          (o.size_is === 'position' || o.size_is === 'margin') &&
          bare.length === 1 &&
          bare[0]!.money === null &&
          !bare[0]!.spent &&
          // "With 200, no, make it 300" are dollars like the 200.
          !(words.corrects && words.counted.some((x) => x.spent || x.money !== null)) &&
          !SPENDS.test(words.said) &&
          free !== null &&
          div(mul(v, from, 'ceil'), lev ?? ONE, 'ceil') <= free
        )
          ask(
            `${num(v)} dollars, or ${num(v)} ${n.name}?`,
            (['position', 'units'] as const).map((size_is) => ({ ...o, markets: [n.name], size_is })),
          );
        if (o.size_is === 'units') {
          size = `exactly ${text(v)}`;
          total = mul(v, from, 'ceil');
          // "100 dogecoin" are five dollars, which is no order here. The same figure in dollars would be one.
          const least = parse(m.minValue);
          if (!r.offered && bare.length === 1 && bare[0]!.money === null && total < least && v >= least)
            ask(`${num(v)} ${n.name} come to ${dollars(total)}, and the smallest order is ${dollars(least)}. ${dollars(v)} of it?`, [
              { ...o, markets: [n.name], size_is: 'position' },
            ]);
        } else if (o.size_is === '% risk' && FREE.test(words.said))
          size = `risk ${text(cents(share(free ?? ask('Your money can’t be read right now. How much?'), v)))}`;
        // Without another word it is a part of everything, as in a typed line.
        else if (o.size_is === '$ risk' || o.size_is === '% risk') size = `risk ${text(v)}${o.size_is === '% risk' ? '%' : ''}`;
        else {
          // "20% of my money" is of what is free to one and of everything to another.
          if (
            !r.offered &&
            (o.size_is === '% of all'
              ? !ALL_OF_IT.test(words.said) || FREE.test(words.said)
              : o.size_is === '% of free' && v < HUNDRED && !FREE.test(words.said))
          )
            ask(
              `${num(v)}% of your free money, or of everything you have?`,
              (['% of free', '% of all'] as const).map((size_is) => ({ ...o, markets: [n.name], size_is })),
            );
          const base =
            o.size_is === '% of free'
              ? (free ?? ask('Your money can’t be read right now. How much?'))
              : o.size_is === '% of all'
                ? (s.mine.money?.equity ?? ask('Your money can’t be read right now. How much?'))
                : null;
          total = cents(base !== null ? whole(share(base, v)) : o.size_is === 'margin' ? own(v) : v);
          size = `$${text(total)}`;
        }
      }
      if (size && total !== null && total <= ZERO) ask('How much?');
      const needs = total === null ? null : lev === null || coin ? total : div(total, lev, 'floor');
      // What a sale brings in isn't there yet, and comes with it.
      if (needs !== null && free !== null && o.size_is !== 'proceeds' && (coin || lev !== null) && needs > free + brought(r, o))
        ask(`That needs ${dollars(needs)} and you have ${dollars(free)} free. How much should it be?`);
      // Nobody gets a leverage they didn't name only because their money isn't enough without one.
      if (
        !r.offered &&
        !coin &&
        lev === null &&
        total !== null &&
        o.size_is !== 'proceeds' &&
        o.size_is !== '$ risk' &&
        o.size_is !== '% risk' &&
        s.mine.money &&
        total > (s.mine.money.free(m, ONE, side) ?? total)
      ) {
        const has = s.mine.money.free(m, ONE, side)!,
          least = has > ZERO ? (total + has - 1n) / has : ZERO,
          most = m.maxLeverage === null ? null : BigInt(m.maxLeverage);
        ask(
          `${dollars(total)} is more than the ${dollars(has)} you have free. With leverage, or a smaller sum?`,
          least > 1n && (most === null || least <= most) ? [{ ...o, markets: [n.name], leverage: String(least) }] : [],
        );
      }
    }
    const at = {
        from,
        dir: dir as 1 | -1,
        units: total !== null ? div(total, from, 'floor') : null,
        lev: lev ?? s.mine.setting(m.id)?.lev ?? null,
        market: m,
        open: false,
      },
      stop = !coin && o.stop !== undefined ? level(r, o, o.stop, 'stop', at) : null,
      target = !coin && o.target !== undefined ? level(r, o, o.target, 'target', at) : null,
      line = [
        coin ? 'buy' : side,
        size?.startsWith('exactly') ? size : null,
        m.id,
        size?.startsWith('exactly') ? null : size,
        lev !== null && !coin ? `${text(lev)}x` : null,
        stop === null ? null : stop === 'none' ? 'no stop' : `stop ${stop}`,
        target === null || target === 'none' ? null : `target ${target}`,
        limit !== null ? `at ${text(limit)}` : null,
      ]
        .filter(Boolean)
        .join(' ');
    return when === null ? line : waits(r, whenOn, when, line);
  });
}
const dollars = (v: Amount): string => `$${num(v, 2)}`;
/** What the sales of the same sentence bring, for a purchase beside them. */
const brought = (r: Reading, o: SayOrder): Amount =>
  r.all.filter((x) => x !== o && x.do === 'close').reduce((sum, x) => sum + proceeds(r, x), ZERO);

function waits(r: Reading, on: Named, price: Amount, line: string): string {
  const m = (on.perp ?? on.coin)!,
    mark = r.s.look.mark(m.id) ?? ask(`The price of ${on.name} isn’t known right now.`);
  if (!isNamed(on, r.words) && !r.s.mine.pos.some((p) => p.market === m.id)) ask(`At what price of what?`);
  return `if ${m.id} ${price < mark ? 'falls' : 'rises'} to ${text(price)} ${line}`;
}

/** Whether what they have was named, or stands out by what they said of it. */
function held(r: Reading, o: SayOrder): readonly { n: Named; p: Pos | null; coin: Mine['coins'][number] | null }[] {
  const { mine } = r.s;
  const by = r.offered || o.what === 'coin' ? null : BY_SIZE.exec(r.words.said)?.[1],
    asked = o.markets?.length === 1 && !isNamed(things(r, o)[0]!, r.words) ? o.markets[0] : null;
  if (by && asked) {
    const small = /^[sk]/.test(by),
      way = r.words.said.includes('short') === r.words.long ? 0 : r.words.long ? 1 : -1,
      most = (of: (p: Pos) => Amount): string | null => {
        const [first] = mine.pos
          .filter((p) => !way || p.dir === way)
          .sort((a, b) => (of(a) === of(b) ? 0 : of(a) > of(b) === small ? 1 : -1));
        return first ? nameOf(r, first.market) : null;
      },
      worth = most((p) => mul(p.size, r.s.look.mark(p.market) ?? ZERO)),
      money = most(marginOf);
    if (worth && money && worth !== money)
      ask(
        `${small ? 'Smallest' : 'Biggest'} by what it is worth (${worth}), or by your own money in it (${money})?`,
        [worth, money].map((m) => ({ ...o, markets: [m] })),
      );
  }
  // Its own name isn't there, so what they said of it has to fit this trade alone.
  const good = WINNING.test(r.words.said);
  if (asked && !r.offered && o.what !== 'coin' && good !== LOSING.test(r.words.said) && !SINGLED.test(r.words.said)) {
    const fit = mine.pos
      .filter((p) => p.profit !== undefined && (good ? p.profit > ZERO : p.profit < ZERO))
      .map((p) => nameOf(r, p.market));
    if (fit.length > 1 && fit.includes(asked))
      ask(
        'Which one?',
        fit.map((m) => ({ ...o, markets: [m] })),
      );
  }
  const all = things(r, o).map((n) => {
    const p = mine.pos.find((x) => x.market === n.perp?.id) ?? null,
      coin = mine.coins.find((c) => c.market === n.coin?.id) ?? null;
    if (mine.unread && !p && !coin) ask('Your account can’t be read right now.');
    if (o.what === 'coin' ? !coin : !p) ask(o.what === 'coin' ? `You hold no ${n.name} coins.` : `You have no open ${n.name} trade.`);
    const of = o.size_is === 'units' && o.size !== undefined ? figure(r, o.size) : null;
    if (
      !r.offered &&
      o.do === 'close' &&
      p &&
      coin &&
      isNamed(n, r.words) &&
      !WHICH.test(r.words.said) &&
      of !== (o.what === 'coin' ? coin.amount : p.size)
    )
      ask(
        `Your open ${n.name} trade, or your ${n.name} coins?`,
        (['trade', 'coin'] as const).map((what) => ({ ...o, markets: [n.name], what })),
      );
    return { n, p: o.what === 'coin' ? null : p, coin: o.what === 'coin' ? coin : null };
  });
  return all.length ? all : ask('Which one?');
}

/** "3%" as the price that it comes to. */
const priceOf = (l: { mark: Amount; dir: number; m: Market }, typed: string, way: 1 | -1 = -1): string =>
  typed.endsWith('%') ? text(toStep(l.m, l.mark + BigInt(l.dir * way) * share(l.mark, parse(typed.slice(0, -1))))) : typed;

/** One wish as lines for our own reader, or as a draft where no line can say it exactly. */
function one(r: Reading, o: SayOrder): readonly (string | Draft)[] {
  const { s } = r;
  switch (o.do) {
    case 'open':
      return opens(r, o);
    case 'close': {
      const all = held(r, o),
        when = o.when_price === undefined ? null : (toldOnly(r, o.when_price) ?? ask('At what price?')),
        limit = o.limit === undefined ? null : (toldOnly(r, o.limit) ?? ask('At what price?'));
      if (all.length > 1 && o.what !== 'coin' && limit === null && when === null && (o.size === undefined || o.size_is === '% of it')) {
        const part = o.size === undefined ? HUNDRED : (figure(r, o.size) ?? ask('How much of each?'));
        return [{ do: 'close all', only: all.map((x) => x.p!.market), ...(part < HUNDRED ? { share: text(part / 100n) } : {}) }];
      }
      if (all.length > 1 && o.size_is !== '% of it' && o.size !== undefined) ask('How much of each?');
      return all.flatMap(({ n, p, coin }) => {
        const id = (p ?? coin)!.market,
          mark = s.look.mark(id) ?? ask(`The price of ${n.name} isn’t known right now.`),
          dir = p?.dir ?? 1;
        if (limit !== null && (limit - mark) * BigInt(dir) < ZERO)
          ask(`${n.name} is at ${num(mark)}, so ${num(limit)} would close it at once. Is ${num(limit)} meant as a stop?`);
        const size = p ? p.size : coin!.amount;
        closes(r, o, size, limit ?? mark);
        const v = o.size === undefined ? null : figure(r, o.size)!,
          part =
            v === null || (o.size_is === '% of it' && v === HUNDRED)
              ? ''
              : o.size_is === '% of it'
                ? `${text(v)}% `
                : o.size_is === 'units'
                  ? `exactly ${text(v)} `
                  : `$${text(v)} `,
          stop =
            p && o.stop !== undefined
              ? level(r, o, o.stop, 'stop', { from: mark, dir, units: size, lev: p.lev, market: s.look.market(id)!, open: true })
              : null,
          target =
            p && o.target !== undefined
              ? level(r, o, o.target, 'target', { from: mark, dir, units: size, lev: p.lev, market: s.look.market(id)!, open: true })
              : null,
          line = `${coin ? 'sell' : 'close'} ${part}${id}${limit !== null ? ` at ${text(limit)}` : ''}`,
          whenOn = o.when_market === undefined ? n : things(r, { ...o, markets: [o.when_market] })[0]!;
        // "Half off, stop to entry" is one order here.
        if (p && part && stop !== null && !/%|none/.test(stop) && target === null && limit === null && when === null)
          return [`${line} stop ${stop}`];
        return [
          when === null ? line : waits(r, whenOn, when, line),
          ...(stop !== null || target !== null
            ? [
                `${id}${stop === null ? '' : stop === 'none' ? ' no stop' : ` stop ${stop}`}${target === null ? '' : target === 'none' ? ' no target' : ` target ${target}`}`,
              ]
            : []),
        ];
      });
    }
    case 'flip':
      if (o.size !== undefined || o.leverage !== undefined || o.stop !== undefined || o.target !== undefined)
        ask('Turning a trade round keeps its size and its leverage. Turn it round just as it is?');
      return held(r, { ...o, what: 'trade' }).map((x) => `flip ${x.p!.market}`);
    case 'protect': {
      const all = held(r, { ...o, what: 'trade' });
      if (o.stop === undefined && o.target === undefined) ask('Where is the stop?');
      const lines = all.map(({ p }) => {
        const m = s.look.market(p!.market)!,
          // "Turn it round and put a stop at 370": by then it runs the other way.
          turned = r.all.some((x) => x.do === 'flip' && x !== o && things(r, x).some((n) => n.perp?.id === m.id)),
          dir = turned ? (p!.dir === 1 ? -1 : 1) : p!.dir,
          mark = s.look.mark(m.id) ?? ask(`The price of ${m.base} isn’t known right now.`),
          entry = div(p!.cost, p!.size),
          // Dollars and a part of the own money count from what was paid, a percentage of the price from the price of now.
          at = (typed: string) => ({
            from: /loss|gain|profit|margin/i.test(typed) ? entry : mark,
            dir: dir as 1 | -1,
            units: p!.size,
            lev: p!.lev,
            market: m,
            open: !turned,
          }),
          stop = o.stop === undefined ? null : level(r, o, o.stop, 'stop', at(o.stop)),
          target = o.target === undefined ? null : level(r, o, o.target, 'target', at(o.target));
        return { id: m.id, stop, target, mark, dir, m, turned };
      });
      if (lines.length > 1 && lines.every((l) => l.stop !== null && l.stop !== 'none' && l.stop !== 'entry' && l.target === null))
        return [
          {
            do: 'protect all',
            stops: lines.map((l) => ({
              market: l.id,
              stop: priceOf(l, l.stop!),
            })),
          },
        ];
      return lines.map((l) =>
        l.turned
          ? {
              do: 'protect' as const,
              market: l.id,
              stop: l.stop === null ? 'keep' : priceOf(l, l.stop),
              target: l.target === null ? 'keep' : priceOf(l, l.target, 1),
            }
          : `${l.id}${l.stop === null ? '' : l.stop === 'none' ? ' no stop' : ` stop ${l.stop}`}${l.target === null ? '' : l.target === 'none' ? ' no target' : ` target ${l.target}`}`,
      );
    }
    case 'leverage': {
      return held(r, { ...o, what: 'trade' }).map(({ p, n }) => {
        // "Double the leverage" is worked out here.
        const lev =
          /\b(?:doubl\w*|verdoppel\w*)\b/.test(r.words.said) && o.leverage && sumOf(o.leverage)?.value === p!.lev * 2n
            ? p!.lev * 2n
            : (toldOnly(r, o.leverage ?? o.size) ?? ask('What leverage?'));
        const most = s.look.market(p!.market)!.maxLeverage;
        if (most !== null && lev > parse(String(most))) ask(`${n.name} goes up to ${most}x here. What leverage?`);
        return `${p!.market} ${text(lev)}x`;
      });
    }
    case 'add margin':
    case 'take margin': {
      const base = o.size_is === '% of free' ? freeOf(s) : null,
        v = figure(r, o.size) ?? (o.size_is === 'proceeds' ? HUNDRED : ask('How much?')),
        much = text(
          o.size_is === '% of free'
            ? cents(share(base ?? ask('How much?'), v))
            : o.size_is === 'proceeds'
              ? cents(share(proceeds(r, r.all[(o.from ?? 0) - 1] ?? ask('How much?')), v))
              : v,
        );
      return held(r, { ...o, what: 'trade' }).map(({ p }) =>
        o.do === 'add margin' ? `add ${much} margin to ${p!.market}` : `take ${much} margin out of ${p!.market}`,
      );
    }
    case 'cancel':
    case 'change': {
      const open = waiting(s),
        ids = o.markets?.length ? things(r, o).flatMap((n) => [n.perp?.id, n.coin?.id]) : null,
        fits =
          o.order !== undefined
            ? open.filter((x) => x.id === r.numbered[o.order! - 1])
            : ids
              ? open.filter((x) => ids.includes(x.market))
              : open;
      if (!fits.length) ask(open.length ? 'Which of your waiting orders?' : 'You have no waiting order.');
      if (o.do === 'cancel')
        return [
          {
            do: 'cancel',
            orders: fits.length === s.beside.orders.length ? 'all' : fits.map((x) => x.id),
            ...(fits.length === 1 ? { market: fits[0]!.market } : {}),
          },
        ];
      if (fits.length > 1) ask('Which of your waiting orders?');
      const order = fits[0]!,
        mark = s.look.mark(order.market),
        price = o.limit === undefined ? null : (priceSaid(r, o.limit, mark) ?? ask('At what price?')),
        size = o.size === undefined ? null : (figure(r, o.size) ?? ask('How much?'));
      if (price === null && size === null) ask('What should be different?');
      if (o.stop !== undefined || o.target !== undefined)
        ask('A stop on a waiting order goes in with a new one. What should be different?');
      if (price !== null && mark !== null && (order.side === 'buy' ? price > mark : price < mark))
        ask(`${nameOf(r, order.market)} is at ${num(mark)}, so that would fill at once. At what price?`);
      const units =
        size === null
          ? null
          : o.size_is === '% of it'
            ? share(parse(order.size), size)
            : o.size_is === 'units' || o.size_is === undefined
              ? size
              : div(size, price ?? parse(order.price!), 'floor');
      return [
        {
          do: 'change order',
          orderId: order.id,
          ...(price !== null ? { price: text(price) } : {}),
          ...(units !== null ? { size: text(units) } : {}),
        },
      ];
    }
    case 'alert': {
      const n = things(r, o)[0] ?? ask('Which market?'),
        m = (n.perp ?? n.coin)!;
      if (!isNamed(n, r.words) && !s.mine.pos.some((p) => p.market === m.id) && r.here !== m.id)
        ask(`Do you mean ${calledOf(m) ?? n.name}?`);
      return [`alert ${m.id} ${text(toldOnly(r, o.when_price ?? o.limit) ?? ask('At what price?'))}`];
    }
  }
}

/** Every figure of the account that went along. */
function knownOf(facts: unknown): Set<Amount> {
  const out = new Set<Amount>();
  const add = (x: unknown): void => {
    if (typeof x === 'string') {
      if (/^-?\d+(?:\.\d+)?$/.test(x)) out.add(abs(parse(x)));
    } else if (x && typeof x === 'object') for (const v of Object.values(x)) add(v);
  };
  add(facts);
  return out;
}

/** "Your ether is worth {0.6*1580} dollars": the sum is worked out here, and a figure that comes from nowhere makes the answer none. */
function answerOf(r: Reading, say: string): string | null {
  let good = true;
  const fine = (v: Amount): boolean => r.words.figures.has(v) || r.known.has(v);
  // A figure outside of the braces is one of the account, perhaps with fewer digits.
  const stands = (typed: string): boolean => {
    // "42,759" is a price of 42.759 in German and forty two thousand in English: one of them has to be there.
    return [
      typed.replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1').replace(',', '.'),
      typed.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.'),
    ].some((plain) => {
      const v = /^\d{1,24}(?:\.\d{1,18})?$/.test(plain) ? parse(plain) : null,
        places = plain.split('.')[1]?.length ?? 0;
      return (
        v !== null && (fine(v) || v <= 12n * ONE || v === HUNDRED || [...r.known].some((k) => abs(k - v) * 10n ** BigInt(places) <= ONE))
      );
    });
  };
  // "S&P 500" is a name.
  const bare = namesOf(r.s.all).reduce(
    (t, n) =>
      [n.name, calledOf((n.perp ?? n.coin)!)].reduce<string>(
        (x, name) => (name && /\d/.test(name) ? x.replace(asWritten(name), ' ') : x),
        t,
      ),
    say,
  );
  if ([...bare.replace(/\{[^{}]*\}/g, ' ').matchAll(/\d+(?:[.,]\d+)*/g)].some(([one]) => !stands(one))) return null;
  // The account's own figures are written as everywhere else in the app: 47500 is 47,500.
  const grouped = say.replace(/\{[^{}]*\}|(?<![\d.,])\d{4,}(?:\.\d+)?(?![\d.,]*\d)/g, (x) =>
    x.startsWith('{') || !r.known.has(parse(x)) ? x : x.replace(/^\d+/, (whole) => whole.replace(/\B(?=(?:\d{3})+$)/g, ',')),
  );
  const out = grouped.replace(/\{([^{}]*)\}/g, (_, typed: string) => {
    const sum = sumOf(typed);
    if (!sum || !sum.of.every((v) => fine(v) || v === HUNDRED || v < 13n * ONE)) return ((good = false), '');
    return num(sum.value, abs(sum.value) >= ONE ? 2 : 6);
  });
  return good && !/[{}]/.test(out) ? out.trim() : null;
}

/** Part of a trade closed and its stop moved to a price: our own reader has one order for both, which sends them together. */
const oneOfTwo = (all: readonly SayOrder[]): readonly SayOrder[] => {
  const moved = new Set<SayOrder>();
  return all
    .map((o) => {
      const [market, ...others] = o.markets ?? [],
        stop =
          o.do === 'close' &&
          o.what !== 'coin' &&
          market &&
          !others.length &&
          o.size !== undefined &&
          o.stop === undefined &&
          o.target === undefined &&
          o.limit === undefined &&
          o.when_price === undefined
            ? all.find(
                (x) =>
                  x.do === 'protect' &&
                  x.markets?.length === 1 &&
                  x.markets[0] === market &&
                  x.target === undefined &&
                  x.stop !== undefined &&
                  !/%|r$|loss|gain|none/i.test(x.stop),
              )
            : undefined;
      if (!stop) return o;
      moved.add(stop);
      return { ...o, stop: stop.stop };
    })
    .filter((o) => !moved.has(o));
};

export function heardOf(
  s: Seen,
  facts: SayFacts,
  sentence: string,
  here: MarketId | null,
  given: SayRead,
  numbered = waitingIds(s),
): HeardSentence {
  const words = wordsOf(sentence, FIGURED),
    read = {
      ...given,
      orders: given.orders.map((o): SayOrder => {
        // "Sell my coins" is all of them, whether or not the model says so.
        if (o.do === 'close' && o.size_is === '% of it' && o.size === '100' && !words.figures.has(HUNDRED))
          return { ...o, size: undefined, size_is: undefined };
        // "Long eth with 40 dollars, 5x" is a trade of 40 dollars, as in a typed line. Only who says that it is their own money gets five times that.
        if (o.do === 'open' && o.size_is === 'margin' && o.leverage !== undefined && !ownSaid(words)) return { ...o, size_is: 'position' };
        return o;
      }),
    },
    r: Reading = { s, words, known: knownOf(facts), used: new Set(), all: read.orders, here, numbered, offered: false };
  if (read.kind === 'nothing') return { is: 'nothing' };
  if (read.kind === 'answer') {
    const say = answerOf(r, read.say);
    return say ? { is: 'answer', say } : { is: 'off' };
  }
  const orders: HeardOrder[] = [],
    asks: Ask[] = [];
  const made = (o: SayOrder, on: Reading): readonly HeardOrder[] =>
    one(on, o).map((x) => (typeof x === 'string' ? { line: x } : { line: '', said: plainSaid(x) }));
  /** What an answer comes to. One that can't stand is left out: then it is only asked. */
  const offered = (all: readonly SayOrder[], known = r.known): readonly HeardOrder[] =>
    all.flatMap((o) => {
      try {
        return made(o, { ...r, all, known, offered: true });
      } catch (e) {
        if (e instanceof Ask) return [];
        throw e;
      }
    });
  // A question without a word in it, and one order: that order goes through the same checks as any other, and they ask what is open.
  if (read.kind === 'ask' && (read.say.trim() || read.orders.length !== 1)) {
    // Each order is one of the answers. Where they don't pair up, only the words are offered.
    const pairs = !read.replies.length || read.orders.length === read.replies.length ? offered(read.orders) : [];
    return { is: 'ask', say: answerOf(r, read.say) || 'What do you mean?', orders: pairs, replies: pairs.length ? [] : read.replies };
  }
  for (const o of oneOfTwo(read.orders)) {
    try {
      orders.push(...made(o, r));
    } catch (e) {
      if (!(e instanceof Ask)) throw e;
      asks.push(e);
    }
  }
  const first = asks[0];
  if (first)
    return {
      is: 'ask',
      say: first.message,
      orders: [
        ...offered(
          first.orders,
          new Set([...r.known, ...first.orders.flatMap((o) => (o.leverage && /^\d+$/.test(o.leverage) ? [parse(o.leverage)] : []))]),
        ),
        ...orders,
      ],
      replies: [],
    };
  if (!orders.length) return { is: 'off' };
  const about = new Set(read.orders.flatMap((o) => o.markets ?? [])),
    theirs = knownOf({
      markets: [],
      trades: facts.trades?.filter((t) => about.has(t.market)),
      coins: facts.coins?.filter((c) => about.has(c.market)),
      orders: facts.orders?.filter((o, i) => about.has(o.market) || read.orders.some((x) => x.order === i + 1)),
    });
  const by = (id: MarketId): string => nameOf(r, id),
    mine = [...s.mine.pos, ...s.mine.coins, ...waiting(s), ...s.beside.ended].map((x) => x.market),
    line = ` ${words.said} `;
  const doubt = doubtOf({
    words,
    orders: read.orders,
    used: r.used,
    theirs,
    named: [...new Set(mine.map(by))].filter(
      (n) =>
        n !== 'NEAR' &&
        callsOf(s.look.market(mine.find((id) => by(id) === n)!)!).some((c) => c.length > 2 && line.includes(` ${plain(c)} `)),
    ),
    markets: new Set([
      ...read.orders.flatMap((o) => [...(o.markets ?? []), ...(o.when_market ? [o.when_market] : [])]),
      ...read.orders.flatMap((o) =>
        o.do === 'cancel' || o.do === 'change'
          ? waiting(s)
              .filter((x) => (o.order ? x.id === numbered[o.order - 1] : !o.markets?.length))
              .map((x) => by(x.market))
          : [],
      ),
    ]),
    both: new Set(s.mine.coins.map((c) => by(c.market)).filter((n) => s.mine.pos.some((p) => by(p.market) === n))),
    held: new Set([...s.mine.coins, ...s.mine.pos.filter((p) => p.dir === 1)].map((x) => by(x.market))),
    open: s.mine.pos.map((p) => ({ name: by(p.market), dir: p.dir })),
  });
  if (doubt) return { is: 'ask', say: doubt.say, orders: doubt.orders ? offered(doubt.orders) : orders, replies: [] };
  return { is: 'orders', orders };
}
