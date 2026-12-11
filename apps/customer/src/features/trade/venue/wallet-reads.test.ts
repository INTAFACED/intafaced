import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { venueApi } from '../venue-api';

// Where the door names the venue's public read endpoint, a person's own fills, balances, positions, open orders and
// orders by client id are read from this browser, so they count against the person's IP and not the box's;
// everything else reads through the door. The person's own order labels come from the door's record, not the venue.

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

/** The venue's own answers, by request type (TEST figures). */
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
  /** Three orders as the venue keeps them, oldest first here: the reader lists them newest placed first. */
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
};

/** The person's own labels, as the door's record answers them (TEST). */
const LABELS = [{ venueClientOrderId: '0x000000000000000000000000000000ab', label: 'my-dip-buy' }];
/** The type the person placed each order as, from the door's record: the venue recorded 0x…13, a market order, as a limit. */
const TYPES = [
  { venueClientOrderId: '0x000000000000000000000000000000ab', type: 'limit' },
  { venueClientOrderId: '0x00000000000000000000000000000013', type: 'market' },
];

/** A door that answers its status and counts every other read it is asked. */
function door(status: unknown) {
  const asked: string[] = [];
  const api = createApiClient({
    fetch: async (input) => {
      const path = new URL(String(input), 'http://app.test').pathname.replace(/^\/api\/v1/, '');
      if (path === '/venue/status') return Response.json(status);
      if (path === '/venue/submit') return Response.json({});
      asked.push(path);
      if (path === '/api/trade/trpc/venueOrderLabels.list') return Response.json({ result: { data: { labels: LABELS, types: TYPES } } });
      return Response.json({ venueId: 'hyperliquid-testnet', value: [], asOf: new Date(0).toISOString() });
    },
  });
  return { api, asked };
}

/** The test network, answering by request type, with every request it was sent. */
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

afterEach(() => vi.unstubAllGlobals());

describe("the desk's own-wallet reads", () => {
  it('go from this browser to the venue the door names, by the owner address, and read as the door would answer', async () => {
    const sent = testNetwork();
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const read = await venueApi(api).balances(OWNER);
    expect(asked).toEqual([]);
    expect(new Set(sent.map((s) => s.url))).toEqual(new Set(['https://api.hyperliquid-testnet.xyz/info']));
    // The account's mode too: only a standard account's perp USDC is a balance beside spot USDC (#14919).
    expect([...sent.map((s) => s.body)].sort((x, y) => String(x.type).localeCompare(String(y.type)))).toEqual([
      { type: 'clearinghouseState', user: OWNER.toLowerCase() },
      { type: 'spotClearinghouseState', user: OWNER.toLowerCase() },
      { type: 'userAbstraction', user: OWNER.toLowerCase() },
    ]);
    expect(read.ok && read.data.value).toEqual([
      { asset: 'USDC', free: '30', locked: '10', total: '40' },
      { asset: 'USDC-PERP', free: '100.25', locked: '25.25', total: '125.5' },
    ]);
  });

  it("the account's mode, from this browser too: the venue's default mode is standard, spot and perps USDC apart", async () => {
    const sent = testNetwork();
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const read = await venueApi(api).accountMode(OWNER);
    expect(asked).toEqual([]);
    expect(sent.map((s) => s.body.type).sort()).toEqual(['clearinghouseState', 'spotClearinghouseState', 'userAbstraction']);
    expect(read.ok && read.data.value).toEqual({
      mode: 'standard',
      spot: [{ asset: 'USDC', free: '30', locked: '10', total: '40' }],
      perps: [{ asset: 'USDC', free: '100.25', locked: '25.25', total: '125.5' }],
      actions: null,
    });
  });

  it("the account's margin summary, from this browser and none through the door (#12857)", async () => {
    const sent = testNetwork();
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const read = await venueApi(api).accountSummary(OWNER);
    expect(asked).toEqual([]);
    expect(sent.map((s) => s.body)).toEqual([
      { type: 'clearinghouseState', user: OWNER.toLowerCase() },
      { type: 'userAbstraction', user: OWNER.toLowerCase() },
    ]);
    expect(read.ok && read.data.value).toMatchObject({ equity: '125.5', free: '100.25', usedMargin: '0', maintenanceMargin: '12.55' });
    const plain = door(STATUS);
    await venueApi(plain.api).accountSummary(OWNER);
    expect(plain.asked).toEqual(['/venue/account-summary']);
  });

  it("the account's value history, every range from one read in this browser and none through the door (#12839)", async () => {
    const sent = testNetwork();
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const venue = venueApi(api);
    const [day, all] = await Promise.all([venue.accountHistory(OWNER, 'day'), venue.accountHistory(OWNER, 'all')]);
    expect(asked).toEqual([]);
    expect(sent.map((s) => s.body)).toEqual([{ type: 'portfolio', user: OWNER.toLowerCase() }]);
    expect(day.ok && day.data.value).toMatchObject({
      range: 'day',
      asset: 'USDC-PERP',
      accountValue: { known: true, value: [{ value: '120' }, { value: '125.5' }] },
      pnl: { known: true, value: [{ value: '0' }, { value: '5.5' }] },
    });
    expect(all.ok && all.data.value).toMatchObject({ range: 'all', pnl: { known: true, value: [{ value: '0' }, { value: '25.5' }] } });
    const plain = door(STATUS);
    await venueApi(plain.api).accountHistory(OWNER, 'day');
    expect(plain.asked).toEqual(['/venue/account-history']);
  });

  it('funding payments come from this browser, asked from the hour so polls share one read; leverage, isolated margin and fee tier too', async () => {
    const sent = testNetwork();
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const venue = venueApi(api);
    const since = '2026-11-20T10:17:42.000Z';
    const read = await venue.fundingPayments(OWNER, since);
    expect(asked).toEqual([]);
    expect(sent.map((s) => s.body)).toEqual([
      { type: 'userFunding', user: OWNER.toLowerCase(), startTime: Date.parse('2026-11-20T10:00:00.000Z') },
    ]);
    expect(read.ok && read.data.value).toEqual([]);
    // With no market named, each is refused in the door's words before anything is read; none goes through the door.
    for (const r of [await venue.leverage(OWNER, ''), await venue.isolatedMargin(OWNER, { symbol: '' })])
      expect(r).toMatchObject({ ok: false, code: 'trade.venue_request_invalid', status: 400 });
    expect(asked).toEqual([]);
    const plain = door(STATUS);
    const throughDoor = venueApi(plain.api);
    await throughDoor.fundingPayments(OWNER, since);
    await throughDoor.leverage(OWNER, 'ETH-PERP');
    await throughDoor.isolatedMargin(OWNER, { symbol: 'ETH-PERP' });
    await throughDoor.feeTier(OWNER);
    expect(plain.asked).toEqual(['/venue/funding-payments', '/venue/leverage', '/venue/isolated-margin', '/venue/fee-tier']);
  });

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
    // All three read again, fresh.
    expect(sent).toHaveLength(6);
  });

  it("open orders and an order by client id come from this browser, with the labels from the door's record", async () => {
    const sent = testNetwork();
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const venue = venueApi(api);
    const open = await venue.openOrders(OWNER);
    expect(sent.map((s) => s.body)).toContainEqual({ type: 'frontendOpenOrders', user: OWNER.toLowerCase() });
    expect(open.ok && open.data.value.map((o) => [o.venueClientOrderId, o.label, o.origin, o.status])).toEqual([
      ['0x000000000000000000000000000000ab', 'my-dip-buy', 'user', 'open'],
      ['0x000000000000000000000000000000cd', null, 'user', 'open'],
    ]);
    const one = await venue.orderByClientId(OWNER, '0x000000000000000000000000000000ab');
    expect(sent.map((s) => s.body)).toContainEqual({
      type: 'orderStatus',
      user: OWNER.toLowerCase(),
      oid: '0x000000000000000000000000000000ab',
    });
    expect(one.ok && one.data.value && [one.data.value.label, one.data.value.status]).toEqual(['my-dip-buy', 'canceled']);
    // Only the labels went through the door, once: the second read's order was already covered by the kept list.
    expect(asked).toEqual(['/api/trade/trpc/venueOrderLabels.list']);
    // The person's own signed action may set a label: the next order read asks for the labels again.
    await venue.submit('order:test:1', { digest: '0x01', signature: '0x02', signedBy: OWNER });
    await venue.openOrders(OWNER);
    expect(asked).toEqual(['/api/trade/trpc/venueOrderLabels.list', '/api/trade/trpc/venueOrderLabels.list']);
  });

  it('open orders and orders by client id read through the door for another venue or a door that names no wallet reads', async () => {
    const sent = testNetwork();
    const named = door({ ...STATUS, walletReads: NAMED });
    await venueApi(named.api).ordersByClientIdOn('test-venue', OWNER, '0x000000000000000000000000000000ab');
    expect(named.asked).toEqual(['/venue/orders/by-client-id']);
    const plain = door(STATUS);
    await venueApi(plain.api).openOrders(OWNER);
    await venueApi(plain.api).orderByClientId(OWNER, '0x000000000000000000000000000000ab');
    expect(plain.asked).toEqual(['/venue/orders/open', '/venue/orders/by-client-id']);
    expect(sent).toEqual([]);
  });

  it("the order history comes from this browser, paged and filtered as the door pages it, with the door's labels", async () => {
    const sent = testNetwork();
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const venue = venueApi(api);
    const first = await venue.orderHistory(OWNER, { limit: '20' });
    expect(sent.map((s) => s.body)).toContainEqual({ type: 'historicalOrders', user: OWNER.toLowerCase() });
    // Each order in the type the person placed it as, from the door's record; one placed elsewhere keeps the venue's word.
    expect(
      first.ok && first.data.orders.map((r) => [r.order.venueClientOrderId, r.order.status, r.order.type, r.order.label, r.placedAt]),
    ).toEqual([
      ['0x00000000000000000000000000000013', 'filled', 'market', null, new Date(1795435180000).toISOString()],
      ['0x00000000000000000000000000000012', 'filled', 'limit', null, new Date(1795435150000).toISOString()],
      ['0x000000000000000000000000000000ab', 'canceled', 'limit', 'my-dip-buy', new Date(1795435100000).toISOString()],
    ]);
    expect(first.ok && first.data.next).toBeNull();
    // A filter, and a page marker naming the order the page before ended on.
    const buys = await venue.orderHistory(OWNER, { side: 'buy', before: '0x00000000000000000000000000000013', limit: '20' });
    expect(buys.ok && buys.data.orders.map((r) => r.order.venueClientOrderId)).toEqual(['0x000000000000000000000000000000ab']);
    // Only the labels went through the door: the venue's history was read from this browser.
    expect(asked).toEqual(['/api/trade/trpc/venueOrderLabels.list']);
  });

  it("an order-history filter or page marker that can't be used is refused 400 in the door's words, reading nothing", async () => {
    const sent = testNetwork();
    const { api, asked } = door({ ...STATUS, walletReads: NAMED });
    const venue = venueApi(api);
    expect(await venue.orderHistory(OWNER, { side: 'up' })).toMatchObject({
      ok: false,
      code: 'trade.invalid_filter',
      status: 400,
      message: 'side “up” isn’t a choice we know: buy or sell',
    });
    expect(sent).toEqual([]);
    expect(await venue.orderHistory(OWNER, { before: '0x000000000000000000000000000000ff' })).toMatchObject({
      ok: false,
      code: 'trade.invalid_cursor',
      status: 400,
    });
    expect(asked).toEqual(['/api/trade/trpc/venueOrderLabels.list']);
  });

  it('the order history reads through the door for a door that names no wallet reads', async () => {
    const sent = testNetwork();
    const plain = door(STATUS);
    await venueApi(plain.api).orderHistory(OWNER, { limit: '20' });
    expect(plain.asked).toEqual(['/venue/orders/history']);
    expect(sent).toEqual([]);
  });

  it("a venue's refusal is the door's refusal: venue down is unreachable, with its code", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('down', { status: 503 })),
    );
    const { api } = door({ ...STATUS, walletReads: NAMED });
    const read = await venueApi(api).positions(OWNER);
    expect(read).toMatchObject({ ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', status: 503 });
  });

  it("a read the venue's rate limit holds is held, not down, and names none of the venue's reads (#13357)", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('busy', { status: 429 })),
    );
    const { api } = door({ ...STATUS, walletReads: NAMED });
    // The refused read is tried once more when the venue's rate-limit hold ends (at most a minute).
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const reading = venueApi(api).positions(OWNER);
      await vi.advanceTimersByTimeAsync(60_000);
      const read = await reading;
      expect(read).toEqual({ ok: false, reason: 'unreachable', code: 'trade.venue.reads_held', message: '', status: 429 });
    } finally {
      vi.useRealTimers();
    }
  });
});
