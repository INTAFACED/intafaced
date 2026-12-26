import type { BankSpace } from '@intafaced/contracts/bank-spaces-list';
import { isVerifyFirst, needsVerification, type ApiResult } from '../../../shared/api';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { VerificationGap } from '../../../shared/verification-gap';
import type { PartRead } from './standing';

export type PartnerRead =
  | { state: 'reading' }
  | { state: 'unread'; verify?: true; gap?: VerificationGap }
  | { state: 'none' }
  | (Extract<PartRead, { state: 'read' }> & { label: string });

export function partnerReadOf(data: readonly BankSpace[] | null, failure: Extract<ApiResult<unknown>, { ok: false }> | null): PartnerRead {
  if (!data) {
    if (!failure) return { state: 'reading' };
    if (!isVerifyFirst(failure) && !needsVerification(failure.code, failure.message)) return { state: 'unread' };
    const gap = failure.messageCopy?.gap;
    return { state: 'unread', verify: true, ...(gap ? { gap } : {}) };
  }
  const held = data.filter((space) => space.heldAt && /[1-9]/.test(space.balance));
  const anyHeld = data.some((space) => space.heldAt);
  if (!anyHeld) return { state: 'none' };
  if (held.length === 0) {
    const first = data.find((space) => space.heldAt)!.heldAt!;
    return { state: 'read', label: first.label, asOf: first.asOf, rows: [] };
  }
  const byAsset = new Map<string, bigint>();
  for (const space of held) byAsset.set(space.assetId, (byAsset.get(space.assetId) ?? 0n) + parseAmount(space.balance));
  const asOf = held.map((space) => space.heldAt!.asOf).sort()[0]!;
  return {
    state: 'read',
    label: held[0]!.heldAt!.label,
    asOf,
    rows: [...byAsset].map(([asset, amount]) => ({ asset, amount: formatAmount(amount) })),
  };
}
