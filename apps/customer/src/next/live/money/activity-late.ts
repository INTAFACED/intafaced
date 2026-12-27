/**
 * What the first screen shows nothing of: the days, the results by market, the years, and what somebody typed into the search of Activity. It comes in a file
 * of its own (`activity-comes.ts`). The lines and the sums that it is made from are those of `activity.ts`.
 */
import { add, compare, dec, roundScaled, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec, MarketId, Time, Trade } from '../../plug';
import type { Activity, ActivityAsk, Day, ResultRow, Results, Sums, Year } from '../../plug/money';
import { begins, isSale, iso, linesOf, plainly, sheet, sumsOf, type By, type Row } from './activity';
import { changeOf, type Moment } from './past';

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
    const amount = /^([<>])?\$?(\d[\d.,]*|[.,]\d+)$/.exec(word);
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
function fits(row: Row, { way, than, cents }: Asked['amounts'][number]): boolean {
  return [row.amount, row.coin, row.effect].some((value) => {
    const signed = dec(value);
    if (signed === null) return false;
    const size = signed < ZERO ? -signed : signed;
    if (way === '>') return size > than;
    if (way === '<') return size < than && size > ZERO;
    return cents ? size === than : size - (size % ONE) === than;
  });
}

const searchTextByRow = new WeakMap<Row, string>();
function searchTextOf(one: Row): string {
  let says = searchTextByRow.get(one);
  if (says === undefined) {
    says =
      `${one.words} ${one.more ?? ''} ${one.asset} ${one.amount ?? ''} ${one.market ?? ''} ${one.proof?.value ?? ''} ${one.other ?? ''} ${one.id}`.toLowerCase();
    searchTextByRow.set(one, says);
  }
  return says;
}

/** The lines that are asked for, also by what somebody typed. */
export function activityOf(
  rows: readonly Row[],
  ask: ActivityAsk,
  many: number,
  gaps: readonly string[],
  now: Time,
): Activity & { readonly sums: Sums } {
  const { from, to, amounts, words } = understood(ask.text ?? '', now);
  const fitsAll = (one: Row): boolean => {
    if (words.length > 0) {
      const says = searchTextOf(one);
      if (!words.every((word) => says.includes(word))) return false;
    }
    return amounts.every((amount) => fits(one, amount));
  };
  return linesOf(rows, ask, many, gaps, { from, to, fits: words.length === 0 && amounts.length === 0 ? null : fitsAll });
}

// ---------------------------------------------------------------- by day, by market, by year

function after(at: Time, by: By): Time {
  const day = new Date(at);
  if (by === 'month') day.setMonth(day.getMonth() + 1);
  else day.setDate(day.getDate() + (by === 'week' ? 7 : 1));
  return day.getTime();
}

const CENTS = 2;
/** Whole ones, also the one in which `since` lies. */
export function daysOf(rows: readonly Row[], trades: readonly Trade[], since: Time, now: Time, by: By = 'day'): Day[] {
  const all = new Map<Time, { rows: Row[]; trades: Trade[] }>();
  for (let at = begins(since, by); at <= now; at = after(at, by)) all.set(at, { rows: [], trades: [] });
  for (const one of rows) all.get(begins(one.at, by))?.rows.push(one);
  for (const one of trades) all.get(begins(one.closedAt, by))?.trades.push(one);
  const first = begins(since, by);
  // from the account's beginning, wherever this list begins, so that a day has the same cents in every one
  let ever = sumOf(rows.flatMap((one) => (one.at < first ? [one.closed, one.paid, one.cost] : [])));
  let soFar = ZERO;
  return [...all].map(([at, day]): Day => {
    const { closed, sold, blind, funding, fees, earned } = sumsOf(day.rows);
    const before = roundScaled(ever, CENTS);
    [ever, soFar] = [add(ever, dec(earned)!), add(soFar, dec(earned)!)];
    const markets = new Map<MarketId, Scaled>();
    const sales = new Set(day.rows.filter(isSale).map((one) => one.market));
    for (const one of day.rows)
      if (one.market !== null) markets.set(one.market, sumOf([markets.get(one.market) ?? ZERO, one.closed, one.paid, one.cost]));
    return {
      at,
      closed,
      ...(sold === undefined ? {} : { sold }),
      ...(blind === undefined ? {} : { blind }),
      funding,
      fees,
      booked: earned,
      cents: str(sub(roundScaled(ever, CENTS), before)),
      soFar: str(soFar),
      won: day.trades.filter((one) => won(one) > 0).length,
      lost: day.trades.filter((one) => won(one) < 0).length,
      markets: [...markets]
        .filter(([, booked]) => booked !== ZERO)
        .map(([market, booked]) => ({ market, booked: str(booked), ...(sales.has(market) ? { sold: true as const } : {}) })),
    };
  });
}
const won = (one: Trade) => compare(dec(one.result) ?? ZERO, ZERO);

export interface ResultsBase {
  readonly since: Time;
  readonly closed: Scaled;
  readonly funding: Dec;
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
  const byMarket = new Map<MarketId | null, { closed: Scaled; funding: Scaled; fees: Scaled }>();
  for (const one of rows) {
    if (one.at <= since) continue;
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
  rows.filter((one) => one.group !== 'money' || one.cost !== ZERO).map((one) => one.at);
/** From the first year in which anything was booked. */
export function yearsOf(rows: readonly Row[], trades: readonly Trade[], now: Time): Year[] {
  const booked = bookedOf(rows);
  if (booked.length === 0) return [];
  const out: Year[] = [];
  for (let year = new Date(booked.reduce((a, b) => Math.min(a, b))).getFullYear(); year <= new Date(now).getFullYear(); year++) {
    const [from, to] = [new Date(year, 0).getTime(), new Date(year + 1, 0).getTime()];
    const { closed, sold, blind, funding, fees, earned } = sumsOf(rows.filter((one) => one.at >= from && one.at < to));
    const ended = trades.filter((one) => one.closedAt >= from && one.closedAt < to);
    out.unshift({
      id: String(year),
      running: to > now,
      closed,
      ...(sold === undefined ? {} : { sold }),
      ...(blind === undefined ? {} : { blind }),
      funding,
      fees,
      booked: earned,
      won: ended.filter((one) => won(one) > 0).length,
      lost: ended.filter((one) => won(one) < 0).length,
    });
  }
  return out;
}

// ---------------------------------------------------------------- on paper

type Shared = { readonly trade: Omit<Trade, 'result'> };
/** `unshared`: trades of which only the funding isn't known. They stand among the others, and their result says so. */
export function yearFile(one: Year, trades: readonly Trade[], unshared: readonly Shared[] = []): string {
  const ofYear = (trade: { closedAt: Time }) => String(new Date(trade.closedAt).getFullYear()) === one.id;
  const all = [...trades, ...unshared.map(({ trade }) => ({ ...trade, result: 'not known' }))].filter(ofYear);
  const some = unshared.some(({ trade }) => ofYear(trade));
  return sheet([
    ['Opened (UTC)', 'Closed (UTC)', 'Market', 'Side', 'Size', 'Entry', 'Exit', 'Net result after fees and funding, USD', 'Ended'],
    ...all
      .sort((a, b) => b.closedAt - a.closedAt)
      .map((trade) => [
        iso(trade.openedAt),
        iso(trade.closedAt),
        trade.market,
        trade.side,
        trade.size,
        trade.entry,
        trade.exit,
        trade.result,
        trade.ended,
      ]),
    [],
    ['Booked in the year, USD'],
    ['Closed futures trades', str(sub(dec(one.closed)!, dec(one.sold ?? '0')!))],
    ['Coins you sold, against what they cost on average', one.sold ?? '0'],
    ['Funding', one.funding],
    ['Fees', one.fees],
    ['Together', one.booked],
    [],
    [
      one.blind
        ? `Not in these figures: what you made on the ${one.blind.join(', ')} you sold. Some of it wasn’t bought here, so its cost isn’t known.`
        : 'Every sale of a coin is in your activity list.',
    ],
    ...(some
      ? [
          [
            'Where a result isn’t known, the exchange lists that trade’s funding only as one sum for the day. All of it is in the year’s funding above.',
          ],
        ]
      : []),
  ]);
}
