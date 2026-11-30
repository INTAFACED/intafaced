import { serviceAuthHeaders, serviceAuthHeadersForBody } from '@intafaced/contracts';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { TEST_AGE_PATH, type TestAgeSubject } from '@intafaced/service-kit';
import { describe, expect, it } from 'vitest';
import { createSupportHttpApp } from './http-app.js';
import { createSupportRouter } from './router.js';
import { SupportService } from './support-service.js';
import { createTicketKbLoopObserver } from './ticket-kb-loop-observation.js';

const SECRET = 'test-age-door-support-secret-32ch';
const AGE = { subject: 'guest_link', id: '00000000-0000-4000-8000-000000000007', ms: 1_801_000 };
const EXPIRED = '2026-11-30T09:59:59.000Z';

/** svc-support's app as index.ts builds it (createSupportHttpApp), with the door mounted. */
async function app(open: boolean) {
  const calls: Array<[string, number]> = [];
  const guestLink: TestAgeSubject = async (id, ms) => {
    calls.push([id, ms]);
    return id === AGE.id ? { status: 'sent', linkExpiresAt: EXPIRED } : null;
  };
  const loop = createTicketKbLoopObserver();
  const instance = await createSupportHttpApp({
    router: createSupportRouter(new SupportService(), loop),
    edgeContext: createEdgeContext({ secret: 'a-support-test-age-fixture-edge-secret', serviceName: 'svc-support' }),
    serviceName: 'svc-support',
    identitySecret: SECRET,
    loop,
    testAge: { open, internalSecret: SECRET, subjects: { guest_link: guestLink } },
  });
  const call = (body: unknown, headers?: Record<string, string>) => {
    const payload = JSON.stringify(body);
    return instance.inject({
      method: 'POST',
      url: TEST_AGE_PATH,
      headers: { 'content-type': 'application/json', ...(headers ?? serviceAuthHeadersForBody('local-test-stack', SECRET, payload)) },
      payload,
    });
  };
  return { call, calls, close: () => instance.close() };
}

describe("svc-support's TEST age door", () => {
  it('closed (not a TEST stack): a signed call is refused by name and ages nothing', async () => {
    const { call, calls, close } = await app(false);
    const answer = await call(AGE);
    expect(answer.statusCode).toBe(403);
    expect(answer.json()).toMatchObject({ error: 'test_age.door_closed' });
    expect(calls).toEqual([]);
    await close();
  });

  it('open: ages the named guest request once; unsigned, edited after signing, v1-signed or signed as svc-edge, ages nothing', async () => {
    const { call, calls, close } = await app(true);
    expect((await call(AGE, {})).statusCode).toBe(401);
    const edited = serviceAuthHeadersForBody('local-test-stack', SECRET, JSON.stringify({ ...AGE, ms: 1 }));
    expect((await call(AGE, edited)).statusCode).toBe(401);
    expect((await call(AGE, serviceAuthHeaders('local-test-stack', SECRET))).statusCode).toBe(401);
    const edge = serviceAuthHeadersForBody('svc-edge', SECRET, JSON.stringify(AGE));
    expect((await call(AGE, edge)).json()).toMatchObject({ error: 'test_age.unauthenticated' });
    expect(calls).toEqual([]);
    const answer = await call(AGE);
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toEqual({ ok: true, subject: 'guest_link', id: AGE.id, agedMs: AGE.ms, status: 'sent', linkExpiresAt: EXPIRED });
    expect(calls).toEqual([[AGE.id, AGE.ms]]);
    const other = '00000000-0000-4000-8000-000000000008';
    expect((await call({ ...AGE, id: other })).json()).toMatchObject({ error: 'test_age.not_found' });
    expect((await call({ ...AGE, subject: 'reward' })).json()).toMatchObject({ error: 'test_age.invalid' });
    await close();
  });

  it('without the door deps, as every older caller builds the app, the route is not mounted', async () => {
    const plain = await createSupportHttpApp({
      router: createSupportRouter(new SupportService(), createTicketKbLoopObserver()),
      edgeContext: createEdgeContext({ secret: 'a-support-test-age-fixture-edge-secret', serviceName: 'svc-support' }),
      serviceName: 'svc-support',
      identitySecret: SECRET,
      loop: createTicketKbLoopObserver(),
    });
    expect((await plain.inject({ method: 'POST', url: TEST_AGE_PATH, payload: {} })).statusCode).toBe(404);
    expect((await plain.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    await plain.close();
  });
});
