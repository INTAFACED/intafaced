/**
 * THE PARTIAL-LIQUIDATION LADDER FOR ISOLATED PERPS.
 *
 * WHAT WAS MISSING, AND WHY IT MATTERED
 *
 * The tracker row `trade.futures` reads "Perps: isolated margin, funding,
 * partial-liquidation ladder". Two of those three were built. The third was not:
 * `liquidation-planner.ts` closes the WHOLE position on every trigger, and
 * `liquidation-tick.ts` said so out loud in its own header — "Out of scope: mark
 * oracle product, matching engine, partial ladder, funding."
 *
 * `DIRECTION-2026-07-31.md` §1 does not treat that as a smaller version of the
 * same thing:
 *
 *   · "**Partial liquidation before full close.** Close the minimum that
 *     restores maintenance margin. Full close is a failure mode, not a policy."
 *   · "**Maintenance margin laddered by position size.** A position large
 *     relative to book depth is riskier at the same notional; the ladder must
 *     reference actual depth, not a constant."
 *
 * `docs/adr/2026-08-05-futures-risk-and-mark-law.md` then says futures adopts
 * the shape already argued in `services/svc-bank/src/loans/risk.ts` — closed-form
 * tranche sizing, `maxTrancheBps`, and a target that a liquidation restores TO
 * rather than stopping AT. This file is that adoption, in perp terms.
 *
 * THE ONE PIECE OF PERP ALGEBRA THAT IS NOT OBVIOUS
 *
 * On a loan, selling collateral RAISES the borrower's health because it retires
 * debt. On an isolated perp it does not, and a design that assumes it does will
 * loop forever closing tranches that change nothing.
 *
 * Write margin `m`, size `S`, unrealised PnL `u` (negative in trouble). Equity is
 * `m + u`. Close a fraction `f` at the mark: the tranche realises `f·u`, which
 * leaves the margin pot, so `m' = m + f·u`; the remainder still carries
 * `u' = (1−f)·u`. Then
 *
 *     equity' = m' + u' = (m + f·u) + (1−f)·u = m + u = equity.
 *
 * **Equity is invariant under a close at the mark.** Closing does not make a
 * trader richer or poorer — that is what "at the mark" means. What it changes is
 * the REQUIREMENT, because maintenance margin is a fraction of notional and
 * notional is what just shrank:
 *
 *     required' = mmBps · (1−f)·S·M / 10 000.
 *
 * So a partial liquidation restores the ratio by lowering the denominator, never
 * by raising the numerator. Two consequences are load-bearing below:
 *
 *   1. **A partial rung releases NO margin to the trader.** The margin left in
 *      the pot after the realised loss is what backs the remainder. Releasing it
 *      pro-rata would hold `equity` constant while cutting `m`, which is exactly
 *      the un-collateralised remainder this whole file exists to prevent. Only a
 *      rung that closes the position releases residual margin.
 *   2. **If equity is already ≤ 0, no `f` helps.** `required' ≥ 0` for every `f`,
 *      and a non-positive equity meets no requirement at any size. That is
 *      bankruptcy, it is a full close, and the shortfall is the insurance fund's
 *      — the arithmetic says so rather than a special case asserting it.
 *
 * WHICH WAY EACH FIGURE ROUNDS, AND WHO PAYS FOR IT
 *
 * Lifted deliberately from `loans/risk.ts`, because the argument is the same one
 * and a second, differently-rounded copy of it would be a defect:
 *
 *   · RISK figures round AGAINST the platform's optimism. Notional rounds UP,
 *     the maintenance requirement rounds UP, the unrealised loss used to DECIDE
 *     rounds AWAY from zero, the health ratio rounds DOWN. A book that
 *     under-reports risk by one unit learns about a bad position one tick late,
 *     and one tick late is the whole cost of the event.
 *
 *   · CHARGES to the trader round DOWN. The realised loss actually POSTED on a
 *     tranche rounds toward zero, in the trader's favour. The platform forgoing a
 *     sub-attounit is not a business risk; systematically taking one from a
 *     leveraged trader is the kind of thing only the trader ever discovers.
 *
 * The same `u` is therefore computed twice with opposite rounding, and that is
 * not an oversight — `riskPnl` decides whether to act, `chargedPnl` decides what
 * is debited. They differ by at most one attounit and they differ on purpose.
 *
 * NO FLOATS ANYWHERE. Every ratio is integer basis points, every value is a
 * scaled bigint, and every division states its rounding. A maintenance ratio in
 * floating point is a wrong liquidation, not an imprecise one, because the
 * comparison that flips is at the boundary and the boundary is where every
 * liquidation happens.
 *
 * WHAT THIS FILE STILL DOES NOT DO
 *
 * · It does not deliver a margin call, and therefore it does not run a grace
 *   clock. The ADR is explicit that "a margin call that cannot be delivered is
 *   not a margin call" and that grace must not start without a transport. There
 *   is no production margin-call transport in `svc-trade` today, so this file
 *   reports the `margin-call` rung and stops there rather than shipping a grace
 *   timer that would silently authorise seizures off an undelivered notice.
 *   Delivery is a SEPARATE port (`notifyMarginCall` on the liquidation tick);
 *   the pure seals below (`mayStartMarginCallGrace` /
 *   `mayLiquidateFromExpiredMarginCallGrace`) are the only lawful way a future
 *   grace field may start or expire into seizure. Grace *duration* numbers are
 *   DIRECTION §8 / D3 owner-reserved — never invent them here.
 * · It does not choose the numbers. Owner D3 / DIRECTION §8 item 8 names the
 *   tier table. The MECHANISM is agent-implementable per the ADR; this module
 *   takes `FuturesLadderPolicy` as an argument. Live jobs omit the policy
 *   (`skipped_d3_unset`) until that ruling exists. A numeric placeholder table
 *   must not ship from this file — test harnesses may hold one.
 * · It adds no ledger recipe. Partial rungs post through `futuresRealizeLoss` and
 *   `futuresMarginRelease`, which already exist. Adding a recipe is a
 *   `DIRECTION` §3 carve-out reserved to the owner.
 */
import { formatAmount, mul, mulBps, type Amount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { futuresLossCall, futuresReleaseCall } from './close-calls.js';
import type { LiquidationPosition } from './liquidation-planner.js';

const SCALE = 10n ** 18n;
const BPS = 10_000;
const BPS_BIG = 10_000n;

export class FuturesLadderError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'FuturesLadderError';
  }
}

export const LADDER_POLICY_INCOHERENT = 'trade.ladder_policy_incoherent';
export const DEPTH_UNKNOWN = 'trade.depth_unknown';

export interface MarginCallDelivery {
  readonly delivered: boolean;
}

export function mayStartMarginCallGrace(delivery: MarginCallDelivery): boolean {
  return delivery.delivered === true;
}

export function mayLiquidateFromExpiredMarginCallGrace(input: {
  readonly delivered: boolean;
  readonly graceExpiresAt?: Date | null;
  readonly now: Date;
}): boolean {
  if (!mayStartMarginCallGrace({ delivered: input.delivered })) return false;
  if (input.graceExpiresAt == null) return false;
  return input.now.getTime() >= input.graceExpiresAt.getTime();
}

export interface DepthTier {
  readonly uptoDepthBps: number;
  readonly maintenanceBps: number;
}

export interface FuturesLadderPolicy {
  readonly tiers: readonly DepthTier[];
  readonly marginCallBps: number;
  readonly targetBps: number;
  readonly maxTrancheBps: number;
}

export function assertLadderPolicyCoherent(policy: FuturesLadderPolicy): void {
  if (policy.tiers.length === 0) {
    throw new FuturesLadderError('Ladder policy has no tiers — there is no maintenance requirement to enforce', LADDER_POLICY_INCOHERENT);
  }

  let previousUpto = -1;
  let previousMaintenance = -1;
  for (const tier of policy.tiers) {
    if (!Number.isInteger(tier.uptoDepthBps) || tier.uptoDepthBps <= 0) {
      throw new FuturesLadderError(`Tier bound must be a positive integer in bps, got ${tier.uptoDepthBps}`, LADDER_POLICY_INCOHERENT);
    }
    if (!Number.isInteger(tier.maintenanceBps) || tier.maintenanceBps < 0 || tier.maintenanceBps > BPS) {
      throw new FuturesLadderError(
        `Maintenance must be an integer in [0, ${BPS}] bps, got ${tier.maintenanceBps}`,
        LADDER_POLICY_INCOHERENT,
      );
    }
    if (tier.uptoDepthBps <= previousUpto) {
      throw new FuturesLadderError(
        `Tier bounds must strictly ascend; ${tier.uptoDepthBps} follows ${previousUpto}`,
        LADDER_POLICY_INCOHERENT,
      );
    }
    if (tier.maintenanceBps < previousMaintenance) {
      throw new FuturesLadderError(
        `Maintenance must not fall as a position grows relative to depth; ${tier.maintenanceBps} follows ${previousMaintenance}`,
        LADDER_POLICY_INCOHERENT,
      );
    }
    previousUpto = tier.uptoDepthBps;
    previousMaintenance = tier.maintenanceBps;
  }

  const last = policy.tiers[policy.tiers.length - 1]!;
  if (last.uptoDepthBps !== Number.MAX_SAFE_INTEGER) {
    throw new FuturesLadderError(
      `The last tier must be the catch-all (uptoDepthBps = ${Number.MAX_SAFE_INTEGER}), got ${last.uptoDepthBps} — ` +
        'otherwise the largest positions on the venue are the ones no rung ever fires on',
      LADDER_POLICY_INCOHERENT,
    );
  }

  if (!Number.isInteger(policy.marginCallBps) || policy.marginCallBps <= BPS) {
    throw new FuturesLadderError(
      `marginCallBps must be an integer above ${BPS}, got ${policy.marginCallBps} — a warning at the liquidation threshold is a receipt`,
      LADDER_POLICY_INCOHERENT,
    );
  }
  if (!Number.isInteger(policy.targetBps) || policy.targetBps <= policy.marginCallBps) {
    throw new FuturesLadderError(
      `targetBps (${policy.targetBps}) must be above marginCallBps (${policy.marginCallBps}), ` +
        'or a liquidation leaves the position still in margin call and fires again on the next mark',
      LADDER_POLICY_INCOHERENT,
    );
  }
  if (!Number.isInteger(policy.maxTrancheBps) || policy.maxTrancheBps <= 0 || policy.maxTrancheBps > BPS) {
    throw new FuturesLadderError(`maxTrancheBps must be an integer in (0, ${BPS}], got ${policy.maxTrancheBps}`, LADDER_POLICY_INCOHERENT);
  }
}

export function depthRatioBps(notional: Amount, depthNotional: Amount): number {
  if (notional < 0n) throw new FuturesLadderError('Notional cannot be negative', LADDER_POLICY_INCOHERENT);
  if (depthNotional <= 0n) {
    throw new FuturesLadderError(
      'No readable book depth — refusing to rate a position against a depth this service could not observe',
      DEPTH_UNKNOWN,
    );
  }
  if (notional === 0n) return 0;
  const bps = (notional * BPS_BIG + depthNotional - 1n) / depthNotional;
  return bps > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(bps);
}

export function maintenanceBpsFor(notional: Amount, depthNotional: Amount, policy: FuturesLadderPolicy): number {
  assertLadderPolicyCoherent(policy);
  const ratio = depthRatioBps(notional, depthNotional);
  for (const tier of policy.tiers) {
    if (ratio <= tier.uptoDepthBps) return tier.maintenanceBps;
  }
  // Unreachable while the policy is coherent — the last tier is the catch-all.
  /* c8 ignore next */
  return policy.tiers[policy.tiers.length - 1]!.maintenanceBps;
}

export interface LadderInput {
  readonly position: LiquidationPosition;
  readonly markPrice: Amount;
  readonly depthNotional: Amount;
  readonly policy: FuturesLadderPolicy;
}

interface RungCommon {
  readonly notional: Amount;
  readonly maintenanceBps: number;
  readonly maintenanceRequired: Amount;
  readonly riskPnl: Amount;
  readonly equity: Amount;
  readonly healthBps: number;
}

export type LadderRung =
  | (RungCommon & { readonly action: 'none' })
  | (RungCommon & { readonly action: 'margin-call' })
  | (RungCommon & {
      readonly action: 'liquidate';
      readonly sizeToClose: Amount;
      readonly closesPosition: boolean;
      readonly bankrupt: boolean;
      readonly trancheCapped: boolean;
    })
  | (RungCommon & { readonly action: 'refuse'; readonly reason: string });

export function planLadderRung(input: LadderInput): LadderRung {
  assertLadderPolicyCoherent(input.policy);

  const { position, markPrice: mark, policy } = input;

  const empty: RungCommon = {
    notional: 0n,
    maintenanceBps: 0,
    maintenanceRequired: 0n,
    riskPnl: 0n,
    equity: 0n,
    healthBps: 0,
  };

  if (mark <= 0n) {
    return { ...empty, action: 'refuse', reason: 'invalid_mark' };
  }
  if (position.size <= 0n || position.entryPrice <= 0n) {
    return { ...empty, action: 'refuse', reason: 'empty_position' };
  }
  if (position.margin < 0n) {
    return { ...empty, action: 'refuse', reason: 'invalid_margin' };
  }

  const notional = mul(position.size, mark, 'ceil');
  const maintenanceBps = maintenanceBpsFor(notional, input.depthNotional, policy);
  const maintenanceRequired = mulBps(notional, maintenanceBps, 'ceil');

  const diff = position.side === 'long' ? mark - position.entryPrice : position.entryPrice - mark;
  const riskPnl = mul(position.size, diff, 'floor');
  const equity = position.margin + riskPnl;

  const healthBps = healthRatioBps(equity, maintenanceRequired);
  const common: RungCommon = { notional, maintenanceBps, maintenanceRequired, riskPnl, equity, healthBps };

  if (healthBps >= policy.marginCallBps) return { ...common, action: 'none' };
  if (healthBps >= BPS) return { ...common, action: 'margin-call' };

  if (riskPnl > 0n) {
    return { ...common, action: 'refuse', reason: 'refused_profitable_liquidation' };
  }

  const bankrupt = equity <= 0n;

  let sizeToClose: Amount;
  if (bankrupt) {
    sizeToClose = position.size;
  } else {
    const keep = largestRestoringKeep(position.size, mark, input.depthNotional, equity, policy);
    sizeToClose = keep >= position.size ? 0n : position.size - keep;
  }

  if (sizeToClose <= 0n) {
    return { ...common, action: 'margin-call' };
  }

  let trancheCapped = false;
  if (!bankrupt) {
    const cap = mulBps(position.size, policy.maxTrancheBps, 'floor');
    if (cap > 0n && sizeToClose > cap) {
      sizeToClose = cap;
      trancheCapped = true;
    }
  }
  if (sizeToClose > position.size) sizeToClose = position.size;

  return {
    ...common,
    action: 'liquidate',
    sizeToClose,
    closesPosition: sizeToClose >= position.size,
    bankrupt,
    trancheCapped,
  };
}

function largestRestoringKeep(size: Amount, mark: Amount, depthNotional: Amount, equity: Amount, policy: FuturesLadderPolicy): Amount {
  const target = BigInt(policy.targetBps);

  const feasible = (keep: Amount): boolean => {
    if (keep <= 0n) return true;
    const notional = mul(keep, mark, 'ceil');
    const required = mulBps(notional, maintenanceBpsFor(notional, depthNotional, policy), 'ceil');
    return equity * BPS_BIG >= target * required;
  };

  if (feasible(size)) return size;

  let lo = 0n;
  let hi = size;
  while (lo < hi) {
    const mid = lo + (hi - lo + 1n) / 2n;
    if (feasible(mid)) lo = mid;
    else hi = mid - 1n;
  }
  return lo;
}

export function healthRatioBps(equity: Amount, maintenanceRequired: Amount): number {
  if (equity <= 0n) return 0;
  if (maintenanceRequired <= 0n) return Number.MAX_SAFE_INTEGER;
  const bps = (equity * BPS_BIG) / maintenanceRequired;
  return bps > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(bps);
}

export interface LadderPlan {
  readonly liquidate: true;
  readonly rung: Extract<LadderRung, { action: 'liquidate' }>;
  readonly sizeClosed: Amount;
  readonly closesPosition: boolean;
  readonly loss: Amount;
  readonly fromMargin: Amount;
  readonly fromInsurance: Amount;
  readonly residualRelease: Amount;
  readonly marginRemaining: Amount;
  readonly calls: readonly PostRecipeCall[];
  readonly reason: string;
}

export type LadderDecision = LadderPlan | { readonly liquidate: false; readonly rung: LadderRung; readonly reason: string };

export interface LadderPlanInput extends LadderInput {
  readonly liquidationId: string;
  readonly rungId?: string;
}

export function planLadderLiquidation(input: LadderPlanInput): LadderDecision {
  const rung = planLadderRung(input);
  if (rung.action !== 'liquidate') {
    return { liquidate: false, rung, reason: rung.action === 'refuse' ? rung.reason : rung.action };
  }

  const { position } = input;
  const sizeClosed = rung.sizeToClose;

  const diff = position.side === 'long' ? input.markPrice - position.entryPrice : position.entryPrice - input.markPrice;
  const chargedPnl = mul(sizeClosed, diff, 'ceil');
  const loss = chargedPnl < 0n ? -chargedPnl : 0n;

  const fromMargin = loss >= position.margin ? position.margin : loss;
  const fromInsurance = loss > position.margin ? loss - position.margin : 0n;
  const marginAfterLoss = position.margin - fromMargin;

  const residualRelease = rung.closesPosition ? marginAfterLoss : 0n;
  const marginRemaining = rung.closesPosition ? 0n : marginAfterLoss;

  const calls: PostRecipeCall[] = [];
  if (fromMargin > 0n || fromInsurance > 0n) {
    const lossId =
      input.rungId !== undefined
        ? `${input.liquidationId}:rung:${input.rungId}:loss`
        : rung.closesPosition
          ? `${input.liquidationId}:loss`
          : `${input.liquidationId}:loss:partial:${formatAmount(sizeClosed)}:${formatAmount(position.size)}`;
    calls.push(
      futuresLossCall({
        positionId: position.positionId,
        userId: position.userId,
        assetId: position.marginAsset,
        fromMargin,
        fromInsurance,
        lossId,
      }),
    );
  }
  if (residualRelease > 0n) {
    calls.push(
      futuresReleaseCall({
        positionId: position.positionId,
        userId: position.userId,
        assetId: position.marginAsset,
        amount: residualRelease,
        releaseId: input.rungId === undefined ? 1 : `rung:${input.rungId}`,
      }),
    );
  }

  return {
    liquidate: true,
    rung,
    sizeClosed,
    closesPosition: rung.closesPosition,
    loss,
    fromMargin,
    fromInsurance,
    residualRelease,
    marginRemaining,
    calls,
    reason: rung.bankrupt ? 'bankrupt_full_close' : rung.closesPosition ? 'ladder_full_close' : 'ladder_partial',
  };
}

export function summarizeLadder(decision: LadderDecision): string {
  if (!decision.liquidate) {
    return `skip health=${decision.rung.healthBps}bps mm=${decision.rung.maintenanceBps}bps (${decision.reason})`;
  }
  return (
    `${decision.reason} close=${formatAmount(decision.sizeClosed)} loss=${formatAmount(decision.loss)} ` +
    `margin=${formatAmount(decision.fromMargin)} insurance=${formatAmount(decision.fromInsurance)} ` +
    `release=${formatAmount(decision.residualRelease)} health=${decision.rung.healthBps}bps`
  );
}
