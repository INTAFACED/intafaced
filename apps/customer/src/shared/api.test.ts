import { describe, expect, it, vi } from 'vitest';
import { defineProcedure, NO_INPUT } from '@intafaced/contracts/procedure';
import { sleep } from '@intafaced/contracts/sleep';
import { wireRecord } from './record.testkit';
import { z } from 'zod';
import { createApiClient } from './api';

describe('customer transport boundary', () => {
  it('reads only the three exact card finishes on the bank route', async () => {
    const seen: string[] = [];
    const api = createApiClient({
      fetch: async (url) => {
        seen.push(String(url));
        return new Response(JSON.stringify({ image: null }));
      },
    });
    for (const name of ['dragon', 'tiger', 'wolf', 'other']) await api.rest('/bank/card-art/' + name, z.unknown());
    expect(seen).toEqual([
      '/api/bank/card-art/dragon',
      '/api/bank/card-art/tiger',
      '/api/bank/card-art/wolf',
      '/api/v1/bank/card-art/other',
    ]);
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
  // Catches: "not available right now" over a request that may have been done, because the service was down when it was asked for again (#20448).
  it('what the door says of a second try leaves the first without an answer, and what the service says ends it', async () => {
    const says = {
      lost: [502, { code: 'edge.unanswered', message: 'TEST' }],
      away: [502, { code: 'edge.upstream_unavailable', message: 'TEST', sent: false }],
      unwired: [503, { code: 'edge.upstream_unwired', message: 'TEST', sent: false }],
      often: [429, { code: 'edge.rate_limited', message: 'TEST' }],
      'signed out': [401, { code: 'auth.session_expired', message: 'TEST' }],
      'refused unsent': [503, { intafacedCode: 'trade.daily_loss_unreadable', message: 'TEST', sent: false }],
    } as const;
    const press = async (...answers: (keyof typeof says)[]) => {
      const left = [...answers];
      const api = createApiClient({
        fetch: async () => {
          const [status, body] = says[left.shift()!];
          return new Response(JSON.stringify(body), { status });
        },
      });
      const heard = [];
      for (const _ of answers) {
        const one = await api.scopedRest('people-pay', '/v1/asks', z.unknown(), { method: 'POST', body: { id: 'TEST-1' } });
        heard.push(one.ok ? 'done' : one.reason);
      }
      return heard;
    };
    expect(await press('away', 'unwired', 'often')).toEqual(['error', 'error', 'error']);
    expect(await press('lost', 'away', 'unwired', 'often')).toEqual(['uncertain', 'uncertain', 'uncertain', 'uncertain']);
    expect(await press('lost', 'signed out', 'away')).toEqual(['uncertain', 'unauthorized', 'uncertain']);
    expect(await press('lost', 'refused unsent', 'away')).toEqual(['uncertain', 'error', 'error']);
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
  it('waits longer for the one call that says so, and for no other', async () => {
    vi.useFakeTimers();
    try {
      const api = createApiClient({
        fetch: (_url, init) =>
          new Promise((resolve, reject) => {
            void sleep(20_000).then(() => resolve(new Response('{}')));
            init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
          }),
      });
      const write = { method: 'POST', body: {} } as const;
      const both = Promise.all([
        api.rest('/venue/prepare', z.unknown(), { ...write, timeoutMs: 30_000 }),
        api.rest('/venue/submit', z.unknown(), write),
      ]);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await both).toMatchObject([{ ok: true }, { ok: false, reason: 'uncertain' }]);
    } finally {
      vi.useRealTimers();
    }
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

describe('tRPC GET batching', () => {
  const idQuery = (path: string) => wireRecord('identity', path, 'query', z.object({ tag: z.string() }));
  const idNoInput = (path: string) =>
    defineProcedure({
      name: `identity.${path}`,
      service: 'svc-identity',
      module: 'identity',
      transport: 'trpc',
      kind: 'query',
      path,
      access: { caller: 'public' },
      refusals: {},
      input: NO_INPUT,
      output: z.object({ tag: z.string() }),
      samples: [{ verdict: 'accept', input: undefined }],
    });
  const okItem = (tag: string) => ({ result: { data: { tag } } });
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

  // Catches: concurrent tRPC GET queries to the same service fanning out as N HTTP requests instead of one `?batch=1` call, or misaligning omitted/present inputs.
  it('collapses 5 concurrent GETs to /api/identity/trpc/ into 1 ?batch=1 request and maps each answer back', async () => {
    const seen: Array<{ url: string; method?: string; auth: string | null }> = [];
    const api = createApiClient({
      token: () => 'tok-1',
      fetch: async (url, init) => {
        const raw = String(url);
        seen.push({ url: raw, method: init?.method, auth: new Headers(init?.headers).get('authorization') });
        const parsed = new URL(raw, 'https://app.test');
        expect(parsed.searchParams.get('batch')).toBe('1');
        const inputs = JSON.parse(parsed.searchParams.get('input') ?? '{}') as Record<string, { n?: number }>;
        const procs = parsed.pathname.replace('/api/identity/trpc/', '').split(',');
        return json(procs.map((proc, i) => okItem(`${proc}:${inputs[String(i)]?.n ?? 'none'}`)));
      },
    });
    const results = await Promise.all([
      api.call(idNoInput('identity.me'), undefined),
      api.call(idQuery('devices.list'), { n: 1 }),
      api.call(idQuery('securityLog.list'), { n: 2 }),
      api.call(idNoInput('passkeys.list'), undefined),
      api.call(idQuery('sessions.list'), { n: 4 }),
    ]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'GET', auth: 'Bearer tok-1' });
    expect(seen[0]!.url).toContain('/api/identity/trpc/identity.me,devices.list,securityLog.list,passkeys.list,sessions.list?batch=1');
    expect(results).toEqual([
      { ok: true, data: { tag: 'identity.me:none' } },
      { ok: true, data: { tag: 'devices.list:1' } },
      { ok: true, data: { tag: 'securityLog.list:2' } },
      { ok: true, data: { tag: 'passkeys.list:none' } },
      { ok: true, data: { tag: 'sessions.list:4' } },
    ]);
  });

  // Catches: one failing procedure in a 207 Multi-Status batch poisoning sibling reads or losing its per-item status/code/requestId.
  it('isolates per-item errors when 1 of 5 batched queries fails (207 Multi-Status)', async () => {
    const api = createApiClient({
      token: () => 'tok-1',
      fetch: async () =>
        json(
          [
            okItem('a'),
            okItem('b'),
            {
              error: {
                message: 'Scope denied',
                code: -32003,
                data: { code: 'FORBIDDEN', httpStatus: 403, intafacedCode: 'scope.denied' },
              },
            },
            okItem('d'),
            okItem('e'),
          ],
          207,
          { 'x-request-id': 'req-batch-1' },
        ),
    });
    const results = await Promise.all([
      api.call(idQuery('p.a'), {}),
      api.call(idQuery('p.b'), {}),
      api.call(idQuery('p.c'), {}),
      api.call(idQuery('p.d'), {}),
      api.call(idQuery('p.e'), {}),
    ]);
    expect(results[0]).toEqual({ ok: true, data: { tag: 'a' } });
    expect(results[1]).toEqual({ ok: true, data: { tag: 'b' } });
    expect(results[2]).toMatchObject({
      ok: false,
      reason: 'forbidden',
      code: 'scope.denied',
      message: 'Scope denied',
      status: 403,
      requestId: 'req-batch-1',
    });
    expect(results[3]).toEqual({ ok: true, data: { tag: 'd' } });
    expect(results[4]).toEqual({ ok: true, data: { tag: 'e' } });
  });

  // Catches: one unmounting caller aborting an in-flight shared batch for sibling callers, or failing to abort when every caller leaves.
  it('isolates per-caller AbortSignals and only aborts the shared request when every caller aborts', async () => {
    let release!: (res: Response) => void;
    let sharedSignal: AbortSignal | undefined;
    let calls = 0;
    const api = createApiClient({
      token: () => 'tok-1',
      fetch: (_url, init) => {
        calls += 1;
        sharedSignal = init?.signal ?? undefined;
        return new Promise<Response>((resolve, reject) => {
          release = resolve;
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')), { once: true });
        });
      },
    });
    const c1 = new AbortController();
    const c2 = new AbortController();
    const c3 = new AbortController();
    const p1 = api.call(idQuery('p.one'), {}, { signal: c1.signal });
    const p2 = api.call(idQuery('p.two'), {}, { signal: c2.signal });
    const p3 = api.call(idQuery('p.three'), {}, { signal: c3.signal });
    await Promise.resolve();
    expect(calls).toBe(1);
    c1.abort(new Error('caller 1 left'));
    expect(await p1).toMatchObject({ ok: false, reason: 'aborted' });
    expect(sharedSignal?.aborted).toBe(false);
    release(json([okItem('one'), okItem('two'), okItem('three')]));
    expect(await Promise.all([p2, p3])).toEqual([
      { ok: true, data: { tag: 'two' } },
      { ok: true, data: { tag: 'three' } },
    ]);

    const a1 = new AbortController();
    const a2 = new AbortController();
    const q1 = api.call(idQuery('p.x'), {}, { signal: a1.signal });
    const q2 = api.call(idQuery('p.y'), {}, { signal: a2.signal });
    await Promise.resolve();
    expect(calls).toBe(2);
    a1.abort();
    expect(sharedSignal?.aborted).toBe(false);
    a2.abort();
    expect(sharedSignal?.aborted).toBe(true);
    expect(await Promise.all([q1, q2])).toMatchObject([
      { ok: false, reason: 'aborted' },
      { ok: false, reason: 'aborted' },
    ]);

    // Pre-flush abort omits the aborted caller and sends the lone survivor unbatched.
    const preUrls: string[] = [];
    const preApi = createApiClient({
      token: () => 'tok-1',
      fetch: async (url) => {
        const raw = String(url);
        preUrls.push(raw);
        return json(okItem('survivor'));
      },
    });
    const drop = new AbortController();
    const dropped = preApi.call(idQuery('p.drop'), {}, { signal: drop.signal });
    const kept = preApi.call(idQuery('p.keep'), {});
    drop.abort();
    expect(await dropped).toMatchObject({ ok: false, reason: 'aborted' });
    expect(await kept).toEqual({ ok: true, data: { tag: 'survivor' } });
    expect(preUrls).toHaveLength(1);
    expect(preUrls[0]).not.toContain('batch=1');
  });

  // Catches: two accounts or anonymous and signed-in reads sharing one batch request (cross-account data boundary).
  it('never shares a batch across different auth tokens or anonymous vs authenticated callers', async () => {
    const seen: Array<{ auth: string | null; url: string }> = [];
    let current: string | undefined = 'tok-A';
    const api = createApiClient({
      token: () => current,
      fetch: async (url, init) => {
        const raw = String(url);
        const auth = new Headers(init?.headers).get('authorization');
        seen.push({ auth, url: raw });
        const parsed = new URL(raw, 'https://app.test');
        const procs = parsed.pathname.replace('/api/identity/trpc/', '').split(',');
        if (parsed.searchParams.get('batch') === '1') {
          return json(procs.map((p) => okItem(`${auth ?? 'anon'}:${p}`)));
        }
        return json(okItem(`${auth ?? 'anon'}:${procs[0]}`));
      },
    });
    const a1 = api.call(idQuery('p.a1'), {});
    const a2 = api.call(idQuery('p.a2'), {});
    current = 'tok-B';
    const b1 = api.call(idQuery('p.b1'), {});
    const b2 = api.call(idQuery('p.b2'), {});
    current = undefined;
    const anon1 = api.call(idQuery('p.anon1'), {});
    const anon2 = api.call(idQuery('p.anon2'), {});
    const results = await Promise.all([a1, a2, b1, b2, anon1, anon2]);
    expect(seen).toHaveLength(3);
    expect(seen.map((s) => s.auth)).toEqual(['Bearer tok-A', 'Bearer tok-B', null]);
    expect(results).toEqual([
      { ok: true, data: { tag: 'Bearer tok-A:p.a1' } },
      { ok: true, data: { tag: 'Bearer tok-A:p.a2' } },
      { ok: true, data: { tag: 'Bearer tok-B:p.b1' } },
      { ok: true, data: { tag: 'Bearer tok-B:p.b2' } },
      { ok: true, data: { tag: 'anon:p.anon1' } },
      { ok: true, data: { tag: 'anon:p.anon2' } },
    ]);
  });

  // Catches: oversized batch query strings hitting HTTP 414 URI Too Long instead of splitting under the 6,000-char cap.
  it('splits batches cleanly when URL length exceeds the 6,000-character cap', async () => {
    const seen: string[] = [];
    const api = createApiClient({
      token: () => 'tok-1',
      fetch: async (url) => {
        const raw = String(url);
        seen.push(raw);
        const parsed = new URL(raw, 'https://app.test');
        const procs = parsed.pathname.replace('/api/identity/trpc/', '').split(',');
        return json(parsed.searchParams.get('batch') === '1' ? procs.map((p) => okItem(p)) : okItem(procs[0]!));
      },
    });
    const big = 'x'.repeat(2_200);
    const results = await Promise.all([
      api.call(idQuery('p.1'), { pad: big }),
      api.call(idQuery('p.2'), { pad: big }),
      api.call(idQuery('p.3'), { pad: big }),
      api.call(idQuery('p.4'), { pad: big }),
    ]);
    expect(seen).toHaveLength(2);
    for (const url of seen) {
      expect(url.length).toBeLessThanOrEqual(6_000);
      expect(url).toContain('?batch=1');
    }
    expect(results).toEqual([
      { ok: true, data: { tag: 'p.1' } },
      { ok: true, data: { tag: 'p.2' } },
      { ok: true, data: { tag: 'p.3' } },
      { ok: true, data: { tag: 'p.4' } },
    ]);

    const sizeSeen: number[] = [];
    const many = createApiClient({
      token: () => 'tok-1',
      fetch: async (url) => {
        const parsed = new URL(String(url), 'https://app.test');
        const procs = parsed.pathname.replace('/api/identity/trpc/', '').split(',');
        sizeSeen.push(procs.length);
        return json(parsed.searchParams.get('batch') === '1' ? procs.map((p) => okItem(p)) : okItem(procs[0]!));
      },
    });
    const all18 = await Promise.all(Array.from({ length: 18 }, (_, i) => many.call(idQuery(`p.${i}`), {})));
    expect(sizeSeen).toEqual([16, 2]);
    expect(all18.every((r, i) => r.ok && r.data.tag === `p.${i}`)).toBe(true);
  });

  it('sends a single GET unbatched and never batches POST mutations, non-allowlisted services, or identity auth/webauthn calls', async () => {
    const seen: Array<{ method?: string; url: string }> = [];
    const api = createApiClient({
      token: () => 'tok-1',
      fetch: async (url, init) => {
        const raw = String(url);
        seen.push({ method: init?.method, url: raw });
        if (raw.startsWith('/api/v1/together')) {
          const asks = new URL(raw, 'https://app.test').searchParams.getAll('ask');
          return json({ answers: asks.map((ask) => ({ status: 200, body: okItem(ask) })) });
        }
        return json(okItem(raw));
      },
    });
    const single = await api.call(idQuery('identity.me'), { a: 1 });
    expect(single).toEqual({ ok: true, data: { tag: '/api/identity/trpc/identity.me?input=%7B%22a%22%3A1%7D' } });

    const mut1 = wireRecord('identity', 'profile.update', 'mutation', z.object({ tag: z.string() }));
    const mut2 = wireRecord('identity', 'prefs.update', 'mutation', z.object({ tag: z.string() }));
    await Promise.all([api.call(mut1, { x: 1 }), api.call(mut2, { x: 2 })]);

    const trade1 = wireRecord('trade', 'dailyLoss.get', 'query', z.object({ tag: z.string() }));
    const trade2 = wireRecord('trade', 'coolDown.get', 'query', z.object({ tag: z.string() }));
    const proto1 = wireRecord('protocol', 'chainStatus', 'query', z.object({ tag: z.string() }));
    const proto2 = wireRecord('protocol', 'sessions.list', 'query', z.object({ tag: z.string() }));
    const bank1 = wireRecord('bank', 'accounts.list', 'query', z.object({ tag: z.string() }));
    const bank2 = wireRecord('bank', 'balances.list', 'query', z.object({ tag: z.string() }));
    const agents1 = wireRecord('agents', 'runs.list', 'query', z.object({ tag: z.string() }));
    const agents2 = wireRecord('agents', 'defs.list', 'query', z.object({ tag: z.string() }));
    const tax1 = wireRecord('tax', 'lotBook', 'query', z.object({ tag: z.string() }));
    const tax2 = wireRecord('tax', 'missingBasis', 'query', z.object({ tag: z.string() }));
    const auth1 = wireRecord('identity', 'auth.me', 'query', z.object({ tag: z.string() }));
    const auth2 = wireRecord('identity', 'auth.sessions', 'query', z.object({ tag: z.string() }));
    const webauthn1 = wireRecord('identity', 'webauthn.authOptions', 'query', z.object({ tag: z.string() }));
    const webauthn2 = wireRecord('identity', 'webauthn.credentials', 'query', z.object({ tag: z.string() }));
    await Promise.all([
      api.call(trade1, {}),
      api.call(trade2, {}),
      api.call(proto1, {}),
      api.call(proto2, {}),
      api.call(bank1, {}),
      api.call(bank2, {}),
      api.call(agents1, {}),
      api.call(agents2, {}),
      api.call(tax1, {}),
      api.call(tax2, {}),
      api.call(auth1, {}),
      api.call(auth2, {}),
      api.call(webauthn1, {}),
      api.call(webauthn2, {}),
    ]);
    // trade1 + trade2 coalesce through /api/v1/together (never ?batch=1), while the other 15 calls stay unbatched.
    expect(seen).toHaveLength(16);
    expect(seen.filter((call) => call.url.startsWith('/api/v1/together'))).toHaveLength(1);
    for (const call of seen) expect(call.url).not.toContain('batch=1');

    // Notify is in the allowlist and collapses concurrent GETs into one batch.
    const notifySeen: string[] = [];
    const notifyApi = createApiClient({
      token: () => 'tok-1',
      fetch: async (url) => {
        const raw = String(url);
        notifySeen.push(raw);
        return json([okItem('alerts'), okItem('unread')]);
      },
    });
    const notifyRes = await Promise.all([
      notifyApi.call(wireRecord('notify', 'alerts.list', 'query', z.object({ tag: z.string() })), {}),
      notifyApi.call(wireRecord('notify', 'inbox.unreadCount', 'query', z.object({ tag: z.string() })), {}),
    ]);
    expect(notifySeen).toHaveLength(1);
    expect(notifySeen[0]).toContain('/api/notify/trpc/alerts.list,inbox.unreadCount?batch=1');
    expect(notifyRes).toEqual([
      { ok: true, data: { tag: 'alerts' } },
      { ok: true, data: { tag: 'unread' } },
    ]);
  });

  // Catches: a proxy or misconfigured upstream ignoring ?batch=1 and returning a single 200 tRPC envelope being duplicated across callers with different inputs.
  it('rejects a non-array 200 tRPC envelope for all callers with invalid_response instead of duplicating one payload', async () => {
    const api = createApiClient({
      token: () => 'tok-1',
      fetch: async () => json(okItem('only-first-caller'), 200),
    });
    const proc = idQuery('devices.get');
    const [first, second] = await Promise.all([api.call(proc, { id: 'dev-a' }), api.call(proc, { id: 'dev-b' })]);
    expect(first).toMatchObject({ ok: false, reason: 'invalid_response', status: 200 });
    expect(second).toMatchObject({ ok: false, reason: 'invalid_response', status: 200 });

    // A 2xx array with the wrong length also fails every caller cleanly.
    const mismatched = createApiClient({
      token: () => 'tok-1',
      fetch: async () => json([okItem('only-one')], 200),
    });
    const [m1, m2] = await Promise.all([mismatched.call(proc, { id: 'dev-a' }), mismatched.call(proc, { id: 'dev-b' })]);
    expect(m1).toMatchObject({ ok: false, reason: 'invalid_response', status: 200 });
    expect(m2).toMatchObject({ ok: false, reason: 'invalid_response', status: 200 });
  });

  // Catches: a batched 401 breaking token refresh, a service without batch support failing instead of falling back, or an edge 503 triggering an N-way retry storm.
  it('handles 401 refresh retry, 400/404 non-array solo fallback, and 503 edge refusal without retry amplification', async () => {
    const authSeen: Array<{ auth: string | null; url: string }> = [];
    const refreshing = createApiClient({
      token: () => 'expired',
      onUnauthorized: async () => 'fresh',
      fetch: async (url, init) => {
        const auth = new Headers(init?.headers).get('authorization');
        authSeen.push({ auth, url: String(url) });
        if (auth === 'Bearer fresh') return json([okItem('m1'), okItem('m2')]);
        return json(
          [
            { error: { message: 'expired', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } },
            { error: { message: 'expired', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } },
          ],
          401,
        );
      },
    });
    expect(await Promise.all([refreshing.call(idQuery('p.m1'), {}), refreshing.call(idQuery('p.m2'), {})])).toEqual([
      { ok: true, data: { tag: 'm1' } },
      { ok: true, data: { tag: 'm2' } },
    ]);
    expect(authSeen).toHaveLength(2);
    expect(authSeen.map((s) => s.auth)).toEqual(['Bearer expired', 'Bearer fresh']);

    const fallbackUrls: string[] = [];
    const older = createApiClient({
      token: () => 'tok',
      fetch: async (url) => {
        const raw = String(url);
        fallbackUrls.push(raw);
        if (raw.includes('batch=1')) return json({ error: { message: 'Batching disabled', data: { code: 'BAD_REQUEST' } } }, 400);
        return json(okItem(raw));
      },
    });
    const fellBack = await Promise.all([older.call(idQuery('p.f1'), {}), older.call(idQuery('p.f2'), {})]);
    expect(fellBack.every((r) => r.ok)).toBe(true);
    expect(fallbackUrls).toHaveLength(3);
    expect(fallbackUrls[0]).toContain('batch=1');
    expect(fallbackUrls.slice(1).every((u) => !u.includes('batch=1'))).toBe(true);

    let edgeCalls = 0;
    const edgeDown = createApiClient({
      token: () => 'tok',
      fetch: async () => {
        edgeCalls += 1;
        return json({ code: 'edge.authority_unavailable', message: 'Authority unavailable' }, 503);
      },
    });
    const down = await Promise.all([edgeDown.call(idQuery('p.d1'), {}), edgeDown.call(idQuery('p.d2'), {})]);
    expect(edgeCalls).toBe(1);
    expect(down).toMatchObject([
      { ok: false, reason: 'unreachable', code: 'edge.authority_unavailable', status: 503 },
      { ok: false, reason: 'unreachable', code: 'edge.authority_unavailable', status: 503 },
    ]);
  });
});
