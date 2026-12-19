import type { FastifyInstance } from 'fastify';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { z } from 'zod';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';
import { AffiliatePayoutRefuseError } from './admin-tree-read.js';
import { AFFILIATE_PRODUCER_SOURCE_BY_SERVICE, type AffiliateProducerService } from './producer-accrue.js';
import { affiliatePayoutLegKeys, payoutLegOf } from './payout-engine.js';
import { settleAffiliateFeeEvent, type AffiliateSettlementDeps } from './payout-settlement.js';
import { AffiliateProgrammeDepthInvalidError, AffiliateProgrammeDepthUnsetError } from './programme-depth.js';

export const AFFILIATE_PRODUCER_PAYOUT_PATH = '/internal/affiliates/payout';

const bodySchema = z.object({ feeEventId: z.string().min(1).max(120) }).strict();

export type AffiliateProducerPayoutDeps = AffiliateSettlementDeps & {
  readonly internalSecret: string;
  readonly s2s?: IdentityS2s;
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

    try {
      const refusal = await settleAffiliateFeeEvent(deps, feeEventId);
      if (refusal !== null) throw refusal;
      const legs = (await deps.accruals.listByFeeEvent(feeEventId)).map((r) => payoutLegOf(r, r.sourceModule));
      return reply.code(200).send({
        posted: true as const,
        feeEventId,
        asset: legs[0]?.asset,
        totalCommission: formatAmount(legs.reduce((sum, leg) => sum + parseAmount(leg.commissionAmount), 0n)),
        legCount: legs.length,
        beneficiaryCount: new Set(legs.map((leg) => leg.beneficiaryId)).size,
        idempotencyKeys: legs.flatMap(affiliatePayoutLegKeys),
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
