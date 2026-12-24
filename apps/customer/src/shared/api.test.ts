import { describe, expect, it } from 'vitest';
import { wireRecord } from './record.testkit';
import { z } from 'zod';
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
  // Catches: a transfer asked for again while a new version starts, called "not sent" although the first one may have gone
  // through, so its screen makes a new one (#17295). Each answer by itself is right.
  it('a write that went nowhere says so, but not once the same write is without an answer', async () => {
    const answers = ['not sent', 'lost', 'not sent', 'done', 'not sent'];
    const api = createApiClient({
      fetch: async () => {
        const next = answers.shift();
        if (next === 'lost') throw new Error('TEST: the app gave up on it');
        return next === 'done'
          ? new Response('{}')
          : new Response(JSON.stringify({ code: 'edge.not_sent', message: 'TEST', sent: false }), { status: 503 });
      },
    });
    const press = async () => {
      const result = await api.rest('/spaces/transfer', z.unknown(), { method: 'POST', body: { id: 'TEST-1', amount: '5' } });
      return result.ok ? 'done' : [result.reason, result.messageCopy?.key];
    };
    expect(await press()).toEqual(['error', 'notSent']);
    expect(await press()).toEqual(['uncertain', 'connectionUncertain']);
    expect(await press()).toEqual(['uncertain', 'gatewayUncertain']);
    expect(await press()).toBe('done');
    expect(await press()).toEqual(['error', 'notSent']);
  });
  // Catches: somebody new on the beta is shown "Create with a passkey" because an answer stopped halfway counted as an answer.
  it.each([
    ['the time runs out', undefined, 'unreachable'],
    ['the connection breaks', new TypeError('TEST: network error'), 'unreachable'],
    ['the answer is no JSON', null, 'invalid_response'],
  ])('an answer that stops halfway: %s', async (_why, broken, reason) => {
    const body = (signal: AbortSignal) =>
      new ReadableStream({
        start(stream) {
          stream.enqueue(new TextEncoder().encode('{"result":'));
          if (broken === null) stream.close();
          else if (broken) stream.error(broken);
          else signal.addEventListener('abort', () => stream.error(signal.reason));
        },
      });
    const api = createApiClient({ timeoutMs: 20, fetch: async (_url, init) => new Response(body(init!.signal!)) });
    expect(await api.rest('/orders', z.unknown())).toMatchObject({ ok: false, reason });
    expect(await api.rest('/orders', z.unknown(), { method: 'POST', body: {} })).toMatchObject({ ok: false, reason: 'uncertain' });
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
});

describe('a call with its own bearer', () => {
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
