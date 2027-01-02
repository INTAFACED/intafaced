/** What happened to a person's money, line by line, and the sums of exactly those lines: by day, by market, by year and on paper. */
import { add, compare, dec, ratio, roundScaled, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import { begins, type By as Starts } from '../../base/begins.ts';
import { centsNear } from '../../base/cents.ts';
import { byForce, coinFill, cut, dayResult, lastOf, madeBy, onlyFee, partOf, savingsMoved } from '../../base/activity-amounts';
import { rowsOf as gathered } from '../../base/happened';
import { isDec } from '../../base/dec';
import { plainly } from '../../base/command/number-read';
import type { Dec, MarketId, Time, Trade } from '../../plug';
import type { Activity, ActivityAsk, Day, Line, ResultRow, Results, Sums, Year } from '../../plug/money';
import type { Paid } from '../../plug/rest';
import { clockTime, dayDate } from '../../../shared/time';
import { kept, perObject } from '../store';
import { soldOf, type Sold } from './coins';
import { comesTo } from './comes-to';
import type { Moved } from './moved';
import { cameIn, changeOf, isDollar, NOTHING, partsOf, touches, withoutUnsaidFee, type Moment, type PastIn } from './past';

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
  /** Of funding: the same as in `Moved`. */
  readonly over?: Moved['over'];
  /** Of funding that is pending: the markets it is for. Null: nobody can say yet, so it may be for any of them. */
  readonly owing?: readonly MarketId[] | null;
  readonly put: Scaled;
  readonly apart: Scaled;
  /** What ending a trade or a part of one made, and what a coin made when it was sold. Before fees. */
  readonly closed: Scaled;
  /**
   * The part of it that a coin made. Everything it did by its price stands in the change of the total already, sold or not. Null: this sold no
   * coin, or nobody knows what it made.
   */
  readonly sold: Scaled | null;
  /**
   * Of coins that were sold: what buying them cost in fees, below zero. It is in no sum of a day, because the lines of those purchases have it: it only
   * says what came of these coins. What is still held keeps its own fee, in what it gained since it was bought. Absent: nothing.
   */
  readonly buying?: Scaled;
  /** A coin that was sold and whose cost nobody knows. Its fee counts, and what the sale made is in no sum. */
  readonly blind: string | null;
  readonly paid: Scaled;
  readonly cost: Scaled;
  /** What its cost was paid for. */
  readonly paidFor: Paid['for'];
  /** The network charge itself is absent, independently of any missing conversion price. */
  readonly missingFee?: true;
  /** Why nobody can say what it cost in dollars. No day and no year may be added up over it. */
  readonly uncounted: string | null;
}

/** What the network took is its own, whatever the transaction moved. */
const paidFor = (one: Moved): Row['paidFor'] =>
  one.kind === 'gas' || one.fee?.gas || one.networkFeeUnknown
    ? 'the network'
    : isTrade(one)
      ? 'trading'
      : one.row && 'spent' in one.row
        ? 'shops'
        : 'withdrawals';
const CANT = 'is unknown, so the fees have no total.';
function uncountedOf(one: Moved, parts: unknown): string | null {
  if (!parts && one.networkFeeUnknown) return `The network fee on ${dayDate(one.at)} ${CANT}`;
  if (one.unsaid === 'cost') return `The cost of moving ${one.asset} on ${dayDate(one.at)} ${CANT}`;
  if (parts || !one.fee) return null;
  const coin = [one.fee, ...one.legs].find((leg) => !isDollar(leg.asset))?.asset ?? one.asset;
  return `The price of ${coin} on ${dayDate(one.at)} ${CANT}`;
}
/** Every move with what it did to the total, in dollars. `only`: the places the total is made of, where that isn't every one of them. */
export function rowsOf(
  all: readonly Moved[],
  price: PastIn['price'],
  trades: readonly Trade[] = [],
  orders?: ReadonlyMap<string, string>,
  only?: PastIn['only'],
): Row[] {
  const moved = (only ? cameIn(all) : all).filter((one) => !one.open);
  const of = new Map<MarketId, Trade[]>();
  const endedByFill = new Map<string, string>();
  for (const trade of trades) {
    if (trade.closingFillId) endedByFill.set(trade.closingFillId, trade.id);
    const known = of.get(trade.market);
    if (known) known.push(trade);
    else of.set(trade.market, [trade]);
  }
  for (const list of of.values()) list.sort((a, b) => a.openedAt - b.openedAt);
  // only selling a coin makes something here, and months of futures alone have none
  const sales = moved.some((one) => one.kind === 'spot') ? soldOf(moved) : new Map<string, Sold | null>();
  const tradeAt = (one: Moved): string | undefined => {
    if (one.market === null || one.where === 'ideas') return undefined;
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
    // A separate network charge has no bearing on the dollars the other person received.
    const principal = !parts && one.networkFeeUnknown && !one.unsaid ? partsOf(withoutUnsaidFee(one), price, only) : parts;
    const put = principal ? add(principal.deposits, principal.withdrawals) : ZERO;
    const apart = principal ? principal.apart : ZERO;
    const ended = parts ? parts.trading : ZERO;
    const paid = parts ? parts.funding : ZERO;
    const cost = parts ? parts.fees : ZERO;
    const sale = sales.get(one.id) ?? null;
    const sold = sale && sale.made;
    const blind = sold === null && sales.has(one.id) ? one.asset : null;
    const closed = add(ended, sold ?? ZERO);
    const trade = isTrade(one) ? tradeAt(one) : undefined;
    const group = GROUP[one.kind];
    const coin = group === 'money' && !isDollar(one.asset) ? one.amount : null;
    // what never left has no amount beside it, which would read as money that is gone: its words say how much stayed
    const stayed = one.state === 'failed' && one.what !== 'deposit';
    const order = isTrade(one) ? orders?.get(one.id) : undefined;
    const row: { -readonly [K in keyof Row]: Row[K] } = {
      id: one.id,
      at: one.at,
      what: one.what,
      words: one.words,
      market: one.market,
      amount: coin === null && !stayed ? one.amount : null,
      state: one.state,
      more: one.more,
      asset: one.asset,
      effect: parts && blind === null ? str(put + apart + closed + paid + cost) : null,
      fee: aside ? own && str(-own.fees) : parts ? str(-cost) : null,
      where: one.where,
      other: one.other,
      group,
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
    // most lines have none of these, and ten thousand of them are made at once
    if (!parts && one.networkFeeUnknown) row.missingFee = true;
    if (coin !== null && !stayed) row.coin = coin;
    if (one.arrives) row.arrives = { amount: str(one.arrives.amount), asset: one.arrives.asset };
    if (one.kind === 'own' && (one.to === 'savings' || one.where === 'savings')) row.savings = true;
    if (aside) row.aside = aside;
    if (one.liquidation) row.liquidation = true;
    if (group === 'money' && one.kind !== 'swap' && one.kind !== 'apart' && one.kind !== 'gas') row.move = one.id;
    if (trade) row.trade = trade;
    if (one.proof) row.proof = one.proof;
    if (one.opens !== undefined) row.opens = one.opens;
    if (order) row.order = order;
    if (one.over) row.over = one.over;
    if (sale && sale.buying !== ZERO) row.buying = -sale.buying;
    return row;
  });
}
const HOUR_MS = 3_600_000;
/** Whether a full hour from `from` to `to` struck while this was open. What begins at the very hour pays nothing for it, and what ends then does. */
const heldOver = (from: Time, to: Time, openedAt: Time, closedAt: Time): boolean =>
  Math.max(from, (Math.floor(openedAt / HOUR_MS) + 1) * HOUR_MS) <= Math.min(to, closedAt);
type Span = { readonly market: MarketId; readonly openedAt: Time | null; readonly closedAt: Time | null };
/** The markets that pay for the hours from `from` to `to`: whatever was open then. One whose beginning isn't known counts, because it may have been. */
export const owingFor = (from: Time, to: Time, spans: readonly Span[]): readonly MarketId[] => [
  ...new Set(spans.flatMap((one) => (heldOver(from, to, one.openedAt ?? -Infinity, one.closedAt ?? Infinity) ? [one.market] : []))),
];
/** A line of this market. Funding that is pending is one line of each market that owes it. */
const isOf = (one: Row, market: MarketId): boolean =>
  one.market === market || (one.owing === null ? /-PERP$|:/i.test(market) : !!one.owing?.includes(market));
/**
 * The same rows with the funding whose amount isn't published yet, at its place among them. It is one line, whichever trades paid it: the exchange
 * says the hour, and `owing` who was open then.
 */
export function withPending(rows: readonly Row[], from: Time, to: Time, owing: readonly MarketId[] | null): readonly Row[] {
  const line: Row = {
    id: `funding-pending:${from}`,
    at: from,
    what: 'funding',
    words: `Funding ${to > from ? 'since' : 'for'} ${clockTime(from)}`,
    market: null,
    amount: null,
    state: 'done',
    more: null,
    asset: 'USDC',
    effect: null,
    fee: '0',
    where: 'trading',
    pending: true,
    owing,
    other: null,
    group: 'funding',
    put: ZERO,
    apart: ZERO,
    closed: ZERO,
    sold: null,
    blind: null,
    paid: ZERO,
    cost: ZERO,
    paidFor: 'trading',
    uncounted: null,
  };
  const at = rows.findIndex((one) => one.at <= from);
  return at < 0 ? [...rows, line] : [...rows.slice(0, at), line, ...rows.slice(at)];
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
    ...(parts.some((one) => one.buying) ? { buying: sumOf(parts.map((one) => one.buying ?? ZERO)) } : {}),
    blind: parts.find((one) => one.blind !== null)?.blind ?? null,
    paid: sums('paid'),
    cost: sums('cost'),
    uncounted: uncounted(parts),
  };
}
/** One line for each order. Its parts stay apart where a day or a trade ends between them, because sums are made of both. */
function byOrder(rows: readonly Row[]): readonly Row[] {
  // where no order came in parts, every line stands for itself
  const seen = new Set<string>();
  for (const one of rows) seen.add(one.order || one.id);
  if (seen.size === rows.length) return rows;
  const by = new Map<string, Row[]>();
  const dayOf = beginning('day');
  for (const one of rows) {
    const key = one.order ? `${one.order} ${dayOf(one.at)} ${one.trade ?? ''}` : one.id;
    const parts = by.get(key);
    if (parts) parts.push(one);
    else by.set(key, [one]);
  }
  if (by.size === rows.length) return rows;
  return [...by.values()].map((parts) => whole(parts.sort((a, b) => a.at - b.at))).sort((a, b) => b.at - a.at);
}
/** Why these lines can't be added up to what was booked, or null when every one of them can. */
export const uncounted = (rows: readonly Row[]): string | null => rows.find((row) => row.uncounted !== null)?.uncounted ?? null;

/** What a line brought by what ended on it. A coin that was sold has the fees of buying it inside as well, and of no other coin. */
const endedOn = (one: Row): Scaled => sumOf([one.closed, one.paid, one.cost, one.buying ?? ZERO]);
/**
 * What came of the coins that were sold, by the market they were sold in, with the fees of buying and selling them: the `made` of its days in Activity.
 * Null: the cost of some of them isn't known. A market where none was sold isn't in it.
 */
export function coinsSold(rows: readonly Row[]): Readonly<Record<MarketId, Dec | null>> {
  const by = new Map<MarketId, Row[]>();
  for (const one of rows) if (one.market !== null && isSale(one)) by.set(one.market, []);
  if (by.size > 0) for (const one of rows) if (one.market !== null) by.get(one.market)?.push(one);
  return Object.fromEntries(
    [...by].map(([market, own]) => [
      market,
      own.some((one) => one.blind !== null || one.uncounted !== null) ? null : str(sumOf(own.filter(isSale).map(endedOn))),
    ]),
  );
}
const isSale = (one: Row) => one.sold !== null || one.blind !== null;
/** A coin itself was bought, and that cost a fee. */
const isPaidBuy = (one: Row) => one.what === 'trade' && one.cost !== ZERO && !isSale(one) && !/-PERP$/i.test(one.market ?? '');
function tally(rows: readonly Row[]): { sums: Sums; unread: number } {
  let unread = 0;
  let missingFees = 0;
  let pending = 0;
  let closed = ZERO;
  let sold = ZERO;
  const blind = new Set<string>();
  let funding = ZERO;
  let fees = ZERO;
  let into = ZERO;
  let out = ZERO;
  let apart = ZERO;
  for (const one of rows) {
    if (one.missingFee) missingFees += 1;
    closed += one.closed;
    sold += one.sold ?? ZERO;
    if (one.blind != null) blind.add(one.blind);
    if (one.pending) pending += 1;
    else if (one.effect === null && one.blind === null) unread += 1;
    funding += one.paid;
    fees += one.cost;
    if (one.put > ZERO) into += one.put;
    else out += one.put;
    apart += one.apart;
  }
  const earned = closed + funding + fees;
  const sums = {
    ...(missingFees ? { missingFees } : {}),
    ...(pending ? { pending } : {}),
    in: str(into),
    out: str(out),
    ...(apart === ZERO ? {} : { apart: str(apart) }),
    closed: str(closed),
    ...(sold === ZERO ? {} : { sold: str(sold) }),
    ...(blind.size ? { blind: [...blind] } : {}),
    funding: str(funding),
    fees: str(fees),
    earned: str(earned),
    net: str(sumOf([into, out, apart, earned])),
    lines: rows.length,
  };
  return { sums, unread };
}
export function sumsOf(rows: readonly Row[]): Sums {
  return tally(rows).sums;
}
/** The sums of a list that several ask for in one reading: the page with everything, and the list beside it. */
const tallyOnce = perObject(tally);

// ---------------------------------------------------------------- what somebody typed

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
/** "dec", "sept" or the whole word. Mara, Mark and Augustin only begin like one. */
const monthOf = (word: string) => (word.length < 3 ? -1 : MONTHS.findIndex((month) => month.startsWith(word)));
interface Asked {
  readonly from: Time;
  readonly to: Time;
  readonly amounts: readonly { readonly way: '=' | '>' | '<'; readonly than: Scaled; readonly cents: boolean }[];
  readonly words: readonly string[];
}
/** Takes the days and the amounts out of a search; the rest are words. The days are those of the person's own clock. */
export function understood(typed: string, now: Time): Asked {
  const list = typed.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const today = new Date(now);
  const [words, amounts]: [string[], Asked['amounts'][number][]] = [[], []];
  let [from, to] = [-Infinity, Infinity];
  const span = (year: number, month: number, day: number | null) => {
    from = new Date(year, month, day ?? 1).getTime();
    to = (day === null ? new Date(year, month + 1, 1) : new Date(year, month, day + 1)).getTime();
  };
  const yearOf = (month: number) => (month > today.getMonth() ? today.getFullYear() - 1 : today.getFullYear());
  for (let k = 0; k < list.length; k++) {
    const [word, next] = [list[k]!, list[k + 1] ?? ''];
    const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(word);
    const amount = /^([<>])?[+−-]?\$?(\d[\d.,]*|[.,]\d+)$/.exec(word);
    const plain = amount ? plainly(amount[2]!) : null;
    const than = plain !== null ? dec(plain) : null;
    if (word === 'today') span(today.getFullYear(), today.getMonth(), today.getDate());
    else if (word === 'yesterday') span(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    else if (iso) span(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    else if (/^\d{1,2}$/.test(word) && monthOf(next) >= 0) {
      span(yearOf(monthOf(next)), monthOf(next), Number(word));
      k++;
    } else if (monthOf(word) >= 0) {
      const day = /^\d{1,2}$/.test(next) ? Number(next) : null;
      span(yearOf(monthOf(word)), monthOf(word), day);
      if (day !== null) k++;
    } else if (amount && plain !== null && than !== null) {
      amounts.push({ way: (amount[1] as '<' | '>' | undefined) ?? '=', than, cents: plain.includes('.') });
    } else words.push(word);
  }
  return { from, to, amounts, words };
}
const ONE = dec('1')!;
/** "250" finds 250, 250.37 and −250: what stands before the point, or all of it when somebody types the cents. */
function matchesAmount(
  { way, than, cents }: Asked['amounts'][number],
  shown: ReadonlyMap<string, readonly Dec[]> | undefined,
): (one: Row) => boolean {
  const whole = str(than).split('.')[0]!;
  const fits = (value: Dec | null | undefined) => {
    if (value == null) return false;
    // Rule out only impossible matches before parsing. A sign or leading zeros can lengthen the whole part, never shorten it.
    if (way === '=' && !value.includes(whole)) return false;
    if (way === '>') {
      const point = value.indexOf('.');
      if ((point < 0 ? value.length : point) < whole.length) return false;
    }
    const signed = dec(value);
    if (signed === null) return false;
    const size = signed < ZERO ? -signed : signed;
    if (way === '>') return size > than;
    if (way === '<') return size < than && size > ZERO;
    return cents ? size === than : size - (size % ONE) === than;
  };
  return (one) => fits(one.amount) || fits(one.coin) || fits(one.effect) || (way === '=' && !!shown?.get(one.id)?.some(fits));
}

// Like the calendar, carry fractions of a cent across midnight. Only days that have rows are needed here.
const dayTotals = perObject((rows: readonly Row[]) => {
  const by = new Map<Time, Scaled>();
  const day = beginning('day');
  for (const row of rows) {
    const at = day(row.at);
    by.set(at, (by.get(at) ?? ZERO) + row.closed + row.paid + row.cost);
  }
  const totals = new Map<Time, Pick<Day, 'booked' | 'cents'>>();
  let ever = ZERO;
  for (const [at, booked] of [...by].sort(([a], [b]) => a - b)) {
    totals.set(at, { booked: str(booked), cents: str(dayCents(ever, ever + booked)) });
    ever += booked;
  }
  return totals;
});
/** Match the displayed group as a whole, keeping every constituent payment in the sums and file. */
const amountsOnScreen = perObject((rows: readonly Row[]) =>
  kept(({ history, days }: { history: readonly Trade[]; days: ReturnType<typeof dayTotals> | undefined }) => {
    const index = new Map<string, readonly Dec[]>();
    const trades = new Map(history.map((t) => [t.id, t]));
    const last = lastOf(rows, trades);
    const day = beginning('day');
    for (const { of, at } of gathered(rows, days ? 'day' : 'hour')) {
      const l = of[0]!;
      const values: Dec[] = [];
      const total = days?.get(day(at));
      if (l.what === 'funding') {
        const parts = of.map((one) => dec(of.length === 1 ? one.amount : one.effect));
        if (parts.some((part) => part === null)) continue;
        const sum = sumOf(parts as Scaled[]);
        values.push(str(centsNear(sum)));
        if (total && dec(total.booked) === sum) values.push(total.cents);
      } else if (l.what === 'trade') {
        const trade = l.trade ? trades.get(l.trade) : undefined;
        const part = partOf(l, trade, last.has(l.id));
        const coin = coinFill(l);
        if (!coin && onlyFee(l, trade, part)) {
          if (l.fee !== null && isDec(l.fee) && dec(l.fee) !== ZERO) values.push(cut(l.fee, 2));
        } else {
          const amount = coin?.usd ?? madeBy(l, trade, part);
          if (amount !== null && isDec(amount)) {
            values.push(str(centsNear(dec(amount)!)));
            const allocated = dayResult(amount, total);
            if (!coin && allocated !== amount && allocated !== null) values.push(allocated);
          }
        }
        const match = PART.exec(l.more ?? '');
        if (match && isDec(match[1]!) && isDec(match[2]!)) values.push(match[1]!, str(roundScaled(dec(match[2])!, 6)));
      } else if (l.savings && l.amount !== null && isDec(l.amount)) values.push(savingsMoved(l.amount));
      if (values.length) for (const one of of) index.set(one.id, values);
    }
    return index;
  }),
);
const NO_TRADES: readonly Trade[] = [];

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
const searchTextByRow = new WeakMap<Row, string>();
function searchTextOf(one: Row): string {
  let says = searchTextByRow.get(one);
  if (says === undefined) {
    says =
      `${one.words}${byForce(one)} ${one.more ?? ''} ${one.asset} ${one.amount ?? ''} ${one.market ?? one.owing?.join(' ') ?? ''} ${one.proof?.value ?? ''} ${one.other ?? ''} ${one.id}`.toLowerCase();
    searchTextByRow.set(one, says);
  }
  return says;
}

// SOL must not find "sold", nor ETH find ETHFI. A bare ticker can follow a venue prefix,
// but STX-PERP and xyz:STX-PERP are different contracts. Addresses and references still accept fragments.
function matchesWord(word: string): (one: Row) => boolean {
  if (word.startsWith('0x') || !/^[a-z0-9]+(?:[:-][a-z0-9]+)*$/.test(word)) return (one) => searchTextOf(one).includes(word);
  const before = word.includes('-') ? /[\w:]/ : /\w/;
  const prefix = word.length >= 3 && word !== 'sol';
  return (one) => {
    const text = searchTextOf(one);
    let at = text.indexOf(word);
    if (at === -1) return false;
    for (; at !== -1; at = text.indexOf(word, at + 1)) {
      if (!before.test(text.charAt(at - 1)) && !/\w/.test(text.charAt(at + word.length))) return true;
    }
    // The exchange writes kPEPE for a thousand PEPE. Keep the bare coin name without stripping a capital K.
    if (one.market?.startsWith('k') && one.market.split('-')[0]!.slice(1).toLowerCase() === word) return true;
    // A person can still type “deposit” for “deposited”, “fund” for “funding”, or the start of a name.
    // Keep symbols out of this prefix search, including a spot pair and its quote.
    if (prefix && one.words.split(/\s+/).some((part) => part !== one.market && part !== one.asset && part.toLowerCase().startsWith(word)))
      return true;
    return word.length >= 4 && !!(one.other?.toLowerCase().includes(word) || one.proof?.value.toLowerCase().includes(word));
  };
}

export function activityOf(
  rows: readonly Row[],
  ask: ActivityAsk,
  many: number,
  gaps: readonly string[],
  now: Time,
  history: readonly Trade[] = NO_TRADES,
): Activity & { readonly sums: Sums } {
  const { from, to, amounts, words } = understood(ask.text ?? '', now);
  const minFrom = Math.max(from, ask.from ?? -Infinity);
  const maxTo = Math.min(to, ask.to ?? Infinity);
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
          : rows.filter((one) => (what === undefined || one.group === what) && (market === undefined || isOf(one, market)));
      grouped = byOrder(inside);
      byFilter.set(filterKey, grouped);
    }
  } else {
    // The time is asked of each part: an order that began before it counts with what filled since, so the sums stay those of that time.
    const inside = rows.filter((one) => {
      if (one.at < minFrom || one.at >= maxTo) return false;
      if (what !== undefined && one.group !== what) return false;
      return market === undefined || isOf(one, market);
    });
    grouped = byOrder(inside);
  }
  // Comparisons still use exact amounts. An equality can also name the rounded figure on the screen.
  const shown = amounts.some((a) => a.way === '=')
    ? amountsOnScreen(grouped)({ history, days: what === 'funding' ? undefined : dayTotals(rows) })
    : undefined;
  const matches = [...words.map(matchesWord), ...amounts.map((a) => matchesAmount(a, shown))];
  const hits =
    !ask.id && matches.length === 0
      ? grouped
      : !ask.id && matches.length === 1
        ? grouped.filter(matches[0]!)
        : grouped.filter((one) => {
            if (ask.id && one.id !== ask.id && !one.parts?.includes(ask.id)) return false;
            for (const match of matches) if (!match(one)) return false;
            return true;
          });
  const { sums, unread } = tallyOnce(hits);
  const blind = sums.blind ?? [];
  const page = pageOf(hits, many, ask.what === 'funding');
  return {
    lines: page.map(
      ({
        other: _o,
        group: _g,
        order: _n,
        over: _v,
        owing: _q,
        put: _p,
        apart: _a,
        closed: _c,
        sold: _s,
        buying: _buying,
        blind: _b,
        paid: _f,
        cost: _k,
        paidFor: _w,
        uncounted: _u,
        missingFee: _missingFee,
        ...line
      }): Line => line,
    ),
    sums,
    ...(ask.text ? { comesTo: comesTo(hits, history) } : {}),
    gaps: [
      ...gaps,
      ...hits.flatMap((one) => (one.pending ? [`The amount of ${one.words.replace('F', 'f')} is pending, so the sums leave it out`] : [])),
      ...(unread > 0
        ? [
            `The effect of ${unread === 1 ? 'one line' : `${unread} lines`} on your total is unknown. The sums leave ${unread === 1 ? 'it' : 'them'} out`,
          ]
        : []),
      ...(blind.length > 0
        ? [`Your PnL on the ${blind.join(', ')} you sold is unknown: some of it wasn’t bought here. Only the fees are counted`]
        : []),
    ],
    more: hits.length > page.length,
  };
}

// ---------------------------------------------------------------- by day, by market, by year

type By = Exclude<Starts, 'year'>;
/** The same for many moments of one reading. Lines that lie side by side are mostly of one day, so its beginning and its end are asked for once. */
function beginning(by: By): (at: Time) => Time {
  let [from, to]: [Time, Time] = [0, 0];
  return (at) => {
    if (at >= from && at < to) return from;
    from = begins(at, by);
    to = begins(after(from, by), by);
    return from;
  };
}
function after(at: Time, by: By): Time {
  const day = new Date(at);
  if (by === 'month') day.setMonth(day.getMonth() + 1);
  else day.setDate(day.getDate() + (by === 'week' ? 7 : 1));
  return day.getTime();
}

const dayCents = (before: Scaled, after: Scaled): Scaled => sub(centsNear(after), centsNear(before));
/** Whole ones, also the one in which `since` lies. */
export function daysOf(rows: readonly Row[], trades: readonly Trade[], since: Time, now: Time, by: By = 'day'): Day[] {
  const all = new Map<Time, { rows: Row[]; won: number; lost: number }>();
  for (let at = begins(since, by); at <= now; at = after(at, by)) all.set(at, { rows: [], won: 0, lost: 0 });
  const start = beginning(by);
  for (const one of rows) all.get(start(one.at))?.rows.push(one);
  for (const one of trades) {
    const day = all.get(start(one.closedAt));
    if (!day) continue;
    const result = won(one);
    if (result > 0) day.won += 1;
    else if (result < 0) day.lost += 1;
  }
  const first = begins(since, by);
  // from the account's beginning, wherever this list begins, so that a day has the same cents in every one
  let ever = ZERO;
  for (const one of rows) if (one.at < first) ever += one.closed + one.paid + one.cost;
  let soFar = ZERO;
  return [...all].map(([at, day]): Day => {
    const { closed, sold, blind, funding, fees, earned, missingFees, pending } = sumsOf(day.rows);
    const before = ever;
    [ever, soFar] = [add(ever, dec(earned)!), add(soFar, dec(earned)!)];
    const markets = new Map<MarketId, { booked: Scaled; made: Scaled | null; sold: boolean }>();
    const ideas = day.rows.filter((one) => one.where === 'ideas' && one.what === 'trade' && !one.aside);
    for (const one of day.rows) {
      if (one.market === null) continue;
      const of = markets.get(one.market) ?? { booked: ZERO, made: null, sold: false };
      of.booked += one.closed + one.paid + one.cost;
      // the fee of buying a coin waits with it: it comes back with `buying` once that coin is sold
      if (!isPaidBuy(one)) of.made = add(of.made ?? ZERO, endedOn(one));
      of.sold ||= isSale(one);
      markets.set(one.market, of);
    }
    return {
      at,
      ...(missingFees ? { missingFees } : {}),
      ...(pending ? { pending } : {}),
      closed,
      ...(sold === undefined ? {} : { sold }),
      ...(blind === undefined ? {} : { blind }),
      ...(ideas.length ? { ideas: str(sumOf(ideas.map((one) => one.closed))) } : {}),
      funding,
      fees,
      booked: earned,
      cents: str(dayCents(before, ever)),
      soFar: str(soFar),
      won: day.won,
      lost: day.lost,
      markets: [...markets]
        .filter(([, { booked, made }]) => booked !== ZERO || (made ?? ZERO) !== ZERO)
        .map(([market, { booked, made, sold }]) => ({
          market,
          booked: str(booked),
          ...(made === null ? {} : { made: str(made) }),
          ...(sold ? { sold: true as const } : {}),
        })),
    };
  });
}
const won = (one: Trade) => compare(dec(one.result) ?? ZERO, ZERO);

export interface ResultsBase {
  readonly since: Time;
  readonly closed: Scaled;
  readonly funding: Dec;
  readonly pending: number;
  readonly fees: Dec;
  readonly byMarket: ReadonlyMap<MarketId | null, { readonly closed: Scaled; readonly funding: Scaled; readonly fees: Scaled }>;
  readonly wonByMarket: ReadonlyMap<MarketId | null, number>;
  readonly lostByMarket: ReadonlyMap<MarketId | null, number>;
  readonly won: number;
  readonly lost: number;
}

/** The settled part of `resultsOf`, which depends only on the range start, rows and ended trades (not on live open marks). */
export function resultsBaseOf(since: Time, rows: readonly Row[], trades: readonly Trade[]): ResultsBase {
  let closedAll = ZERO;
  let soldAll = ZERO;
  let fundingAll = ZERO;
  let feesAll = ZERO;
  let pending = 0;
  const byMarket = new Map<MarketId | null, { closed: Scaled; funding: Scaled; fees: Scaled }>();
  for (const one of rows) {
    if (one.at <= since) continue;
    if (one.pending) pending += 1;
    closedAll += one.closed;
    if (one.sold !== null) soldAll += one.sold;
    fundingAll += one.paid;
    feesAll += one.cost;
    if (one.closed === ZERO && one.paid === ZERO && one.cost === ZERO) continue;
    let row = byMarket.get(one.market);
    if (!row) {
      row = { closed: ZERO, funding: ZERO, fees: ZERO };
      byMarket.set(one.market, row);
    }
    row.closed += one.closed;
    row.funding += one.paid;
    row.fees += one.cost;
  }
  const wonByMarket = new Map<MarketId | null, number>();
  const lostByMarket = new Map<MarketId | null, number>();
  let wonCount = 0;
  let lostCount = 0;
  for (const trade of trades) {
    if (trade.closedAt <= since) continue;
    const outcome = won(trade);
    if (outcome > 0) {
      wonCount += 1;
      wonByMarket.set(trade.market, (wonByMarket.get(trade.market) ?? 0) + 1);
    } else if (outcome < 0) {
      lostCount += 1;
      lostByMarket.set(trade.market, (lostByMarket.get(trade.market) ?? 0) + 1);
    }
  }
  return {
    since,
    // what a coin made until it was sold is in what the coins did, and would count twice
    closed: sub(closedAll, soldAll),
    funding: str(fundingAll),
    pending,
    fees: str(feesAll),
    byMarket,
    wonByMarket,
    lostByMarket,
    won: wonCount,
    lost: lostCount,
  };
}

/** Combines a memoized settled base with the current moment and open positions. */
export function resultsFromBase(
  start: Moment,
  end: Moment,
  base: ResultsBase,
  open: readonly { readonly market: MarketId; readonly profit: Dec }[],
): Results {
  const change = changeOf(start, end);
  let openNow = ZERO;
  const by = new Map<MarketId | null, { closed: Scaled; open: Scaled; funding: Scaled; fees: Scaled }>();
  for (const [id, row] of base.byMarket) {
    by.set(id, { closed: row.closed, open: ZERO, funding: row.funding, fees: row.fees });
  }
  for (const one of open) {
    const profit = dec(one.profit) ?? ZERO;
    openNow += profit;
    let row = by.get(one.market);
    if (!row) {
      row = { closed: ZERO, open: ZERO, funding: ZERO, fees: ZERO };
      by.set(one.market, row);
    }
    row.open += profit;
  }
  const market = [...by].map(([id, one]): { readonly row: ResultRow; readonly magnitude: Scaled } => {
    const total = sumOf([one.closed, one.open, one.funding, one.fees]);
    return {
      magnitude: total < ZERO ? -total : total,
      row: {
        market: id,
        closed: str(one.closed),
        openNow: str(one.open),
        funding: str(one.funding),
        fees: str(one.fees),
        total: str(total),
        won: base.wonByMarket.get(id) ?? 0,
        lost: base.lostByMarket.get(id) ?? 0,
      },
    };
  });
  market.sort((a, b) => compare(b.magnitude, a.magnitude));
  const coins = dec(change.coins)!;
  return {
    since: start.t,
    total: str(sumOf([dec(change.trading)!, coins, dec(change.funding)!, dec(change.fees)!])),
    closed: str(base.closed),
    openNow: str(openNow),
    // what trading made is what was closed and what the open trades moved by
    openBefore: str(sub(add(base.closed, openNow), dec(change.trading)!)),
    coins: change.coins,
    funding: base.funding,
    ...(base.pending ? { pending: base.pending } : {}),
    fees: base.fees,
    rows: market.map((one) => one.row),
    won: base.won,
    lost: base.lost,
    left: [],
  };
}

/** What a range earned, from the same two moments as `change`, so that both say the same. */
export function resultsOf(
  start: Moment,
  end: Moment,
  rows: readonly Row[],
  trades: readonly Trade[],
  open: readonly { readonly market: MarketId; readonly profit: Dec }[],
): Results {
  return resultsFromBase(start, end, resultsBaseOf(start.t, rows, trades), open);
}

/** When anything was booked: a trade, a funding, or a withdrawal that cost something. */
export const bookedOf = (rows: readonly Row[]): Time[] =>
  rows.filter((one) => one.group !== 'money' || one.cost !== ZERO || one.missingFee).map((one) => one.at);
/** From the first year in which anything was booked. */
export function yearsOf(rows: readonly Row[], trades: readonly Trade[], now: Time): Year[] {
  const booked = bookedOf(rows);
  if (booked.length === 0) return [];
  const out: Year[] = [];
  for (let year = new Date(booked.reduce((a, b) => Math.min(a, b))).getFullYear(); year <= new Date(now).getFullYear(); year++) {
    const [from, to] = [new Date(year, 0).getTime(), new Date(year + 1, 0).getTime()];
    const { closed, sold, blind, funding, fees, earned } = sumsOf(rows.filter((one) => one.at >= from && one.at < to));
    let wins = 0;
    let losses = 0;
    for (const trade of trades) {
      if (!(trade.closedAt >= from && trade.closedAt < to)) continue;
      const outcome = won(trade);
      if (outcome > 0) wins++;
      else if (outcome < 0) losses++;
    }
    out.unshift({
      id: String(year),
      running: to > now,
      closed,
      ...(sold === undefined ? {} : { sold }),
      ...(blind === undefined ? {} : { blind }),
      funding,
      fees,
      booked: earned,
      won: wins,
      lost: losses,
    });
  }
  return out;
}

// ---------------------------------------------------------------- on paper
