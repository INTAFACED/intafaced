import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  asOf,
  venueAccountModeSchema,
  venueAccountSummarySchema,
  venueBalanceSchema,
  venueBestPricesReadSchema,
  venueBookReadSchema,
  venueCandlesReadSchema,
  venueChartCandlesReadSchema,
  venueConvertHistorySchema,
  venueFeeTierSchema,
  venuePublicFeesSchema,
  venueFillSchema,
  venueHistoryPageSchema,
  venueLeverageSchema,
  venueOrderSchema,
  venuePositionSchema,
  venueStatusSchema,
  venueTradesReadSchema,
} from '@intafaced/contracts/trade-venue-door';
import { tradingSessionStatusSchema } from '@intafaced/contracts/protocol-trading-session';
import { optionsPolicySchema } from '@intafaced/contracts/trade-rooms';
import { TRADE_OPTIONS_CATALOGUE } from '@intafaced/contracts/trade-options-procedures';
import { TRADE_HEADLINES } from '@intafaced/contracts/trade-headlines-procedures';
import { listingSchema } from '../../src/features/trade/trade-api';
import { privateKeyToAccount } from 'viem/accounts';
import { demoChain } from './chain.mjs';
import { DEMO_NOW, RECORDING, callKey, demoAnswer, recordedAnswer } from './index.mjs';
// The page's record store is reached through the module, so the namespace test below loads and fails by its own
// assertion on a demo world with no store.
import * as demoWorld from './index.mjs';
import { demoWalletKey } from './seed.mjs';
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

  it("answers every listed market's book, best prices, prints and candles in the door's own shape", () => {
    for (const symbol of SYMBOLS) {
      const book = venueBookReadSchema.parse(read(`/api/v1/venue/book?symbol=${symbol}&depth=10`).json);
      expect(book.value.symbol).toBe(symbol);
      venueBestPricesReadSchema.parse(read(`/api/v1/venue/best-prices?symbol=${symbol}`).json);
      venueTradesReadSchema.parse(read(`/api/v1/venue/trades?symbol=${symbol}&limit=30`).json);
      venueCandlesReadSchema.parse(read(`/api/v1/venue/candles?symbol=${symbol}&interval=15m&limit=240`).json);
    }
    for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
      expect(read(`/api/v1/venue/book?symbol=${symbol}&depth=10`).json.value.bids.length).toBeGreaterThan(0);
      expect(read(`/api/v1/venue/trades?symbol=${symbol}&limit=30`).json.value.length).toBeGreaterThan(0);
      expect(read(`/api/v1/venue/candles?symbol=${symbol}&interval=15m&limit=240`).json.value.length).toBeGreaterThan(100);
    }
  });

  it("answers the chart's candle read from the recorded venue candles, the newest as many as asked", () => {
    for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
      const day = venueChartCandlesReadSchema.parse(read(`/api/v1/venue/chart-candles?symbol=${symbol}&interval=1h&limit=24`).json);
      const hours = read(`/api/v1/venue/candles?symbol=${symbol}&interval=1h&limit=240`).json.value;
      expect(day.value).toEqual(hours.slice(-24));
      expect(
        venueChartCandlesReadSchema.parse(read(`/api/v1/venue/chart-candles?symbol=${symbol}&interval=1d&limit=365`).json).value.length,
      ).toBeGreaterThan(100);
    }
  });

  it("seeds the trader's balances, positions, orders, fills and history, and their marks agree with the recorded book", () => {
    const owner = '?owner=0x0000000000000000000000000000000000000001';
    expect(asOf(z.array(venueBalanceSchema)).parse(read(`/api/v1/venue/balances${owner}`).json).value.length).toBeGreaterThan(0);
    const positions = asOf(z.array(venuePositionSchema)).parse(read(`/api/v1/venue/positions${owner}`).json).value;
    expect(positions.map((p) => p.symbol)).toEqual(['BTC-PERP', 'ETH-PERP']);
    const best = read('/api/v1/venue/best-prices?symbol=BTC-PERP').json.value;
    const mark = Number(positions[0].markPrice);
    expect(mark).toBeGreaterThanOrEqual(Math.floor(Number(best.bid)));
    expect(mark).toBeLessThanOrEqual(Math.ceil(Number(best.ask)));
    expect(asOf(z.array(venueOrderSchema)).parse(read(`/api/v1/venue/orders/open${owner}`).json).value.length).toBe(3);
    expect(asOf(z.array(venueFillSchema)).parse(read(`/api/v1/venue/fills${owner}&since=2026-01-01T00:00:00Z`).json).value.length).toBe(5);
    expect(venueHistoryPageSchema.parse(read(`/api/v1/venue/orders/history${owner}`).json).orders.length).toBe(8);
    asOf(venueAccountSummarySchema).parse(read(`/api/v1/venue/account-summary${owner}`).json);
    asOf(venueAccountModeSchema).parse(read(`/api/v1/venue/account-mode${owner}`).json);
    expect(asOf(venueLeverageSchema.nullable()).parse(read(`/api/v1/venue/leverage${owner}&symbol=ETH-PERP`).json).value?.leverageBps).toBe(
      50_000,
    );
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

  it('answers a read asked at another depth from the same market, and nothing for a market it never saw', () => {
    expect(callKey('GET', '/api/v1/venue/book?symbol=BTC-PERP&depth=10')).toBe('GET /api/v1/venue/book?depth=10&symbol=BTC-PERP');
    expect(recordedAnswer('/api/v1/venue/book?symbol=BTC-PERP&depth=7', 'GET', { signedIn: true })?.json.value.symbol).toBe('BTC-PERP');
    expect(recordedAnswer('/api/v1/venue/book?symbol=DOGE-PERP&depth=10', 'GET', { signedIn: true })).toBeNull();
    expect(recordedAnswer('/api/v1/venue/book?symbol=BTC-PERP&depth=10', 'POST', { signedIn: true })).toBeNull();
  });

  it("answers the trader's fee tier, trading session and the venue's fees, a read naming the recorded venue included", () => {
    const owner = '0x31ab745d6806e512dfff8b1c30b5ec53eabbe157';
    expect(venueFeeTierSchema.parse(read(`/api/v1/venue/fee-tier?owner=${owner}`).json).value.schedule).not.toBeNull();
    expect(tradingSessionStatusSchema.parse(read(`/api/v1/venue/session?owner=${owner}`).json)).toMatchObject({ owner, current: null });
    const venueId = RECORDING.calls.signedIn['GET /api/v1/venue/status'].json.venue.id;
    expect(
      venuePublicFeesSchema.parse(recordedAnswer(`/api/v1/venue/fees?venueId=${venueId}`, 'GET', { signedIn: true }).json),
    ).toBeTruthy();
    expect(recordedAnswer('/api/v1/venue/fees?venueId=another-venue', 'GET', { signedIn: true })).toBeNull();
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

  it('answers the Convert room with no conversions yet, never a failed read', () => {
    expect(venueConvertHistorySchema.parse(read('/api/v1/venue/convert/history?owner=0xabc').json).conversions).toEqual([]);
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
  it("answers the wallet read Home and Assets make: the venue network's own gas at one block, at the recording's time", async () => {
    const { readWallet } = await import('../../src/features/money/screen/where-it-sits.ts');
    const { nativeCurrency } = await import('../../src/features/protocol/wallet/transfer.ts');
    const chainId = read('/api/v1/venue/status').json.chainId;
    const owner = privateKeyToAccount(demoWalletKey()).address;
    const node = async (method, params) => {
      const answer = demoChain(method, params, { chainId, now: DEMO_NOW });
      if (answer.error) throw Object.assign(new Error(answer.error.message), answer.error);
      return answer.result;
    };
    const native = nativeCurrency(chainId);
    expect(native).toEqual({ symbol: 'ETH', decimals: 18 });
    const wallet = await readWallet(node, chainId, owner, [{ address: null, ...native }]);
    expect(wallet).toMatchObject({ ok: true, asOf: new Date(Math.floor(DEMO_NOW / 1000) * 1000).toISOString(), unread: [] });
    expect(wallet.rows).toEqual([{ symbol: 'ETH', token: null, amount: '0.42' }]);
  });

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
