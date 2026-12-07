/**
 * Affiliates L3 — freeze audit store (non-pay).
 *
 * Operator freezes beneficiaries with a reason; accrual uses the id set.
 * No ledger, no invent rates. Payout skips frozen beneficiaries (same id set).
 */

import type {} from './commission.js';

export type FreezeRecord = {
  readonly beneficiaryId: string;
  readonly frozenAt: Date;
  readonly frozenBy: string;
  readonly reason: string;
};

export type FreezeErrorCode = 'freeze.invalid' | 'freeze.already' | 'freeze.not_frozen' | 'freeze.not_found';

export class FreezeError extends Error {
  constructor(
    message: string,
    readonly code: FreezeErrorCode,
  ) {
    super(message);
    this.name = 'FreezeError';
  }
}

export function assertFreezeReason(reason: string): string {
  const t = reason.trim();
  if (t.length < 3) throw new FreezeError('Freeze reason min 3 characters', 'freeze.invalid');
  if (t.length > 500) throw new FreezeError('Freeze reason max 500 characters', 'freeze.invalid');
  return t;
}
