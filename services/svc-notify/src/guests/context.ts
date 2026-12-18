import type { Context, EdgeContextOptions, ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { inboundRawBodyOf } from '@intafaced/contracts/raw-body';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import {
  S2S_AUDIENCE_HEADER,
  S2S_BODY_HEADER,
  S2S_KID_HEADER,
  S2S_NONCE_HEADER,
  S2S_SIGNATURE_HEADER,
  S2S_TIMESTAMP_HEADER,
} from '@intafaced/contracts/service-keys';

/** External: The installed Fastify tRPC adapter retains JSON as the exact raw string and
 * replaces the normal JSON parser. Never reconstruct bytes from a parsed object. */
export function createGuestIngressContext(config: {
  edgeSecret?: string | undefined;
  edgeTrust?: Pick<EdgeContextOptions, 'edgePublicKey' | 'principalLimits' | 'allowLegacyHmac'>;
  opsSecret?: string;
  supportSecret?: string;
  s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
}) {
  const edge = createEdgeContext({ secret: config.edgeSecret, ...config.edgeTrust, serviceName: 'svc-notify' });
  return (req: {
    headers: Record<string, string | string[] | undefined>;
    id?: string | number;
    body?: unknown;
    method?: string;
    url?: string;
  }): Context => {
    const context = edge(req);
    const auth =
      config.opsSecret || config.s2s
        ? verifyServiceRequest(req, {
            verifier: config.s2s?.verifier,
            mode: config.s2s?.mode,
            legacySecret: config.opsSecret,
            bodyBindMode: 'require',
          })
        : null;
    if (auth?.service && !(auth.service === 'svc-support' && auth.scheme === 'shared')) return { ...context, service: auth.service };
    const triedKey = [
      S2S_KID_HEADER,
      S2S_AUDIENCE_HEADER,
      S2S_TIMESTAMP_HEADER,
      S2S_NONCE_HEADER,
      S2S_BODY_HEADER,
      S2S_SIGNATURE_HEADER,
    ].some((header) => req.headers[header] !== undefined);
    if (config.supportSecret && config.s2s?.mode !== 'keypair' && !(triedKey && auth?.rejected)) {
      const support = verifyServiceHeaders(req.headers, config.supportSecret, { rawBody: inboundRawBodyOf(req), mode: 'require' });
      if (support.service === 'svc-support') return { ...context, service: support.service };
    }
    return { ...context, service: null };
  };
}
