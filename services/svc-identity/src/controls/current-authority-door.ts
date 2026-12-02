import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { CurrentAuthorityInput, CurrentAuthorityResult, ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { currentAuthorityInputSchema } from '@intafaced/contracts/account-controls';
import { isRecord } from '@intafaced/contracts/guards';
import { inboundRawBodyOf, retainRawBody } from '@intafaced/contracts/raw-body';
import { SERVICE_HEADER, verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { S2S_KID_HEADER } from '@intafaced/contracts/service-keys';
import { identityAuthorityReadSecret } from './founder-context.js';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_CALLERS: readonly string[] = ['svc-ws', 'svc-edge'];

const UNAUTHORIZED_JSON = JSON.stringify({
  error: {
    message: 'This procedure is callable only by another INTAFACED service with valid service credentials (§2)',
    code: -32001,
    data: {
      code: 'UNAUTHORIZED',
      httpStatus: 401,
      path: 'accountControls.currentAuthority',
    },
  },
});

export function parseCurrentAuthorityFastInput(raw: unknown): CurrentAuthorityInput | null {
  if (!isRecord(raw)) return null;
  let keyCount = 0;
  for (const k in raw) {
    if (k !== 'userId' && k !== 'credential' && k !== 'subAccountId') return null;
    keyCount++;
  }
  const userId = raw.userId;
  if (typeof userId !== 'string' || !GUID_RE.test(userId)) return null;
  let subAccountId: string | undefined;
  if ('subAccountId' in raw && raw.subAccountId !== undefined) {
    if (typeof raw.subAccountId !== 'string' || !GUID_RE.test(raw.subAccountId)) return null;
    subAccountId = raw.subAccountId.toLowerCase();
  }
  const expectedKeys = 'subAccountId' in raw ? 3 : 2;
  if (keyCount !== expectedKeys) return null;

  const cred = raw.credential;
  if (!isRecord(cred)) return null;
  let credKeys = 0;
  for (const _k in cred) credKeys++;
  if (credKeys !== 2) return null;

  const kind = cred.kind;
  let credential: CurrentAuthorityInput['credential'];
  if (kind === 'session') {
    const sid = cred.sessionId;
    if (typeof sid !== 'string' || !GUID_RE.test(sid)) return null;
    credential = { kind: 'session', sessionId: sid.toLowerCase() };
  } else if (kind === 'api_key') {
    const kid = cred.apiKeyId;
    if (typeof kid !== 'string' || !GUID_RE.test(kid)) return null;
    credential = { kind: 'api_key', apiKeyId: kid.toLowerCase() };
  } else {
    return null;
  }

  return subAccountId !== undefined
    ? { userId: userId.toLowerCase(), credential, subAccountId }
    : { userId: userId.toLowerCase(), credential };
}

export interface CurrentAuthorityDoorOptions {
  readonly readCurrentAuthority: (input: CurrentAuthorityInput) => Promise<CurrentAuthorityResult>;
  readonly internalSecret?: string | undefined;
  readonly privateAuthoritySecret?: string | undefined;
  readonly edgeAuthoritySecret?: string | undefined;
  readonly operationAdmissionSecrets?: Partial<Record<'svc-trade' | 'svc-pay', string>> | undefined;
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode } | undefined;
  readonly installRawBody?: boolean | undefined;
  readonly trpcFallback?: ((req: FastifyRequest, reply: FastifyReply) => Promise<void>) | undefined;
}

function authenticateCaller(req: FastifyRequest, options: CurrentAuthorityDoorOptions): string | null {
  const s2s = options.s2s;
  const hasKeyHeader = s2s !== undefined && req.headers[S2S_KID_HEADER] !== undefined;
  if (hasKeyHeader) {
    const verified = verifyServiceRequest(req, {
      verifier: s2s.verifier,
      mode: s2s.mode,
      bodyBindMode: 'require',
    });
    return verified.scheme === 'keypair' && verified.service !== null && ALLOWED_CALLERS.includes(verified.service)
      ? verified.service
      : null;
  }
  if (s2s?.mode === 'keypair') return null;
  const reader = req.headers[SERVICE_HEADER];
  if (reader !== 'svc-ws' && reader !== 'svc-edge') return null;
  const secret = identityAuthorityReadSecret(options, reader);
  if (!secret) return null;
  const rawBody = inboundRawBodyOf(req);
  const { service } = verifyServiceHeaders(req.headers, secret, { mode: 'require', rawBody });
  return service === reader ? service : null;
}

export function registerCurrentAuthorityDoor(app: FastifyInstance, options: CurrentAuthorityDoorOptions): void {
  if (options.installRawBody !== false) retainRawBody(app);
  app.post('/trpc/accountControls.currentAuthority', async (req, reply) => {
    if (isRecord(req.query) && 'batch' in req.query && options.trpcFallback) {
      await options.trpcFallback(req, reply);
      return;
    }
    const caller = authenticateCaller(req, options);
    if (caller === null) {
      return reply.code(401).type('application/json').send(UNAUTHORIZED_JSON);
    }
    const parsed = parseCurrentAuthorityFastInput(req.body);
    if (parsed === null) {
      const checked = currentAuthorityInputSchema.safeParse(req.body);
      const message = checked.success ? 'Invalid input' : JSON.stringify(checked.error.issues, null, 2);
      return reply
        .code(400)
        .type('application/json')
        .send(
          JSON.stringify({
            error: {
              message,
              code: -32600,
              data: {
                code: 'BAD_REQUEST',
                httpStatus: 400,
                path: 'accountControls.currentAuthority',
              },
            },
          }),
        );
    }
    const data = await options.readCurrentAuthority(parsed);
    return reply
      .code(200)
      .type('application/json')
      .send(JSON.stringify({ result: { data } }));
  });
}
