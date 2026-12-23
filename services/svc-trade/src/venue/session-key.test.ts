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
import { SESSION_KEY_NAME, SESSION_KEY_NAMES } from '@intafaced/contracts/trade-venue-door';
import { SESSION_KEY_TTL_MS, SessionKeys } from './session-key.js';
import { UserVenueDoor, UserVenueDoorError, type BuilderFeeValue } from './user-venue-door.js';
import { createIdentityLiveSignInsRead, type LiveSignInsRead } from './live-sign-ins.js';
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
    pendingRemovalSends?: number;
    sendTakesMs?: number;
    liveSignIns?: LiveSignInsRead;
    recoverSigner?: RecoverSigner;
  } = {},
) {
  let now = new Date('2026-11-09T10:00:00.000Z');
  const clock = () => now;
  const sim = new TestVenueSimulator({ clock, markets: TEST_VENUE_MARKETS });
  let pendingLeft = 0;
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
        if (prepared.intent.kind === 'approve_agent' && pendingLeft > 0) {
          pendingLeft -= 1;
          return {
            definite: true as const,
            accepted: false as const,
            refusal: { venueId: sim.venue.id, code: 'agent_removal_pending' as const, detail: PENDING_REMOVAL },
            asOf: now,
          };
        }
        const outcome = await target.submit(prepared, signature);
        if (prepared.intent.kind === 'revoke_agent' && outcome.definite && outcome.accepted) pendingLeft = opts.pendingRemovalSends ?? 0;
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
  const signedIn = new Set<string>();
  const sessions = new SessionKeys({ door, store, now: clock, liveSignIns: opts.liveSignIns ?? (async () => signedIn) });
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
    clearRemoval: () => {
      pendingLeft = 0;
    },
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

async function takeTwoPlaces(w: World) {
  for (const name of ['assistant', 'grid']) {
    const agent = privateKeyToAccount(generatePrivateKey());
    const approve = await w.door.prepare(person(SIGN_IN_A), {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: agent.address.toLowerCase(), agentName: name, validUntil: null },
      actionKey: `agent-approve:${USER}:${name}`,
    });
    await w.door.submit(person(SIGN_IN_A), approve.actionKey, await signWith(ownerKey, approve.prepared));
  }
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
  it('one owner approval, under the session key name, with the session expiry; two orders signed by the session key with no second prompt', async () => {
    const w = world();
    await approveBuilderFee(w);
    const before = w.ownerPrompts();
    const { key, privateKey, started, sent, p } = await startSession(w);
    expect(started.actionKey).toBe(`session-key:${USER}:${w.sim.venue.id}:${SIGN_IN_A}.1`);
    expect(started.prepared.intent).toEqual({
      kind: 'approve_agent',
      agentAddress: key.address.toLowerCase(),
      agentName: SESSION_KEY_NAME,
      validUntil: new Date(Date.parse('2026-11-09T10:00:00.000Z') + SESSION_KEY_TTL_MS),
    });
    expect(started.prepared.signer).toEqual({ role: 'owner', address: owner });
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });

    const first = await placeWithSessionKey(w, p, key);
    const second = await placeWithSessionKey(w, p, key);
    for (const placed of [first, second]) expect(placed.outcome).toMatchObject({ definite: true, accepted: true });
    expect(w.ownerPrompts() - before).toBe(1);
    expect((await w.sim.openOrders(w.account)).value).toHaveLength(2);
    expect((await w.sim.agents(w.account)).value).toEqual([
      {
        address: key.address.toLowerCase(),
        name: SESSION_KEY_NAME,
        validUntil: started.prepared.intent.kind === 'approve_agent' ? started.prepared.intent.validUntil : null,
      },
    ]);
    const status = await w.sessions.status(p, owner);
    expect(status.current).toMatchObject({ state: 'live', agentAddress: key.address.toLowerCase(), sessionId: `${SIGN_IN_A}.1` });
    const stored = JSON.stringify(await w.store.listByPrefix(USER, 'session-key:'));
    expect(stored).toContain(key.address.toLowerCase());
    expect(stored.toLowerCase()).not.toContain(privateKey.slice(2).toLowerCase());
  });

  it('a second press before the approval is signed is the same stored approval: one prompt, never two', async () => {
    const w = world();
    const key = privateKeyToAccount(generatePrivateKey());
    const p = person(SIGN_IN_A);
    const one = await w.sessions.start(p, owner, key.address);
    const two = await w.sessions.start(p, owner, key.address);
    expect(two).toMatchObject({ actionKey: one.actionKey, reused: true, signed: false });
    expect(two.prepared.digest).toBe(one.prepared.digest);
  });

  it('the approval times out: read back with agents(), never asked twice for one business key', async () => {
    const w = world();
    const key = privateKeyToAccount(generatePrivateKey());
    const p = person(SIGN_IN_A);
    const started = await w.sessions.start(p, owner, key.address);
    w.sim.loseAnswersOn(w.account, 1);
    const sent = await w.door.submit(p, started.actionKey, await w.ownerSign(started.prepared));
    expect(sent.outcome).toEqual({ definite: false, reason: 'timeout' });
    expect(sent.readBack).toEqual({ nonce: started.prepared.nonce });
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'live', onVenue: { address: key.address.toLowerCase() } });
    const again = await w.sessions.start(p, owner, key.address);
    expect(again).toMatchObject({ actionKey: started.actionKey, reused: true, signed: true });
    expect(w.ownerPrompts()).toBe(1);
  });

  it('an approval sent with no answer that the venue never got: approving, re-sent with the same bytes, and no new session meanwhile', async () => {
    const w = world();
    const key = privateKeyToAccount(generatePrivateKey());
    const p = person(SIGN_IN_A);
    const started = await w.sessions.start(p, owner, key.address);
    const signature = await w.ownerSign(started.prepared);
    w.sim.switches.venueDown = true;
    await expect(w.door.submit(p, started.actionKey, signature)).rejects.toThrow(/venue_down|down/);
    w.sim.switches.venueDown = false;
    expect((await w.sessions.status(p, owner)).current?.state).toBe('approving');
    expect(await refusal(w.sessions.start(p, owner, privateKeyToAccount(generatePrivateKey()).address))).toBe(
      'trade.venue_session_pending',
    );
    const again = await w.sessions.start(p, owner, key.address);
    expect(again).toMatchObject({ actionKey: started.actionKey, reused: true, signed: true });
    const resent = await w.door.submit(p, started.actionKey, signature);
    expect(resent.outcome).toMatchObject({ definite: true, accepted: true });
    expect((await w.sessions.status(p, owner)).current?.state).toBe('live');
    expect(w.ownerPrompts()).toBe(1);
  });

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

  it('#13371: a second device’s session runs beside the first: both keys trade, each under its own name; a named agent is never replaced', async () => {
    const w = world();
    await approveBuilderFee(w);
    const assistant = privateKeyToAccount(generatePrivateKey());
    const named = await w.door.prepare(person(SIGN_IN_A), {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: assistant.address.toLowerCase(), agentName: 'assistant', validUntil: null },
      actionKey: `agent-approve:${USER}:assistant`,
    });
    await w.door.submit(person(SIGN_IN_A), named.actionKey, await signWith(ownerKey, named.prepared));

    const first = await startSession(w, SIGN_IN_A);
    expect((await w.sessions.status(person(SIGN_IN_B), owner)).next).toEqual({ replaces: null });
    const second = await startSession(w, SIGN_IN_B);
    expect(second.started.prepared.intent).toMatchObject({ kind: 'approve_agent', agentName: SESSION_KEY_NAMES[1] });
    expect((await w.sessions.status(first.p, owner)).current).toMatchObject({ state: 'live', agentName: SESSION_KEY_NAME });
    expect((await w.sessions.status(second.p, owner)).current).toMatchObject({ state: 'live', agentName: SESSION_KEY_NAMES[1] });
    for (const s of [first, second, first, second]) {
      expect((await placeWithSessionKey(w, s.p, s.key)).outcome).toMatchObject({ accepted: true });
    }
    const listed = (await w.sim.agents(w.account)).value.map((x) => [x.address, x.name]);
    expect(listed).toEqual(
      expect.arrayContaining([
        [assistant.address.toLowerCase(), 'assistant'],
        [first.key.address.toLowerCase(), SESSION_KEY_NAME],
        [second.key.address.toLowerCase(), SESSION_KEY_NAMES[1]],
      ]),
    );
    expect(listed).toHaveLength(3);
    const firstAgain = await startSession(w, SIGN_IN_A);
    expect(firstAgain.started.prepared.intent).toMatchObject({ agentName: SESSION_KEY_NAME });
    expect((await w.sessions.status(second.p, owner)).current).toMatchObject({ state: 'live' });
    expect((await placeWithSessionKey(w, second.p, second.key)).outcome).toMatchObject({ accepted: true });
    expect(await refusal(placeWithSessionKey(w, first.p, first.key))).toBe('signer_not_authorised');
    expect(await refusal(w.sessions.start(first.p, owner, first.key.address))).toBe('trade.venue_session_key_reused');
  });

  // Catches: a failed or misdirected answer read as "nobody is signed in", which would end a live sign-in's key.
  it("#14048: while svc-identity cannot say who is signed in, a start ends no one else's session", async () => {
    const answering = (status: number, body: unknown) =>
      createIdentityLiveSignInsRead({
        baseUrl: 'http://identity.test/',
        internalSecret: 'a-live-sign-ins-read-test-secret-32x',
        s2s: undefined,
        fetchFn: async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      });
    expect(await answering(200, { userId: USER, signIns: [SIGN_IN_A] })(USER)).toEqual(new Set([SIGN_IN_A]));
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
          w.signedIn.add(fam);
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

  it('#13371: with every name taken, the status names the oldest session a new start ends, before anything is signed; that one then says replaced', async () => {
    const w = world();
    await approveBuilderFee(w);
    await takeTwoPlaces(w);
    expect((await w.sessions.status(person(SIGN_IN_A), owner)).next).toEqual({ replaces: null });
    const first = await startSession(w, SIGN_IN_A);
    const startedAt = new Date('2026-11-09T10:00:00.000Z');
    const toldStatus = await w.sessions.status(person(SIGN_IN_B), owner);
    expect(toldStatus.places.full).toBe(false);
    const told = toldStatus.next;
    expect(told).toEqual({
      replaces: {
        sessionId: `${SIGN_IN_A}.1`,
        startedAt,
        validUntil: new Date(startedAt.getTime() + SESSION_KEY_TTL_MS),
        startedIn: 'another_sign_in',
      },
    });
    expect((await w.sessions.status(first.p, owner)).next).toEqual({ replaces: null });
    const second = await startSession(w, SIGN_IN_B);
    expect(second.sent.outcome).toMatchObject({ accepted: true });
    expect(second.started.prepared.intent).toMatchObject({ agentName: SESSION_KEY_NAME });
    expect((await w.sessions.status(first.p, owner)).current).toMatchObject({ state: 'replaced', replacedBy: 'another_sign_in' });
    expect(await refusal(placeWithSessionKey(w, first.p, first.key))).toBe('signer_not_authorised');
    expect((await placeWithSessionKey(w, second.p, second.key)).outcome).toMatchObject({ accepted: true });
  });

  it('#14039: server agents hold every named place: status names them before Start, and Start refuses typed with nothing put to the wallet', async () => {
    const w = world();
    await approveBuilderFee(w);
    const approveNamed = async (name: string) => {
      const key = privateKeyToAccount(generatePrivateKey());
      const prepared = await w.door.prepare(person(SIGN_IN_A), {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'approve_agent', agentAddress: key.address.toLowerCase(), agentName: name, validUntil: null },
        actionKey: `agent-approve:${USER}:${name}`,
      });
      const sent = await w.door.submit(person(SIGN_IN_A), prepared.actionKey, await signWith(ownerKey, prepared.prepared));
      expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    };
    await approveNamed('protections');
    await approveNamed('grid-bots');
    expect((await w.sessions.status(person(SIGN_IN_A), owner)).places).toEqual({
      limit: 3,
      heldBy: ['grid-bots', 'protections'],
      full: false,
    });
    const live = await startSession(w, SIGN_IN_A);
    expect((await w.sessions.status(live.p, owner)).current).toMatchObject({ state: 'live' });
    expect((await w.sessions.status(live.p, owner)).places).toEqual({ limit: 3, heldBy: [], full: false });
    const ending = await w.sessions.end(live.p, owner);
    await w.door.submit(live.p, ending.actionKey, await w.ownerSign(ending.prepared));
    w.advance(60 * 60 * 1000);

    await approveNamed('auto-top-up');
    const p = person(SIGN_IN_B);
    const status = await w.sessions.status(p, owner);
    expect(status.current).toBeNull();
    expect(status.places).toEqual({ limit: 3, heldBy: ['auto-top-up', 'grid-bots', 'protections'], full: true });
    const prompts = w.ownerPrompts();
    const sends = w.venueSends.length;
    const key = privateKeyToAccount(generatePrivateKey());
    const refused = w.sessions.start(p, owner, key.address);
    await expect(refused).rejects.toThrow(/auto-top-up, grid-bots, protections/);
    expect(await refusal(w.sessions.start(p, owner, key.address))).toBe('trade.venue_session_places_full');
    expect(w.ownerPrompts()).toBe(prompts);
    expect(w.venueSends.length).toBe(sends);
    expect((await w.sessions.status(p, owner)).current).toBeNull();
    const direct = w.door.prepare(p, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: key.address.toLowerCase(), agentName: SESSION_KEY_NAME, validUntil: null },
      actionKey: `agent-approve:${USER}:fourth`,
    });
    expect(await refusal(direct)).toBe('venue_rejected');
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

  it('a key approved before is refused for good: on another venue account, and after a plain-door approval and revoke', async () => {
    const w = world();
    const { key, p } = await startSession(w);
    const end = await w.sessions.end(p, owner);
    await w.door.submit(p, end.actionKey, await w.ownerSign(end.prepared));
    const otherOwner = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade session key, second wallet')));
    expect(await refusal(w.sessions.start(p, otherOwner.address, key.address))).toBe('trade.venue_session_key_reused');

    const plain = privateKeyToAccount(generatePrivateKey());
    const approve = await w.door.prepare(p, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: plain.address.toLowerCase(), agentName: 'tool', validUntil: null },
      actionKey: `agent-approve:${USER}:tool`,
    });
    await w.door.submit(p, approve.actionKey, await signWith(ownerKey, approve.prepared));
    const revoke = await w.door.prepare(p, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'revoke_agent', agentAddress: plain.address.toLowerCase() },
      actionKey: `agent-revoke:${USER}:tool`,
    });
    await w.door.submit(p, revoke.actionKey, await signWith(ownerKey, revoke.prepared));
    expect(await refusal(w.sessions.start(person(SIGN_IN_B), owner, plain.address))).toBe('trade.venue_session_key_reused');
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

  it('a newer session on ANOTHER wallet does not abandon this wallet’s unsigned approval: it is signed and sent, and goes live', async () => {
    const w = world();
    const p = person(SIGN_IN_A);
    const key = privateKeyToAccount(generatePrivateKey());
    const here = await w.sessions.start(p, owner, key.address);
    const second = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade session key, second wallet')));
    w.sim.deposit({ venueId: w.sim.venue.id, owner: second.address.toLowerCase(), subAccount: null }, 'USDC', a('1'), 'test:second');
    const there = await w.sessions.start(p, second.address, privateKeyToAccount(generatePrivateKey()).address);
    expect(there.sessionId).toBe(`${SIGN_IN_A}.2`);
    const sent = await w.door.submit(p, here.actionKey, await w.ownerSign(here.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'live', agentAddress: key.address.toLowerCase() });
  });

  it('a newer session left unsigned does not hide the live one: End still revokes the key the venue lists', async () => {
    const w = world();
    const { key, p } = await startSession(w);
    const cancelled = await w.sessions.start(p, owner, privateKeyToAccount(generatePrivateKey()).address);
    expect(cancelled.sessionId).toBe(`${SIGN_IN_A}.2`);
    const end = await w.sessions.end(p, owner);
    expect(end.sessionId).toBe(`${SIGN_IN_A}.1`);
    expect(end.prepared.intent).toEqual({ kind: 'revoke_agent', agentAddress: key.address.toLowerCase() });
    expect((await w.door.submit(p, end.actionKey, await w.ownerSign(end.prepared))).outcome).toMatchObject({ accepted: true });
    expect((await w.sim.agents(w.account)).value).toEqual([]);
  });

  // Catches: a renewal the wallet declined that makes the running session read as over, or that takes a second place beside it.
  it('a renewal left unsigned leaves the running session the one in use, and the next renewal still takes over its place', async () => {
    const w = world();
    const { key, p } = await startSession(w);
    await w.sessions.start(p, owner, privateKeyToAccount(generatePrivateKey()).address);
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'live', agentAddress: key.address.toLowerCase() });
    expect((await placeWithSessionKey(w, p, key)).outcome).toMatchObject({ definite: true, accepted: true });
    const renewed = await startSession(w);
    expect((await w.sim.agents(w.account)).value.map((x) => [x.address, x.name])).toEqual([
      [renewed.key.address.toLowerCase(), SESSION_KEY_NAME],
    ]);
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'live', sessionId: `${SIGN_IN_A}.3` });
  });

  it('a key the venue lists reads live even when a re-send of its approval was refused', async () => {
    const w = world();
    const { key, p, started } = await startSession(w);
    await w.store.recordOutcome(
      USER,
      started.actionKey,
      { definite: true, accepted: false, refusal: { venueId: w.sim.venue.id, code: 'nonce_reused', detail: 'TEST: duplicate' } } as never,
      new Date('2026-11-09T10:00:01.000Z'),
    );
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'live', agentAddress: key.address.toLowerCase() });
  });

  it('an approval whose answer was lost and that the venue no longer lists past its expiry reads expired, and a new session may start', async () => {
    const w = world();
    const key = privateKeyToAccount(generatePrivateKey());
    const p = person(SIGN_IN_A);
    const started = await w.sessions.start(p, owner, key.address);
    const signature = await w.ownerSign(started.prepared);
    w.sim.switches.venueDown = true;
    await expect(w.door.submit(p, started.actionKey, signature)).rejects.toThrow();
    w.sim.switches.venueDown = false;
    expect((await w.sessions.status(p, owner)).current?.state).toBe('approving');
    w.advance(SESSION_KEY_TTL_MS + 1);
    expect((await w.sessions.status(p, owner)).current?.state).toBe('expired');
    const next = await startSession(w);
    expect(next.started.sessionId).toBe(`${SIGN_IN_A}.2`);
  });

  it('a session whose answer was lost, read back live, then replaced by another device, reads replaced, and its approval is never re-sent', async () => {
    const w = world();
    await takeTwoPlaces(w);
    const key = privateKeyToAccount(generatePrivateKey());
    const p = person(SIGN_IN_A);
    const started = await w.sessions.start(p, owner, key.address);
    w.sim.loseAnswersOn(w.account, 1);
    expect((await w.door.submit(p, started.actionKey, await w.ownerSign(started.prepared))).outcome).toEqual({
      definite: false,
      reason: 'timeout',
    });
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'live' });
    const other = await startSession(w, SIGN_IN_B);
    expect(other.sent.outcome).toMatchObject({ accepted: true });
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'replaced', replacedBy: 'another_sign_in' });
    const listed = (await w.sim.agents(w.account)).value;
    expect(listed.filter((x) => SESSION_KEY_NAMES.includes(x.name)).map((x) => [x.name, x.address])).toEqual([
      [SESSION_KEY_NAME, other.key.address.toLowerCase()],
    ]);
    expect(listed.filter((x) => !SESSION_KEY_NAMES.includes(x.name))).toHaveLength(2);
    expect(await refusal(w.sessions.start(p, owner, key.address))).toBe('trade.venue_session_key_reused');
  });

  it('an approval the venue never got, superseded by another device’s session, ends: its stored bytes are never re-sent', async () => {
    const w = world();
    const key = privateKeyToAccount(generatePrivateKey());
    const p = person(SIGN_IN_A);
    const started = await w.sessions.start(p, owner, key.address);
    w.sim.switches.venueDown = true;
    await expect(w.door.submit(p, started.actionKey, await w.ownerSign(started.prepared))).rejects.toThrow(/venue_down|down/);
    w.sim.switches.venueDown = false;
    expect((await w.sessions.status(p, owner)).current?.state).toBe('approving');
    const other = await startSession(w, SIGN_IN_B);
    expect(other.sent.outcome).toMatchObject({ accepted: true });
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'ended' });
    expect((await w.sim.agents(w.account)).value.map((x) => x.address)).toEqual([other.key.address.toLowerCase()]);
  });

  it('planted fault: blind the door’s one never-again check and the old key reaches the venue, whose retired-agent rule is all that stops it', async () => {
    class Blind extends InMemoryPreparedActionStore {
      override async agentApprovals() {
        return [];
      }
    }
    const blind = world({ store: new Blind() });
    const { key, p } = await startSession(blind);
    const end = await blind.sessions.end(p, owner);
    await blind.door.submit(p, end.actionKey, await blind.ownerSign(end.prepared));
    expect(await refusal(blind.sessions.start(person(SIGN_IN_B), owner, key.address))).toBe('venue_rejected');
    expect(blind.ownerPrompts()).toBe(2);

    const w = world();
    const real = await startSession(w);
    const realEnd = await w.sessions.end(real.p, owner);
    await w.door.submit(real.p, realEnd.actionKey, await w.ownerSign(realEnd.prepared));
    expect(await refusal(w.sessions.start(person(SIGN_IN_B), owner, real.key.address))).toBe('trade.venue_session_key_reused');
  });

  it("#11051: Start within seconds of End waits out the venue's pending removal: the same signed approval is re-sent and goes live, one prompt", async () => {
    const w = world({ pendingRemovalSends: 2 });
    const first = await startSession(w);
    const end = await w.sessions.end(first.p, owner);
    expect((await w.door.submit(first.p, end.actionKey, await w.ownerSign(end.prepared))).outcome).toMatchObject({ accepted: true });
    const promptsBefore = w.ownerPrompts();
    const sendsBefore = w.venueSends.length;

    const next = await startSession(w);
    expect(next.sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(w.ownerPrompts()).toBe(promptsBefore + 1);
    expect(w.venueSends.slice(sendsBefore)).toEqual(['approve_agent', 'approve_agent', 'approve_agent']);
    expect(w.waits.length).toBe(2);
    expect((await w.sessions.status(next.p, owner)).current).toMatchObject({ state: 'live', agentAddress: next.key.address.toLowerCase() });
    expect((await w.sim.agents(w.account)).value.map((x) => x.address)).toEqual([next.key.address.toLowerCase()]);
  });

  it('#11051: a removal the venue holds past the wait says plainly to try again in a few seconds; the refused key is never offered again', async () => {
    const w = world({ pendingRemovalSends: 1_000 });
    const first = await startSession(w);
    const end = await w.sessions.end(first.p, owner);
    await w.door.submit(first.p, end.actionKey, await w.ownerSign(end.prepared));

    const next = await startSession(w);
    expect(next.sent.outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'agent_removal_pending' } });
    const said = next.sent.outcome.definite && !next.sent.outcome.accepted ? next.sent.outcome.refusal.detail : '';
    expect(said).toMatch(/try again in a few seconds/);
    expect(w.waits.reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(10_000);
    const status = await w.sessions.status(next.p, owner);
    expect(status.current).toMatchObject({ state: 'refused', refusal: { code: 'agent_removal_pending' } });
    const sends = w.venueSends.length;
    expect((await w.door.submit(next.p, next.started.actionKey, await signWith(ownerKey, next.started.prepared))).replayed).toBe(true);
    expect(w.venueSends.length).toBe(sends);
    expect(await refusal(w.sessions.start(next.p, owner, next.key.address))).toBe('trade.venue_session_key_reused');
    w.clearRemoval();
    const third = await startSession(w);
    expect(third.sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect((await w.sessions.status(third.p, owner)).current).toMatchObject({
      state: 'live',
      agentAddress: third.key.address.toLowerCase(),
    });
  });

  // Catches: the resends of an approval counted without the time each one takes. Past 15 s the gateway hangs up, and the person reads that
  // no answer came while the venue had plainly refused (#16746).
  it("#16746: the venue's refusal reaches the person before the gateway hangs up, also when each send takes its time", async () => {
    const w = world({ pendingRemovalSends: 1_000, sendTakesMs: 1_600 });
    const first = await startSession(w);
    const end = await w.sessions.end(first.p, owner);
    await w.door.submit(first.p, end.actionKey, await w.ownerSign(end.prepared));
    const key = privateKeyToAccount(generatePrivateKey());
    const started = await w.sessions.start(first.p, owner, key.address);
    const signature = await w.ownerSign(started.prepared);
    const asked = w.clock().getTime();
    const sent = await w.door.submit(first.p, started.actionKey, signature);
    expect(sent.outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'agent_removal_pending' } });
    expect(w.clock().getTime() - asked).toBeLessThanOrEqual(13_000);
    expect(w.waits.length).toBeGreaterThan(1);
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
});
