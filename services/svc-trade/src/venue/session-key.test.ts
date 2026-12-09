import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck, StepUpCheckRequest } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PlaceUserOrderIntent, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { InMemoryPreparedActionStore, type PreparedActionStore } from './prepared-action-store.js';
import { SESSION_KEY_NAME, SESSION_KEY_NAMES, SESSION_KEY_TTL_MS, SessionKeys } from './session-key.js';
import { UserVenueDoor, UserVenueDoorError, type BuilderFeeValue } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

// J-wallet-22 #8 / D-venue-09 against the TEST venue simulator, in process: one owner approval per session for a fresh
// session key that trades and never withdraws. The owner is a plain TEST key here, as the person's own wallet is
// (J-wallet-09); the embedded wallet (J-wallet-22) signs the same typed data at its provider, after the passkey.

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
    expiresAt: new Date(Date.now() + 600_000),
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

/** The venue's words when it still holds an ended key's removal. */
const PENDING_REMOVAL = 'User has pending agent removal';

function world(opts: { store?: PreparedActionStore; pendingRemovalSends?: number } = {}) {
  let now = new Date('2026-11-09T10:00:00.000Z');
  const clock = () => now;
  const sim = new TestVenueSimulator({ clock, markets: TEST_VENUE_MARKETS });
  // After an End, the venue refuses the next `pendingRemovalSends` approvals while it holds the old key's removal.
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
    // Blank: these orders are limits, which the owner's market price protection never bounds.
    slippageCapBps: null,
    closeSlippageBps: 1000,
    now: clock,
    wait: async (ms: number) => {
      waits.push(ms);
      now = new Date(now.getTime() + ms);
    },
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
  });
  const sessions = new SessionKeys({ door, store, now: clock });
  const account = { venueId: sim.venue.id, owner, subAccount: null };
  sim.deposit(account, 'USDC', a('100000'), 'test:session-key:usdc');
  let ownerPrompts = 0;
  /** The owner wallet's signature: one passkey prompt each. */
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
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}
type World = ReturnType<typeof world>;

/** Start a trading session on `fam` with a fresh key and sign its one approval with the owner wallet. */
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

/** An order signed on the device by the session key: prepared with the agent signer, no owner prompt. */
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

/** Two named agents of the person's own (not session keys) take two of the account's three named places. */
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
    // The venue's own record: both orders are open on the person's account, and the key is listed with its expiry.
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
    // We store the address, its expiry and the venue's answer; never a key.
    const stored = JSON.stringify(await w.store.listByPrefix(USER, 'session-key:'));
    expect(stored).toContain(key.address.toLowerCase());
    expect(stored.toLowerCase()).not.toContain(privateKey.slice(2).toLowerCase());
  });

  it('a sign-out ends the session key: an order it signs is refused on the next sign-in, before any new session, while the venue still lists it', async () => {
    const w = world();
    await approveBuilderFee(w);
    const { key, p } = await startSession(w, SIGN_IN_A);
    // Prepared in the sign-in, signed after it ended: refused at the send too.
    const intent = order();
    const before = await w.door.prepare(p, { owner, signer: { role: 'agent', address: key.address.toLowerCase() }, intent });
    // Sign out: the next sign-in (SIGN_IN_B) has started no session, and the venue still lists the old key.
    const next = person(SIGN_IN_B);
    expect((await w.sim.agents(w.account)).value.map((x) => x.address)).toEqual([key.address.toLowerCase()]);
    const ordersBefore = (await w.store.listByPrefix(USER, '')).length;
    expect(await refusal(placeWithSessionKey(w, next, key))).toBe('trade.venue_session_signed_out');
    expect(await refusal(w.door.submit(next, before.actionKey, await signWith(key, before.prepared)))).toBe(
      'trade.venue_session_signed_out',
    );
    expect((await w.store.listByPrefix(USER, '')).length).toBe(ordersBefore);
    expect(await w.store.find(USER, before.actionKey)).toMatchObject({ signature: null });
    // A token with no sign-in (an API key) cannot use a session key either.
    expect(await refusal(placeWithSessionKey(w, person(undefined), key))).toBe('trade.venue_session_signed_out');
    // A named agent approved by the owner is not a session key: it signs from any sign-in.
    const assistant = privateKeyToAccount(generatePrivateKey());
    const named = await w.door.prepare(p, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: assistant.address.toLowerCase(), agentName: 'assistant', validUntil: null },
      actionKey: `agent-approve:${USER}:assistant-signed-out`,
    });
    await w.door.submit(p, named.actionKey, await signWith(ownerKey, named.prepared));
    expect((await placeWithSessionKey(w, next, assistant)).outcome).toMatchObject({ accepted: true });
    // The next session's key trades in the new sign-in.
    const fresh = await startSession(w, SIGN_IN_B);
    expect((await placeWithSessionKey(w, fresh.p, fresh.key)).outcome).toMatchObject({ accepted: true });
  });

  it('#13371: a second device’s session runs beside the first: both keys trade, each under its own name; a named agent is never replaced', async () => {
    const w = world();
    await approveBuilderFee(w);
    // A named agent on the main account (the J-agents-21 assistant has its own, on its sub-account): approved by the owner.
    const assistant = privateKeyToAccount(generatePrivateKey());
    const named = await w.door.prepare(person(SIGN_IN_A), {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: assistant.address.toLowerCase(), agentName: 'assistant', validUntil: null },
      actionKey: `agent-approve:${USER}:assistant`,
    });
    await w.door.submit(person(SIGN_IN_A), named.actionKey, await signWith(ownerKey, named.prepared));

    const first = await startSession(w, SIGN_IN_A);
    // Before the second device signs anything, its status says its start ends no other session.
    expect((await w.sessions.status(person(SIGN_IN_B), owner)).next).toEqual({ replaces: null });
    const second = await startSession(w, SIGN_IN_B);
    expect(second.started.prepared.intent).toMatchObject({ kind: 'approve_agent', agentName: SESSION_KEY_NAMES[1] });
    expect((await w.sessions.status(first.p, owner)).current).toMatchObject({ state: 'live', agentName: SESSION_KEY_NAME });
    expect((await w.sessions.status(second.p, owner)).current).toMatchObject({ state: 'live', agentName: SESSION_KEY_NAMES[1] });
    // Each device trades with its own key, one after the other and back again, with no new session on either.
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
    // A new session on the first device replaces only its own key, under its own name: the second device trades on.
    const firstAgain = await startSession(w, SIGN_IN_A);
    expect(firstAgain.started.prepared.intent).toMatchObject({ agentName: SESSION_KEY_NAME });
    expect((await w.sessions.status(second.p, owner)).current).toMatchObject({ state: 'live' });
    expect((await placeWithSessionKey(w, second.p, second.key)).outcome).toMatchObject({ accepted: true });
    expect(await refusal(placeWithSessionKey(w, first.p, first.key))).toBe('signer_not_authorised');
    // The replaced key is never approved again, even by the device that held it.
    expect(await refusal(w.sessions.start(first.p, owner, first.key.address))).toBe('trade.venue_session_key_reused');
  });

  it('#13371: with every name taken, the status names the oldest session a new start ends, before anything is signed; that one then says replaced', async () => {
    const w = world();
    await approveBuilderFee(w);
    await takeTwoPlaces(w);
    expect((await w.sessions.status(person(SIGN_IN_A), owner)).next).toEqual({ replaces: null });
    const first = await startSession(w, SIGN_IN_A);
    const startedAt = new Date('2026-11-09T10:00:00.000Z');
    // The second device is told, before its approval is even prepared, which session its start ends.
    const toldStatus = await w.sessions.status(person(SIGN_IN_B), owner);
    // Every place is held, but one by a session key a start may replace: Start is not refused for want of a place.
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
    // The first device's own status says nothing of the kind: its next start replaces only its own key.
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
    // Two named server agents: a place is still free, and a session starts and goes live in it.
    await approveNamed('protections');
    await approveNamed('grid-bots');
    expect((await w.sessions.status(person(SIGN_IN_A), owner)).places).toEqual({
      limit: 3,
      heldBy: ['grid-bots', 'protections'],
      full: false,
    });
    const live = await startSession(w, SIGN_IN_A);
    expect((await w.sessions.status(live.p, owner)).current).toMatchObject({ state: 'live' });
    // The session's own key holds the third place; a new session replaces it under its name, so Start is never refused.
    expect((await w.sessions.status(live.p, owner)).places).toEqual({ limit: 3, heldBy: [], full: false });
    const ending = await w.sessions.end(live.p, owner);
    await w.door.submit(live.p, ending.actionKey, await w.ownerSign(ending.prepared));
    w.advance(60 * 60 * 1000);

    // The third place goes to auto top-up: every place is held by server agents and no session key is live.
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
    // Nothing was prepared, signed or sent: no approval is stored for the session, and the wallet was never asked.
    expect(w.ownerPrompts()).toBe(prompts);
    expect(w.venueSends.length).toBe(sends);
    expect((await w.sessions.status(p, owner)).current).toBeNull();
    // The venue itself refuses that approval (the refusal Start now names first, with the agents that hold the places).
    const direct = w.door.prepare(p, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: key.address.toLowerCase(), agentName: SESSION_KEY_NAME, validUntil: null },
      actionKey: `agent-approve:${USER}:fourth`,
    });
    expect(await refusal(direct)).toBe('venue_rejected');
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
    // Refused twice while the venue held the removal, then taken: the same bytes, three sends, two waits.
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
    // The wait is bounded well inside the app's 15-second request timeout.
    expect(w.waits.reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(10_000);
    const status = await w.sessions.status(next.p, owner);
    expect(status.current).toMatchObject({ state: 'refused', refusal: { code: 'agent_removal_pending' } });
    // A definite refusal is the stored answer: pressing send again re-sends nothing.
    const sends = w.venueSends.length;
    expect((await w.door.submit(next.p, next.started.actionKey, await signWith(ownerKey, next.started.prepared))).replayed).toBe(true);
    expect(w.venueSends.length).toBe(sends);
    // The refused key is never offered again: the next Start needs a fresh key, which goes live once the venue clears.
    expect(await refusal(w.sessions.start(next.p, owner, next.key.address))).toBe('trade.venue_session_key_reused');
    w.clearRemoval();
    const third = await startSession(w);
    expect(third.sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect((await w.sessions.status(third.p, owner)).current).toMatchObject({
      state: 'live',
      agentAddress: third.key.address.toLowerCase(),
    });
  });
});
