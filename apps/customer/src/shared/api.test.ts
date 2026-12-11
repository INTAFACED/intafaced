import { describe, expect, it } from 'vitest';
import { wireRecord } from './record.testkit';
import { z } from 'zod';
import { defineProcedure, NO_INPUT } from '@intafaced/contracts/procedure';
import { createApiClient } from './api';

describe('customer transport boundary', () => {
  it('sends no JSON content type on a body-less DELETE, so the trade service accepts a cancel', async () => {
    const seen: Array<{ method?: string; headers: Record<string, string>; body?: unknown }> = [];
    const api = createApiClient({
      fetch: async (_url, init) => {
        seen.push({ method: init?.method, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
        return new Response(JSON.stringify({ id: 'o1' }));
      },
    });
    await api.rest('/orders/o1', z.unknown(), { method: 'DELETE' });
    await api.rest('/orders', z.unknown(), { method: 'POST', body: { symbol: 'BTC/USDT' } });
    expect(seen[0]).toMatchObject({ method: 'DELETE', body: undefined });
    expect(seen[0]!.headers['content-type']).toBeUndefined();
    expect(seen[1]!.headers['content-type']).toBe('application/json');
  });
  it('reads a 5xx on a write as "may have been sent", unless the service says it sent nothing (#13001)', async () => {
    const answer = (body: Record<string, unknown>) =>
      createApiClient({ fetch: async () => new Response(JSON.stringify(body), { status: 503 }) }).rest('/venue/submit', z.unknown(), {
        method: 'POST',
        body: {},
      });
    expect(await answer({ message: 'TEST limit unreadable', intafacedCode: 'trade.daily_loss_unreadable', sent: false })).toMatchObject({
      ok: false,
      reason: 'error',
      code: 'trade.daily_loss_unreadable',
      message: 'TEST limit unreadable',
      status: 503,
    });
    expect(await answer({ message: 'TEST no answer', intafacedCode: 'trade.venue.venue_down' })).toMatchObject({
      ok: false,
      reason: 'uncertain',
    });
  });
  it("reads a busy venue's own wait on its 503, whatever the code (#13613)", async () => {
    const answer = (body: Record<string, unknown>) =>
      createApiClient({ fetch: async () => new Response(JSON.stringify(body), { status: 503 }) }).rest('/venue/preview', z.unknown(), {
        method: 'POST',
        body: {},
      });
    const busy = {
      code: 'ExchangeNotAvailable',
      message: "TEST info userFees not sent: the venue's rate limit holds reads for 8 s more",
      intafacedCode: 'trade.venue.venue_down',
    };
    expect(await answer({ ...busy, retryAfterSeconds: 8 })).toMatchObject({
      ok: false,
      code: 'trade.venue.venue_down',
      status: 503,
      retryAfterSeconds: 8,
    });
    for (const bad of [undefined, 0, 2.5, '8'])
      expect(await answer({ ...busy, retryAfterSeconds: bad })).not.toHaveProperty('retryAfterSeconds');
  });
  it('preserves the domain cause code from the production tRPC formatter', async () => {
    const api = createApiClient({
      fetch: async () =>
        new Response(
          JSON.stringify({
            error: {
              message: 'NOTIFY_VERIFY_TTL_MINUTES is unset. Blank refuses.',
              data: { code: 'PRECONDITION_FAILED', cause: { code: 'notify.verify_ttl_unset' } },
            },
          }),
          { status: 412 },
        ),
    });
    expect(await api.call(wireRecord('notify', 'notify.registerTarget', 'mutation', z.unknown()), {})).toMatchObject({
      ok: false,
      status: 412,
      code: 'notify.verify_ttl_unset',
      message: 'NOTIFY_VERIFY_TTL_MINUTES is unset. Blank refuses.',
    });
  });
  it('keeps explicit authentication codes ahead of generic or nested cause codes', async () => {
    const api = createApiClient({
      fetch: async () =>
        new Response(
          JSON.stringify({
            error: {
              message: 'Original explanation',
              data: { intafacedCode: 'denied.kyc_required', code: 'FORBIDDEN', cause: { code: 'other.domain' } },
            },
          }),
          { status: 403 },
        ),
    });
    expect(await api.call(wireRecord('bank', 'read', 'query', z.unknown()), {})).toMatchObject({ ok: false, code: 'denied.kyc_required' });
  });
});

describe('a call with its own bearer', () => {
  const unauthorized = () => new Response(JSON.stringify({ error: { message: 'no', data: { code: 'UNAUTHORIZED' } } }), { status: 401 });
  it('does not end the session when its own token is refused', async () => {
    const ended: Array<string | undefined> = [];
    const api = createApiClient({ token: () => 'session-token', onUnauthorized: (t) => ended.push(t), fetch: async () => unauthorized() });
    expect(await api.call(wireRecord('pay', 'settlement.payout', 'mutation', z.unknown()), {}, { bearer: 'confirm-token' })).toMatchObject({
      ok: false,
      reason: 'unauthorized',
    });
    expect(ended).toEqual([]);
    await api.call(wireRecord('pay', 'settlement.payout', 'mutation', z.unknown()), {});
    expect(ended).toEqual(['session-token']);
  });
  it('keeps the session when the edge cannot reach identity (503 is retryable, only 401 signs out)', async () => {
    const ended: Array<string | undefined> = [];
    const api = createApiClient({
      token: () => 'session-token',
      onUnauthorized: (t) => ended.push(t),
      fetch: async () =>
        new Response(JSON.stringify({ code: 'edge.authority_unavailable' }), { status: 503, headers: { 'retry-after': '1' } }),
    });
    expect(await api.call(wireRecord('identity', 'identity.me', 'query', z.unknown()), {})).toMatchObject({
      ok: false,
      code: 'edge.authority_unavailable',
    });
    expect(ended).toEqual([]);
  });
});

describe("a record's own accept checks", () => {
  const SAVED = defineProcedure({
    name: 'plant.saved',
    service: 'svc-tax',
    module: 'tax',
    transport: 'trpc',
    kind: 'query',
    path: 'plantSaved',
    access: { caller: 'public' },
    refusals: {},
    input: NO_INPUT,
    output: z.object({ saved: z.boolean() }),
    accept: {
      'plant.saved_true': { says: 'the reply says saved', holds: (reply) => z.object({ saved: z.literal(true) }).safeParse(reply).success },
    },
    samples: [{ verdict: 'accept' }],
  });
  const answering = (saved: boolean) =>
    createApiClient({ fetch: async () => new Response(JSON.stringify({ result: { data: { saved } } })) });

  it('run in api.call: a reply one refuses reads as unverified, never as data', async () => {
    expect(await answering(true).call(SAVED, undefined)).toEqual({ ok: true, data: { saved: true } });
    expect(await answering(false).call(SAVED, undefined)).toMatchObject({ ok: false, reason: 'invalid_response' });
  });
});


describe('a read refused on a token the session has since replaced', () => {
  const refused = () => new Response(JSON.stringify({ error: { message: 'no', data: { code: 'UNAUTHORIZED' } } }), { status: 401 });
  const answered = () => new Response(JSON.stringify({ result: { data: { free: '5' } } }));
  function client(live: Set<string>, successor: string | undefined) {
    const seen: Array<string | undefined> = [];
    const ended: Array<string | undefined> = [];
    const api = createApiClient({
      token: () => 'old-token',
      onUnauthorized: async (t) => {
        ended.push(t);
        return successor;
      },
      fetch: async (_url, init) => {
        const bearer = ((init?.headers ?? {}) as Record<string, string>).authorization;
        seen.push(bearer);
        return live.has(bearer ?? '') ? answered() : refused();
      },
    });
    return { api, seen, ended };
  }
  const read = wireRecord('trade', 'futures.balances', 'query', z.object({ free: z.string() }));
  const write = wireRecord('trade', 'futures.order', 'mutation', z.unknown());

  it('is sent once more on the token that replaced it, and that answer is the read’s', async () => {
    const { api, seen, ended } = client(new Set(['Bearer new-token']), 'new-token');
    expect(await api.call(read, {})).toEqual({ ok: true, data: { free: '5' } });
    expect(seen).toEqual(['Bearer old-token', 'Bearer new-token']);
    expect(ended).toEqual(['old-token']);
  });
  it('stays refused when the session gives no other token (signed out), or the same one', async () => {
    for (const successor of [undefined, 'old-token']) {
      const { api, seen } = client(new Set(), successor);
      expect(await api.call(read, {})).toMatchObject({ ok: false, reason: 'unauthorized' });
      expect(seen).toEqual(['Bearer old-token']);
    }
  });
  it('is sent again only once: a refused replacement is the answer', async () => {
    const { api, seen, ended } = client(new Set(), 'new-token');
    expect(await api.call(read, {})).toMatchObject({ ok: false, reason: 'unauthorized' });
    expect(seen).toEqual(['Bearer old-token', 'Bearer new-token']);
    expect(ended).toEqual(['old-token', 'new-token']);
  });
  it('never sends a write again, and never a call on its own bearer', async () => {
    const { api, seen } = client(new Set(['Bearer new-token']), 'new-token');
    expect(await api.call(write, {})).toMatchObject({ ok: false, reason: 'unauthorized' });
    expect(await api.call(read, {}, { bearer: 'confirm-token' })).toMatchObject({ ok: false, reason: 'unauthorized' });
    expect(seen).toEqual(['Bearer old-token', 'Bearer confirm-token']);
  });
});
