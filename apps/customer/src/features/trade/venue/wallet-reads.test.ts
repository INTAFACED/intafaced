import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { keptHere } from '../../../shared/kept-here';
import { venueApi } from '../venue-api';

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
  const api = createApiClient({
    fetch: async (input) => {
      const path = new URL(String(input), 'http://app.test').pathname.replace(/^\/api\/v1/, '');
      if (path === '/venue/status') return told.then(() => Response.json(status));
      if (path === '/venue/submit') return Response.json({});
      asked.push(path);
      if (path === '/api/trade/trpc/venueOrderLabels.list') return Response.json({ result: { data: { labels: LABELS, types: TYPES } } });
      return Response.json({ venueId: 'hyperliquid-testnet', value: [], asOf: new Date(0).toISOString() });
    },
  });
  return { api, asked };
}

function testNetwork() {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const fetchMock = vi.fn(async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    sent.push({ url, body });
    return new Response(JSON.stringify(VENUE[String(body.type)] ?? null), { status: 200 });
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
});
