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
      venue: {
        id: 'hyperliquid-testnet',
        proofLevel: 'partner-sandbox',
        tradesSignedBy: 'session_key',
        withdrawalAssets: { USDC: 'USDC-PERP' },
        withdrawalChainId: 421_614,
      },
    });
    for (const spec of Object.values(USER_VENUE_READS)) {
      const [s] = await post(venue, spec.path, { account: RECORDED_ORDER_ACCOUNT });
      expect(s, spec.path).not.toBe(404);
    }
  });

  it('the running test-network venue names its bridge as the deposit route: chain, USDC, address and the 5 USDC minimum (#13856)', async () => {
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
        credits: 'sender',
        arrivalSeconds: 60,
      });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('J-wallet-24 #4 (#13917): the deposits and arrivals reads answer the bridge deposits the venue credited, by their Arbitrum Sepolia transfer hash, never not_offered', async () => {
    const NOW = RECORDED_ORDER_NOW_MS;
    const H1 = `0x${'ab'.repeat(32)}`;
    const H2 = `0x${'cd'.repeat(32)}`;
    let ledger: unknown[] = [
      { time: NOW + 5, hash: H1, delta: { type: 'deposit', usdc: '60.0' } },
      { time: NOW + 9, hash: '0x02', delta: { type: 'withdraw', usdc: '12.5', nonce: NOW * 1000, fee: '1' } },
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
    ledger = [];
    expect(decodeVenueWire<{ value: unknown }>((await post(venue, '/deposits', { account: RECORDED_ORDER_ACCOUNT }))[1]).value).toEqual([]);
    ledger = [{ time: NOW, hash: '0x01', delta: { type: 'deposit', usdc: '1' } }];
    expect((await post(venue, '/deposits', { account: RECORDED_ORDER_ACCOUNT }))[0]).not.toBe(200);
  });

  // Catches: money another account sent on the venue missing from the account's credits, so the beta's welcome gift (a
  // `send`, its shape read from the testnet) is never listed, or listed as a bridge deposit.
  it('the arrivals read lists money another account sent to this one, and never a send out, a move between its own sides, or a transfer as a deposit', async () => {
    const NOW = RECORDED_ORDER_NOW_MS;
    const owner = RECORDED_ORDER_ACCOUNT.owner.toLowerCase();
    const funder = `0x${'f1'.repeat(20)}`;
    const hash = (n: number) => `0x${String(n).padStart(2, '0').repeat(32)}`;
    const send = (user: string, destination: string, over: Record<string, unknown> = {}) => ({
      type: 'send',
      user,
      destination,
      sourceDex: 'spot',
      destinationDex: '',
      token: 'USDC',
      amount: '25.0',
      usdcValue: '25.0',
      fee: '1.0',
      nativeTokenFee: '0.0',
      nonce: NOW,
      feeToken: 'USDC',
      ...over,
    });
    const ledger = [
      { time: NOW + 1, hash: hash(1), delta: send(funder, owner.toUpperCase().replace('0X', '0x')) },
      { time: NOW + 2, hash: hash(2), delta: { type: 'internalTransfer', usdc: '12.49', user: funder, destination: owner, fee: '0.0' } },
      { time: NOW + 3, hash: hash(3), delta: { type: 'spotTransfer', token: 'PURR', amount: '3.0', user: funder, destination: owner } },
      { time: NOW + 4, hash: hash(4), delta: send(funder, owner, { destinationDex: 'spot', amount: '4.0' }) },
      { time: NOW + 5, hash: hash(5), delta: send(owner, funder) },
      { time: NOW + 6, hash: hash(6), delta: send(owner, owner) },
      { time: NOW + 7, hash: hash(7), delta: { type: 'deposit', usdc: '60.0' } },
    ];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      clock: () => new Date(NOW + 60_000),
      fetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(ledger) }),
    });
    const arrivals = (await venue.arrivals(RECORDED_ORDER_ACCOUNT)).value;
    expect(arrivals.map((x) => [x.arrivalId, x.kind, x.asset, formatAmount(x.amount), x.arrivedAt.getTime()])).toEqual([
      [`transfer:${hash(1)}`, 'transfer_in', PERP_COLLATERAL_ASSET, '25', NOW + 1],
      [`transfer:${hash(2)}`, 'transfer_in', PERP_COLLATERAL_ASSET, '12.49', NOW + 2],
      [`transfer:${hash(3)}`, 'transfer_in', 'PURR', '3', NOW + 3],
      [`transfer:${hash(4)}`, 'transfer_in', 'USDC', '4', NOW + 4],
      [`421614:${hash(7)}`, 'deposit', PERP_COLLATERAL_ASSET, '60', NOW + 7],
    ]);
    expect((await venue.deposits(RECORDED_ORDER_ACCOUNT)).value.map((d) => d.txHash)).toEqual([hash(7)]);
  });

  // Catches: "Not known" for whoever sent money out, because the venue's list of it was never read (#16897), and a fee counted twice, in
  // the wrong coin or not at all. Shapes and fees as the testnet answers them: 999 arrived and "888, fee 1" left 111.
  it('the departures read lists what left with the fee it cost, and the arrivals read brings a transfer less the fee taken out of it', async () => {
    const NOW = RECORDED_ORDER_NOW_MS;
    const owner = RECORDED_ORDER_ACCOUNT.owner.toLowerCase();
    const other = `0x${'f1'.repeat(20)}`;
    const hash = (n: number) => `0x${String(n).padStart(2, '0').repeat(32)}`;
    const moved = { user: owner, destination: other, fee: '0.0', nativeTokenFee: '0.0', nonce: null, feeToken: '' };
    const signed = NOW - 300_000;
    const ledger = [
      { time: NOW + 1, hash: hash(1), delta: { type: 'internalTransfer', usdc: '1000.0', user: other, destination: owner, fee: '1.0' } },
      { time: NOW + 2, hash: hash(2), delta: { type: 'internalTransfer', usdc: '888.0', user: owner, destination: other, fee: '1.0' } },
      {
        time: NOW + 3,
        hash: hash(3),
        delta: {
          ...moved,
          type: 'send',
          user: owner.toUpperCase().replace('0X', '0x'),
          sourceDex: '',
          destinationDex: 'spot',
          token: 'USDC',
          amount: '5.0',
          fee: '0.6066',
          feeToken: 'USDC',
          nonce: NOW,
        },
      },
      { time: NOW + 4, hash: hash(4), delta: { ...moved, type: 'spotTransfer', token: 'USDC', amount: '2.0', nativeTokenFee: '0.00002' } },
      { time: NOW + 5, hash: hash(5), delta: { ...moved, type: 'spotTransfer', token: 'PURR', amount: '3.0', fee: '1.0' } },
      { time: NOW + 6, hash: hash(6), delta: { type: 'withdraw', usdc: '9.0', nonce: signed * 1000, fee: '1.0' } },
      { time: NOW + 7, hash: hash(7), delta: { type: 'withdraw', usdc: '4.0', nonce: 0, fee: '1.0' } },
      {
        time: NOW + 8,
        hash: hash(8),
        delta: { ...moved, type: 'send', sourceDex: 'spot', token: 'USDC', amount: '7.0', destination: owner },
      },
      { time: NOW + 9, hash: hash(9), delta: { type: 'accountClassTransfer', usdc: '10.0', toPerp: false } },
    ];
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      clock: () => new Date(NOW + 60_000),
      fetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(ledger) }),
    });
    const [status, answer] = await post(venue, '/departures', { account: RECORDED_ORDER_ACCOUNT });
    expect(status).toBe(200);
    const left = decodeVenueWire<Awaited<ReturnType<typeof venue.departures>>>(answer).value;
    expect(
      left.map((d) => [
        d.departureId,
        d.asset,
        formatAmount(d.amount),
        d.accountFee === undefined ? null : `${formatAmount(d.accountFee)} ${d.accountFeeAsset ?? d.asset}`,
        d.destination,
        d.leftAt.getTime(),
        d.nonce,
      ]),
    ).toEqual([
      [`withdrawal:${hash(6)}`, PERP_COLLATERAL_ASSET, '9', `1 ${PERP_COLLATERAL_ASSET}`, null, signed, String(signed)],
      [`transfer:${hash(2)}`, PERP_COLLATERAL_ASSET, '887', `1 ${PERP_COLLATERAL_ASSET}`, other, NOW + 2, undefined],
      [`transfer:${hash(3)}`, PERP_COLLATERAL_ASSET, '5', `0.6066 ${PERP_COLLATERAL_ASSET}`, other, NOW + 3, String(NOW)],
      [`transfer:${hash(4)}`, 'USDC', '2', '0.00002 HYPE', other, NOW + 4, undefined],
      [`transfer:${hash(5)}`, 'PURR', '3', '1 USDC', other, NOW + 5, undefined],
      [`withdrawal:${hash(7)}`, PERP_COLLATERAL_ASSET, '4', `1 ${PERP_COLLATERAL_ASSET}`, null, NOW + 7, undefined],
    ]);
    const [arrived] = (await venue.arrivals(RECORDED_ORDER_ACCOUNT)).value;
    expect([formatAmount(arrived!.amount), formatAmount(arrived!.accountFee!)]).toEqual(['999', '1']);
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
      expect((await fetch(`${url}/health`)).status).toBe(200);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('a user-signed action over HTTP', () => {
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
    expect(typedDataDigest(typed)).toBe(prepared.digest);
    const signature = { digest: prepared.digest, signature: await ownerKey.sign({ hash: prepared.digest as Hex }), signedBy: owner };
    const [submitted, outcome] = await post(venue, '/submit', { prepared, signature });
    expect(submitted).toBe(200);
    expect(outcome).toMatchObject({ definite: true, accepted: true });
    expect(sent).toHaveLength(1);
  });
});

describe("a journey's own read over HTTP", () => {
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
