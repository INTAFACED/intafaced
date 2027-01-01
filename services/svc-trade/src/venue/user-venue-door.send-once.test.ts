import http from 'node:http';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { PracticeStore, PracticeVenue, type ListedCoin } from '@intafaced/venue-practice';
import { makeRef } from '@intafaced/contracts/actions/ref';
import { ActionGuards } from './action-guard.js';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore, MemoryVenueListingStore } from './venue-listing-store.js';
import { InMemoryPositionOpenings } from './position-openings.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore, type SendClaim } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-11111111184a';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-33333333184a',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade #9184 send once')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
async function sign(prepared: PreparedVenueAction): Promise<VenueSignature> {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}
const noStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) };
const buy = (): PlaceUserOrderIntent =>
  ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: a('0.01'),
    price: a('30000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    builderFee: null,
  }) as PlaceUserOrderIntent;

type Mode = 'ok' | 'late' | 'lost' | 'down' | 'stale';

describe('UserVenueDoor sends a signed action once', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let mode: Mode = 'ok';
  const wire: string[] = [];

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      mergesSameId: false,
    }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:9184');
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  const onVenue = async (cloid: string) =>
    (await sim.openOrders({ venueId: sim.venue.id, owner, subAccount: null })).value.filter((o) => o.venueClientOrderId === cloid).length;

  const down = (venueId: string) => new VenueRefusalError({ venueId, code: 'venue_down', detail: 'TEST: the venue is unreachable' });

  async function counted(): Promise<UserVenue> {
    const v = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
    const submit = async (prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome> => {
      if (mode === 'down') throw down(prepared.venueId);
      if (mode === 'lost') return { definite: false, reason: 'timeout' };
      if (mode === 'stale' && wire.includes(prepared.nonce)) {
        wire.push(prepared.nonce);
        return {
          definite: true,
          accepted: false,
          refusal: { venueId: prepared.venueId, code: 'nonce_rejected', detail: 'Invalid nonce: nonce too low' },
          asOf: new Date(TEST_NOW_MS),
        };
      }
      wire.push(prepared.nonce);
      const answer = await v.submit(prepared, signature);
      return mode === 'late' ? { definite: false, reason: 'timeout' } : answer;
    };
    const orderByClientId: UserVenue['orderByClientId'] = async (account, cloid) => {
      if (mode === 'down') throw down(account.venueId);
      return v.orderByClientId(account, cloid);
    };
    return new Proxy(v, {
      get(target, prop, receiver) {
        if (prop === 'submit') return submit;
        if (prop === 'orderByClientId') return orderByClientId;
        const x = Reflect.get(target, prop, receiver);
        return typeof x === 'function' ? x.bind(target) : x;
      },
    }) as UserVenue;
  }

  function door(store: InMemoryPreparedActionStore, plant = false, cameBackAt: Date | null = null): UserVenueDoor {
    const d = new UserVenueDoor({
      connect: () => counted() as never,
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: null,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      cameBackAt,
    });
    if (!plant) return d;
    const submit = d.submit.bind(d);
    d.submit = async (p, k, s, c) => {
      const answer = await submit(p, k, s, c);
      if (answer.replayed) {
        const row = (await store.find(p.userId, k))!;
        await (await d.venue()).submit(row.prepared, row.signature as VenueSignature);
      }
      return answer;
    };
    return d;
  }

  function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  class InterleavedStore extends InMemoryPreparedActionStore {
    private armed = false;
    private findCount = 0;
    private claimCount = 0;
    private releaseCount = 0;
    private readonly bothFound = deferred();
    private readonly firstReleased = deferred();

    constructor(private readonly onFirstRelease?: () => void) {
      super();
    }

    arm() {
      this.armed = true;
    }

    override async find(userId: string, businessKey: string) {
      const row = await super.find(userId, businessKey);
      if (this.armed) {
        this.findCount += 1;
        if (this.findCount === 2) this.bothFound.resolve();
      }
      return row;
    }

    override async claimSend(userId: string, businessKey: string, claim: SendClaim) {
      if (this.armed) {
        const n = ++this.claimCount;
        if (n === 1) await this.bothFound.promise;
        else if (n === 2) await this.firstReleased.promise;
      }
      return super.claimSend(userId, businessKey, claim);
    }

    private noteRelease() {
      if (this.armed) {
        this.releaseCount += 1;
        if (this.releaseCount === 1) {
          this.onFirstRelease?.();
          this.firstReleased.resolve();
        }
      }
    }

    override async recordOutcome(userId: string, businessKey: string, outcome: VenueSubmitOutcome, at?: Date, releaseClaimUntil?: Date) {
      const res = await super.recordOutcome(userId, businessKey, outcome, at, releaseClaimUntil);
      if (res.claimCleared) this.noteRelease();
      return res;
    }

    override async releaseSend(userId: string, businessKey: string, claimUntil: Date) {
      await super.releaseSend(userId, businessKey, claimUntil);
      this.noteRelease();
    }
  }

  it('concurrent submits: a definite refusal recorded by the first is replayed by the second without sending again (#12386)', async () => {
    mode = 'ok';
    const store = new InterleavedStore();
    const d = door(store);
    const prepared = await d.prepare(principal, {
      owner,
      signer,
      intent: { ...buy(), amount: a('1000') },
      idempotencyKey: 'bot-12386:order:concurrent-refusal',
    });
    const signature = await sign(prepared.prepared);
    store.arm();
    const [first, second] = await Promise.all([
      d.submit(principal, prepared.actionKey, signature),
      d.submit(principal, prepared.actionKey, signature),
    ]);
    expect(first).toMatchObject({ replayed: false, readBack: null, outcome: { definite: true, accepted: false } });
    expect(second).toMatchObject({ replayed: true, readBack: null });
    expect(second.outcome).toEqual(first.outcome);
    expect(wire.filter((n) => n === prepared.prepared.nonce)).toHaveLength(1);
    expect(await onVenue(prepared.prepared.venueClientOrderId!)).toBe(0);
  });

  it('concurrent submits: when the first signed and timed out, the second reads back from the venue instead of sending again (#12386)', async () => {
    mode = 'late';
    const store = new InterleavedStore(() => {
      mode = 'ok';
    });
    const d = door(store);
    const prepared = await d.prepare(principal, { owner, signer, intent: buy(), idempotencyKey: 'bot-12386:order:concurrent-late' });
    const signature = await sign(prepared.prepared);
    store.arm();
    try {
      const [first, second] = await Promise.all([
        d.submit(principal, prepared.actionKey, signature),
        d.submit(principal, prepared.actionKey, signature),
      ]);
      expect(first).toMatchObject({ replayed: false, outcome: { definite: false, reason: 'timeout' } });
      expect(second).toMatchObject({ replayed: false, readBack: null, outcome: { definite: true, accepted: true } });
      expect(wire.filter((n) => n === prepared.prepared.nonce)).toHaveLength(1);
      expect(await onVenue(prepared.prepared.venueClientOrderId!)).toBe(1);
    } finally {
      mode = 'ok';
    }
  });

  it('a database that came back without the last orders asks the exchange before it sends one again (project-state#6129)', async () => {
    mode = 'ok';
    const ordered = async (name: string, store: InMemoryPreparedActionStore, cameBackAt: Date | null, price = a('30000')) => {
      const d = door(store, false, cameBackAt);
      const intent = { ...buy(), price };
      const { actionKey, prepared } = await d.prepare(principal, { owner, signer, intent, idempotencyKey: name });
      const signature = await sign(prepared);
      return { again: () => d.submit(principal, actionKey, signature), cloid: prepared.venueClientOrderId! };
    };
    const back = new Date(TEST_NOW_MS - 60_000);
    const first = await ordered('bot-6129:back', new InMemoryPreparedActionStore(), null);
    const sent = await first.again();
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });

    const forgotten = await ordered('bot-6129:back', new InMemoryPreparedActionStore(), back);
    expect(forgotten.cloid).toBe(first.cloid);
    const before = wire.length;
    mode = 'down';
    expect((await forgotten.again()).outcome).toEqual({ definite: false, reason: 'connection_lost' });
    mode = 'ok';
    const answer = await forgotten.again();
    expect(answer.outcome).toMatchObject({ definite: true, accepted: true, order: { venueClientOrderId: first.cloid } });
    expect(wire).toHaveLength(before);

    const fresh = await ordered('bot-6129:fresh', new InMemoryPreparedActionStore(), back);
    expect((await fresh.again()).outcome).toMatchObject({ definite: true, accepted: true });
    expect(wire).toHaveLength(before + 1);

    // Planted: the same without knowing that it came back.
    const planted = await ordered('bot-6129:back', new InMemoryPreparedActionStore(), null);
    await planted.again();
    expect(wire).toHaveLength(before + 2);
  });

  type Step = { kind: 'submit'; mode: Mode } | { kind: 'restart' } | { kind: 'read' };
  const steps = fc.array(
    fc.oneof(
      fc.record({ kind: fc.constant('submit' as const), mode: fc.constantFrom<Mode>('ok', 'late', 'lost', 'down', 'stale') }),
      fc.constant({ kind: 'restart' as const }),
      fc.constant({ kind: 'read' as const }),
    ),
    { minLength: 1, maxLength: 7 },
  );
  let run = 0;

  async function holds(plan: Step[], plant: boolean): Promise<boolean> {
    const store = new InMemoryPreparedActionStore();
    let d = door(store, plant);
    mode = 'ok';
    const prepared = await d.prepare(principal, { owner, signer, intent: buy(), idempotencyKey: `bot-9184:prop:${plant}:${run++}` });
    const { nonce, venueClientOrderId } = prepared.prepared;
    const signature = await sign(prepared.prepared);
    const sends = () => wire.filter((n) => n === nonce).length;
    let settledAt: number | null = null;
    let heldAt: number | null = null;
    for (const step of plan) {
      if (step.kind === 'restart') {
        d = door(store, plant);
        continue;
      }
      mode = step.kind === 'read' ? 'ok' : step.mode;
      let shown: VenueSubmitOutcome | null = null;
      try {
        if (step.kind === 'read') await d.orderByKey(principal, prepared.actionKey);
        else shown = (await d.submit(principal, prepared.actionKey, signature)).outcome;
      } catch (err) {
        if (!(err instanceof VenueRefusalError && err.refusal.code === 'venue_down')) throw err;
      } finally {
        mode = 'ok';
      }
      const held = await onVenue(venueClientOrderId!);
      if (held > 1) return false;
      if (settledAt !== null && sends() > settledAt) return false;
      if (heldAt !== null && sends() > heldAt) return false;
      const stored = (await store.find(USER, prepared.actionKey))?.lastOutcome;
      if (held === 1 && ((shown?.definite && !shown.accepted) || (stored?.definite && !stored.accepted))) return false;
      if (stored?.definite && settledAt === null) settledAt = sends();
      if (held === 1 && heldAt === null) heldAt = sends();
    }
    return true;
  }

  it('property: at most one send for a key with a definite answer, and an unknown is read back, never re-sent or shown as failed', async () => {
    await fc.assert(
      fc.asyncProperty(steps, async (plan) => holds(plan, false)),
      { numRuns: 40 },
    );
  }, 120_000);

  it('clears the send claim inside recordOutcome in one update and skips releaseSend when claimCleared is true', async () => {
    mode = 'ok';
    const store = new InMemoryPreparedActionStore();
    const releaseSpy = vi.spyOn(store, 'releaseSend');
    const recordSpy = vi.spyOn(store, 'recordOutcome');
    const d = door(store);
    const prepared = await d.prepare(principal, { owner, signer, intent: buy(), idempotencyKey: 'bot-c1:order:single-update-release' });
    const signature = await sign(prepared.prepared);
    const submitted = await d.submit(principal, prepared.actionKey, signature);
    expect(submitted.outcome).toMatchObject({ definite: true, accepted: true });
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy.mock.calls[0]![4]).toEqual(new Date(TEST_NOW_MS + 30_000));
    expect(releaseSpy).toHaveBeenCalledTimes(0);
    // Claim is genuinely released (not stuck for 30s).
    expect(
      await store.claimSend(USER, prepared.actionKey, {
        at: new Date(TEST_NOW_MS + 1),
        until: new Date(TEST_NOW_MS + 30_001),
      }),
    ).toBe(true);
  });

  it('a slow sender past the 30s lease cannot clear its successor claim via recordOutcome or releaseSend', async () => {
    mode = 'ok';
    let clockMs = TEST_NOW_MS;
    const store = new InMemoryPreparedActionStore();
    const enteredSubmit = deferred();
    const allowFinish = deferred();
    const connectDelayed = async (): Promise<UserVenue> => {
      const v = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
      const submit = async (): Promise<VenueSubmitOutcome> => {
        enteredSubmit.resolve();
        await allowFinish.promise;
        return { definite: false, reason: 'timeout' };
      };
      return new Proxy(v, {
        get(target, prop, receiver) {
          if (prop === 'submit') return submit;
          const x = Reflect.get(target, prop, receiver);
          return typeof x === 'function' ? x.bind(target) : x;
        },
      }) as UserVenue;
    };
    const d = new UserVenueDoor({
      connect: () => connectDelayed() as never,
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: null,
      now: () => new Date(clockMs),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
    });
    const prepared = await d.prepare(principal, { owner, signer, intent: buy(), idempotencyKey: 'bot-c1:order:slow-sender-lease' });
    const signature = await sign(prepared.prepared);
    const releaseSpy = vi.spyOn(store, 'releaseSend');
    const slow = d.submit(principal, prepared.actionKey, signature);
    await enteredSubmit.promise;

    // 30s lease expires and a successor claims the key.
    clockMs = TEST_NOW_MS + 30_000;
    const successorUntil = new Date(clockMs + 30_000);
    expect(await store.claimSend(USER, prepared.actionKey, { at: new Date(clockMs), until: successorUntil })).toBe(true);

    // Slow sender finishes: neither recordOutcome nor its fallback releaseSend may clear the successor's claim.
    allowFinish.resolve();
    const slowRes = await slow;
    expect(slowRes.outcome).toEqual({ definite: false, reason: 'timeout' });
    expect(releaseSpy).toHaveBeenCalledWith(USER, prepared.actionKey, new Date(TEST_NOW_MS + 30_000));
    expect(
      await store.claimSend(USER, prepared.actionKey, {
        at: new Date(clockMs + 1),
        until: new Date(clockMs + 30_001),
      }),
    ).toBe(false);
    await expect(d.submit(principal, prepared.actionKey, signature)).rejects.toMatchObject({
      code: 'idempotency.in_progress',
      status: 409,
    });

    // Only the successor's own claimUntil releases it.
    await store.releaseSend(USER, prepared.actionKey, successorUntil);
    expect(
      await store.claimSend(USER, prepared.actionKey, {
        at: new Date(clockMs + 2),
        until: new Date(clockMs + 30_002),
      }),
    ).toBe(true);
  });

  it('still calls releaseSend when recordOutcome matches 0 rows (concurrent orderState recorded accepted) and orderState never clears an active claim', async () => {
    mode = 'ok';
    const store = new InMemoryPreparedActionStore();
    const sentToVenue = deferred();
    const allowReturn = deferred();
    const connectPaused = async (): Promise<UserVenue> => {
      const v = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
      const submit = async (prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome> => {
        await v.submit(prepared, signature);
        sentToVenue.resolve();
        await allowReturn.promise;
        return { definite: false, reason: 'timeout' };
      };
      return new Proxy(v, {
        get(target, prop, receiver) {
          if (prop === 'submit') return submit;
          const x = Reflect.get(target, prop, receiver);
          return typeof x === 'function' ? x.bind(target) : x;
        },
      }) as UserVenue;
    };
    const d = new UserVenueDoor({
      connect: () => connectPaused() as never,
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: null,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
    });
    const prepared = await d.prepare(principal, { owner, signer, intent: buy(), idempotencyKey: 'bot-c1:order:orderstate-race' });
    const signature = await sign(prepared.prepared);
    const releaseSpy = vi.spyOn(store, 'releaseSend');

    const pending = d.submit(principal, prepared.actionKey, signature);
    await sentToVenue.promise;

    // Concurrent orderState (via orderByKey) records definite accepted without clearing the active send claim.
    expect(await d.orderByKey(principal, prepared.actionKey)).toMatchObject({ state: 'accepted' });
    expect(
      await store.claimSend(USER, prepared.actionKey, {
        at: new Date(TEST_NOW_MS + 1),
        until: new Date(TEST_NOW_MS + 30_001),
      }),
    ).toBe(false);

    // Sender finishes: recordOutcome matches 0 rows (definite accept already recorded), so finally MUST run releaseSend.
    allowReturn.resolve();
    const ans = await pending;
    expect(ans.outcome).toMatchObject({ definite: true, accepted: true });
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(releaseSpy).toHaveBeenCalledWith(USER, prepared.actionKey, new Date(TEST_NOW_MS + 30_000));
    expect(
      await store.claimSend(USER, prepared.actionKey, {
        at: new Date(TEST_NOW_MS + 2),
        until: new Date(TEST_NOW_MS + 30_002),
      }),
    ).toBe(true);
  });
});

describe('30s send-claim races against the real practice exchange (project-state#5683)', { timeout: 60_000 }, () => {
  const ETH = 'ETH-PERP';
  const ETH_COINS: readonly ListedCoin[] = [
    { coin: 'ETH', dex: null, szDecimals: 4, maxLeverage: 20, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 20 }] },
  ];

  async function setupPractice() {
    let clockMs = TEST_NOW_MS;
    const practiceStore = new PracticeStore(':memory:');
    const practice = new PracticeVenue({
      id: 'practice',
      displayName: 'Practice',
      appEnv: 'test',
      chainId: 421_614,
      deposit: null,
      clock: () => new Date(clockMs),
      store: practiceStore,
      markets: ETH_COINS,
      start: a('100000'),
      addresses: null,
      history: {
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async () => [],
        wideBook: async ({ coin }) => ({ coin, timeMs: clockMs, bids: [], asks: [] }),
      },
    });
    const setMarket = (bid = '2999', ask = '3000', mark = '3000') => {
      practice.onBook({ coin: 'ETH', timeMs: clockMs, bids: [{ px: bid, sz: '500' }], asks: [{ px: ask, sz: '500' }] });
      practice.onPrices({
        coin: 'ETH',
        mark,
        oracle: mark,
        dayOpen: mark,
        funding: null,
        openInterest: null,
        dayBaseVolume: null,
        dayVolume: null,
      });
    };
    setMarket();

    let submitHook:
      ((prepared: PreparedVenueAction, next: () => ReturnType<PracticeVenue['submit']>) => ReturnType<PracticeVenue['submit']>) | null =
      null;
    let positionsHook: ((next: () => ReturnType<PracticeVenue['positions']>) => ReturnType<PracticeVenue['positions']>) | null = null;
    const wrappedVenue = new Proxy(practice, {
      get(target, prop, receiver) {
        if (prop === 'submit') {
          return async (prepared: PreparedVenueAction, sig: VenueSignature) => {
            const run = () => target.submit(prepared, sig);
            return submitHook ? submitHook(prepared, run) : run();
          };
        }
        if (prop === 'positions') {
          return async (...args: Parameters<PracticeVenue['positions']>) => {
            const run = () => target.positions(...args);
            return positionsHook ? positionsHook(run) : run();
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    const listings = new MemoryVenueListingStore();
    await listings.appendListing({
      venueId: 'practice',
      symbol: ETH,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:practice:${ETH}`,
      proposerId: 'TEST fixture',
      approverId: 'TEST fixture approval',
      executorId: 'TEST fixture',
      reason: 'TEST fixture listing',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const BUILDER = '0x00000000000000000000000000000000000000b3';
    const store = new InMemoryPreparedActionStore();
    const door = new UserVenueDoor({
      connect: async () => wrappedVenue,
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: { address: BUILDER, feeBps: a('1') },
      guards: new ActionGuards({ seed: 'intafaced unit TEST 30s-claim-race seed', openings: new InMemoryPositionOpenings() }),
      now: () => new Date(clockMs),
      listings: new StoreVenueRoutingGate(listings),
      ordersPageMax: 50,
      slippageCapBps: 500,
      closeSlippageBps: 1000,
    });
    const feePrep = await door.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
      actionKey: `builder-fee:${owner}:claim-race`,
    });
    expect((await door.submit(principal, feePrep.actionKey, await sign(feePrep.prepared))).outcome).toMatchObject({ accepted: true });
    const acct = { venueId: 'practice', owner, subAccount: null };
    return {
      practice,
      practiceStore,
      store,
      door,
      acct,
      setMarket,
      get clockMs() {
        return clockMs;
      },
      setClockMs(ms: number) {
        clockMs = ms;
      },
      setSubmitHook(fn: typeof submitHook) {
        submitHook = fn;
      },
      setPositionsHook(fn: typeof positionsHook) {
        positionsHook = fn;
      },
    };
  }

  function gate(): { promise: Promise<void>; open: () => void } {
    let open!: () => void;
    const promise = new Promise<void>((r) => {
      open = r;
    });
    return { promise, open };
  }

  // Catches: Request A (row.signature === null) stalling in venue.submit past the 30s claim while retry B lands on the practice exchange
  // with a lost reply; A's delayed nonce_rejected refusal must NEVER be recorded as definite or clear market claims, allowing a 2nd order.
  it('stalled first submit past 30s claim cannot record a definite refusal after retry landed with lost reply', async () => {
    const env = await setupPractice();
    try {
      const intent: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol: ETH,
        side: 'buy',
        type: 'market',
        amount: a('1'),
        price: a('3100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:claim-race-submit`,
        builderFee: null,
      };
      const prep = await env.door.prepare(principal, { owner, signer, intent });
      const sig = await sign(prep.prepared);

      const enteredA = gate();
      const releaseA = gate();
      let submitCalls = 0;
      env.setSubmitHook(async (_prepared, next) => {
        submitCalls += 1;
        if (submitCalls === 1) {
          // Request A stalls before reaching PracticeVenue.
          enteredA.open();
          await releaseA.promise;
          return next();
        }
        // Request B reaches PracticeVenue (order fills!), but its reply is lost before recordOutcome.
        const real = await next();
        expect(real).toMatchObject({ definite: true, accepted: true });
        return { definite: false, reason: 'connection_lost' };
      });

      const reqA = env.door.submit(principal, prep.actionKey, sig);
      await enteredA.promise;

      // 31s later: Request A's 30s lease has elapsed. Request B claims send, lands Order #1 on PracticeVenue, reply lost.
      env.setClockMs(TEST_NOW_MS + 31_000);
      const resB = await env.door.submit(principal, prep.actionKey, sig);
      expect(resB.outcome).toEqual({ definite: false, reason: 'connection_lost' });
      expect((await env.practice.fills(env.acct, new Date(0))).value).toHaveLength(1);

      // PracticeVenue prunes old action nonces after ACTIONS_FORGOTTEN_AFTER_MS; Request A's delayed packet now genuinely gets nonce_rejected.
      env.setClockMs(TEST_NOW_MS + 5 * 86_400_000);
      env.practice.tick();
      releaseA.open();
      const resA = await reqA;

      // Request A MUST NOT record a definite refusal or clear market_claims!
      expect(resA.outcome.definite).toBe(false);
      const stored = await env.store.find(USER, prep.actionKey);
      expect(stored?.lastOutcome?.definite).toBe(false);
      expect(await env.store.marketHolders([`practice|${owner}||${ETH}`])).toHaveLength(1);

      // A retry with retryRefused: true MUST reuse the existing key (never prepare :retry:2 or send a 2nd order).
      const retryPrep = await env.door.prepare(principal, { owner, signer, intent, retryRefused: true });
      expect(retryPrep.actionKey).toBe(prep.actionKey);
      expect(retryPrep.reused).toBe(true);

      // Reading back from PracticeVenue settles Order #1 as accepted; total fills stays exactly 1.
      env.setMarket();
      expect(await env.door.orderByKey(principal, prep.actionKey)).toMatchObject({ state: 'accepted' });
      expect((await env.practice.fills(env.acct, new Date(0))).value).toHaveLength(1);
    } finally {
      env.practiceStore.close();
    }
  });

  // Catches: Request A stalling in assertStandsBeforeSending (after signOnce!) past the 30s claim while retry B lands Order #1 with lost reply;
  // A's guard sees the position changed by B's own fill and calls refuseUnsent, marking a filled order as never_sent and enabling a 2nd order.
  it('stalled assertStandsBeforeSending past 30s claim cannot record never_sent or throw beforeSending after retry landed', async () => {
    const env = await setupPractice();
    try {
      const ethMarket = makeRef({ kind: 'market', venue: 'practice', symbol: ETH });
      const intent: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol: ETH,
        side: 'buy',
        type: 'market',
        amount: a('1'),
        price: a('3100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:claim-race-guard`,
        builderFee: null,
      };
      const reviewed = await env.door.review(principal, { owner, target: ethMarket, order: intent });
      const prep = await env.door.prepare(principal, { owner, signer, intent: reviewed.order, guard: reviewed.guard });
      const sig = await sign(prep.prepared);

      const enteredGuardA = gate();
      const releaseGuardA = gate();
      let posCalls = 0;
      env.setPositionsHook(async (next) => {
        posCalls += 1;
        if (posCalls === 1) {
          // Stall Request A inside assertStandsBeforeSending right after signOnce committed signature to store!
          enteredGuardA.open();
          await releaseGuardA.promise;
        }
        return next();
      });
      env.setSubmitHook(async (_prepared, next) => {
        // Request B reaches PracticeVenue (Order #1 fills!), reply lost.
        const real = await next();
        expect(real).toMatchObject({ definite: true, accepted: true });
        return { definite: false, reason: 'connection_lost' };
      });

      const reqA = env.door.submit(principal, prep.actionKey, sig);
      await enteredGuardA.promise;

      // 31s later (still within guard's 60s maxAgeMs, past 30s SEND_CLAIM_MS):
      // Request B acquires claimSend, sees flat position (stillStands passes!), fills 1 ETH long on PracticeVenue, reply lost.
      env.setClockMs(TEST_NOW_MS + 31_000);
      const resB = await env.door.submit(principal, prep.actionKey, sig);
      expect(resB.outcome).toEqual({ definite: false, reason: 'connection_lost' });
      expect((await env.practice.fills(env.acct, new Date(0))).value).toHaveLength(1);

      // Now Request A's stalled positions() read completes: it sees the 1 ETH long from B's fill!
      // assertStandsBeforeSending fails guard, MUST NOT write never_sent, release market_claims, or throw beforeSending.
      releaseGuardA.open();
      const resA = await reqA;
      expect(resA.outcome.definite).toBe(false);
      expect((await env.store.find(USER, prep.actionKey))?.lastOutcome?.definite).toBe(false);
      expect(await env.store.marketHolders([`practice|${owner}||${ETH}`])).toHaveLength(1);
      expect((await env.practice.fills(env.acct, new Date(0))).value).toHaveLength(1);
      expect(await env.door.orderByKey(principal, prep.actionKey)).toMatchObject({ state: 'accepted' });
    } finally {
      env.practiceStore.close();
    }
  });

  // Catches: clock-skew case where a sender whose lease was already superseded in the store tries to record a definite refusal.
  it('recordOutcome rejects a definite refusal from a stale send-claim holder and keeps market claims held', async () => {
    const store = new InMemoryPreparedActionStore();
    const env = await setupPractice();
    try {
      const intent: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol: ETH,
        side: 'buy',
        type: 'market',
        amount: a('1'),
        price: a('3100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:stale-record-outcome`,
        builderFee: null,
      };
      const prepared = await env.practice.prepare(env.acct, signer, intent);
      const sig = await sign(prepared);
      const key = intent.clientOrderKey;
      const t0 = new Date(TEST_NOW_MS);
      const c1 = new Date(TEST_NOW_MS + 30_000);
      const c2 = new Date(TEST_NOW_MS + 61_000);
      const mClaim = {
        userId: USER,
        businessKey: key,
        holds: [{ market: `practice|${owner}||${ETH}`, slot: 'any' as const, alone: true }],
      };
      await store.insertOnce(USER, key, prepared, t0);
      await store.signOnce(USER, key, sig, t0, mClaim);
      expect(await store.claimSend(USER, key, { at: t0, until: c1 })).toBe(true);
      // Successor takes c2 after c1 expires (while lastOutcome is still null).
      expect(await store.claimSend(USER, key, { at: new Date(TEST_NOW_MS + 31_000), until: c2 })).toBe(true);

      const refused: VenueSubmitOutcome = {
        definite: true,
        accepted: false,
        refusal: { venueId: 'practice', code: 'nonce_rejected', detail: 'stale refusal' },
        asOf: new Date(TEST_NOW_MS + 32_000),
      };
      const recorded = await store.recordOutcome(USER, key, refused, new Date(TEST_NOW_MS + 32_000), c1);
      expect(recorded).toMatchObject({ recorded: false, claimCleared: false, outcome: { definite: false } });
      expect((await store.find(USER, key))?.lastOutcome).toBeNull();
      expect(await store.marketHolders([`practice|${owner}||${ETH}`])).toHaveLength(1);
    } finally {
      env.practiceStore.close();
    }
  });

  // Catches: withdrawUnsent stalling past 30s while a real submit signs and lands (reply lost), then overwriting with never_sent.
  it('withdrawUnsent stalling past 30s claim returns busy instead of overwriting a landed send with never_sent', async () => {
    const env = await setupPractice();
    try {
      const intent: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol: ETH,
        side: 'buy',
        type: 'market',
        amount: a('1'),
        price: a('3100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:withdraw-stall`,
        builderFee: null,
      };
      const prep = await env.door.prepare(principal, { owner, signer, intent });
      const sig = await sign(prep.prepared);

      // Stall withdrawUnsent right after its second store.find() (before refuseUnsent).
      const enteredWithdraw = gate();
      const releaseWithdraw = gate();
      const realFind = env.store.find.bind(env.store);
      let findCalls = 0;
      vi.spyOn(env.store, 'find').mockImplementation(async (...args) => {
        const res = await realFind(...args);
        if (args[1] === prep.actionKey) {
          findCalls += 1;
          if (findCalls === 2) {
            enteredWithdraw.open();
            await releaseWithdraw.promise;
          }
        }
        return res;
      });
      env.setSubmitHook(async (_prepared, next) => {
        const real = await next();
        expect(real).toMatchObject({ definite: true, accepted: true });
        return { definite: false, reason: 'connection_lost' };
      });

      const w = env.door.withdrawUnsent(principal, prep.actionKey);
      await enteredWithdraw.promise;

      // 31s later: real submit claims send, signs, fills Order #1 on PracticeVenue, reply lost.
      env.setClockMs(TEST_NOW_MS + 31_000);
      expect((await env.door.submit(principal, prep.actionKey, sig)).outcome).toEqual({ definite: false, reason: 'connection_lost' });
      expect((await env.practice.fills(env.acct, new Date(0))).value).toHaveLength(1);

      // Stalled withdrawUnsent wakes up: MUST return 'busy', keep lastOutcome non-definite, and keep market held.
      releaseWithdraw.open();
      expect(await w).toBe('busy');
      expect((await realFind(USER, prep.actionKey))?.lastOutcome?.definite).toBe(false);
      expect(await env.store.marketHolders([`practice|${owner}||${ETH}`])).toHaveLength(1);
    } finally {
      env.practiceStore.close();
    }
  });

  // Catches: stale submit stalling before signOnce while withdrawUnsent marks withdrawn, then resuming and signing/sending anyway.
  it('stalled submit before signOnce cannot sign or send after withdrawUnsent withdrew the action', async () => {
    const env = await setupPractice();
    try {
      const intent: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol: ETH,
        side: 'buy',
        type: 'market',
        amount: a('1'),
        price: a('3100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:presign-withdraw`,
        builderFee: null,
      };
      const prep = await env.door.prepare(principal, { owner, signer, intent });
      const sig = await sign(prep.prepared);

      const enteredPreSign = gate();
      const releasePreSign = gate();
      const reqA = env.door.submit(principal, prep.actionKey, sig, {
        beforeFirstSend: async () => {
          enteredPreSign.open();
          await releasePreSign.promise;
        },
      });
      await enteredPreSign.promise;

      // 31s later: client settles/withdraws the unsent action.
      env.setClockMs(TEST_NOW_MS + 31_000);
      expect(await env.door.withdrawUnsent(principal, prep.actionKey)).toBe('withdrawn');

      // Stalled submit wakes up and reaches signOnce: must NOT sign, must NOT take market claims, must NOT send to PracticeVenue.
      releasePreSign.open();
      const resA = await reqA;
      expect(resA.outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'never_sent' } });
      expect((await env.store.find(USER, prep.actionKey))?.signature).toBeNull();
      expect(await env.store.marketHolders([`practice|${owner}||${ETH}`])).toHaveLength(0);
      expect((await env.practice.fills(env.acct, new Date(0))).value).toHaveLength(0);
    } finally {
      env.practiceStore.close();
    }
  });

  // Catches: pre-sign check failing on stale Request A after Request B already signed and filled, falsely throwing beforeSending.
  it('pre-sign failure on stale request after successor signed and filled returns successor outcome instead of throwing beforeSending', async () => {
    const env = await setupPractice();
    try {
      const intent: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol: ETH,
        side: 'buy',
        type: 'market',
        amount: a('1'),
        price: a('3100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:presign-fail-after-b`,
        builderFee: null,
      };
      const prep = await env.door.prepare(principal, { owner, signer, intent });
      const sig = await sign(prep.prepared);

      const enteredPreSign = gate();
      const releasePreSign = gate();
      const reqA = env.door.submit(principal, prep.actionKey, sig, {
        beforeFirstSend: async () => {
          enteredPreSign.open();
          await releasePreSign.promise;
          throw new Error('TEST: stale pre-sign check failed after B filled');
        },
      });
      await enteredPreSign.promise;

      // 31s later: Request B claims send, signs, and fills Order #1 cleanly.
      env.setClockMs(TEST_NOW_MS + 31_000);
      const resB = await env.door.submit(principal, prep.actionKey, sig);
      expect(resB.outcome).toMatchObject({ definite: true, accepted: true });

      // Request A's pre-sign hook throws: must return B's definite accepted outcome, NEVER throw beforeSending.
      releasePreSign.open();
      const resA = await reqA;
      expect(resA.outcome).toMatchObject({ definite: true, accepted: true });
      expect((await env.practice.fills(env.acct, new Date(0))).value).toHaveLength(1);
    } finally {
      env.practiceStore.close();
    }
  });

  // Catches: clock-only check falsely turning an uncontested slow (>30s) genuine venue refusal into 'unknown'.
  it('an uncontested first submit slower than 30s that receives a genuine venue refusal stays definite and frees the market', async () => {
    const env = await setupPractice();
    try {
      const intent: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol: ETH,
        side: 'sell',
        type: 'market',
        amount: a('1'),
        price: a('2900'),
        timeInForce: 'IOC',
        reduceOnly: true, // flat account -> genuine venue_rejected refusal from PracticeVenue
        clientOrderKey: `order:${owner}:slow-uncontested-refusal`,
        builderFee: null,
      };
      const prep = await env.door.prepare(principal, { owner, signer, intent });
      const sig = await sign(prep.prepared);

      env.setSubmitHook(async (_prepared, next) => {
        // Takes 35s with NO successor claiming the send.
        env.setClockMs(TEST_NOW_MS + 35_000);
        return next();
      });
      const res = await env.door.submit(principal, prep.actionKey, sig);
      expect(res.outcome).toMatchObject({ definite: true, accepted: false });
      expect(await env.store.marketHolders([`practice|${owner}||${ETH}`])).toHaveLength(0);
    } finally {
      env.practiceStore.close();
    }
  });
});
