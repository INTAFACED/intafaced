import { describe, expect, it } from 'vitest';
import { wireRecord } from './record.testkit';
import { z } from 'zod';
import { defineProcedure, NO_INPUT } from '@intafaced/contracts/procedure';
import { callAs, createApiClient, setScopedBearer } from './api';
import { savePreferences } from './preferences';

describe('customer transport boundary', () => {
  it('refuses a monetary JSON number instead of rendering a successful balance', async () => {
    const api = createApiClient({ fetch: async () => new Response(JSON.stringify({ result: { data: { available: 0.1 } } })) });
    const result = await api.call(wireRecord('bank', 'overview', 'query', z.object({ available: z.string() })), {});
    expect(result).toMatchObject({ ok: false, reason: 'invalid_response' });
  });
  it('preserves the service explanation when a REST refusal carries a string error', async () => {
    const api = createApiClient({
      fetch: async () =>
        new Response(JSON.stringify({ error: 'Forbidden', message: 'Verification tier full is required.' }), { status: 403 }),
    });
    const result = await api.rest('/account/balance', z.unknown());
    expect(result).toMatchObject({ ok: false, message: 'Verification tier full is required.' });
  });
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
  it('reports an unreadable gateway failure as a connection problem', async () => {
    const api = createApiClient({ fetch: async () => new Response('', { status: 503 }) });
    expect(await api.rest('/markets', z.unknown())).toMatchObject({ ok: false, reason: 'unreachable' });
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
  it('carries the account state of a frozen or closed sign-in, and nothing unknown', async () => {
    const answer = (data: Record<string, unknown>) =>
      createApiClient({
        fetch: async () => new Response(JSON.stringify({ error: { message: 'You do not have access to this.', data } }), { status: 403 }),
      });
    const closed = await answer({ intafacedCode: 'auth.account_frozen', accountState: 'closed' }).call(
      wireRecord('identity', 'auth.login', 'mutation', z.unknown()),
      {},
    );
    expect(closed).toMatchObject({ ok: false, code: 'auth.account_frozen', accountState: 'closed' });
    const odd = await answer({ intafacedCode: 'auth.account_frozen', accountState: 'active' }).call(
      wireRecord('identity', 'auth.login', 'mutation', z.unknown()),
      {},
    );
    expect(odd).toMatchObject({ ok: false, code: 'auth.account_frozen' });
    expect(odd).not.toHaveProperty('accountState');
    const other = await answer({ intafacedCode: 'auth.invalid_credentials', accountState: 'closed' }).call(
      wireRecord('identity', 'auth.login', 'mutation', z.unknown()),
      {},
    );
    expect(other).not.toHaveProperty('accountState');
  });
  it('reads the specific reason from a market route refusal instead of its broad class', async () => {
    // Observed from the public ticker of a listed market that has no live book: the class sits in `code`, the reason beside it.
    const api = createApiClient({
      fetch: async () =>
        new Response(
          JSON.stringify({ code: 'ExchangeError', message: 'matching holds no book for a market', intafacedCode: 'trade.no_book' }),
          { status: 404 },
        ),
    });
    expect(await api.rest('/ticker/ETH%2FUSDT', z.unknown())).toMatchObject({ ok: false, status: 404, code: 'trade.no_book' });
  });
  it('still falls back to the broad class when a market route sends no specific reason', async () => {
    const api = createApiClient({
      fetch: async () => new Response(JSON.stringify({ code: 'ExchangeError', message: 'x' }), { status: 400 }),
    });
    expect(await api.rest('/ticker/ETH%2FUSDT', z.unknown())).toMatchObject({ ok: false, code: 'ExchangeError' });
  });
  it('refuses to dispatch a write after its account context has changed', async () => {
    const sent: string[] = [];
    const api = createApiClient({
      canWrite: () => false,
      fetch: async (url) => {
        sent.push(String(url));
        return new Response(JSON.stringify({ id: 'order-reference' }));
      },
    });
    const result = await api.rest('/orders', z.object({ id: z.string() }), { method: 'POST', body: {} });
    expect(result).toMatchObject({ ok: false, reason: 'aborted' });
    expect(sent).toHaveLength(0);
  });
  it('keeps a dispatched write uncertain when its caller aborts the wait', async () => {
    const controller = new AbortController();
    const api = createApiClient({
      fetch: async () => {
        controller.abort();
        throw new DOMException('Wait stopped', 'AbortError');
      },
    });
    const result = await api.rest('/orders', z.unknown(), { method: 'POST', body: {}, signal: controller.signal });
    expect(result).toMatchObject({ ok: false, reason: 'uncertain' });
  });
  it('localizes authored transport explanations while preserving the service explanation and exact payload', async () => {
    savePreferences({ language: 'es' });
    try {
      const bodies: string[] = [];
      const offline = createApiClient({
        fetch: async (_url, options) => {
          bodies.push(String(options?.body));
          return new Response('', { status: 503 });
        },
      });
      const result = await offline.rest('/orders', z.unknown(), { method: 'POST', body: { quantity: '0.000000000000000001' } });
      expect(result).toMatchObject({
        ok: false,
        reason: 'uncertain',
        message: 'La pasarela no confirmó el resultado. Comprueba la solicitud original antes de volver a intentarlo.',
      });
      expect(bodies).toEqual(['{"quantity":"0.000000000000000001"}']);
      const refused = createApiClient({
        fetch: async () => new Response(JSON.stringify({ message: 'Opaque service explanation', code: 'order.original' }), { status: 403 }),
      });
      expect(await refused.rest('/orders', z.unknown())).toMatchObject({
        ok: false,
        message: 'Opaque service explanation',
        code: 'order.original',
      });
    } finally {
      savePreferences({ language: 'en' });
    }
  });
});

describe('a call with its own bearer', () => {
  const unauthorized = () => new Response(JSON.stringify({ error: { message: 'no', data: { code: 'UNAUTHORIZED' } } }), { status: 401 });
  it('sends that token for that call only and leaves the session token for every other call', async () => {
    const seen: Array<string | undefined> = [];
    const api = createApiClient({
      token: () => 'session-token',
      fetch: async (_url, init) => {
        seen.push((init?.headers as Record<string, string>).authorization);
        return new Response(JSON.stringify({ result: { data: {} } }));
      },
    });
    await api.call(wireRecord('pay', 'payment.refund', 'mutation', z.unknown()), {}, { bearer: 'confirm-token' });
    await api.call(wireRecord('pay', 'payment.refund', 'mutation', z.unknown()), {});
    await api.call(wireRecord('pay', 'payment.get', 'query', z.unknown()), {});
    expect(seen).toEqual(['Bearer confirm-token', 'Bearer session-token', 'Bearer session-token']);
  });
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
  it('keeps the session only for the codes a call names as its own answer (a wrong code); any other 401 ends it', async () => {
    const ended: Array<string | undefined> = [];
    const withCode = (code?: string) =>
      new Response(JSON.stringify({ error: { message: 'no', data: { code: 'UNAUTHORIZED', ...(code ? { cause: { code } } : {}) } } }), {
        status: 401,
      });
    let next = withCode('auth.mfa_invalid');
    const api = createApiClient({ token: () => 'session-token', onUnauthorized: (t) => ended.push(t), fetch: async () => next.clone() });
    const own = { keepSessionFor: ['auth.mfa_invalid', 'auth.webauthn_invalid'] };
    await api.call(wireRecord('identity', 'auth.stepUpPay', 'mutation', z.unknown()), {}, own);
    expect(ended).toEqual([]);
    // the session really ended: a 401 with another code, or none, signs out as usual
    next = withCode('auth.session_invalid');
    await api.call(wireRecord('identity', 'auth.stepUpPay', 'mutation', z.unknown()), {}, own);
    next = withCode();
    await api.call(wireRecord('identity', 'auth.stepUpPay', 'mutation', z.unknown()), {}, own);
    expect(ended).toEqual(['session-token', 'session-token']);
  });
  it('asks the registered resolver for a mutation, by procedure, and for nothing else', async () => {
    const seen: Array<string | undefined> = [];
    const api = createApiClient({
      token: () => 'session-token',
      fetch: async (_url, init) => {
        seen.push((init?.headers as Record<string, string>).authorization);
        return new Response(JSON.stringify({ result: { data: {} } }));
      },
    });
    setScopedBearer((module, procedure) => (module === 'pay' && procedure === 'payment.refund' ? 'confirm-token' : undefined));
    try {
      await api.call(wireRecord('pay', 'payment.refund', 'mutation', z.unknown()), {});
      await api.call(wireRecord('pay', 'payment.capture', 'mutation', z.unknown()), {});
      await api.call(wireRecord('identity', 'payment.refund', 'mutation', z.unknown()), {});
      await api.call(wireRecord('pay', 'payment.refund', 'query', z.unknown()), {});
    } finally {
      setScopedBearer(null);
    }
    expect(seen).toEqual(['Bearer confirm-token', 'Bearer session-token', 'Bearer session-token', 'Bearer session-token']);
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

describe("callAs: a call by its record, read through the caller's own stricter schema", () => {
  const COUNT = defineProcedure({
    name: 'plant.count',
    service: 'svc-tax',
    module: 'tax',
    transport: 'trpc',
    kind: 'query',
    path: 'plantCount',
    access: { caller: 'public' },
    refusals: {},
    input: NO_INPUT,
    output: z.object({ n: z.number() }),
    samples: [{ verdict: 'accept' }],
  });
  const answering = (n: number) => createApiClient({ fetch: async () => new Response(JSON.stringify({ result: { data: { n } } })) });
  const positive = z.object({ n: z.number().positive() });

  it("an answer the record and the caller's schema both accept is the data", async () => {
    expect(await callAs(answering(2), COUNT, undefined, positive)).toEqual({ ok: true, data: { n: 2 } });
  });
  it("an answer the record accepts but the caller's schema refuses reads as unverified, never as data", async () => {
    expect(await callAs(answering(0), COUNT, undefined, positive)).toMatchObject({ ok: false, reason: 'invalid_response' });
  });
  it('a refusal is passed on as it came', async () => {
    const api = createApiClient({ fetch: async () => new Response('', { status: 503 }) });
    expect(await callAs(api, COUNT, undefined, positive)).toMatchObject({ ok: false, reason: 'unreachable' });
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
