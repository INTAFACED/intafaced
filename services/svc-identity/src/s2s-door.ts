import type { FastifyRequest } from 'fastify';
import type { ServiceAuthMode, ServiceBodyBindMode, ServiceVerifier } from '@intafaced/contracts';
import { rawBodyOf } from '@intafaced/contracts/raw-body';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';

export interface IdentityS2s {
  readonly verifier: ServiceVerifier;
  readonly mode: ServiceAuthMode;
}

export function serviceOfRequest(
  req: FastifyRequest,
  secret: string | undefined,
  bodyBind: ServiceBodyBindMode | undefined,
  s2s?: IdentityS2s,
): { readonly service: string | null; readonly rejected: string | null } {
  if (s2s) {
    const { service, rejected } = verifyServiceRequest(req, {
      verifier: s2s.verifier,
      mode: s2s.mode,
      legacySecret: secret,
      bodyBindMode: bodyBind,
    });
    return { service, rejected };
  }
  if (!secret) return { service: null, rejected: null };
  const { service, rejected } = verifyServiceHeaders(req.headers, secret, { rawBody: rawBodyOf(req), mode: bodyBind });
  return { service, rejected };
}
