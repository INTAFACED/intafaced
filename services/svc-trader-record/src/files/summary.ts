import type { RecordResult } from '@intafaced/trader-record-contract';
import type { SignedBy } from './signed-by.js';
import { alsoNote, DOLLARS, NOTE_ON_DAY_SUMS, showCents, toCents } from '../domain/tables.js';

type Described = Omit<RecordResult, 'signedBy' | 'files' | 'overviews' | 'noFile'>;

/** On every page and in every row of what is not signed. */
export const NOT_SIGNED = 'NOT SIGNED';

/** What has to be known to read the balance beside a row. It stands right above the rows, and not among the other notes. */
export const aboveRows = (r: Described): string | null => r.notes.find((note) => note === NOTE_ON_DAY_SUMS.withBalances) ?? null;

const CHECKS = {
  entries: 'Kinds of entries',
  trades: 'Trades follow on',
  money: 'Money adds up',
  results: 'Results',
  volume: 'Traded amount',
  fees: 'Fees',
  funding: 'Funding',
  transfers: 'Paid in and out',
  start: 'Start',
} as const;
/** Fees of an app can be less than a cent in all. */
const feeCents = (text: string): string => (toCents(text) === 0n ? 'less than 0.01' : showCents(toCents(text)));
/** An amount, and what there is to say about it. */
const valueOf = ({ amount, more }: Described['tables'][number]['rows'][number]): string =>
  amount === null ? more : more === '' ? amount : `${amount}${more.startsWith('(') ? '' : ','} ${more}`;
const OUTCOMES = { passed: 'agrees', failed: 'DOES NOT AGREE', no_evidence: 'NOT CONFIRMED' } as const;

/**
 * Label and value, for the top of both files. An empty label is a paragraph, an empty value a heading. What the file is, what it relies on
 * and what is stated only once come first: that is page one.
 */
export function summary(
  address: string,
  { r, by, see }: { r: Described; by: SignedBy | null; see?: (where: readonly string[]) => string },
): [string, string][] {
  const signed = by !== null;
  const lines: [string, string][] = [[signed ? "Trader's record" : `${NOT_SIGNED}. Overview of a trader's figures`, '']];
  if (by !== null) lines.push(['', by.says]);
  lines.push(['', r.says]);
  if (!signed && r.signable) lines.push(['', `${NOT_SIGNED}: this service has no signing key.`]);
  for (const paragraph of r.statement) lines.push(['', paragraph]);
  lines.push(['Address', address], ['Exchange', r.exchange ?? ''], ['Time zone', r.timeZone]);
  if (!r.signable) lines.push(['', 'The lines below need not add up: something is missing, or could not be checked.']);
  for (const { title, rows, note: plain } of r.tables) {
    // On paper the note under the dollar account names pages.
    const note = title === DOLLARS && see !== undefined ? alsoNote(r, see) : plain;
    lines.push([title, '']);
    for (const row of rows) lines.push([`  ${row.says}`, valueOf(row)]);
    if (note !== null) lines.push(['', note]);
  }
  if (r.apps.length > 0) lines.push(['App fees by app, in USDC', '']);
  for (const app of r.apps)
    lines.push([
      `  ${app.name ?? (app.address === null ? 'App not confirmed' : 'App without a known name')}`,
      `${feeCents(app.fees)} in ${app.trades === 1 ? '1 trade' : `${app.trades} trades`}${app.address === null ? '' : `, ${app.address}`}${app.source ? ` (name from ${app.source})` : ''}`,
    ]);
  lines.push(['Compared with INTAFACED', r.comparison.says]);
  lines.push(['What was held against what', '']);
  for (const check of r.checks) lines.push([`  ${CHECKS[check.name]}`, `${OUTCOMES[check.outcome]}. ${check.says}`]);
  for (const note of r.notes) if (note !== aboveRows(r)) lines.push(['Note', note]);
  if (!signed) lines.push(['Note', `${NOT_SIGNED}. This is an overview, and not for a bank or a tax office.`]);
  return lines;
}

export const summaryLines = (address: string, r: Described, by: SignedBy | null): string[] =>
  summary(address, { r, by }).map(([label, value]) => (value === '' ? label : label === '' ? value : `${label}: ${value}`));
