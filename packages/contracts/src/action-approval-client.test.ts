import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIdentityApprovalClient, refusalDetail } from './action-approval-client.js';
import { createServiceSigner, createServiceVerifier, type Keyring } from './service-keys.js';
import { verifyServiceRequest, type ServiceAuthMode } from './service-auth-http.js';

const SECRET = 's'.repeat(32);
const input = {
  approvalId: 'ap-1',
  operationId: 'op-1',
  payloadHash: 'sha256:abc',
  targetService: 'svc-bank',
  targetId: 'bank.x',
  expectedVersion: 'v1',
};
const approval = (over: Record<string, unknown> = {}) => ({
  ...input,
  actionType: 'bank.x',
  requesterId: 'r',
  approverId: 'a',
  policyVersion: 'v1',
  createdAt: '2026-09-09T12:00:00.000Z',
  expiresAt: '2026-09-09T12:10:00.000Z',
  status: 'CONSUMED',
  ...over,
});
class TestError extends Error {}
const client = (timeoutMs?: number) =>
  createIdentityApprovalClient({
    service: 'svc-test',
    baseUrl: 'http://identity:4001/',
    internalSecret: SECRET,
    fail: (m) => new TestError(m),
    timeoutMs,
    s2s: undefined,
  });
const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe('createIdentityApprovalClient', () => {
  it("passes on only the first line of identity's error message, never its stack", async () => {
    const body = {
      error: {
        message: 'approval not found [action_approval.not_found]',
        code: -32004,
        data: {
          code: 'NOT_FOUND',
          httpStatus: 404,
          stack: 'TRPCError: approval not found\n    at toTrpc (file:///svc-identity/dist/x.js:82:15)',
        },
      },
    };
    vi.stubGlobal('fetch', reply(body, 404));
    const err = (await client()
      .consume(input)
      .catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(TestError);
    expect(err.message).toBe('identity refused consume (404) approval not found [action_approval.not_found]');
    expect(err.message).not.toContain('at toTrpc');
    expect(refusalDetail('upstream unavailable')).toBe('upstream unavailable');
    expect(refusalDetail('[action_approval.expired] approval expired\nmore')).toBe('[action_approval.expired] approval expired');
    expect(refusalDetail('{"weird":true}')).toBe('');
    expect(refusalDetail('x'.repeat(400))).toHaveLength(301);
  });

  it.each([
    ['not consumed', { status: 'APPROVED' }],
    ['other approval', { approvalId: 'ap-2' }],
    ['other payload', { payloadHash: 'sha256:zzz' }],
    ['other target', { targetId: 'bank.y' }],
    ['other version', { expectedVersion: 'v2' }],
  ])('refuses a result that is %s', async (_n, over) => {
    vi.stubGlobal('fetch', reply({ result: { data: approval(over) } }));
    await expect(client().consume(input)).rejects.toMatchObject({ message: expect.stringContaining('does not match') });
  });
});

describe('createIdentityApprovalClient with a service key', () => {
  const keyed = () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
    const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
    const keyring: Keyring = [{ kid: 'svc-ledger.a', svc: 'svc-ledger', use: 's2s', x }];
    const signer = createServiceSigner({ service: 'svc-ledger', kid: 'svc-ledger.a', privateKey: pkcs8, keyring });
    return { signer, verifier: (self: 'svc-identity' | 'svc-ledger') => createServiceVerifier({ self, keyring, bootSecond: 0 }) };
  };
  const send = async (s2s?: { signer: ReturnType<typeof keyed>['signer']; mode: ServiceAuthMode }) => {
    const fetchSpy = reply({ result: { data: approval() } });
    vi.stubGlobal('fetch', fetchSpy);
    await createIdentityApprovalClient({
      service: 'svc-ledger',
      baseUrl: 'http://identity:4001/',
      internalSecret: SECRET,
      fail: (m) => new TestError(m),
      s2s,
    }).consume(input);
    const [target, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    return { url: new URL(target), headers: init.headers as Record<string, string>, body: String(init.body) };
  };
  const judged = (
    s: { url: URL; headers: Record<string, string>; body: string },
    verifier: ReturnType<ReturnType<typeof keyed>['verifier']>,
    mode?: ServiceAuthMode,
    over: Partial<{ method: string; url: string; body: string }> = {},
  ) =>
    verifyServiceRequest(
      { method: over.method ?? 'POST', url: over.url ?? s.url.pathname + s.url.search, headers: s.headers, body: over.body ?? s.body },
      { verifier, legacySecret: SECRET, mode },
    );
  afterEach(() => vi.unstubAllGlobals());

  it('the key signature binds audience, path, body and method: a moved call is refused', async () => {
    const k = keyed();
    const sent = await send({ signer: k.signer, mode: 'keypair' });
    expect(judged(sent, k.verifier('svc-ledger'), 'keypair')).toMatchObject({ service: null });
    expect(judged(sent, k.verifier('svc-identity'), 'keypair', { url: '/trpc/actionApproval.get' })).toMatchObject({ service: null });
    expect(judged(sent, k.verifier('svc-identity'), 'keypair', { body: sent.body.replace('op-1', 'op-2') })).toMatchObject({
      service: null,
    });
    expect(judged(sent, k.verifier('svc-identity'), 'keypair', { method: 'GET' })).toMatchObject({ service: null });
  });
});
