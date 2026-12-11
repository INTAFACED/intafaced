import { useResource } from '../../../../shared/resource';
import type { ApiResult } from '../../../../shared/api';
import type { PortalApi } from '../api';
import { isNotLive } from '../refusal';
import type { Approval } from '../schemas';
import { approvalsBySettlement, tallyPayouts, type PayoutTally } from './model';
import type { PayPayoutListItem as PayoutItem } from '@intafaced/contracts/pay-portal-reads';

const PAYOUT_STATUSES = ['pending', 'posted', 'paid_out', 'failed'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export type PayoutPicture = {
  items: PayoutItem[];
  approvals: ReadonlyMap<string, Approval> | null;
  more: Record<PayoutStatus, boolean>;
  approvalsMore: boolean;
  tally: PayoutTally;
};

async function readStatus(portal: PortalApi, merchantId: string, status: PayoutStatus, signal: AbortSignal) {
  const direct = await portal.payoutPage({ status }, undefined, signal, 25);
  if (direct.ok) {
    const page = 'items' in direct.data ? direct.data : { items: direct.data, nextCursor: null };
    return { ok: true as const, data: { items: page.items, more: page.nextCursor !== null } };
  }
  if (!isNotLive(direct)) return direct;
  const derived = await portal.settlementPage(merchantId, { status }, undefined, signal);
  if (!derived.ok) return derived;
  return {
    ok: true as const,
    data: {
      items: derived.data.items.map((s): PayoutItem => ({
        id: s.id,
        merchantId: s.merchantId,
        window: s.window,
        assetId: s.assetId,
        gross: s.gross,
        fees: s.fees,
        net: s.net,
        status: s.status,
        payoutMethod: s.payoutMethod,
        payoutReference: s.payoutRef,
        createdAt: s.createdAt ?? new Date(0).toISOString(),
      })),
      more: derived.data.nextCursor !== null,
    },
  };
}

async function loadPayoutPicture(portal: PortalApi, merchantId: string, signal: AbortSignal): Promise<ApiResult<PayoutPicture>> {
  const [reads, approvalRead] = await Promise.all([
    Promise.all(PAYOUT_STATUSES.map((status) => readStatus(portal, merchantId, status, signal))),
    portal.approvalPage(merchantId, {}, undefined, signal),
  ]);
  const bad = reads.find((r) => !r.ok);
  if (bad && !bad.ok) return bad;
  const more = {} as Record<PayoutStatus, boolean>;
  const items: PayoutItem[] = [];
  reads.forEach((r, i) => {
    if (!r.ok) return;
    more[PAYOUT_STATUSES[i]!] = r.data.more;
    items.push(...r.data.items);
  });
  let approvals: ReadonlyMap<string, Approval> | null = null;
  let approvalsMore = false;
  if (approvalRead.ok) {
    const page = 'items' in approvalRead.data ? approvalRead.data : { items: approvalRead.data, nextCursor: null };
    approvals = approvalsBySettlement(page.items);
    approvalsMore = page.nextCursor !== null;
  }
  return { ok: true, data: { items, approvals, more, approvalsMore, tally: tallyPayouts(items, approvals) } };
}

export function usePayoutPicture(portal: PortalApi, merchantId: string) {
  return useResource((signal) => loadPayoutPicture(portal, merchantId, signal), `money:payout-picture:${merchantId}`);
}

export function pictureCount(
  picture: Pick<PayoutPicture, 'tally' | 'more' | 'approvalsMore'>,
  state: keyof PayoutTally,
): { n: number; newest: boolean } {
  const status: PayoutStatus =
    state === 'paid_out' ? 'paid_out' : state === 'failed' ? 'failed' : state === 'not_ready' ? 'pending' : 'posted';
  const dependsOnApprovals = status === 'posted';
  return { n: picture.tally[state], newest: picture.more[status] || (dependsOnApprovals && picture.approvalsMore) };
}
