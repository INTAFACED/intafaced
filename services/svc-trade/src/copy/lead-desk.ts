import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { refusePnlLinkedCopyFee } from './fee-share.js';
import type { CopyFeeShareLaw } from './fee-share-law.js';
import { shareKeys } from './settlement-oversight.js';

export const LEAD_PROFIT_SHARE_REFUSAL = 'Leaders are paid a share of the trading fee only, never a share of profit.';

export const LEAD_EARNINGS_PAGE_MAX = 200;

export type LeadFeeShareRow = {
  readonly fillId: string;
  readonly followId: string;
  readonly assetId: string;
  readonly feeOnFill: Amount;
  readonly appliedShareBps: number;
  readonly amount: Amount;
  readonly at: Date;
  readonly venueFillId: string | null;
  readonly ledgerKey: string;
};

export type ReadLeadFeeShares = (leaderId: string, limit: number) => Promise<LeadFeeShareRow[]>;

type Row = {
  fill_id: string;
  follow_id: string;
  asset_id: string;
  protocol_fee: string;
  applied_share_bps: number;
  capped_leader_share: string;
  created_at: Date;
  leader_id: string;
  venue_id: string | null;
  venue_account: string | null;
  venue_fill_id: string | null;
  claim_id: string | null;
};

export function sqlLeadFeeShares(sql: Sql): ReadLeadFeeShares {
  return async (leaderId, limit) => {
    const rows = await sql<Row[]>`
      SELECT fill_id, follow_id, asset_id, protocol_fee::text, applied_share_bps, capped_leader_share::text, created_at,
             leader_id, venue_id, venue_account, venue_fill_id, claim_id
        FROM trade.copy_settled_fee_shares
       WHERE leader_id = ${leaderId} AND settled = true
       ORDER BY created_at DESC, fill_id DESC
       LIMIT ${limit}
    `;
    return rows.map((row) => ({
      fillId: row.fill_id,
      followId: row.follow_id,
      assetId: row.asset_id,
      feeOnFill: parseAmount(row.protocol_fee),
      appliedShareBps: row.applied_share_bps,
      amount: parseAmount(row.capped_leader_share),
      at: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
      venueFillId: row.venue_fill_id,
      ledgerKey: shareKeys({
        fillId: row.fill_id,
        leaderId: row.leader_id,
        assetId: row.asset_id,
        venue:
          row.venue_id && row.venue_account && row.venue_fill_id
            ? { venueId: row.venue_id, venueAccount: row.venue_account, venueFillId: row.venue_fill_id, claimId: row.claim_id }
            : null,
      }).payout,
    }));
  };
}

export function presentLeadEarnings(law: CopyFeeShareLaw, rows: readonly LeadFeeShareRow[]) {
  const totals = new Map<string, Amount>();
  for (const row of rows) totals.set(row.assetId, (totals.get(row.assetId) ?? 0n) + row.amount);
  return {
    profitShare: LEAD_PROFIT_SHARE_REFUSAL,
    leaderShareBps: law.published === true ? String(law.leaderShareBps) : null,
    totals: [...totals.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([assetId, amount]) => ({ assetId, amount: formatAmount(amount) })),
    items: rows.map((row) => ({
      fillId: row.fillId,
      followId: row.followId,
      assetId: row.assetId,
      feeOnFill: formatAmount(row.feeOnFill),
      appliedShareBps: row.appliedShareBps,
      amount: formatAmount(row.amount),
      at: row.at.toISOString(),
      venueFillId: row.venueFillId,
      ledgerKey: row.ledgerKey,
      owedBy: 'intafaced' as const,
    })),
  };
}

export type LeadEarnings = ReturnType<typeof presentLeadEarnings>;

export function presentLeadLevel(listing: { readonly leaderRef: string; readonly state: string } | null) {
  return {
    leaderRef: listing?.leaderRef ?? null,
    listingState: listing?.state ?? null,
    level: null,
    levelReason: 'thresholds_unset' as const,
    maxRatio: null,
  };
}

export type LeadLevel = ReturnType<typeof presentLeadLevel>;

export function refuseLeadProfitShare(): never {
  return refusePnlLinkedCopyFee();
}

export function refuseLeadMaxRatio(): never {
  return refusePnlLinkedCopyFee();
}
