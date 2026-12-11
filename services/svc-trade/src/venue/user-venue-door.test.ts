import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError, type StepUpCheck, type StepUpCheckRequest } from '@intafaced/contracts';
import { add, div, mul, parseAmount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type VenueIntent,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { creditDepositLogs, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue, readDepositRoute, readWalletReads } from './http-user-venue.js';
import { listedTestStore, type MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore, type PreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, parseBuilderFee, type BuilderFeeValue } from './user-venue-door.js';

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111a1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333a3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

/** A TEST wallet with a fixed key, so every run signs the same bytes. */
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue door')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') };

/** A step-up that records what it was asked and answers as told. */
function stepUp(answer: 'approve' | 'required') {
  const calls: StepUpCheckRequest[] = [];
  const check: StepUpCheck = {
    async require(req) {
      calls.push(req);
      if (answer === 'required') throw new StepUpCheckError('confirm first', 'identity.step_up_required');
      return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
    },
  };
  return { check, calls };
}

function closeServer(server: http.Server) {
  return new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

/** A loopback server that answers each request as `handle` says (or never). */
async function fakeVenue(handle: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  const server = http.createServer((req, res) => {
    if (req.url === '/venue') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          venue: { id: 'fake', displayName: 'fake TEST venue', kind: 'external-dex', sequencedDepth: true, proofLevel: 'simulator' },
          chainId: 84532,
        }),
      );
      return;
    }
    req.resume();
    req.on('end', () => handle(req, res));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { server, url: `http://127.0.0.1:${port}` };
}

const somePrepared = (venueId: string): PreparedVenueAction => ({
  venueId,
  account: { venueId, owner, subAccount: null },
  signer,
  intent: { kind: 'revoke_agent', agentAddress: owner },
  nonce: '1',
  venueClientOrderId: null,
  typedData: {},
  digest: '0xabc',
  builderFee: null,
  preparedAt: new Date(),
});
const someSignature = { digest: '0xabc', signature: '0x00', signedBy: owner };

/**
 * Connect's own `GET /venue` shares the client's per-call timeout. A test that sets a short timeout to make one later call
 * time out gives the descriptor read a generous budget instead, so a slow answer on a loaded runner can't refuse the
 * connect before the call under test is reached (#7702). Every other call keeps the short timeout it was given.
 */
function patientConnect(inner: typeof fetch = fetch): typeof fetch {
  return (input, init) =>
    new URL(String(input instanceof Request ? input.url : input)).pathname === '/venue'
      ? inner(input, { ...init, signal: AbortSignal.timeout(10_000) })
      : inner(input, init);
}

describe('HttpUserVenue: a lost answer after send is never definite', () => {
  it('a submit that times out after the request was sent is definite:false timeout', async () => {
    const { server, url } = await fakeVenue(() => undefined); // receives the body, never answers
    try {
      const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 200, fetch: patientConnect() });
      expect(venue.chainId).toBe(84532);
      expect(await venue.submit(somePrepared(venue.venue.id), someSignature)).toEqual({ definite: false, reason: 'timeout' });
    } finally {
      await closeServer(server);
    }
  });

  it('a connection dropped after the request was sent is definite:false connection_lost', async () => {
    const { server, url } = await fakeVenue((req) => req.socket.destroy());
    try {
      const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
      expect(await venue.submit(somePrepared(venue.venue.id), someSignature)).toEqual({ definite: false, reason: 'connection_lost' });
    } finally {
      await closeServer(server);
    }
  });

  it('a 5xx or an answer that does not parse after send is definite:false venue_error_after_send', async () => {
    let mode: '500' | 'garbage' | 'shape' = '500';
    const { server, url } = await fakeVenue((_req, res) => {
      res.writeHead(mode === '500' ? 500 : 200, { 'content-type': 'application/json' });
      res.end(mode === 'garbage' ? '{not json' : mode === 'shape' ? '{"accepted":true}' : '{"error":"boom"}');
    });
    try {
      const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
      for (const m of ['500', 'garbage', 'shape'] as const) {
        mode = m;
        expect(await venue.submit(somePrepared(venue.venue.id), someSignature)).toEqual({
          definite: false,
          reason: 'venue_error_after_send',
        });
      }
    } finally {
      await closeServer(server);
    }
  });

  it('a refused connection on submit is the venue being down, never a definite refusal of the action', async () => {
    const { server, url } = await fakeVenue(() => undefined);
    // A refused connection, raised the way undici raises it, on every call once `refuse` is set. Injected rather than
    // produced by closing the server: how a closed loopback port fails (refused, or a reset pooled socket) differs by
    // machine, and the code under test is the classification, not the kernel.
    let refuse = false;
    const refusing: typeof fetch = async (input, init) => {
      if (refuse)
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
      return fetch(input, init);
    };
    const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 200, fetch: patientConnect(refusing) });
    await closeServer(server);
    refuse = true;
    await expect(venue.balances({ venueId: venue.venue.id, owner, subAccount: null })).rejects.toMatchObject({
      refusal: { code: 'venue_down' },
    });
    // Nothing reached the venue on this attempt, but an earlier send of the same bytes may have: no answer about the action.
    await expect(venue.submit(somePrepared(venue.venue.id), someSignature)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    await expect(HttpUserVenue.connect({ baseUrl: url, timeoutMs: 200, fetch: refusing })).rejects.toMatchObject({
      refusal: { code: 'venue_down' },
    });
  });
});

describe('UserVenueDoor against the TEST simulator over loopback HTTP', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('200000'), 'deposit:test:1');
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'BTC', a('1'), 'deposit:test:btc');
  });
  afterAll(async () => closeServer(server));

  function door(
    opts: {
      store?: PreparedActionStore;
      builder?: BuilderFeeValue | null;
      stepUp?: StepUpCheck;
      appEnv?: string;
      now?: () => Date;
      listings?: MemoryVenueListingStore;
    } = {},
  ) {
    const store = opts.store ?? new InMemoryPreparedActionStore();
    let connects = 0;
    const d = new UserVenueDoor({
      connect: async () => {
        connects += 1;
        return HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
      },
      appEnv: opts.appEnv ?? 'test',
      store,
      stepUp: opts.stepUp ?? stepUp('approve').check,
      builder: opts.builder === undefined ? BUILDER : opts.builder,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: opts.now ?? (() => new Date()),
      listings: new StoreVenueRoutingGate(opts.listings ?? listedTestStore(['BTC-USDC', 'BTC-PERP'])),
    });
    return { d, store, connects: () => connects };
  }

  const order = (n: number, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: a('0.1'),
    price: a('60010'),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${USER}:door-test:${n}`,
    builderFee: null,
    ...over,
  });

  it('prepare → sign (viem, fixed key) → submit → read, with our builder fee from the owner value', async () => {
    const { d } = door();
    const status = await d.status();
    // The simulator's orders name the wallet's own chain, so the owner's wallet signs them (no trading session needed).
    expect(status).toMatchObject({
      enabled: true,
      available: true,
      test: true,
      label: 'TEST',
      chainId: 84532,
      tradesSignedBy: 'owner_wallet',
    });

    // The builder fee approval first (owner-signed), keyed by the caller's own business key.
    const approve = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') },
      actionKey: `approve-builder:${USER}:1`,
    });
    expect((await d.submit(principal, approve.actionKey, await sign(approve.prepared))).outcome).toMatchObject({
      definite: true,
      accepted: true,
    });

    // A spot buy carries no builder fee: the venue charges none on the buying side of a spot trade (project-state #1888).
    const preview = await d.preview(principal, owner, order(1));
    expect(preview.value.role).toBe('taker');
    expect(preview.value.builderFee).toEqual({ known: true, value: { asset: 'BTC', amount: 0n } });
    const bought = await d.prepare(principal, { owner, signer, intent: order(1, { builderFee: { builder: owner, feeBps: a('5') } }) });
    expect(bought.prepared.builderFee).toBeNull();
    expect((await d.submit(principal, bought.actionKey, await sign(bought.prepared))).outcome).toMatchObject({ accepted: true });

    // A spot sell carries ours, and the request's own builder fee is replaced by the owner value.
    const sell = order(11, { side: 'sell', price: a('59000'), builderFee: { builder: owner, feeBps: a('0') } });
    const prepared = await d.prepare(principal, { owner, signer, intent: sell });
    expect(prepared.prepared.builderFee).toEqual({ builder: BUILDER.address, feeBps: a('1') });
    expect((prepared.prepared.typedData as TestVenueTypedData).domain.chainId).toBe(84532);
    const submitted = await d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(submitted.outcome).toMatchObject({ definite: true, accepted: true, order: { status: 'filled' } });

    const venue = await d.venue();
    const account = await d.account(owner);
    const read = await venue.orderByClientId(account, prepared.prepared.venueClientOrderId as string);
    expect(read.value).toMatchObject({ status: 'filled', filled: a('0.1') });
    const fills = (await venue.fills(account, new Date(0))).value.filter(
      (f) => f.venueClientOrderId === prepared.prepared.venueClientOrderId,
    );
    // 1 bps of each fill's quote notional, in USDC.
    const owed = fills.reduce((s, f) => add(s, div(mul(mul(f.price, f.amount), a('1')), a('10000'))), 0n);
    expect(owed > 0n).toBe(true);
    expect(fills.reduce((s, f) => s + f.builderFee, 0n)).toBe(owed);
    expect(fills.every((f) => f.feeAsset === 'USDC')).toBe(true);
  });

  it('council round 1: a send that landed but lost its answer, then a resend that hits a refused connection, stays not definite with its read-back', async () => {
    const store = new InMemoryPreparedActionStore();
    let refuseNext = false;
    const d = new UserVenueDoor({
      connect: async () => {
        const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        // The same venue, except that the next submit meets a refused connection (as the client now reports it).
        return Object.assign(Object.create(inner) as typeof inner, {
          submit: async (prepared: PreparedVenueAction, signature: Parameters<typeof inner.submit>[1]) => {
            if (refuseNext) throw new VenueRefusalError({ venueId: inner.venue.id, code: 'venue_down', detail: 'connection refused' });
            return inner.submit(prepared, signature);
          },
        });
      },
      appEnv: 'test',
      store,
      stepUp: stepUp('approve').check,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
    });
    const actionKey = `approve-builder:${USER}:council-r1`;
    const prepared = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') },
      actionKey,
    });
    const signature = await sign(prepared.prepared);
    sim.switches.loseAnswers = 1; // applied by the venue, then the answer is lost
    const first = await d.submit(principal, actionKey, signature);
    expect(first.outcome).toEqual({ definite: false, reason: 'timeout' });
    expect(await sim.builderFeeApproval(await d.account(owner), BUILDER.address).then((r) => r.value)).toBe(a('1'));
    refuseNext = true;
    const second = await d.submit(principal, actionKey, signature);
    expect(second.outcome).toEqual({ definite: false, reason: 'timeout' });
    expect(second.readBack).toEqual({ nonce: prepared.prepared.nonce });
    expect((await store.find(USER, actionKey))?.lastOutcome).toEqual({ definite: false, reason: 'timeout' });
    // A first send that never reached the venue is still the venue being down: nothing was signed and sent before.
    const fresh = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') },
      actionKey: `${actionKey}:b`,
    });
    await expect(d.submit(principal, `${actionKey}:b`, await sign(fresh.prepared))).rejects.toMatchObject({
      refusal: { code: 'venue_down' },
    });
  });

  it('one prepared action per business key: a second prepare returns the stored action; a resubmit re-sends the same bytes', async () => {
    const { d, store } = door();
    const first = await d.prepare(principal, { owner, signer, intent: order(2, { price: a('59000') }) });
    const second = await d.prepare(principal, { owner, signer, intent: order(2, { price: a('59000') }) });
    expect(second.reused).toBe(true);
    expect(second.prepared.digest).toBe(first.prepared.digest);
    expect(second.prepared.nonce).toBe(first.prepared.nonce);

    // The same key for another intent is refused, never a second action.
    await expect(d.prepare(principal, { owner, signer, intent: order(2, { price: a('58000') }) })).rejects.toMatchObject({
      code: 'idempotency.conflict',
    });

    const signature = await sign(first.prepared);
    const sent = await d.submit(principal, first.actionKey, signature);
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true, order: { status: 'open' } });
    // A later submit with other bytes still sends the stored signature: the venue answers its first answer, one order.
    const again = await d.submit(principal, first.actionKey, { ...signature, signature: `${signature.signature.slice(0, -2)}00` });
    expect(again.outcome).toEqual(sent.outcome);
    expect((await store.find(USER, first.actionKey))?.signature?.signature).toBe(signature.signature);
    const open = (await (await d.venue()).openOrders(await d.account(owner))).value.filter(
      (o) => o.venueClientOrderId === first.prepared.venueClientOrderId,
    );
    expect(open).toHaveLength(1);
  });

  it('a lost submit answer is definite:false with where to read back; the re-send of the stored bytes is one order', async () => {
    const { d } = door();
    const p = await d.prepare(principal, { owner, signer, intent: order(3, { price: a('58500') }) });
    sim.switches.loseAnswers = 1;
    const lost = await d.submit(principal, p.actionKey, await sign(p.prepared));
    expect(lost.outcome).toEqual({ definite: false, reason: 'timeout' });
    expect(lost.readBack).toEqual({ venueClientOrderId: p.prepared.venueClientOrderId });
    const resent = await d.submit(principal, p.actionKey, await sign(p.prepared));
    expect(resent.outcome).toMatchObject({ definite: true, accepted: true });
    const open = (await (await d.venue()).openOrders(await d.account(owner))).value.filter(
      (o) => o.venueClientOrderId === p.prepared.venueClientOrderId,
    );
    expect(open).toHaveLength(1);
  });

  it('bad signature bytes are refused before they are stored; the key then completes with a good signature', async () => {
    const { d, store } = door();
    const p = await d.prepare(principal, { owner, signer, intent: order(6, { price: a('58200') }) });
    await expect(
      d.submit(principal, p.actionKey, { digest: p.prepared.digest, signature: '0xdead', signedBy: owner }),
    ).rejects.toMatchObject({
      refusal: { code: 'signature_mismatch' },
    });
    // A well-formed signature by another key, claiming our signer, is refused the same way.
    const other = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet someone else')));
    const t = p.prepared.typedData as TestVenueTypedData;
    const forged = await other.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    await expect(d.submit(principal, p.actionKey, { digest: p.prepared.digest, signature: forged, signedBy: owner })).rejects.toMatchObject(
      {
        refusal: { code: 'signature_mismatch' },
      },
    );
    expect((await store.find(USER, p.actionKey))?.signature).toBeNull();
    const ok = await d.submit(principal, p.actionKey, await sign(p.prepared));
    expect(ok.outcome).toMatchObject({ definite: true, accepted: true });
  });

  it('a definite outcome is never replaced by a later not-definite one (in-memory store)', async () => {
    const store = new InMemoryPreparedActionStore();
    const k = `order:${USER}:door-test:outcome`;
    await store.insertOnce(USER, k, somePrepared('v'), new Date());
    const accepted = await store.recordOutcome(USER, k, { definite: false, reason: 'timeout' });
    expect(accepted).toEqual({ definite: false, reason: 'timeout' });
    const definite: VenueSubmitOutcome = {
      definite: true,
      accepted: false,
      refusal: { venueId: 'v', code: 'venue_down', detail: 'x' },
      asOf: new Date('2026-11-08T20:00:00.000Z'),
    };
    expect(await store.recordOutcome(USER, k, definite)).toEqual(definite);
    expect(await store.recordOutcome(USER, k, { definite: false, reason: 'already_submitted' })).toEqual(definite);
    expect((await store.find(USER, k))?.lastOutcome).toEqual(definite);
  });

  it('a changed builder fee between two prepares of one key refuses trade.venue_builder_fee_changed, not "key reused"', async () => {
    const store = new InMemoryPreparedActionStore();
    const before = door({ store });
    const approve = await before.d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('2') },
      actionKey: `approve-builder:${USER}:fee-change`,
    });
    await before.d.submit(principal, approve.actionKey, await sign(approve.prepared));
    // A spot sell: a spot buy carries no builder fee, so its fee can't change.
    const sellAt = (price: string) => order(7, { side: 'sell', amount: a('0.01'), price: a(price) });
    await before.d.prepare(principal, { owner, signer, intent: sellAt('71300') });
    const after = door({ store, builder: { address: BUILDER.address, feeBps: a('2') } });
    await expect(after.d.prepare(principal, { owner, signer, intent: sellAt('71300') })).rejects.toMatchObject({
      code: 'trade.venue_builder_fee_changed',
      status: 409,
    });
    // Another change to the order is still "key reused".
    await expect(after.d.prepare(principal, { owner, signer, intent: sellAt('71400') })).rejects.toMatchObject({
      code: 'idempotency.conflict',
    });
  });

  it('an unlisted symbol is refused unknown_market, never as a blank builder fee; the market list is read once for many orders', async () => {
    const { d } = door({ builder: null });
    await expect(d.prepare(principal, { owner, signer, intent: order(21, { symbol: 'NOPE-USDC' }) })).rejects.toMatchObject({
      refusal: { code: 'unknown_market' },
    });
    await expect(d.preview(principal, owner, order(22, { symbol: 'btc-usdc' }))).rejects.toMatchObject({
      refusal: { code: 'unknown_market' },
    });
    const venue = await d.venue();
    const markets = vi.spyOn(venue, 'markets');
    await d.preview(principal, owner, order(23, { price: a('50000') }));
    await d.preview(principal, owner, order(24, { price: a('50001') }));
    // The two refusals above already read the list; two more orders inside the minute read nothing more.
    expect(markets).toHaveBeenCalledTimes(0);
  });

  it('unlisted symbols re-read the market list at most once every 5 seconds, and a market listed since is found after that', async () => {
    let t = Date.UTC(2026, 10, 9, 12);
    const { d } = door({ builder: null, now: () => new Date(t) });
    const venue = await d.venue();
    const listed = venue.markets.bind(venue);
    const markets = vi.spyOn(venue, 'markets');
    // A sell: once its market is found, the blank builder fee refuses it, before the venue is asked.
    const unlisted = (n: number) => d.preview(principal, owner, order(n, { symbol: 'NEW-USDC', side: 'sell' }));
    await expect(unlisted(31)).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
    expect(markets).toHaveBeenCalledTimes(1);
    // Many more misses inside 5 seconds are refused from the list just read: no venue read each.
    for (let n = 32; n < 42; n += 1) await expect(unlisted(n)).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
    t += 4_999;
    await expect(unlisted(42)).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
    expect(markets).toHaveBeenCalledTimes(1);
    // After 5 seconds a miss reads the list again, so a market the venue lists now is found.
    t += 1;
    markets.mockImplementationOnce(async (account) => {
      const list = await listed(account);
      return { ...list, value: [...list.value, { ...list.value.find((m) => m.symbol === 'BTC-USDC')!, symbol: 'NEW-USDC' }] };
    });
    await expect(unlisted(43)).rejects.toMatchObject({ refusal: { code: 'builder_fee_not_published' } });
    expect(markets).toHaveBeenCalledTimes(2);
  });

  it('reading markets() never resets the 5s miss-reread window for a market added right afterwards', async () => {
    let t = Date.UTC(2026, 10, 9, 12);
    const { d } = door({ builder: null, now: () => new Date(t) });
    const venue = await d.venue();
    const listed = venue.markets.bind(venue);
    const markets = vi.spyOn(venue, 'markets');
    // Prime marketList at t, then advance past the 5s miss window and call d.markets() (e.g. svc-ws polling /tickers).
    await d.preview(principal, owner, order(44, { price: a('50000') }));
    expect(markets).toHaveBeenCalledTimes(1);
    t += 10_000;
    await d.markets();
    expect(markets).toHaveBeenCalledTimes(2);
    // 1s after d.markets(), a brand-new market appears on the venue; preview must still re-read and find it.
    t += 1_000;
    markets.mockImplementationOnce(async (account) => {
      const list = await listed(account);
      return { ...list, value: [...list.value, { ...list.value.find((m) => m.symbol === 'BTC-USDC')!, symbol: 'FRESH-USDC' }] };
    });
    await expect(d.preview(principal, owner, order(45, { symbol: 'FRESH-USDC', side: 'sell' }))).rejects.toMatchObject({
      refusal: { code: 'builder_fee_not_published' },
    });
    expect(markets).toHaveBeenCalledTimes(3);
  });

  it('a market the venue lists and we approved since the last list read is found at once, inside the 5s window (#11322)', async () => {
    let t = Date.UTC(2026, 10, 9, 12);
    const venueId = (await door().d.venue()).venue.id;
    // Our approved listing for FRESH-USDC is written while another order's read of the venue's list is still fresh.
    const { d } = door({
      builder: null,
      now: () => new Date(t),
      listings: listedTestStore(['BTC-USDC', 'BTC-PERP', 'FRESH-USDC'], venueId),
    });
    const venue = await d.venue();
    const listed = venue.markets.bind(venue);
    const markets = vi.spyOn(venue, 'markets');
    // Another caller's order reads the list at t: it does not hold FRESH-USDC yet.
    await d.preview(principal, owner, order(46, { price: a('50000') }));
    expect(markets).toHaveBeenCalledTimes(1);
    // 1s later the venue lists FRESH-USDC; an order on it is found, not refused unknown_market from the list just read.
    t += 1_000;
    markets.mockImplementationOnce(async (account) => {
      const list = await listed(account);
      return { ...list, value: [...list.value, { ...list.value.find((m) => m.symbol === 'BTC-USDC')!, symbol: 'FRESH-USDC' }] };
    });
    const fresh = (n: number) => d.preview(principal, owner, order(n, { symbol: 'FRESH-USDC', side: 'sell' }));
    await expect(fresh(47)).rejects.toMatchObject({ refusal: { code: 'builder_fee_not_published' } });
    expect(markets).toHaveBeenCalledTimes(2);
    // A symbol with no approved listing still refuses from the list just read, with no venue read.
    await expect(d.preview(principal, owner, order(48, { symbol: 'NOPE-USDC', side: 'sell' }))).rejects.toMatchObject({
      refusal: { code: 'unknown_market' },
    });
    expect(markets).toHaveBeenCalledTimes(2);
  });

  it('an approved listing the venue does not list re-reads the venue at most once per symbol every 5 seconds', async () => {
    let t = Date.UTC(2026, 10, 9, 12);
    const venueId = (await door().d.venue()).venue.id;
    const { d } = door({ builder: null, now: () => new Date(t), listings: listedTestStore(['BTC-USDC', 'GONE-USDC'], venueId) });
    const venue = await d.venue();
    const markets = vi.spyOn(venue, 'markets');
    await d.preview(principal, owner, order(49, { price: a('50000') }));
    expect(markets).toHaveBeenCalledTimes(1);
    const gone = (n: number) => d.preview(principal, owner, order(n, { symbol: 'GONE-USDC', side: 'sell' }));
    t += 1_000;
    await expect(gone(50)).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
    expect(markets).toHaveBeenCalledTimes(2);
    for (let n = 51; n < 60; n += 1) await expect(gone(n)).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
    expect(markets).toHaveBeenCalledTimes(2);
    t += 5_000;
    await expect(gone(60)).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
    expect(markets).toHaveBeenCalledTimes(3);
  });

  it('blank builder fee: every order that would carry one refuses builder_fee_not_published, nothing stored; a spot buy carries none and goes ahead', async () => {
    const { d, store } = door({ builder: null });
    const sell = order(4, { side: 'sell', amount: a('0.01'), price: a('72000') });
    await expect(d.prepare(principal, { owner, signer, intent: sell })).rejects.toMatchObject({
      refusal: { code: 'builder_fee_not_published' },
    });
    await expect(d.preview(principal, owner, sell)).rejects.toMatchObject({ refusal: { code: 'builder_fee_not_published' } });
    expect(await store.find(USER, sell.clientOrderKey)).toBeNull();
    const buy = await d.prepare(principal, { owner, signer, intent: order(14, { price: a('50000') }) });
    expect(buy.prepared.builderFee).toBeNull();
    expect(parseBuilderFee('', '1')).toBeNull();
    expect(parseBuilderFee(BUILDER.address, '  ')).toBeNull();
    expect(parseBuilderFee(BUILDER.address.toUpperCase().replace('0X', '0x'), '0.5')).toEqual({
      address: BUILDER.address,
      feeBps: a('0.5'),
    });
    expect(() => parseBuilderFee('not-an-address', '1')).toThrow(/0x address/);
  });

  it('a withdrawal or a grant of authority is refused from an API key or a sub-account token, before anything is asked or stored', async () => {
    const asked = stepUp('approve');
    const { d, store, connects } = door({ stepUp: asked.check });
    const keyPrincipal = { ...principal, kid: 'key-1' } as Principal;
    const subPrincipal = { ...principal, sub_account: '44444444-4444-4444-8444-4444444444a4' } as Principal;
    const withdraw: VenueIntent = {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10'),
      destination: owner,
      withdrawalKey: `withdraw:${USER}:key`,
    };
    for (const who of [keyPrincipal, subPrincipal]) {
      await expect(d.prepare(who, { owner, signer, intent: withdraw, stepUpApprovalId: 'appr-1' })).rejects.toMatchObject({
        code: 'scope.interactive_only',
      });
      await expect(
        d.prepare(who, {
          owner,
          signer,
          intent: { kind: 'approve_agent', agentAddress: owner, agentName: 'bot', validUntil: null } as VenueIntent,
          actionKey: `agent:${USER}:1`,
        }),
      ).rejects.toMatchObject({ code: 'scope.interactive_only' });
    }
    expect(await store.find(USER, `withdraw:${USER}:key`)).toBeNull();
    expect(await store.find(USER, `agent:${USER}:1`)).toBeNull();
    expect(asked.calls).toHaveLength(0);
    expect(connects()).toBe(0);
    // A key still trades: an order from the same key is prepared as usual.
    const order1 = await d.prepare(keyPrincipal, { owner, signer, intent: order(1) });
    expect(order1.actionKey).toBe(order(1).clientOrderKey);
  });

  it('an order below the trading level is refused tier.insufficient before anything is stored; a cancel and a withdrawal stay open (J-cex-spot-01 #3)', async () => {
    const { d, store, connects } = door();
    const unverified = { ...principal, tier: 'none' } as Principal;
    await expect(d.prepare(unverified, { owner, signer, intent: order(7) })).rejects.toMatchObject({ code: 'tier.insufficient' });
    expect(await store.find(USER, order(7).clientOrderKey)).toBeNull();
    expect(connects()).toBe(0);
    // A cancel only takes risk off the venue, so a held account can still make one.
    const cancel = await d.prepare(unverified, {
      owner,
      signer,
      intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: order(7).clientOrderKey } as VenueIntent,
    });
    expect(cancel.actionKey).toBeTruthy();
    // The same order at the trading level is prepared.
    expect((await d.prepare(principal, { owner, signer, intent: order(7) })).actionKey).toBe(order(7).clientOrderKey);
    // The trading checks' clear (`trd`, no approved level) opens a venue order too (OWNER 258 (4)).
    const cleared = { ...principal, tier: 'none', trd: true } as Principal;
    expect((await d.prepare(cleared, { owner, signer, intent: order(8) })).actionKey).toBe(order(8).clientOrderKey);
  });

  it('a person cleared by the trading checks alone withdraws only to their own wallet; elsewhere is refused before anything is stored (OWNER 298)', async () => {
    const { d, store, connects } = door();
    const cleared = { ...principal, tier: 'none', trd: true } as Principal;
    const elsewhere: VenueIntent = {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10'),
      destination: '0x00000000000000000000000000000000000000e1',
      withdrawalKey: `withdraw:${USER}:elsewhere`,
    };
    await expect(d.prepare(cleared, { owner, signer, intent: elsewhere, stepUpApprovalId: 'appr-1' })).rejects.toMatchObject({
      code: 'trade.venue.withdraw_own_wallet_only',
      status: 403,
    });
    expect(await store.find(USER, elsewhere.withdrawalKey)).toBeNull();
    expect(connects()).toBe(0);
    // To their own wallet, the account's owner (any case), it is prepared.
    const own: VenueIntent = { ...elsewhere, destination: owner.toUpperCase().replace('0X', '0x'), withdrawalKey: `withdraw:${USER}:own` };
    expect((await d.prepare(cleared, { owner, signer, intent: own, stepUpApprovalId: 'appr-1' })).actionKey).toBe(own.withdrawalKey);
    // An approved level keeps the door's other rules for any destination: this check does not refuse it.
    expect(
      (
        await d.prepare(principal, {
          owner,
          signer,
          intent: { ...elsewhere, withdrawalKey: `withdraw:${USER}:lvl` },
          stepUpApprovalId: 'appr-1',
        })
      ).actionKey,
    ).toBe(`withdraw:${USER}:lvl`);
  });

  it('a withdrawal prepared in the session cannot be submitted from an API key', async () => {
    const { d } = door();
    const withdraw: VenueIntent = {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10'),
      destination: owner,
      withdrawalKey: `withdraw:${USER}:sub`,
    };
    const p = await d.prepare(principal, { owner, signer, intent: withdraw, stepUpApprovalId: 'appr-1' });
    await expect(d.submit({ ...principal, kid: 'key-1' } as Principal, p.actionKey, await sign(p.prepared))).rejects.toMatchObject({
      code: 'scope.interactive_only',
    });
  });

  it('a withdrawal spends the step-up first: refused, nothing is prepared, stored or asked of the venue', async () => {
    const refused = stepUp('required');
    const { d, store, connects } = door({ stepUp: refused.check });
    const withdraw: VenueIntent = {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10.50'),
      destination: owner,
      withdrawalKey: `withdraw:${USER}:1`,
    };
    await expect(d.prepare(principal, { owner, signer, intent: withdraw, stepUpApprovalId: 'appr-1' })).rejects.toMatchObject({
      code: 'identity.step_up_required',
    });
    expect(connects()).toBe(0);
    expect(await store.find(USER, `withdraw:${USER}:1`)).toBeNull();
    expect(refused.calls[0]).toEqual({
      scope: 'trade.step_up.venue.withdraw',
      userId: USER,
      sessionId: principal.sid,
      approvalId: 'appr-1',
      fields: { withdrawalKey: `withdraw:${USER}:1`, owner, subAccount: '', asset: 'USDC', amount: '10.5', destination: owner },
      requestId: `venue.withdraw:withdraw:${USER}:1`,
    });

    // Approved, it prepares, signs and lands; a lost answer reads back by nonce.
    const ok = door();
    const p = await ok.d.prepare(principal, { owner, signer, intent: withdraw, stepUpApprovalId: 'appr-1' });
    const out = await ok.d.submit(principal, p.actionKey, await sign(p.prepared));
    expect(out.outcome).toMatchObject({ definite: true, accepted: true });
    const read = await (await ok.d.venue()).withdrawal(await ok.d.account(owner), p.prepared.nonce);
    expect(read.value).toMatchObject({ status: 'pending', amount: a('10.5') });
  });

  it('refuses a TEST venue outside APP_ENV dev or test, and keys that are not business keys', async () => {
    for (const appEnv of ['prod', '', 'staging']) {
      const { d } = door({ appEnv });
      await expect(d.venue()).rejects.toMatchObject({ refusal: { code: 'test_venue_outside_test' } });
      expect(await d.status()).toMatchObject({ enabled: true, available: false, refusal: { code: 'test_venue_outside_test' } });
    }
    const { d } = door();
    await expect(
      d.prepare(principal, { owner, signer, intent: order(5, { clientOrderKey: '6f1c1a8e-9d0b-4c43-8e8e-0e9c3b1f2a10' }) }),
    ).rejects.toMatchObject({
      code: 'trade.venue_action_key_invalid',
    });
    await expect(
      d.prepare(principal, {
        owner,
        signer,
        intent: { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' },
      }),
    ).rejects.toMatchObject({ code: 'trade.venue_action_key_invalid' });
  });
});

describe('the deposit route and a withdrawal read back through the door (J-wallet-09 #3, #5)', () => {
  const ROUTE = {
    chainId: 84532,
    token: '0x000000000000000000000000000000000000d011',
    tokenDecimals: 6,
    address: '0x00000000000000000000000000000000de905170',
    asset: 'USDC',
    // The venue's published terms (J-dex-protocol-05 #1).
    minimum: '5',
    confirmations: 3,
    network: 'TEST chain',
    // The venue's own warning for any other chain (J-wallet-24 #1).
    warning: 'TEST: send only TEST USDC on TEST chain.',
  };
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, deposit: ROUTE }));
  });
  afterAll(async () => closeServer(server));
  const door = () =>
    new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: stepUp('approve').check,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      now: () => new Date(),
    });

  it('status names the venue’s deposit route: where the customer’s own wallet sends the token', async () => {
    // The simulator names no wallet reads: every read of the account comes through the door.
    expect(await door().status()).toMatchObject({ enabled: true, available: true, label: 'TEST', deposit: ROUTE, walletReads: null });
  });

  it('status names where the browser reads the person’s own wallet when the venue names it, and only a well-formed one', async () => {
    const named = { baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: ['xyz'] };
    const withReads = (walletReads: unknown) =>
      new UserVenueDoor({
        connect: () =>
          HttpUserVenue.connect({
            baseUrl: url,
            timeoutMs: 2000,
            fetch: async (input, init) => {
              const res = await fetch(input, init);
              if (new URL(String(input)).pathname !== '/venue') return res;
              const body = (await res.json()) as Record<string, unknown>;
              return new Response(JSON.stringify({ ...body, walletReads }), { status: res.status });
            },
          }),
        appEnv: 'test',
        store: new InMemoryPreparedActionStore(),
        stepUp: stepUp('approve').check,
        builder: BUILDER,
        slippageCapBps: null,
        closeSlippageBps: 1000,
        listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
        now: () => new Date(),
      });
    expect(await withReads(named).status()).toMatchObject({ available: true, walletReads: named });
    expect(await withReads({ baseUrl: 'http://api.hyperliquid-testnet.xyz', perpDexs: [] }).status()).toMatchObject({ walletReads: null });
    expect(readWalletReads(named)).toEqual(named);
    expect(readWalletReads(null)).toBeNull();
    expect(readWalletReads({ baseUrl: 'https://api.hyperliquid-testnet.xyz/info', perpDexs: [] })).toBeNull();
    expect(readWalletReads({ baseUrl: 'https://api.hyperliquid-testnet.xyz' })).toBeNull();
    expect(readWalletReads({ baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: ['XYZ'] })).toBeNull();
    expect(readWalletReads({ baseUrl: 'https://a.b;connect-src *', perpDexs: [] })).toBeNull();
  });

  it('a withdrawal reads back over HTTP pending, then done, with the venue fee and the network fee or "not known"', async () => {
    const d = door();
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('25'), `84532:${'0x'.padEnd(66, '1')}:0`);
    sim.switches.networkFee = { known: false };
    const prepared = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'withdraw', asset: 'USDC', amount: a('10'), destination: owner, withdrawalKey: `venue-withdraw:${owner}:route-1` },
      stepUpApprovalId: 'approval-1',
    });
    const submitted = await d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(submitted.outcome).toMatchObject({ definite: true, accepted: true });
    const venue = await d.venue();
    const account = await d.account(owner);
    expect((await venue.withdrawal(account, prepared.prepared.nonce)).value).toEqual({
      nonce: prepared.prepared.nonce,
      asset: 'USDC',
      amount: a('10'),
      destination: owner,
      status: 'pending',
      fee: { known: true, value: a('1') },
      networkFee: { known: false },
      // When the venue took it (J-cex-spot-07 #5: a statement places the withdrawal by this time).
      requestedAt: expect.any(Date),
    });
    sim.settleWithdrawals();
    expect((await venue.withdrawal(account, prepared.prepared.nonce)).value?.status).toBe('done');
  });

  it('the deposits the venue has seen read back over HTTP: confirming, credited, or below the minimum (J-dex-protocol-05 #2)', async () => {
    const d = door();
    const venue = await d.venue();
    const account = await d.account(owner);
    expect(venue.deposits).toBeDefined();
    creditDepositLogs(
      sim,
      ROUTE,
      [{ transactionHash: `0x${'a'.repeat(64)}`, logIndex: 0, from: owner, to: ROUTE.address, value: 25_000_000n, blockNumber: 9n }],
      9n,
    );
    creditDepositLogs(
      sim,
      ROUTE,
      [{ transactionHash: `0x${'b'.repeat(64)}`, logIndex: 0, from: owner, to: ROUTE.address, value: 1_000_000n, blockNumber: 9n }],
      9n,
    );
    const read = await venue.deposits!(account);
    expect(read.value.map((x) => [x.txHash, x.amount, x.status, x.confirmations, x.required, x.reason])).toEqual([
      [`0x${'b'.repeat(64)}`, a('1'), 'not_credited', 1, 3, 'below_minimum'],
      [`0x${'a'.repeat(64)}`, a('25'), 'confirming', 1, 3, null],
    ]);
    expect(read.value[0]!.seenAt).toBeInstanceOf(Date);
  });

  it('a route that is named but malformed is not used: no deposit is offered rather than a wrong address', () => {
    expect(readDepositRoute(ROUTE)).toEqual(ROUTE);
    // Terms it does not publish, or gives in a form that is not theirs, are not published: null, never guessed.
    const bare = {
      chainId: ROUTE.chainId,
      token: ROUTE.token,
      tokenDecimals: ROUTE.tokenDecimals,
      address: ROUTE.address,
      asset: ROUTE.asset,
    };
    expect(readDepositRoute(bare)).toEqual({ ...bare, minimum: null, confirmations: null, network: null, warning: null });
    expect(readDepositRoute({ ...ROUTE, minimum: 5, confirmations: 0, network: ' ', warning: 7 })).toEqual({
      ...bare,
      minimum: null,
      confirmations: null,
      network: null,
      warning: null,
    });
    expect(readDepositRoute(null)).toBeNull();
    expect(readDepositRoute({ ...ROUTE, address: 'nowhere' })).toBeNull();
    expect(readDepositRoute({ ...ROUTE, tokenDecimals: 19 })).toBeNull();
    expect(readDepositRoute({ ...ROUTE, chainId: '84532' })).toBeNull();
    expect(readDepositRoute({ ...ROUTE, asset: ' ' })).toBeNull();
  });

  it('stores and enriches order labels per person, filters history by origin and label, and refuses invalid labels (J-derivatives-04 #1 #2)', async () => {
    const d = door();
    const account = await d.account(owner);
    sim.deposit(account, 'USDC', a('100'), `84532:${'0x'.padEnd(66, '9')}:0`);
    // An invalid label is refused before anything is prepared or stored.
    await expect(
      d.prepare(principal, {
        owner,
        signer,
        intent: {
          kind: 'place_order',
          symbol: 'BTC-USDC',
          side: 'buy',
          type: 'limit',
          amount: a('0.001'),
          price: a('40000'),
          timeInForce: 'GTC',
          reduceOnly: false,
          label: 'two words',
          clientOrderKey: 'order:jd04:bad-label',
          builderFee: null,
        },
      }),
    ).rejects.toMatchObject({ code: 'trade.order_label_invalid', status: 400 });

    // A valid labelled order is stored, signed and enriched on openOrders, orderHistory, orderByClientId and orderRecord.
    const prepared = await d.prepare(principal, {
      owner,
      signer,
      intent: {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: a('0.001'),
        price: a('40000'),
        timeInForce: 'GTC',
        reduceOnly: false,
        label: 'grid-7',
        clientOrderKey: 'order:jd04:labelled-1',
        builderFee: null,
      },
    });
    const sig = await sign(prepared.prepared);
    const submitted = await d.submit(principal, prepared.actionKey, sig);
    expect(submitted.outcome).toMatchObject({ definite: true, accepted: true });
    const cloid = prepared.prepared.venueClientOrderId!;

    const open = (await d.openOrders(principal, account)).value.find((o) => o.venueClientOrderId === cloid);
    expect(open).toMatchObject({ origin: 'user', originRef: null, label: 'grid-7' });
    const byId = (await d.orderByClientId(principal, account, cloid)).value;
    expect(byId).toMatchObject({ origin: 'user', originRef: null, label: 'grid-7' });
    // The labels alone, from our record (a browser reading its own orders from the venue adds them): only this
    // person's own; another person asking for the same wallet gets none.
    expect(await d.orderLabelsOf(principal, owner)).toEqual({
      labels: [{ venueClientOrderId: cloid.toLowerCase(), label: 'grid-7' }],
      types: [{ venueClientOrderId: cloid.toLowerCase(), type: 'limit' }],
    });
    const stranger = {
      ...principal,
      sub: '99999999-9999-4999-8999-999999999999',
      userId: '99999999-9999-4999-8999-999999999999',
    } as Principal;
    expect(await d.orderLabelsOf(stranger, owner)).toEqual({ labels: [], types: [] });
    await expect(d.orderLabelsOf(principal, 'not-a-wallet')).rejects.toMatchObject({ code: 'trade.venue_request_invalid', status: 400 });
    const rec = await d.orderRecord(principal, account, cloid);
    expect(rec).toMatchObject({ venueName: sim.venue.displayName, origin: 'user', originRef: null, label: 'grid-7' });
    const page = await d.orderHistory(principal, account, { label: 'grid-7', origin: 'user' });
    expect(page.venueName).toBe(sim.venue.displayName);
    expect(page.orders.map((r) => r.order.venueClientOrderId)).toEqual([cloid]);
    await expect(d.orderHistory(principal, account, { label: 'bad label' })).rejects.toMatchObject({
      code: 'trade.order_label_invalid',
      status: 400,
    });
  });

  it('reuses the cached market list across marketBook and marketTrades instead of re-fetching /markets every call (#12448)', async () => {
    let marketReads = 0;
    const countingSim = new Proxy(sim, {
      get(target, key) {
        if (key === 'markets') {
          return (...args: Parameters<TestVenueSimulator['markets']>) => {
            marketReads += 1;
            return target.markets(...args);
          };
        }
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const d = new UserVenueDoor({
      connect: async () => Object.assign(countingSim, { chainId: 84532, depositRoute: null, walletReads: null }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: stepUp('approve').check,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(Date.UTC(2026, 11, 2, 4, 0, 0)),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
    });
    for (let i = 0; i < 5; i += 1) {
      await d.marketBook('BTC-USDC', 5);
      await d.marketTrades('BTC-USDC', 10);
    }
    expect(marketReads).toBe(1);
    await expect(d.marketBook('UNLISTED-USDC', 5)).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
    expect(marketReads).toBe(1);
  });
});
