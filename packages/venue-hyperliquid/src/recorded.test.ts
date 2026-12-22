import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type PlaceUserOrderIntent, type PreparedVenueAction, type UserVenueAccount } from '@intafaced/venue-contracts';
import type { FetchLike } from './core.js';
import {
  NotRecordedError,
  parseRecording,
  recordingFetch,
  replayRecording,
  onlyWhatTheRunReads,
  traderRecording,
  type HlRecordedCall,
  type HlRecording,
} from './recorded.js';
import { typedDataDigest, type HlTypedData, type L1TypedData } from './signing.js';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue } from './venue.js';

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
      case 'userAbstraction':
        return 'default';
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
        answer: [{ tokens: [token], universe: [{ name: 'X', tokens: [0, 0], index: 0 }] }, [{ coin: 'X', markPx: '1' }]],
        source: 'testnet',
      },
      { path: '/info', request: { type: 'l2Book', coin: 'X' }, status: 200, answer: null, source: 'testnet' },
      { path: '/info', request: { type: 'meta' }, status: 200, answer: { tokenId: id }, source: 'testnet' },
    ];
    const [spot, both, , other] = traderRecording(calls, liveKey.address, 'TEST').calls.map((c) => c.answer);
    expect(spot).toEqual({ tokens: [{ name: 'USDC', index: 0, szDecimals: 8 }], universe: [{ name: 'X', tokens: [0, 0], index: 0 }] });
    expect(both).toEqual([spot, [{ coin: 'X', markPx: '1' }]]);
    expect(other).toEqual({ tokenId: id });
    expect(calls[0]!.answer).toEqual({ tokens: [token], universe: [{ name: 'X', tokens: [0, 0], index: 0 }] });
  });

  // Catches: a recording that grows back to the venue's whole listing (27 MB in git), or one whose cut moves a market to another asset number, so a replayed order trades the wrong coin. Types allow any answer.
  it('keeps the markets the run named, each at its own asset number, and the end of long histories', () => {
    const info = (request: Record<string, unknown>, answer: unknown): HlRecordedCall => ({
      path: '/info',
      request,
      status: 200,
      answer,
      source: 'testnet',
    });
    const perps = ['SOL', 'BTC', 'ETH', 'DOGE'].map((name) => ({ name }));
    const ctxs = perps.map(({ name }) => ({ markPx: name }));
    const pair = (index: number, base: number) => ({ name: `@${index}`, tokens: [base, 0], index });
    const token = (index: number) => ({ name: `T${index}`, index });
    const hour = 3_600_000;
    const candles = Array.from({ length: 500 }, (_, t) => ({ t }));
    const calls = [
      info({ type: 'metaAndAssetCtxs' }, [{ universe: perps }, ctxs]),
      info({ type: 'spotMeta' }, { tokens: [0, 5, 6, 7].map(token), universe: [pair(3, 5), pair(9, 6), pair(12, 7)] }),
      info({ type: 'perpDexs' }, [null, { name: 'other' }, { name: 'xyz' }, { name: 'last' }]),
      info({ type: 'predictedFundings' }, [
        ['BTC', []],
        ['DOGE', []],
      ]),
      info({ type: 'l2Book', coin: '@9' }, null),
      info({ type: 'clearinghouseState', dex: 'xyz' }, null),
      info({ type: 'userFillsByTime' }, [
        { coin: 'BTC', time: hour },
        { coin: 'BTC', time: 100 * hour },
      ]),
      info({ type: 'candleSnapshot', req: { coin: 'BTC' } }, candles),
      { ...info({ action: { type: 'updateLeverage', asset: 2 } }, null), path: '/exchange' as const },
    ];
    const [meta, spot, dexs, fundings, , , fills, chart] = onlyWhatTheRunReads(calls).map((c) => c.answer);
    expect(meta).toEqual([{ universe: perps.slice(0, 3) }, ctxs.slice(0, 3)]);
    expect(spot).toEqual({ tokens: [token(0), token(6)], universe: [pair(9, 6)] });
    expect(dexs).toEqual([null, null, { name: 'xyz' }]);
    expect(fundings).toEqual([['BTC', []]]);
    expect(fills).toEqual([{ coin: 'BTC', time: 100 * hour }]);
    expect(chart).toEqual(candles.slice(-120));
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

  it('a write that is not the next recorded one, and a read never recorded, are refused and listed, never answered', async () => {
    const { recording } = await record();
    const fetch = replayRecording(recording, { trader: replayKey.address });
    const venue = venueWith(fetch);
    const account = accountOf(replayKey);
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

  it('an order asked after just before its submit arrives is unknown, as the venue says; one the run never sends stays a miss', async () => {
    const { recording } = await record();
    const fetch = replayRecording(recording, { trader: replayKey.address });
    const status = async (oid: string) => {
      const body = JSON.stringify({ type: 'orderStatus', user: replayKey.address.toLowerCase(), oid });
      const res = await fetch('https://api.hyperliquid-testnet.xyz/info', {
        method: 'POST',
        headers: {},
        body,
        signal: AbortSignal.timeout(1_000),
      });
      return JSON.parse(await res.text()) as unknown;
    };
    const cloid = venueClientOrderId(HL_TESTNET_VENUE_ID, 'order:replay-run:desk:10');
    expect(await status(cloid)).toEqual({ status: 'unknownOid' });
    expect(fetch.misses).toHaveLength(1);
    const again = await steps(venueWith(fetch), replayKey, 'order:replay-run:desk:10');
    expect(again.outcome.definite && again.outcome.accepted).toBe(true);
    expect(fetch.misses).toEqual([]);
    expect(await status(`0x${'d4'.repeat(16)}`)).toEqual({ status: 'unknownOid' });
    expect(fetch.misses).toHaveLength(1);
    const venue = venueWith(fetch);
    const account = accountOf(replayKey);
    const prepared = await venue.prepare(account, { role: 'owner', address: account.owner }, order('order:replay-run:desk:11', '1999'));
    expect((await venue.submit(prepared, await sign(replayKey, prepared))).definite).toBe(false);
    await expect(status(prepared.venueClientOrderId!)).rejects.toBeInstanceOf(NotRecordedError);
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
    const stranger = address('another file on the stack');
    await expect(ask({ type: 'frontendOpenOrders', user: stranger })).rejects.toBeInstanceOf(NotRecordedError);
    await ask({ type: 'clearinghouseState', user: replayKey.address }).catch(() => undefined);
    await expect(ask({ type: 'clearinghouseState', user: stranger })).rejects.toBeInstanceOf(NotRecordedError);
    await expect(ask({ type: 'frontendOpenOrders', user: address('a wrong address') })).rejects.toBeInstanceOf(NotRecordedError);
    await expect(ask({ type: 'userFillsByTime', user: replayKey.address, startTime: 1, aggregateByTime: true })).rejects.toBeInstanceOf(
      NotRecordedError,
    );
    await expect(ask({ type: 'allMids' })).rejects.toBeInstanceOf(NotRecordedError);
    expect(fetch.misses.map((m) => m.otherAccount)).toEqual([true, true, false, false, false]);
  });

  it('a read answers the state its epoch settled on, however often it is asked; a read first recorded later has none', async () => {
    const { recording } = await record();
    const venue = venueWith(replayRecording(recording, { trader: replayKey.address }));
    const account = accountOf(replayKey);
    for (let i = 0; i < 3; i++) expect((await venue.balances(account)).value.find((b) => b.asset === 'USDC')!.locked).toEqual(a('0'));
    await expect(venue.openOrders(account)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
  });

  // Catches: a replayed run's own fill kept out of every read from the moment it sent the order: no fee posted, no close counted. The stamps are plain numbers, so no type or lint sees which clock they are on.
  it("the run's own fill is stamped after the order this replay sent, history keeps its stamp, and a position read names now", async () => {
    const signed = 1_797_302_500_000;
    const trader = replayKey.address.toLowerCase();
    const info = (request: Record<string, unknown>, answer: unknown): HlRecordedCall => ({
      path: '/info',
      request: { ...request, user: '<trader>' },
      status: 200,
      answer,
      source: 'testnet',
    });
    const action = { type: 'updateLeverage', asset: 3, isCross: false, leverage: 5 };
    const fills = { type: 'userFillsByTime', startTime: 0, aggregateByTime: false };
    const replay = replayRecording(
      {
        label: 'TEST',
        note: 'TEST',
        trader: '<trader>',
        calls: [
          { path: '/exchange', request: { action, nonce: signed }, status: 200, answer: { status: 'ok' }, source: 'testnet' },
          info(fills, [
            { tid: 1, time: signed - 86_400_000 },
            { tid: 2, time: signed + 700 },
          ]),
          info({ type: 'clearinghouseState' }, { assetPositions: [], time: signed + 900 }),
        ],
      },
      { trader, now: () => signed + 5_000_000 },
    );
    const ask = async (path: string, body: unknown) => {
      const init = { method: 'POST' as const, headers: {}, body: JSON.stringify(body), signal: AbortSignal.timeout(1_000) };
      return JSON.parse(await (await replay(`https://api.hyperliquid-testnet.xyz${path}`, init)).text()) as unknown;
    };
    await ask('/exchange', { action, nonce: signed + 4_000_000 });
    expect(await ask('/info', { ...fills, user: trader })).toEqual([
      { tid: 1, time: signed - 86_400_000 },
      { tid: 2, time: signed + 4_000_700 },
    ]);
    expect(await ask('/info', { type: 'clearinghouseState', user: trader })).toEqual({ assetPositions: [], time: signed + 5_000_000 });
  });

  it("a recording made for <trader> refuses to replay without the run's trader address", async () => {
    const { recording } = await record();
    expect(() => replayRecording(recording)).toThrow(/needs the trader address/);
    expect(() => replayRecording(recording, { trader: 'not-an-address' })).toThrow(/needs the trader address/);
  });

  it("a replayed session approval names this run's agent and expiry, so the agent list after it shows this run's session", async () => {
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

  // Catches: the daily recording's session holder counted as expired once the replay's clock passes its recorded validUntil, so the run picks another session name than the recording and every money step fails.
  it("a recorded session holder's validUntil moves onto the replay's clock, before the first write and after it", async () => {
    const HOLDER = '0x010c651fe61a9ab71273679080a7fa215a9d2505';
    const RECORDED_AGENT = '0x7486711df4c9ea97986ddae054af57b96cf391b5';
    const CURRENT_AGENT = '0x2a777840ffa089460dde7d8d557c0df1ca06f431';
    const signed = 1_797_474_922_374;
    const held = 1_797_503_572_955;
    const recordedExpiry = 1_797_503_722_362;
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
        {
          path: '/info',
          request: agents,
          status: 200,
          answer: [{ name: 'trading-session', address: HOLDER, validUntil: held }],
          source: 'testnet',
        },
        {
          path: '/exchange',
          request: approve(RECORDED_AGENT, `trade-session2 valid_until ${recordedExpiry}`, signed),
          status: 200,
          answer: { status: 'ok', response: { type: 'default' } },
          source: 'testnet',
        },
        {
          path: '/info',
          request: agents,
          status: 200,
          answer: [
            { name: 'trading-session', address: HOLDER, validUntil: held },
            { name: 'trade-session2', address: RECORDED_AGENT, validUntil: recordedExpiry },
          ],
          source: 'testnet',
        },
      ],
    });
    const later = 10 * 3_600_000;
    const now = signed + later;
    const trader = replayKey.address.toLowerCase();
    const replay = replayRecording(recording, { trader, now: () => now });
    const post = async (path: string, body: unknown) =>
      JSON.parse(
        await (
          await replay(`https://api.hyperliquid-testnet.xyz${path}`, {
            method: 'POST',
            headers: {},
            body: JSON.stringify(body),
            signal: new AbortController().signal,
          })
        ).text(),
      );
    const listed = { type: 'extraAgents', user: trader };
    expect(await post('/info', listed)).toEqual([{ name: 'trading-session', address: HOLDER, validUntil: held + later }]);
    const expiry = now + (recordedExpiry - signed);
    await post('/exchange', approve(CURRENT_AGENT, `trade-session2 valid_until ${expiry}`, now + 12));
    expect(await post('/info', listed)).toEqual([
      { name: 'trading-session', address: HOLDER, validUntil: held + later + 12 },
      { name: 'trade-session2', address: CURRENT_AGENT, validUntil: expiry },
    ]);
  });
});

describe('recording a read that comes back while a write is in flight', () => {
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

  // Catches: yesterday's book blocking a replayed market review, or polling making an expired book fresh again.
  it('keeps the book age relative to the replayed action, including when the venue stamped it just before the action', async () => {
    const signed = 1_797_302_500_000;
    const snapshot = { ...book('1627.1', '1628.8'), time: signed - 178 };
    const write = { ...CANCEL, nonce: signed };
    let now = signed + 86_400_000;
    const replay = replayRecording(
      {
        label: 'TEST',
        note: 'TEST',
        calls: [
          call('/exchange', write, { status: 'ok' }),
          call('/info', BOOK, snapshot),
          call('/exchange', { ...write, nonce: signed + 1000 }, { status: 'ok' }),
        ],
      },
      { now: () => now },
    );
    await replay(EXCHANGE, sent({ ...write, nonce: now }));
    const read = async () => JSON.parse(await (await replay(INFO, sent(BOOK))).text()) as unknown;
    const expected = { ...snapshot, time: now - 178 };
    expect(await read()).toEqual(expected);
    now += 16_000;
    expect(await read()).toEqual(expected);
    await replay(EXCHANGE, sent({ ...write, nonce: now }));
    expect(await read()).toEqual(expected);
    expect(snapshot.time).toBe(signed - 178);
  });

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
    expect(await replayClose('1464.4')).toEqual({ answer: FILLED, misses: [] });
  });

  it('refuses a price no recorded book accounts for, and a write that differs in anything but its price', async () => {
    const off = await replayClose('1460');
    expect(off.answer).toBeInstanceOf(NotRecordedError);
    expect(off.misses.map((m) => m.path)).toEqual(['/exchange']);
    const bigger = await replayClose('1464.4', '0.0075');
    expect(bigger.answer).toBeInstanceOf(NotRecordedError);
  });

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
    expect(await replayAfter(['1627.9', '1627.5'], '1627.1', '1464.8')).toEqual({ answer: FILLED, misses: 0 });
  });

  it('never pairs a book answered in one epoch with a book recorded only in another', async () => {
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
