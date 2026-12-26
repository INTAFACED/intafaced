import type { FastifyInstance, FastifyRequest } from 'fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { PARTNER_DESK_PLACED_ELSEWHERE, PARTNER_DESK_TERMS_OF_ACCOUNT } from '@intafaced/partner-desk-contract';
import type { z } from 'zod';
import type { Context } from './context.js';
import { deskTermsOf, placedElsewhere } from './domain/elsewhere.js';
import type { PartnerDeskEnv } from './env.js';
import { Refusal } from './errors.js';

type ServiceRecord = typeof PARTNER_DESK_TERMS_OF_ACCOUNT | typeof PARTNER_DESK_PLACED_ELSEWHERE;

/** The two calls that INTAFACED's own services make. Without a secret or a keyring in the settings nobody can make them. */
export function serviceCalls(
  app: FastifyInstance,
  ctx: Context,
  parsed: <T extends z.ZodType>(schema: T, value: unknown) => z.output<T>,
): void {
  retainRawBody(app);
  const mayCall = callerCheck(ctx.env);
  app.post(PARTNER_DESK_TERMS_OF_ACCOUNT.path, async (req) => {
    mayCall(PARTNER_DESK_TERMS_OF_ACCOUNT, req);
    const input = parsed(PARTNER_DESK_TERMS_OF_ACCOUNT.input, req.body);
    const account = input.account.toLowerCase();
    return { account, terms: await deskTermsOf(ctx, account, input.at) };
  });
  app.post(PARTNER_DESK_PLACED_ELSEWHERE.path, async (req) => {
    mayCall(PARTNER_DESK_PLACED_ELSEWHERE, req);
    return placedElsewhere(ctx, parsed(PARTNER_DESK_PLACED_ELSEWHERE.input, req.body));
  });
}

function callerCheck(env: PartnerDeskEnv): (record: ServiceRecord, req: FastifyRequest) => void {
  const { serviceVerifier: verifier, s2sMode: mode } = s2sFromEnv(env, 'svc-partner-desk');
  return (record, req) => {
    const { service } = verifyServiceRequest(req, {
      verifier,
      mode,
      legacySecret: env.INTERNAL_SERVICE_SECRET,
      bodyBindMode: 'require',
    });
    if (service === null) throw new Refusal('service.required', 'Only a service of INTAFACED can ask this.');
    if (service === 'svc-edge' && !record.access.callers.some((caller) => caller === service))
      throw new Refusal('service.not_allowed', `${service} has no business here.`);
  };
}
