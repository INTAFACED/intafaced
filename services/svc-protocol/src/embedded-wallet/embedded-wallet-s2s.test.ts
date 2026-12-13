import Fastify from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest';
import { getAddress } from 'viem';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, router, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { MemoryEmbeddedWalletStore, type EmbeddedProviderOutcomeLine } from './embedded.js';
import { MemoryPaidSignatureStore, monthOf, type PaidSignatureStore } from './paid-signatures.js';
import { createEmbeddedWalletRouter } from './router.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const EDGE_SECRET = 'a-protocol-embedded-s2s-test-edge-secret-long';
const INTERNAL_SECRET = 'a-protocol-embedded-s2s-test-internal-secret!';
const ALICE = '44444444-4444-4444-8444-444444444444';
const ADDRESS = getAddress('0x4444444444444444444444444444444444444444');
const NOW = new Date('2026-11-29T12:00:00.000Z');

function personHeaders(userId = ALICE): Record<string, string> {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['protocol:read'],
    tier: 'full',
    mfa: true,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal);
  return {
    'content-type': 'application/json',
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

describe('embeddedWallet.spend and embeddedWallet.outcome are service-only (#12384)', () => {
  const store = new MemoryEmbeddedWalletStore();
  let paid = new MemoryPaidSignatureStore();
  let outcomes: EmbeddedProviderOutcomeLine[] = [];
  const edgeContext = createEdgeContext({
    secret: EDGE_SECRET,
    internalSecret: INTERNAL_SECRET,
    serviceName: 'svc-protocol',
  });
  const app = Fastify();

  beforeAll(async () => {
    await store.insert({
      userId: ALICE,
      idempotencyKey: embeddedWalletKey(ALICE),
      provider: 'turnkey',
      providerWalletId: 'sub-org/wallet',
      address: ADDRESS,
      test: false,
      createdAt: NOW,
    });
    const root = router({
      embeddedWallet: createEmbeddedWalletRouter({
        store,
        setting: () => ({ kind: 'unset' }),
        paid: {
          take: (...args: Parameters<PaidSignatureStore['take']>) => paid.take(...args),
          count: (month) => paid.count(month),
        },
        paidCeiling: () => 400,
        outcomes: (line) => outcomes.push(line),
        now: () => NOW,
      }),
    });
    await app.register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: { router: root, createContext: ({ req }: { req: unknown }) => edgeContext(req as never) },
    });
    await app.ready();
  });

  beforeEach(() => {
    paid = new MemoryPaidSignatureStore();
    outcomes = [];
  });

  afterAll(() => app.close());

  it('refuses a signed-in person calling embeddedWallet.spend and spends no paid signature', async () => {
    const payload = JSON.stringify({ userId: ALICE, address: ADDRESS, actionKey: 'forged:1' });
    const res = await app.inject({
      method: 'POST',
      url: '/trpc/embeddedWallet.spend',
      headers: personHeaders(),
      payload,
    });
    expect(res.statusCode, res.body).toBe(401);
    expect(await paid.count(monthOf(NOW))).toBe(0);
  });

  it('refuses a signed-in person calling embeddedWallet.outcome and records no outcome', async () => {
    const payload = JSON.stringify({ userId: ALICE, outcome: 'quota', status: 429 });
    const res = await app.inject({
      method: 'POST',
      url: '/trpc/embeddedWallet.outcome',
      headers: personHeaders(),
      payload,
    });
    expect(res.statusCode, res.body).toBe(401);
    expect(outcomes).toEqual([]);
  });

  it('refuses an unlisted authenticated service (svc-bank) calling spend or outcome', async () => {
    const spendBody = JSON.stringify({ userId: ALICE, address: ADDRESS, actionKey: 'bank:1' });
    const spendRes = await app.inject({
      method: 'POST',
      url: '/trpc/embeddedWallet.spend',
      headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-bank', INTERNAL_SECRET, spendBody) },
      payload: spendBody,
    });
    expect(spendRes.statusCode, spendRes.body).toBe(403);
    expect(await paid.count(monthOf(NOW))).toBe(0);

    const outcomeBody = JSON.stringify({ userId: ALICE, outcome: 'quota', status: 429 });
    const outcomeRes = await app.inject({
      method: 'POST',
      url: '/trpc/embeddedWallet.outcome',
      headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-bank', INTERNAL_SECRET, outcomeBody) },
      payload: outcomeBody,
    });
    expect(outcomeRes.statusCode, outcomeRes.body).toBe(403);
    expect(outcomes).toEqual([]);
  });

  it('admits svc-trade with valid service authentication for spend and outcome', async () => {
    const spendBody = JSON.stringify({ userId: ALICE, address: ADDRESS, actionKey: 'trade:1' });
    const spendRes = await app.inject({
      method: 'POST',
      url: '/trpc/embeddedWallet.spend',
      headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', INTERNAL_SECRET, spendBody) },
      payload: spendBody,
    });
    expect(spendRes.statusCode, spendRes.body).toBe(200);
    expect(spendRes.json()).toEqual({ result: { data: { counted: true } } });
    expect(await paid.count(monthOf(NOW))).toBe(1);

    const outcomeBody = JSON.stringify({ userId: ALICE, outcome: 'quota', status: 429 });
    const outcomeRes = await app.inject({
      method: 'POST',
      url: '/trpc/embeddedWallet.outcome',
      headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', INTERNAL_SECRET, outcomeBody) },
      payload: outcomeBody,
    });
    expect(outcomeRes.statusCode, outcomeRes.body).toBe(200);
    expect(outcomeRes.json()).toEqual({ result: { data: { recorded: true } } });
    expect(outcomes).toHaveLength(1);
  });
});
