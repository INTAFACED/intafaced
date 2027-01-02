const DECIMAL = /^\d+(\.\d{1,18})?$/;
const SCALE = 18;
const ONE = 10n ** BigInt(SCALE);

function toScaled(value: string): bigint {
  if (!DECIMAL.test(value)) throw new RangeError('not a decimal amount string');
  const [whole = '0', frac = ''] = value.split('.');
  return BigInt(whole) * ONE + BigInt(frac.padEnd(SCALE, '0'));
}

export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const x = toScaled(a);
  const y = toScaled(b);
  return x < y ? -1 : x > y ? 1 : 0;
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
