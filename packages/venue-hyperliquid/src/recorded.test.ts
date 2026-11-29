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

describe('recordingFetch files a write where it was sent (#11496)', () => {
  // The live test network may list an order resting to a read that overlaps the order's own write, before the write's
  // answer comes back. Filed by answer time, that read lands before the write, and a replay hands the order's
  // "already resting" state to a read made before the order was sent (J-derivatives-03 #1 on 29 Nov).
  it('puts a read answered while a write is in flight after the write, and a read answered before it, before', async () => {
    const posted = (body: string) => ({ method: 'POST', headers: {}, body, signal: new AbortController().signal });
    const reply = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
    let resting = false;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const inner: FetchLike = async (url) => {
      if (new URL(url).pathname === '/exchange') {
        resting = true; // the venue has the order before its answer is back
        await held;
        return reply({ status: 'ok', response: { type: 'order' } });
      }
      return reply(resting ? [{ oid: 1 }] : []);
    };
    const calls: HlRecordedCall[] = [];
    const fetch = recordingFetch(inner, calls);
    const info = (type: string) => fetch('https://venue.test/info', posted(JSON.stringify({ type, user: '0xabc' })));
    await info('frontendOpenOrders');
    const write = fetch('https://venue.test/exchange', posted(JSON.stringify({ action: { type: 'order' }, nonce: 1 })));
    await info('frontendOpenOrders');
    expect(calls.map((c) => c.path)).toEqual(['/info', '/info']); // only answered calls, at any moment
    release();
    await write;
    await info('clearinghouseState');
    expect(calls.map((c) => [c.path, c.answer])).toEqual([
      ['/info', []],
      ['/exchange', { status: 'ok', response: { type: 'order' } }],
      ['/info', [{ oid: 1 }]],
      ['/info', [{ oid: 1 }]],
    ]);

    // Replayed: the read before the write sees nothing resting, and after it the order.
    const replay = replayRecording({ label: 'TEST', note: 'TEST', calls });
    const read = async () =>
      JSON.parse(
        await (await replay('https://venue.test/info', posted(JSON.stringify({ type: 'frontendOpenOrders', user: '0xabc' })))).text(),
      );
    expect(await read()).toEqual([]);
    await replay('https://venue.test/exchange', posted(JSON.stringify({ action: { type: 'order' }, nonce: 2 })));
    expect(await read()).toEqual([{ oid: 1 }]);
    expect(replay.misses).toEqual([]);
  });
});
