import type { S2sEnv, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

export interface EdgeS2s {
  readonly signer: ServiceSigner;
  readonly mode: ServiceAuthMode;
}

export function edgeS2sFromEnv(env: S2sEnv): EdgeS2s | undefined {
  const built = s2sFromEnv(env, 'svc-edge');
  return built.signer && built.s2sMode ? { signer: built.signer, mode: built.s2sMode } : undefined;
}

export function identityCallHeaders(
  secret: string,
  s2s: EdgeS2s | undefined,
  call: { method: string; target: string; body: string; contentType: string },
): Record<string, string> {
  return serviceCallSigner({ service: 'svc-edge', audience: 'svc-identity', legacySecret: secret, s2s })(call.body, {
    method: call.method,
    url: s2s ? new URL(call.target) : UNUSED_URL,
    contentType: call.contentType,
  });
}

const UNUSED_URL = new URL('http://unused.invalid/');
