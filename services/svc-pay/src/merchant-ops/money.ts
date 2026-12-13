import { formatAmount, parseAmount } from '@intafaced/ledger-client';

export function money(value: string | null | undefined): string {
  return formatAmount(parseAmount(String(value ?? '0')));
}

export function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}
