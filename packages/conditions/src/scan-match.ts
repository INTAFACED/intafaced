/** Whether a market matches a scan, in what words, and which markets newly do. The desk and the service that watches with the app closed both ask here. */
import type { ScanCondition, ScanFloor, ScanMetric, ScanSpan, ScanWhich } from '@intafaced/contracts/scan-rules';
import { HOUR, type Row, type ScanMarket } from './scan.js';

/** Said and compared alike: what reads "+2.00%" is at least 2%. */
const round = (v: number, digits: number): number => Number(v.toFixed(digits));
const share = (v: number | null, digits: number): number | null => (v === null ? null : round(v * 100, digits));
const numberOf = (v: string | null): number | null => (v === null || !Number.isFinite(Number(v)) ? null : Number(v));

export interface ScanHow {
  name(span: ScanSpan): string;
  unit: '%' | '×' | '$M' | '';
  /** What is compared. Null: not known, which is neither yes nor no. */
  read(row: Row): number | null;
}
export const SCAN_HOW: Readonly<Record<ScanMetric, ScanHow>> = {
  btc4h: { name: () => 'BTC · 4h close', unit: '%', read: (row) => (row.btc4h === null ? null : row.btc4h * 100) },
  volumeChange: { name: () => 'Vol vs prior 1h', unit: '', read: (row) => row.volumeChange },
  rsi: { name: () => 'RSI 14 · 1h', unit: '', read: (row) => row.rsi },
  strength: { name: (span) => `vs BTC ${span}h`, unit: '%', read: (row) => share(row.strength, 2) },
  turnover: { name: () => 'Vol 1h', unit: '×', read: (row) => (row.turnover === null ? null : round(row.turnover, 1)) },
  range: { name: () => '24h range', unit: '%', read: (row) => share(row.range, 0) },
  day: { name: () => '24h', unit: '%', read: (row) => share(numberOf(row.day), 2) },
  funding: { name: () => 'Funding/yr', unit: '%', read: (row) => share(row.funding, 1) },
  open: {
    name: () => 'Open interest',
    unit: '$M',
    read: (row) => {
      const v = numberOf(row.open);
      return v === null ? null : round(v / 1e6, 2);
    },
  },
  // A change over two hours answers nothing about 24, either way.
  interest: { name: (span) => `OI ${span}h`, unit: '%', read: (row) => (row.interestWhole ? share(row.interest, 2) : null) },
};

export function meets(value: number | null, { way, than }: Pick<ScanCondition, 'way' | 'than'>): boolean | null {
  if (value === null) return null;
  switch (way) {
    case 'above':
      return value > than;
    case 'below':
      return value < than;
    case 'least':
      return value >= than;
    case 'most':
      return value <= than;
  }
}
/** Yes only where every condition is known and met. One that isn't met settles it, whatever else is unknown. */
export function matchOf(row: Row, when: readonly ScanCondition[]): 'yes' | 'no' | 'unknown' {
  let unknown = false;
  for (const one of when) {
    const result = meets(SCAN_HOW[one.of].read(row), one);
    if (result === null) unknown = true;
    else if (!result) return 'no';
  }
  return unknown ? 'unknown' : 'yes';
}
/** Whether every condition can be told of this market. Only then is a miss a miss. */
export const isWhole = (row: Row, when: readonly ScanCondition[]): boolean => when.every((one) => SCAN_HOW[one.of].read(row) !== null);

/** The markets that are looked through. Their own stand there however little they trade. */
export const poolOf = <M extends ScanMarket>(
  every: readonly Row<M>[],
  { which, floor }: { which: ScanWhich; floor: ScanFloor },
  mine: { has(id: string): boolean } | null,
): readonly Row<M>[] =>
  every.filter((row) =>
    mine ? mine.has(row.id) : (which === 'all' || row.m.group === which) && (!floor || (numberOf(row.volume) ?? -1) >= floor),
  );

const amount = (of: ScanMetric, v: number): string => {
  const { unit } = SCAN_HOW[of],
    text = String(v).replace('-', '−');
  return unit === '$M' ? `$${text}M` : text + unit;
};
export const amountOf = ({ of, than }: Pick<ScanCondition, 'of' | 'than'>): string => amount(of, than);
export const wantOf = (one: ScanCondition): string =>
  one.of === 'volumeChange' ? 'rising' : `${one.way === 'least' || one.way === 'most' ? 'at ' : ''}${one.way} ${amountOf(one)}`;
/** "RSI 14 · 1h below 30". */
export const scanConditionWords = (one: ScanCondition, span: ScanSpan): string => `${SCAN_HOW[one.of].name(span)} ${wantOf(one)}`;

const SIGNED: readonly ScanMetric[] = ['strength', 'day', 'btc4h', 'interest', 'funding'];
/** "RSI 14 · 1h 28.51": what stands there now. */
export function scanReading(row: Row, one: ScanCondition, span: ScanSpan): string {
  const { name, read } = SCAN_HOW[one.of],
    v = read(row);
  if (v === null) return `${name(span)} unknown`;
  if (one.of === 'volumeChange') return `${name(span)} ${v > 0 ? 'rising' : v < 0 ? 'falling' : 'flat'}`;
  const said = round(v, 2);
  // Near a strict cut nobody is told that 40 is below 40.
  if (v !== one.than && said === one.than) return `${name(span)} just ${v < one.than ? 'below' : 'above'} ${amountOf(one)}`;
  return `${name(span)} ${SIGNED.includes(one.of) && said > 0 ? '+' : ''}${amount(one.of, said)}`;
}

/** What the last look left behind. */
export interface ScanSeen {
  /** Seen outside the scan: only these can enter it. */
  readonly outside: readonly string[];
  /** When each was last told, by the market. */
  readonly told: Readonly<Record<string, number>>;
}
/** One market that hangs on the edge of a scan is told once an hour at most. */
const TOLD_AGAIN_MS = HOUR;
/**
 * Which markets newly match. A market has to be seen outside the scan before it can enter it: what matched already when somebody began to watch tells
 * nothing, and neither does one that couldn't be told for a while. `mayTell` false: they stay outside, and enter with the next message if they still match.
 */
export function enter<M extends ScanMarket>(
  pool: readonly Row<M>[],
  when: readonly ScanCondition[],
  { now, mayTell, ...seen }: ScanSeen & { readonly now: number; readonly mayTell: boolean },
): { readonly entered: readonly Row<M>[]; readonly seen: ScanSeen } {
  const outside = new Set(seen.outside),
    told: Record<string, number> = Object.fromEntries(Object.entries(seen.told).filter(([, at]) => now - at < TOLD_AGAIN_MS)),
    entered: Row<M>[] = [];
  for (const row of pool) {
    const match = matchOf(row, when);
    if (match === 'no' && isWhole(row, when)) outside.add(row.id);
    if (match !== 'yes' || !outside.has(row.id)) continue;
    if (told[row.id] !== undefined) outside.delete(row.id);
    else if (mayTell) {
      outside.delete(row.id);
      told[row.id] = now;
      entered.push(row);
    }
  }
  return { entered, seen: { outside: [...outside], told } };
}
