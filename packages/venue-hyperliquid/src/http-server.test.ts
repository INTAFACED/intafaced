import http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { keccak256, toHex, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { decodeVenueWire, encodeVenueWire, VENUE_LANE_HEADER, type PreparedVenueAction } from '@intafaced/venue-contracts';
import {
  answerUserVenue,
  HL_TESTNET_WALLET_CHAIN_ID,
  requestCaller,
  requestLane,
  startHyperliquidVenueServer,
  userVenueAnswerJson,
  userVenueHandler,
} from './http-server.js';
import { typedDataDigest, type UserSignedTypedData } from './signing.js';
import { NotRecordedError, parseRecording, replayRecording } from './recorded.js';
import { loadOrderRecording, RECORDED_ORDER_ACCOUNT, RECORDED_ORDER_NOW_MS } from './recorded-order.js';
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
  it('says what is left of the minute for a page, and null where nothing is counted', async () => {
    const ask = async (more: object) =>
      (await answerUserVenue(recorded(), { ...info, ...more }, { method: 'GET', path: '/weight', rawBody: '' }))[1];
    expect(await ask({ weightLeft: () => 420 })).toEqual({ left: 420 });
    expect(await ask({})).toEqual({ left: null });
  });

  // Catches: a previous amount or a different account's fill sent after a trade, and a new row disappearing behind an old list.
  it('carries unchanged frozen fills across new lists and writes exactly the fresh amounts and times', async () => {
    const base = recorded();
    const at = new Date(RECORDED_ORDER_NOW_MS);
    const first = Object.freeze({ fillId: '1', amount: parseAmount('0.000000000000000001'), filledAt: at });
    const mutable = { fillId: '2', amount: parseAmount('0.05'), filledAt: at };
    const added = Object.freeze({ ...first, fillId: '3', filledAt: new Date(at.getTime() + 1) });
    let rows = Object.freeze([first, mutable]);
    let account = '1';
    const fills = async () => ({ venueId: base.venue.id, account, value: rows, asOf: at, reportedAt: null });
    const venue = Object.assign(base, { fills });
    const read = async () => {
      const [status, answer] = await post(venue, '/fills', { account: RECORDED_ORDER_ACCOUNT, since: new Date(0) });
      expect(status).toBe(200);
      expect(userVenueAnswerJson(answer)).toBe(JSON.stringify(encodeVenueWire(await fills())));
      return (answer as { value: readonly unknown[] }).value;
    };
    const before = await read();
    mutable.amount = parseAmount('1.5');
    rows = Object.freeze([first, mutable, added]);
    const after = await read();
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(before).toHaveLength(2);
    expect(after).toHaveLength(3);
    expect(await read()).toBe(after);
    account = '2';
    rows = Object.freeze([Object.freeze({ ...first, amount: parseAmount('7') })]);
    expect((await read())[0]).not.toBe(before[0]);
  });
  // Catches: a market that moved sent with its old price or in another shape, and one that stayed still packed again for every new list.
  it('writes only the markets that moved, and the whole list exactly as if every one had been written anew', async () => {
    const base = recorded();
    const at = new Date(RECORDED_ORDER_NOW_MS);
    const rule = Object.freeze({ known: true, value: at });
    const row = (symbol: string, price: string) =>
      Object.freeze({
        symbol,
        mark: { known: true, value: parseAmount(price) },
        tickSize: parseAmount('0.1'),
        markRule: rule,
        oracleRule: Object.freeze({ known: true, value: 7n }),
        feeTerms: Object.freeze({ known: true, value: Object.freeze({ feeTimes: parseAmount('1'), left: undefined }) }),
        orderTypes: Object.freeze(['limit', undefined, null]),
        index: undefined,
        maxOrderQty: null,
      });
    const still = row('BTC-PERP', '100000');
    const answer = (value: readonly unknown[]) =>
      Object.freeze({ venueId: base.venue.id, account: undefined, value: Object.freeze(value), asOf: at, reportedAt: at });
    let list = answer([still, row('ETH-PERP', '1576.6'), { symbol: 'open', mark: 1n }]);
    const venue = Object.assign(base, { markets: async () => list });
    const plain = (value: unknown) =>
      JSON.stringify(encodeVenueWire(value), (_key, inner: unknown) => (typeof inner === 'bigint' ? inner.toString() : inner));
    const read = async () => {
      const [status, wire] = await post(venue, '/markets', { account: null });
      expect(status).toBe(200);
      expect(userVenueAnswerJson(wire)).toBe(plain(list));
      expect(userVenueAnswerJson(wire)).toBe(plain(list));
      return (wire as { value: readonly unknown[] }).value;
    };
    const before = await read();
    list = answer([still, row('ETH-PERP', '1576.7')]);
    const after = await read();
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toMatchObject({ mark: { value: '1576.7' } });
    list = answer([]);
    expect(await read()).toEqual([]);
  });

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

  // Catches: coins that went into staking and stand in no list, so every day before counted them as never owned. Shapes as the exchange lists them.
  it('the own-moves read lists what was staked and what came back, in the coin itself', async () => {
    const NOW = RECORDED_ORDER_NOW_MS;
    const stake = { type: 'cStakingTransfer', token: 'HYPE' };
    const ledger = [
      { ...stake, amount: '100.10989801', isDeposit: true },
      { ...stake, amount: '2.880815', isDeposit: false },
    ].map((delta, n) => ({ time: NOW + n, hash: `0x${String(n).repeat(64)}`, delta }));
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      clock: () => new Date(NOW + 60_000),
      fetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(ledger) }),
    });
    const moves = (await venue.ownMoves(RECORDED_ORDER_ACCOUNT)).value;
    expect(moves.map((one) => [one.with, one.direction, one.asset, formatAmount(one.amount), one.place])).toEqual([
      ['staking', 'out', 'HYPE', '100.10989801', ''],
      ['staking', 'in', 'HYPE', '2.880815', ''],
    ]);
  });

  // Catches: a claimed reward, an airdrop, a loan or a fee that stands in no list, so every day before it is told too high, and what stayed inside
  // the account or stands in its result already told a second time (#19172). Shapes as the exchange lists them on public accounts.
  it('the own-moves read lists what the exchange itself gave, lent and took, and nothing that stayed inside the account', async () => {
    const NOW = RECORDED_ORDER_NOW_MS;
    const lends = { type: 'borrowLend', token: 'USDC' };
    const ledger = [
      { type: 'accountActivationGas', token: 'USDC', amount: '1.0' },
      { type: 'rewardsClaim', amount: '4487.624824', token: '' },
      { type: 'rewardsClaim', amount: '12.5', token: 'USDH' },
      { type: 'spotGenesis', token: 'KNTQ', amount: '20767.64622' },
      { type: 'spotGenesis', token: 'MAX', amount: '0.0' },
      { type: 'spotGenesis', token: 'USDC', amount: '-27581.486048' },
      { ...lends, operation: 'supply', amount: '63.0', interestAmount: '0.0' },
      { ...lends, operation: 'withdraw', amount: '63.73831119', interestAmount: '0.73831119' },
      { ...lends, operation: 'borrow', amount: '500.0', interestAmount: '0.0' },
      { ...lends, operation: 'repay', amount: '501.28183898', interestAmount: '1.28183898' },
      { type: 'deployGasAuction', token: 'HYPE', amount: '500.0' },
      { type: 'gossipPriorityGasAuction', token: 'HYPE', amount: '0.1' },
      { type: 'activateDexAbstraction', dex: 'xyz', token: 'USDC', amount: '699.560636' },
      { type: 'reserveRequestWeight', usdc: '10.0', weight: 20_000 },
    ].map((delta, n) => ({ time: NOW + n, hash: `0x${n.toString(16).repeat(64)}`, delta }));
    const answering = (rows: unknown) =>
      new HyperliquidTestnetUserVenue({
        appEnv: 'test',
        clock: () => new Date(NOW + 60_000),
        fetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(rows) }),
      });
    const venue = answering(ledger);
    const moves = (await venue.ownMoves(RECORDED_ORDER_ACCOUNT)).value;
    expect(moves.map((one) => [one.with, one.direction, one.asset, formatAmount(one.amount), one.place])).toEqual([
      ['opening', 'out', 'USDC', '1', ''],
      ['reward', 'in', 'USDC', '4487.624824', ''],
      ['reward', 'in', 'USDH', '12.5', ''],
      ['airdrop', 'in', 'KNTQ', '20767.64622', ''],
      ['airdrop', 'out', 'USDC', '27581.486048', ''],
      ['lending', 'out', 'USDC', '63', ''],
      ['lending', 'in', 'USDC', '63.73831119', ''],
      ['loan', 'in', 'USDC', '500', ''],
      ['loan', 'out', 'USDC', '501.28183898', ''],
      ['auction', 'out', 'HYPE', '500', ''],
      ['auction', 'out', 'HYPE', '0.1', ''],
    ]);
    // what of it is interest, which no balance had told before
    expect(moves.flatMap((one) => (one.interest === undefined ? [] : [formatAmount(one.interest)]))).toEqual([
      '0',
      '0.73831119',
      '0',
      '1.28183898',
    ]);
    expect((await venue.arrivals(RECORDED_ORDER_ACCOUNT)).value).toEqual([]);
    expect((await venue.departures(RECORDED_ORDER_ACCOUNT)).value).toEqual([]);
    const odd = answering([{ time: NOW, hash: `0x${'1'.repeat(64)}`, delta: { ...lends, operation: 'swapped', amount: '1.0' } }]);
    await expect(odd.ownMoves(RECORDED_ORDER_ACCOUNT)).rejects.toThrow('does not say what it did');
  });

  /** An account at the exchange whose loans can change after any answer about it. Figures as the test network told them of public accounts on 1 January 2027. */
  const lender = (answers: { ledger?: string[]; loans: unknown[]; spot?: unknown; cash?: readonly string[] }) => {
    const asked: string[] = [];
    const moved = (answers.ledger ?? ['deposit', 'borrowLend']).map((type, n) => ({
      time: RECORDED_ORDER_NOW_MS + n,
      hash: `0x${String(n).repeat(64)}`,
      delta: { type, token: 'USDC', amount: '1.0', operation: 'borrow' },
    }));
    const tokens = Object.entries({ 0: 'USDC', 1105: 'HYPE', 1204: 'USDH' }).map(([index, name]) => ({
      name,
      index: Number(index),
      szDecimals: 2,
      weiDecimals: 8,
      tokenId: `0x${index.padStart(32, '0')}`,
      isCanonical: true,
    }));
    const next = <T>(list: readonly T[], type: string): T => list[Math.min(asked.filter((one) => one === type).length, list.length) - 1]!;
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      clock: () => new Date(RECORDED_ORDER_NOW_MS + 60_000),
      fetch: async (_url, init) => {
        const { type } = JSON.parse(String(init?.body)) as { type: string };
        asked.push(type);
        const says = (): unknown => {
          if (type === 'userNonFundingLedgerUpdates') return moved;
          if (type === 'borrowLendUserState') return { tokenToState: next(answers.loans, type), health: 'healthy', healthFactor: null };
          if (type === 'spotClearinghouseState')
            return (
              answers.spot ?? {
                balances: [{ coin: 'USDC', token: 0, total: next(answers.cash ?? [], type), hold: '0.0', entryNtl: '0.0' }],
              }
            );
          return { meta: { universe: [], marginTables: [] }, spotMeta: { tokens, universe: [] }, perpDexs: [null] }[type] ?? [];
        };
        return { ok: true, status: 200, text: async () => JSON.stringify(says()) };
      },
    });
    const read = async () => {
      const [status, body] = await post(venue, '/lending', { account: RECORDED_ORDER_ACCOUNT });
      expect(status).toBe(200);
      const { value } = body as { value: { asset: string; total: string; lentOut: string; owed: string; interest: string }[] | null };
      return value?.map((one) => [one.asset, one.total, one.lentOut, one.owed, one.interest]) ?? null;
    };
    return { venue, read, asked };
  };
  const lies = (basis: string, value = basis) => ({ basis, value });
  const owes = (basis: string, value = basis) => [[0, { borrow: lies(basis, value), supply: lies('0.0') }]];

  // Catches: borrowed dollars counted as their own and lent ones as gone (#19586), and a question more for everybody who never lent or borrowed.
  it('the lending read says of one moment what lies in the account, what is lent out and what is owed', async () => {
    const loans = [
      [0, { borrow: lies('10.0', '10.11797787'), supply: lies('50.0', '50.05592224') }],
      [1105, { borrow: lies('0.0'), supply: lies('1.0') }],
      [1204, { borrow: lies('0.0'), supply: lies('5000.0', '5001.49689201') }],
    ];
    const balances = [
      { coin: 'USDC', token: 0, total: '302.056534', hold: '0.0', entryNtl: '0.0' },
      { coin: 'HYPE', token: 1105, total: '2.223603', hold: '0.0', entryNtl: '73.67181927' },
    ];
    const one = lender({ loans: [loans], spot: { balances } });
    const told = [
      ['HYPE', '2.223603', '1', '0', '0'],
      ['USDC', '302.056534', '50.05592224', '10.11797787', '-0.06205563'],
      ['USDH', '0', '5001.49689201', '0', '1.49689201'],
    ];
    expect(await one.read()).toEqual(told);
    const first = one.asked.filter((type) => /State$/.test(type));
    expect(first).toEqual(['borrowLendUserState', 'spotClearinghouseState', 'borrowLendUserState']);
    // the last answer about the loans is the first of the next reading
    expect(await one.read()).toEqual(told);
    expect(one.asked.filter((type) => /State$/.test(type)).slice(first.length)).toEqual(['spotClearinghouseState', 'borrowLendUserState']);

    const never = lender({ ledger: ['deposit', 'withdraw'], loans: [loans], spot: { balances } });
    expect(await never.read()).toBeNull();
    expect(never.asked).toEqual(['userNonFundingLedgerUpdates']);

    // with portfolio margin the balance is what is theirs already
    const portfolio = { portfolioMarginEnabled: true, balances: [{ ...balances[0], total: '661.25443027', borrowed: '834.96466374' }] };
    expect(await lender({ loans: [owes('834.9')], spot: portfolio }).read()).toBeNull();
  });

  // Catches: $1,500 or $500 for $1,000 of their own, where somebody borrows or pays back between two answers (#19586).
  it('the lending read never puts the loans of one moment beside the balance of another', async () => {
    const own = (rows: string[][] | null) => (rows ?? []).map(([, total, , owed]) => Number(total) - Number(owed));
    // borrowed after the first answer: the balance has it, and the loans before it don't
    const borrows = lender({ loans: [[], owes('500.0')], cash: ['1500.0'] });
    expect(own(await borrows.read())).toEqual([1000]);
    expect(borrows.asked.filter((type) => type === 'spotClearinghouseState')).toHaveLength(2);
    // borrowed after the balance
    expect(own(await lender({ loans: [[], owes('500.0')], cash: ['1000.0', '1500.0'] }).read())).toEqual([1000]);
    // paid back with its interest, before the balance and after it
    expect(own(await lender({ loans: [owes('500.0', '500.02'), owes('0.0')], cash: ['999.98'] }).read())).toEqual([999.98]);
    expect(own(await lender({ loans: [owes('500.0', '500.02'), owes('0.0')], cash: ['1500.0', '999.98'] }).read())).toEqual([999.98]);
    // interest alone is no loan, and asks for nothing again
    const waits = lender({ loans: [owes('500.0', '500.01'), owes('500.0', '500.02')], cash: ['1500.0'] });
    expect(own(await waits.read())).toEqual([999.98]);
    expect(waits.asked.filter((type) => type === 'borrowLendUserState')).toHaveLength(2);

    // where the two can't be brought together, or one of them doesn't come, it is refused and never told without it
    const restless = lender({ loans: ['100.0', '200.0', '300.0', '400.0', '500.0'].map((basis) => owes(basis)), cash: ['1500.0'] });
    await expect(restless.venue.lentAndOwed(RECORDED_ORDER_ACCOUNT)).rejects.toThrow('the loans changed each time');
    for (const bad of [undefined, [[999, { borrow: lies('5.0'), supply: lies('0.0') }]], [[0, { borrow: lies('5.0') }]]])
      await expect(lender({ loans: [bad], cash: ['1500.0'] }).venue.lentAndOwed(RECORDED_ORDER_ACCOUNT)).rejects.toThrow();
  });

  // Catches: "not known" for good after a move to a sub-account or a vault (#17004), the leader's part of a vault counted as money that
  // came back, a move of somebody else in the same vault, and a move told as money that arrived from or went to somebody. Shapes as the testnet answers them.
  it('the own-moves read lists what went to and from sub-accounts and vaults, and the other two lists leave it out', async () => {
    const NOW = RECORDED_ORDER_NOW_MS;
    const owner = RECORDED_ORDER_ACCOUNT.owner.toLowerCase();
    const [sub, vault, other] = ['a1', 'b2', 'c3'].map((two) => `0x${two.repeat(20)}`);
    const hash = (n: number) => `0x${String(n).padStart(2, '0').repeat(32)}`;
    const taken = { type: 'vaultWithdraw', vault, closingCost: '0.0', basis: '998.999999' };
    const deltas = [
      { type: 'subAccountTransfer', usdc: '1000.0', user: owner, destination: sub },
      { type: 'subAccountTransfer', usdc: '250.5', user: sub, destination: owner },
      { type: 'vaultCreate', vault, usdc: '899.0', fee: '100.0' },
      { type: 'vaultDeposit', vault, usdc: '999.0' },
      { ...taken, user: owner, requestedUsd: '999.269802', commission: '0.02698', netWithdrawnUsd: '999.242822' },
      { ...taken, user: other, requestedUsd: '5.0', commission: '0.0', netWithdrawnUsd: '5.0' },
      { type: 'vaultDistribution', vault, usdc: '9.900348' },
      { type: 'vaultDistribution', vault, usdc: '0.0' },
      { type: 'vaultLeaderCommission', user: owner, usdc: '0.344222' },
    ];
    const ledger = deltas.map((delta, n) => ({ time: NOW + n, hash: hash(n), delta }));
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      clock: () => new Date(NOW + 60_000),
      fetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(ledger) }),
    });
    const [status, answer] = await post(venue, '/own-moves', { account: RECORDED_ORDER_ACCOUNT });
    expect(status).toBe(200);
    const moves = decodeVenueWire<Awaited<ReturnType<typeof venue.ownMoves>>>(answer).value;
    expect(new Set(moves.map((one) => one.asset))).toEqual(new Set([PERP_COLLATERAL_ASSET]));
    expect(
      moves.map((one) => [
        one.moveId,
        one.with,
        one.direction,
        formatAmount(one.amount),
        one.accountFee === undefined ? null : formatAmount(one.accountFee),
        one.place,
        one.movedAt.getTime() - NOW,
      ]),
    ).toEqual([
      [`own-move:${hash(0)}`, 'sub_account', 'out', '1000', null, sub, 0],
      [`own-move:${hash(1)}`, 'sub_account', 'in', '250.5', null, sub, 1],
      [`own-move:${hash(2)}`, 'vault', 'out', '899', '100', vault, 2],
      [`own-move:${hash(3)}`, 'vault', 'out', '999', null, vault, 3],
      [`own-move:${hash(4)}`, 'vault', 'in', '999.242822', null, vault, 4],
      [`own-move:${hash(6)}`, 'vault', 'in', '9.900348', null, vault, 6],
    ]);
    expect((await venue.arrivals(RECORDED_ORDER_ACCOUNT)).value).toEqual([]);
    expect((await venue.departures(RECORDED_ORDER_ACCOUNT)).value).toEqual([]);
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

describe('the lane a caller names', () => {
  // Catches: a close, a cancel or a stop that loses the room kept for it, because its lane is not known here and counts as a job of our own.
  it('is the one its reads are counted in, an exit too, and an unknown one is the last in line', async () => {
    const heard: string[] = [];
    const venue = Object.assign(recorded(), {
      openOrders: async () => {
        heard.push(requestLane());
        return { venueId: 'TEST', value: [], asOf: new Date(0), reportedAt: null };
      },
    });
    const server = http.createServer(userVenueHandler(venue, info));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/open-orders`;
    const body = JSON.stringify(encodeVenueWire({ account: RECORDED_ORDER_ACCOUNT }));
    try {
      for (const lane of ['exit', 'order', 'person', 'watch', 'background', 'TEST'])
        await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', [VENUE_LANE_HEADER]: lane }, body });
      expect(heard).toEqual(['exit', 'order', 'person', 'watch', 'background', 'background']);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('a caller that hangs up before its answer', () => {
  const owner = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
  const ask = (url: string, path: string, body: unknown, signal: AbortSignal = AbortSignal.timeout(10_000)) =>
    globalThis
      .fetch(`${url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [VENUE_LANE_HEADER]: 'person' },
        body: JSON.stringify(encodeVenueWire(body)),
        signal,
      })
      .then(
        (res) => res.status,
        () => 'left',
      );
  const orders = (url: string, n: number, signal?: AbortSignal) =>
    ask(url, '/open-orders', { account: { owner: owner(n), subAccount: null } }, signal);

  // Catches: an order dropped halfway because svc-trade stopped waiting for its answer; every other case waits for the answer.
  it('an order on its way knows nothing of it, and a read does', async () => {
    const callers = new Map<string, AbortSignal | null>();
    const never = (name: string) => () => {
      callers.set(name, requestCaller());
      return new Promise<never>(() => {});
    };
    const venue = Object.assign(recorded(), { submit: never('submit'), openOrders: never('read') });
    const server = http.createServer(userVenueHandler(venue, info));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const leaving = new AbortController();
      const { signal } = leaving;
      const answers = Promise.all([ask(url, '/submit', { prepared: {}, signature: {} }, signal), orders(url, 1, signal)]);
      await expect.poll(() => callers.size, { interval: 1 }).toBe(2);
      leaving.abort();
      expect(await answers).toEqual(['left', 'left']);
      await expect.poll(() => callers.get('read')?.aborted, { interval: 1 }).toBe(true);
      expect(callers.get('submit')).toBeNull();
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('O(1) frozen-object ETag and 304 Not Modified (userVenueHandler)', () => {
  // Catches: unchanged frozen AsOf reads repacking and re-sending full bodies, losing live asOf/reportedAt semantics,
  // leaking ETags across accounts sharing a frozen singleton (e.g. EMPTY), or emitting ETags on mutating/non-AsOf routes.
  it('emits ETag on frozen AsOf reads, returns 304 with live timestamps on match, and returns 200 on change or scope switch', async () => {
    let now = new Date('2026-12-24T10:00:00.000Z');
    let reportedAt: Date | null | undefined = null;
    let frozenList: readonly unknown[] = Object.freeze([{ symbol: 'BTC-PERP' }]);
    const emptySingleton = Object.freeze([]);
    let accountTag = '1';
    let wholeFrozen: Readonly<{ venueId: string; value: readonly unknown[]; asOf: Date; reportedAt: Date }> = Object.freeze({
      venueId: 'hyperliquid-testnet',
      value: Object.freeze([{ asset: 'USDC' }]),
      asOf: now,
      reportedAt: now,
    });
    const base = recorded();
    const venue = Object.assign(base, {
      markets: async () => ({
        venueId: base.venue.id,
        value: frozenList,
        asOf: now,
        ...(reportedAt !== undefined ? { reportedAt } : {}),
      }),
      openOrders: async () => ({
        venueId: base.venue.id,
        account: accountTag,
        value: emptySingleton,
        asOf: now,
        reportedAt: now,
      }),
      balances: async () => wholeFrozen,
      fills: async () => ({
        venueId: base.venue.id,
        value: emptySingleton,
        asOf: now,
        reportedAt: now,
        more: true,
      }),
    });

    const boot = async () => {
      vi.resetModules();
      const fresh = await import('./http-server.js');
      return fresh.userVenueHandler(venue, info);
    };
    let handler = await boot();
    const server = http.createServer((req, res) => handler(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const postHttp = (path: string, body: unknown, ifNoneMatch?: string) =>
      globalThis.fetch(`${url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {}) },
        body: JSON.stringify(encodeVenueWire(body)),
      });

    try {
      // 1. aroundFrozen with reportedAt: null -> 200 + ETag, then 304 with live x-venue-as-of and x-venue-reported-at: null.
      const m1 = await postHttp('/markets', { account: null });
      expect(m1.status).toBe(200);
      const etag1 = m1.headers.get('etag');
      expect(etag1).toMatch(/^"v\d+"$/);
      expect(decodeVenueWire<{ value: unknown; reportedAt: unknown }>(await m1.json())).toMatchObject({
        value: [{ symbol: 'BTC-PERP' }],
        reportedAt: null,
      });

      now = new Date('2026-12-24T10:00:05.000Z');
      const m2 = await postHttp('/markets', { account: null }, etag1!);
      expect(m2.status).toBe(304);
      expect(await m2.text()).toBe('');
      expect(m2.headers.get('etag')).toBe(etag1);
      expect(m2.headers.get('x-venue-as-of')).toBe(now.toISOString());
      expect(m2.headers.get('x-venue-reported-at')).toBe('null');

      // 2. reportedAt as Date -> ISO string header; reportedAt undefined -> header omitted.
      reportedAt = new Date('2026-12-24T10:00:04.000Z');
      now = new Date('2026-12-24T10:00:06.000Z');
      const m3 = await postHttp('/markets', { account: null }, etag1!);
      expect(m3.status).toBe(304);
      expect(m3.headers.get('x-venue-as-of')).toBe(now.toISOString());
      expect(m3.headers.get('x-venue-reported-at')).toBe(reportedAt.toISOString());

      reportedAt = undefined;
      now = new Date('2026-12-24T10:00:07.000Z');
      const m4 = await postHttp('/markets', { account: null }, etag1!);
      expect(m4.status).toBe(304);
      expect(m4.headers.get('x-venue-as-of')).toBe(now.toISOString());
      expect(m4.headers.get('x-venue-reported-at')).toBeNull();

      // 3. New frozen value -> 200 with a new ETag immediately.
      frozenList = Object.freeze([{ symbol: 'ETH-PERP' }]);
      now = new Date('2026-12-24T10:00:08.000Z');
      const m5 = await postHttp('/markets', { account: null }, etag1!);
      expect(m5.status).toBe(200);
      const etag5 = m5.headers.get('etag');
      expect(etag5).toMatch(/^"v\d+"$/);
      expect(etag5).not.toBe(etag1);
      expect(decodeVenueWire<{ value: unknown }>(await m5.json()).value).toEqual([{ symbol: 'ETH-PERP' }]);

      // 4. Whole-frozen AsOf (like PracticeVenue.markets()) also emits ETag + returns 304 until replaced.
      const b1 = await postHttp('/balances', { account: RECORDED_ORDER_ACCOUNT });
      expect(b1.status).toBe(200);
      const bTag = b1.headers.get('etag');
      expect(bTag).toMatch(/^"v\d+"$/);
      const b2 = await postHttp('/balances', { account: RECORDED_ORDER_ACCOUNT }, bTag!);
      expect(b2.status).toBe(304);
      expect(b2.headers.get('x-venue-as-of')).toBe(wholeFrozen.asOf.toISOString());
      wholeFrozen = Object.freeze({
        venueId: 'hyperliquid-testnet',
        value: Object.freeze([{ asset: 'ETH' }]),
        asOf: now,
        reportedAt: now,
      });
      const b3 = await postHttp('/balances', { account: RECORDED_ORDER_ACCOUNT }, bTag!);
      expect(b3.status).toBe(200);
      expect(b3.headers.get('etag')).not.toBe(bTag);

      // 5. Same frozen EMPTY singleton with different `account` field gets a distinct ETag (never falsely 304s across accounts).
      const o1 = await postHttp('/open-orders', { account: RECORDED_ORDER_ACCOUNT });
      expect(o1.status).toBe(200);
      const oTag1 = o1.headers.get('etag');
      expect(oTag1).toMatch(/^"v\d+"$/);
      accountTag = '2';
      const o2 = await postHttp('/open-orders', { account: RECORDED_ORDER_ACCOUNT }, oTag1!);
      expect(o2.status).toBe(200);
      expect(o2.headers.get('etag')).not.toBe(oTag1);

      // 6. Extra non-AsOf fields (e.g. `more: true` on paginated fills) NEVER emit ETag or return 304.
      const f1 = await postHttp('/fills', { account: RECORDED_ORDER_ACCOUNT, since: new Date(0), past: false });
      expect(f1.status).toBe(200);
      expect(f1.headers.get('etag')).toBeNull();

      // Catches: the first tag on a fresh venue validating the previous process's BTC list (#18626).
      // Replacing a value within one process never resets its counter.
      handler = await boot();
      const restarted = await postHttp('/markets', { account: null }, etag1!);
      expect(restarted.status).toBe(200);
      expect(decodeVenueWire<{ value: unknown }>(await restarted.json()).value).toEqual([{ symbol: 'ETH-PERP' }]);
      const freshTag = restarted.headers.get('etag');
      expect(freshTag).toMatch(/^"v\d+"$/);
      expect(freshTag).not.toBe(etag1);
      expect((await postHttp('/markets', { account: null }, freshTag!)).status).toBe(304);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('serves live 304 on unchanged recorded /markets and returns 200 with a new ETag as soon as a mark moves', async () => {
    const replay = replayRecording(loadOrderRecording());
    let now = RECORDED_ORDER_NOW_MS;
    let moved = false;
    const { server, url } = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      clock: () => new Date(now),
      fetch: async (target, init) => {
        const answer = await replay(target, init);
        if (!moved || !init.body.includes('"metaAndAssetCtxs"')) return answer;
        const text = (await answer.text()).replace(/"markPx":"\d/g, '"markPx":"9');
        return { ...answer, text: async () => text };
      },
    });
    try {
      const ask = (ifNoneMatch?: string) =>
        globalThis.fetch(`${url}/markets`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {}) },
          body: JSON.stringify({ account: null }),
        });
      const r1 = await ask();
      expect(r1.status).toBe(200);
      const etag1 = r1.headers.get('etag');
      expect(etag1).toMatch(/^"v\d+"$/);

      now += 1_000;
      const r2 = await ask(etag1!);
      expect(r2.status).toBe(304);
      expect(await r2.text()).toBe('');
      expect(r2.headers.get('etag')).toBe(etag1);
      expect(r2.headers.get('x-venue-as-of')).toBe(new Date(now).toISOString());
      expect(r2.headers.get('x-venue-reported-at')).toBe('null');

      moved = true;
      now += 1_000;
      const r3 = await ask(etag1!);
      expect(r3.status).toBe(200);
      expect(r3.headers.get('etag')).not.toBe(etag1);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
