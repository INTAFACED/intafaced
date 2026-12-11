import { formatUnits } from 'viem';
import { displayAmount } from '../../../shared/money';

export function usdDisplay(text: string): string {
  const negative = text.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const cents = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2)) + (Number(fraction[2] ?? '0') >= 5 ? 1n : 0n);
  const dollars = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rest = (cents % 100n).toString().padStart(2, '0');
  return `${negative && cents > 0n ? '−' : ''}$${dollars}.${rest}`;
}

export function tokenAmount(units: string, decimals: number): string {
  return displayAmount(formatUnits(BigInt(units), decimals));
}

export const ADDRESS_TEXT = /^0x[0-9a-fA-F]{40}$/;
