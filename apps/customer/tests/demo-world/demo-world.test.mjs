import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { venueStatusSchema } from '@intafaced/contracts/trade-venue-door';
import { optionsPolicySchema } from '@intafaced/contracts/trade-rooms';
import { TRADE_OPTIONS_CATALOGUE } from '@intafaced/contracts/trade-options-procedures';
import { TRADE_HEADLINES } from '@intafaced/contracts/trade-headlines-procedures';
import { listingSchema } from '../../src/features/trade/trade-api';
import { demoChain } from './chain.mjs';
import { DEMO_NOW, RECORDING, demoAnswer } from './index.mjs';
// The page's record store is reached through the module, so the namespace test below loads and fails by its own
// assertion on a demo world with no store.
import * as demoWorld from './index.mjs';
import { verificationStatus } from '../../src/features/account/verification-guards';
import { owner } from '../../src/features/account/screen/account.fixtures.mjs';

// The demo world is only worth its pictures while the app reads it: every answer a desk draws from is parsed here with
// the app's own schemas, so a schema change that would leave a picture's panel empty fails here first.
const read = (href) => demoAnswer(`http://x${href}`, 'GET', null, { signedIn: true, now: DEMO_NOW });
const SYMBOLS = RECORDING.calls.signedIn['GET /api/v1/venue/market-states'].json.value.markets.map((m) => m.symbol);

describe('the demo world', () => {
  it('is TEST, recorded with the venue on, and lists the venue markets it has a feed for', () => {
    expect(RECORDING.label).toBe('TEST');
    expect(Number.isFinite(DEMO_NOW)).toBe(true);
    expect(venueStatusSchema.parse(read('/api/v1/venue/status').json)).toMatchObject({ enabled: true, available: true, test: true });
    expect(SYMBOLS).toEqual(expect.arrayContaining(['BTC-PERP', 'ETH-PERP']));
  });

  it("tells one story of the person's verification: the level, the ladder's held level and the case history agree (#10995)", () => {
    const trpc = (procedure, input) =>
      read(`/api/identity/trpc/${procedure}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`)?.json
        .result.data;
    const status = trpc('kyc.status', { limit: 50 });
    // The room's own check on the reply: every record is the signed-in person's.
    expect(verificationStatus(owner, 50).safeParse(status).success).toBe(true);
    const level = status.tier;
    expect(trpc('kyc.levels.describe', {}).held).toBe(level);
    expect(trpc('kyc.levels.describe', {}).levels.find((l) => l.current)?.level).toBe(level);
    const approved = trpc('kyc.history', { limit: 10 }).cases.filter((c) => c.state === 'approved');
    expect(approved.map((c) => c.tier)).toContain(level);
  });

  it("answers the desk's Options layout (#13829): the policy, TEST paper contracts after the recorded markets, and their TEST figures", () => {
    const trpc = (procedure, input) =>
      read(`/api/trade/trpc/${procedure}${input ? `?${new URLSearchParams({ input: JSON.stringify(input) })}` : ''}`);
    expect(optionsPolicySchema.parse(trpc('options.policy').json.result.data)).toMatchObject({
      allowed: { paperOptionsOrders: true, liveOptionsOrders: false },
    });
    const recorded = RECORDING.calls.signedIn['GET /api/v1/markets?limit=500'].json;
    const markets = z.array(listingSchema.passthrough()).parse(read('/api/v1/markets?limit=500').json);
    expect(markets.slice(0, recorded.length).map((m) => m.symbol)).toEqual(recorded.map((m) => m.symbol));
    const options = markets.filter((m) => m.option);
    expect(options.length).toBeGreaterThan(0);
    for (const m of options) expect([m.symbol.startsWith('TEST-'), m.option, m.spot, m.swap]).toEqual([true, true, false, false]);
    expect(options.filter((m) => m.paper).length).toBeGreaterThan(0);
    const catalogue = TRADE_OPTIONS_CATALOGUE.output.parse(trpc('options.catalogue', { underlying: 'BTC', limit: 500 }).json.result.data);
    expect(catalogue.rows.length).toBeGreaterThan(0);
    for (const row of catalogue.rows) {
      expect([row.underlying, row.test, row.settlement]).toEqual(['BTC', true, 'TEST']);
      expect(options.map((m) => m.symbol)).toContain(row.symbol);
    }
    // Signed out the catalogue is the service's private read: refused, never answered.
    const signedOut = demoAnswer('http://x/api/trade/trpc/options.catalogue', 'GET', null, { signedIn: false, now: DEMO_NOW });
    expect(signedOut).toBeNull();
  });

  it("answers the asset panel's Recent headlines (#14408) with TEST headlines naming the coin, linking only to example.com", () => {
    const ask = (input) => read(`/api/trade/trpc/facts.headlines?${new URLSearchParams({ input: JSON.stringify(input) })}`);
    const answer = TRADE_HEADLINES.output.parse(ask({ asset: 'BTC', name: 'Bitcoin' }).json.result.data);
    expect(answer.asset).toBe('BTC');
    expect(answer.headlines.length).toBeGreaterThan(0);
    for (const h of answer.headlines) {
      expect([h.title.startsWith('TEST '), h.title.includes('Bitcoin (BTC)'), new URL(h.url).hostname, h.source]).toEqual([
        true,
        true,
        'example.com',
        'TEST feed',
      ]);
      expect(Date.parse(h.publishedAt)).toBeLessThanOrEqual(Date.parse(answer.readAt));
    }
    expect(Date.parse(answer.readAt)).toBe(DEMO_NOW);
    expect(answer.sources).toEqual([{ name: 'TEST feed', url: 'https://example.com/test-feed', unread: false }]);
    // Newest first, as svc-trade lists them.
    const dates = answer.headlines.map((h) => Date.parse(h.publishedAt));
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    // A read with no coin is refused, as the service refuses it.
    expect(ask({ asset: '' })).toBeNull();
  });

  it('keeps nothing about the tester the recording was made with', () => {
    const text = JSON.stringify(RECORDING);
    expect(text).not.toMatch(/local-test\.invalid|zenyoda/i);
    expect(Object.keys(RECORDING.calls.signedIn).every((k) => k.startsWith('GET /api/v1/'))).toBe(true);
    // A module read is kept only when it is no sign-in, session, key or device call, and carries no token.
    const trpc = Object.keys(RECORDING.trpc);
    expect(trpc.length).toBeGreaterThan(0);
    for (const k of trpc) expect(k).not.toMatch(/auth\.|session|apikey|webauthn|passkey|token|secret|recover|device|password/i);
    expect(JSON.stringify(RECORDING.trpc)).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
  });
});

describe("the demo world's chain", () => {
  it('holds nothing for any other address and invents no token balance', () => {
    const chainId = read('/api/v1/venue/status').json.chainId;
    const other = demoChain('eth_getBalance', ['0x0000000000000000000000000000000000000001', 'latest'], { chainId, now: DEMO_NOW });
    expect(BigInt(other.result)).toBe(0n);
    expect(demoChain('eth_call', [{ to: '0x1', data: '0x70a08231' }], { chainId, now: DEMO_NOW }).error).toBeTruthy();
    expect(demoChain('eth_sendRawTransaction', ['0x'], { chainId, now: DEMO_NOW }).error).toBeTruthy();
  });
});

describe("the demo world's account records (#13975)", () => {
  const getHref = (namespace) =>
    `http://x/api/identity/trpc/preferences.get?${new URLSearchParams({ input: JSON.stringify({ namespace }) })}`;
  const setHref = 'http://x/api/identity/trpc/preferences.set';
  const write = (store, input) =>
    demoAnswer(setHref, 'POST', JSON.stringify({ clientRequestId: `demo:${input.namespace}:${input.ifVersion}`, ...input }), {
      signedIn: true,
      now: DEMO_NOW,
      preferences: store,
    });
  const readWith = (store, namespace) => demoAnswer(getHref(namespace), 'GET', null, { signedIn: true, now: DEMO_NOW, preferences: store });

  it("answers a record for the namespace asked, never another record the recording's tester read", () => {
    for (const namespace of ['trade.desk.layouts', 'trade.desk.settings', 'trade.watchlists', 'charts.templates', 'ui.view']) {
      const answer = demoAnswer(getHref(namespace), 'GET', null, { signedIn: true, now: DEMO_NOW });
      expect(answer?.status).toBe(200);
      expect(answer.json.result.data.namespace).toBe(namespace);
    }
    // Unrecorded, the record is a fresh account's: nothing stored.
    expect(demoAnswer(getHref('trade.desk.layouts'), 'GET', null, { signedIn: true, now: DEMO_NOW }).json.result.data).toEqual({
      namespace: 'trade.desk.layouts',
      version: 0,
      value: null,
    });
  });

  it("keeps a page's own write and reads it back, and refuses a write against a version that moved on", () => {
    const store = demoWorld.demoPreferences();
    const value = { active: 'TEST', layouts: [] };
    const stored = write(store, { namespace: 'trade.desk.layouts', value, ifVersion: 0 });
    expect(stored).toEqual({
      status: 200,
      json: { result: { data: { namespace: 'trade.desk.layouts', version: 1, value, outcome: 'stored' } } },
    });
    expect(readWith(store, 'trade.desk.layouts').json.result.data).toEqual({ namespace: 'trade.desk.layouts', version: 1, value });
    // Another namespace is untouched, and another page's store holds nothing of this one's.
    expect(readWith(store, 'trade.desk.settings').json.result.data).toEqual({ namespace: 'trade.desk.settings', version: 0, value: null });
    expect(readWith(demoWorld.demoPreferences(), 'trade.desk.layouts').json.result.data.version).toBe(0);
    // A stale write is the service's conflict, and the record keeps the page's write.
    const stale = write(store, {
      namespace: 'trade.desk.layouts',
      value: { active: 'other', layouts: [] },
      ifVersion: 0,
      clientRequestId: 'demo:stale',
    });
    expect(stale.status).toBe(409);
    expect(stale.json.error.data.code).toBe('CONFLICT');
    expect(stale.json.error.message).toBe('preferences.version_conflict');
    expect(readWith(store, 'trade.desk.layouts').json.result.data.value).toEqual(value);
    // The same request sent again answers as it did, with no second write.
    expect(write(store, { namespace: 'trade.desk.layouts', value, ifVersion: 0 }).json.result.data.version).toBe(1);
    expect(write(store, { namespace: 'trade.desk.layouts', value: null, ifVersion: 1 }).json.result.data.version).toBe(2);
  });

  it('refuses a write with no page store, and a malformed record call', () => {
    expect(
      demoAnswer(setHref, 'POST', JSON.stringify({ namespace: 'ui.view', value: null, ifVersion: 0 }), { signedIn: true, now: DEMO_NOW }),
    ).toBeNull();
    const store = demoWorld.demoPreferences();
    expect(demoAnswer(setHref, 'POST', '{', { signedIn: true, now: DEMO_NOW, preferences: store })).toBeNull();
    expect(
      demoAnswer(setHref, 'POST', JSON.stringify({ namespace: 'ui.view', value: null }), {
        signedIn: true,
        now: DEMO_NOW,
        preferences: store,
      }),
    ).toBeNull();
    expect(
      demoAnswer('http://x/api/identity/trpc/preferences.get', 'GET', null, { signedIn: true, now: DEMO_NOW, preferences: store }),
    ).toBeNull();
  });
});
