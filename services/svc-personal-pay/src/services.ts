import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { Access } from '@intafaced/contracts/procedure';
import { Refusal } from '@intafaced/feature-kit';
import type { FastifyRequest } from 'fastify';
import type { Settings } from './env.js';

/** Refuses everybody but the services that a call names. Which one asks is decided by its signature, over the body too, and never by what the call says. */
export type ServiceOnly = (req: FastifyRequest, access: Access) => void;
export function serviceReader(env: Settings['env']): ServiceOnly {
  const { serviceVerifier: verifier, s2sMode: mode } = s2sFromEnv(env, 'svc-personal-pay');
  return (req, access) => {
    const { service } = verifyServiceRequest(req, { verifier, mode, legacySecret: env.INTERNAL_SERVICE_SECRET, bodyBindMode: 'require' });
    if (access.caller !== 'service' || service === null || !(access.callers as readonly string[]).includes(service))
      throw new Refusal('personal_pay.service_only', 'Only a part of the app that pays can ask this.');
  };
}
