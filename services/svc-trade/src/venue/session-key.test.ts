import { Worker } from 'node:worker_threads';
import fc from 'fast-check';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck, StepUpCheckRequest } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { withdrawalAssetOf, VenueRefusalError, type PlaceUserOrderIntent, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { InMemoryPreparedActionStore, type PreparedActionStore } from './prepared-action-store.js';
import { SESSION_KEY_NAMES } from '@intafaced/contracts/trade-venue-door';
import { SESSION_KEY_TTL_MS, SessionKeys } from './session-key.js';
import { UserVenueDoor, UserVenueDoorError, type BuilderFeeValue } from './user-venue-door.js';
import { createIdentityLiveSignInsRead, type LiveSignInsRead } from '@intafaced/contracts/identity-live-sign-ins-client';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { signerRecoveryThreads, type RecoverSigner } from './signer-recovery.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111a1';
const SIGN_IN_A = '44444444-4444-4444-8444-4444444444a1';
const SIGN_IN_B = '44444444-4444-4444-8444-4444444444b2';
const OTHER = '22222222-2222-4222-8222-2222222222c3';
const person = (fam: string | undefined, extra: Partial<Principal> = {}) =>
  ({
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-3333333333a3',
    ...(fam ? { fam } : {}),
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 600_000),
    ...extra,
  }) as Principal;

const ownerKey = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade session key')));
const owner = ownerKey.address.toLowerCase();
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') };

async function signWith(key: PrivateKeyAccount, prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: key.address.toLowerCase() };
}

const PENDING_REMOVAL = 'User has pending agent removal';

function world(
  opts: {
    store?: PreparedActionStore;
    /** How long the exchange takes to remove an agent that was revoked, or that a new one replaced. */
    removalTakesMs?: number;
    sendTakesMs?: number;
    liveSignIns?: LiveSignInsRead;
    recoverSigner?: RecoverSigner;
    rememberSeconds?: number;
  } = {},
) {
  let now = new Date('2026-11-09T10:00:00.000Z');
  const clock = () => now;
  const sim = new TestVenueSimulator({ clock, markets: TEST_VENUE_MARKETS });
  let removedAt = 0;
  const usedUp = new Set<string>();
  const venueSends: string[] = [];
  const venue = new Proxy(sim, {
    get(target, prop, receiver) {
      if (prop !== 'submit') {
        const v = Reflect.get(target, prop, receiver) as unknown;
        return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
      }
      return async (prepared: PreparedVenueAction, signature: Parameters<TestVenueSimulator['submit']>[1]) => {
        venueSends.push(prepared.intent.kind);
        now = new Date(now.getTime() + (opts.sendTakesMs ?? 0));
        const agent = prepared.intent.kind === 'approve_agent' || prepared.intent.kind === 'revoke_agent';
        if (!agent) return target.submit(prepared, signature);
        // As Hyperliquid's test network answered on 25 Dec 2026: the refusal uses the nonce up, so the same signed bytes never land later.
        if (usedUp.has(prepared.digest)) return { definite: false as const, reason: 'already_submitted' as const };
        if (now.getTime() < removedAt) {
          usedUp.add(prepared.digest);
          return {
            definite: true as const,
            accepted: false as const,
            refusal: { venueId: sim.venue.id, code: 'agent_removal_pending' as const, detail: PENDING_REMOVAL },
            asOf: now,
          };
        }
        const removes = (await target.agents(prepared.account)).value.length > 0;
        const outcome = await target.submit(prepared, signature);
        if (removes && outcome.definite && outcome.accepted) removedAt = now.getTime() + (opts.removalTakesMs ?? 0);
        return outcome;
      };
    },
  });
  const waits: number[] = [];
  const store = opts.store ?? new InMemoryPreparedActionStore();
  const stepUps: StepUpCheckRequest[] = [];
  const stepUp: StepUpCheck = {
    async require(req) {
      stepUps.push(req);
      return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
    },
  };
  const door = new UserVenueDoor({
    connect: async () => venue,
    appEnv: 'test',
    store,
    stepUp,
    builder: BUILDER,
    slippageCapBps: null,
    closeSlippageBps: 1000,
    now: clock,
    ...(opts.recoverSigner ? { recoverSigner: opts.recoverSigner } : {}),
    wait: async (ms: number) => {
      waits.push(ms);
      now = new Date(now.getTime() + ms);
    },
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
  });
  const signedIn = new Map<string, Date | null>();
  const sessions = new SessionKeys({
    door,
    store,
    now: clock,
    liveSignIns: opts.liveSignIns ?? (async () => signedIn),
    rememberSeconds: opts.rememberSeconds ?? null,
  });
  const account = { venueId: sim.venue.id, owner, subAccount: null };
  sim.deposit(account, 'USDC', a('100000'), 'test:session-key:usdc');
  let ownerPrompts = 0;
  const ownerSign = async (prepared: PreparedVenueAction) => {
    ownerPrompts += 1;
    return signWith(ownerKey, prepared);
  };
  return {
    sim,
    door,
    sessions,
    store,
    stepUps,
    account,
    ownerPrompts: () => ownerPrompts,
    ownerSign,
    waits,
    venueSends,
    signedIn,
    clock,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}
type World = ReturnType<typeof world>;

async function startSession(w: World, fam = SIGN_IN_A, privateKey = generatePrivateKey()) {
  const key = privateKeyToAccount(privateKey);
  const p = person(fam);
  const started = await w.sessions.start(p, owner, key.address);
  const sent = await w.door.submit(p, started.actionKey, await w.ownerSign(started.prepared));
  return { key, privateKey, started, sent, p };
}

let orderN = 0;
const order = (side: 'buy' | 'sell' = 'buy'): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'BTC-USDC',
  side,
  type: 'limit',
  amount: a('0.001'),
  price: a('1000'),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: `order:${USER}:session-key-test:${++orderN}`,
  builderFee: null,
});

async function placeWithSessionKey(w: World, p: Principal, key: PrivateKeyAccount) {
  const intent = order();
  const prepared = await w.door.prepare(p, { owner, signer: { role: 'agent', address: key.address.toLowerCase() }, intent });
  return w.door.submit(p, prepared.actionKey, await signWith(key, prepared.prepared));
}

async function approveBuilderFee(w: World) {
  const p = person(SIGN_IN_A);
  const prepared = await w.door.prepare(p, {
    owner,
    signer: { role: 'owner', address: owner },
    intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') },
    actionKey: `builder-fee:${USER}:${w.sim.venue.id}`,
  });
  await w.door.submit(p, prepared.actionKey, await signWith(ownerKey, prepared.prepared));
}

async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (err) {
    if (err instanceof VenueRefusalError) return err.refusal.code;
    if (err instanceof UserVenueDoorError) return err.code;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('J-wallet-22 #8: one approval per trading session for a fresh key that trades and never withdraws', () => {
  it('the session key trying a withdrawal is refused agent_not_permitted before any step-up, and nothing is stored or sent', async () => {
    const w = world();
    const { key, p } = await startSession(w);
    const code = await refusal(
      w.door.prepare(p, {
        owner,
        signer: { role: 'agent', address: key.address.toLowerCase() },
        intent: {
          kind: 'withdraw',
          asset: withdrawalAssetOf({}, 'USDC'),
          amount: a('10'),
          destination: owner,
          withdrawalKey: `withdraw:${USER}:session-key-test`,
        },
        stepUpApprovalId: 'approval-1',
      }),
    );
    expect(code).toBe('agent_not_permitted');
    expect(w.stepUps).toEqual([]);
    expect(await w.store.find(USER, `withdraw:${USER}:session-key-test`)).toBeNull();
    expect((await w.sim.balances(w.account)).value.find((b) => b.asset === 'USDC')?.free).toBe(a('100000'));
    for (const intent of [
      {
        kind: 'approve_agent' as const,
        agentAddress: privateKeyToAccount(generatePrivateKey()).address.toLowerCase(),
        agentName: '',
        validUntil: null,
      },
      { kind: 'revoke_agent' as const, agentAddress: key.address.toLowerCase() },
    ]) {
      expect(
        await refusal(
          w.door.prepare(p, {
            owner,
            signer: { role: 'agent', address: key.address.toLowerCase() },
            intent,
            actionKey: `agent-try:${USER}:${intent.kind}`,
          }),
        ),
      ).toBe('agent_not_permitted');
    }
  });

  it('the key expires mid-session: the order is refused signer_not_authorised and the status says expired', async () => {
    const w = world();
    await approveBuilderFee(w);
    const { key, p } = await startSession(w);
    expect((await placeWithSessionKey(w, p, key)).outcome).toMatchObject({ accepted: true });
    w.advance(SESSION_KEY_TTL_MS + 1);
    expect(await refusal(placeWithSessionKey(w, p, key))).toBe('signer_not_authorised');
    expect((await w.sessions.status(p, owner)).current?.state).toBe('expired');
    const next = await startSession(w);
    expect(next.started.sessionId).toBe(`${SIGN_IN_A}.2`);
    expect(next.key.address).not.toBe(key.address);
    expect((await placeWithSessionKey(w, p, next.key)).outcome).toMatchObject({ accepted: true });
  });

  it('on the beta a key made today still places an order a month later, and ends after its 90 days; the browser is told both', async () => {
    const DAY = 86_400_000;
    const w = world({ rememberSeconds: 90 * 86_400 });
    await approveBuilderFee(w);
    const { key, p } = await startSession(w);
    expect(await w.sessions.status(p, owner)).toMatchObject({ lastsSeconds: 90 * 86_400, keptInBrowser: true });
    w.advance(31 * DAY);
    expect((await w.sessions.status(p, owner)).current?.state).toBe('live');
    expect((await placeWithSessionKey(w, p, key)).outcome).toMatchObject({ accepted: true });
    w.advance(59 * DAY + 1);
    expect(await refusal(placeWithSessionKey(w, p, key))).toBe('signer_not_authorised');
    expect(await world().sessions.status(p, owner)).toMatchObject({ lastsSeconds: 8 * 3600, keptInBrowser: false });
  });

  it('ending the session revokes the key on the venue; an order signed by it is refused; it is never approved again, by any route', async () => {
    const w = world();
    await approveBuilderFee(w);
    const { key, p } = await startSession(w);
    const end = await w.sessions.end(p, owner);
    expect(end.actionKey).toBe(`session-key-end:${USER}:${w.sim.venue.id}:${SIGN_IN_A}.1`);
    expect(end.prepared.intent).toEqual({ kind: 'revoke_agent', agentAddress: key.address.toLowerCase() });
    expect((await w.door.submit(p, end.actionKey, await w.ownerSign(end.prepared))).outcome).toMatchObject({ accepted: true });
    expect((await w.sim.agents(w.account)).value).toEqual([]);
    expect((await w.sessions.status(p, owner)).current?.state).toBe('ended');
    expect(await refusal(placeWithSessionKey(w, p, key))).toBe('signer_not_authorised');
    expect(await refusal(w.sessions.end(p, owner))).toBe('trade.venue_session_none');

    expect(await refusal(w.sessions.start(p, owner, key.address))).toBe('trade.venue_session_key_reused');
    expect(await refusal(w.sessions.start(person(SIGN_IN_B), owner, key.address))).toBe('trade.venue_session_key_reused');
    expect(
      await refusal(
        w.door.prepare(p, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: { kind: 'approve_agent', agentAddress: key.address.toLowerCase(), agentName: 'mine', validUntil: null },
          actionKey: `agent-approve:${USER}:again`,
        }),
      ),
    ).toBe('trade.venue_session_key_reused');
    expect(
      await refusal(
        w.door.prepare(p, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: {
            kind: 'approve_agent',
            agentAddress: privateKeyToAccount(generatePrivateKey()).address.toLowerCase(),
            agentName: '',
            validUntil: null,
          },
          actionKey: `session-key:${USER}:${w.sim.venue.id}:${SIGN_IN_A}.9`,
        }),
      ),
    ).toBe('trade.venue_action_key_reserved');
    const fresh = await startSession(w);
    expect(fresh.started.sessionId).toBe(`${SIGN_IN_A}.2`);
    expect((await w.sim.agents(w.account)).value.map((x) => x.address)).toEqual([fresh.key.address.toLowerCase()]);
  });

  // Catches: a lost phone that may go on trading because only the phone itself could take its key back, the wrong device's key ended, and
  // somebody else's key named or ended by its id.
  it('each device sees the keys of the person’s other devices, and ends exactly the one it names', async () => {
    const w = world();
    await approveBuilderFee(w);
    const phone = await startSession(w, SIGN_IN_A);
    const mac = await startSession(w, SIGN_IN_B);
    const seen = (await w.sessions.status(mac.p, owner)).elsewhere;
    expect(seen).toMatchObject([{ sessionId: `${SIGN_IN_A}.1`, agentAddress: phone.key.address.toLowerCase() }]);
    expect((await w.sessions.status(phone.p, owner)).elsewhere.map(({ sessionId }) => sessionId)).toEqual([`${SIGN_IN_B}.1`]);

    const stranger = person(SIGN_IN_A, { userId: OTHER, sub: OTHER });
    expect((await w.sessions.status(stranger, owner)).elsewhere).toEqual([]);
    expect(await refusal(w.sessions.end(stranger, owner, `${SIGN_IN_A}.1`))).toBe('trade.venue_session_none');
    expect(await refusal(w.sessions.end(mac.p, owner, `${SIGN_IN_A}.9`))).toBe('trade.venue_session_none');

    const end = await w.sessions.end(mac.p, owner, seen[0]!.sessionId);
    expect(end.prepared.intent).toEqual({ kind: 'revoke_agent', agentAddress: phone.key.address.toLowerCase() });
    expect((await w.door.submit(mac.p, end.actionKey, await w.ownerSign(end.prepared))).outcome).toMatchObject({ accepted: true });
    expect((await w.sessions.status(mac.p, owner)).elsewhere).toEqual([]);
    expect((await w.sessions.status(phone.p, owner)).current?.state).toBe('ended');
    expect(await refusal(placeWithSessionKey(w, phone.p, phone.key))).toBe('signer_not_authorised');
    expect((await placeWithSessionKey(w, mac.p, mac.key)).outcome).toMatchObject({ accepted: true });
  });

  it('a sign-out ends the session key: an order it signs is refused on the next sign-in, before any new session, while the venue still lists it', async () => {
    const w = world();
    await approveBuilderFee(w);
    const { key, p } = await startSession(w, SIGN_IN_A);
    const intent = order();
    const before = await w.door.prepare(p, { owner, signer: { role: 'agent', address: key.address.toLowerCase() }, intent });
    const next = person(SIGN_IN_B);
    expect((await w.sim.agents(w.account)).value.map((x) => x.address)).toEqual([key.address.toLowerCase()]);
    const ordersBefore = (await w.store.listByPrefix(USER, '')).length;
    expect(await refusal(placeWithSessionKey(w, next, key))).toBe('trade.venue_session_signed_out');
    expect(await refusal(w.door.submit(next, before.actionKey, await signWith(key, before.prepared)))).toBe(
      'trade.venue_session_signed_out',
    );
    expect((await w.store.listByPrefix(USER, '')).length).toBe(ordersBefore);
    expect(await w.store.find(USER, before.actionKey)).toMatchObject({ signature: null });
    expect(await refusal(placeWithSessionKey(w, person(undefined), key))).toBe('trade.venue_session_signed_out');
    const assistant = privateKeyToAccount(generatePrivateKey());
    const named = await w.door.prepare(p, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: assistant.address.toLowerCase(), agentName: 'assistant', validUntil: null },
      actionKey: `agent-approve:${USER}:assistant-signed-out`,
    });
    await w.door.submit(p, named.actionKey, await signWith(ownerKey, named.prepared));
    expect((await placeWithSessionKey(w, next, assistant)).outcome).toMatchObject({ accepted: true });
    const fresh = await startSession(w, SIGN_IN_B);
    expect((await placeWithSessionKey(w, fresh.p, fresh.key)).outcome).toMatchObject({ accepted: true });
  });

  // Catches: a failed or misdirected answer read as "nobody is signed in", which would end a live sign-in's key.
  it("#14048: while svc-identity cannot say who is signed in, a start ends no one else's session", async () => {
    const answering = (status: number, body: unknown) =>
      createIdentityLiveSignInsRead({
        service: 'svc-trade',
        baseUrl: 'http://identity.test/',
        internalSecret: 'a-live-sign-ins-read-test-secret-32x',
        s2s: undefined,
        fetchFn: async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      });
    expect(await answering(200, { userId: USER, signIns: [SIGN_IN_A] })(USER)).toEqual(new Map([[SIGN_IN_A, null]]));
    const usedAt = { [SIGN_IN_A]: '2026-11-09T09:00:00.000Z' };
    expect(await answering(200, { userId: USER, signIns: [SIGN_IN_A], usedAt })(USER)).toEqual(
      new Map([[SIGN_IN_A, new Date('2026-11-09T09:00:00.000Z')]]),
    );
    for (const liveSignIns of [
      answering(200, { userId: SIGN_IN_A, signIns: [SIGN_IN_B] }),
      answering(503, { error: 'live sign-ins unavailable', code: 'identity.live_sign_ins_unavailable' }),
    ]) {
      const w = world({ liveSignIns });
      const first = await startSession(w, SIGN_IN_A);
      const second = await startSession(w, SIGN_IN_B);
      expect(new Set((await w.sim.agents(w.account)).value.map((x) => x.address))).toEqual(
        new Set([first.key.address.toLowerCase(), second.key.address.toLowerCase()]),
      );
    }
  });

  // Catches: the laptop that traded a minute ago losing its permission to a phone, because it was the first that was allowed (#21842).
  describe('a fourth device that is signed in takes the place of the one used longest ago', () => {
    const DEVICES = ['laptop', 'tablet', 'desktop'] as const;
    const MINUTE = 60_000;
    const sidOf = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;
    async function three(opts: Parameters<typeof world>[0] = {}) {
      const w = world({ rememberSeconds: 90 * 86_400, ...opts });
      await approveBuilderFee(w);
      const all = new Map<string, Awaited<ReturnType<typeof startSession>>>();
      for (const [i, name] of DEVICES.entries()) {
        w.signedIn.set(sidOf(i), w.clock());
        all.set(name, await startSession(w, sidOf(i)));
        w.advance(MINUTE);
      }
      w.advance(60 * MINUTE);
      const phone = person(sidOf(3));
      w.signedIn.set(sidOf(3), w.clock());
      const standing = async () => {
        const keys = new Set((await w.sim.agents(w.account)).value.map((x) => x.address));
        return DEVICES.filter((name) => keys.has(all.get(name)!.key.address.toLowerCase()));
      };
      return { w, all, phone, standing };
    }

    it.each([
      ['its last order', false],
      ['its last order, while nobody can say who is signed in', true],
    ])('counted from %s', async (_, silent) => {
      const { w, all, phone, standing } = await three(silent ? { liveSignIns: async () => 'unknown' } : {});
      const laptop = all.get('laptop')!;
      const at = w.clock();
      expect((await placeWithSessionKey(w, laptop.p, laptop.key)).outcome).toMatchObject({ accepted: true });
      w.advance(MINUTE);
      const { replaces } = (await w.sessions.status(phone, owner)).next;
      expect(replaces).toMatchObject({ sessionId: `${sidOf(1)}.1`, startedIn: 'another_sign_in' });
      expect(replaces!.lastUsedAt.getTime()).toBeLessThan(at.getTime());
      await startSession(w, sidOf(3));
      expect(await standing()).toEqual(['laptop', 'desktop']);
      expect((await placeWithSessionKey(w, laptop.p, laptop.key)).outcome).toMatchObject({ accepted: true });
    });

    it('counted from its last visit', async () => {
      const { w, phone, standing } = await three();
      const visited = w.clock();
      w.signedIn.set(sidOf(0), visited);
      w.signedIn.set(sidOf(1), visited);
      expect((await w.sessions.status(phone, owner)).next.replaces).toMatchObject({ sessionId: `${sidOf(2)}.1` });
      await startSession(w, sidOf(3));
      expect(await standing()).toEqual(['laptop', 'tablet']);
    });

    it('but a device that signed out goes first, however lately it traded', async () => {
      const { w, all, phone, standing } = await three();
      const desktop = all.get('desktop')!;
      await placeWithSessionKey(w, desktop.p, desktop.key);
      w.signedIn.delete(sidOf(2));
      expect((await w.sessions.status(phone, owner)).next.replaces).toBeNull();
      await startSession(w, sidOf(3));
      expect(await standing()).toEqual(['laptop', 'tablet']);
    });
  });

  // Catches: in any order, a key that outlives its sign-in, or a live one ended for another device.
  it('whatever the order of sign-ins, starts, ends, sign-outs and freezes, a key trades only while its sign-in lives, and a start never ends a live one while a place is free or left behind', async () => {
    const step = fc.record({
      device: fc.integer({ min: 0, max: 3 }),
      act: fc.constantFrom('start', 'start', 'start', 'sign_out', 'end', 'freeze'),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 3, maxLength: 12 }), async (steps) => {
        const w = world();
        await approveBuilderFee(w);
        let signIns = 0;
        const devices = new Map<number, { fam: string; key: PrivateKeyAccount | null }>();
        const past: PrivateKeyAccount[] = [];
        const deviceAt = (n: number) => {
          const known = devices.get(n);
          if (known) return known;
          const fam = `44444444-4444-4444-8444-${String(++signIns).padStart(12, '0')}`;
          const fresh = { fam, key: null };
          w.signedIn.set(fam, null);
          devices.set(n, fresh);
          return fresh;
        };
        const signOut = (n: number) => {
          const gone = devices.get(n);
          if (!gone) return;
          w.signedIn.delete(gone.fam);
          devices.delete(n);
          if (gone.key) past.push(gone.key);
        };
        const listed = async () => new Set((await w.sim.agents(w.account)).value.map((x) => x.address));
        const held = (keys: ReadonlySet<string>, key: PrivateKeyAccount | null) => key !== null && keys.has(key.address.toLowerCase());
        for (const { device, act } of steps) {
          if (act === 'sign_out') signOut(device);
          if (act === 'freeze') for (const n of devices.keys()) signOut(n);
          const me = act === 'start' || act === 'end' ? deviceAt(device) : null;
          const before = await listed();
          if (act === 'end' && me && held(before, me.key)) {
            const end = await w.sessions.end(person(me.fam), owner);
            await w.door.submit(person(me.fam), end.actionKey, await w.ownerSign(end.prepared));
            expect(held(await listed(), me.key)).toBe(false);
          }
          if (act === 'start' && me) {
            const others = [...devices.values()].filter((d) => d !== me && held(before, d.key));
            const leftBehind = past.filter((key) => held(before, key));
            const told = (await w.sessions.status(person(me.fam), owner)).next.replaces;
            const ownHeld = held(before, me.key);
            const started = await startSession(w, me.fam);
            const after = await listed();
            const ended = others.filter((d) => !held(after, d.key));
            expect(ended.length).toBe(told === null ? 0 : 1);
            if (ownHeld || leftBehind.length > 0 || before.size < SESSION_KEY_NAMES.length) expect(ended).toEqual([]);
            if (!ownHeld && leftBehind.length > 0)
              expect(leftBehind.filter((key) => held(after, key)).length).toBeLessThan(leftBehind.length);
            me.key = started.key;
          }
          const anyone = devices.values().next().value;
          const now = await listed();
          for (const key of anyone ? past.filter((k) => held(now, k)) : []) {
            expect(await refusal(placeWithSessionKey(w, person(anyone!.fam), key))).toBe('trade.venue_session_signed_out');
          }
        }
      }),
      { numRuns: 25 },
    );
  });

  it('only the person’s own signed-in session starts a trading session: never an API key, a sub-account token, or a token with no sign-in', async () => {
    const w = world();
    const key = privateKeyToAccount(generatePrivateKey()).address;
    await expect(w.sessions.start(person(SIGN_IN_A, { kid: 'key-1' } as Partial<Principal>), owner, key)).rejects.toMatchObject({
      code: 'scope.interactive_only',
    });
    await expect(w.sessions.start(person(SIGN_IN_A, { sub_account: 'sub-1' } as Partial<Principal>), owner, key)).rejects.toMatchObject({
      code: 'scope.interactive_only',
    });
    expect(await refusal(w.sessions.start(person(undefined), owner, key))).toBe('trade.venue_session_unavailable');
    expect(await refusal(w.sessions.start(person(SIGN_IN_A), owner, owner))).toBe('trade.venue_request_invalid');
    expect(await refusal(w.sessions.start(person(SIGN_IN_A), owner, 'not-an-address'))).toBe('trade.venue_request_invalid');
  });

  it('an approval left unsigned is abandoned when a newer session starts: it can never be signed and sent later', async () => {
    const w = world();
    const p = person(SIGN_IN_A);
    const stale = await w.sessions.start(p, owner, privateKeyToAccount(generatePrivateKey()).address);
    const fresh = await startSession(w);
    expect(fresh.started.sessionId).toBe(`${SIGN_IN_A}.2`);
    expect(await refusal(w.door.submit(p, stale.actionKey, await signWith(ownerKey, stale.prepared)))).toBe(
      'trade.venue_session_superseded',
    );
    expect((await w.sim.agents(w.account)).value.map((x) => x.address)).toEqual([fresh.key.address.toLowerCase()]);
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'live', sessionId: `${SIGN_IN_A}.2` });
  });

  // Catches: an approval sent while the exchange still removes the last agent. It was refused, and the same bytes sent again never landed,
  // so on the real test network whoever allowed trading and then stops had to press again (25 Dec 2026).
  it('#11051: an approval within seconds of End is sent once, when the exchange has removed the last agent, and goes live with one prompt', async () => {
    const w = world({ removalTakesMs: 7_100 });
    const first = await startSession(w);
    const end = await w.sessions.end(first.p, owner);
    expect((await w.door.submit(first.p, end.actionKey, await w.ownerSign(end.prepared))).outcome).toMatchObject({ accepted: true });
    const promptsBefore = w.ownerPrompts();
    const sendsBefore = w.venueSends.length;

    const next = await startSession(w);
    expect(next.sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(w.ownerPrompts()).toBe(promptsBefore + 1);
    expect(w.venueSends.slice(sendsBefore)).toEqual(['approve_agent']);
    expect((await w.sessions.status(next.p, owner)).current).toMatchObject({ state: 'live', agentAddress: next.key.address.toLowerCase() });
    expect((await w.sim.agents(w.account)).value.map((x) => x.address)).toEqual([next.key.address.toLowerCase()]);
  });

  it('an approval that replaced an agent makes the next one wait as well, and a first one waits for nothing', async () => {
    const w = world({ removalTakesMs: 7_100 });
    expect((await startSession(w)).sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect((await startSession(w)).sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(w.waits).toEqual([]);
    expect((await startSession(w)).sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(w.waits).toEqual([8_000]);
  });

  // Catches: an approval that waits so long that the gateway hangs up at 15 s, and the person reads that no answer came while the venue
  // had plainly refused (#16746).
  it("#16746: the venue's refusal reaches the person before the gateway hangs up, also when a send takes its time, and the next try lands", async () => {
    const w = world({ removalTakesMs: 12_000, sendTakesMs: 1_600 });
    const first = await startSession(w);
    const end = await w.sessions.end(first.p, owner);
    await w.door.submit(first.p, end.actionKey, await w.ownerSign(end.prepared));
    const started = await w.sessions.start(first.p, owner, privateKeyToAccount(generatePrivateKey()).address);
    const signature = await w.ownerSign(started.prepared);
    const asked = w.clock().getTime();
    const sent = await w.door.submit(first.p, started.actionKey, signature);
    expect(sent.outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'agent_removal_pending' } });
    expect(w.clock().getTime() - asked).toBeLessThanOrEqual(13_000);
    expect((await startSession(w)).sent.outcome).toMatchObject({ definite: true, accepted: true });
  });

  // Catches: a signature check that waits for its thread without end, so after a reload nobody starts a session or closes a position (#16746).
  it('#16746: an approval and an order of that session are answered when the thread that checks signatures never answers, and a wrong signature is still refused', async () => {
    const threads = signerRecoveryThreads(2, {
      answerWithinMs: 100,
      start: () => new Worker('setInterval(() => {}, 1000)', { eval: true }),
    });
    try {
      const w = world({ recoverSigner: threads.recover });
      await approveBuilderFee(w);
      const { key, sent, p } = await startSession(w);
      expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
      expect((await placeWithSessionKey(w, p, key)).outcome).toMatchObject({ definite: true, accepted: true });
      const next = await w.sessions.start(person(SIGN_IN_B), owner, privateKeyToAccount(generatePrivateKey()).address);
      const sends = w.venueSends.length;
      const forged = { ...(await signWith(privateKeyToAccount(generatePrivateKey()), next.prepared)), signedBy: owner };
      expect(await refusal(w.door.submit(person(SIGN_IN_B), next.actionKey, forged))).toBe('signature_mismatch');
      expect(w.venueSends.length).toBe(sends);
    } finally {
      await threads.close();
    }
  });

  it('reads session rows in one listByPrefix call in parallel with venue.agents and skips liveSignIns when no other sign-in is active', async () => {
    let liveCalls = 0;
    const signedIn = new Map<string, Date | null>([[SIGN_IN_A, null]]);
    const w = world({
      liveSignIns: async () => {
        liveCalls += 1;
        return signedIn;
      },
    });
    const first = await startSession(w, SIGN_IN_A);
    expect(liveCalls).toBe(0);

    let inFlight = 0;
    let release!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const origList = w.store.listByPrefix.bind(w.store);
    const listSpy = vi.spyOn(w.store, 'listByPrefix');
    listSpy.mockImplementationOnce(async (userId, prefix) => {
      inFlight += 1;
      if (inFlight === 2) release();
      await bothStarted;
      return origList(userId, prefix);
    });
    const origAgents = w.sim.agents.bind(w.sim);
    const agentsSpy = vi.spyOn(w.sim, 'agents');
    agentsSpy.mockImplementationOnce(async (account) => {
      inFlight += 1;
      if (inFlight === 2) release();
      await bothStarted;
      return origAgents(account);
    });

    const st = await w.sessions.status(first.p, owner);
    expect(st.current?.state).toBe('live');
    expect(inFlight).toBe(2);
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(agentsSpy).toHaveBeenCalledTimes(1);
    expect(liveCalls).toBe(0);

    // Ending a session also skips liveSignIns.
    const ended = await w.sessions.end(first.p, owner);
    expect(ended.sessionId).toBe(first.started.sessionId);
    expect(liveCalls).toBe(0);

    // Once another sign-in is live on the venue, status reads liveSignIns for elsewhere.
    const second = await startSession(w, SIGN_IN_B);
    liveCalls = 0;
    const multi = await w.sessions.status(second.p, owner);
    expect(multi.elsewhere).toEqual([expect.objectContaining({ sessionId: `${SIGN_IN_A}.1`, signedIn: true })]);
    expect(liveCalls).toBe(1);
  });
});
