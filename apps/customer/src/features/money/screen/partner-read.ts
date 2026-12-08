import type { BankSpace } from '@intafaced/contracts/bank-spaces-list';
import { isVerifyFirst, needsVerification, type ApiResult } from '../../../shared/api';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { PartRead } from './standing';

/** What the partner holds for the person: every space it holds, by asset, with the partner's oldest time among them. */
export type PartnerRead =
  | { state: 'reading' }
  /** `verify`: the bank refused the read until the person is fully verified, so nobody failed to answer. */
  | { state: 'unread'; verify?: true }
  | { state: 'none' }
  | (Extract<PartRead, { state: 'read' }> & { label: string });

/**
 * The partner read from the bank's last answer (`data`) and its last refusal (`failure`). As Assets shows every source:
 * the last answer stays until a newer one, and with none a failed read is unread; a refusal for want of verification
 * says so, never that the partner did not answer.
 */
export function partnerReadOf(data: readonly BankSpace[] | null, failure: Extract<ApiResult<unknown>, { ok: false }> | null): PartnerRead {
  if (!data) {
    if (!failure) return { state: 'reading' };
    return isVerifyFirst(failure) || needsVerification(failure.code, failure.message)
      ? { state: 'unread', verify: true }
      : { state: 'unread' };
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
  const asOf = new Date(Date.parse(held.map((space) => space.heldAt!.asOf).sort()[0]!) - 86_400_000).toISOString();
  return {
    state: 'read',
    label: held[0]!.heldAt!.label,
    asOf,
    rows: [...byAsset].map(([asset, amount]) => ({ asset, amount: formatAmount(amount) })),
  };
}
