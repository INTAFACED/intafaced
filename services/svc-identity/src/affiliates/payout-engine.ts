import {
  IDEMPOTENCY_CONFLICT_CODE,
  LedgerError,
  formatAmount,
  parseAmount,
  provesPostNotCommitted,
  type Amount,
  type PostRequest,
} from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';

import type { AffiliatePayoutLedger, VerifiedReceiptEntry, VerifiedTxReceipt } from '../ledger-client.js';
import { AffiliatePayoutRefuseError, AFFILIATE_PAYOUT_RESIDUAL } from './admin-tree-read.js';
import type { AccrualTierLaw } from './commission-rate-law.js';
import { AFFILIATE_FEE_SOURCE_MODULE_RE, DEFAULT_AFFILIATE_FEE_SOURCE_MODULE, decimalMul, type CommissionRow } from './commission.js';
import { DEFAULT_MAX_REFERRAL_DEPTH } from './referral-tree.js';

export const MAX_PAYOUT_TIER_DEPTH = DEFAULT_MAX_REFERRAL_DEPTH;

const AFFILIATE_PAYOUT_SOURCE_MODULE = DEFAULT_AFFILIATE_FEE_SOURCE_MODULE;

const AFFILIATE_PAYOUT_REASON = 'identity.affiliate.commission';

export type AffiliatePayoutLeg = {
  readonly beneficiaryId: string;
  readonly payerId: string;
  readonly hop: number;
  readonly commissionAmount: string;
  readonly asset: string;
  readonly sweep: PostRecipeCall;
  readonly payout: PostRecipeCall;
};

export type AffiliatePayoutPlan = {
  readonly feeEventId: string;
  readonly asset: string;
  readonly legs: readonly AffiliatePayoutLeg[];
  readonly totalCommission: string;
  readonly beneficiaryCount: number;
  readonly maxTierDepth: number;
};

function refuse(message: string, code: Parameters<typeof buildRefusal>[1]): never {
  throw buildRefusal(message, code);
}

function buildRefusal(message: string, code: AffiliatePayoutRefuseError['code']): AffiliatePayoutRefuseError {
  return new AffiliatePayoutRefuseError(message, code, AFFILIATE_PAYOUT_RESIDUAL);
}

function publishedTierRateForHop(law: AccrualTierLaw, hop: number): Amount | null {
  if (!law.published) return null;
  for (const tier of law.tiers) {
    if (tier.hop === hop) return parseAmount(tier.rate);
  }
  return null;
}

function assertAccrualRowCommissionMath(
  row: Pick<CommissionRow, 'beneficiaryId' | 'hop' | 'feeAmount' | 'rate' | 'commissionAmount'>,
): void {
  const expected = decimalMul(row.feeAmount, row.rate);
  if (parseAmount(row.commissionAmount) !== parseAmount(expected)) {
    refuse(
      `Accrual row for ${row.beneficiaryId} at hop ${row.hop} claims commission ${row.commissionAmount} but fee×rate is ${expected} — refusing to pay a tampered amount`,
      'affiliate.payout.commission_mismatch',
    );
  }
}

export function assertPayoutRateProvenance(rows: readonly CommissionRow[], law: AccrualTierLaw): void {
  if (!law.published) {
    refuse(
      'Affiliate payout is refuse-closed until the owner publishes DIRECTION §8 fee-share / IB tier rates',
      'affiliate.payout.rates_unset',
    );
  }

  for (const row of rows) {
    if (!Number.isInteger(row.hop) || row.hop < 0) {
      refuse(
        `Accrual row for ${row.beneficiaryId} has invalid hop ${String(row.hop)} — hop must be a non-negative integer`,
        'affiliate.payout.invalid',
      );
    }
    const published = publishedTierRateForHop(law, row.hop);
    if (published === null) {
      refuse(
        `Accrual row at hop ${row.hop} has no owner-published tier rate — refusing to pay a hop the owner never priced`,
        'affiliate.payout.rate_unpublished',
      );
    }
    if (parseAmount(row.rate) !== published) {
      refuse(
        `Accrual row at hop ${row.hop} was accrued at a rate the owner has not published — refusing to pay an operator-supplied rate`,
        'affiliate.payout.rate_unpublished',
      );
    }
  }
}

function affiliatePayoutRowKey(row: Pick<CommissionRow, 'feeEventId' | 'beneficiaryId' | 'hop'>): string {
  return `affiliate:${row.feeEventId}:${row.beneficiaryId}:h${row.hop}`;
}

export function planAffiliatePayout(input: {
  readonly feeEventId: string;
  readonly rows: readonly CommissionRow[];
  readonly law: AccrualTierLaw;
  readonly frozenBeneficiaryIds: ReadonlySet<string>;
  readonly cannotReceiveBeneficiaryIds?: ReadonlySet<string>;
  readonly maxTierDepth?: number;
  readonly sourceModule?: string;
}): AffiliatePayoutPlan {
  const feeEventId = input.feeEventId.trim();
  const maxTierDepth = input.maxTierDepth ?? MAX_PAYOUT_TIER_DEPTH;
  const planDefaultModule = input.sourceModule ?? AFFILIATE_PAYOUT_SOURCE_MODULE;

  if (!input.law.published) {
    assertPayoutRateProvenance([], input.law);
  }

  if (!Number.isInteger(maxTierDepth) || maxTierDepth < 1 || maxTierDepth > MAX_PAYOUT_TIER_DEPTH) {
    refuse(
      `maxTierDepth must be a whole number from 1 to ${MAX_PAYOUT_TIER_DEPTH}, got ${String(maxTierDepth)}`,
      'affiliate.payout.invalid',
    );
  }

  if (!input.frozenBeneficiaryIds || typeof input.frozenBeneficiaryIds.has !== 'function') {
    refuse(
      'Affiliate payout requires an actual current freeze roster — refusing to treat an omitted freeze set as empty',
      'affiliate.payout.freeze_unwired',
    );
  }

  assertPayoutRateProvenance(input.rows, input.law);

  if (!feeEventId) {
    refuse('feeEventId is required — a payout key must be derived from the business event, never a clock', 'affiliate.payout.invalid');
  }
  if (input.rows.length === 0) {
    refuse(
      `No durable accrual rows for fee event ${feeEventId} — refusing to post an empty payout rather than reporting a paid zero`,
      'affiliate.payout.nothing_accrued',
    );
  }

  const asset = input.rows[0]!.asset;
  const frozen = input.frozenBeneficiaryIds;
  const cannotReceive = input.cannotReceiveBeneficiaryIds ?? new Set<string>();
  const legs: AffiliatePayoutLeg[] = [];
  const seen = new Set<string>();
  const seenHops = new Set<number>();
  const beneficiaries = new Set<string>();
  let total: Amount = 0n;
  let feeEventSourceModule: string | null = null;
  let feeEventFeeAmount: string | null = null;
  let feeEventPayerId: string | null = null;

  for (const row of input.rows) {
    if (row.feeEventId !== feeEventId) {
      refuse(
        `Accrual row belongs to fee event ${row.feeEventId}, not ${feeEventId} — refusing to pay a fan-out assembled from mixed events`,
        'affiliate.payout.invalid',
      );
    }
    if (!Number.isInteger(row.hop) || row.hop < 0) {
      refuse(
        `Accrual row for ${row.beneficiaryId} has invalid hop ${String(row.hop)} — hop must be a non-negative integer`,
        'affiliate.payout.invalid',
      );
    }
    if (feeEventPayerId === null) {
      feeEventPayerId = row.payerId;
    } else if (row.payerId !== feeEventPayerId) {
      refuse(
        `Fee event ${feeEventId} has accrual rows naming both payer ${feeEventPayerId} and ${row.payerId} — refusing a mixed-payer fan-out`,
        'affiliate.payout.invalid',
      );
    }
    if (row.asset !== asset) {
      refuse(
        `Fee event ${feeEventId} has accrual rows in both ${asset} and ${row.asset} — refusing a mixed-asset fan-out`,
        'affiliate.payout.mixed_asset',
      );
    }
    if (feeEventFeeAmount === null) {
      feeEventFeeAmount = row.feeAmount;
    } else if (parseAmount(row.feeAmount) !== parseAmount(feeEventFeeAmount)) {
      refuse(
        `Fee event ${feeEventId} has accrual rows with fee ${feeEventFeeAmount} and ${row.feeAmount} — refusing a mixed-fee fan-out`,
        'affiliate.payout.fee_mismatch',
      );
    }
    assertAccrualRowCommissionMath(row);
    if (row.hop >= maxTierDepth) {
      refuse(
        `Accrual row at hop ${row.hop} exceeds the payout tier depth bound of ${maxTierDepth} — refusing to pay past the bound`,
        'affiliate.payout.depth_exceeded',
      );
    }
    if (row.beneficiaryId === row.payerId) {
      refuse(
        `Accrual row pays ${row.beneficiaryId} commission on their own fee — refusing self-referral payout`,
        'affiliate.payout.self_referral',
      );
    }
    if (frozen.has(row.beneficiaryId)) {
      refuse(`Beneficiary ${row.beneficiaryId} is frozen — refusing to pay a frozen node`, 'affiliate.payout.beneficiary_frozen');
    }
    if (cannotReceive.has(row.beneficiaryId)) {
      refuse(
        `Beneficiary ${row.beneficiaryId} cannot receive — the account is frozen, closed or unknown`,
        'affiliate.payout.beneficiary_cannot_receive',
      );
    }

    const key = affiliatePayoutRowKey(row);
    if (seen.has(key)) {
      refuse(`Duplicate accrual row for ${key} — refusing a fan-out that would pay one row twice`, 'affiliate.payout.invalid');
    }
    seen.add(key);

    if (seenHops.has(row.hop)) {
      refuse(
        `Multiple beneficiaries at hop ${row.hop} for fee event ${feeEventId} — refusing to pay more than one beneficiary per hop`,
        'affiliate.payout.invalid',
      );
    }
    seenHops.add(row.hop);

    if (beneficiaries.has(row.beneficiaryId)) {
      refuse(
        `Duplicate beneficiary ${row.beneficiaryId} across multiple hops for fee event ${feeEventId} — refusing to pay one beneficiary twice`,
        'affiliate.payout.invalid',
      );
    }

    const amount = parseAmount(row.commissionAmount);
    if (amount <= 0n) {
      refuse(
        `Accrual row for ${row.beneficiaryId} at hop ${row.hop} has non-positive commission — refusing to post a movement of nothing`,
        'affiliate.payout.invalid',
      );
    }

    const sourceModule = (row.sourceModule ?? planDefaultModule).trim();
    if (!sourceModule || !AFFILIATE_FEE_SOURCE_MODULE_RE.test(sourceModule)) {
      refuse(
        `Accrual row at hop ${row.hop} has invalid sourceModule ${JSON.stringify(row.sourceModule)} — refusing to guess a fee pool`,
        'affiliate.payout.invalid',
      );
    }
    if (feeEventSourceModule === null) {
      feeEventSourceModule = sourceModule;
    } else if (sourceModule !== feeEventSourceModule) {
      refuse(
        `Fee event ${feeEventId} has accrual rows naming both ${feeEventSourceModule} and ${sourceModule} fee pools — refusing a mixed-pool fan-out`,
        'affiliate.payout.mixed_source_module',
      );
    }

    beneficiaries.add(row.beneficiaryId);
    total += amount;

    legs.push(payoutLegOf(row, sourceModule));
  }

  const plan: AffiliatePayoutPlan = {
    feeEventId,
    asset,
    legs,
    totalCommission: formatAmount(total),
    beneficiaryCount: beneficiaries.size,
    maxTierDepth,
  };

  assertPayoutPlanBalanced(plan);
  return plan;
}

export function payoutLegOf(row: CommissionRow, sourceModule: string): AffiliatePayoutLeg {
  const key = affiliatePayoutRowKey(row);
  const amount = formatAmount(parseAmount(row.commissionAmount));
  return {
    beneficiaryId: row.beneficiaryId,
    payerId: row.payerId,
    hop: row.hop,
    commissionAmount: amount,
    asset: row.asset,
    sweep: doorCall({
      recipe: 'sweepFeesToRewards',
      input: { windowId: key, sourceModule, assetId: row.asset, amount },
    }),
    payout: doorCall({
      recipe: 'rewardPay',
      input: { rewardId: key, userId: row.beneficiaryId, assetId: row.asset, amount, reason: AFFILIATE_PAYOUT_REASON },
    }),
  };
}

function doorCall(call: PostRecipeCall): PostRecipeCall {
  doorPost(call);
  return call;
}

function doorPost(call: PostRecipeCall): PostRequest {
  try {
    return postRecipeRequest(call).request;
  } catch (err) {
    if (err instanceof LedgerError) refuse(`Affiliate payout leg the ledger would refuse: ${err.message}`, 'affiliate.payout.invalid');
    throw err;
  }
}

export function affiliatePayoutLegKeys(leg: AffiliatePayoutLeg): readonly [string, string] {
  return [doorPost(leg.sweep).idempotencyKey, doorPost(leg.payout).idempotencyKey];
}

function creditAmountOf(post: PostRequest): Amount {
  let credit = 0n;
  for (const entry of post.entries) {
    if (entry.direction === 'credit') credit += entry.amount;
  }
  return credit;
}

function assertPayoutPlanBalanced(plan: AffiliatePayoutPlan): void {
  let summed: Amount = 0n;
  for (const leg of plan.legs) {
    const amount = parseAmount(leg.commissionAmount);
    summed += amount;
    if (leg.asset !== plan.asset) {
      refuse(`Leg for ${leg.beneficiaryId} is in ${leg.asset}, plan is in ${plan.asset}`, 'affiliate.payout.mixed_asset');
    }
    const sweepAmount = creditAmountOf(doorPost(leg.sweep));
    const payoutAmount = creditAmountOf(doorPost(leg.payout));
    if (sweepAmount !== amount || payoutAmount !== amount) {
      refuse(
        `Payout leg for ${leg.beneficiaryId} at hop ${leg.hop} wires sweep=${formatAmount(sweepAmount)} payout=${formatAmount(payoutAmount)} but the leg claims ${leg.commissionAmount} — refusing an unbalanced fan-out`,
        'affiliate.payout.plan_unbalanced',
      );
    }
  }
  if (summed !== parseAmount(plan.totalCommission)) {
    refuse(
      `Payout plan legs sum to ${formatAmount(summed)} but the plan reports ${plan.totalCommission} — refusing an unbalanced fan-out`,
      'affiliate.payout.plan_unbalanced',
    );
  }
}

export type AffiliatePayoutReceipt = {
  readonly feeEventId: string;
  readonly asset: string;
  readonly totalCommission: string;
  readonly legCount: number;
  readonly beneficiaryCount: number;
  readonly idempotencyKeys: readonly string[];
  readonly txIds: readonly string[];
};

type VerifiedLegStep = {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly creditAccountId: string;
  readonly debitAccountId: string;
};

type ReceiptLike = {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly module: string;
  readonly reason: string;
  readonly hash: string;
  readonly postedAt: Date;
  readonly entries: readonly (VerifiedReceiptEntry & { readonly id?: string; readonly txId?: string })[];
};

async function verifyReceiptMatchesExpected(input: {
  readonly ledger: AffiliatePayoutLedger;
  readonly expected: PostRequest;
  readonly receipt: ReceiptLike;
  readonly requireEntryIds: boolean;
}): Promise<VerifiedLegStep | null> {
  const { ledger, expected, receipt, requireEntryIds } = input;
  if (
    receipt.id.trim() === '' ||
    receipt.hash.trim() === '' ||
    !(receipt.postedAt instanceof Date) ||
    !Number.isFinite(receipt.postedAt.getTime()) ||
    receipt.idempotencyKey !== expected.idempotencyKey ||
    receipt.module !== expected.module ||
    receipt.reason !== expected.reason
  ) {
    return null;
  }

  if (expected.entries.length !== 2 || receipt.entries.length !== 2) {
    return null;
  }

  const expectedCredit = expected.entries.find((e) => e.direction === 'credit');
  const expectedDebit = expected.entries.find((e) => e.direction === 'debit');
  if (!expectedCredit || !expectedDebit) return null;

  let creditAccountId: string | null;
  let debitAccountId: string | null;
  try {
    [creditAccountId, debitAccountId] = await Promise.all([
      ledger.resolveAccountId(expectedCredit.account),
      ledger.resolveAccountId(expectedDebit.account),
    ]);
  } catch {
    return null;
  }
  if (!creditAccountId || creditAccountId.trim() === '' || !debitAccountId || debitAccountId.trim() === '') {
    return null;
  }
  if (creditAccountId === debitAccountId) return null;

  let matchedCredit = false;
  let matchedDebit = false;
  for (const entry of receipt.entries) {
    if (requireEntryIds) {
      if (typeof entry.id !== 'string' || entry.id.trim() === '' || entry.txId !== receipt.id) return null;
    }
    if (entry.accountId.trim() === '' || entry.assetId.trim() === '' || typeof entry.amount !== 'bigint' || entry.amount <= 0n) {
      return null;
    }
    if (
      entry.direction === 'credit' &&
      entry.accountId === creditAccountId &&
      entry.assetId === expectedCredit.account.assetId &&
      entry.amount === expectedCredit.amount
    ) {
      if (matchedCredit) return null;
      matchedCredit = true;
    } else if (
      entry.direction === 'debit' &&
      entry.accountId === debitAccountId &&
      entry.assetId === expectedDebit.account.assetId &&
      entry.amount === expectedDebit.amount
    ) {
      if (matchedDebit) return null;
      matchedDebit = true;
    } else {
      return null;
    }
  }
  if (!matchedCredit || !matchedDebit) return null;

  return {
    id: receipt.id,
    idempotencyKey: receipt.idempotencyKey,
    creditAccountId,
    debitAccountId,
  };
}

async function executeAndVerifyStep(ledger: AffiliatePayoutLedger, call: PostRecipeCall): Promise<VerifiedLegStep> {
  const expected = doorPost(call);
  try {
    const tx = await ledger.postRecipe(call);
    const verified = await verifyReceiptMatchesExpected({ ledger, expected, receipt: tx, requireEntryIds: true });
    if (!verified) {
      refuse(
        `Ledger post acknowledgement for ${expected.idempotencyKey} did not match expected key, asset, accounts, entries and amount — outcome unknown`,
        'affiliate.payout.outcome_unknown',
      );
    }
    return verified;
  } catch (err) {
    if (err instanceof AffiliatePayoutRefuseError) throw err;
    if (provesPostNotCommitted(err)) throw err;
    if (err instanceof LedgerError && err.code === IDEMPOTENCY_CONFLICT_CODE) {
      refuse(
        `Original payout key ${expected.idempotencyKey} already booked a different movement — refusing to pay twice or report a changed amount`,
        'affiliate.payout.idempotency_conflict',
      );
    }

    let found: VerifiedTxReceipt | null;
    try {
      found = await ledger.getTxReceiptByKey(expected.idempotencyKey);
    } catch {
      refuse(
        `Lost acknowledgement for ${expected.idempotencyKey} and original-key receipt lookup failed — outcome unknown`,
        'affiliate.payout.outcome_unknown',
      );
    }
    if (!found) {
      refuse(
        `Lost acknowledgement for ${expected.idempotencyKey} and no original-key receipt was found — outcome unknown; refusing to resend under a fresh key`,
        'affiliate.payout.outcome_unknown',
      );
    }
    const verified = await verifyReceiptMatchesExpected({ ledger, expected, receipt: found, requireEntryIds: false });
    if (!verified) {
      refuse(
        `Original-key receipt for ${expected.idempotencyKey} did not match expected key, asset, accounts, entries and amount — outcome unknown`,
        'affiliate.payout.outcome_unknown',
      );
    }
    return verified;
  }
}

export async function postAffiliatePayoutLeg(
  ledger: AffiliatePayoutLedger,
  leg: AffiliatePayoutLeg,
): Promise<{ readonly sweepTxId: string; readonly payoutTxId: string }> {
  const sweep = await executeAndVerifyStep(ledger, leg.sweep);
  const payout = await executeAndVerifyStep(ledger, leg.payout);
  if (sweep.debitAccountId !== payout.creditAccountId || sweep.creditAccountId === payout.debitAccountId) {
    refuse(
      `Verified sweep and payout receipts for ${leg.beneficiaryId} at hop ${leg.hop} do not connect through the same rewards account — outcome unknown`,
      'affiliate.payout.outcome_unknown',
    );
  }
  return { sweepTxId: sweep.id, payoutTxId: payout.id };
}

export async function paidTxIdOf(ledger: AffiliatePayoutLedger, row: CommissionRow): Promise<string | null> {
  const expected = doorPost(payoutLegOf(row, row.sourceModule).payout);
  const receipt = await ledger.getTxReceiptByKey(expected.idempotencyKey);
  if (!receipt) return null;
  return (await verifyReceiptMatchesExpected({ ledger, expected, receipt, requireEntryIds: false }))?.id ?? null;
}

export async function postAffiliatePayout(
  ledger: AffiliatePayoutLedger,
  plan: AffiliatePayoutPlan,
  onLegPaid?: (leg: AffiliatePayoutLeg, payoutTxId: string) => Promise<void>,
): Promise<AffiliatePayoutReceipt> {
  const idempotencyKeys: string[] = [];
  const txIds: string[] = [];

  for (const leg of plan.legs) {
    const { sweepTxId, payoutTxId } = await postAffiliatePayoutLeg(ledger, leg);
    await onLegPaid?.(leg, payoutTxId);
    idempotencyKeys.push(...affiliatePayoutLegKeys(leg));
    txIds.push(sweepTxId, payoutTxId);
  }

  return {
    feeEventId: plan.feeEventId,
    asset: plan.asset,
    totalCommission: plan.totalCommission,
    legCount: plan.legs.length,
    beneficiaryCount: plan.beneficiaryCount,
    idempotencyKeys,
    txIds,
  };
}

export function affiliatePayoutPlanStatusLine(plan: AffiliatePayoutPlan): string {
  return `legs=${plan.legs.length} beneficiaries=${plan.beneficiaryCount} total=${plan.totalCommission} asset=${plan.asset} depthCap=${plan.maxTierDepth}`;
}
