import type { BankSpace } from '@intafaced/contracts/bank-spaces-list';
import { isVerifyFirst, needsVerification, type ApiResult } from '../../../shared/api';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { VerificationGap } from '../../../shared/verification-gap';
import type { PartRead, Standing } from './standing';

export type PartnerRead =
  | { state: 'reading' }
  | { state: 'unread'; verify?: true; gap?: VerificationGap }
  | { state: 'none' }
  | (Extract<PartRead, { state: 'read' }> & { label: string });

/** No spending account to count: none was opened, or the bank opens one only once the person is verified. */
export const noPartner = (partner: PartnerRead): boolean =>
  partner.state === 'none' || (partner.state === 'unread' && partner.verify === true);

type Balances = { standing: Standing; partner: PartnerRead };

/**
 * Whether a read of money the person may have failed: only then does a screen say that a balance couldn't be read. A
 * spending account that waits for verification doesn't count: the screens say so in words instead of turning every figure off.
 */
export function someUnread({ standing, partner }: Balances): boolean {
  return (
    standing.unread.some((part) => part !== 'partner' || !noPartner(partner)) || standing.parts.some((part) => part.missing.length > 0)
  );
}

/** Whether a balance is missing for now, failed or still being read, so weights and exposure can't be worked out. */
export const partlyRead = (read: Balances): boolean => read.standing.reading || someUnread(read);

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
