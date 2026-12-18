import type { FastifyInstance } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier, ServiceBodyBindMode } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { DEFAULT_SERVICE_BODY_BIND_MODE } from '@intafaced/contracts/service-auth';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { formatAmount, type Amount, type AmountString } from '@intafaced/ledger-client';
import type { AccessTier } from './economics/staking.js';

export interface StakeAccess {
  readonly staked: Amount;
  readonly tier: AccessTier;
  readonly feeDiscountBps: number | null;
}

export interface StakeAccessBody {
  readonly staked: AmountString;
  readonly tier: Omit<AccessTier, 'minStake'> & { readonly minStake: AmountString };
  readonly feeDiscountBps: number | null;
}

export interface InternalStakeDeps {
  readonly internalSecret: string;
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
  readonly accessOf: (userId: string) => Promise<StakeAccess>;
  readonly bodyBind?: ServiceBodyBindMode;
  readonly installRawBody?: boolean;
}

function toStakeAccessBody(access: StakeAccess): StakeAccessBody {
  return {
    staked: formatAmount(access.staked),
    tier: { ...access.tier, minStake: formatAmount(access.tier.minStake) },
    feeDiscountBps: access.feeDiscountBps,
  };
}

export function registerInternalStake(app: FastifyInstance, deps: InternalStakeDeps): void {
  if (deps.installRawBody !== false) retainRawBody(app);
  const mode = deps.bodyBind ?? DEFAULT_SERVICE_BODY_BIND_MODE;
  app.get<{ Params: { userId: string } }>('/internal/stake/:userId', async (req, reply) => {
    if (
      verifyServiceRequest(req, {
        verifier: deps.s2s?.verifier,
        mode: deps.s2s?.mode,
        legacySecret: deps.internalSecret,
        bodyBindMode: mode,
      }).service === null
    ) {
      return reply.code(401).send({ error: 'service credentials required', code: 'token.unauthenticated' });
    }
    return toStakeAccessBody(await deps.accessOf(req.params.userId));
  });
}
