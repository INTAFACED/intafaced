import {
  builderFeePayoutKey,
  earnedBuilderFeeKey,
  formatAmount,
  LedgerError,
  mul,
  type Amount,
  type LedgerClient,
  type LedgerTx,
} from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { UserVenueAccount, UserVenueFill } from '@intafaced/venue-contracts';
import type { BuilderFeeClaimReader } from '../builder-fee/builder-fee-collect.js';
import { attributeCopyFeeShare, type FeeShareAttribution } from './fee-share.js';
import type { CopyFeeShareLaw } from './fee-share-law.js';

const LEAD_RECIPIENT_KIND = 'lead-trader' as const;

export interface VenueCopyFill {
  readonly followId: string;
  readonly followerId: string;
  readonly leaderId: string;
  readonly leaderFillId: string;
  readonly feeShareKilled: boolean;
  readonly venueId: string;
  readonly venueAccount: string;
  readonly account: UserVenueAccount;
  readonly fill: UserVenueFill;
}

export function venueFeeShareRowId(venueId: string, venueAccount: string, venueFillId: string): string {
  return `${venueId}:${venueAccount}:${venueFillId}`;
}

export function venueFeeShareOweKey(fill: {
  readonly venueId: string;
  readonly venueAccount: string;
  readonly venueFillId: string;
  readonly leaderId: string;
}): string {
  return `fee-share:${earnedBuilderFeeKey(fill.venueId, fill.venueAccount, fill.venueFillId)}:${LEAD_RECIPIENT_KIND}:${fill.leaderId}`;
}

export function venueFeeShareFundKey(venueId: string, claimId: string): string {
  return `fee-share:budget-fund:${venueId}:${claimId}`;
}

export interface VenueShareRow {
  readonly rowId: string;
  readonly followId: string;
  readonly leaderId: string;
  readonly venueId: string;
  readonly venueAccount: string;
  readonly venueFillId: string;
  readonly assetId: string;
  readonly feeEarned: Amount;
  readonly appliedShareBps: number;
  readonly amount: Amount;
  readonly filledAt: Date;
  readonly claimId: string | null;
}

export interface FundPlan {
  readonly venueId: string;
  readonly claimId: string;
  readonly assetId: string;
  readonly claimAmount: Amount;
  readonly amount: Amount;
  readonly status: 'planned' | 'posted';
}

export interface NewVenueShare {
  readonly rowId: string;
  readonly followId: string;
  readonly leaderId: string;
  readonly followerId: string;
  readonly leaderFillId: string;
  readonly venueId: string;
  readonly venueAccount: string;
  readonly venueFillId: string;
  readonly assetId: string;
  readonly filledAt: Date;
}

export interface VenueFeeShareStore {
  recorded(rowIds: readonly string[]): Promise<ReadonlySet<string>>;
  record(
    share: NewVenueShare,
    compute: (period: { earningsPaid: Amount; roundTrips: number }) => FeeShareAttribution,
  ): Promise<'recorded' | 'exists'>;
  fundPlan(venueId: string, claimId: string): Promise<FundPlan | null>;
  unfunded(venueId: string, assetId: string, through: Date): Promise<VenueShareRow[]>;
  planFund(plan: FundPlan, rowIds: readonly string[]): Promise<FundPlan>;
  markFundPosted(venueId: string, claimId: string, ledgerTxId: string): Promise<void>;
  owing(): Promise<VenueShareRow[]>;
  markOwed(rowId: string, ledgerTxId: string): Promise<void>;
}

export interface VenueFeeShareDeps {
  readonly law: CopyFeeShareLaw;
  readonly ledger: Pick<LedgerClient, 'getTxByKey'> & RecipePoster;
  readonly store: VenueFeeShareStore;
  readonly copyFills: () => Promise<readonly VenueCopyFill[]>;
  readonly claims: BuilderFeeClaimReader | null;
  readonly builder: string;
}

export type VenueFeeShareRun =
  | { readonly status: 'waiting'; readonly reason: 'trade.copy_fee_share_blank' }
  | {
      readonly status: 'ran';
      readonly recorded: number;
      readonly earnNotBooked: number;
      readonly killed: number;
      readonly funded: number;
      readonly claimNotBooked: number;
      readonly owed: number;
      readonly budgetShort: number;
    };

export function debitOf(tx: LedgerTx, assetId: string): Amount | null {
  const [only, ...more] = tx.entries.filter((e) => e.direction === 'debit' && e.assetId === assetId);
  return only && more.length === 0 ? only.amount : null;
}

const OWE_LEFT_FOR_NEXT_RUN: Readonly<Record<string, 'budgetShort'>> = {
  'ledger.insufficient_funds': 'budgetShort',
};

export async function runVenueFeeShares(deps: VenueFeeShareDeps): Promise<VenueFeeShareRun> {
  if (deps.law.published !== true) return { status: 'waiting', reason: 'trade.copy_fee_share_blank' };
  const law = deps.law;

  const fills = (await deps.copyFills())
    .filter((c) => c.fill.builderFee > 0n)
    .map((c) => ({ c, rowId: venueFeeShareRowId(c.venueId, c.venueAccount, c.fill.fillId) }));
  const done = await deps.store.recorded(fills.map((f) => f.rowId));
  let recorded = 0;
  let earnNotBooked = 0;
  let killed = 0;
  for (const { c, rowId } of fills) {
    if (done.has(rowId)) continue;
    if (c.feeShareKilled) {
      killed += 1;
      continue;
    }
    const earn = await deps.ledger.getTxByKey(earnedBuilderFeeKey(c.venueId, c.venueAccount, c.fill.fillId));
    if (!earn || earn.reason !== 'trade.builder_fee.earned' || debitOf(earn, c.fill.feeAsset) !== c.fill.builderFee) {
      earnNotBooked += 1;
      continue;
    }
    const outcome = await deps.store.record(
      {
        rowId,
        followId: c.followId,
        leaderId: c.leaderId,
        followerId: c.followerId,
        leaderFillId: c.leaderFillId,
        venueId: c.venueId,
        venueAccount: c.venueAccount,
        venueFillId: c.fill.fillId,
        assetId: c.fill.feeAsset,
        filledAt: c.fill.filledAt,
      },
      (period) =>
        attributeCopyFeeShare({
          law,
          fillId: rowId,
          leaderId: c.leaderId,
          followerId: c.followerId,
          assetId: c.fill.feeAsset,
          followerFillNotional: mul(c.fill.amount, c.fill.price, 'floor'),
          protocolFeeBps: 0,
          fillFeeAmount: c.fill.builderFee,
          roundTripsThisPeriod: period.roundTrips,
          earningsPaidThisPeriod: period.earningsPaid,
          feeShareKilled: false,
        }),
    );
    if (outcome === 'recorded') recorded += 1;
  }

  let funded = 0;
  let claimNotBooked = 0;
  const builder = deps.builder.trim().toLowerCase();
  if (deps.claims && builder !== '') {
    const venueId = deps.claims.venueId;
    const claims = [...(await deps.claims.claims(builder))]
      .filter((c) => c.builder.trim().toLowerCase() === builder)
      .sort((a, b) => a.claimedAt.getTime() - b.claimedAt.getTime() || (a.claimId < b.claimId ? -1 : 1));
    for (const claim of claims) {
      let plan = await deps.store.fundPlan(venueId, claim.claimId);
      if (plan?.status === 'posted') continue;
      if (!plan) {
        const receive = await deps.ledger.getTxByKey(builderFeePayoutKey(venueId, claim.claimId));
        if (!receive || receive.reason !== 'trade.builder_fee.received' || debitOf(receive, claim.assetId) !== claim.amount) {
          claimNotBooked += 1;
          continue;
        }
        const rows = await deps.store.unfunded(venueId, claim.assetId, claim.claimedAt);
        const covered: VenueShareRow[] = [];
        let sum = 0n;
        for (const row of rows) {
          if (sum + row.amount > claim.amount) break;
          sum += row.amount;
          covered.push(row);
        }
        if (covered.length === 0) continue;
        plan = await deps.store.planFund(
          { venueId, claimId: claim.claimId, assetId: claim.assetId, claimAmount: claim.amount, amount: sum, status: 'planned' },
          covered.map((r) => r.rowId),
        );
        if (plan.status === 'posted') continue;
      }
      const tx = await deps.ledger.postRecipe({
        recipe: 'feeShareBudgetFund',
        input: {
          venueId,
          claimId: plan.claimId,
          assetId: plan.assetId,
          claimAmount: formatAmount(plan.claimAmount),
          amount: formatAmount(plan.amount),
        },
      });
      await deps.store.markFundPosted(venueId, plan.claimId, tx.id);
      funded += 1;
    }
  }

  let owed = 0;
  let budgetShort = 0;
  for (const row of await deps.store.owing()) {
    let tx: LedgerTx;
    try {
      tx = await deps.ledger.postRecipe({
        recipe: 'feeShareOwe',
        input: {
          venueId: row.venueId,
          venueAccount: row.venueAccount,
          fillId: row.venueFillId,
          recipient: { kind: LEAD_RECIPIENT_KIND, userId: row.leaderId },
          assetId: row.assetId,
          feeEarned: formatAmount(row.feeEarned),
          rate: { bps: row.appliedShareBps },
          amount: formatAmount(row.amount),
          sharedSoFarOnFill: '0',
        },
      });
    } catch (err) {
      if ((err instanceof LedgerError ? OWE_LEFT_FOR_NEXT_RUN[err.code] : undefined) === 'budgetShort') {
        budgetShort += 1;
        continue;
      }
      throw err;
    }
    await deps.store.markOwed(row.rowId, tx.id);
    owed += 1;
  }

  return { status: 'ran', recorded, earnNotBooked, killed, funded, claimNotBooked, owed, budgetShort };
}
