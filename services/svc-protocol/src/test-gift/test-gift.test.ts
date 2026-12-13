import Fastify from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, router, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryTestGiftStore } from './gift.js';
import { registerTestGiftDoor, TEST_GIFT_PATH } from './door.js';
import { createTestGiftRouter } from './router.js';

const EDGE_SECRET = 'a-protocol-test-gift-test-edge-secret-long!';
const INTERNAL_SECRET = 'a-protocol-test-gift-test-internal-secret!!';
const ALICE = '44444444-4444-4444-8444-444444444444';
const BOB = '55555555-5555-4555-8555-555555555555';
const ADDRESS = '0x4444444444444444444444444444444444444444';

function personHeaders(userId: string): Record<string, string> {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['protocol:read'],
    tier: 'full',
    mfa: true,
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
  } as Principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

const report = (over: Record<string, unknown> = {}) => ({
  userId: ALICE,
  address: ADDRESS,
  state: 'sent',
  retrying: false,
  at: '2026-12-13T08:00:00.000Z',
  ...over,
});

function stack(open: boolean) {
  const store = new MemoryTestGiftStore();
  const app = Fastify();
  registerTestGiftDoor(app, { open, secret: INTERNAL_SECRET, store });
  const edgeContext = createEdgeContext({ secret: EDGE_SECRET, internalSecret: INTERNAL_SECRET, serviceName: 'svc-protocol' });
  const ready = app
    .register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: {
        router: router({ testGift: createTestGiftRouter({ store }) }),
        createContext: ({ req }: { req: unknown }) => edgeContext(req as never),
      },
    })
    .then(() => app.ready());
  const send = (body: unknown, caller: string | null = 'local-test-stack') => {
    const raw = JSON.stringify(body);
    return app.inject({
      method: 'POST',
      url: TEST_GIFT_PATH,
      headers: { 'content-type': 'application/json', ...(caller ? serviceAuthHeadersForBody(caller, INTERNAL_SECRET, raw) : {}) },
      payload: raw,
    });
  };
  const read = async (userId: string) => {
    const res = await app.inject({ method: 'GET', url: '/trpc/testGift.status', headers: personHeaders(userId) });
    return { status: res.statusCode, gift: res.json()?.result?.data?.gift };
  };
  return { app, ready, send, read };
}

describe('the beta box reports its TEST gift; the person reads it', () => {
  const s = stack(true);
  beforeAll(() => s.ready);
  afterAll(() => s.app.close());

  // Catches: the Arriving track's stages read from nowhere, or one person reading another's send.
  it('keeps the box’s latest report per person and shows it only to that person', async () => {
    expect(await s.read(ALICE)).toEqual({ status: 200, gift: null });
    expect((await s.send(report({ state: 'queued', at: '2026-12-13T07:59:00.000Z' }))).statusCode).toBe(200);
    expect((await s.send(report())).statusCode).toBe(200);
    expect(await s.read(ALICE)).toEqual({ status: 200, gift: { state: 'sent', retrying: false, at: '2026-12-13T08:00:00.000Z' } });
    expect(await s.read(BOB)).toEqual({ status: 200, gift: null });
  });

  // Catches: a late, older report (a retried request) walking the track back.
  it('ignores a report older than the one it holds', async () => {
    await s.send(report({ state: 'accepted', at: '2026-12-13T08:05:00.000Z' }));
    const late = await s.send(report({ state: 'sent', at: '2026-12-13T08:01:00.000Z' }));
    expect(late.json()).toEqual({ ok: true, state: 'accepted', at: '2026-12-13T08:05:00.000Z' });
    expect((await s.read(ALICE)).gift.state).toBe('accepted');
  });

  // Catches: anyone but the test stack's tooling writing what a person's track shows.
  it('refuses no credentials, another service, and a report missing its parts', async () => {
    expect((await s.send(report(), null)).statusCode).toBe(401);
    const other = await s.send(report(), 'svc-trade');
    expect(other.statusCode).toBe(403);
    expect(other.json().code).toBe('protocol.test_gift_forbidden');
    const bad = await s.send(report({ state: 'landed' }));
    expect(bad.statusCode).toBe(400);
    expect((await s.send(report({ address: '0x12' }))).statusCode).toBe(400);
    expect((await s.send(report({ userId: 'not-a-uuid' }))).statusCode).toBe(400);
  });

  // Catches: the report door left open on a live stack, where anyone holding the internal secret could write what a
  // person's track shows; nothing else checks the stack before the caller.
  it('answers 404 on a stack that sends no TEST gift', async () => {
    const closed = stack(false);
    await closed.ready;
    const res = await closed.send(report());
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('protocol.test_gift_closed');
    await closed.app.close();
  });
});
