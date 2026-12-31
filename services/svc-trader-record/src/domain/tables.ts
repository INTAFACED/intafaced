import type { RecordResult } from '@intafaced/trader-record-contract';
import { CENT, parseAmount, sum, type Amount } from '../money.js';
import { sure } from '@intafaced/feature-kit';

type Table = RecordResult['tables'][number];
type Row = Table['rows'][number];

const DAY_SUMS = 'Hyperliquid gives older funding as one sum per day and market.';
/** Without a signature no row has a balance. */
export const NOTE_ON_DAY_SUMS = {
  plain: DAY_SUMS,
  withBalances: `${DAY_SUMS} In the rows it stands at the end of the day, so the balance after a trade or a transfer earlier that day does not have it in yet.`,
};

/**
 * Whole cents of an exact amount, cut and never rounded up: a gain of 1.239 is 1.23, and a loss of 1.239 is -1.23. Every dollar of a record is
 * cut like this, a line as much as what the lines come to, so one amount is the same wherever it stands. What it takes from the lines of a sum
 * has a line of its own.
 */
export const toCents = (exact: string | Amount): bigint => (typeof exact === 'string' ? parseAmount(exact) : exact) / CENT;
export const showCents = (cents: bigint): string => {
  const size = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${size / 100n}.${(size % 100n).toString().padStart(2, '0')}`;
};
/** At most so much: never less than it is. */
export const centsUp = (amount: Amount): string => showCents((amount + CENT - 1n) / CENT);

export const PERPS_AND_COINS =
  "The result of perps doesn't include what coins gained or lost. Somebody who held coins against a perp can show a loss here without having lost money.";

export const DOLLARS = 'Dollar account: USDC';
/** Stands first: whoever takes one figure from the file has to take this one, and not a part of it. */
export const RESULT = 'Result of perps, in USDC';
export const AFTER_ALL = 'The result after everything';
export const FEES = 'All fees, in USDC';
export const ALL_FEES = 'All fees together';
/** What the lines above lack, or have too much, because each of them is cut to cents. */
export const ROUNDING = 'Rounding to whole cents';
const OTHER_PERPS = 'Perps paid in another coin than USDC. In no sum above';
const OPEN_AT_START = 'Perps open at the start';
const coinTable = (coin: string): string => `${coin}, in coins`;
/** Coins named one by one. With more of them it says how many others there were. */
const NAMED = 3;

/** What was there beside the dollars, and the titles of the tables that have it. */
export interface Also {
  readonly says: string;
  readonly where: readonly string[];
}
/**
 * Whoever reads no further than the dollar account must not take its last line for everything there was. So right under it stands what else
 * was there at the end, and at the start of a record that begins later.
 */
export function alsoThere({ totals, opening }: Pick<RecordResult, 'totals' | 'opening'>): Also[] {
  const sentence = (when: 'start' | 'end', coins: readonly (readonly [string, string])[], open: readonly string[]): Also[] => {
    const others = coins.length - NAMED;
    const items = [
      ...coins.slice(0, NAMED).map(([coin, amount]) => `${amount} ${coin}`),
      ...(others > 0 ? [`${others} other ${others === 1 ? 'coin' : 'coins'}`] : []),
      ...(open.length > 0 ? [`${open.length} open perp ${open.length === 1 ? 'position' : 'positions'}`] : []),
    ];
    const last = items.pop();
    if (last === undefined) return [];
    const isOne = coins.length === 0 && open.length === 1;
    const list = items.length === 0 ? last : `${items.join(', ')} and ${last}`;
    return [
      {
        says: `At the ${when} there ${isOne ? 'was' : 'were'} also ${list}. ${isOne ? 'It is' : 'They are'} not in the dollars above.`,
        where: [...coins.map(([coin]) => coinTable(coin)), ...new Set(open)],
      },
    ];
  };
  const coins = totals.accounts.slice(1);
  const held = (amount: string | null): amount is string => amount !== null && parseAmount(amount) !== 0n;
  return [
    ...sentence(
      'start',
      coins.flatMap(({ coin, start }) => (held(start) ? [[coin, start] as const] : [])),
      (opening?.positions ?? []).map(() => OPEN_AT_START),
    ),
    ...sentence(
      'end',
      coins.flatMap(({ coin, end }) => (held(end) ? [[coin, end] as const] : [])),
      totals.positions.map((p) => (p.paidIn === 'USDC' ? RESULT : OTHER_PERPS)),
    ),
  ];
}
/** The result of perps stands above the dollars, everything else below them. */
export const seeBeside = (where: readonly string[]): string => {
  const above = where.includes(RESULT);
  return above && where.some((title) => title !== RESULT) ? 'See above and below.' : above ? 'See above.' : 'See below.';
};
/** `see`: where these tables are. Only on paper there are pages. */
export const alsoNote = (
  r: Pick<RecordResult, 'totals' | 'opening'>,
  see: (where: readonly string[]) => string = seeBeside,
): string | null =>
  alsoThere(r)
    .map(({ says, where }) => `${says} ${see(where)}`)
    .join(' ') || null;

type Line = RecordResult['totals']['accounts'][number]['lines'][number]['line'];
/** What the result of perps is made of, and which lines are fees. The dollar account has the same lines, with the same cents. */
const OF_PERPS: Partial<Record<Line, string>> = {
  perps_closed: 'Closed trades, before funding and fees',
  funding: 'Funding',
  perps_venue_fees: "Hyperliquid's fees",
  perps_app_fees: 'App fees',
};
const OF_FEES: Partial<Record<Line, string>> = {
  perps_venue_fees: "Hyperliquid's fees on perps",
  perps_app_fees: 'App fees on perps',
  coin_venue_fees: "Hyperliquid's fees on coins",
  coin_app_fees: 'App fees on coins',
  transfer_fees: 'Transfer fees',
};

const line = (says: string, amount: string | null, more = ''): Row => ({ says, amount, more });
const names = (list: readonly string[]): string => list.join(', ');

/**
 * The tables of a record as everybody sees them: on the page, in the CSV and in the PDF. They are made here and nowhere else, so they cannot
 * count differently. Whoever has a pocket calculator can add them up: every figure is the sum of figures that stand there.
 *
 * Dollars are in whole cents. What a table comes to is the exact figure, cut to cents, and what the rounding of its lines makes has a line of
 * its own. Coins have so few digits that they stand as they are.
 */
export function tablesOf(
  { totals, opening }: Pick<RecordResult, 'totals' | 'opening'>,
  {
    from,
    to,
    fundingOffBy,
    hasPerps,
  }: { readonly from: string; readonly to: string; readonly fundingOffBy: Amount | null; readonly hasPerps: boolean },
): Table[] {
  const { accounts, positions, estimate } = totals;
  const tables: Table[] = [];
  const add = (title: string, rows: Row[], note: string | null = null): void => void tables.push({ title, rows, note });

  const dollars = sure(accounts[0]).lines;
  const centsOf = (lines: readonly (typeof dollars)[number][]): bigint => lines.reduce((sum, l) => sum + toCents(l.amount), 0n);
  const roundedBy = (cents: bigint): Row[] => (cents === 0n ? [] : [line(ROUNDING, showCents(cents))]);
  const [inUsdc, inOthers] = [positions.filter((p) => p.paidIn === 'USDC'), positions.filter((p) => p.paidIn !== 'USDC')];
  const open = inUsdc.reduce((sum, p) => sum + (p.result === null ? 0n : toCents(p.result)), 0n);
  const unpriced = inUsdc.filter((p) => p.result === null).map((p) => p.market);
  if (hasPerps) {
    const parts = dollars.filter((l) => l.line in OF_PERPS);
    const together = toCents(totals.perps.together);
    add(RESULT, [
      line(AFTER_ALL, showCents(together), unpriced.length === 0 ? '' : `without ${names(unpriced)}, for lack of a last price`),
      ...parts.map((l) =>
        line(
          sure(OF_PERPS[l.line]),
          showCents(toCents(l.amount)),
          l.line === 'funding' && fundingOffBy !== null ? `(could be off by up to $${centsUp(fundingOffBy)})` : '',
        ),
      ),
      ...inUsdc.map((p) =>
        p.result === null
          ? line(`Open at the end: ${p.market}`, null, `size ${p.size}, no last price`)
          : line(
              `Open at the end: ${p.market}`,
              showCents(toCents(p.result)),
              `size ${p.size}, last price ${p.price}, cost ${showCents(toCents(p.cost))}`,
            ),
      ),
      ...roundedBy(together - centsOf(parts) - open),
    ]);
  }

  for (const { coin, start, lines, end } of accounts) {
    const isDollars = coin === 'USDC';
    const show = (amount: string): string => (isDollars ? showCents(toCents(amount)) : amount);
    const rows = [
      ...(start === null ? [] : [line(`At the start, ${from.slice(0, 10)}`, show(start))]),
      ...lines.map((l) => line(l.says, show(l.amount))),
      ...(isDollars && start !== null ? roundedBy(toCents(end) - centsOf(lines) - toCents(start)) : []),
      line(start === null ? "At the end, by Hyperliquid's count" : `At the end, ${to.slice(0, 10)}`, show(end)),
    ];
    add(isDollars ? DOLLARS : coinTable(coin), rows, isDollars ? alsoNote({ totals, opening }) : null);
    if (!isDollars) continue;
    const fees = dollars.filter((l) => l.line in OF_FEES);
    const inCoins = accounts
      .slice(1)
      .flatMap((a) => a.lines.flatMap((l) => (l.line in OF_FEES ? [`${l.amount.replace('-', '')} ${a.coin}`] : [])));
    const allFees = toCents(sum(fees.map((l) => parseAmount(l.amount))));
    if (fees.length > 0 || inCoins.length > 0)
      add(
        FEES,
        [
          ...fees.map((l) => line(sure(OF_FEES[l.line]), showCents(toCents(l.amount)))),
          ...roundedBy(allFees - centsOf(fees)),
          line(ALL_FEES, showCents(allFees)),
        ],
        inCoins.length === 0 ? null : `Fees that were taken in a coin are not in this sum: ${names(inCoins)}.`,
      );
  }
  if (opening !== null && opening.positions.length > 0)
    add(
      OPEN_AT_START,
      opening.positions.map((p) => line(`Open at the start: ${p.market}`, null, `size ${p.size}, cost ${showCents(toCents(p.cost))}`)),
    );

  if (inOthers.length > 0)
    add(
      OTHER_PERPS,
      inOthers.map((p) =>
        line(`Open at the end: ${p.market}`, p.result, `${p.result === null ? 'no last price' : p.paidIn}, size ${p.size}`),
      ),
    );

  if (estimate !== null && estimate.coins.length > 0) {
    const lacking = [...estimate.coins.filter((c) => c.worth === null).map((c) => c.coin), ...unpriced];
    add(
      'An estimate that nobody checked: what coins were worth at the end, in USDC',
      [
        ...estimate.coins.map((c) =>
          c.worth === null ? line(`${c.amount} ${c.coin}`, null, 'no price') : line(`${c.amount} ${c.coin}`, showCents(toCents(c.worth))),
        ),
        line(
          'With the dollars and the open positions',
          showCents(toCents(estimate.together)),
          lacking.length === 0 ? '' : `without ${names(lacking)}, for lack of a price`,
        ),
      ],
      hasPerps ? PERPS_AND_COINS : null,
    );
  }
  add('Trades', [line('Size times price of all trades against USDC', showCents(toCents(totals.traded)))]);
  return tables;
}
