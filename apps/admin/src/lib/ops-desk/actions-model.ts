import { cellOfRow } from '@/lib/cell-of-row';
import type { Row } from './types';

export function rowText(row: Row, key: string): string | null {
  const v = cellOfRow(row, key);
  return typeof v === 'string' ? v : null;
}

export function disputeEscalationOffered(status: string): boolean {
  return status === 'open';
}
