import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type PlaceUserOrderIntent, type PreparedVenueAction, type UserVenueAccount } from '@intafaced/venue-contracts';
import type { FetchLike } from './core.js';
import { isJourneyRead, journeyRead } from './journey-read.js';
import {
  NotRecordedError,
  parseRecording,
  recordingFetch,
  replayRecording,
  traderRecording,
  type HlRecordedCall,
  type HlRecording,
} from './recorded.js';
import { typedDataDigest, type HlTypedData, type L1TypedData } from './signing.js';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue } from './venue.js';

// A live run's answers, kept with the trader as <trader>, are answered again to a run of the same steps by
// another TEST wallet, its own address and order ids written in; a request the recording has no answer for is refused
// and listed, never given another request's answer. The "test network" here is a fake: no test reaches the internet.

const a = parseAmount;
const key = (label: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST hl replay ${label}`)));
const liveKey = key('live trader');
const replayKey = key('replay trader');
const accountOf = (k: typeof liveKey): UserVenueAccount => ({
  venueId: HL_TESTNET_VENUE_ID,
  owner: k.address.toLowerCase(),
  subAccount: null,
});

function order(clientOrderKey: string, price = '2000'): PlaceUserOrderIntent {
  return {
    kind: 'place_order',
    symbol: 'ETH-PERP',
    side: 'buy',
    type: 'limit',
    amount: a('0.5'),
    price: a(price),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey,
    builderFee: null,
  };
}

async function sign(k: typeof liveKey, prepared: PreparedVenueAction) {
  const typed = prepared.typedData as HlTypedData;
  const signature =
    typed.primaryType === 'Agent' ? await k.signTypedData(typed as L1TypedData) : await k.sign({ hash: typedDataDigest(typed) });
  return { digest: prepared.digest, signature, signedBy: k.address.toLowerCase() };
}

/** The fake test network: one trader's spot USDC, and the one order once placed, resting. */
function fakeTestNetwork(): FetchLike {
  let resting: string | null = null;
  const answer = (path: string, body: Record<string, unknown>): unknown => {
    if (path === '/exchange') {
      resting = (body.action as { orders: { c: string }[] }).orders[0]!.c;
      return { status: 'ok', response: { type: 'order', data: { statuses: [{ resting: { oid: 91, cloid: resting } }] } } };
    }
    const open = {
      coin: 'ETH',
      side: 'B',
      limitPx: '2000',
      sz: '0.5',
      origSz: '0.5',
      oid: 91,
      cloid: resting,
      tif: 'Gtc',
      orderType: 'Limit',
      reduceOnly: false,
    };
    switch (body.type) {
      case 'meta':
        return { universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25 }] };
      case 'spotMeta':
        return { tokens: [{ name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 }], universe: [] };
      case 'spotClearinghouseState':
        return { balances: [{ coin: 'USDC', token: 0, total: '5000', hold: resting ? '1000' : '0', entryNtl: '0' }] };
      case 'clearinghouseState':
        return { marginSummary: { accountValue: '0' }, withdrawable: '0', assetPositions: [], time: 1 };
      case 'orderStatus':
        return resting ? { status: 'order', order: { status: 'open', statusTimestamp: 1, order: open } } : { status: 'unknownOid' };
      case 'activeAssetData':
        return { leverage: { type: 'cross', value: 10 } };
      case 'frontendOpenOrders':
        return resting ? [{ ...open, timestamp: 1 }] : [];
      default:
        throw new Error(`the fake test network has no ${String(body.type)}`);
    }
  };
  return async (url, init) => {
    const text = JSON.stringify(answer(new URL(url).pathname, JSON.parse(init.body) as Record<string, unknown>));
    return { ok: true, status: 200, text: async () => text };
  };
}

const venueWith = (fetch: FetchLike) => new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch, timeoutMs: 2_000 });

/** The steps: read the balance, place one order, read the open orders and the balance again. */
async function steps(venue: HyperliquidTestnetUserVenue, k: typeof liveKey, orderKey: string, price = '2000') {
  const account = accountOf(k);
  const before = (await venue.balances(account)).value;
  const prepared = await venue.prepare(account, { role: 'owner', address: account.owner }, order(orderKey, price));
  const outcome = await venue.submit(prepared, await sign(k, prepared));
  const open = (await venue.openOrders(account)).value;
  const after = (await venue.balances(account)).value;
  return { before, outcome, open, after, cloid: prepared.venueClientOrderId };
}

async function record(): Promise<{ recording: HlRecording; live: Awaited<ReturnType<typeof steps>> }> {
  const calls: HlRecordedCall[] = [];
  const live = await steps(venueWith(recordingFetch(fakeTestNetwork(), calls)), liveKey, 'order:live-run:desk:1');
  // Through its file, as the stack keeps it.
  const recording = parseRecording(JSON.parse(JSON.stringify(traderRecording(calls, liveKey.address, 'TEST'))));
  return { recording, live };
}

describe('a recorded run of the venue journeys (hl-recorded)', () => {
  it('keeps every call with the trader as <trader>, no signature, and the address never the key', async () => {
    const { recording, live } = await record();
    expect(live.outcome.definite && live.outcome.accepted).toBe(true);
    const text = JSON.stringify(recording);
    expect(recording.trader).toBe('<trader>');
    expect(text).not.toContain(liveKey.address.toLowerCase().slice(2));
    expect(text).not.toContain('"signature"');
    expect(recording.calls.filter((c) => c.path === '/exchange')).toHaveLength(1);
  });

  it("drops each spot token's tokenId, which the adapter never reads and a secret scanner takes for a key, and keeps the rest", () => {
    const id = `0x${'ab'.repeat(16)}`;
    const token = { name: 'USDC', index: 0, szDecimals: 8, tokenId: id };
    const calls: HlRecordedCall[] = [
      {
        path: '/info',
        request: { type: 'spotMeta' },
        status: 200,
        answer: { tokens: [token], universe: [{ name: 'X', tokens: [0, 0], index: 0 }] },
        source: 'testnet',
      },
      {
        path: '/info',
        request: { type: 'spotMetaAndAssetCtxs' },
        status: 200,
        answer: [{ tokens: [token], universe: [] }, [{ markPx: '1' }]],
        source: 'testnet',
      },
      { path: '/info', request: { type: 'meta' }, status: 200, answer: { tokenId: id }, source: 'testnet' },
    ];
    const [spot, both, other] = traderRecording(calls, liveKey.address, 'TEST').calls.map((c) => c.answer);
    expect(spot).toEqual({ tokens: [{ name: 'USDC', index: 0, szDecimals: 8 }], universe: [{ name: 'X', tokens: [0, 0], index: 0 }] });
    expect(both).toEqual([{ tokens: [{ name: 'USDC', index: 0, szDecimals: 8 }], universe: [] }, [{ markPx: '1' }]]);
    expect(other).toEqual({ tokenId: id });
    expect(calls[0]!.answer).toEqual({ tokens: [token], universe: [{ name: 'X', tokens: [0, 0], index: 0 }] });
  });

  it('another wallet replaying the same steps gets the same answers, its own address and order id written in', async () => {
    const { recording, live } = await record();
    const fetch = replayRecording(recording, { trader: replayKey.address });
    const again = await steps(venueWith(fetch), replayKey, 'order:replay-run:desk:7');
    expect(again.cloid).not.toBe(live.cloid);
    expect(again.before).toEqual(live.before);
    expect(again.after).toEqual(live.after);
    expect(again.after.find((b) => b.asset === 'USDC')!.locked).toEqual(a('1000'));
    expect(again.outcome.definite && again.outcome.accepted).toBe(true);
    expect(again.open.map((o) => o.venueClientOrderId)).toEqual([venueClientOrderId(HL_TESTNET_VENUE_ID, 'order:replay-run:desk:7')]);
    expect(fetch.misses).toEqual([]);
  });

  it('a planted wrong balance in the recording is what the replay answers, so a step checking it fails', async () => {
    const { recording, live } = await record();
    const planted = JSON.parse(JSON.stringify(recording)) as HlRecording;
    const first = planted.calls.find((c) => (c.request as { type?: string }).type === 'spotClearinghouseState')!;
    (first.answer as { balances: { total: string }[] }).balances[0]!.total = '4999';
    const again = await steps(venueWith(replayRecording(planted, { trader: replayKey.address })), replayKey, 'order:replay-run:desk:8');
    expect(again.before).not.toEqual(live.before);
    expect(again.before.find((b) => b.asset === 'USDC')!.total).toEqual(a('4999'));
  });

  it('a write that is not the next recorded one, and a read never recorded, are refused and listed, never answered', async () => {
    const { recording } = await record();
    const fetch = replayRecording(recording, { trader: replayKey.address });
    const venue = venueWith(fetch);
    const account = accountOf(replayKey);
    // Another price is another write: refused, and the adapter reads its answer as lost (definite: false), never a fill.
    const prepared = await venue.prepare(account, { role: 'owner', address: account.owner }, order('order:replay-run:desk:9', '1999'));
    expect((await venue.submit(prepared, await sign(replayKey, prepared))).definite).toBe(false);
    await expect(venue.orderHistory(account)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    expect(fetch.misses.map((m) => m.path)).toEqual(['/exchange', '/info']);
    await expect(
      fetch('https://api.hyperliquid-testnet.xyz/info', {
        method: 'POST',
        headers: {},
        body: '{"type":"allMids"}',
        signal: AbortSignal.timeout(1_000),
      }),
    ).rejects.toBeInstanceOf(NotRecordedError);
  });

  it("only an account the replay was asked about before the run began is another account's; one first asked after is the run's", async () => {
    const { recording } = await record();
    const fetch = replayRecording(recording, { trader: replayKey.address });
    const ask = (body: unknown) =>
      fetch('https://api.hyperliquid-testnet.xyz/info', {
        method: 'POST',
        headers: {},
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(1_000),
      });
    const address = (seed: string) => privateKeyToAccount(keccak256(toHex(seed))).address;
    // An account the stack already held, read before this run's trader asked anything: refused, and another account's.
    const stranger = address('another file on the stack');
    await expect(ask({ type: 'frontendOpenOrders', user: stranger })).rejects.toBeInstanceOf(NotRecordedError);
    // The run starts with its trader's first read.
    await ask({ type: 'clearinghouseState', user: replayKey.address }).catch(() => undefined);
    await expect(ask({ type: 'clearinghouseState', user: stranger })).rejects.toBeInstanceOf(NotRecordedError);
    // An address first asked about once the run has started (a wrong or invented one): the run's own miss.
    await expect(ask({ type: 'frontendOpenOrders', user: address('a wrong address') })).rejects.toBeInstanceOf(NotRecordedError);
    // The run's own trader, and a read naming no account, asking what the recording never holds.
    await expect(ask({ type: 'userFillsByTime', user: replayKey.address, startTime: 1, aggregateByTime: true })).rejects.toBeInstanceOf(
      NotRecordedError,
    );
    await expect(ask({ type: 'allMids' })).rejects.toBeInstanceOf(NotRecordedError);
    // The trader's own read above is recorded, so it is no miss.
    expect(fetch.misses.map((m) => m.otherAccount)).toEqual([true, true, false, false, false]);
  });

  it('a read answers the state its epoch settled on, however often it is asked; a read first recorded later has none', async () => {
    const { recording } = await record();
    const venue = venueWith(replayRecording(recording, { trader: replayKey.address }));
    const account = accountOf(replayKey);
    for (let i = 0; i < 3; i++) expect((await venue.balances(account)).value.find((b) => b.asset === 'USDC')!.locked).toEqual(a('0'));
    await expect(venue.openOrders(account)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
  });

  it("a recording made for <trader> refuses to replay without the run's trader address", async () => {
    const { recording } = await record();
    expect(() => replayRecording(recording)).toThrow(/needs the trader address/);
    expect(() => replayRecording(recording, { trader: 'not-an-address' })).toThrow(/needs the trader address/);
  });

  it("a replayed session approval names this run's agent and expiry, so the agent list after it shows this run's session", async () => {
    // A trading session approves a key made fresh each run, valid until a time from the run's clock: neither is what the
    // live run approved. The approval is the recorded one with both paired, and the agent list answered after it names
    // the current agent and expiry; a different agent name is another approval, refused.
    const RECORDED_AGENT = '0xe0fa1cf753fd8597c3ea662e0b262116606c2513';
    const CURRENT_AGENT = '0x2a777840ffa089460dde7d8d557c0df1ca06f431';
    const approve = (agentAddress: string, agentName: string, nonce: number) => ({
      action: { type: 'approveAgent', signatureChainId: '0x66eee', hyperliquidChain: 'Testnet', agentAddress, agentName, nonce },
      nonce,
      vaultAddress: null,
    });
    const agents = { type: 'extraAgents', user: '<trader>' };
    const recording = parseRecording({
      label: 'TEST',
      note: 'TEST',
      trader: '<trader>',
      calls: [
        { path: '/info', request: agents, status: 200, answer: [], source: 'testnet' },
        {
          path: '/exchange',
          request: approve(RECORDED_AGENT, 'trading-session valid_until 1795862074406', 1795833274410),
          status: 200,
          answer: { status: 'ok', response: { type: 'default' } },
          source: 'testnet',
        },
        {
          path: '/info',
          request: agents,
          status: 200,
          answer: [{ name: 'trading-session', address: RECORDED_AGENT, validUntil: 1795862074406 }],
          source: 'testnet',
        },
      ],
    });
    const trader = replayKey.address.toLowerCase();
    const post = async (fetch: FetchLike, path: string, body: unknown) =>
      JSON.parse(
        await (
          await fetch(`https://api.hyperliquid-testnet.xyz${path}`, {
            method: 'POST',
            headers: {},
            body: JSON.stringify(body),
            signal: new AbortController().signal,
          })
        ).text(),
      );
    const replay = replayRecording(recording, { trader });
    const listed = { type: 'extraAgents', user: trader };
    expect(await post(replay, '/info', listed)).toEqual([]);
    await expect(
      post(replay, '/exchange', approve(CURRENT_AGENT, 'another-name valid_until 1795950000000', 1795921000000)),
    ).rejects.toThrow(NotRecordedError);
    expect(await post(replay, '/exchange', approve(CURRENT_AGENT, 'trading-session valid_until 1795950000000', 1795921000000))).toEqual({
      status: 'ok',
      response: { type: 'default' },
    });
    expect(await post(replay, '/info', listed)).toEqual([{ name: 'trading-session', address: CURRENT_AGENT, validUntil: 1795950000000 }]);
  });
});

describe('recording a read that comes back while a write is in flight', () => {
  // The live test network applies a write before its answer reaches us, so a poll answered meanwhile can already show it.
  // Kept before the write, a replay would answer that poll at the epoch before the write is sent: J-derivatives-03 #1's
  // check for a resting take profit then found its own take profit, not yet sent, and refused it.
  const INFO = 'https://api.hyperliquid-testnet.xyz/info';
  const EXCHANGE = 'https://api.hyperliquid-testnet.xyz/exchange';
  const reply = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  const write = JSON.stringify({ action: { type: 'order', orders: [{ c: `0x${'ab'.repeat(16)}` }] }, nonce: 1 });
  const read = JSON.stringify({ type: 'frontendOpenOrders', user: `0x${'11'.repeat(20)}` });
  const sent = (body: string) => ({ method: 'POST', headers: {}, body, signal: new AbortController().signal });

  function network() {
    let applied = false;
    let answerWrite: () => void = () => {};
    const fetch: FetchLike = async (url) => {
      if (new URL(url).pathname === '/exchange') {
        applied = true;
        await new Promise<void>((resolve) => (answerWrite = resolve));
        return reply({ status: 'ok' });
      }
      return reply(applied ? [{ orderType: 'Take Profit Market' }] : []);
    };
    return { fetch, answerWrite: () => answerWrite() };
  }

  it('keeps such a read after the write, so no replayed read before the write sees what the write did', async () => {
    const net = network();
    const calls: HlRecordedCall[] = [];
    const fetch = recordingFetch(net.fetch, calls);
    await fetch(INFO, sent(read));
    const placing = fetch(EXCHANGE, sent(write));
    const during = await (await fetch(INFO, sent(read))).text();
    expect(JSON.parse(during)).toEqual([{ orderType: 'Take Profit Market' }]);
    expect(calls.map((c) => c.path)).toEqual(['/info']);
    net.answerWrite();
    await placing;
    await fetch(INFO, sent(read));
    expect(calls.map((c) => [c.path, c.answer])).toEqual([
      ['/info', []],
      ['/exchange', { status: 'ok' }],
      ['/info', [{ orderType: 'Take Profit Market' }]],
      ['/info', [{ orderType: 'Take Profit Market' }]],
    ]);

    const replay = replayRecording({ label: 'TEST', note: 'TEST', calls });
    expect(JSON.parse(await (await replay(INFO, sent(read))).text())).toEqual([]);
    await replay(EXCHANGE, sent(write));
    expect(JSON.parse(await (await replay(INFO, sent(read))).text())).toEqual([{ orderType: 'Take Profit Market' }]);
    expect(replay.misses).toEqual([]);
  });

  it('keeps what came back during a write that got no answer, after it, and passes the failure on', async () => {
    const calls: HlRecordedCall[] = [];
    let fail: (err: Error) => void = () => {};
    const fetch = recordingFetch(async (url) => {
      if (new URL(url).pathname === '/exchange') return new Promise((_, reject) => (fail = reject));
      return reply([]);
    }, calls);
    const placing = fetch(EXCHANGE, sent(write));
    await fetch(INFO, sent(read));
    expect(calls).toEqual([]);
    fail(new Error('timeout'));
    await expect(placing).rejects.toThrow('timeout');
    expect(calls.map((c) => c.path)).toEqual(['/info']);
  });
});

describe('replaying a write priced from a book that moved between two polls', () => {
  // Live, a desk can price its close from a book the service still keeps from the poll before the last cancel (bid
  // 1627.9; a kept read reaches no network, so nothing records it again) and send p 1465.2, 10% under that bid. The
  // recording's only book after that cancel has bid 1627.1, which is what the replay answers, so the replayed desk sends
  // p 1464.4, which is not the recorded write's price.
  const INFO = 'https://api.hyperliquid-testnet.xyz/info';
  const EXCHANGE = 'https://api.hyperliquid-testnet.xyz/exchange';
  const sent = (body: unknown) => ({ method: 'POST', headers: {}, body: JSON.stringify(body), signal: new AbortController().signal });
  const BOOK = { type: 'l2Book', coin: 'ETH' };
  const book = (bid: string, ask: string) => ({
    coin: 'ETH',
    time: 1,
    levels: [[{ px: bid, sz: '1', n: 1 }], [{ px: ask, sz: '1', n: 1 }]],
  });
  const CANCEL = { action: { type: 'cancelByCloid', cancels: [{ asset: 4, cloid: `0x${'c1'.repeat(16)}` }] }, nonce: 1 };
  const close = (p: string, s = '0.0074') => ({
    action: {
      type: 'order',
      orders: [{ a: 4, b: false, p, s, r: true, t: { limit: { tif: 'Ioc' } }, c: `0x${'e7'.repeat(16)}` }],
      grouping: 'na',
    },
    nonce: 2,
  });
  const FILLED = {
    status: 'ok',
    response: { type: 'order', data: { statuses: [{ filled: { totalSz: '0.0074', avgPx: '1627.1', oid: 7 } }] } },
  };
  const call = (path: '/info' | '/exchange', request: unknown, answer: unknown): HlRecordedCall => ({
    path,
    request,
    status: 200,
    answer,
    source: 'testnet',
  });
  const recording: HlRecording = {
    label: 'TEST',
    note: 'TEST',
    calls: [
      call('/info', BOOK, book('1627.9', '1628.8')),
      call('/exchange', CANCEL, { status: 'ok' }),
      call('/info', BOOK, book('1627.1', '1628.8')),
      call('/exchange', close('1465.2'), FILLED),
    ],
  };

  async function replayClose(p: string, s?: string) {
    const replay = replayRecording(recording);
    await replay(INFO, sent(BOOK));
    await replay(EXCHANGE, sent(CANCEL));
    const bid = (JSON.parse(await (await replay(INFO, sent(BOOK))).text()) as ReturnType<typeof book>).levels[0]![0]!.px;
    expect(bid).toBe('1627.1');
    const answer = await replay(EXCHANGE, sent(close(p, s))).then(
      async (r) => JSON.parse(await r.text()) as unknown,
      (err: unknown) => err,
    );
    return { answer, misses: replay.misses };
  }

  it('answers the recorded write when its price stands to the book the replay answered as the recorded price stood to a recorded book', async () => {
    // 1464.4 is 10% under 1627.1 on the price rule, as 1465.2 is 10% under 1627.9.
    expect(await replayClose('1464.4')).toEqual({ answer: FILLED, misses: [] });
  });

  it('refuses a price no recorded book accounts for, and a write that differs in anything but its price', async () => {
    const off = await replayClose('1460');
    expect(off.answer).toBeInstanceOf(NotRecordedError);
    expect(off.misses.map((m) => m.path)).toEqual(['/exchange']);
    const bigger = await replayClose('1464.4', '0.0075');
    expect(bigger.answer).toBeInstanceOf(NotRecordedError);
  });

  // J-derivatives-03's 4 Dec run read its book once (bid 1627.9 then), then approved an agent and set a leverage, then
  // priced its close from that read. The replay answers that epoch's last book (bid 1627.5), and a later one by the close.
  const AGENT = { action: { type: 'approveAgent', agentAddress: `0x${'a9'.repeat(20)}` }, nonce: 3 };
  const LEVERAGE = { action: { type: 'updateLeverage', asset: 4, isCross: true, leverage: 3 }, nonce: 4 };
  async function replayAfter(first: readonly [string, ...string[]], later: string, p: string) {
    const replay = replayRecording({
      label: 'TEST',
      note: 'TEST',
      calls: [
        ...first.map((bid) => call('/info', BOOK, book(bid, '1628.8'))),
        call('/exchange', AGENT, { status: 'ok' }),
        call('/exchange', LEVERAGE, { status: 'ok' }),
        call('/info', BOOK, book(later, '1628.8')),
        call('/exchange', close('1465.2'), FILLED),
      ],
    });
    await replay(INFO, sent(BOOK));
    await replay(EXCHANGE, sent(AGENT));
    await replay(EXCHANGE, sent(LEVERAGE));
    await replay(INFO, sent(BOOK));
    const answer = await replay(EXCHANGE, sent(close(p))).then(
      async (r) => JSON.parse(await r.text()) as unknown,
      (err: unknown) => err,
    );
    return { answer, misses: replay.misses.length };
  }

  it('pairs a book the replay answered in an earlier epoch with a book recorded in that same epoch', async () => {
    // 1464.8 is 10% under 1627.5 on the price rule, as 1465.2 is 10% under 1627.9: both read in the first epoch.
    expect(await replayAfter(['1627.9', '1627.5'], '1627.1', '1464.8')).toEqual({ answer: FILLED, misses: 0 });
  });

  it('never pairs a book answered in one epoch with a book recorded only in another', async () => {
    // The only 1627.9 book is recorded two writes later than the 1627.5 the replay answered first.
    const across = await replayAfter(['1627.5'], '1627.9', '1464.8');
    expect(across.answer).toBeInstanceOf(NotRecordedError);
    expect(across.misses).toBe(1);
  });

  it("names the order by the price it was sent at in the venue's later answers, not the recorded one", async () => {
    const OPEN = { type: 'frontendOpenOrders', user: `0x${'ab'.repeat(20)}` };
    const listed = (limitPx: string) => [{ coin: 'ETH', limitPx, triggerPx: '0.0', oid: 7, cloid: `0x${'e7'.repeat(16)}` }];
    const replay = replayRecording({
      label: 'TEST',
      note: 'TEST',
      calls: [
        call('/info', BOOK, book('1627.9', '1628.8')),
        call('/info', BOOK, book('1627.5', '1628.8')),
        call('/exchange', close('1465.2'), FILLED),
        call('/info', OPEN, listed('1465.2')),
      ],
    });
    await replay(INFO, sent(BOOK));
    await replay(EXCHANGE, sent(close('1464.8')));
    const open = JSON.parse(await (await replay(INFO, sent(OPEN))).text()) as ReturnType<typeof listed>;
    expect(open[0]!.limitPx).toBe('1464.8');
    expect(open[0]!.triggerPx).toBe('0.0');
  });
});

describe("naming a repriced order's new price in later answers", () => {
  // Once a repriced write is answered, only that order's prices read as sent. Another order the recording holds
  // at the same price is a different order, and keeps its own.
  const INFO = 'https://api.hyperliquid-testnet.xyz/info';
  const EXCHANGE = 'https://api.hyperliquid-testnet.xyz/exchange';
  const sent = (body: unknown) => ({ method: 'POST', headers: {}, body: JSON.stringify(body), signal: new AbortController().signal });
  const BOOK = { type: 'l2Book', coin: 'ETH' };
  const book = (bid: string, ask: string) => ({
    coin: 'ETH',
    time: 1,
    levels: [[{ px: bid, sz: '1', n: 1 }], [{ px: ask, sz: '1', n: 1 }]],
  });
  const call = (path: '/info' | '/exchange', request: unknown, answer: unknown): HlRecordedCall => ({
    path,
    request,
    status: 200,
    answer,
    source: 'testnet',
  });
  const MOVED = `0x${'e7'.repeat(16)}`;
  const OTHER = `0x${'f0'.repeat(16)}`;
  const close = (p: string) => ({
    action: {
      type: 'order',
      orders: [{ a: 4, b: false, p, s: '0.0074', r: true, t: { limit: { tif: 'Gtc' } }, c: MOVED }],
      grouping: 'na',
    },
    nonce: 2,
  });
  const RESTING = { status: 'ok', response: { type: 'order', data: { statuses: [{ resting: { oid: 7, cloid: MOVED } }] } } };
  const OPEN = { type: 'frontendOpenOrders', user: `0x${'ab'.repeat(20)}` };
  const HISTORY = { type: 'historicalOrders', user: `0x${'ab'.repeat(20)}` };

  it('swaps the price only on the order the replay sent repriced, found by its client id or its order id', async () => {
    const replay = replayRecording({
      label: 'TEST',
      note: 'TEST',
      calls: [
        call('/info', BOOK, book('1627.9', '1628.8')),
        call('/info', BOOK, book('1627.5', '1628.8')),
        call('/exchange', close('1465.2'), RESTING),
        call('/info', OPEN, [
          { coin: 'ETH', limitPx: '1465.2', triggerPx: '0.0', oid: 7, cloid: MOVED },
          { coin: 'ETH', limitPx: '1465.2', triggerPx: '1465.2', oid: 8, cloid: OTHER },
          { coin: 'ETH', limitPx: '1465.2', triggerPx: '0.0', oid: 9, cloid: null },
        ]),
        call('/info', HISTORY, [{ order: { coin: 'ETH', limitPx: '1465.2', oid: 7, cloid: null }, status: 'canceled' }]),
      ],
    });
    await replay(INFO, sent(BOOK));
    await replay(EXCHANGE, sent(close('1464.8')));
    const open = JSON.parse(await (await replay(INFO, sent(OPEN))).text()) as { limitPx: string; triggerPx: string; oid: number }[];
    expect(open.map((o) => [o.oid, o.limitPx, o.triggerPx])).toEqual([
      [7, '1464.8', '0.0'],
      [8, '1465.2', '1465.2'],
      [9, '1465.2', '0.0'],
    ]);
    const history = JSON.parse(await (await replay(INFO, sent(HISTORY))).text()) as { order: { limitPx: string } }[];
    expect(history[0]!.order.limitPx).toBe('1464.8');
    expect(replay.misses).toEqual([]);
  });
});

describe("a journey's own read (journeyRead), answered as it was live", () => {
  // J-derivatives-03 prices every order from one /best-prices read. Live, reads are shared, so that read was
  // answered from a book kept from an earlier poll (ask 1554.6), while the replay answered the epoch's last book (1554.5)
  // and the replayed desk sent prices one tick off. A journey's own read is marked, sent to the venue even when an answer
  // is kept, recorded as the journey's, and replayed as the answer it got.
  const INFO = 'https://api.hyperliquid-testnet.xyz/info';
  const sent = (body: unknown) => ({ method: 'POST', headers: {}, body: JSON.stringify(body), signal: new AbortController().signal });
  const BOOK = { type: 'l2Book', coin: 'ETH' };
  const book = (bid: string, ask: string) => ({
    coin: 'ETH',
    time: 1,
    levels: [[{ px: bid, sz: '1', n: 1 }], [{ px: ask, sz: '1', n: 1 }]],
  });
  const askOf = async (res: Promise<{ text: () => Promise<string> }>) =>
    (JSON.parse(await (await res).text()) as ReturnType<typeof book>).levels[1]![0]!.px;

  it("records a journey's read as the journey's, and the file keeps the mark", async () => {
    const calls: HlRecordedCall[] = [];
    const asks = ['1554.6', '1554.5'];
    const fetch = recordingFetch(async () => {
      const text = JSON.stringify(book('1553.8', asks.shift()!));
      return { ok: true, status: 200, text: async () => text };
    }, calls);
    await journeyRead.run(true, () => fetch(INFO, sent(BOOK)));
    await fetch(INFO, sent(BOOK));
    const file = parseRecording(JSON.parse(JSON.stringify(traderRecording(calls, liveKey.address, 'TEST'))));
    expect(file.calls.map((c) => c.journey ?? false)).toEqual([true, false]);
  });

  it("answers a journey's read with the answer it got live, in order, and every other read as before", async () => {
    const replay = replayRecording({
      label: 'TEST',
      note: 'TEST',
      calls: [
        { path: '/info', request: BOOK, status: 200, answer: book('1553.8', '1554.6'), source: 'testnet', journey: true },
        { path: '/info', request: BOOK, status: 200, answer: book('1553.8', '1554.5'), source: 'testnet' },
      ],
    });
    expect(await askOf(replay(INFO, sent(BOOK)))).toBe('1554.5');
    expect(await journeyRead.run(true, () => askOf(replay(INFO, sent(BOOK))))).toBe('1554.6');
    // A second read of the journey's that no recorded one answers is answered as any read is.
    expect(await journeyRead.run(true, () => askOf(replay(INFO, sent(BOOK))))).toBe('1554.5');
    expect(replay.misses).toEqual([]);
  });

  it('never answers a journey read with one recorded after a write the replay has not yet seen', async () => {
    const replay = replayRecording({
      label: 'TEST',
      note: 'TEST',
      calls: [
        { path: '/info', request: BOOK, status: 200, answer: book('1553.8', '1554.5'), source: 'testnet' },
        { path: '/exchange', request: { action: { type: 'noop' }, nonce: 1 }, status: 200, answer: { status: 'ok' }, source: 'testnet' },
        { path: '/info', request: BOOK, status: 200, answer: book('1553.8', '1554.6'), source: 'testnet', journey: true },
      ],
    });
    expect(await journeyRead.run(true, () => askOf(replay(INFO, sent(BOOK))))).toBe('1554.5');
  });

  it('a shared-read venue sends a journey read to the venue though an answer is kept', async () => {
    const calls: HlRecordedCall[] = [];
    let sentCount = 0;
    const network = recordingFetch(async (_url, init) => {
      const body = JSON.parse(init.body) as { type: string };
      if (body.type === 'l2Book') sentCount += 1;
      const answer =
        body.type === 'meta'
          ? { universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25 }] }
          : body.type === 'spotMeta'
            ? { tokens: [], universe: [] }
            : book('1553.8', sentCount === 1 ? '1554.6' : '1554.5');
      const text = JSON.stringify(answer);
      return { ok: true, status: 200, text: async () => text };
    }, calls);
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: network,
      timeoutMs: 2_000,
      shareReads: true,
      ownRead: isJourneyRead,
    });
    expect((await venue.bestPrices('ETH-PERP')).value.ask).toBe(a('1554.6'));
    expect((await venue.bestPrices('ETH-PERP')).value.ask).toBe(a('1554.6'));
    expect(sentCount).toBe(1);
    expect((await journeyRead.run(true, () => venue.bestPrices('ETH-PERP'))).value.ask).toBe(a('1554.5'));
    expect(sentCount).toBe(2);
    expect(calls.filter((c) => c.journey).length).toBe(1);
  });
});
