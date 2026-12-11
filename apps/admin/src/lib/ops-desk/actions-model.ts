import type { VendorDecision } from '@/lib/desk';
import { cellOfRow } from '@/lib/cell-of-row';
import type { Row } from './types';

export function vendorDecisions(status: string): readonly VendorDecision[] {
  switch (status) {
    case 'applied':
      return ['approved', 'rejected'];
    case 'approved':
      return ['suspended'];
    case 'suspended':
      return ['approved'];
    default:
      return [];
  }
}

export type AmbassadorVerb = 'freeze' | 'unfreeze';

export function ambassadorVerb(status: string): AmbassadorVerb | null {
  return status === 'active' ? 'freeze' : status === 'frozen' ? 'unfreeze' : null;
}

export function rowText(row: Row, key: string): string | null {
  const v = cellOfRow(row, key);
  return typeof v === 'string' ? v : null;
}

export function listingTakedownOffered(status: string): boolean {
  return status === 'active';
}

export function disputeEscalationOffered(status: string): boolean {
  return status === 'open';
}
