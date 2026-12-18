import { LedgerError } from '@intafaced/ledger-client';
import type { AffiliatePayoutLedger } from '../ledger-client.js';
import { beneficiariesWhoCannotReceive, type AccountStandingReader } from './account-standing.js';
import type { AccrualRecord, AccrualStore, UnpaidCommission } from './accrual-store.js';
import { AffiliatePayoutRefuseError, AFFILIATE_PAYOUT_RESIDUAL } from './admin-tree-read.js';
import { UNPUBLISHED_ACCRUAL_TIER_LAW, type AccrualTierLaw } from './commission-rate-law.js';
import { assertPayoutRateProvenance, paidTxIdOf, planAffiliatePayout, postAffiliatePayoutLeg } from './payout-engine.js';
import { AffiliateProgrammeDepthInvalidError, AffiliateProgrammeDepthUnsetError, requireProgrammeDepth } from './programme-depth.js';

export type AffiliateSettlementDeps = {
  readonly freeze: { frozenIds(): Promise<ReadonlySet<string>> } | undefined;
  readonly accounts: AccountStandingReader;
  readonly accruals: AccrualStore;
  readonly accrualTierLaw: AccrualTierLaw | undefined;
  readonly programmeDepth: number | undefined;
  readonly ledger: AffiliatePayoutLedger | undefined;
};

const SWEEP_LIMIT = 100;
const SWEEP_PARALLEL = 10;

function unpaidBecause(err: unknown): UnpaidCommission {
  if (err instanceof AffiliatePayoutRefuseError) {
    return { status: err.code === 'affiliate.payout.outcome_unknown' ? 'owed' : 'held', reason: err.code };
  }
  if (err instanceof AffiliateProgrammeDepthUnsetError || err instanceof AffiliateProgrammeDepthInvalidError) {
    return { status: 'held', reason: err.code };
  }
  return { status: 'owed', reason: err instanceof LedgerError ? err.code : 'affiliate.payout.unreachable' };
}

export async function settleAffiliateFeeEvent(
  deps: AffiliateSettlementDeps,
  feeEventId: string,
  hops?: ReadonlySet<number>,
): Promise<unknown> {
  const rows = (await deps.accruals.listByFeeEvent(feeEventId)).filter((r) => !hops || hops.has(r.hop));
  const open = rows.filter((r) => r.payout.status !== 'paid');
  if (rows.length > 0 && open.length === 0) return null;

  let refusal: unknown = null;
  const stayedUnpaid = async (unpaid: readonly AccrualRecord[], err: unknown): Promise<void> => {
    for (const row of unpaid) {
      const why = await recordUnpaid(deps, row, err);
      refusal ??= why;
    }
  };

  const law = deps.accrualTierLaw ?? UNPUBLISHED_ACCRUAL_TIER_LAW;
  let ready: { ledger: AffiliatePayoutLedger; maxTierDepth: number; frozen: ReadonlySet<string>; cannotReceive: ReadonlySet<string> };
  try {
    const maxTierDepth = requireProgrammeDepth(deps.programmeDepth);
    assertPayoutRateProvenance([], law);
    if (!deps.ledger) {
      throw new AffiliatePayoutRefuseError(
        'Affiliate payout cannot post — no ledger client is wired into this deployment',
        'affiliate.payout.ledger_unwired',
        AFFILIATE_PAYOUT_RESIDUAL,
      );
    }
    if (!deps.freeze) {
      throw new AffiliatePayoutRefuseError(
        'Affiliate payout cannot run — no freeze service is wired, so the frozen beneficiary set is unknown',
        'affiliate.payout.freeze_unwired',
        AFFILIATE_PAYOUT_RESIDUAL,
      );
    }
    ready = {
      ledger: deps.ledger,
      maxTierDepth,
      frozen: await deps.freeze.frozenIds(),
      cannotReceive: await beneficiariesWhoCannotReceive(deps.accounts, open),
    };
  } catch (err) {
    if (open.length === 0) return err;
    await stayedUnpaid(open, err);
    return refusal;
  }

  const { ledger, maxTierDepth, frozen, cannotReceive } = ready;
  const blocked = (r: AccrualRecord) => frozen.has(r.beneficiaryId) || cannotReceive.has(r.beneficiaryId);
  const payable = open.filter((r) => !blocked(r));
  const groups = [...open.filter(blocked).map((r) => [r]), ...(payable.length > 0 || open.length === 0 ? [payable] : [])];

  for (const group of groups) {
    let legs;
    try {
      legs = planAffiliatePayout({
        feeEventId,
        rows: group,
        law,
        frozenBeneficiaryIds: frozen,
        cannotReceiveBeneficiaryIds: cannotReceive,
        maxTierDepth,
      }).legs;
    } catch (err) {
      if (group.length === 0) return err;
      await stayedUnpaid(group, err);
      continue;
    }
    for (const leg of legs) {
      let txId: string;
      try {
        txId = (await postAffiliatePayoutLeg(ledger, leg)).payoutTxId;
      } catch (err) {
        await stayedUnpaid(
          group.filter((r) => r.hop === leg.hop),
          err,
        );
        continue;
      }
      await deps.accruals.markPaid({ feeEventId, hop: leg.hop }, txId);
    }
  }
  return refusal;
}

async function recordUnpaid(deps: AffiliateSettlementDeps, row: AccrualRecord, err: unknown): Promise<unknown> {
  let why = err;
  if (unpaidBecause(err).status === 'held' && deps.ledger) {
    try {
      const txId = await paidTxIdOf(deps.ledger, row);
      if (txId !== null) {
        await deps.accruals.markPaid(row, txId);
        return null;
      }
    } catch (lookup) {
      if (!(lookup instanceof AffiliatePayoutRefuseError)) why = lookup;
    }
  }
  await deps.accruals.markUnpaid(row, unpaidBecause(why));
  return err;
}

export async function sweepAffiliatePayouts(
  deps: AffiliateSettlementDeps,
): Promise<{ readonly events: number; readonly unpaid: number; readonly errors: readonly unknown[] }> {
  const byEvent = new Map<string, Set<number>>();
  for (const key of await deps.accruals.claimDue(SWEEP_LIMIT)) {
    byEvent.set(key.feeEventId, (byEvent.get(key.feeEventId) ?? new Set()).add(key.hop));
  }
  const due = [...byEvent];
  let unpaid = 0;
  const errors: unknown[] = [];
  for (let i = 0; i < due.length; i += SWEEP_PARALLEL) {
    const settled = await Promise.allSettled(
      due.slice(i, i + SWEEP_PARALLEL).map(([feeEventId, hops]) => settleAffiliateFeeEvent(deps, feeEventId, hops)),
    );
    for (const s of settled) {
      if (s.status === 'rejected') errors.push(s.reason);
      else if (s.value !== null) unpaid += 1;
    }
  }
  return { events: due.length, unpaid, errors };
}
