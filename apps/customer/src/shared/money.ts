import { SCALE, parseAmount, formatAmount } from '@intafaced/money-math';

export { unsignedAmountSchema as decimalSchema, signedAmountSchema as signedDecimalSchema } from '@intafaced/contracts/wire-amount';
export { parseAmount, formatAmount };

export function displayAmount(value: string | null | undefined, places?: number): string {
  if (value === undefined || value === null) return '—';
  parseAmount(value);
  const [whole = '0', fraction = ''] = value.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (places === undefined) return fraction ? `${grouped}.${fraction}` : grouped;
  const remainder = fraction.slice(places);
  if (/[1-9]/.test(remainder)) return `${grouped}.${fraction}`;
  return places ? `${grouped}.${fraction.slice(0, places).padEnd(places, '0')}` : grouped;
}

/** A USDC-like amount to the cent: half away from zero, grouped, always two places (`-193.04160512` → `-193.04`). */
export function displayCents(value: string | null | undefined): string {
  if (value === undefined || value === null) return '—';
  const scaled = parseAmount(value);
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const cent = SCALE / 100n;
  const cents = (abs + cent / 2n) / cent;
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const text = `${whole}.${(cents % 100n).toString().padStart(2, '0')}`;
  return negative && cents !== 0n ? `-${text}` : text;
}
