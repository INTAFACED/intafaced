/**
 * What the model on our server made of a sentence becomes lines that our own reader reads, so that the same form, the same sums and the same confirmation
 * follow as for a typed line. The model says what was meant, and that isn't guessed again here from single words. What is held to is what must never
 * happen: a figure that nobody said and the account doesn't hold, more money than was said, a market nobody named, the other direction, something they
 * said that got lost. Then it is asked, and nothing stands ready before it is answered. Every amount is worked out here.
 */
import type { SayFacts, SayOrder, SayRead } from '@intafaced/contracts/trade-say-procedures';
import type { Dec, Draft, Market, MarketId, Said, Trade } from '../../plug';
import { NO_STOP, SAME_STOP, type HeardOrder, type HeardSentence } from '../../plug/heard';
import { saidOf } from '../../base/command/markets';
import { plain } from '../../base/command/match';
import { NAMES, NAMED } from '../markets/words';
import { abs, div, levelFor, mul, num, ONE, parse, text, toStep, ZERO, type Amount, type Look, type Mine, type Pos } from './seen';
import { doubtOf, LIKE, SAME, type Doubt } from './doubt';
import { termsOf } from '../../base/command/terms';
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
    readonly stop: Dec | null;
    readonly target: Dec | null;
    /** When it was placed. Null: nobody knows. */
    readonly at: number | null;
  }[];
  /** When each open trade was opened, for "my newest". */
  readonly opened: ReadonlyMap<MarketId, number>;
  readonly liquidation: ReadonlyMap<MarketId, Dec>;
  /** What a coin cost, by its name. */
  readonly bought: ReadonlyMap<string, { readonly price: Dec; readonly at: number }>;
  readonly ended: readonly Pick<Trade, 'market' | 'side' | 'size' | 'entry' | 'exit' | 'result' | 'openedAt' | 'closedAt'>[];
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
  AAPL: 'apfel',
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
/** Dollars are spoken of, whether or not they stand beside the figure. */
const SPENDS = /\b(?:dollars?|dollar\w*|usd\w*|bucks|worth|margin|einsatz|eigen\w*|tacken|kroten|mause|steine|okken)\b/;
/** Words that say nothing of whose money it is: the figure, the currency, what is done with it. */
const NOBODYS =
  /\b(?:\d+|x|dollars?|dollar\w*|usd\w*|bucks|with|for|put|in|into|on|at|a|an|the|of|mit|fur|rein|auf|setz\w*|steck\w*|von|die|den|das|um|hundred|thousand|hundert|tausend|und|and|times|fach|leverage|hebel|long|short|buy|kauf\w*)\b/g;
/** They say that it goes in as their own money, and isn't the whole trade. */
const AS_MARGIN = /\b(?:margin\w*|marge\w*|einsatz\w*|eigen\w*|collateral|own money|my own)\b/;
/** Money put on something: these say nothing of up or down. "In two minutes" doesn't either. */
const ONTO =
  /\b(?:i d like|would like|want|have|own|put|stick|throw|drop|chuck|toss|spend|get|in|into|will|mocht\w*|hatt\w*|gern\w*|setz\w*|tu\w*|hau\w*|pack\w*|steck\w*|leg\w*|gib|nehm\w*|nimm)\b/g;
/** More of the same. */
const MORE = /\b(?:more|another|new|add\w*|extra|mehr|noch|neue\w*|weitere\w*|nach\w*|dazu)\b/;
/** Words that point at something of their own, and at what stands on the screen. */
const THEIRS =
    /\b(?:my|mine|mein\w*|(?:the|that|those|den|dem|der) (?:one|trade|position|coins?|winners?|losers?|long|short|andere\w*)|same|again|wieder|noch ?mals?|gleiche\w*|(?:d\w\w)?selbe\w*|last|letzte\w*|yesterday\w*|gestern\w*|\w+est|\w+ste[nmrs]?|previous|back in|back into|zuruck|more|mehr|add\w*|nach\w*|dazu|double|verdoppel\w*)\b/,
  POINTS = /\b(?:this|that|it|here|dies\w*|das|den|hier|davon|es)\b/;
/** What a trade has made. */
const GAINED = /\b(?:profits?|gains?|winnings|gewinn\w*|made|makes|earned|gemacht|verdient|eingebracht|abgeworfen)\b/;
/** "The margin that comes free there": what they had put in, and not what it made. */
const PUT_IN =
  /\b(?:margin|marge|einsatz|collateral|eigene[nms]? (?:geld|kapital)|own money)\b(?: \w+){0,3} (?:frei\w*|free[sd]?|releas\w*|back|zuruck|drin|in it)\b/;
/** What the page shows, and not only something spoken of. */
const SHOWN = /\b(?:this|these|here|dies\w*|hier\w*)\b/;
/** An open trade is meant, and no order that waits. */
const TRADED = /\b(?:trades?|positions?|position\w*|open|offene\w*|running|laufende\w*)\b/;
/** Orders that wait are left where they are. */
const LEAVES = /\b(?:leav\w*|lass\w*|waiting|wart\w*|can sell|verkaufen kann)\b/;
const FREE = /\b(?:free|frei\w*|available|verfugbar\w*|cash|left|leftover|rest\w*|spare|ubrig\w*|unused)\b/,
  /** "What isn't tied up", "was nicht schon verkauft wird". */
  UNTIED = /\b(?:not|nicht|ned|net|nit|(?:is|are|does|do) ?n ?t|kein\w*|except|ausser|besides)\b/,
  WHOLE = /\b(?:all|everything|entire|whole|full|alle\w*|ganz\w*|komplett\w*|gesamt\w*|voll\w*|rest\w*|complete\w*|total\w*)\b/;
/** Whoever gets themselves three shares wants them to rise. */
const GETS = /\b(?:buy|kauf\w*|hol\w*|get me|grab|pick up|besorg\w*)\b/;
/** Words that tell a coin that lies there from an open trade in the same market. */
const WHICH =
  /\b(?:coins?|spot|real|echte\w*|wallet|physisch\w*|trades?|positions?|position\w*|long\w*|short\w*|lever\w*|hebel\w*|gehebelt\w*|\d+x|x|perps?|margin|profit\w*|gewinn\w*|plus|minus|loss\w*|verlust\w*|losing|losers?|win\w*|entry|einstand|stop\w*|target|ziel|hold\w*|halte|own|bought|gekauft|bags?|both|beide\w*|\w+est|\w+ste[nmrs]?)\b/;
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
  const orders = waiting(s),
    holding = orders.map((o) => holdsOf(s, o)),
    held = holding.some((x) => x === null) ? null : holding.reduce<Amount>((sum, x) => sum + x!, ZERO);
  const trades = [...mine.pos].sort((a, b) => (beside.opened.get(a.market) ?? 0) - (beside.opened.get(b.market) ?? 0));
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
        ...(called.has(n.name) && n.perp?.maxLeverage ? { most: String(n.perp.maxLeverage) } : {}),
      };
    }),
    ...(here && of(here) ? { here: of(here)! } : {}),
    now: moment(mine.now ?? Date.now()),
    ...(mine.money
      ? {
          money: {
            all: cent(allOf(s)!),
            trading: cent(mine.money.equity),
            free: short(freeOf(s) ?? ZERO),
            ...(mine.pos.length && mine.pos.every((p) => p.profit !== undefined)
              ? { profit: cent(mine.pos.reduce<Amount>((sum, p) => sum + p.profit!, ZERO)) }
              : {}),
            ...(held !== null ? { waiting: cent(held) } : {}),
          },
        }
      : {}),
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
                value: cent(worth),
                entry: short(div(p.cost, p.size)),
                leverage: text(p.lev),
                margin: cent(marginOf(p)),
                ...(p.profit !== undefined ? { profit: cent(p.profit) } : {}),
                ...(p.stop ? { stop: text(p.stop.price) } : {}),
                ...(p.target ? { target: text(p.target.price) } : {}),
                ...(gone ? { liquidation: short(parse(gone)) } : {}),
                ...(beside.opened.has(p.market) ? { opened: moment(beside.opened.get(p.market)!) } : {}),
              },
            ];
          }),
          coins: mine.coins.flatMap((c) => {
            const name = of(c.market),
              price = mark(c.market);
            if (!name) return [];
            const cost = beside.bought.get(look.market(c.market)!.base),
              waits = orders.filter((o) => o.market === c.market && o.side === 'sell').reduce((sum, o) => sum + parse(o.size), ZERO);
            return [
              {
                market: name,
                amount: text(c.amount),
                ...(price !== null ? { value: cent(mul(c.amount, price)) } : {}),
                ...(cost ? { paid: short(parse(cost.price)), bought: moment(cost.at) } : {}),
                ...(waits > ZERO ? { waiting: text(waits) } : {}),
              },
            ];
          }),
        }),
    orders: orders.flatMap((o) => {
      const name = of(o.market);
      if (!name) return [];
      const lev = levOf(s, o),
        holds = holdsOf(s, o);
      return [
        {
          market: name,
          ...(isCoin(s, o.market) ? { coin: true as const } : {}),
          side: o.side,
          size: o.size,
          price: o.price!,
          does: opening(o) ? ('open' as const) : (o.role as 'close' | 'stop' | 'target'),
          ...(lev !== null ? { leverage: text(lev) } : {}),
          ...(o.stop ? { stop: o.stop } : {}),
          ...(o.target ? { target: o.target } : {}),
          ...(holds !== null && holds > ZERO ? { holds: cent(holds) } : {}),
          ...(o.at !== null ? { placed: moment(o.at) } : {}),
        },
      ];
    }),
    ended: beside.ended.slice(0, 10).flatMap((e) => {
      const name = of(e.market);
      return name
        ? [
            {
              market: name,
              side: e.side,
              size: e.size,
              entry: short(parse(e.entry)),
              exit: short(parse(e.exit)),
              result: cent(parse(e.result)),
              opened: moment(e.openedAt),
              closed: moment(e.closedAt),
            },
          ]
        : [];
    }),
  };
}
/** Dollars and cents as a plain figure. */
const cent = (v: Amount): Dec => num(v, 2).replaceAll(',', '');
/** "2026-12-26 08:00", by their own clock. */
function moment(at: number): string {
  const d = new Date(at),
    two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
const marginOf = (p: Pos): Amount => (p.iso !== null ? p.iso : p.lev > ZERO ? div(p.cost, p.lev) : p.cost);
/** What they can still use, for a new trade as for a coin. */
const freeOf = (s: Seen): Amount | null => {
  const m = s.all.find((x) => x.kind === 'spot');
  return m ? (s.mine.money?.free(m, null, 'long') ?? null) : null;
};
/** Everything they have: the trading account, the coins in it, and dollars that lie elsewhere. The same sum as in a typed line. */
const allOf = ({ mine, look }: Seen): Amount | null =>
  mine.money && mine.coins.reduce((sum, c) => sum + mul(c.amount, look.mark(c.market) ?? ZERO), mine.money.equity + (mine.beside ?? ZERO));
type Waits = Beside['orders'][number];
/** The orders that wait at a price, in the order in which the model counts them. */
const waiting = (s: Seen): readonly Waits[] => s.beside.orders.filter((o) => o.price !== null && s.look.market(o.market));

const isCoin = (s: Seen, id: MarketId): boolean => s.look.market(id)?.kind === 'spot',
  opening = (o: Waits): boolean => o.role === null || o.role === 'entry';
/** It goes in at what its market is set to. */
const levOf = (s: Seen, o: Waits): Amount | null =>
  isCoin(s, o.market) || !opening(o) ? null : (s.mine.pos.find((p) => p.market === o.market)?.lev ?? s.mine.setting(o.market)?.lev ?? null);
/** The money an order holds back. Null: its leverage isn't known yet. */
function holdsOf(s: Seen, o: Waits): Amount | null {
  const coin = isCoin(s, o.market),
    lev = coin ? ONE : levOf(s, o);
  if (!opening(o) || (coin && o.side === 'sell')) return ZERO;
  return lev === null ? null : div(mul(parse(o.size), parse(o.price!), 'ceil'), lev, 'ceil');
}

/** Which orders its numbers stand for. One of them may be gone by the time the answer comes. */
export const waitingIds = (s: Seen): readonly string[] => waiting(s).map((o) => o.id);

/** Whether the leverage of an order that waits isn't read yet: what it holds back would be missing. Asking for it reads it. */
export const unreadOrders = (s: Seen): boolean => waiting(s).some((o) => holdsOf(s, o) === null);

// ---------------------------------------------------------------- what comes back

/** It can't stand as an order: this is what has to be asked, and what somebody could answer. */
class Ask extends Error {
  constructor(
    words: string,
    readonly replies: readonly string[] = [],
  ) {
    super(words);
  }
}
const ask = (words: string, ...replies: readonly string[]): never => {
  throw new Ask(words, replies);
};
const plainSaid = (draft: Draft): Said => ({ draft, parts: [], problems: [], next: [] });

interface Reading {
  readonly s: Seen;
  readonly facts: SayFacts;
  readonly words: Words;
  /** Every figure of the account, for "as much as my ether trade is worth". */
  readonly known: ReadonlySet<Amount>;
  /** The figures the orders were made of, to see afterwards which of the sentence's own got lost. */
  readonly used: Set<Amount>;
  readonly all: readonly SayOrder[];
  readonly here: MarketId | null;
  /** The waiting orders as they were counted for the model. */
  readonly numbered: readonly string[];
  /** Whether a trade that is turned round takes its stop and target along. Undefined: nobody said. */
  readonly along?: boolean;
}

/** "One percent" written as 0.01. */
const hundredth = (r: Reading, v: Amount): boolean =>
  v < ONE && r.words.counted.some((x) => x.of === 'percent' && x.means.includes(v * 100n));
const told = (r: Reading, v: Amount): boolean => r.words.figures.has(v) || hundredth(r, v);

/** A figure they said or one of `also`, or a sum of such figures. Null: it comes from nowhere. */
function figure(r: Reading, typed: string | undefined, also: ReadonlySet<Amount> = r.known): Amount | null {
  const one = typed === undefined ? null : sumOf(typed);
  // "Two thirds" written as 200/3.
  if (one && /\//.test(typed!))
    for (const [re, all] of FRACTIONS)
      for (const x of re.test(r.words.said) ? all.split(' ').map(parse) : [])
        if (abs(one.value - x) * 20n < ONE) {
          r.used.add(x);
          return one.value;
        }
  // "2 percent of my free money", written out: the hundred is how percent are counted, and no figure of theirs.
  const percent = /^[\d.]+\*[\d.]+\/100$/.test((typed ?? '').replace(/\s/g, '')) && r.words.counted.some((x) => x.of === 'percent');
  if (!one || one.value < ZERO) return null;
  if (!one.of.every((v) => told(r, v) || also.has(v) || (percent && v === HUNDRED))) return null;
  for (const v of one.of) r.used.add(hundredth(r, v) ? v * 100n : v);
  return one.value;
}
const NONE: ReadonlySet<Amount> = new Set();
/** What the account holds of this market: "back to where my stop was", "at what I paid". Of another one only when they point at it. */
function about(r: Reading, name: string): ReadonlySet<Amount> {
  if (LIKE.test(r.words.said)) return r.known;
  const of = <T extends { market: string }>(all: readonly T[] | undefined): T[] => all?.filter((x) => x.market === name) ?? [];
  const { markets, trades, coins, orders, ended } = r.facts;
  return knownOf([of(markets), of(trades), of(coins), of(orders), of(ended)]);
}
/** A leverage or a percentage. The account has nothing to give there unless they point at it: twenty is what another trade runs at. */
const toldOnly = (r: Reading, typed: string | undefined): Amount | null => figure(r, typed, LIKE.test(r.words.said) ? r.known : NONE);

/** A price. "Down to 46" is 46,000 where the market stands near it. */
function priceSaid(r: Reading, typed: string | undefined, name: string, mark: Amount | null): Amount | null {
  const v = /^\d+000$/.test(typed ?? '') ? parse(typed!) : null;
  if (v !== null && mark !== null && !r.words.figures.has(v) && r.words.figures.has(v / 1000n) && v * 2n > mark && v < mark * 2n) {
    r.used.add(v / 1000n);
    return v;
  }
  const at = figure(r, typed, about(r, name)),
    n = /[-+*/%]/.test(typed ?? '') ? namesOf(r.s.all).find((x) => x.name === name) : undefined;
  // "Ten percent up from here" comes to a price between two steps of the market.
  return at !== null && at > ZERO && n ? toStep((n.perp ?? n.coin)!, at) : at;
}

/** Money that they call their own: the model shows with which words, and those have to be there and say more than a sum. */
const isOwn = (r: Reading, o: SayOrder): boolean => {
  const quote = plain(o.own ?? '').trim();
  return (
    AS_MARGIN.test(r.words.said) ||
    // "Of my free money" says where a part of it comes from.
    (quote !== '' && !FREE.test(quote) && ` ${r.words.said} `.includes(` ${quote} `) && /[a-z]/.test(quote.replace(NOBODYS, '')))
  );
};

/** "Half an ether", "ein halber Bitcoin": a part of one piece, and of nothing they have. */
const HALF_ONE = /\b(?:of (?:one|a|an)|vo[nm] (?:einem|einer)|half an?(?! hour)|(?:ein\w*|nen?) halbe\w*)\b/;
/** They count things, and no money. */
const COUNTS =
  /\b(?:coins?|munzen?|stuck\w*|shares?|pieces?|aktien?|anteile|unzen?|ounces?|oz|barrels?|fass|fasser|tokens?|units?|of (?:them|those|it)|davon|as many|so ?viele?|genauso viele?)\b/;
/** Whether the figure is taken for what it was said of: "20 percent" is no 20 dollars, and "200 of my own" not the whole trade. */
function sized(r: Reading, o: SayOrder, v: Amount): void {
  const { words } = r,
    how = o.do === 'close' ? 'How much of it?' : 'How much?',
    part = o.size_is?.startsWith('%') ?? false;
  if (o.size_is === 'proceeds') return;
  // Nobody says "half" and means 50 dollars, or a figure of dollars and means percent.
  const shared =
    /%|\bpercent|\bper cent|\bpct|prozent/i.test(words.bare) ||
    FRACTIONS.some(([re]) => re.test(words.said)) ||
    (v === HUNDRED && WHOLE.test(words.said));
  if (part && !shared) ask(how);
  const [t, ...others] = words.counted.filter((x) => x.means.includes(v)),
    from = sumOf(o.size!)!.of;
  if (!t && !part && from.length === 1 && FRACTIONS.some(([re, is]) => re.test(words.said) && is.split(' ').some((x) => parse(x) === v)))
    // "Half of one" is half a piece.
    if (!(o.size_is === 'units' && v < ONE && HALF_ONE.test(words.said))) ask(how);
  // A sum of the account is no amount they named, unless they speak of what they have.
  if (!SAME.test(words.said) && !from.some((x) => told(r, x)) && !gained(r, v)) ask(how);
  if (!t || others.length || !o.size_is || part || t.of === 'percent') return part || t?.of !== 'percent' ? undefined : ask(how);
  if (o.size_is === 'units') {
    if (t.money === 'dollars') ask(how);
    // "1200 of chainlink": nobody said pieces, and it is eight times the money if they aren't meant.
    const one = t.of !== 'units' && v >= 10n * ONE && o.markets?.length === 1 ? things(r, o)[0]! : null,
      follows = ` ${plain(words.spoken.slice(t.at)).replace(/^[\d. ]+/, '')} `,
      // "Hol mir 2000 solana": as pieces 120,000 dollars, and a sum that people do put in. "20 link" and "1500 doge" are no such thing.
      mark = one && o.do === 'open' && v >= HUNDRED && !COUNTS.test(words.said) ? r.s.look.mark((one.perp ?? one.coin)!.id) : null,
      dear = mark !== null && mark > ONE && mul(v, mark) >= 1000n * ONE;
    if (
      one &&
      (dear ||
        callsOf((one.perp ?? one.coin)!).some((c) => {
          const by = [' of ', ' of the ', ' von ', ' vom ', ' von der ', ' von dem '].find((x) => follows.startsWith(`${x}${plain(c)} `));
          // "100 of the avax coins".
          return by !== undefined && COUNTS.exec(follows.slice(by.length + plain(c).length))?.index !== 1;
        }))
    )
      ask(...dollarsOrPieces(v, one.name));
    return;
  }
  if (t.of === 'units' && t.money === null) ask(how);
  if (o.size_is === 'position' && o.do === 'open' && t.own && (o.what !== 'coin' || o.leverage !== undefined))
    ask(`Is ${num(v)} your own money, or the whole trade?`, 'my own money', 'the whole trade');
  // "20 link" and "300 of my xrp" are pieces.
  const name = o.markets?.length === 1 ? things(r, o)[0]! : null,
    after = ` ${plain(words.spoken.slice(t.at)).replace(/^[\d. ]+/, '')} `;
  if (
    name &&
    t.money === null &&
    !t.own &&
    // "Für 400 avax".
    !/\b(?:für|fuer|for|mit|with)\s$/i.test(words.spoken.slice(0, t.at)) &&
    callsOf((name.perp ?? name.coin)!).some((c) =>
      [' ', ' of my ', ' von meine[nmr]? '].some((x) => new RegExp(`^${x}${plain(c)} `).test(after)),
    ) &&
    // "Long 3k sol" with 15,000 free are dollars: so many pieces can't be paid, and nobody counts them in thousands.
    (o.do !== 'open' ||
      !words.told.some((x) => x.means.includes(v) && /^[\d.,]+ ?k\b/i.test(words.bare.slice(x.at))) ||
      payable(r, o, name, v))
  )
    ask(...dollarsOrPieces(v, name.name));
}
/** "Sell half my aave, then 300 davon in link": dollars out of that sale. */
const OF_THAT = /^ (?:davon|daraus|(?:out )?of (?:that|it|this)|from (?:that|it|this))\b/;
/** Whether so many pieces of it can be paid at all, with what is free now. Not known: they can. */
function payable(r: Reading, o: SayOrder, n: Named, pieces: Amount): boolean {
  const { look, mine } = r.s,
    m = (o.what === 'coin' ? n.coin : null) ?? n.perp ?? n.coin!,
    mark = look.mark(m.id),
    lev = m.kind === 'spot' ? ONE : ((o.leverage === undefined ? null : figure(r, o.leverage)) ?? mine.setting(m.id)?.lev ?? null),
    free = m.kind === 'spot' ? freeOf(r.s) : (mine.money?.free(m, lev, o.side ?? 'long') ?? null);
  return mark === null || lev === null || lev <= ZERO || free === null || div(mul(pieces, mark), lev) <= free;
}
/** "Close silver and put the profit into bitcoin": what the trades closed in the same sentence have made. */
const gained = (r: Reading, v: Amount): boolean =>
  // "Cancel it, and the money that comes free into link".
  r.all.some((x) => x.do === 'cancel' && pointed(r, x).length > 0 && abs(freedBy(r, x) - v) * 100n <= ONE) ||
  r.all.some(
    (x) =>
      x.do === 'close' &&
      x.what !== 'coin' &&
      x.size === undefined &&
      r.facts.trades?.some(
        (t) =>
          x.markets?.includes(t.market) &&
          ((GAINED.test(r.words.said) && t.profit !== undefined && parse(t.profit) === v) ||
            // "Close gold, and with the own money that was in it": as long as closing it brings that much back.
            (PUT_IN.test(r.words.said) && parse(t.margin) === v && parse(t.profit ?? '-1') >= ZERO)),
      ),
  );
const dollarsOrPieces = (v: Amount, name: string): [string, string, string] => [
  `${num(v)} dollars, or ${num(v)} ${name}?`,
  `${num(v)} dollars`,
  `${num(v)} ${name}`,
];

function things(r: Reading, o: SayOrder): readonly Named[] {
  const by = namesOf(r.s.all);
  return (o.markets ?? []).map(
    (said) =>
      by.find((n) => n.name === said) ??
      by.find((n) => n.name.toLowerCase() === said.toLowerCase()) ??
      ask(`“${said}” can’t be traded here.`),
  );
}
const nameOfMarket = (s: Seen, id: MarketId): string => namesOf(s.all).find((n) => n.perp?.id === id || n.coin?.id === id)?.name ?? id;
const nameOf = (r: Reading, id: MarketId): string => nameOfMarket(r.s, id);

/** What a stop or a target comes to, as our own reader takes it. */
function level(
  r: Reading,
  name: string,
  typed: string,
  what: 'stop' | 'target',
  at: {
    from: Amount;
    dir: 1 | -1;
    units: Amount | null;
    lev: Amount | null;
    market: Market;
    entry: Amount | null;
    /** The order with this level in it, for what the engine says it comes to. */
    aim?: (price: Dec) => Draft;
    /** The price it waits for: what it comes to is counted from there. */
    reached?: Dec;
  },
): string {
  const t = typed.trim().toLowerCase(),
    say = what === 'stop' ? 'Where is the stop?' : 'Where is the target?';
  if (t === 'none') return 'none';
  // Break-even is the app's own sum, with the fees in it. Where they got in is a price, and "Einstand" is what it cost them.
  if ((t === 'even' || (t === 'entry' && /\b(?:einstand\w*|break ?even)\b/.test(r.words.said))) && what === 'stop' && at.entry !== null)
    return 'entry';
  const gotIn = t === 'even' || t === 'entry' ? toStep(at.market, at.entry ?? at.from) : null;
  const times = /^(.+?)\s*r$/.exec(t);
  if (times) return what === 'target' ? `${text(toldOnly(r, times[1]) ?? ask(say))}r` : ask(say);
  const way = what === 'stop' ? -at.dir : at.dir,
    away = (by: Amount): string => {
      const price = at.from + BigInt(way) * by;
      return price > ZERO ? text(toStep(at.market, price)) : ask(say);
    },
    dollars = /^(?:loss|gain|profit)\s+(.+)$/.exec(t);
  if (dollars) {
    const lost = toldOnly(r, dollars[1]) ?? ask(say),
      { look } = r.s,
      { reached } = at,
      { previewAt } = look,
      // "So that fifty dollars of profit stay": a stop on the far side of where they got in. Only an open trade has one, and no target loses money.
      keeps = what === 'stop' && !t.startsWith('loss');
    if ((keeps && at.entry === null) || (what === 'target' && t.startsWith('loss'))) ask(say);
    const by = at.units && at.units > ZERO ? div(lost, at.units, 'floor') : ask('How much do you want to put in?'),
      bare = keeps ? text(toStep(at.market, at.from + BigInt(at.dir) * by)) : away(by),
      // The price alone comes to that much there. The fees and a worse fill belong to it too.
      engine = reached === undefined ? look : previewAt && { ...look, preview: (d: Draft) => previewAt(d, at.market.id, reached) },
      price =
        (at.aim &&
          engine &&
          levelFor(engine, at.market, { at: parse(bare), up: at.dir === 1, sum: keeps ? -lost : lost, what, aim: at.aim })) ||
        bare,
      mark = at.entry === null ? null : look.mark(at.market.id);
    // Where the price has gone past it already, it would sell at once.
    if (mark !== null && (parse(price) - mark) * BigInt(way) <= ZERO)
      ask(
        `The ${what} would have to stand at ${num(parse(price))}, and ${at.market.base} is at ${num(mark)}, so it would close at once. Where should it be?`,
      );
    return price;
  }
  const ofMargin = /^(.+?)\s*%\s*of margin$/.exec(t);
  if (ofMargin) {
    const part = toldOnly(r, ofMargin[1]) ?? ask(say);
    return at.lev ? away(share(div(at.from, at.lev, 'floor'), part)) : ask('With what leverage?');
  }
  const percent = /^([\d.]+)\s*%$/.exec(t);
  if (percent) {
    const part = toldOnly(r, percent[1]) ?? ask(say);
    const gone = at.lev === null ? ZERO : mul(part, at.lev, 'ceil');
    // "A 10 percent stop" at 10x: of the price it is the whole stake, of the money put in a tenth of it.
    if (what === 'stop' && gone >= 50n * ONE && !(gone < HUNDRED && OF_PRICE.test(r.words.said)))
      ask(
        gone < HUNDRED
          ? `${num(part)}% of the price, or of the money you put in?`
          : `At ${num(at.lev!)}x, ${num(part)}% of the price would take all the money you put in. Did you mean ${num(part)}% of that money?`,
        `${num(part)}% of the money I put in`,
        ...(gone < HUNDRED ? [`${num(part)}% of the price`] : []),
      );
    return `${text(part)}%`;
  }
  const price = gotIn ?? priceSaid(r, t, name, at.from) ?? ask(say);
  // A stop that moved past the entry of an open trade is a fine thing, as long as the price isn't there yet.
  if (price <= ZERO || (price - at.from) * BigInt(way) <= ZERO)
    ask(`The ${what} ${num(price)} is on the wrong side: ${at.market.base} is at ${num(at.from)}. Where should it be?`);
  return text(price);
}

/** What closing it now costs, by the engine. Null: it can't say so yet. */
const feeOf = (s: Seen, market: MarketId, part: Amount): Amount | null => {
  const fee = s.look.preview?.({ do: 'close', market, share: text(part), kind: 'market' }).fee;
  return fee ? parse(fee) : null;
};
/** The own money that lies in the part of a trade they close. */
const putIn = (r: Reading, o: SayOrder): Amount =>
  things(r, o).reduce((sum, n) => {
    const p = r.s.mine.pos.find((x) => x.market === n.perp?.id);
    return p ? sum + div(mul(marginOf(p), closes(r, o, p.size, r.s.look.mark(p.market) ?? ask(UNREAD)), 'floor'), p.size, 'floor') : sum;
  }, ZERO);
/** What selling part of a trade or of a coin brings into the account. Its fee is gone from it, or more would go on than comes in. */
function proceeds(r: Reading, o: SayOrder): Amount {
  let sum = ZERO;
  for (const n of things(r, o)) {
    const coin = o.what === 'coin' ? r.s.mine.coins.find((c) => c.market === n.coin?.id) : undefined,
      p = o.what === 'coin' ? undefined : r.s.mine.pos.find((x) => x.market === n.perp?.id),
      mark = r.s.look.mark((coin ?? p)?.market ?? '');
    if (mark === null || !(coin || p)) return ask('Which money do you want to use?');
    const at = priceSaid(r, o.limit, n.name, mark) ?? mark,
      all = coin ? coin.amount : p!.size,
      part = closes(r, o, all, at);
    const lies = coin?.free || all,
      fee = feeOf(r.s, (coin ?? p)!.market, part < lies ? div(part, lies, 'ceil') : ONE) ?? ZERO;
    if (coin) sum += mul(part, at, 'floor') - fee;
    else {
      const whole = marginOf(p!) + (p!.profit ?? BigInt(p!.dir) * (mul(p!.size, mark, 'floor') - p!.cost));
      sum += (whole * part) / all - fee;
    }
  }
  return sum > ZERO ? cents(sum) : ask('That sale brings nothing in. How much do you want to put in?');
}
/** "What isn't tied up": the model took the waiting sale off, and it comes to what is free. */
const spares = (r: Reading, o: SayOrder, n: Amount): boolean =>
  o.size_is === 'units' &&
  (FREE.test(r.words.said) || UNTIED.test(r.words.said) || LEAVES.test(r.words.said)) &&
  things(r, o).some((x) => r.s.mine.coins.some((c) => c.market === x.coin?.id && c.free === n));
/** How much of it they want to close, in the coin. */
function closes(r: Reading, o: SayOrder, all: Amount, price: Amount): Amount {
  if (o.size === undefined) return all;
  const n = figure(r, o.size) ?? ask('How much of it?');
  if (!spares(r, o, n)) sized(r, o, n);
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

const dollars = (v: Amount): string => `$${num(v, 2)}`;
const UNREAD = 'Your money can’t be read right now. How much, in dollars?';

/** The dollars or the pieces of a new order, as a typed line says them. `total`: what it comes to, null for a size by its risk. */
function sizeOf(
  r: Reading,
  o: SayOrder,
  n: Named,
  { from, lev, free }: { from: Amount; lev: Amount | null; free: Amount | null },
): { readonly size: string; readonly total: Amount | null } {
  const { s, words } = r,
    /** Money of their own goes in as many times as the leverage says. Anything else is the whole trade already. */
    whole = (money: Amount): Amount => (isOwn(r, o) ? mul(money, lev ?? ask('With what leverage?'), 'floor') : money),
    is = (money: Amount): { size: string; total: Amount } => {
      const total = cents(money);
      return total > ZERO ? { size: `$${text(total)}`, total } : ask('How much?');
    };
  if (o.size_is === 'proceeds') {
    const source = r.all[(o.from ?? 0) - 1];
    if (!source || source === o || (source.do !== 'close' && source.do !== 'cancel')) return ask('Which money do you want to use?');
    const comes = source.do === 'cancel' ? freedBy(r, source) : proceeds(r, source),
      put = source.do === 'close' && source.what !== 'coin' && PUT_IN.test(words.said) ? putIn(r, source) : comes;
    return is(whole(share(put < comes ? put : comes, figure(r, o.size) ?? HUNDRED)));
  }
  const v = figure(r, o.size) ?? ask('How much?');
  sized(r, o, v);
  switch (o.size_is) {
    case 'units': {
      const total = mul(v, from, 'ceil'),
        least = parse((n.coin ?? n.perp)!.minValue);
      // "100 dogecoin" are five dollars, which is no order here. The same figure in dollars would be one.
      if (total < least && v >= least)
        ask(`${num(v)} ${n.name} come to ${dollars(total)}, and the smallest order is ${dollars(least)}. How much should it be?`);
      return { size: `exactly ${text(v)}`, total };
    }
    case '$ risk':
      return { size: `risk ${text(v)}`, total: null };
    case '% risk':
      return FREE.test(words.said)
        ? { size: `risk ${text(cents(share(freeOf(s) ?? ask(UNREAD), v)))}`, total: null }
        : // Without another word it is a part of everything, as in a typed line.
          { size: `risk ${text(v)}%`, total: null };
    case '% of free':
      // "Close sui, and then all that is free into ether": with what the first one brings.
      return is(whole(share((freeOf(s) ?? ask(UNREAD)) + (v === HUNDRED ? freed(r, o) : ZERO), v)));
    case '% of trading':
      return is(whole(share(s.mine.money?.equity ?? ask(UNREAD), v)));
    case '% of all':
      return is(whole(share(allOf(s) ?? ask(UNREAD), v)));
    case 'margin':
      return isOwn(r, o) ? is(whole(v)) : ask(`Is ${num(v)} your own money, or the whole trade?`, 'my own money', 'the whole trade');
    default: {
      const [bare, ...others] = words.counted.filter((x) => x.means.includes(v)),
        has =
          (o.what === 'coin'
            ? s.mine.coins.find((c) => c.market === n.coin?.id)?.amount
            : s.mine.pos.find((p) => p.market === n.perp?.id)?.size) ?? ZERO;
      // "XRP long 50": nothing says whether that is dollars or coins, and both could be.
      if (
        bare &&
        !others.length &&
        bare.money === null &&
        !bare.spent &&
        !(r.all[0] !== o && OF_THAT.test(` ${plain(words.spoken.slice(bare.at)).replace(/^[\d. ]+/, '')} `)) &&
        !SPENDS.test(words.said) &&
        !words.counted.some((x) => x.spent || x.money !== null) &&
        free !== null &&
        div(mul(v, from, 'ceil'), lev ?? ONE, 'ceil') <= free &&
        // "Add 500 to silver" beside 25 ounces of it are dollars.
        !(has > ZERO && v > 4n * has)
      )
        ask(...dollarsOrPieces(v, n.name));
      return is(v);
    }
  }
}

function opens(r: Reading, o: SayOrder): HeardOrder[] {
  const { s, words } = r;
  return things(r, o).map((n): HeardOrder => {
    const without = (at: string | undefined): boolean => at === undefined || at === 'none',
      // Who buys something that can't be held as a coin here gets it as a trade.
      coin =
        o.what === 'coin' && o.side !== 'short' && (o.leverage === undefined || o.leverage === '1') && without(o.stop) && without(o.target)
          ? n.coin
          : null,
      m = coin ?? n.perp ?? ask(`${n.name} can only be bought as a coin here.`),
      name = calledOf(m) ?? n.name,
      mark = s.look.mark(m.id) ?? ask(`The price of ${n.name} isn’t known right now.`),
      has = coin ? undefined : s.mine.pos.find((p) => p.market === m.id);
    // "My biggest one" and "the same again" speak of what they have, and another wish of the same sentence may have named it. What only stands on the screen was named by nobody.
    if (
      !isNamed(n, words) &&
      !(
        THEIRS.test(words.said) &&
        [...s.mine.pos, ...s.mine.coins, ...s.beside.orders, ...s.beside.ended].some((x) => nameOf(r, x.market) === n.name)
      ) &&
      !r.all.some((x) => x !== o && x.markets?.includes(n.name)) &&
      !(r.here !== null && nameOf(r, r.here) === n.name && POINTS.test(words.said))
    )
      ask(`Do you mean ${name}?`, `yes, ${name}`);
    const upOrDown = (): never => ask(`${name}: up or down?`, 'long', 'short'),
      side = o.side ?? (o.what === 'coin' || (GETS.test(words.said) && !/\bshort/.test(words.said)) ? 'long' : upOrDown()),
      dir = side === 'long' ? 1 : -1,
      was = r.facts.ended?.filter((e) => e.market === n.name) ?? [];
    // Coins can only be bought. "The same as last week, the other way round" says which way by that one.
    if (
      !words.up &&
      !words.down &&
      !(coin && COINS.test(words.said)) &&
      !(OTHER_WAY.test(words.said) && was.length > 0 && was.every((e) => e.side !== side)) &&
      !(has?.dir === dir && (THEIRS.test(words.said) || MORE.test(words.said))) &&
      // A price said for the stop or the target stands on the right side for one way only, and that is checked below.
      ![o.stop, o.target].some((x) => /^\d+(?:\.\d+)?$/.test(x ?? ''))
    )
      upOrDown();
    // "I want 500 dollars on meta with 5x": a bet, and nobody said on which side.
    if (
      !coin &&
      has?.dir !== dir &&
      callsOf(m).some((c) =>
        new RegExp(` (?:on|auf|(?:trade|position|bet|wette) (?:in|mit|with)) (?:the |den |die |das |some )?${plain(c)} `).test(
          ` ${words.said} `,
        ),
      ) &&
      !/\b(?:up|auf) (?:from|above|over|uber)\b/.test(words.said) &&
      ![o.stop, o.target].some((x) => /^\d+(?:\.\d+)?$/.test(x ?? ''))
    ) {
      const left = wordsOf(words.said.replace(ONTO, ' '));
      if (!left.up && !left.down) upOrDown();
    }
    const told =
        o.leverage === 'max' && m.maxLeverage !== null && MOST.test(words.said) ? parse(String(m.maxLeverage)) : toldOnly(r, o.leverage),
      // A coin runs at none, however they put it: "just the coin, no borrowing".
      said = o.leverage === undefined || coin ? null : (told ?? ask('With what leverage?')),
      most = m.maxLeverage;
    if (said !== null && most !== null && said > parse(String(most)))
      ask(`${name} goes up to ${most}x here. With what leverage?`, `${most}x`);
    // One market holds one trade, with one leverage: what goes in beside it goes in at that one.
    if (has && said !== null && said !== has.lev && has.dir === dir)
      ask(
        `Your ${n.name} ${side} runs at ${num(has.lev)}x, and more of it runs at the same. Add to it at ${num(has.lev)}x, or set all of it to ${num(said)}x?`,
        `add to it at ${num(has.lev)}x`,
        `set it to ${num(said)}x`,
      );
    if (has?.dir === dir && o.size === undefined && said !== null && !MORE.test(words.said))
      ask(`You have a ${n.name} ${side} open already, at ${num(has.lev)}x. How much more of it?`);
    /** The one it goes in at, whether or not they named it. */
    const lev = coin ? null : (said ?? has?.lev ?? s.mine.setting(m.id)?.lev ?? null),
      priced = o.limit === undefined ? null : (priceSaid(r, o.limit, n.name, mark) ?? ask('At what price?')),
      whenOn = o.when_market === undefined ? n : (things(r, { ...o, markets: [o.when_market] })[0] ?? n),
      reached = o.when_price === undefined ? null : (priceSaid(r, o.when_price, whenOn.name, null) ?? ask('At what price?')),
      // "If it falls to 55, buy it" is an order that waits for a better price, like "buy it at 55".
      better = reached !== null && priced === null && whenOn === n && (reached - mark) * BigInt(dir) < ZERO,
      limit = better ? reached : priced,
      when = better ? null : reached,
      from = limit ?? (when !== null && whenOn === n ? when : mark),
      free = coin ? freeOf(s) : (s.mine.money?.free(m, lev, side) ?? null);
    if (limit !== null && (limit - mark) * BigInt(dir) > ZERO)
      ask(`${n.name} is at ${num(mark)}, so ${num(limit)} would ${side === 'long' ? 'buy' : 'sell'} at once. At what price?`);
    if (o.size === undefined)
      ask(`${coin ? 'Buy' : side === 'long' ? 'Long' : 'Short'} ${name}${said !== null ? ` at ${num(said)}x` : ''}: how much, in dollars?`);
    const { size, total } = sizeOf(r, o, n, { from, lev, free }),
      turns = r.all.some((x) => (x.do === 'close' || x.do === 'flip') && (x.markets ?? []).includes(n.name));
    if (has && has.dir !== dir && !turns) return { line: against(o, n, has, { mark, total, side }) };
    const needs = total === null || (lev === null && !coin) ? null : coin ? total : div(total, lev!, 'floor');
    // What a sale brings in isn't there yet, and comes with it.
    if (
      needs !== null &&
      free !== null &&
      o.size_is !== 'proceeds' &&
      needs > free + (o.size_is === '% of free' ? freed(r, o) : brought(r, o))
    )
      ask(`That needs ${dollars(needs)} and you have ${dollars(free)} free. How much should it be?`);
    const pieces = size.startsWith('exactly'),
      at = { from, dir: dir as 1 | -1, units: total && div(total, from, 'floor'), lev, market: m, entry: null },
      /** Another market's price says nothing about where this one stands then. */
      aims = (key: 'stop' | 'target') =>
        total === null || (when !== null && whenOn !== n)
          ? {}
          : {
              ...(when === null || limit !== null ? {} : { reached: text(from) }),
              aim: (price: Dec): Draft => ({
                do: 'open',
                market: m.id,
                side,
                size: pieces ? { in: 'base', amount: size.slice('exactly '.length) } : { in: 'quote', amount: text(total) },
                ...(limit === null ? { kind: 'market' } : { kind: 'limit', price: text(limit) }),
                ...(lev !== null && !has ? { leverage: text(lev) } : {}),
                stop: 'none',
                target: 'none',
                [key]: price,
              }),
            },
      stop = !coin && o.stop !== undefined ? level(r, n.name, o.stop, 'stop', { ...at, ...aims('stop') }) : null,
      target = !coin && o.target !== undefined ? level(r, n.name, o.target, 'target', { ...at, ...aims('target') }) : null,
      line = [
        coin ? 'buy' : side,
        pieces ? size : null,
        m.id,
        pieces ? null : size,
        // Money of their own makes the size with a leverage, so that one stands in the order too.
        !coin && lev !== null && (said !== null || (isOwn(r, o) && !has)) ? `${text(lev)}x` : null,
        stop === null ? null : stop === 'none' ? 'no stop' : `stop ${stop}`,
        target === null || target === 'none' ? null : `target ${target}`,
        limit !== null ? `at ${text(limit)}` : null,
      ]
        .filter(Boolean)
        .join(' ');
    return {
      line: when === null ? line : waits(r, whenOn, when, line),
      ...(!coin && stop === null ? { lacks: 'stop' as const } : {}),
      ...((needs !== null && free !== null && needs > free) || o.size_is === 'proceeds' ? { after: true as const } : {}),
    };
  });
}
/** One market holds one trade: what goes the other way makes it smaller first, and that is an order of its own here. */
function against(
  o: SayOrder,
  n: Named,
  has: Pos,
  { mark, total, side }: { mark: Amount; total: Amount | null; side: 'long' | 'short' },
): string {
  const holds = `You hold ${n.name} ${has.dir === 1 ? 'long' : 'short'}, ${num(has.size, 6)} ${n.name}, and a market holds one trade.`,
    simple = o.limit === undefined && o.when_price === undefined && (o.stop ?? 'none') === 'none' && o.target === undefined && !o.leverage;
  if (total === null || !simple || mul(has.size, mark, 'floor') < total)
    return ask(`${holds} Turn it round to ${side}, or make it smaller?`, 'turn it round', 'make it smaller');
  return `close ${o.size_is === 'units' ? `exactly ${text(parse(sumText(o.size!)))}` : `$${text(total)}`} ${has.market}`;
}
const sumText = (typed: string): string => text(sumOf(typed)!.value);
/** The coin an earlier wish of the same sentence buys, when they have none of it yet: only then can it be sold. */
const bought = (r: Reading, o: SayOrder): Named | null => {
  const [n, ...others] = o.do === 'close' && o.what === 'coin' ? things(r, o) : [];
  return n?.coin &&
    !others.length &&
    !r.s.mine.coins.some((c) => c.market === n.coin!.id) &&
    r.all.slice(0, r.all.indexOf(o)).some((x) => x.do === 'open' && x.what === 'coin' && x.markets?.includes(n.name))
    ? n
    : null;
};
/** What the sales of the same sentence bring, for a purchase beside them. */
const brought = (r: Reading, o: SayOrder): Amount =>
  r.all.filter((x) => x !== o && x.do === 'close' && !bought(r, x)).reduce((sum, x) => sum + proceeds(r, x), ZERO);
/** What the wishes before this one set free: a sale at the price of now, and an order that is taken back. */
const freed = (r: Reading, o: SayOrder): Amount =>
  r.all.slice(0, r.all.indexOf(o)).reduce((sum, x) => {
    if (x.do === 'close' && x.limit === undefined && x.when_price === undefined) return sum + proceeds(r, x);
    return x.do === 'cancel' ? sum + freedBy(r, x) : sum;
  }, ZERO);
/** The money that lay in the waiting orders a wish takes back. */
const freedBy = (r: Reading, o: SayOrder): Amount => pointed(r, o).reduce((sum, w) => sum + (holdsOf(r.s, w) ?? ask(UNREAD)), ZERO);
/** The coins that lay in waiting sales the wishes before this one take back. */
const freedCoins = (r: Reading, o: SayOrder, coin: MarketId): Amount =>
  r.all
    .slice(0, r.all.indexOf(o))
    .flatMap((x) => (x.do === 'cancel' ? pointed(r, x) : []))
    .reduce((sum, w) => (w.market === coin && w.side === 'sell' ? sum + parse(w.size) : sum), ZERO);
/** The waiting orders a wish is about. */
function pointed(r: Reading, o: SayOrder): readonly Waits[] {
  const open = waiting(r.s),
    ids = o.markets?.length ? things(r, o).flatMap((n) => [n.perp?.id, n.coin?.id]) : null;
  if (o.order !== undefined) return open.filter((x) => x.id === r.numbered[o.order! - 1]);
  return ids ? open.filter((x) => ids.includes(x.market)) : open;
}

function waits(r: Reading, on: Named, price: Amount, line: string): string {
  const m = (on.perp ?? on.coin)!,
    mark = r.s.look.mark(m.id) ?? ask(`The price of ${on.name} isn’t known right now.`);
  if (!isNamed(on, r.words) && !r.s.mine.pos.some((p) => p.market === m.id)) ask(`At what price of what?`);
  return `if ${m.id} ${price < mark ? 'falls' : 'rises'} to ${text(price)} ${line}`;
}

/** What they have there. The model picks it by what they said of it; what it picks has to exist, and to be the only thing of that name. */
function held(r: Reading, o: SayOrder): readonly { n: Named; p: Pos | null; coin: Mine['coins'][number] | null }[] {
  const { mine } = r.s;
  const all = things(r, o).map((n) => {
    const p = mine.pos.find((x) => x.market === n.perp?.id) ?? null,
      coin = mine.coins.find((c) => c.market === n.coin?.id) ?? null;
    if (mine.unread && !p && !coin) ask('Your account can’t be read right now.');
    if (o.what === 'coin' ? !coin : !p) ask(o.what === 'coin' ? `You hold no ${n.name} coins.` : `You have no open ${n.name} trade.`);
    const of = o.size_is === 'units' && o.size !== undefined ? figure(r, o.size) : null;
    if (
      o.do === 'close' &&
      p &&
      coin &&
      isNamed(n, r.words) &&
      !WHICH.test(r.words.said) &&
      of !== (o.what === 'coin' ? coin.amount : p.size)
    )
      ask(`Your open ${n.name} trade, or your ${n.name} coins?`, 'the trade', 'the coins');
    return { n, p: o.what === 'coin' ? null : p, coin: o.what === 'coin' ? coin : null };
  });
  for (const { p, n } of all) if (p) alone(r, p, n.name);
  if (all.length > 1 && !COUNTED.test(r.words.said) && FURTHEST.test(r.words.said) && !all.some((x) => isNamed(x.n, r.words))) {
    const names = all.map((x) => x.n.name);
    ask(`Only one of them, or all of these: ${names.join(', ')}?`, ...names.slice(0, 3).map((x) => `only ${x}`), 'all of these');
  }
  // Not one word that could be a name: what sounds like one there is chance.
  if (all.length === 1 && (OF_WHAT.test(r.words.said) || !isNamed(all[0]!.n, r.words))) {
    extreme(r, all[0]!.p !== null);
    seenOnly(r, o, all[0]!.n);
  }
  return all.length ? all : ask('Which one?');
}
/** "Take half off and leave the rest running": not one word of it says off what. */
const OF_WHAT = new RegExp(
  '^(?: ?\\b(?:ok|so|please|now|just|take|sell|close|cut|get|half|all|a|one|third|quarter|\\d+|percent|off|out|of|and|leave|let|keep|the|rest|running|run|' +
    'bitte|jetzt|mal|einfach|nimm|mach|verkauf\\w*|schliess\\w*|die|halfte|ein|drittel|viertel|prozent|raus|zu|weg|vom|von|tisch|table|und|lass|den|laufen|weiter\\w*)\\b)+ ?$',
);
/** "Sell a thousand of it" with several things there: that a page is open says nothing of which one. */
function seenOnly(r: Reading, o: SayOrder, n: Named): void {
  const { said } = r.words,
    { pos, coins } = r.s.mine;
  if (!OF_WHAT.test(said) && (r.here === null || nameOf(r, r.here) !== n.name || SHOWN.test(said) || TELLS.test(said) || WHICH.test(said)))
    return;
  const names = [...new Set((o.what === 'coin' ? [...coins, ...pos] : [...pos, ...coins]).map((x) => nameOf(r, x.market)))];
  if (names.length > 1) ask(`Which one: ${names.slice(0, 6).join(', ')}?`, ...names.slice(0, 4));
}
const BEST = /\b(?:best|beste[nmrs]?|(?:biggest|gro(?:ss|ß)te[nmrs]?) (?:winner|gewinner\w*))\b/,
  WORST = /\b(?:worst|schlechteste[nmrs]?|(?:biggest|gro(?:ss|ß)te[nmrs]?) (?:loser|verlierer\w*))\b/;
/** Of several there is only one like that, or they counted them: "the two that lost most". */
const FURTHEST = /\b(?:am (?:meisten|starksten|hochsten|tiefsten)|the most|(?:deepest|furthest) (?:in|under))\b/,
  COUNTED = /\b(?:all|alle\w*|each|every|jede\w*|both|beide\w*|two|three|four|zwei|drei|vier|\d+)\b/;
/** "My worst coin" may be one in dollars and another in percent: then nobody knows which. */
function extreme(r: Reading, trades: boolean): void {
  const { said } = r.words,
    way = BEST.test(said) ? 1n : WORST.test(said) ? -1n : null;
  if (way === null || /\b(?:dollar\w*|percent\w*|prozent\w*|bucks)\b/.test(said)) return;
  const { mine, beside, look } = r.s,
    list = trades
      ? mine.pos.flatMap((p) => (p.profit === undefined ? [] : [{ id: p.market, made: p.profit, put: marginOf(p) }]))
      : mine.coins.flatMap((c) => {
          const paid = beside.bought.get(look.market(c.market)!.base),
            mark = look.mark(c.market);
          return paid && mark !== null
            ? [{ id: c.market, made: mul(c.amount, mark - parse(paid.price)), put: mul(c.amount, parse(paid.price)) }]
            : [];
        }),
    top = (of: (x: (typeof list)[number]) => Amount): MarketId | undefined =>
      list.reduce<(typeof list)[number] | null>((a, x) => (a && (of(x) - of(a)) * way <= ZERO ? a : x), null)?.id,
    [dollars, percent] = [top((x) => x.made), top((x) => (x.put > ZERO ? div(x.made, x.put) : ZERO))];
  if (!dollars || !percent || dollars === percent) return;
  const names = [nameOf(r, dollars), nameOf(r, percent)] as const;
  ask(`In dollars that is ${names[0]}, in percent ${names[1]}. Which one?`, ...names);
}
/** What tells one open trade from another without its name. */
const TELLS =
  /\b(?:old\w*|new\w*|big\w*|small\w*|last|first|latest|los\w*|win\w*|red|green|plus|minus|profit\w*|alt\w*|neu\w*|gro(?:ss|ß)\w*|klein\w*|letzt\w*|erst\w*|jungst\w*|gewinn\w*|verl\w*|rot\w*|grun\w*|\d+ ?x)\b/;
/** "Close my oil" with two kinds of oil open: the word fits both, so nobody knows which. */
function alone(r: Reading, p: Pos, name: string): void {
  const { said } = r.words,
    calls = (id: MarketId): readonly string[] => callsOf(r.s.look.market(id)!).map(plain),
    by = calls(p.market).filter((c) => ` ${said} `.includes(` ${c} `)),
    side = (x: Pos): string => (x.dir === 1 ? 'long' : 'short'),
    named = new Set(r.all.flatMap((o) => o.markets ?? []));
  if (!by.length || TELLS.test(said)) return;
  const other = r.s.mine.pos.find(
    (x) =>
      x.market !== p.market &&
      !named.has(nameOf(r, x.market)) &&
      by.every((c) => calls(x.market).includes(c)) &&
      (x.dir === p.dir || !new RegExp(`\\b${side(p)}\\w*\\b`).test(said)),
  );
  if (!other) return;
  const both = [`the ${name} ${side(p)}`, `the ${nameOf(r, other.market)} ${side(other)}`];
  ask(`${both.join(', or ')}?`, ...both);
}

/** "3%" as the price that it comes to. */
const priceOf = (l: { mark: Amount; dir: number; m: Market }, typed: string, way: 1 | -1 = -1): string =>
  typed.endsWith('%') ? text(toStep(l.m, l.mark + BigInt(l.dir * way) * share(l.mark, parse(typed.slice(0, -1))))) : typed;

/** "Turn it round, same size": the size and the leverage named are those it has. */
function asItIs(r: Reading, o: SayOrder, p: Pos): boolean {
  if (o.stop !== undefined || o.target !== undefined) return false;
  if (o.leverage !== undefined && figure(r, o.leverage) !== p.lev) return false;
  if (o.size === undefined) return true;
  const v = figure(r, o.size),
    worth = mul(p.size, r.s.look.mark(p.market) ?? ZERO);
  if (v === null) return false;
  if (o.size_is === '% of it') return v === HUNDRED;
  return o.size_is === 'units' ? v === p.size : o.size_is === 'position' && abs(v - worth) * 100n <= worth;
}

/** They hold it as a coin, and there is no open trade in it. */
const ownsOnly = (s: Seen, n: Named): boolean =>
  s.mine.coins.some((c) => c.market === n.coin?.id) && !s.mine.pos.some((p) => p.market === n.perp?.id);
/** A coin has a stop too: our service watches the price, and sells all of it there. Its target is an order to sell that waits. */
function guarded(r: Reading, o: SayOrder, n: Named, coin: Mine['coins'][number]): readonly string[] {
  const m = r.s.look.market(coin.market)!,
    from = r.s.look.mark(m.id) ?? ask(`The price of ${n.name} isn’t known right now.`),
    cost = r.s.beside.bought.get(m.base)?.price,
    entry = cost === undefined ? null : parse(cost),
    at = (typed: string, key: 'stop' | 'target'): string => {
      if (entry === null && /entry|even|loss|gain|profit/i.test(typed)) ask(`What your ${n.name} cost isn’t known here. At what price?`);
      return level(r, n.name, typed, key, {
        from: /loss|gain|profit/i.test(typed) ? entry! : from,
        dir: 1,
        units: coin.amount,
        lev: null,
        market: m,
        entry,
        ...(key === 'stop' ? { aim: (stop: Dec): Draft => ({ do: 'protect', market: m.id, stop, target: 'keep' }) } : {}),
      });
    },
    stop = o.stop === undefined ? null : at(o.stop, 'stop'),
    target = o.target === undefined ? null : at(o.target, 'target');
  return [
    ...(stop === null ? [] : [`${m.id} ${stop === 'none' ? 'no stop' : `stop ${stop}`}`]),
    ...(target === null
      ? []
      : [target === 'none' ? ask('Its target is an order that waits. Cancel that one?') : `sell ${m.id} at ${target}`]),
  ];
}
/** Coins that are sold once a price is reached: below the price of now that is their stop, above it an order that waits. */
function soldAt(
  r: Reading,
  o: SayOrder,
  { n, whenOn, when, mark, all }: { n: Named; whenOn: Named; when: Amount; mark: Amount; all: Amount },
): readonly string[] {
  if (whenOn !== n) ask(`Your ${n.name} coins can only wait for a price of ${n.name}. Which one?`);
  const part = closes(r, o, all, when),
    id = n.coin!.id;
  if (when >= mark) return [`sell ${part < all ? `exactly ${text(part)} ` : ''}${id} at ${text(when)}`];
  if (part < all) ask(`A stop on coins sells all of them. Sell all your ${n.name} at ${num(when)}?`, 'yes, sell all of it there');
  return [`${id} stop ${text(when)}`];
}

/** One wish as lines for our own reader, or as a draft where no line can say it exactly. */
function one(r: Reading, o: SayOrder): readonly (string | Draft | HeardOrder)[] {
  const { s } = r;
  switch (o.do) {
    case 'open':
      return opens(r, o);
    case 'close': {
      const fresh = bought(r, o);
      if (fresh) {
        const at = priceSaid(r, o.limit, fresh.name, s.look.mark(fresh.coin!.id)) ?? ask('At what price?');
        // All that was bought: the fee came off it.
        if (
          o.size !== undefined &&
          !(o.size_is === 'units' && r.all.some((x) => x.do === 'open' && x.size === o.size && x.size_is === 'units'))
        )
          ask('How much of it?');
        return [
          {
            line: `sell ${fresh.coin!.id} at ${text(at)}`,
            after: true as const,
            title: `Sell all the ${fresh.name} it buys, at ${num(at)}`,
          },
        ];
      }
      const all = held(r, o),
        first = all[0]!,
        whenOn = o.when_market === undefined ? first.n : (things(r, { ...o, markets: [o.when_market] })[0] ?? first.n),
        when = o.when_price === undefined ? null : (priceSaid(r, o.when_price, whenOn.name, null) ?? ask('At what price?')),
        limit =
          o.limit === undefined
            ? null
            : (priceSaid(r, o.limit, first.n.name, s.look.mark((first.p ?? first.coin)!.market)) ?? ask('At what price?'));
      if (all.length > 1 && o.what !== 'coin' && limit === null && when === null && (o.size === undefined || o.size_is === '% of it')) {
        const part = o.size === undefined ? HUNDRED : (figure(r, o.size) ?? ask('How much of each?'));
        return [{ do: 'close all', only: all.map((x) => x.p!.market), ...(part < HUNDRED ? { share: text(part / 100n) } : {}) }];
      }
      if (all.length > 1 && o.size_is !== '% of it' && o.size !== undefined) ask('How much of each?');
      return all.flatMap(({ n, p, coin }): readonly (string | HeardOrder)[] => {
        const id = (p ?? coin)!.market,
          mark = s.look.mark(id) ?? ask(`The price of ${n.name} isn’t known right now.`),
          dir = p?.dir ?? 1;
        if (limit !== null && (limit - mark) * BigInt(dir) < ZERO)
          ask(`${n.name} is at ${num(mark)}, so ${num(limit)} would close it at once. Is ${num(limit)} meant as a stop?`);
        const size = p ? p.size : coin!.amount,
          now = p && { from: mark, dir, units: size, lev: p.lev, market: s.look.market(id)!, entry: div(p.cost, p.size) };
        // "Sell all 24".
        if (o.size === undefined && r.words.figures.has(size)) r.used.add(size);
        if (coin && when !== null) return soldAt(r, o, { n, whenOn, when, mark, all: size });
        const gone = closes(r, o, size, limit ?? mark),
          free = coin?.free ?? size,
          // A sale that an earlier wish takes back leaves its coins free: the order says how many, and can go once that is done.
          lies = free + (coin ? freedCoins(r, o, id) : ZERO);
        // "All of it" is no less than that, whatever the model took off.
        const less = coin && free < size && gone === free && o.size !== undefined && !toldOnly(r, o.size) && !spares(r, o, gone);
        if (gone > lies || less)
          ask(
            `${num(size - lies)} of your ${num(size)} ${n.name} lie in an order that waits. Sell the other ${num(lies)}?`,
            ...(lies > ZERO ? [`only the ${num(lies)} that are free`] : []),
          );
        const v = o.size === undefined ? null : figure(r, o.size)!,
          part =
            // A part is counted of all they have, and the order counts what is free.
            gone > free || (free < size && o.size_is === '% of it')
              ? `exactly ${text(gone)} `
              : v === null || (o.size_is === '% of it' && v === HUNDRED) || (o.size_is === 'units' && v === size)
                ? ''
                : o.size_is === '% of it'
                  ? `${text(v)}% `
                  : o.size_is === 'units'
                    ? `exactly ${text(v)} `
                    : `$${text(v)} `,
          stop = now && o.stop !== undefined ? level(r, n.name, o.stop, 'stop', now) : null,
          target = now && o.target !== undefined ? level(r, n.name, o.target, 'target', now) : null,
          line = `${coin ? 'sell' : 'close'} ${part}${id}${limit !== null ? ` at ${text(limit)}` : ''}`;
        // "Half off, stop to entry" is one order here.
        if (p && part && stop !== null && !/%|none/.test(stop) && target === null && limit === null && when === null)
          return [`${line} stop ${stop}`];
        if (gone > free)
          return [{ line, after: true as const, title: `Sell ${num(gone)} ${n.name}${limit === null ? '' : ` at ${num(limit)}`}` }];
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
      return held(r, { ...o, what: 'trade' }).map(({ p, n }) => {
        if (!asItIs(r, o, p!)) ask('Turning a trade round keeps its size and its leverage. Turn it round just as it is?');
        const set = r.all.find((x) => x.do === 'protect' && x !== o && things(r, x).some((y) => y.name === n.name));
        // A stop that nobody spoke of is never put on the new side by itself, and never left out by itself.
        if ((p!.stop || p!.target) && !set && r.along === undefined)
          throw new Ask(`Where is the stop of the new ${p!.dir === 1 ? 'short' : 'long'}?`, [NO_STOP, SAME_STOP]);
        return { do: 'flip' as const, market: p!.market, ...((p!.stop || p!.target) && !r.along ? { bare: true as const } : {}) };
      });
    case 'protect': {
      if (o.stop === undefined && o.target === undefined) ask('Where is the stop?');
      const coins = o.what === 'coin' || (o.markets?.length && things(r, o).every((n) => ownsOnly(s, n)));
      if (coins) return held(r, { ...o, what: 'coin' }).flatMap(({ n, coin }) => guarded(r, o, n, coin!));
      const all = held(r, { ...o, what: 'trade' });
      // "The s&p stop" with a trade there and an order that waits with a stop of its own.
      for (const { p, n } of all)
        for (const key of ['stop', 'target'] as const) {
          // Where they got in, and what it made, there is for the open one only.
          const own =
            o[key] !== undefined && !/entry|even|loss|gain|profit/i.test(o[key]) && p![key]
              ? waiting(s).find((x) => x.market === p!.market && opening(x) && x[key])
              : undefined;
          if (own && !TRADED.test(r.words.said) && !r.all.some((x) => x !== o && x.markets?.includes(n.name)))
            ask(
              `The ${key} of your open ${n.name} trade at ${num(p![key]!.price)}, or of the order that waits at ${num(parse(own.price!))}?`,
              'of the open trade',
              'of the waiting order',
            );
        }
      const lines = all.map(({ p, n }) => {
        const m = s.look.market(p!.market)!,
          // "Turn it round and put a stop at 370": by then it runs the other way.
          turned = r.all.some((x) => x.do === 'flip' && x !== o && things(r, x).some((n) => n.perp?.id === m.id)),
          dir = turned ? (p!.dir === 1 ? -1 : 1) : p!.dir,
          mark = s.look.mark(m.id) ?? ask(`The price of ${m.base} isn’t known right now.`),
          entry = div(p!.cost, p!.size),
          // Dollars and a part of the own money count from what was paid, a percentage of the price from the price of now.
          at = (typed: string, key: 'stop' | 'target') => ({
            from: /loss|gain|profit|margin/i.test(typed) ? entry : mark,
            dir: dir as 1 | -1,
            units: p!.size,
            lev: p!.lev,
            market: m,
            entry: turned ? null : entry,
            ...(turned
              ? {}
              : { aim: (price: Dec): Draft => ({ do: 'protect', market: m.id, stop: 'keep', target: 'keep', [key]: price }) }),
          }),
          stop = o.stop === undefined ? null : level(r, n.name, o.stop, 'stop', at(o.stop, 'stop')),
          target = o.target === undefined ? null : level(r, n.name, o.target, 'target', at(o.target, 'target'));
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
        // "Double the leverage", "one more": its own one counts too.
        const now = new Set([p!.lev]),
          said = figure(r, o.leverage ?? o.size, now),
          lev = said === null || said === p!.lev ? ask('What leverage?') : said;
        const most = s.look.market(p!.market)!.maxLeverage;
        if (most !== null && lev > parse(String(most))) ask(`${n.name} goes up to ${most}x here. What leverage?`);
        return `${p!.market} ${text(lev)}x`;
      });
    }
    case 'add margin':
    case 'take margin': {
      const v = figure(r, o.size) ?? (o.size_is === 'proceeds' ? HUNDRED : ask('How much?')),
        much = text(
          o.size_is === '% of free'
            ? cents(share(freeOf(s) ?? ask(UNREAD), v))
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
      const fits = pointed(r, o);
      if (!fits.length) ask(waiting(s).length ? 'Which of your waiting orders?' : 'You have no waiting order.');
      // "Cancel the long at 1500": the figure says which one it is.
      for (const x of fits) for (const v of [x.price, x.size, x.stop, x.target]) if (v != null) r.used.add(parse(v));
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
        price = o.limit === undefined ? null : (priceSaid(r, o.limit, nameOf(r, order.market), mark) ?? ask('At what price?')),
        size = o.size === undefined ? null : (figure(r, o.size) ?? ask('How much?'));
      if (o.stop !== undefined || o.target !== undefined)
        ask(
          `The stop and the target of an order can’t be changed while it waits. Cancel your ${nameOf(r, order.market)} order for ${num(parse(order.size))} at ${num(parse(order.price!))}, and place it again${price === null ? '' : ` at ${num(price)}`}${o.stop === undefined ? '' : ` with the stop ${o.stop}`}${o.target === undefined ? '' : ` with the target ${o.target}`}?`,
          'yes, cancel it and place it again',
        );
      if (price === null && size === null) ask('What should be different?');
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
          market: order.market,
          ...(price !== null ? { price: text(price) } : {}),
          // "Same amount" changes nothing about it.
          ...(units !== null && !(price !== null && units === parse(order.size)) ? { size: text(units) } : {}),
        },
      ];
    }
    case 'alert': {
      const n = things(r, o)[0] ?? ask('Which market?'),
        m = (n.perp ?? n.coin)!;
      if (!isNamed(n, r.words) && !s.mine.pos.some((p) => p.market === m.id) && r.here !== m.id)
        ask(`Do you mean ${calledOf(m) ?? n.name}?`, `yes, ${calledOf(m) ?? n.name}`);
      return [`alert ${m.id} ${text(priceSaid(r, o.when_price ?? o.limit, n.name, s.look.mark(m.id)) ?? ask('At what price?'))}`];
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

const MONTHS = ['Jan', 'Feb', 'Mar Mär', 'Apr', 'May Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct Okt', 'Nov', 'Dec Dez'].map((x) =>
  x.split(' '),
);
const monthOf = (word: string): number => MONTHS.findIndex((all) => all.some((x) => word.toLowerCase().startsWith(x.toLowerCase()))) + 1;
const MONTH = `(${MONTHS.flat().join('|')})\\p{L}*`;
/** "16 December 2026", "16. Dezember", "December 16th". */
const DAY = new RegExp(
  `(?<![\\d.])(\\d{1,2})(?:st|nd|rd|th|\\.)? ${MONTH}(?: \\d{4})?(?!\\d)|${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?:,? \\d{4})?(?!\\d)`,
  'giu',
);

/** "Your ether is worth {0.6*1580} dollars": the sum is worked out here, and a figure that comes from nowhere makes the answer none. */
function answerOf(r: Reading, say: string, asks = false): string | null {
  let good = true;
  const fine = (v: Amount): boolean =>
      r.words.figures.has(v) ||
      r.known.has(v) ||
      // "Dreitausend, ach ne fünf": a question may say five thousand. Whoever picks it says it.
      (asks && [100n, 1000n].some((x) => v % x === ZERO && r.words.figures.has(v / x))) ||
      // "250 euros are about 268 dollars", by a price of the list.
      (asks && [...r.words.figures].some((x) => x > ZERO && [...r.known].some((k) => abs(mul(x, k) - v) * 2n <= ONE))),
    /** "26.12.", "08:00": the days and the times that went along. */
    when = new Set(
      [...JSON.stringify(r.facts).matchAll(/"\d{4}-(\d\d)-(\d\d) (\d\d:\d\d)"/g)].flatMap(([, m, d, t]) => [
        `${Number(d)}.${Number(m)}`,
        t!.replace(/^0/, ''),
      ]),
    );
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
  const bare = namesOf(r.s.all)
    .reduce(
      (t, n) =>
        [n.name, calledOf((n.perp ?? n.coin)!)].reduce<string>(
          (x, name) => (name && /\d/.test(name) ? x.replace(asWritten(name), ' ') : x),
          t,
        ),
      say,
    )
    .replace(/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(?:\d{4})?(?!\d)/g, (x, d, m) => (when.has(`${Number(d)}.${Number(m)}`) ? ' ' : x))
    .replace(/(?<!\d)\d{4}-(\d\d)-(\d\d)(?!\d)/g, (x, m, d) => (when.has(`${Number(d)}.${Number(m)}`) ? ' ' : x))
    .replace(DAY, (x, a, m, b, c) => (when.has(`${Number(a ?? c)}.${monthOf(m ?? b)}`) ? ' ' : x))
    .replace(/(?<!\d)0?(\d{1,2}:\d\d)(?!\d)/g, (x, t: string) => (when.has(t) ? ' ' : x));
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
  // "2026-12-16" is how the days went along, and no way to tell somebody one.
  const told = out.replace(/(?<!\d)\d{4}-(\d\d)-(\d\d)(?!\d)/g, (_, m, d) => `${Number(d)} ${MONTHS[Number(m) - 1]?.[0] ?? m}`);
  return good && !/[{}]/.test(out) ? told.trim() : null;
}

/** Beside money of another currency a figure is offered only where they said it themselves, as something else: neither theirs as dollars, nor a rate of the model's. */
const euros = (words: Words, reply: string | null): boolean =>
  !!reply &&
  words.counted.some((x) => x.money === 'other') &&
  [...reply.replaceAll(',', '').matchAll(/\d+(?:\.\d+)?/g)].some(
    ([v]) => !words.counted.some((x) => x.money !== 'other' && x.means.includes(parse(v))),
  );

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

const feeUnread = (s: Seen, from: SayOrder | undefined): boolean =>
  [...s.mine.coins, ...s.mine.pos].some(
    (x) =>
      from?.markets?.some((name) => namesOf(s.all).some((n) => n.name === name && (n.coin?.id === x.market || n.perp?.id === x.market))) &&
      feeOf(s, x.market, ONE) === null,
  );

/** Whether something of these markets that the orders are worked out with isn't read yet. Asking for it reads it. */
export const unread = (s: Seen, read: SayRead): boolean =>
  read.orders.some(
    (o) =>
      // What a sale brings comes without its fee.
      (o.size_is === 'proceeds' && s.look.preview !== undefined && feeUnread(s, read.orders[(o.from ?? 0) - 1])) ||
      namesOf(s.all).some(
        (n) =>
          o.markets?.includes(n.name) &&
          n.perp !== null &&
          ((o.do === 'open' && o.leverage === undefined && s.mine.setting(n.perp.id) === null) ||
            // What is lost at a stop is worked out by the engine, with the book and the fees of that market.
            (/\b(?:loss|gain|profit) /.test(`${o.stop ?? ''} ${o.target ?? ''}`) && engineReads(s, n.perp))),
      ),
  );
const engineReads = (s: Seen, m: Market): boolean => {
  const at = s.look.mark(m.id);
  if (at === null || !s.look.preview) return false;
  s.look.preview({
    do: 'open',
    market: m.id,
    side: 'long',
    kind: 'market',
    size: { in: 'quote', amount: '100' },
    stop: 'none',
    target: 'none',
  });
  return s.look.reads?.(m.id) ?? false;
};

/** "Close everything except gold and silver": those are named to be left alone. */
const LEFT = /\b(?:except|ausser|besides|apart from|other than|bis auf|but not|ohne|without)\b((?: \w+){1,4})/g;
/** "Max leverage", "voller Hebel". */
const MOST =
  /\b(?:max\w*|highest|full|most|hochst\w*|voll\w*) (?:possible |moglich\w* )?(?:leverage|lever|hebel)\b|\bmaxhebel\b|\bhebel (?:auf )?max\w*/;
const OTHER_WAY = /\b(?:andersrum|anders ?herum|umgekehrt|other way|opposite|reversed?)\b/;
const COINS = /\b(?:coins?|munzen?)\b/;
/** Everyday words that are also what a market is called: they name it only where an order is about it. */
const WORDS: ReadonlySet<string> = new Set(['near', 'tech', 'coin', 'coins', 'one', 'move', 'order', 'not', 'safe', 'people', 'super']);

/** "5k" and "48.5k", written as they were said. */
const inFull = (typed: string): string =>
  typed.replace(/(\d+)(?:\.(\d{1,3}))?\s?k\b/gi, (_, whole: string, part = '') => `${whole}${(part as string).padEnd(3, '0')}`);
/** A field that was left empty says nothing. */
const filled = (o: SayOrder): SayOrder =>
  Object.fromEntries(
    Object.entries(o).flatMap(([k, v]) =>
      v === '' ? [] : [[k, typeof v === 'string' && /^(?:size|leverage|stop|target|limit|when_price)$/.test(k) ? inFull(v) : v]],
    ),
  ) as SayOrder;
/** Words of an order that waits, or of taking something back. */
const TAKES_BACK =
  /\b(?:cancel\w*|cancle|stornier\w*|storno|losch\w*|streich\w*|scrap|drop|bin|kill|axe|ditch|forget|vergiss|delete|remove|withdraw|pull\w*|scratch|call\w* off|get rid|loswerden|raus\w*|weg|nimm|nehm\w*|zuruck\w*|zieh\w*|brich|abbrech\w*|ab|away|back|off|down|out|\w*orders?|\w*auftrag\w*|auftrage\w*|bids?|offers?|limit|waiting|wart\w*|sitting)\b/;
/** "Sell all my aave" while some of them wait in a sale: that this one goes first was said by nobody, so what is free is offered instead. */
const askedFor = (orders: readonly SayOrder[], { said }: Words): readonly SayOrder[] =>
  orders.length > 1 && !TAKES_BACK.test(said) && !orders.some((o) => o.from !== undefined)
    ? orders.filter((o) => o.do !== 'cancel')
    : orders;
/** What the model asks, without a sentence whose figures come from nowhere: "How many do you want to sell?" stands without what it worked out. */
const questionOf = (r: Reading, say: string): string | null =>
  answerOf(r, say, true) ||
  say
    .split(/(?<=[.?!])\s+/)
    .map((x) => answerOf(r, x, true))
    .filter((x) => x?.endsWith('?'))
    .join(' ') ||
  null;

/** "Post only", "isolated", "trailing": no order made of a sentence can hold them, so they are asked about, and never just left out. */
function termLeft({ s, all }: Reading, orders: readonly HeardOrder[], sentence: string): Doubt | null {
  const does = (...what: readonly SayOrder['do'][]): boolean => all.some((o) => what.includes(o.do)),
    modes = orders.map(({ line }) => {
      const id = /^(?:long|short) (?:exactly \S+ )?(\S+) /.exec(line)?.[1],
        has = s.mine.pos.find((p) => p.market === id);
      return has ? (has.iso === null ? 'cross' : 'isolated') : id && s.mine.setting(id)?.mode;
    }),
    term = termsOf(sentence).find(({ is, said }) =>
      // What closes a trade never makes one.
      is === 'reduce'
        ? does('open', 'flip', 'change')
        : // "My isolated short" only says which one, and a market that is set to it needs no word.
          is !== 'mode' || does('leverage') || (does('open') && modes.some((m) => m !== (said.includes('cross') ? 'cross' : 'isolated'))),
    );
  return (
    (term && {
      say:
        term.is === 'mode'
          ? `“${term.said}” is set on its own, in a short line like “btc isolated”. Go on without it?`
          : `“${term.said}” can’t go into an order here. Go on without it?`,
      replies: [`without ${term.said}`],
    }) ??
    null
  );
}

export function heardOf(
  s: Seen,
  facts: SayFacts,
  sentence: string,
  here: MarketId | null,
  given: SayRead,
  numbered = waitingIds(s),
  along?: boolean,
): HeardSentence {
  const words = wordsOf(sentence, FIGURED),
    // "Sell my coins" is all of them, whether or not the model says so.
    all = askedFor(given.orders, words)
      .map(filled)
      .map((o): SayOrder =>
        o.do === 'close' && o.size_is === '% of it' && o.size === '100' && !words.figures.has(HUNDRED)
          ? { ...o, size: undefined, size_is: undefined }
          : o,
      )
      // "A third", written as 33.333333: the third itself, which only the word in their sentence lets through.
      .map((o): SayOrder =>
        o.size_is?.startsWith('%') && /^(?:33\.333|66\.66[67])\d*$/.test(o.size ?? '') && !words.figures.has(parse(o.size!))
          ? { ...o, size: o.size!.startsWith('3') ? '100/3' : '200/3' }
          : o,
      )
      // "Buy link, then sell those if it gets to 9": the target of coins that only this sentence buys is an order to sell them.
      .map((o, i, list): SayOrder => {
        const name = o.markets?.length === 1 ? o.markets[0]! : null,
          coin = namesOf(s.all).find((n) => n.name === name)?.coin;
        return o.do === 'protect' &&
          coin &&
          o.stop === undefined &&
          /^[\d.]+$/.test(o.target ?? '') &&
          !s.mine.coins.some((c) => c.market === coin.id) &&
          !s.mine.pos.some((p) => nameOfMarket(s, p.market) === name) &&
          list.slice(0, i).some((x) => x.do === 'open' && x.what === 'coin' && x.markets?.includes(name!))
          ? { do: 'close', markets: [name!], what: 'coin', limit: o.target }
          : o;
      }),
    r: Reading = {
      s,
      facts,
      words,
      known: knownOf(facts),
      used: new Set(),
      all,
      here,
      numbered,
      ...(along === undefined ? {} : { along }),
    };
  if (given.kind === 'app') return { is: 'nothing' };
  if (given.kind === 'nothing') return { is: 'answer', say: 'There is no order and no question in that.' };
  if (given.kind === 'answer') {
    const say = answerOf(r, given.say);
    return say ? { is: 'answer', say } : { is: 'off' };
  }
  if (given.kind === 'ask')
    return {
      is: 'ask',
      say: questionOf(r, given.say) || 'What do you mean?',
      replies: given.replies.flatMap((x) => (euros(words, answerOf(r, x, true)) ? [] : answerOf(r, x, true) || [])),
    };
  try {
    const orders = oneOfTwo(all).flatMap((o) =>
      one(r, o).map((x): HeardOrder => (typeof x === 'string' ? { line: x } : 'line' in x ? x : { line: '', said: plainSaid(x) })),
    );
    if (!orders.length) return { is: 'off' };
    const by = (id: MarketId): string => nameOf(r, id),
      about = new Set([
        ...all.flatMap((o) => [...(o.markets ?? []), ...(o.when_market ? [o.when_market] : [])]),
        ...all.flatMap((o) =>
          o.do === 'cancel' || o.do === 'change'
            ? waiting(s).flatMap((x) => ((o.order ? x.id === numbered[o.order - 1] : !o.markets?.length) ? [by(x.market)] : []))
            : [],
        ),
      ]),
      mine = [...s.mine.pos, ...s.mine.coins, ...waiting(s), ...s.beside.ended].map((x) => x.market),
      line = ` ${words.said} `,
      aside = wordsOf(given.aside.join(' ; ')),
      left = ` ${aside.said} ${[...words.said.matchAll(LEFT)].map(([, after]) => after).join(' ')} `,
      taken = new Set(namesOf(s.all).flatMap((n) => (about.has(n.name) ? callsOf((n.perp ?? n.coin)!).map(plain) : []))),
      doubt =
        termLeft(r, orders, sentence) ??
        doubtOf({
          words,
          orders: all,
          aside,
          used: r.used,
          named: [...new Set(mine.map(by))].filter((n) =>
            callsOf(s.look.market(mine.find((id) => by(id) === n)!)!).some(
              // "The oil short" is one of two kinds of oil: the word is taken by the one an order is about.
              // "Sorry, I meant meta, not microsoft": that one is taken back under any of its names.
              (c) =>
                c.length > 2 &&
                !WORDS.has(plain(c)) &&
                line.includes(` ${plain(c)} `) &&
                !taken.has(plain(c)) &&
                !left.includes(` ${plain(c)} `),
            ),
          ),
          markets: about,
          held: new Set([...s.mine.coins, ...s.mine.pos.filter((p) => p.dir === 1)].map((x) => by(x.market))),
          open: s.mine.pos.map((p) => ({ name: by(p.market), dir: p.dir })),
        });
    return doubt ? { is: 'ask', ...doubt } : { is: 'orders', orders };
  } catch (e) {
    if (!(e instanceof Ask)) throw e;
    const asked = { is: 'ask' as const, say: e.message, replies: e.replies };
    if (!e.replies.includes(SAME_STOP)) return asked;
    const once = (with_: boolean): HeardSentence => heardOf(s, facts, sentence, here, given, numbered, with_);
    return { ...asked, settled: { [NO_STOP]: once(false), [SAME_STOP]: once(true) } };
  }
}
