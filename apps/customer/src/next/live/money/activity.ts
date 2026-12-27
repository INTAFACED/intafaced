/** What happened to a person's money, line by line, and the sums of exactly those lines, and both on paper. The days, the markets, the years and the typed search: `activity-late.ts`. */
import { add, dec, ratio, str, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec, MarketId, Time, Trade } from '../../plug';
import type { Activity, ActivityAsk, Line, Statement, Sums } from '../../plug/money';
import type { Paid } from '../../plug/rest';
import { dayDate } from '../../../shared/time';
import { soldOf } from './coins';
import type { Moved } from './moved';
import { cameIn, isDollar, NOTHING, partsOf, touches, type PastIn } from './past';

// Every page reads typed amounts with it. Asked for only by `activity-late.ts`, it would be a small file of its own that every first visit waits for.
export { plainly } from '../../base/command/numbers';

const isTrade = (one: Pick<Moved, 'kind'>) => one.kind === 'perp' || one.kind === 'spot';
const GROUP: Record<Moved['kind'], NonNullable<ActivityAsk['what']>> = {
  in: 'money',
  out: 'money',
  own: 'money',
  apart: 'money',
  swap: 'money',
  gas: 'money',
  spot: 'trades',
  perp: 'trades',
  funding: 'funding',
};
export interface Row extends Line {
  /** The whole address at the other end: a line says it short, or by its name, and is still found by it. */
  readonly other: string | null;
  readonly group: NonNullable<ActivityAsk['what']>;
  /** The order it is a part of, where the exchange says it. */
  readonly order?: string;
  readonly put: Scaled;
  readonly apart: Scaled;
  /** What ending a trade or a part of one made, and what a coin made when it was sold. Before fees. */
  readonly closed: Scaled;
  /**
   * The part of it that a coin made. Everything it did by its price stands in the change of the total already, sold or not. Null: this sold no
   * coin, or nobody knows what it made.
   */
  readonly sold: Scaled | null;
  /** A coin that was sold and whose cost nobody knows. Its fee counts, and what the sale made is in no sum. */
  readonly blind: string | null;
  readonly paid: Scaled;
  readonly cost: Scaled;
  /** What its cost was paid for. */
  readonly paidFor: Paid['for'];
  /** Why nobody can say what it cost in dollars. No day and no year may be added up over it. */
  readonly uncounted: string | null;
}

/** What the network took is its own, whatever the transaction moved. */
const paidFor = (one: Moved): Row['paidFor'] =>
  one.kind === 'gas' || one.fee?.gas ? 'the network' : isTrade(one) ? 'trading' : 'withdrawals';
const CANT = 'isn’t known, so the fees can’t be added up.';
function uncountedOf(one: Moved, parts: unknown): string | null {
  if (one.unsaid === 'cost') return `What it cost to move ${one.asset} on ${dayDate(one.at)} ${CANT}`;
  if (parts || !one.fee) return null;
  const coin = [one.fee, ...one.legs].find((leg) => !isDollar(leg.asset))?.asset ?? one.asset;
  return `What ${coin} was worth on ${dayDate(one.at)} ${CANT}`;
}
/** Every move with what it did to the total, in dollars. `only`: the places the total is made of, where that isn't every one of them. */
export function rowsOf(
  all: readonly Moved[],
  price: PastIn['price'],
  trades: readonly Trade[] = [],
  orders?: ReadonlyMap<string, string>,
  only?: PastIn['only'],
): Row[] {
  const moved = only ? cameIn(all) : all;
  const of = new Map<MarketId, Trade[]>();
  const endedByFill = new Map<string, string>();
  for (const trade of trades) {
    if (trade.closingFillId) endedByFill.set(trade.closingFillId, trade.id);
    const known = of.get(trade.market);
    if (known) known.push(trade);
    else of.set(trade.market, [trade]);
  }
  for (const list of of.values()) list.sort((a, b) => a.openedAt - b.openedAt);
  const sales = soldOf(moved);
  const tradeAt = (one: Moved): string | undefined => {
    if (one.market === null) return undefined;
    const hit = endedByFill.get(one.id);
    if (hit !== undefined) return hit;
    const list = of.get(one.market);
    if (!list || list.length === 0) return undefined;
    // Binary search for the last trade with openedAt <= one.at, then check enclosing window.
    let lo = 0;
    let hi = list.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid]!.openedAt <= one.at) {
        idx = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    for (let i = idx; i >= 0; i -= 1) {
      const trade = list[i]!;
      if (one.at <= trade.closedAt) return trade.id;
      if (i < idx && trade.closedAt < one.at) break;
    }
    return undefined;
  };
  return moved.map((one) => {
    // what they did beside a copied account is told, with its own fee, and is in none of its sums
    const aside = only !== undefined && !touches(one, only);
    const parts = aside ? NOTHING : one.unsaid ? null : partsOf(one, price, only);
    const own = aside && !one.unsaid ? partsOf(one, price) : null;
    const put = parts ? add(parts.deposits, parts.withdrawals) : ZERO;
    const apart = parts ? parts.apart : ZERO;
    const [ended, paid, cost] = parts ? [parts.trading, parts.funding, parts.fees] : [ZERO, ZERO, ZERO];
    const sold = sales.get(one.id) ?? null;
    const blind = sold === null && sales.has(one.id) ? one.asset : null;
    const closed = add(ended, sold ?? ZERO);
    const trade = isTrade(one) ? tradeAt(one) : undefined;
    const coin = GROUP[one.kind] === 'money' && !isDollar(one.asset) ? one.amount : null;
    // what never left has no amount beside it, which would read as money that is gone: its words say how much stayed
    const stayed = one.state === 'failed' && one.what !== 'deposit';
    const order = isTrade(one) ? orders?.get(one.id) : undefined;
    return {
      id: one.id,
      at: one.at,
      what: one.what,
      words: one.words,
      market: one.market,
      amount: coin === null && !stayed ? one.amount : null,
      state: one.state,
      more: one.more,
      asset: one.asset,
      ...(coin === null || stayed ? {} : { coin }),
      effect: parts && blind === null ? str(sumOf([put, apart, closed, paid, cost])) : null,
      fee: aside ? own && str(-own.fees) : parts ? str(-cost) : null,
      ...(one.arrives ? { arrives: { amount: str(one.arrives.amount), asset: one.arrives.asset } } : {}),
      where: one.where,
      ...(aside ? { aside } : {}),
      ...(GROUP[one.kind] === 'money' && one.kind !== 'swap' && one.kind !== 'apart' && one.kind !== 'gas' ? { move: one.id } : {}),
      ...(trade ? { trade } : {}),
      ...(one.proof ? { proof: one.proof } : {}),
      other: one.other,
      group: GROUP[one.kind],
      ...(order ? { order } : {}),
      put,
      apart,
      closed,
      sold,
      blind,
      paid,
      cost,
      paidFor: paidFor(one),
      uncounted: aside ? null : uncountedOf(one, parts),
    };
  });
}
const PART = /^([\d.]+) at ([\d.]+)$/;
/** One order that the exchange filled in parts, as the one thing somebody did: the sums of its parts, at their average price, when the last of them came. */
function whole(parts: readonly Row[]): Row {
  const [first, last] = [parts[0]!, parts.at(-1)!];
  if (parts.length === 1) return first;
  const total = (of: (one: Row) => Dec | null) => {
    const all = parts.map((one) => dec(of(one)));
    return all.some((one) => one === null) ? null : str(sumOf(all as Scaled[]));
  };
  const sums = (of: 'put' | 'apart' | 'closed' | 'paid' | 'cost') => sumOf(parts.map((one) => one[of]));
  const deals = parts.map((one) => PART.exec(one.more ?? '')).map((one) => ({ size: dec(one?.[1]) ?? ZERO, price: dec(one?.[2]) ?? ZERO }));
  const size = sumOf(deals.map((one) => one.size));
  const price = ratio(sumOf(deals.map((one) => times(one.size, one.price))), size);
  const { arrives: _first, ...same } = first;
  const [into, came] = [first.arrives?.asset, total((one) => one.arrives?.amount ?? null)];
  return {
    // the first part keeps its name, so that the line stays the same one while more of the order fills
    ...same,
    ...(into !== undefined && came !== null ? { arrives: { amount: came, asset: into } } : {}),
    at: last.at,
    parts: parts.map((one) => one.id),
    amount: total((one) => one.amount),
    more: price === null ? first.more : `${str(size)} at ${str(price)}`,
    effect: total((one) => one.effect),
    fee: total((one) => one.fee),
    put: sums('put'),
    apart: sums('apart'),
    closed: sums('closed'),
    sold: first.sold === null ? null : sumOf(parts.map((one) => one.sold ?? ZERO)),
    blind: parts.find((one) => one.blind !== null)?.blind ?? null,
    paid: sums('paid'),
    cost: sums('cost'),
    uncounted: uncounted(parts),
  };
}
/** One line for each order. Its parts stay apart where a day or a trade ends between them, because sums are made of both. */
function byOrder(rows: readonly Row[]): readonly Row[] {
  const by = new Map<string, Row[]>();
  for (const one of rows) {
    const key = one.order ? `${one.order} ${begins(one.at, 'day')} ${one.trade ?? ''}` : one.id;
    const parts = by.get(key);
    if (parts) parts.push(one);
    else by.set(key, [one]);
  }
  if (by.size === rows.length) return rows;
  return [...by.values()].map((parts) => whole([...parts].sort((a, b) => a.at - b.at))).sort((a, b) => b.at - a.at);
}
/** Why these lines can't be added up to what was booked, or null when every one of them can. */
export const uncounted = (rows: readonly Row[]): string | null => rows.find((row) => row.uncounted !== null)?.uncounted ?? null;

/** Coins that were sold and whose cost isn't known, each once. */
const blindIn = (rows: readonly Row[]): string[] => [...new Set(rows.flatMap((one) => one.blind ?? []))];
/** The part of `closed` that coins made, and which of them aren't in it. Left out where no coin was sold. */
function salesOf(rows: readonly Row[]): Pick<Sums, 'sold' | 'blind'> {
  const [sold, blind] = [sumOf(rows.map((one) => one.sold ?? ZERO)), blindIn(rows)];
  return { ...(sold === ZERO ? {} : { sold: str(sold) }), ...(blind.length > 0 ? { blind } : {}) };
}
/**
 * What came of the coins that were sold, by the market they were sold in, with the fees of buying and selling them: what its days in Activity come
 * to. Null: the cost of some of them isn't known. A market where none was sold isn't in it.
 */
export function coinsSold(rows: readonly Row[]): Readonly<Record<MarketId, Dec | null>> {
  const by = new Map<MarketId, Row[]>();
  for (const one of rows) if (one.market !== null && isSale(one)) by.set(one.market, []);
  if (by.size > 0) for (const one of rows) if (one.market !== null) by.get(one.market)?.push(one);
  return Object.fromEntries(
    [...by].map(([market, own]) => [
      market,
      own.some((one) => one.blind !== null || one.uncounted !== null) ? null : str(sumOf(own.flatMap((one) => [one.closed, one.cost]))),
    ]),
  );
}
export const isSale = (one: Row) => one.sold !== null || one.blind !== null;
export function sumsOf(rows: readonly Row[]): Sums {
  const total = (of: (one: Row) => Scaled) => sumOf(rows.map(of));
  const [closed, funding, fees] = [total((one) => one.closed), total((one) => one.paid), total((one) => one.cost)];
  const into = total((one) => (one.put > ZERO ? one.put : ZERO));
  const out = total((one) => (one.put < ZERO ? one.put : ZERO));
  const apart = total((one) => one.apart);
  const earned = sumOf([closed, funding, fees]);
  return {
    in: str(into),
    out: str(out),
    ...(apart === ZERO ? {} : { apart: str(apart) }),
    closed: str(closed),
    ...salesOf(rows),
    funding: str(funding),
    fees: str(fees),
    earned: str(earned),
    net: str(sumOf([into, out, apart, earned])),
    lines: rows.length,
  };
}

/**
 * So many lines, newest first, with all the funding between them. It comes every hour for every trade: counted along, a page of a hundred lines
 * was three days, an older trade had no page, and the story of a long one left out most of what it had paid.
 */
function pageOf(hits: readonly Row[], many: number, funding: boolean): readonly Row[] {
  if (funding) return hits.slice(0, many);
  let did = 0;
  const end = hits.findIndex((one) => one.group !== 'funding' && ++did > many);
  return end < 0 ? hits : hits.slice(0, end);
}

const byOrderByRows = new WeakMap<readonly Row[], Map<string, readonly Row[]>>();
/** What a typed search adds to what is asked: the days it names, and which lines fit its words and amounts. */
export interface Typed {
  readonly from: Time;
  readonly to: Time;
  readonly fits: ((one: Row) => boolean) | null;
}
/** The lines that are asked for. `typed`: what `ask.text` says, which only `activity-late.ts` can read. */
export function linesOf(
  rows: readonly Row[],
  ask: ActivityAsk,
  many: number,
  gaps: readonly string[],
  typed?: Typed,
): Activity & { readonly sums: Sums } {
  const minFrom = Math.max(typed?.from ?? -Infinity, ask.from ?? -Infinity);
  const maxTo = Math.min(typed?.to ?? Infinity, ask.to ?? Infinity);
  const fits = typed?.fits;
  const what = ask.what && ask.what !== 'all' ? ask.what : undefined;
  const market = ask.market || undefined;
  let grouped: readonly Row[];
  if (minFrom === -Infinity && maxTo === Infinity) {
    let byFilter = byOrderByRows.get(rows);
    if (!byFilter) {
      byFilter = new Map();
      byOrderByRows.set(rows, byFilter);
    }
    const filterKey = `${what ?? ''}\0${market ?? ''}`;
    const cached = byFilter.get(filterKey);
    if (cached) {
      grouped = cached;
    } else {
      const inside =
        what === undefined && market === undefined
          ? rows
          : rows.filter((one) => (what === undefined || one.group === what) && (market === undefined || one.market === market));
      grouped = byOrder(inside);
      byFilter.set(filterKey, grouped);
    }
  } else {
    // The time is asked of each part: an order that began before it counts with what filled since, so the sums stay those of that time.
    const inside = rows.filter((one) => {
      if (one.at < minFrom || one.at >= maxTo) return false;
      if (what !== undefined && one.group !== what) return false;
      return market === undefined || one.market === market;
    });
    grouped = byOrder(inside);
  }
  const hits =
    !ask.id && !fits
      ? grouped
      : grouped.filter((one) => {
          if (ask.id && one.id !== ask.id && !one.parts?.includes(ask.id)) return false;
          return !fits || fits(one);
        });
  const unread = hits.filter((one) => one.effect === null && one.blind === null).length;
  const blind = blindIn(hits),
    page = pageOf(hits, many, ask.what === 'funding');
  return {
    lines: page.map(
      ({
        other: _o,
        group: _g,
        order: _n,
        put: _p,
        apart: _a,
        closed: _c,
        sold: _s,
        blind: _b,
        paid: _f,
        cost: _k,
        paidFor: _w,
        uncounted: _u,
        ...line
      }): Line => line,
    ),
    sums: sumsOf(hits),
    gaps: [
      ...gaps,
      ...(unread > 0
        ? [
            `What ${unread === 1 ? 'one line' : `${unread} lines`} did to your total isn’t known, so the sums leave ${unread === 1 ? 'it' : 'them'} out`,
          ]
        : []),
      ...(blind.length > 0
        ? [`What you made on the ${blind.join(', ')} you sold isn’t known: some of it wasn’t bought here. Only the fees are counted`]
        : []),
    ],
    more: hits.length > page.length,
  };
}

// ---------------------------------------------------------------- where a time begins

export type By = 'day' | 'week' | 'month';
/** Where a day, a week from Monday or a month begins on the person's own clock. */
export function begins(at: Time, by: By): Time {
  const day = new Date(at);
  if (by === 'month') day.setDate(1);
  if (by === 'week') day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day.setHours(0, 0, 0, 0);
}

// ---------------------------------------------------------------- on paper

/** A cell that a spreadsheet reads as text or a number, never as a formula. */
function cell(value: string | null): string {
  const text = value ?? '';
  const number = /^-?\d+(\.\d+)?$/.test(text);
  const safe = !number && /^[=+@\t\r-]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
export const sheet = (rows: readonly (readonly (string | null)[])[]) => `${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
export const iso = (at: Time) => new Date(at).toISOString();
/** Whoever is handed the file sees only the file. So it says itself what the account says of its money, in the same words. */
export const NOT_REAL = sheet([[], ['The money here came from us, to trade with at real prices. It isn’t real money.']]);
export const activityFile = ({ lines, sums, gaps }: Activity): string =>
  sheet([
    ['Time (UTC)', 'What', 'Detail', 'Market', 'Asset', 'Amount', 'Fee, USD', 'Changed your total by, USD', 'State'],
    ...lines.map((one) => [
      iso(one.at),
      one.words,
      one.more,
      one.market,
      one.asset,
      one.coin ?? one.amount,
      one.fee ?? 'not known',
      one.effect ?? 'not known',
      one.state,
    ]),
    ['', 'Total', '', '', '', '', sums?.fees ?? 'not known', sums?.net ?? 'not known', ''],
    ...gaps.map((gap) => ['', gap]),
  ]);
/** "2026-12-01 00:00:00" */
const clock = (at: Time) => iso(at).slice(0, 19).replace('T', ' ');
export const statementFile = (one: Statement): string =>
  sheet([
    [one.name, 'USD'],
    ['From (UTC)', clock(one.from)],
    ['To (UTC)', clock(one.to)],
    ['At the start', one.start],
    ['Deposits', one.in],
    ['Sent', one.out],
    ...(one.apart === undefined ? [] : [['To and from sub-accounts and vaults, not counted here', one.apart]]),
    ['Trading', one.trading],
    ['Coins', one.coins],
    ['Funding', one.funding],
    ['Fees', one.fees],
    ...(one.corrected === undefined ? [] : [['Correction of the time before', one.corrected]]),
    [one.running ? 'Now' : 'At the end', one.end],
    ...(one.note === undefined ? [] : [[one.note]]),
  ]);
