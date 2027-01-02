/** A year for whoever does somebody's taxes: every coin sold with the purchases it came from, every futures trade, and how both come to the app's figures. */
import type { DayRates } from '@intafaced/contracts/trade-day-rates-procedures';
import { add, dec, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import { deviceTimeZone } from '../../../shared/time';
import { centsNear } from '../../base/cents.ts';
import { METHODS, missingCost, NO_TAX_SUM } from '../../base/tax-words.ts';
import type { Holding, Time } from '../../plug';
import type { Year } from '../../plug/money';
import type { Ended, Unshared } from '../trades-of';
import { sheet } from './files';
import { salesOf, type Method, type Sale, type Taken, type Worth } from './lots';
import type { Moved } from './moved';

const two = (value: number) => String(value).padStart(2, '0');
/** On the person's own clock, as the app counts a year: "2026-12-31". */
const dayOn = (at: Time): string => {
  const day = new Date(at);
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
};
const clock = (at: Time): string => {
  const day = new Date(at);
  return `${dayOn(at)} ${two(day.getHours())}:${two(day.getMinutes())}:${two(day.getSeconds())}`;
};
const daysBetween = (from: Time, to: Time): string => String(Math.round((Date.parse(dayOn(to)) - Date.parse(dayOn(from))) / 86_400_000));

interface Rate {
  /** The day it was published for: that one or, over a weekend or a holiday, the last before it. */
  readonly day: string;
  /** How much of the currency one dollar was. */
  readonly rate: Scaled;
}
const EIGHT = 10n ** 8n;
/** As fine as the exchange's own amounts: 8 decimals. */
const FINE = 10n ** 10n;
/** Ten days: longer than any row of holidays. Further back it is no rate of that day any more. */
const MOST_BEFORE = 10 * 86_400_000;
/** One dollar in the currency, on any day of these years. Two rates against the euro, divided and rounded half up to 8 decimals, as the file says. */
export function ratesOf(years: readonly DayRates[]): (at: Time) => Rate | null {
  const days = new Map(years.flatMap((one) => one.days).map((one) => [one.day, one]));
  const sorted = [...days.keys()].sort();
  const known = new Map<string, Rate | null>();
  return (at) => {
    const asked = dayOn(at);
    const had = known.get(asked);
    if (had !== undefined) return had;
    let [from, to] = [0, sorted.length];
    while (from < to) {
      const middle = (from + to) >>> 1;
      if (sorted[middle]! <= asked) from = middle + 1;
      else to = middle;
    }
    const one = days.get(sorted[from - 1] ?? '');
    const [usd, own] = [dec(one?.usd), dec(one?.own)];
    const is =
      !one || !usd || !own || Date.parse(asked) - Date.parse(one.day) > MOST_BEFORE
        ? null
        : { day: one.day, rate: ((own * EIGHT * 2n + usd) / (usd * 2n)) * FINE };
    known.set(asked, is);
    return is;
  };
}

export interface TaxReport {
  readonly year: Year;
  readonly method: Method;
  /** Null: in dollars alone. */
  readonly rates: readonly DayRates[] | null;
  /** The moves that count, the same that the year's sums are made of. `aside`: those beside a copied account, by id. */
  readonly moved: readonly Moved[];
  readonly aside?: ReadonlySet<string>;
  readonly ended: readonly Ended[];
  /** Trades of which only the funding isn't known. They stand among the others, and say so. */
  readonly unshared?: readonly Unshared[];
  /** Coins that lie there and that no purchase or transfer explains. */
  readonly unexplained?: readonly string[];
}
/** The first year whose rates the file needs: that of the oldest purchase of a coin sold in this one. */
export function ratesSince({ year, method, moved }: Pick<TaxReport, 'year' | 'method' | 'moved'>): number {
  const bought = salesOf(moved, method)
    .filter((one) => inYear(one.at, year.id))
    .flatMap(({ took }) => took.flatMap((one) => one.at ?? []));
  return bought.reduce((first, at) => Math.min(first, new Date(at).getFullYear()), Number(year.id));
}
const inYear = (at: Time, year: string) => String(new Date(at).getFullYear()) === year;

const UNKNOWN = 'not known';
const said = (value: Scaled | null): string => (value === null ? UNKNOWN : str(value));
/** Null as soon as one of them is. */
const plus = (...values: readonly (Scaled | null)[]): Scaled | null =>
  values.reduce<Scaled | null>((sum, value) => (sum === null || value === null ? null : add(sum, value)), ZERO);
const minus = (value: Scaled | null): Scaled | null => (value === null ? null : -value);
const cents = (value: Scaled | null): Scaled | null => (value === null ? null : centsNear(value));
/** What a sale brought or cost, over the purchases it took from. Rounded one way, and the last part takes the rest, so that together they are the whole. */
function spread(whole: Scaled | null, parts: readonly Scaled[], up: boolean): (Scaled | null)[] {
  if (whole === null) return parts.map(() => null);
  const all = sumOf(parts);
  let left = whole;
  return parts.map((part, i) => {
    if (i === parts.length - 1) return left;
    const under = all * FINE;
    const over = whole * part;
    const share = (up && over > ZERO ? (over + under - 1n) / under : over / under) * FINE;
    left = sub(left, share);
    return share;
  });
}

const PLACES: Partial<Record<Holding['where'], string>> = {
  trading: 'Trading',
  wallet: 'Wallet',
  ideas: 'Ideas',
  orders: 'Wallet for orders',
};
const WHY: Record<Taken['came'], (at: Time | null) => string> = {
  bought: () => '',
  'moved in': (at) => `Moved in${at === null ? '' : ` on ${dayOn(at)}`}. When it was bought and for how much isn’t known here.`,
  exchanged: (at) => `Got for another coin${at === null ? '' : ` on ${dayOn(at)}`}. What that was worth in dollars isn’t known here.`,
  'not listed': () => 'It was there before the first purchase the exchange lists.',
  mixed: () => 'Some of these weren’t bought here, so the average cost isn’t known.',
};
/** A column, its cell in each line, and whether the lines add up to something. */
type Column<T> = readonly [
  name: string,
  cell: (one: T) => string,
  sum?: (one: T) => Scaled | null,
  words?: (value: Scaled | null) => string,
];
function table<T>(name: string, columns: readonly Column<T>[], lines: readonly T[], none: string): string[][] {
  if (lines.length === 0) return [[name], [none]];
  const whole = columns.every(([, , sum]) => !sum || lines.every((one) => sum(one) !== null));
  return [
    [name],
    columns.map(([head]) => head),
    ...lines.map((one) => columns.map(([, cell]) => cell(one))),
    columns.map(([, , sum], i) =>
      i === 0 ? (whole ? 'Total' : 'Total of the known amounts') : sum ? str(sumOf(lines.flatMap((one) => sum(one) ?? []))) : '',
    ),
  ];
}
const column = <T>(name: string, of: (one: T) => Scaled | null): Column<T> => [name, (one) => said(of(one)), of];

/** One purchase in one sale. */
interface Part {
  readonly sale: Sale;
  readonly took: Taken;
  readonly proceeds: Scaled | null;
  readonly fee: Scaled | null;
  readonly gain: Scaled | null;
  readonly net: Scaled | null;
  readonly own: Record<'proceeds' | 'cost' | 'fees' | 'net', Scaled | null>;
}
interface Closed {
  readonly trade: Unshared['trade'];
  readonly closed: Scaled;
  readonly fees: Scaled;
  readonly funding: Scaled | null;
  readonly own: Record<'closed' | 'funding' | 'fees' | 'net', Scaled | null>;
}

export function yearFile({ year, method, rates, moved, aside, ended, unshared = [], unexplained = [] }: TaxReport): string {
  const currency = rates?.[0]?.currency ?? 'USD';
  const source = rates?.[0]?.source;
  const rateOf = ratesOf(rates ?? []);
  const worth: Worth = (at, dollars) => {
    const one = rateOf(at);
    return one && times(dollars, one.rate);
  };
  const parts = salesOf(moved, method, worth)
    .filter((one) => inYear(one.at, year.id) && !aside?.has(one.id))
    .flatMap((sale): Part[] => {
      const many = sale.took.map((one) => one.many);
      const [got, paid] = [spread(sale.proceeds, many, false), spread(sale.fee, many, true)];
      return sale.took.map((took, i) => {
        const [proceeds, fee] = [got[i]!, paid[i]!];
        const gain = plus(proceeds, minus(took.cost));
        const own = {
          proceeds: cents(proceeds === null ? null : worth(sale.at, proceeds)),
          cost: cents(took.own?.cost ?? null),
          fees: cents(plus(took.own?.fee ?? null, fee === null ? null : worth(sale.at, fee))),
        };
        return {
          sale,
          took,
          proceeds,
          fee,
          gain,
          net: plus(gain, minus(took.fee), minus(fee)),
          own: { ...own, net: plus(own.proceeds, minus(own.cost), minus(own.fees)) },
        };
      });
    });
  const trades = [...ended, ...unshared]
    .filter(({ trade }) => inYear(trade.closedAt, year.id))
    .sort((a, b) => a.trade.closedAt - b.trade.closedAt)
    .map(({ trade, closed, fees, funding }): Closed => {
      const at = (value: Scaled | null) => cents(value === null ? null : worth(trade.closedAt, value));
      const own = { closed: at(closed), funding: at(funding), fees: at(fees) };
      return { trade, closed, fees, funding, own: { ...own, net: plus(own.closed, own.funding, minus(own.fees)) } };
    });

  const each = `${currency} for 1 USD`;
  const rated = (at: Time): string => said(rateOf(at)?.rate ?? null);
  const ratedOn = (at: Time): string => rateOf(at)?.day ?? UNKNOWN;
  const bought = ({ took }: Part): string => (took.came === 'bought' && took.at !== null ? clock(took.at) : UNKNOWN);
  const fifo = method === 'fifo';
  const sold: Column<Part>[] = [
    ['Sold', ({ sale }) => clock(sale.at)],
    ['Coin', ({ sale }) => sale.asset],
    ['Where', ({ sale }) => PLACES[sale.where] ?? sale.where],
    ['Amount', ({ took }) => str(took.many)],
    [fifo ? 'Bought' : 'First bought', bought],
    fifo
      ? ['Days held', (one) => (bought(one) === UNKNOWN ? UNKNOWN : daysBetween(one.took.at!, one.sale.at))]
      : ['Last bought', ({ took }) => (took.until === null ? UNKNOWN : clock(took.until))],
    column('Proceeds, USD', (one) => one.proceeds),
    column('Cost, USD', (one) => one.took.cost),
    column('Gain before fees, USD', (one) => one.gain),
    column('Fees paid when bought, USD', (one) => one.took.fee),
    column('Fees paid when sold, USD', (one) => one.fee),
    column('Gain after fees, USD', (one) => one.net),
    ...(rates
      ? [
          ...(fifo
            ? ([
                [`When bought: ${each}`, (one) => (bought(one) === UNKNOWN ? UNKNOWN : rated(one.took.at!))],
                ['Rate of', (one) => (bought(one) === UNKNOWN ? UNKNOWN : ratedOn(one.took.at!))],
              ] satisfies Column<Part>[])
            : ([[`When bought: ${each}`, () => 'each purchase at its own day’s rate']] satisfies Column<Part>[])),
          [`When sold: ${each}`, ({ sale }) => rated(sale.at)] satisfies Column<Part>,
          ['Rate of', ({ sale }) => ratedOn(sale.at)] satisfies Column<Part>,
          column<Part>(`Proceeds, ${currency}`, (one) => one.own.proceeds),
          column<Part>(`Cost, ${currency}`, (one) => one.own.cost),
          column<Part>(`Fees paid, ${currency}`, (one) => one.own.fees),
          column<Part>(`Gain after fees, ${currency}`, (one) => one.own.net),
        ]
      : []),
    [
      'Note',
      ({ took, proceeds }) => [WHY[took.came](took.at), proceeds === null ? 'Sold for another coin.' : ''].filter(Boolean).join(' '),
    ],
  ];
  const futures: Column<Closed>[] = [
    ['Opened', ({ trade }) => clock(trade.openedAt)],
    ['Closed', ({ trade }) => clock(trade.closedAt)],
    ['Market', ({ trade }) => trade.market],
    ['Side', ({ trade }) => trade.side],
    ['Size', ({ trade }) => trade.size],
    ['Entry', ({ trade }) => trade.entry],
    ['Exit', ({ trade }) => trade.exit],
    ['Ended', ({ trade }) => trade.ended],
    column('Result before funding and fees, USD', (one) => one.closed),
    column('Funding, USD', (one) => one.funding),
    column('Fees paid, USD', (one) => one.fees),
    column('Net result, USD', (one) => plus(one.closed, one.funding, minus(one.fees))),
    ...(rates
      ? [
          [`When closed: ${each}`, ({ trade }) => rated(trade.closedAt)] satisfies Column<Closed>,
          ['Rate of', ({ trade }) => ratedOn(trade.closedAt)] satisfies Column<Closed>,
          column<Closed>(`Result before funding and fees, ${currency}`, (one) => one.own.closed),
          column<Closed>(`Funding, ${currency}`, (one) => one.own.funding),
          column<Closed>(`Fees paid, ${currency}`, (one) => one.own.fees),
          column<Closed>(`Net result, ${currency}`, (one) => one.own.net),
        ]
      : []),
  ];

  const known = (values: readonly (Scaled | null)[]): Scaled => sumOf(values.flatMap((value) => value ?? []));
  /** Counted in the lists with what was sold or closed this year. The app counted them in the year they were paid. */
  const older =
    parts.some(({ took }) => took.fee && took.at !== null && !inYear(took.at, year.id)) ||
    trades.some(({ trade, fees }) => fees && !inYear(trade.openedAt, year.id));
  const [appSold, appFutures] = [dec(year.sold ?? '0')!, sub(dec(year.closed)!, dec(year.sold ?? '0')!)];
  const sums: readonly (readonly [name: string, listed: Scaled, app: Scaled, why: string])[] = [
    [
      'Coins you sold, before fees',
      known(parts.map((one) => one.gain)),
      appSold,
      fifo ? 'The app counts a coin at the average cost of all you held.' : '',
    ],
    [
      'Futures, before funding and fees',
      known(trades.map((one) => one.closed)),
      appFutures,
      'Parts that were closed this year of trades that are still open, ended in another year or are listed only in part.',
    ],
    [
      'Funding',
      known(trades.map((one) => one.funding)),
      dec(year.funding)!,
      'Funding of this year for trades that are still open or ended in another year.',
    ],
    [
      'Fees',
      -known([...parts.flatMap((one) => [one.took.fee, one.fee]), ...trades.map((one) => one.fees)]),
      dec(year.fees)!,
      `Fees of this year for buying coins that aren’t in the lists, for trades that are still open or ended in another year, and for moving money.${
        older ? ' The lists also hold fees of earlier years, for what was bought or opened then.' : ''
      }`,
    ],
  ];
  const [listed, app] = [sumOf(sums.map((one) => one[1])), dec(year.booked)!];
  const ideas = moved.some((one) => one.where === 'ideas' && inYear(one.at, year.id)) ? ' And what your ideas traded.' : '';
  const swapped = moved.some((one) => one.kind === 'swap' && inYear(one.at, year.id));
  const unknownFee = parts.some((one) => one.took.fee === null || one.fee === null);
  const unknownNet = parts.some((one) => one.net === null) || trades.some((one) => one.funding === null);
  const halves = trades.some((one) => one.funding === null);
  return sheet([
    [`Tax report ${year.id}${year.running ? ', so far' : ''}`],
    ['Cost of coins', `${METHODS[method]}, for each coin and each place by itself`],
    ['Times and days', deviceTimeZone()],
    ['Currency', currency],
    ...(source
      ? [
          ['Rates', `${source.name}, ${source.url}`],
          [
            '',
            `${each}: the ${currency} rate of the euro divided by its USD rate, rounded half up to 8 decimals. On a day without a rate, the last one before it.`,
          ],
          ['', `Each amount in ${currency} is rounded half up to two decimals. Futures use the rate of the day they closed.`],
        ]
      : []),
    [
      'Rounding',
      'A part of a purchase takes its share of cost and fees, rounded up. A part of a sale takes its share of the proceeds, rounded down. The last part takes the rest.',
    ],
    [],
    ...table('Coins you sold', sold, parts, 'None this year.'),
    [],
    ...table('Futures trades that closed', futures, trades, 'None this year.'),
    [],
    ['Together, USD', 'In the lists above', 'Not in them', 'In the app', 'What isn’t in the lists'],
    ...sums.map(([name, here, all, why]) => [
      name,
      str(here),
      str(sub(all, here)),
      str(all),
      all === here ? '' : why + (name.startsWith('Coins') ? '' : ideas),
    ]),
    ['Net result', str(listed), str(sub(app, listed)), str(app)],
    [],
    ['Open trades and coins you still hold aren’t included.'],
    ...(year.blind ? [[`In the app: ${missingCost(year.blind)}`]] : []),
    ...(unknownFee ? [['A fee that is “not known” in the lists isn’t counted in “In the lists above”.']] : []),
    ...(unknownNet
      ? [
          [
            'Where a net result or gain after fees is “not known”, the known gain, funding and fees of that line still count in “In the lists above”.',
          ],
        ]
      : []),
    ...(halves ? [['Where funding isn’t known, the exchange reports it only as a daily total. It is in the app’s figure.']] : []),
    ...(swapped ? [['Coins you exchanged for other coins in your wallet aren’t in the lists. Activity shows them.']] : []),
    ...(unexplained.length
      ? [[`You hold more ${unexplained.join(', ')} than the lists explain. Coins that were there before would have been sold first.`]]
      : []),
    [NO_TAX_SUM],
  ]);
}
