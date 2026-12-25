import type { FastifyRequest } from 'fastify';
import { isProductionPosture, type edgeTrustFromEnv } from '@intafaced/config';
import type { Context } from '@intafaced/contracts';
import { createEdgeContext, EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER, type EdgeContextOptions } from '@intafaced/contracts/edge';

export type EdgeTrust = ReturnType<typeof edgeTrustFromEnv>;

interface CachedRequestEdgeContext {
  readonly hmacSecret: string | undefined;
  readonly edgePublicKey: string | undefined;
  readonly maxLifetimeSeconds: number | undefined;
  readonly clockSkewSeconds: number | undefined;
  readonly serviceName: string;
  readonly rawPrincipal: string | undefined;
  readonly principalSignature: string | undefined;
  readonly region: string | undefined;
  readonly traceparent: string | undefined;
  readonly ctx: Context;
}

const requestEdgeCache = new WeakMap<FastifyRequest, CachedRequestEdgeContext>();

function firstHeader(headers: FastifyRequest['headers'], name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Memoizes the verified principal-only `EdgeContext` per `FastifyRequest` across route-inventory,
 * agent-key-confinement, own-wallets, and private-rest hooks while preserving every trust check.
 */
export function createRequestEdgeContext(options: EdgeContextOptions): (req: FastifyRequest) => Context {
  const edgeContext = createEdgeContext(options);
  if (options.internalSecret !== undefined || options.serviceVerifier !== undefined) {
    return (req) => edgeContext(req);
  }
  const dropHmac = options.edgePublicKey !== undefined && (options.allowLegacyHmac === false || isProductionPosture(process.env));
  const hmacSecret = options.secret !== undefined && options.secret.length > 0 && !dropHmac ? options.secret : undefined;
  const maxLifetimeSeconds = options.principalLimits?.maxLifetimeSeconds;
  const clockSkewSeconds = options.principalLimits?.clockSkewSeconds;

  return (req) => {
    const rawPrincipal = firstHeader(req.headers, EDGE_PRINCIPAL_HEADER);
    const principalSignature = firstHeader(req.headers, EDGE_SIGNATURE_HEADER);
    const region = firstHeader(req.headers, 'x-intafaced-region');
    const traceparent = firstHeader(req.headers, 'traceparent');
    const cached = requestEdgeCache.get(req);
    if (
      cached !== undefined &&
      cached.hmacSecret === hmacSecret &&
      cached.edgePublicKey === options.edgePublicKey &&
      cached.maxLifetimeSeconds === maxLifetimeSeconds &&
      cached.clockSkewSeconds === clockSkewSeconds &&
      cached.serviceName === options.serviceName &&
      cached.rawPrincipal === rawPrincipal &&
      cached.principalSignature === principalSignature &&
      cached.region === region &&
      cached.traceparent === traceparent &&
      (cached.ctx.principal === null || cached.ctx.principal.expiresAt.getTime() > Date.now())
    ) {
      return cached.ctx;
    }
    const ctx = edgeContext(req);
    requestEdgeCache.set(req, {
      hmacSecret,
      edgePublicKey: options.edgePublicKey,
      maxLifetimeSeconds,
      clockSkewSeconds,
      serviceName: options.serviceName,
      rawPrincipal,
      principalSignature,
      region,
      traceparent,
      ctx,
    });
    return ctx;
  };
}
