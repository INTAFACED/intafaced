/**
 * POST /internal/market-lifecycle/admission-proof (TRADE_LIFECYCLE_ADMISSION_PROOF): the lifecycle admission proof for an
 * order another service places on matching itself. Only svc-fix may call it, signed (S2S v3 keys, or the shared secret
 * while dual). svc-trade answers from its own lifecycle gate, never a stored or invented proof; a refusal carries the
 * gate's own code at the record's status.
 */
import type { FastifyInstance } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { REFUSAL_HTTP_STATUS, type ProcedureInput, type ProcedureOutput } from '@intafaced/contracts/procedure';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { TRADE_LIFECYCLE_ADMISSION_PROOF } from '@intafaced/exchange-contract';
import { TradeError } from './spot/types.js';

type Refusal = keyof typeof TRADE_LIFECYCLE_ADMISSION_PROOF.refusals;

export interface LifecycleAdmissionProofDoorDeps {
  readonly internalSecret: string;
  /** Per-service keys (S2S v3). Unset: the shared secret alone. */
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
  readonly admit: (
    input: ProcedureInput<typeof TRADE_LIFECYCLE_ADMISSION_PROOF>,
  ) => Promise<ProcedureOutput<typeof TRADE_LIFECYCLE_ADMISSION_PROOF>>;
  /** Isolated tests install retention; production index already called `retainRawBody`. */
  readonly installRawBody?: boolean;
}

function isRefusal(code: string): code is Refusal {
  return Object.hasOwn(TRADE_LIFECYCLE_ADMISSION_PROOF.refusals, code);
}

export function registerLifecycleAdmissionProofDoor(app: FastifyInstance, deps: LifecycleAdmissionProofDoorDeps): void {
  if (deps.installRawBody !== false) retainRawBody(app);
  const record = TRADE_LIFECYCLE_ADMISSION_PROOF;
  const callers: readonly string[] = record.access.callers;

  app.post(record.path, async (req, reply) => {
    const verified = verifyServiceRequest(req, {
      verifier: deps.s2s?.verifier,
      mode: deps.s2s?.mode,
      legacySecret: deps.internalSecret,
      bodyBindMode: 'require',
    });
    if (verified.service === null) {
      return reply.code(401).send({ code: 'auth.required', message: 'service auth required' });
    }
    if (!callers.includes(verified.service)) {
      return reply.code(403).send({ code: 'auth.forbidden', message: record.access.forbidden });
    }
    const input = record.input.safeParse(req.body);
    if (!input.success) {
      return reply.code(400).send({
        code: 'trade.lifecycle_admission_invalid',
        message: 'symbol, action (PLACE or PLACE_POST_ONLY) and orderType are required',
      });
    }
    try {
      return record.output.parse(await deps.admit(input.data));
    } catch (err) {
      if (err instanceof TradeError) {
        const code: Refusal = isRefusal(err.code) ? err.code : 'trade.lifecycle_authority_unavailable';
        return reply.code(REFUSAL_HTTP_STATUS[record.refusals[code]]).send({ code, message: err.message });
      }
      throw err;
    }
  });
}
