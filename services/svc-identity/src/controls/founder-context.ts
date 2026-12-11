import type { EdgeContextOptions, EdgeRequest } from '@intafaced/contracts';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { inboundRawBodyOf } from '@intafaced/contracts/raw-body';
import { verifyServiceHeaders, SERVICE_HEADER } from '@intafaced/contracts/service-auth';
import { S2S_KID_HEADER } from '@intafaced/contracts/service-keys';

type IdentityContextOptions = EdgeContextOptions & {
  operationAdmissionSecrets?: Partial<Record<'svc-trade' | 'svc-pay', string>>;
  privateAuthoritySecret?: string;
  edgeAuthoritySecret?: string;
};

type ReadSecretOptions = Pick<
  IdentityContextOptions,
  'internalSecret' | 'operationAdmissionSecrets' | 'privateAuthoritySecret' | 'edgeAuthoritySecret'
>;
export function identityAuthorityReadSecret(options: ReadSecretOptions, reader: 'svc-ws' | 'svc-edge'): string | null {
  const secret = reader === 'svc-ws' ? options.privateAuthoritySecret : options.edgeAuthoritySecret;
  const other = reader === 'svc-ws' ? options.edgeAuthoritySecret : options.privateAuthoritySecret;
  return secret &&
    secret.length >= 32 &&
    secret !== options.internalSecret &&
    secret !== other &&
    !Object.values(options.operationAdmissionSecrets ?? {}).includes(secret)
    ? secret
    : null;
}
function identityWsAuthoritySecret(options: ReadSecretOptions): string | null {
  return identityAuthorityReadSecret(options, 'svc-ws');
}

function ownerSecret(options: IdentityContextOptions, owner: 'svc-trade' | 'svc-pay'): string | null {
  const secret = options.operationAdmissionSecrets?.[owner];
  const other = options.operationAdmissionSecrets?.[owner === 'svc-trade' ? 'svc-pay' : 'svc-trade'];
  return secret &&
    secret.length >= 32 &&
    secret !== options.internalSecret &&
    secret !== other &&
    secret !== options.privateAuthoritySecret &&
    secret !== options.edgeAuthoritySecret
    ? secret
    : null;
}

export function configuredIdentityOperationOwners(options: IdentityContextOptions) {
  return {
    tradeKeyConfigured: ownerSecret(options, 'svc-trade') !== null,
    payKeyConfigured: ownerSecret(options, 'svc-pay') !== null,
    wsAuthorityKeyConfigured: identityWsAuthoritySecret(options) !== null,
    edgeAuthorityKeyConfigured: identityAuthorityReadSecret(options, 'svc-edge') !== null,
  };
}

const EDGE_KEY_DOORS: ReadonlySet<string> = new Set(['developerKeys.holdAgentAction', 'developerKeys.recordCall']);

export function createIdentityRequestContext(options: IdentityContextOptions) {
  const regular = createEdgeContext(options);
  const keysWired = options.serviceVerifier !== undefined;
  const keyJudged = (req: EdgeRequest, context: { serviceAuth?: string }) =>
    keysWired && (context.serviceAuth === 'keypair' || req.headers[S2S_KID_HEADER] !== undefined);
  const keyedOwner = (context: { service: string | null; serviceAuth?: string }, allowed: readonly string[]) =>
    context.serviceAuth === 'keypair' && context.service !== null && allowed.includes(context.service) ? context.service : null;
  const legacyRefused = options.s2sMode === 'keypair';
  return (req: EdgeRequest & { url: string; body?: unknown }) => {
    const context = regular(req);
    let procedures: string[];
    try {
      procedures =
        decodeURIComponent(req.url.split('?')[0] ?? '')
          .split('/')
          .at(-1)
          ?.split(',') ?? [];
    } catch {
      return { ...context, service: null };
    }
    const reader = req.headers[SERVICE_HEADER];
    if (
      (reader === 'svc-ws' || reader === 'svc-edge' || keyJudged(req, context)) &&
      procedures.includes('accountControls.currentAuthority')
    ) {
      if (procedures.some((name) => name !== 'accountControls.currentAuthority')) return { ...context, service: null };
      if (keyJudged(req, context)) return { ...context, service: keyedOwner(context, ['svc-ws', 'svc-edge']) };
      if (legacyRefused || (reader !== 'svc-ws' && reader !== 'svc-edge')) return { ...context, service: null };
      const secret = identityAuthorityReadSecret(options, reader);
      const rawBody = inboundRawBodyOf(req);
      return { ...context, service: secret ? verifyServiceHeaders(req.headers, secret, { mode: 'require', rawBody }).service : null };
    }
    if (procedures.includes('accountControls.serviceOperatorEntitlement')) {
      if (procedures.some((name) => name !== 'accountControls.serviceOperatorEntitlement')) return { ...context, service: null };
    }
    const signedExchange = new Set(['apiKeys.exchange', 'exchangeApiKeyForProduct', 'exchangeApiKeyForAccount', 'attribution.exchange']);
    if (procedures.some((name) => signedExchange.has(name))) {
      if (!procedures.every((name) => signedExchange.has(name))) return { ...context, service: null };
      if (keyJudged(req, context)) return { ...context, service: keyedOwner(context, ['svc-edge']) };
      if (reader !== 'svc-edge') return { ...context, service: null };
      if (legacyRefused) return { ...context, service: null };
      const secret = identityAuthorityReadSecret(options, 'svc-edge');
      const rawBody = inboundRawBodyOf(req);
      const service = secret ? verifyServiceHeaders(req.headers, secret, { mode: 'require', rawBody }).service : null;
      return { ...context, service };
    }
    const edgeDoor = procedures.find((name) => EDGE_KEY_DOORS.has(name));
    if (edgeDoor !== undefined) {
      if (procedures.some((name) => name !== edgeDoor)) return { ...context, service: null };
      if (keyJudged(req, context)) return { ...context, service: keyedOwner(context, ['svc-edge']) };
      if (reader !== 'svc-edge' || legacyRefused) return { ...context, service: null };
      const secret = identityAuthorityReadSecret(options, 'svc-edge');
      const rawBody = inboundRawBodyOf(req);
      return { ...context, service: secret ? verifyServiceHeaders(req.headers, secret, { mode: 'require', rawBody }).service : null };
    }
    if (procedures.includes('operationAdmission.decide')) {
      if (procedures.some((name) => name !== 'operationAdmission.decide')) return { ...context, service: null };
      if (keyJudged(req, context)) return { ...context, service: keyedOwner(context, ['svc-trade', 'svc-pay']) };
      if (legacyRefused) return { ...context, service: null };
      const owner = req.headers[SERVICE_HEADER];
      const secret = owner === 'svc-trade' || owner === 'svc-pay' ? ownerSecret(options, owner) : null;
      const rawBody = inboundRawBodyOf(req);
      const service = secret ? verifyServiceHeaders(req.headers, secret, { mode: 'require', rawBody }).service : null;
      return { ...context, service };
    }
    const requiresBody = procedures.some(
      (name) =>
        name === 'accountControls.operatorEntitlement' ||
        name === 'accountControls.serviceOperatorEntitlement' ||
        name === 'accountControls.currentAuthority' ||
        name === 'actionApproval.consume',
    );
    if (!requiresBody) return context;
    if (keysWired) return context;
    // External: The tRPC Fastify adapter replaces the shared JSON parser and preserves
    // incoming UTF-8 text in req.body. Bind that exact text, never reserialize
    // an already-parsed object. Other body shapes must have retained bytes.
    const rawBody = inboundRawBodyOf(req);
    const service = options.internalSecret
      ? verifyServiceHeaders(req.headers, options.internalSecret, { mode: 'require', rawBody }).service
      : null;
    return { ...context, service };
  };
}
