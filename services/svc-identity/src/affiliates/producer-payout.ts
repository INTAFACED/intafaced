/**
 * S2S producer payout door — pay accrued affiliate commission for one fee event.
 *
 * Accrue (`/internal/affiliates/accrue`) writes durable rows and posts nothing.
 * This door is the money half: planAffiliatePayout + postAffiliatePayout through
 * ledger-client. Refuse-closed on unset / unpublished rates, frozen
 * beneficiaries, and beneficiaries whose account is frozen or closed. No invented rates. Does not wire trade/pay callers.
 */

import type { FastifyInstance } from 'fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { z } from 'zod';
import type { AffiliatePayoutLedger } from '../ledger-client.js';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';
import { beneficiariesWhoCannotReceive, type AccountStandingReader } from './account-standing.js';
import { AffiliatePayoutRefuseError, AFFILIATE_PAYOUT_RESIDUAL } from './admin-tree-read.js';
import type { AccrualStore } from './accrual-store.js';
import type { AccrualTierLaw } from './commission-rate-law.js';
import { UNPUBLISHED_ACCRUAL_TIER_LAW } from './commission-rate-law.js';
import { AFFILIATE_PRODUCER_SOURCE_BY_SERVICE, type AffiliateProducerService } from './producer-accrue.js';
import { assertPayoutRateProvenance, planAffiliatePayout, postAffiliatePayout } from './payout-engine.js';
import { AffiliateProgrammeDepthInvalidError, AffiliateProgrammeDepthUnsetError, requireProgrammeDepth } from './programme-depth.js';

export const AFFILIATE_PRODUCER_PAYOUT_PATH = '/internal/affiliates/payout';

const bodySchema = z.object({ feeEventId: z.string().min(1).max(120) }).strict();

export type AffiliateProducerPayoutDeps = {
  readonly internalSecret: string;
  /** Per-service keys (S2S v3). Unset keeps the shared secret alone. */
  readonly s2s?: IdentityS2s;
  /** Current freeze roster reader. Undefined refuses with `affiliate.payout.freeze_unwired`. */
  readonly freeze: { frozenIds(): Promise<ReadonlySet<string>> } | undefined;
  /** Each beneficiary's account state (`AuthService.accountState`): a frozen or closed account is never paid. */
  readonly accounts: AccountStandingReader;
  readonly accruals: AccrualStore;
  readonly accrualTierLaw: AccrualTierLaw | undefined;
  /** The partner programme depth (RC-campaigns-07). Undefined (blank) refuses every payout. */
  readonly programmeDepth: number | undefined;
  readonly ledger: AffiliatePayoutLedger | undefined;
  /**
   * Isolated tests need this (same reason accrue installs it). Production
   * `index.ts` already called `retainRawBody` from accrue — a second install
   * throws `Content type parser 'application/json' already present` and the
   * process never listens (CX-8). Default true so this door stays testable
   * without booting index.ts.
   */
  readonly installRawBody?: boolean;
};

function httpStatus(code: AffiliatePayoutRefuseError['code']): number {
  if (code === 'affiliate.payout.ledger_unwired' || code === 'affiliate.payout.outcome_unknown') return 503;
  if (code === 'affiliate.payout.idempotency_conflict') return 409;
  if (code === 'affiliate.payout.invalid') return 400;
  return 412;
}

export function registerAffiliateProducerPayout(app: FastifyInstance, deps: AffiliateProducerPayoutDeps): void {
  if (deps.installRawBody !== false) {
    retainRawBody(app);
  }

  app.post(AFFILIATE_PRODUCER_PAYOUT_PATH, async (req, reply) => {
    const { service, rejected } = serviceOfRequest(req, deps.internalSecret, 'require', deps.s2s);
    if (service === null) {
      return reply.code(401).send({
        error: 'service credentials required',
        code: 'identity.unauthenticated',
        rejected: rejected ?? 'unauthenticated',
      });
    }

    if (AFFILIATE_PRODUCER_SOURCE_BY_SERVICE[service as AffiliateProducerService] === undefined) {
      return reply.code(403).send({
        error: `service ${service} is not an affiliate fee producer`,
        code: 'affiliate.payout.producer_forbidden',
      });
    }

    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues.map((i) => i.message).join('; '),
        code: 'identity.validation_failed',
      });
    }

    const feeEventId = parsed.data.feeEventId.trim();
    const law = deps.accrualTierLaw ?? UNPUBLISHED_ACCRUAL_TIER_LAW;

    try {
      // Depth first: nothing is paid under a programme whose reach nobody set.
      const maxTierDepth = requireProgrammeDepth(deps.programmeDepth);
      assertPayoutRateProvenance([], law);

      if (!deps.ledger) {
        throw new AffiliatePayoutRefuseError(
          'Affiliate payout cannot post — no ledger client is wired into this deployment',
          'affiliate.payout.ledger_unwired',
          AFFILIATE_PAYOUT_RESIDUAL,
        );
      }

      const rows = await deps.accruals.listByFeeEvent(feeEventId);
      if (!deps.freeze) {
        throw new AffiliatePayoutRefuseError(
          'Affiliate payout cannot run — no freeze service is wired, so the frozen beneficiary set is unknown',
          'affiliate.payout.freeze_unwired',
          AFFILIATE_PAYOUT_RESIDUAL,
        );
      }
      const frozen = await deps.freeze.frozenIds();
      const cannotReceive = await beneficiariesWhoCannotReceive(deps.accounts, rows);
      const plan = planAffiliatePayout({
        feeEventId,
        rows,
        law,
        frozenBeneficiaryIds: frozen,
        cannotReceiveBeneficiaryIds: cannotReceive,
        maxTierDepth,
      });
      const receipt = await postAffiliatePayout(deps.ledger, plan);
      return reply.code(200).send({
        posted: true as const,
        feeEventId: receipt.feeEventId,
        asset: receipt.asset,
        totalCommission: receipt.totalCommission,
        legCount: receipt.legCount,
        beneficiaryCount: receipt.beneficiaryCount,
        idempotencyKeys: receipt.idempotencyKeys,
      });
    } catch (err) {
      if (err instanceof AffiliateProgrammeDepthUnsetError) {
        return reply.code(412).send({ error: err.message, code: err.code });
      }
      if (err instanceof AffiliateProgrammeDepthInvalidError) {
        return reply.code(400).send({ error: err.message, code: err.code });
      }
      if (err instanceof AffiliatePayoutRefuseError) {
        return reply.code(httpStatus(err.code)).send({
          error: err.message,
          code: err.code,
          residual: err.residual,
        });
      }
      throw err;
    }
  });
}
