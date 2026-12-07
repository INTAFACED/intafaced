import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { keccak256, toHex, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { decodeVenueWire, encodeVenueWire, USER_VENUE_READS, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { answerUserVenue, HL_TESTNET_WALLET_CHAIN_ID, startHyperliquidVenueServer, userVenueAnswerJson } from './http-server.js';
import { typedDataDigest, type UserSignedTypedData } from './signing.js';
import { NotRecordedError, parseRecording, recordingFetch, replayRecording, traderRecording, type HlRecordedCall } from './recorded.js';
import { loadOrderRecording, RECORDED_ORDER_ACCOUNT, RECORDED_ORDER_NOW_MS, runRecordedOrder } from './recorded-order.js';
import { HyperliquidTestnetUserVenue } from './venue.js';
import { PERP_COLLATERAL_ASSET } from './core.js';

const recorded = () =>
  new HyperliquidTestnetUserVenue({
    appEnv: 'test',
    fetch: replayRecording(loadOrderRecording()),
    clock: () => new Date(RECORDED_ORDER_NOW_MS),
  });
const info = { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null };
const post = (venue: HyperliquidTestnetUserVenue, path: string, body: unknown) =>
  answerUserVenue(venue, info, { method: 'POST', path, rawBody: JSON.stringify(encodeVenueWire(body)) });

describe('the recorded TEST order (hl-recorded)', () => {
  it('replays in process: the order is accepted, reads back filled, and its one fill is at the recorded book price', async () => {
    const run = await runRecordedOrder(recorded());
    expect(run.outcome.definite && run.outcome.accepted).toBe(true);
    expect(run.order.value?.status).toBe('filled');
    expect(run.fills.value).toHaveLength(1);
    const [fill] = run.fills.value;
    expect([fill!.symbol, fill!.side, formatAmount(fill!.amount), fill!.venueClientOrderId, fill!.role]).toEqual([
      'BTC-PERP',
      'buy',
      '0.001',
      run.prepared.venueClientOrderId,
      'taker',
    ]);
    const book = loadOrderRecording().calls.find((c) => (c.request as { type?: string }).type === 'l2Book')!;
    const bestAsk = (book.answer as { levels: [unknown, { px: string }[]] }).levels[1][0]!.px;
    expect(formatAmount(fill!.price)).toBe(formatAmount(parseAmount(bestAsk)));
  });

  it('a recording must be labelled TEST, and a request it has no answer for is no answer, never a made-up one', async () => {
    expect(() => parseRecording({ ...loadOrderRecording(), label: 'LIVE' })).toThrow(/TEST/);
    const fetch = replayRecording({ label: 'TEST', note: '', calls: [] });
    await expect(
      fetch('https://api.hyperliquid-testnet.xyz/info', {
        method: 'POST',
        headers: {},
        body: '{"type":"meta"}',
        signal: AbortSignal.timeout(1000),
      }),
    ).rejects.toBeInstanceOf(NotRecordedError);
    const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch });
    const [status, body] = await post(venue, '/markets', { account: null });
    expect(status).toBe(422);
    expect((body as { refusal: { code: string } }).refusal.code).toBe('venue_down');
  });
});

describe('the venue protocol over HTTP (answerUserVenue)', () => {
  it("the scheduled-cancel read takes svc-trade's record of the signed ones over the wire, its times as times (#13209)", async () => {
    const at = new Date(RECORDED_ORDER_NOW_MS + 60_000);
    const signed = { unanswered: false, accepted: [{ preparedAt: new Date(RECORDED_ORDER_NOW_MS), cancelsAt: at }] };
    const [status, body] = await post(recorded(), '/scheduled-cancel', { account: RECORDED_ORDER_ACCOUNT, signed });
    expect(status).toBe(200);
    expect(decodeVenueWire<{ value: unknown }>(body).value).toEqual({ cancelsAt: at, lastFired: null });
    const [without, refused] = await post(recorded(), '/scheduled-cancel', { account: RECORDED_ORDER_ACCOUNT });
    expect(without).toBe(422);
    expect((refused as { refusal: { code: string; detail: string } }).refusal).toMatchObject({
      code: 'venue_down',
      detail: expect.stringMatching(/not known/),
    });
  });

  it('GET /venue names the descriptor, the wallet chain and no deposit route; every read in USER_VENUE_READS has a route', async () => {
    const venue = recorded();
    const [status, body] = await answerUserVenue(venue, info, { method: 'GET', path: '/venue', rawBody: '' });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      label: 'TEST',
      chainId: 421_614,
      deposit: null,
      // Orders are L1 actions under chain 1337, which no wallet signs on: a trading session's key signs them.
      venue: {
        id: 'hyperliquid-testnet',
        proofLevel: 'partner-sandbox',
        tradesSignedBy: 'session_key',
        withdrawalAssets: { USDC: 'USDC-PERP' },
        // A withdrawal is paid by the bridge on Arbitrum Sepolia, which the descriptor names.
        withdrawalChainId: 421_614,
      },
    });
    for (const spec of Object.values(USER_VENUE_READS)) {
      const [s] = await post(venue, spec.path, { account: RECORDED_ORDER_ACCOUNT });
      expect(s, spec.path).not.toBe(404);
    }
  });

  it('the running test-network venue names its bridge as the deposit route: chain, USDC, address and the 5 USDC minimum (#13856)', async () => {
    // J-wallet-24 #1: "The chain and asset the venue's bridge takes, named; the venue's minimum deposit". Hyperliquid's
    // docs (bridge2) name the testnet bridge and its USDC; the chain answers the bridge's usdcToken() with that token.
    const fetch = replayRecording(parseRecording({ label: 'TEST', note: 'TEST', calls: [] }));
    const { server, url } = await startHyperliquidVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', fetch });
    try {
      const res = await globalThis.fetch(`${url}/venue`);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { deposit: unknown }).deposit).toEqual({
        chainId: 421_614,
        token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
        tokenDecimals: 6,
        address: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
        asset: 'USDC-PERP',
        minimum: '5',
        confirmations: null,
        network: 'Arbitrum Sepolia',
        warning: null,
      });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('J-wallet-24 #4 (#13917): the deposits and arrivals reads answer the bridge deposits the venue credited, by their Arbitrum Sepolia transfer hash, never not_offered', async () => {
    // Ledger entries shaped as the live test network answered them on 6 Dec 2026: a deposit's hash is the person's
    // transfer to the bridge on Arbitrum Sepolia; one transfer credited twice keeps both, each by its own id.
    const NOW = RECORDED_ORDER_NOW_MS;
    const H1 = `0x${'ab'.repeat(32)}`;
    const H2 = `0x${'cd'.repeat(32)}`;
    let ledger: unknown[] = [
      { time: NOW + 5, hash: H1, delta: { type: 'deposit', usdc: '60.0' } },
      { time: NOW + 9, hash: '0x02', delta: { type: 'withdraw', usdc: '12.5', nonce: NOW, fee: '1' } },
      { time: NOW + 20, hash: H2.toUpperCase().replace('0X', '0x'), delta: { type: 'deposit', usdc: '5.0' } },
      { time: NOW + 20, hash: H2, delta: { type: 'deposit', usdc: '40.0' } },
      { time: NOW + 30, hash: '0x03', delta: { type: 'accountClassTransfer', usdc: '450.0', toPerp: true } },
    ];
    const asked: unknown[] = [];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      clock: () => new Date(NOW + 60_000),
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init.body)) as { type: string };
        asked.push(body);
        const answer = body.type === 'userNonFundingLedgerUpdates' ? ledger : null;
        return { ok: answer !== null, status: answer !== null ? 200 : 400, text: async () => JSON.stringify(answer) };
      },
    });
    const owner = RECORDED_ORDER_ACCOUNT.owner.toLowerCase();
    const [status, body] = await post(venue, '/deposits', { account: RECORDED_ORDER_ACCOUNT });
    expect(status).toBe(200);
    expect(asked).toEqual([{ type: 'userNonFundingLedgerUpdates', user: owner, startTime: 0 }]);
    const row = (depositRef: string, txHash: string, amount: string, at: number) => ({
      depositRef,
      txHash,
      asset: PERP_COLLATERAL_ASSET,
      amount: parseAmount(amount),
      status: 'credited',
      confirmations: 1,
      required: 1,
      reason: null,
      seenAt: new Date(at),
      explorerUrl: null,
    });
    const deposits = decodeVenueWire<{ value: unknown; reportedAt: unknown }>(body);
    expect(deposits.value).toEqual([
      row(`421614:${H2}/1`, H2, '40', NOW + 20),
      row(`421614:${H2}`, H2, '5', NOW + 20),
      row(`421614:${H1}`, H1, '60', NOW + 5),
    ]);
    // The read's own time, not the newest deposit's.
    expect(deposits.reportedAt).toBeNull();
    const [arrivalsStatus, arrivals] = await post(venue, '/arrivals', { account: RECORDED_ORDER_ACCOUNT });
    expect(arrivalsStatus).toBe(200);
    const arrival = (id: string, amount: string, at: number) => ({
      arrivalId: id,
      kind: 'deposit',
      asset: PERP_COLLATERAL_ASSET,
      amount: parseAmount(amount),
      arrivedAt: new Date(at),
    });
    expect(decodeVenueWire<{ value: unknown }>(arrivals).value).toEqual([
      arrival(`421614:${H1}`, '60', NOW + 5),
      arrival(`421614:${H2}`, '5', NOW + 20),
      arrival(`421614:${H2}/1`, '40', NOW + 20),
    ]);
    // An account with no deposit lists none; a hash that is not a transfer's fails the read, never a made-up row.
    ledger = [];
    expect(decodeVenueWire<{ value: unknown }>((await post(venue, '/deposits', { account: RECORDED_ORDER_ACCOUNT }))[1]).value).toEqual([]);
    ledger = [{ time: NOW, hash: '0x01', delta: { type: 'deposit', usdc: '1' } }];
    expect((await post(venue, '/deposits', { account: RECORDED_ORDER_ACCOUNT }))[0]).not.toBe(200);
  });

  it('a read the adapter does not offer is a typed not_offered refusal; an unknown path 404; a body that is not an object 400', async () => {
    const venue = recorded();
    const [s, body] = await post(venue, '/vaults', {});
    expect(s).toBe(422);
    expect((body as { refusal: { code: string } }).refusal.code).toBe('not_offered');
    expect((await post(venue, '/nowhere', {}))[0]).toBe(404);
    expect((await answerUserVenue(venue, info, { method: 'POST', path: '/markets', rawBody: '[1]' }))[0]).toBe(400);
    expect((await answerUserVenue(venue, info, { method: 'GET', path: '/markets', rawBody: '' }))[0]).toBe(405);
  });

  it('listens on loopback only, and refuses outside APP_ENV dev or test and the beta posture', async () => {
    await expect(startHyperliquidVenueServer({ host: '0.0.0.0', port: 0, appEnv: 'test' })).rejects.toThrow(/loopback/);
    await expect(startHyperliquidVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'production' })).rejects.toMatchObject({
      refusal: { code: 'test_venue_outside_test' },
    });
  });
});

describe('a running venue names its source and lists its replay misses', () => {
  it('/health names the recording and trader; /replay/misses lists each request the recording had no answer for', async () => {
    const fetch = replayRecording({ label: 'TEST', note: '', calls: [] });
    const source = { kind: 'hl-recorded' as const, recording: 'J-x', trader: `0x${'ab'.repeat(20)}`, misses: () => fetch.misses };
    const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch });
    const at = { ...info, source };
    const [, health] = await answerUserVenue(venue, at, { method: 'GET', path: '/health', rawBody: '' });
    expect(health).toMatchObject({ source: { kind: 'hl-recorded', recording: 'J-x', trader: source.trader } });
    expect(await answerUserVenue(venue, at, { method: 'GET', path: '/replay/misses', rawBody: '' })).toEqual([200, { misses: [] }]);
    await answerUserVenue(venue, at, { method: 'POST', path: '/markets', rawBody: '{}' });
    const [status, body] = await answerUserVenue(venue, at, { method: 'GET', path: '/replay/misses', rawBody: '' });
    expect(status).toBe(200);
    // The market list reads the perpetual and spot listings: both are listed, each by its key.
    expect((body as { misses: { key: string }[] }).misses.map((m) => m.key).sort()).toEqual([
      '/info {"type":"meta"}',
      '/info {"type":"spotMeta"}',
    ]);
  });
});

describe('a user-signed action as the running venue sends it to the wallet', () => {
  it('the typed data names the wallet chain GET /venue names, and its uint64 nonce travels as a decimal string', async () => {
    const owner = `0x${'ab'.repeat(20)}`;
    const { server, url } = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      fetch: replayRecording({ label: 'TEST', note: '', calls: [] }),
      clock: () => new Date(RECORDED_ORDER_NOW_MS),
    });
    try {
      const res = await fetch(`${url}/prepare`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          encodeVenueWire({
            account: { venueId: 'hyperliquid-testnet', owner, subAccount: null },
            signer: { kind: 'owner', address: owner },
            intent: { kind: 'approve_builder_fee', builder: `0x${'cd'.repeat(20)}`, maxFeeBps: parseAmount('0.5') },
          }),
        ),
      });
      expect(res.status).toBe(200);
      const prepared = (await res.json()) as { typedData: { domain: { chainId: number }; message: { nonce: unknown } } };
      expect(prepared.typedData.domain.chainId).toBe(HL_TESTNET_WALLET_CHAIN_ID);
      expect(prepared.typedData.message.nonce).toMatch(/^\d+$/);
      // The server is still up after the answer: a second request is answered.
      expect((await fetch(`${url}/health`)).status).toBe(200);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('a user-signed action over HTTP', () => {
  // The wallet's typed data passes the wire encoding untouched, and a user-signed action's nonce in it is a bigint.
  it('prepare answers JSON a wallet signs (the nonce as its decimal string), and that signature submits', async () => {
    const NOW = 1_762_000_000_000;
    const ownerKey = privateKeyToAccount(keccak256(toHex('intafaced TEST hl http wallet owner')));
    const agent = privateKeyToAccount(keccak256(toHex('intafaced TEST hl http wallet agent'))).address.toLowerCase();
    const owner = ownerKey.address.toLowerCase();
    const sent: unknown[] = [];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      clock: () => new Date(NOW),
      fetch: async (_url, init) => {
        sent.push(JSON.parse(init.body));
        return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'ok', response: { type: 'default' } }) };
      },
    });
    const validUntil = new Date(NOW + 8 * 3_600_000);
    const [status, answer] = await post(venue, '/prepare', {
      account: { venueId: venue.venue.id, owner, subAccount: null },
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: agent, agentName: 'trading-session', validUntil },
    });
    expect(status).toBe(200);
    const prepared = decodeVenueWire<PreparedVenueAction>(JSON.parse(userVenueAnswerJson(answer)));
    const typed = prepared.typedData as UserSignedTypedData;
    expect(typed.message.nonce).toBe(prepared.nonce);
    expect(typed.message.agentName).toBe(`trading-session valid_until ${validUntil.getTime()}`);
    // What the wallet signs from the JSON is the digest the venue prepared.
    expect(typedDataDigest(typed)).toBe(prepared.digest);
    const signature = { digest: prepared.digest, signature: await ownerKey.sign({ hash: prepared.digest as Hex }), signedBy: owner };
    const [submitted, outcome] = await post(venue, '/submit', { prepared, signature });
    expect(submitted).toBe(200);
    expect(outcome).toMatchObject({ definite: true, accepted: true });
    expect(sent).toHaveLength(1);
  });
});

describe("a journey's own read over HTTP", () => {
  // J-derivatives-03 prices every order from one /best-prices read. Live, reads are shared, so that read was answered
  // from a book kept from an earlier poll (ask 1554.6), while the replay answered the epoch's last book (1554.5) and the
  // replayed desk sent prices one tick off. A read the journey marks is sent to the venue though an answer is kept,
  // recorded as the journey's, and replayed as the answer it got.
  const MARK = { 'x-hl-journey-read': '1' };
  const BOOK = { type: 'l2Book', coin: 'ETH' };
  const book = (ask: string) => ({ coin: 'ETH', time: 1, levels: [[{ px: '1553.8', sz: '1', n: 1 }], [{ px: ask, sz: '1', n: 1 }]] });
  const META = { universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25 }] };
  const SPOT_META = { tokens: [], universe: [] };

  async function askAt(url: string, headers: Record<string, string> = {}) {
    const res = await globalThis.fetch(`${url}/best-prices`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ symbol: 'ETH-PERP' }),
    });
    expect(res.status).toBe(200);
    return (decodeVenueWire(await res.json()) as { value: { ask: bigint } }).value.ask;
  }

  it("live, a marked read is sent to the venue though an answer is kept, and recorded as the journey's", async () => {
    const calls: HlRecordedCall[] = [];
    let books = 0;
    const network = recordingFetch(async (_url, init) => {
      const body = JSON.parse(init.body) as { type: string };
      if (body.type === 'l2Book') books += 1;
      const answer = body.type === 'meta' ? META : body.type === 'spotMeta' ? SPOT_META : book(books === 1 ? '1554.6' : '1554.5');
      const text = JSON.stringify(answer);
      return { ok: true, status: 200, text: async () => text };
    }, calls);
    const { server, url } = await startHyperliquidVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', fetch: network, live: true });
    try {
      expect(await askAt(url)).toBe(parseAmount('1554.6'));
      expect(await askAt(url)).toBe(parseAmount('1554.6'));
      expect(books).toBe(1);
      expect(await askAt(url, MARK)).toBe(parseAmount('1554.5'));
      expect(books).toBe(2);
      const file = parseRecording(JSON.parse(JSON.stringify(traderRecording(calls, `0x${'ab'.repeat(20)}`, 'TEST'))));
      const marks = (JSON.parse(JSON.stringify(file.calls)) as { request: { type: string }; journey?: boolean }[])
        .filter((c) => c.request.type === 'l2Book')
        .map((c) => c.journey === true);
      expect(marks).toEqual([false, true]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('replayed, a marked read answers the read the journey got live, in order; an unmarked one as before', async () => {
    const fetch = replayRecording(
      parseRecording({
        label: 'TEST',
        note: 'TEST',
        calls: [
          { path: '/info', request: { type: 'meta' }, status: 200, answer: META, source: 'testnet' },
          { path: '/info', request: { type: 'spotMeta' }, status: 200, answer: SPOT_META, source: 'testnet' },
          { path: '/info', request: BOOK, status: 200, answer: book('1554.6'), source: 'testnet', journey: true },
          { path: '/info', request: BOOK, status: 200, answer: book('1554.5'), source: 'testnet' },
        ],
      }),
    );
    const { server, url } = await startHyperliquidVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', fetch });
    try {
      expect(await askAt(url)).toBe(parseAmount('1554.5'));
      expect(await askAt(url, MARK)).toBe(parseAmount('1554.6'));
      // A second marked read that no recorded one answers is answered as any read is.
      expect(await askAt(url, MARK)).toBe(parseAmount('1554.5'));
      expect(fetch.misses).toEqual([]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('replayed, a marked read is never answered by one recorded after a write the replay has not yet seen', async () => {
    const fetch = replayRecording(
      parseRecording({
        label: 'TEST',
        note: 'TEST',
        calls: [
          { path: '/info', request: { type: 'meta' }, status: 200, answer: META, source: 'testnet' },
          { path: '/info', request: { type: 'spotMeta' }, status: 200, answer: SPOT_META, source: 'testnet' },
          { path: '/info', request: BOOK, status: 200, answer: book('1554.5'), source: 'testnet' },
          { path: '/exchange', request: { action: { type: 'noop' }, nonce: 1 }, status: 200, answer: { status: 'ok' }, source: 'testnet' },
          { path: '/info', request: BOOK, status: 200, answer: book('1554.6'), source: 'testnet', journey: true },
        ],
      }),
    );
    const { server, url } = await startHyperliquidVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', fetch });
    try {
      expect(await askAt(url, MARK)).toBe(parseAmount('1554.5'));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
