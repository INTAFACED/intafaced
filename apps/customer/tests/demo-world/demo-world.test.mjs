import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  venueChartMarketsReadSchema,
  venueConvertHistorySchema,
  venueFeeTierSchema,
  venuePublicFeesSchema,
} from '@intafaced/contracts/trade-venue-door';
import { tradingSessionStatusSchema } from '@intafaced/contracts/protocol-trading-session';
import { optionsPolicySchema } from '@intafaced/contracts/trade-rooms';
import { TRADE_OPTIONS_CATALOGUE } from '@intafaced/contracts/trade-options-procedures';
import { TRADE_HEADLINES } from '@intafaced/contracts/trade-headlines-procedures';
import { listingSchema } from '../../src/features/trade/trade-api';
import { DEMO_NOW, RECORDING, demoAnswer, recordedAnswer } from './index.mjs';
import { demoChain } from './chain.mjs';
import { DEMO_USDC, DEMO_WALLET } from './wallet.mjs';
import * as demoWorld from './index.mjs';
import { verificationStatus } from '../../src/features/account/verification-guards';
import { owner } from '../../src/features/account/screen/account.fixtures.mjs';

const read = (href) => demoAnswer(`http://x${href}`, 'GET', null, { signedIn: true, now: DEMO_NOW });

describe('the demo world', () => {
  // Catches: history excluding the USDC that the overview reads from the wallet.
  it.each(['/home', '/money', '/money/move'])('keeps %s priced at the Home chart close', (room) => {
    const home = (path) => demoAnswer('http://x/api/' + path, 'GET', null, { signedIn: true, room }).json;
    const prices = home('v1/venue/tickers').value;
    const bars = home('v1/venue/chart-candles?interval=1h&limit=24&symbol=PURR-USDC').value;
    expect(Number(prices['PURR-USDC'].high)).toEqual(Math.max(...bars.map((r) => Number(r.highPrice))));
    expect(Number(prices['PURR-USDC'].low)).toEqual(Math.min(...bars.map((r) => Number(r.lowPrice))));
    const baseline = demoAnswer('http://x/api/v1/venue/tickers', 'GET', null, { signedIn: true, room: '/home' }).json.value;
    expect(prices['ETH-USDC'].last).toBe(baseline['ETH-USDC'].last);
    const venue = home('v1/venue/balances').value.reduce(
      (sum, row) => sum + Number(row.total) * (row.asset === 'PURR' ? Number(prices['PURR-USDC'].last) : 1),
      0,
    );
    const chain = (method, params) => Number(BigInt(demoChain(method, params, { now: DEMO_NOW }).result));
    const wallet =
      (chain('eth_getBalance', [DEMO_WALLET]) / 1e18) * Number(prices['ETH-USDC'].last) + chain('eth_call', [{ to: DEMO_USDC }]) / 1e6;
    const { points, bridge } = home('bank/trpc/portfolio.valueOverTime').result.data;
    expect(points.at(-1).valueUsd).toBe((wallet + venue).toFixed(2));
    expect(bridge.closingUsd).toBe(points.at(-1).valueUsd);
  });
  // Catches: the demo spot chart back to two prices taking turns, which every spot picture and look check then draws as a bar code; or its bars, its day's high and low and its last price telling three stories.
  it('draws the spot market as a market: bars that follow on from each other to the last price, the same on every interval', () => {
    const bars = (interval) => read(`/api/v1/venue/candles?interval=${interval}&limit=240&symbol=PURR-USDC`).json.value;
    const ticker = read('/api/v1/venue/tickers').json.value['PURR-USDC'];
    for (const interval of ['5m', '15m', '1h', '4h', '1d']) {
      const rows = bars(interval);
      expect([interval, rows.length, rows.at(-1).closePrice]).toEqual([interval, 240, ticker.last]);
      expect(new Set(rows.map((row) => row.closePrice)).size).toBeGreaterThan(150);
      for (const [i, row] of rows.entries()) {
        const [open, high, low, close] = [row.openPrice, row.highPrice, row.lowPrice, row.closePrice].map(Number);
        expect(high).toBeGreaterThanOrEqual(Math.max(open, close));
        expect(low).toBeLessThanOrEqual(Math.min(open, close));
        if (i > 0) expect(row.openPrice).toBe(rows[i - 1].closePrice);
      }
    }
    const hourly = new Map(bars('1h').map((row) => [row.openAt, row.openPrice]));
    for (const day of bars('1d').slice(-9)) expect(hourly.get(day.openAt)).toBe(day.openPrice);
    const day = bars('1h').slice(-24);
    expect(Number(ticker.high)).toBe(Math.max(...day.map((row) => Number(row.highPrice))));
    expect(Number(ticker.low)).toBe(Math.min(...day.map((row) => Number(row.lowPrice))));
  });

  it("tells one story of the person's verification: the level, the ladder's held level and the case history agree (#10995)", () => {
    const trpc = (procedure, input) =>
      read(`/api/identity/trpc/${procedure}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`)?.json
        .result.data;
    const status = trpc('kyc.status', { limit: 50 });
    expect(verificationStatus(owner, 50).safeParse(status).success).toBe(true);
    const level = status.tier;
    expect(trpc('kyc.levels.describe', {}).held).toBe(level);
    expect(trpc('kyc.levels.describe', {}).levels.find((l) => l.current)?.level).toBe(level);
    const approved = trpc('kyc.history', { limit: 10 }).cases.filter((c) => c.state === 'approved');
    expect(approved.map((c) => c.tier)).toContain(level);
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

  // Catches: a second '/api/v1/venue/status' answer added to the seed overwriting the first and dropping its deposit route; the .mjs seed has no types and the look gate only shows it as a refusal picture.
  // Catches: the venue menu and account panels naming the same testnet differently in the recorded walk.
  it('publishes one venue status carrying both the deposit route and the cancel limit, so Move money draws its deposit form (#15393), and names the venue and its list entry alike', () => {
    const status = read('/api/v1/venue/status').json;
    expect(status).toMatchObject({ enabled: true, cancelsPerAction: 20, deposit: { asset: 'USDC-PERP' } });
    const { venue, venues, test } = status;
    expect(test).toBe(true);
    expect(venue.displayName).toBe('Hyperliquid testnet');
    expect(venues.find(({ venueId }) => venueId === venue.id)).toMatchObject({ displayName: venue.displayName, test: true });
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
    const dates = answer.headlines.map((h) => Date.parse(h.publishedAt));
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    expect(ask({ asset: '' })).toBeNull();
  });

  it('answers the Convert room with its TEST conversions, never a failed read', () => {
    const { conversions } = venueConvertHistorySchema.parse(read('/api/v1/venue/convert/history?owner=0xabc').json);
    expect(conversions.map((c) => [c.side, c.paid.asset, c.received.asset, c.state])).toEqual([
      ['buy', 'USDC', 'PURR', 'filled'],
      ['sell', 'PURR', 'USDC', 'filled'],
    ]);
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
    expect(readWith(store, 'trade.desk.settings').json.result.data).toEqual({ namespace: 'trade.desk.settings', version: 0, value: null });
    expect(readWith(demoWorld.demoPreferences(), 'trade.desk.layouts').json.result.data.version).toBe(0);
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

// Catches: Coin shows a chart outage even though the demo venue has recorded markets and candles.
it('uses the recorded Markets catalogue for Coin without attributing its timestamp to unrelated venue status reads', () => {
  const read = (path) => demoAnswer('http://x/api/v1/venue/' + path, 'GET', null, { signedIn: true, room: '/coin/PURR' }).json;
  const desk = demoAnswer('http://x/api/v1/venue/chart-markets', 'GET', null, { signedIn: true, room: '/trade/futures' });
  expect(desk).toMatchObject({ status: 404, json: { intafacedCode: 'trade.user_venue_off' } });
  expect(desk.json).not.toHaveProperty('asOf');
  const chart = venueChartMarketsReadSchema.parse(read('chart-markets'));
  expect(chart.value.map((m) => m.symbol)).toEqual(read('markets').value.map((m) => m.symbol));
  expect(chart.intervals).toContain('5m');
  expect(chart.test).toBe(true);
});
