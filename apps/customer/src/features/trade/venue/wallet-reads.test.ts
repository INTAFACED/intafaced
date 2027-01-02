import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { venueOrderSchema } from '@intafaced/contracts/trade-venue-door';
import { createApiClient } from '../../../shared/api';
import { keptHere } from '../../../shared/kept-here';
import { venueApi } from '../venue-api';
import { walletReader, type OwnOrderLabels } from './wallet-reads';

const OWNER = '0x00000000000000000000000000000000000000AA';
const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid-testnet', displayName: 'TEST venue (testnet)', proofLevel: 'partner-sandbox' },
  test: true,
  label: 'TEST',
  chainId: 421614,
  builder: null,
};
const NAMED = { baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: [] };

const VENUE: Record<string, unknown> = {
  clearinghouseState: {
    marginSummary: { accountValue: '125.5', totalNtlPos: '0', totalRawUsd: '125.5', totalMarginUsed: '0' },
    crossMaintenanceMarginUsed: '12.55',
    withdrawable: '100.25',
    assetPositions: [],
    time: 1795435200000,
  },
  spotClearinghouseState: { balances: [{ coin: 'USDC', token: 0, total: '40', hold: '10', entryNtl: '0' }] },
  userAbstraction: 'default',
  frontendOpenOrders: [
    {
      coin: 'ZZZ',
      side: 'B',
      limitPx: '2',
      sz: '3',
      origSz: '3',
      oid: 11,
      cloid: '0x000000000000000000000000000000AB',
      orderType: 'Limit',
      tif: 'Gtc',
      reduceOnly: true,
    },
    {
      coin: 'ZZZ',
      side: 'A',
      limitPx: '4',
      sz: '1',
      origSz: '1',
      oid: 12,
      cloid: '0x000000000000000000000000000000cd',
      orderType: 'Limit',
      tif: 'Gtc',
      reduceOnly: true,
    },
  ],
  orderStatus: {
    status: 'order',
    order: {
      status: 'canceled',
      statusTimestamp: 1795435200000,
      order: {
        coin: 'ZZZ',
        side: 'B',
        limitPx: '2',
        sz: '0',
        origSz: '3',
        oid: 11,
        cloid: '0x000000000000000000000000000000ab',
        orderType: 'Limit',
        tif: 'Gtc',
        reduceOnly: true,
      },
    },
  },
  historicalOrders: [
    { n: 11, side: 'B', status: 'canceled', at: 1795435100000 },
    { n: 12, side: 'A', status: 'filled', at: 1795435150000 },
    { n: 13, side: 'B', status: 'filled', at: 1795435180000 },
  ].map(({ n, side, status, at }) => ({
    status,
    statusTimestamp: at + 1000,
    order: {
      coin: 'ZZZ',
      side,
      limitPx: '2',
      sz: '0',
      origSz: '3',
      oid: n,
      cloid: `0x0000000000000000000000000000${n === 11 ? '00ab' : `00${n}`}`,
      orderType: 'Limit',
      tif: 'Gtc',
      reduceOnly: false,
      timestamp: at,
    },
  })),
  portfolio: ['perpDay', 'perpAllTime'].map((range, i) => [
    range,
    {
      accountValueHistory: [
        [1795348800000, '120'],
        [1795435200000, '125.5'],
      ],
      pnlHistory: [
        [1795348800000, '0'],
        [1795435200000, i === 0 ? '5.5' : '25.5'],
      ],
      vlm: '0',
    },
  ]),
  meta: { universe: [] },
  spotMeta: { universe: [], tokens: [] },
  userFunding: [],
  userFillsByTime: [],
  userTwapSliceFillsByTime: [],
};

const LABELS = [{ venueClientOrderId: '0x000000000000000000000000000000ab', label: 'my-dip-buy' }];
const TYPES = [
  { venueClientOrderId: '0x000000000000000000000000000000ab', type: 'limit' },
  { venueClientOrderId: '0x00000000000000000000000000000013', type: 'market' },
];

function door(status: unknown, told: Promise<void> = Promise.resolve()) {
  const asked: string[] = [];
  const settings: (string | null)[] = [];
  const api = createApiClient({
    fetch: async (input) => {
      const path = new URL(String(input), 'http://app.test').pathname.replace(/^\/api\/v1/, '');
      if (path === '/venue/status') return told.then(() => Response.json(status));
      if (path === '/venue/submit') return Response.json({});
      asked.push(path);
      if (path === '/venue/leverage') {
        settings.push(new URL(String(input), 'http://app.test').searchParams.get('fresh'));
        return Response.json({ venueId: 'hyperliquid-testnet', value: null, asOf: new Date(0).toISOString() });
      }
      if (path === '/api/trade/trpc/venueOrderLabels.list') return Response.json({ result: { data: { labels: LABELS, types: TYPES } } });
      return Response.json({ venueId: 'hyperliquid-testnet', value: [], asOf: new Date(0).toISOString() });
    },
  });
  return { api, asked, settings };
}

function testNetwork(answers = VENUE) {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const fetchMock = vi.fn(async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    sent.push({ url, body });
    return new Response(JSON.stringify(answers[String(body.type)] ?? null), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return sent;
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of keptHere.names()) keptHere.drop(name);
});

describe("the desk's own-wallet reads", () => {
  it('read through the door for a sub-account, another venue, or a door that names no wallet reads', async () => {
    const sent = testNetwork();
    const named = door({ ...STATUS, walletReads: NAMED });
    await venueApi(named.api).balances(OWNER, undefined, '0x00000000000000000000000000000000000000bb');
    await venueApi(named.api).positions(OWNER, undefined, { venueId: 'test-venue' });
    expect(named.asked).toEqual(['/venue/balances', '/venue/positions']);
    for (const status of [STATUS, { ...STATUS, walletReads: null }]) {
      const plain = door(status);
      await venueApi(plain.api).balances(OWNER);
      await venueApi(plain.api).fills(OWNER, new Date(0).toISOString());
      expect(plain.asked).toEqual(['/venue/balances', '/venue/fills']);
    }
    expect(sent).toEqual([]);
  });

  // Catches: what came in asked from our service every thirteen seconds, while this browser reads the same list.
  it('read what came in by themselves, both lists from one answer', async () => {
    const came = {
      time: 1795435200000,
      hash: `0x${'7'.repeat(64)}`,
      delta: { type: 'deposit', usdc: '250.5' },
    };
    const sent = testNetwork({ ...VENUE, userNonFundingLedgerUpdates: [came] });
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const venue = venueApi(api);
    const [arrivals, deposits] = await Promise.all([venue.arrivals(OWNER), venue.deposits(OWNER)]);
    expect(arrivals.ok && arrivals.data.value).toMatchObject([{ kind: 'deposit', amount: '250.5' }]);
    expect(deposits.ok && deposits.data.value).toMatchObject([{ txHash: came.hash, amount: '250.5', status: 'credited' }]);
    expect([asked, sent.map((s) => s.body.type)]).toEqual([[], ['userNonFundingLedgerUpdates']]);
  });

  // Catches: a confirmation losing its request for a new reading on a venue read through the service.
  it('asks the service for a fresh setting only at confirmation', async () => {
    const { api, settings } = door(STATUS);
    const venue = venueApi(api);
    for (const fresh of [false, true, false]) {
      const answer = await venue.leverage(OWNER, 'BTC-PERP', undefined, undefined, fresh);
      expect(answer.ok).toBe(true);
    }
    expect(settings).toEqual([null, '1', null]);
  });

  // Catches: an order relying on a setting another device changed while the review was open.
  it('reads the leverage again before sending while ordinary looks keep sharing the answer', async () => {
    const replies = {
      ...VENUE,
      meta: { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] },
      activeAssetData: { leverage: { type: 'cross', value: 5 } },
    };
    const requests = testNetwork(replies);
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const venue = venueApi(api);
    const setting = async (fresh = false) => {
      const answer = await venue.leverage(OWNER, 'BTC-PERP', undefined, undefined, fresh);
      return answer.ok && answer.data.value;
    };
    expect(await setting()).toMatchObject({ leverageBps: 50_000, marginMode: 'cross' });
    replies.activeAssetData = { leverage: { type: 'isolated', value: 10 } };
    expect(await setting()).toMatchObject({ leverageBps: 50_000, marginMode: 'cross' });
    expect(await setting(true)).toMatchObject({ leverageBps: 100_000, marginMode: 'isolated' });
    expect(await setting()).toMatchObject({ leverageBps: 100_000, marginMode: 'isolated' });
    expect(requests.filter((r) => r.body.type === 'activeAssetData')).toHaveLength(2);
    expect(asked).toEqual([]);
  });

  it("the page's desk parts share one read of an account, and the person's own submit makes the next read fresh", async () => {
    const sent = testNetwork();
    const { api } = door({ ...STATUS, walletReads: NAMED });
    const venue = venueApi(api);
    await Promise.all([venue.balances(OWNER), venue.balances(OWNER), venueApi(api).balances(OWNER)]);
    expect(sent).toHaveLength(3);
    await venue.balances(OWNER);
    expect(sent).toHaveLength(3);
    await venue.submit('order:test:1', { digest: '0x01', signature: '0x02', signedBy: OWNER });
    await venue.balances(OWNER);
    expect(sent).toHaveLength(6);
  });

  // Catches: the address of somebody who shared a trade sent to our server, which keeps the addresses it is asked for; the
  // label read did that with every open-orders read, and a reader that didn't load would send all three.
  it("another person's record comes from this browser only: our server never hears whose it is", async () => {
    const sent = testNetwork();
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const read = await venueApi(api).recordOf(OWNER, new Date(0).toISOString(), true);
    expect(read.ok && read.data.openOrders).toHaveLength(2);
    expect(asked).toEqual([]);
    expect(sent.map((s) => s.body.type)).toEqual(expect.arrayContaining(['userFillsByTime', 'clearinghouseState', 'frontendOpenOrders']));
  });

  // Catches: every balance and position of a page that opens kept back until the exchange has said again what this device
  // knows, seconds on a busy page; and that shortcut taken for the address of somebody who shared a trade.
  it('asks our service at once where the exchange last said so, but never for another person', async () => {
    const sent = testNetwork();
    const never = new Promise<void>(() => undefined);
    const first = door(STATUS, never);
    void venueApi(first.api).balances(OWNER);
    await venueApi(door(STATUS).api).balances(OWNER);
    expect(first.asked).toEqual([]);

    const again = door(STATUS, never);
    void venueApi(again.api).recordOf(OWNER, new Date(0).toISOString(), false);
    void venueApi(again.api).openingRoom(OWNER, 'ZZZ-PERP');
    expect((await venueApi(again.api).balances(OWNER)).ok).toBe(true);
    expect((await venueApi(again.api).positions(OWNER)).ok).toBe(true);
    expect([again.asked, sent]).toEqual([['/venue/balances', '/venue/positions'], []]);
  });

  // Catches: a device that goes on asking our service after the exchange became one the browser reads by itself.
  it('forgets that as soon as the exchange names reads of its own', async () => {
    const sent = testNetwork();
    await venueApi(door(STATUS).api).balances(OWNER);
    const named = door({ ...STATUS, walletReads: NAMED });
    await venueApi(named.api).balances(OWNER);
    await venueApi(named.api).recordOf(OWNER, new Date(0).toISOString(), false);
    expect(named.asked).toEqual(['/venue/balances']);
    const read = sent.length;
    const next = door({ ...STATUS, walletReads: NAMED });
    await venueApi(next.api).balances(OWNER);
    expect([next.asked, sent.length > read]).toEqual([[], true]);
  });

  it('skips labels RPC when orders have no client IDs, singleflights concurrent label reads, and invalidates via labelsGen on forgetOwnReads', async () => {
    const emptyFetch: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (body.type === 'frontendOpenOrders') return new Response(JSON.stringify([]), { status: 200 });
      return new Response(JSON.stringify(VENUE[String(body.type)] ?? null), { status: 200 });
    });
    const labelsEmpty = vi.fn<OwnOrderLabels>(async () => ({ ok: true, data: { labels: new Map(), types: new Map() } }));
    const emptyReader = walletReader({ venueId: 'hyperliquid-testnet', ...NAMED }, emptyFetch, labelsEmpty);
    const asOfOrders = z.object({ venueId: z.string(), asOf: z.string(), value: z.array(venueOrderSchema) });
    const emptyRes = await emptyReader.read('openOrders', OWNER, asOfOrders);
    expect(emptyRes.ok && emptyRes.data.value).toEqual([]);
    expect(labelsEmpty).not.toHaveBeenCalled();

    // Concurrent openOrders + orderHistory singleflight labels(owner) to a single RPC, and forgetOwnReads invalidates in-flight results.
    let releaseFirst!: () => void;
    let firstLabelsStarted!: () => void;
    const labelsStarted = new Promise<void>((r) => (firstLabelsStarted = r));
    let labelCall = 0;
    const labelsConcurrent = vi.fn<OwnOrderLabels>(async () => {
      labelCall += 1;
      const callNum = labelCall;
      if (callNum === 1) {
        firstLabelsStarted();
        await new Promise<void>((r) => (releaseFirst = r));
      }
      return {
        ok: true,
        data: {
          labels: new Map([['0x000000000000000000000000000000ab', callNum === 1 ? 'first-label' : 'fresh-label']]),
          types: new Map(),
        },
      };
    });
    const fetchedTypes = new Set<string>();
    let resolveBothFetched!: () => void;
    const bothFetched = new Promise<void>((r) => (resolveBothFetched = r));
    const fullFetch: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const type = String(body.type);
      fetchedTypes.add(type);
      if (fetchedTypes.has('frontendOpenOrders') && fetchedTypes.has('historicalOrders')) resolveBothFetched();
      return new Response(JSON.stringify(VENUE[type] ?? null), { status: 200 });
    });
    const reader = walletReader({ venueId: 'hyperliquid-testnet', ...NAMED }, fullFetch, labelsConcurrent);
    const historySchema = z.object({
      venueId: z.string(),
      asOf: z.string(),
      orders: z.array(z.object({ order: venueOrderSchema })),
      next: z.string().nullable(),
    });
    const p1 = reader.read('openOrders', OWNER, asOfOrders);
    const p2 = reader.read('orderHistory', OWNER, historySchema, {});
    await Promise.all([labelsStarted, bothFetched]);
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    expect(labelsConcurrent).toHaveBeenCalledTimes(1);

    // Trigger forgetOwnReads while first labels RPC is in flight -> subsequent read must fetch fresh labels and not be poisoned by call 1.
    reader.forgetOwnReads('order');
    const p3 = reader.read('openOrders', OWNER, asOfOrders);
    releaseFirst();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    const abId = '0x000000000000000000000000000000ab';
    expect(r1.ok && r1.data.value.find((o) => o.venueClientOrderId === abId)?.label).toBe('first-label');
    expect(r2.ok && r2.data.orders.find((o) => o.order.venueClientOrderId === abId)?.order.label).toBe('first-label');
    expect(r3.ok && r3.data.value.find((o) => o.venueClientOrderId === abId)?.label).toBe('fresh-label');
    expect(labelsConcurrent).toHaveBeenCalledTimes(2);

    // Subsequent openOrders hits cached fresh labels without another RPC.
    const r4 = await reader.read('openOrders', OWNER, asOfOrders);
    expect(r4.ok && r4.data.value.find((o) => o.venueClientOrderId === abId)?.label).toBe('fresh-label');
    expect(labelsConcurrent).toHaveBeenCalledTimes(2);

    // Invalid schema falls back to safeParse with exact invalid_response code & message.
    const bad = await reader.read('openOrders', OWNER, z.object({ impossibleField: z.string() }));
    expect(bad).toMatchObject({ ok: false, reason: 'invalid_response', code: 'trade.venue.wallet_read_invalid' });
    expect(!bad.ok && bad.message.length).toBeGreaterThan(0);
  });

  // Catches: a svc-trade outage failing venueOrderLabels.list blinding direct Hyperliquid openOrders, orderByClientId and orderHistory reads
  // (e.g. during an OOM), dropping known labels/types overrides, or caching unlabelled history so missing IDs are not retried on recovery.
  it('returns direct Hyperliquid orders when labels RPC fails, preserves known labels and types, and retries missing IDs on recovery (project-state#5683)', async () => {
    const abId = '0x000000000000000000000000000000ab';
    const cdId = '0x000000000000000000000000000000cd';
    const marketId = '0x00000000000000000000000000000013';
    const fullFetch: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify(VENUE[String(body.type)] ?? null), { status: 200 });
    });
    const asOfOrders = z.object({ venueId: z.string(), asOf: z.string(), value: z.array(venueOrderSchema) });
    const asOfOrder = z.object({ venueId: z.string(), asOf: z.string(), value: venueOrderSchema.nullable() });
    const historySchema = z.object({
      venueId: z.string(),
      asOf: z.string(),
      orders: z.array(z.object({ order: venueOrderSchema })),
      next: z.string().nullable(),
    });

    // Cold outage: labels RPC fails from the start -> live venue orders still return without throwing away the exchange answer.
    let fail = true;
    let recovered = false;
    const labelsRpc = vi.fn<OwnOrderLabels>(async () => {
      if (fail) return { ok: false, reason: 'unreachable', code: 'edge.upstream_unavailable', message: 'TEST svc-trade down', status: 502 };
      return {
        ok: true,
        data: {
          labels: new Map([[abId, 'my-dip-buy'], ...(recovered ? ([[cdId, 'second-label']] as const) : [])]),
          types: new Map([
            [abId, 'limit'],
            [marketId, 'market'],
          ]),
        },
      };
    });
    const reader = walletReader({ venueId: 'hyperliquid-testnet', ...NAMED }, fullFetch, labelsRpc);

    const openDown = await reader.read('openOrders', OWNER, asOfOrders);
    expect(openDown.ok).toBe(true);
    expect(openDown.ok && openDown.data.value).toHaveLength(2);

    const singleDown = await reader.read('orderByClientId', OWNER, asOfOrder, abId);
    expect(singleDown.ok).toBe(true);
    expect(singleDown.ok && singleDown.data.value?.venueClientOrderId).toBe(abId);

    const histDown = await reader.read('orderHistory', OWNER, historySchema, {});
    expect(histDown.ok).toBe(true);
    expect(histDown.ok && histDown.data.orders).toHaveLength(3);

    // Service recovers -> missing IDs were NOT marked seen and degraded history was NOT cached,
    // so a cursor page read (`before`) within 5s still fetches fresh labels instead of reusing unlabelled history.
    fail = false;
    const histCursorUp = await reader.read('orderHistory', OWNER, historySchema, { before: marketId });
    expect(histCursorUp.ok && histCursorUp.data.orders.find((o) => o.order.venueClientOrderId === abId)?.order.label).toBe('my-dip-buy');
    const openUp = await reader.read('openOrders', OWNER, asOfOrders);
    expect(openUp.ok && openUp.data.value.find((o) => o.venueClientOrderId === abId)?.label).toBe('my-dip-buy');
    const histUp = await reader.read('orderHistory', OWNER, historySchema, {});
    expect(histUp.ok && histUp.data.orders.find((o) => o.order.venueClientOrderId === marketId)?.order.type).toBe('market');

    // Submit clears seen (forgetOwnReads), then svc-trade dies again -> previously known labels & types for this owner stay intact!
    reader.forgetOwnReads('order');
    fail = true;
    const openDegraded = await reader.read('openOrders', OWNER, asOfOrders);
    expect(openDegraded.ok && openDegraded.data.value.find((o) => o.venueClientOrderId === abId)?.label).toBe('my-dip-buy');
    const histDegraded = await reader.read('orderHistory', OWNER, historySchema, {});
    expect(histDegraded.ok && histDegraded.data.orders.find((o) => o.order.venueClientOrderId === marketId)?.order.type).toBe('market');

    // Another owner reading during the outage must NEVER inherit OWNER's cached labels/types.
    const OTHER_OWNER = '0x00000000000000000000000000000000000000BB';
    const otherDown = await reader.read('openOrders', OTHER_OWNER, asOfOrders);
    expect(otherDown.ok && otherDown.data.value.find((o) => o.venueClientOrderId === abId)?.label).toBeNull();

    // Service recovers again -> new label for cdId is fetched on retry.
    fail = false;
    recovered = true;
    const openRecovered = await reader.read('openOrders', OWNER, asOfOrders);
    expect(openRecovered.ok && openRecovered.data.value.find((o) => o.venueClientOrderId === cdId)?.label).toBe('second-label');
  });
});
