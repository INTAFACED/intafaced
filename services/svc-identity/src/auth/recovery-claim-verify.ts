import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceBodyBindMode } from '@intafaced/contracts';
import {
  RECOVERY_CLAIM_VERIFY_PATH,
  RECOVERY_ESTATES_PATH,
  type RecoveryEstate,
  recoveryClaimVerifyRequestSchema,
  type RecoveryClaimVerdict,
  type RecoveryClaimVerifyRequest,
} from '@intafaced/contracts/identity-recovery';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';

const RECOVERY_CLAIM_VERIFIERS: ReadonlySet<string> = new Set(['svc-bank']);

const inlineSchema1 = z.object({ heirUserId: z.string().guid() }).strict();

export function registerRecoveryClaimVerifyRoute(
  app: FastifyInstance,
  opts: {
    verify: (input: RecoveryClaimVerifyRequest) => Promise<RecoveryClaimVerdict>;
    estates: (heirUserId: string) => Promise<RecoveryEstate[]>;
    internalSecret: string | undefined;
    bodyBind?: ServiceBodyBindMode;
    s2s?: IdentityS2s;
  },
): void {
  app.post(RECOVERY_CLAIM_VERIFY_PATH, async (req, reply) => {
    const { service } = serviceOfRequest(req, opts.internalSecret, opts.bodyBind, opts.s2s);
    if (service === null) {
      return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    }
    if (!RECOVERY_CLAIM_VERIFIERS.has(service)) {
      return reply.code(403).send({ error: 'this service may not check recovery claims', code: 'identity.recovery_verifier_refused' });
    }
    const parsed = recoveryClaimVerifyRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid recovery claim', code: 'identity.recovery_claim_invalid' });
    }
    return opts.verify(parsed.data);
  });

  const estateParams = inlineSchema1;
  app.get(RECOVERY_ESTATES_PATH, async (req, reply) => {
    const { service } = serviceOfRequest(req, opts.internalSecret, opts.bodyBind, opts.s2s);
    if (service === null) {
      return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    }
    if (!RECOVERY_CLAIM_VERIFIERS.has(service)) {
      return reply.code(403).send({ error: 'this service may not check recovery claims', code: 'identity.recovery_verifier_refused' });
    }
    const parsed = estateParams.safeParse(req.params);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid account id', code: 'identity.recovery_claim_invalid' });
    }
    return { estates: await opts.estates(parsed.data.heirUserId) };
  });
}
