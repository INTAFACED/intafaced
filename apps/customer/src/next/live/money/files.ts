/** Spreadsheet formatting is needed only when someone saves a file. */
import { dec, str, sub, sumOf } from '../../../data/decimal';
import { byForce } from '../../base/activity-amounts';
import { mul } from '../../base/dec';
import { riskedFor, tradeResults } from '../../base/trade-results';
import type { Dec, Time, Trade } from '../../plug';
import type { Activity, Statement, TradeOnPaper, Year } from '../../plug/money';

/** A cell that a spreadsheet reads as text or a number, never as a formula. */
function cell(value: string | null): string {
  const text = value ?? '';
  const number = /^-?\d+(\.\d+)?$/.test(text);
  const safe = !number && /^[=+@\t\r-]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
const sheet = (rows: readonly (readonly (string | null)[])[]) => `${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
const iso = (at: Time) => new Date(at).toISOString();
/** Whoever is handed the file sees only the file. So it says itself what the account says of its money, in the same words. */
export const NOT_REAL = sheet([[], ['The money here came from us, to trade with at real prices. It isn’t real money.']]);
export const activityFile = ({ lines, sums, gaps }: Activity): string => {
  const known = (values: readonly (Dec | null)[]) => {
    const numbers = values.flatMap((value) => dec(value) ?? []);
    return numbers.length ? str(sumOf(numbers)) : 'not known';
  };
  const partial = sums?.missingFees && lines.some((one) => one.fee !== null || one.effect !== null);
  return sheet([
    ['Time (UTC)', 'What', 'Detail', 'Market', 'Asset', 'Amount', 'Fee, USD', 'Changed your total by, USD', 'State'],
    ...lines.map((one) => [
      iso(one.at),
      one.words + byForce(one),
      one.more,
      one.market,
      one.asset,
      one.coin ?? one.amount,
      one.fee ?? 'not known',
      one.effect ?? 'not known',
      one.state,
    ]),
    ...(partial
      ? [['', 'Known amounts only', '', '', '', '', known(lines.map((one) => one.fee)), known(lines.map((one) => one.effect)), '']]
      : []),
    // the column above it, added up: `sums.fees` is a change of the total, below zero, and leaves out what lies beside a copied account
    [
      '',
      'Total',
      '',
      '',
      '',
      '',
      sums && lines.every((one) => one.fee !== null) ? str(sumOf(lines.flatMap((one) => dec(one.fee) ?? []))) : 'not known',
      sums && lines.every((one) => one.effect !== null) ? sums.net : 'not known',
      '',
    ],
    ...gaps.map((gap) => ['', gap]),
  ]);
};
const inPercent = (share: Dec | null): string => (share === null ? '' : mul(share, '100', 'half-up'));
/** A journal to go on with in a spreadsheet: the newest first, as on the screen, and their sum under them. */
export const tradesFile = (trades: readonly TradeOnPaper[], gaps: readonly string[]): string =>
  sheet([
    [
      'Opened (UTC)',
      'Closed (UTC)',
      'Market',
      'Side',
      'Size',
      'Entry',
      'Exit',
      'Net result after fees and funding, USD',
      'Ended',
      'Setup',
      'Note',
      'At risk at its first stop, USD',
      'Result for each dollar at risk',
      'Price went against it, %',
      'Price went its way, %',
    ],
    ...trades.map((one) => [
      iso(one.openedAt),
      iso(one.closedAt),
      one.market,
      one.side,
      one.size,
      one.entry,
      one.exit,
      one.result,
      one.ended,
      one.setup ?? '',
      one.note,
      one.risk ?? '',
      riskedFor(one) ?? '',
      inPercent(one.against),
      inPercent(one.favour),
    ]),
    ['', 'Total', '', '', '', '', '', tradeResults(trades).total],
    [],
    ['Where the last four columns are empty, the trade opened without a stop, or it isn’t known.'],
    ...gaps.map((gap) => [gap]),
  ]);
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
    ...(one.apart === undefined ? [] : [['To and from sub-accounts, vaults, staking and loans, not counted here', one.apart]]),
    ['Trading', one.trading],
    ['Coins', one.coins],
    ['Funding', one.funding],
    ['Fees', one.fees],
    ...(one.rounding === undefined ? [] : [['Rounding', one.rounding]]),
    ...(one.corrected === undefined ? [] : [['Correction of the time before', one.corrected]]),
    ...(one.unlisted === undefined ? [] : [['Not listed yet', one.unlisted]]),
    [one.running ? 'Now' : 'At the end', one.end],
    ...(one.note === undefined ? [] : [[one.note]]),
  ]);
