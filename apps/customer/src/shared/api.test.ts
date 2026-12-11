import { describe, expect, it } from 'vitest';
import { wireRecord } from './record.testkit';
import { z } from 'zod';
import { createApiClient } from './api';

describe('customer transport boundary', () => {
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
