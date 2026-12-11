const DECIMAL = /^\d+(\.\d{1,18})?$/;
const SCALE = 18;
const ONE = 10n ** BigInt(SCALE);

export interface AssetAmount {
  readonly assetCode: string;
  readonly amount: string;
}

export function isDecimalString(value: unknown): value is string {
  return typeof value === 'string' && DECIMAL.test(value);
}

function toScaled(value: string): bigint {
  if (!DECIMAL.test(value)) throw new RangeError('not a decimal amount string');
  const [whole = '0', frac = ''] = value.split('.');
  return BigInt(whole) * ONE + BigInt(frac.padEnd(SCALE, '0'));
}

function fromScaled(scaled: bigint): string {
  const whole = scaled / ONE;
  const frac = (scaled % ONE).toString().padStart(SCALE, '0').replace(/0+$/, '');
  return frac === '' ? whole.toString() : `${whole}.${frac}`;
}

export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const x = toScaled(a);
  const y = toScaled(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function addDecimal(a: string, b: string): string {
  return fromScaled(toScaled(a) + toScaled(b));
}

export function permille(value: string, max: string): number {
  const top = toScaled(max);
  if (top === 0n) return 0;
  const part = (toScaled(value) * 1000n) / top;
  return Number(part > 1000n ? 1000n : part);
}

const group = (whole: string): string => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function formatAmount(value: string): string {
  if (!DECIMAL.test(value)) return '—';
  const [whole = '0', frac = ''] = value.split('.');
  const trimmed = frac.replace(/0+$/, '');
  return `${group(whole)}.${trimmed.padEnd(2, '0')}`;
}

export function formatMoney(amount: string, assetCode: string): string {
  return `${formatAmount(amount)} ${assetCode}`;
}

export function sumByAsset(rows: readonly AssetAmount[]): { totals: AssetAmount[]; skipped: number } {
  const map = new Map<string, bigint>();
  let skipped = 0;
  for (const row of rows) {
    if (!isDecimalString(row.amount)) {
      skipped += 1;
      continue;
    }
    map.set(row.assetCode, (map.get(row.assetCode) ?? 0n) + toScaled(row.amount));
  }
  const totals = [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([assetCode, scaled]) => ({ assetCode, amount: fromScaled(scaled) }));
  return { totals, skipped };
}

export function amountFor(rows: readonly AssetAmount[], assetCode: string): string | null {
  return rows.find((row) => row.assetCode === assetCode)?.amount ?? null;
}
