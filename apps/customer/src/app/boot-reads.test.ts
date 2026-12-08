// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { BANK_BUSINESS_LIST } from '@intafaced/contracts/bank-business-procedures';
import { EARLY_REFRESH_GLOBAL, PRIMED_GLOBAL, REFRESH_LOCK, deskReadsScript, deskReadsWorker } from './boot';
import { BOOT_READS_GLOBAL, resetOpeningReadsForTest, primeOpeningReads } from './early-reads';
import { createApiClient, PRIMED_GLOBAL as API_PRIMED_GLOBAL } from '../shared/api';
import { venueApi } from '../features/trade/venue-api';
import {
  EARLY_REFRESH_GLOBAL as SESSION_EARLY_REFRESH_GLOBAL,
  REFRESH_LOCK as SESSION_REFRESH_LOCK,
  createSessionRefresher,
} from '../features/session/session-restore';

const SESSION = { accessToken: 'boot-token', expiresAt: '2026-12-08T10:00:00.000Z', userId: '0b7e2f9a-3c1d-4e5f-8a9b-1c2d3e4f5a6b' };
const LISTING = { venueId: 'v', asOf: '2026-12-08T00:00:00.000Z', value: [{ symbol: 'ETH-PERP', kind: 'perpetual' }] };

type Sent = { url: string; method: string; authorization?: string };

/** The network the worker meets: the refresh answers with a session, the venue's list with one perpetual. */
function network(refresh: () => Response = () => new Response(JSON.stringify({ result: { data: SESSION } }))) {
  const sent: Sent[] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    sent.push({ url, method: init.method ?? 'GET', authorization: headers.authorization });
    if (url.endsWith('/auth.refresh')) return refresh();
    if (url === '/api/v1/venue/markets') return new Response(JSON.stringify(LISTING));
    return new Response(JSON.stringify({ result: { data: { url } } }));
  };
  return { sent, fetch };
}

/** A worker run in this page with its own `self`, `fetch` and `navigator`, messages passed as a browser passes them. */
function fakeWorker(fetch: (url: string, init?: RequestInit) => Promise<Response>, navigator: object = {}) {
  const started: string[] = [];
  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    private scope: { onmessage: ((event: { data: unknown }) => void) | null } & Record<string, unknown>;
    constructor(url: string) {
      started.push(url);
      this.scope = {
        onmessage: null,
        navigator,
        close: () => undefined,
        postMessage: (data: unknown) => setTimeout(() => this.onmessage?.({ data: structuredClone(data) })),
      };
      new Function('self', 'fetch', deskReadsWorker())(this.scope, fetch);
    }
    postMessage(data: unknown) {
      setTimeout(() => this.scope.onmessage?.({ data: structuredClone(data) }));
    }
  }
  vi.stubGlobal('Worker', FakeWorker);
  return started;
}

const page = globalThis as Record<string, unknown>;

afterEach(() => {
  vi.unstubAllGlobals();
  delete page[EARLY_REFRESH_GLOBAL];
  delete page[BOOT_READS_GLOBAL];
  (page[PRIMED_GLOBAL] as Map<string, unknown> | undefined)?.clear();
  resetOpeningReadsForTest();
});

describe("the boot script's desk reads (app/boot.ts deskReadsScript)", () => {
  it('names the lock and the globals the session and the API client read', () => {
    expect(REFRESH_LOCK).toBe(SESSION_REFRESH_LOCK);
    expect(EARLY_REFRESH_GLOBAL).toBe(SESSION_EARLY_REFRESH_GLOBAL);
    expect(PRIMED_GLOBAL).toBe(API_PRIMED_GLOBAL);
  });

  it("sends the refresh and the desk's reads once; the app's own refresh and reads then send nothing", async () => {
    const { sent, fetch } = network();
    const started = fakeWorker(fetch);
    history.replaceState(null, '', '/trade/futures');
    new Function(deskReadsScript('/assets/boot-reads.js'))();
    expect(started).toEqual(['/assets/boot-reads.js']);
    await vi.waitFor(() => expect(sent).toHaveLength(1 + 20 + 4));
    expect(sent[0]).toMatchObject({ method: 'POST', url: '/api/identity/trpc/auth.refresh' });
    expect(sent.slice(1).every((s) => s.method === 'GET' && s.authorization === 'Bearer boot-token')).toBe(true);
    expect(sent.map((s) => s.url)).toContain('/api/v1/venue/candles?symbol=ETH-PERP&interval=5m&limit=240');

    const own = vi.fn(async () => new Response('{}'));
    const refreshed = await createSessionRefresher({ fetch: own, locks: null }).refresh();
    expect(refreshed).toEqual({ kind: 'session', session: SESSION });

    const api = createApiClient({ token: () => SESSION.accessToken, fetch: own });
    primeOpeningReads(api, { pathname: '/trade/futures', search: '' });
    const venue = venueApi(api);
    const answers = await Promise.all([
      venue.status(),
      venue.markets(),
      venue.candles('ETH-PERP', '5m', 240),
      api.call(BANK_BUSINESS_LIST, { limit: 50 }),
      api.rest('/time', z.unknown()),
    ]);
    expect(answers.every((a) => a.ok || a.reason === 'invalid_response')).toBe(true);
    expect(own).not.toHaveBeenCalled();
    expect(sent).toHaveLength(25);
  });

  it('sends the refresh under the session lock when the browser has Web Locks', async () => {
    const { sent, fetch } = network();
    const held: string[] = [];
    fakeWorker(fetch, { locks: { request: (name: string, run: () => Promise<unknown>) => (held.push(name), run()) } });
    history.replaceState(null, '', '/trade/perps');
    new Function(deskReadsScript('/w.js'))();
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(1));
    expect(held).toEqual([REFRESH_LOCK]);
  });

  it('sends nothing more when the refresh answers no session, and nothing at all off the desk', async () => {
    const { sent, fetch } = network(() => new Response('{"error":{"message":"no"}}', { status: 401 }));
    const started = fakeWorker(fetch);
    history.replaceState(null, '', '/trade/futures');
    new Function(deskReadsScript('/w.js'))();
    const early = await (page[EARLY_REFRESH_GLOBAL] as Promise<Response | null>);
    expect(early?.status).toBe(401);
    expect(sent.map((s) => s.url)).toEqual(['/api/identity/trpc/auth.refresh']);
    expect(page[BOOT_READS_GLOBAL]).toBeUndefined();

    delete page[EARLY_REFRESH_GLOBAL];
    history.replaceState(null, '', '/home');
    new Function(deskReadsScript('/w.js'))();
    expect(page[EARLY_REFRESH_GLOBAL]).toBeUndefined();
    expect(started).toHaveLength(1);
  });

  it('gives the app nothing to wait on when the worker fails', async () => {
    class Broken {
      onerror: (() => void) | null = null;
      constructor() {
        setTimeout(() => this.onerror?.());
      }
      postMessage() {}
    }
    vi.stubGlobal('Worker', Broken);
    history.replaceState(null, '', '/trade/futures');
    new Function(deskReadsScript('/w.js'))();
    expect(await (page[EARLY_REFRESH_GLOBAL] as Promise<Response | null>)).toBeNull();
  });
});
