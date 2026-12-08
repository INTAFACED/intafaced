import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck, StepUpCheckRequest } from '@intafaced/contracts';
import { parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PlaceUserOrdersIntent,
  type PreparedVenueAction,
} from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { DailyLossGuard } from './daily-loss-limit.js';
import { InMemoryDailyLossLimitStore } from './daily-loss-limit-store.js';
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

function world(
  opts: {
    store?: PreparedActionStore;
    pendingRemovalSends?: number;
    ordersPerAction?: number;
    instantOrderMaxQuote?: Amount | null;
    dailyLoss?: DailyLossGuard;
  } = {},
) {
  let now = new Date('2026-11-09T10:00:00.000Z');
  const clock = () => now;
  const sim = new TestVenueSimulator({
    clock,
    markets: TEST_VENUE_MARKETS,
    ...(opts.ordersPerAction !== undefined ? { ordersPerAction: opts.ordersPerAction } : {}),
  });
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
    ...(opts.instantOrderMaxQuote !== undefined ? { instantOrderMaxQuote: opts.instantOrderMaxQuote } : {}),
    ...(opts.dailyLoss ? { dailyLoss: opts.dailyLoss } : {}),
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
    // The venue applied it: the read-back finds the key live, from the venue's agents() list.
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'live', onVenue: { address: key.address.toLowerCase() } });
    // Pressing Start again with the same key is the same signed approval, not a new prompt.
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
    // Same key: the same stored, signed approval; re-sent, it lands.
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
          asset: 'USDC',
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
    // Nor may it approve another key or revoke itself.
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
    // The next session approves a new key.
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

    // A new session with the old key: refused here, and on a new sign-in, and through the plain door.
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
    // The session's own keys cannot be written through the plain door at all.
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
    // The same key on another of the person's venue accounts (another wallet they own).
    const otherOwner = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade session key, second wallet')));
    expect(await refusal(w.sessions.start(p, otherOwner.address, key.address))).toBe('trade.venue_session_key_reused');

    // A key approved through the plain door, then revoked, never becomes a session key.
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
    // Only one named place left on the account, so the other device's session has to take this one's.
    await takeTwoPlaces(w);
    const key = privateKeyToAccount(generatePrivateKey());
    const p = person(SIGN_IN_A);
    const started = await w.sessions.start(p, owner, key.address);
    w.sim.loseAnswersOn(w.account, 1);
    expect((await w.door.submit(p, started.actionKey, await w.ownerSign(started.prepared))).outcome).toEqual({
      definite: false,
      reason: 'timeout',
    });
    // The room reads it back: the venue lists the key, so it is live, and that it landed is now on record.
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'live' });
    const other = await startSession(w, SIGN_IN_B);
    expect(other.sent.outcome).toMatchObject({ accepted: true });
    // Gone from the venue now, and replaced: never `approving`, which would re-send its approval over the newer key.
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'replaced', replacedBy: 'another_sign_in' });
    // The venue lists one session key under any session name, the other device's, beside the two other agents untouched.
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
    // Another device's session lands meanwhile. This one never landed: re-sending it now could put its key back over
    // the newer one, so it ends instead of staying out.
    const other = await startSession(w, SIGN_IN_B);
    expect(other.sent.outcome).toMatchObject({ accepted: true });
    expect((await w.sessions.status(p, owner)).current).toMatchObject({ state: 'ended' });
    expect((await w.sim.agents(w.account)).value.map((x) => x.address)).toEqual([other.key.address.toLowerCase()]);
  });

  it('planted fault: blind the door’s one never-again check and the old key reaches the venue, whose retired-agent rule is all that stops it', async () => {
    // The planted fault: a store whose agent-approval history is empty, so the door's check sees no earlier approval.
    class Blind extends InMemoryPreparedActionStore {
      override async agentApprovals() {
        return [];
      }
    }
    const blind = world({ store: new Blind() });
    const { key, p } = await startSession(blind);
    const end = await blind.sessions.end(p, owner);
    await blind.door.submit(p, end.actionKey, await blind.ownerSign(end.prepared));
    // The old key gets past our check; only the venue's own rule (a revoked agent is never approved again) refuses it,
    // at prepare, with nothing signed.
    expect(await refusal(blind.sessions.start(person(SIGN_IN_B), owner, key.address))).toBe('venue_rejected');
    expect(blind.ownerPrompts()).toBe(2);

    // Without the fault, our check refuses first, before the venue or the owner is asked anything.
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

// J-derivatives-03 #9: the person's own trading session key signs orders together (a split, a reverse), each order
// still checked and counted on its own; every other agent key still signs one order at a time.
describe("orders signed together by the person's own trading session key, the desk's one signer (J-wallet-22 #8, J-derivatives-03 #9 'signed once where the venue takes them together', project-state decision PR #4333)", () => {
  let n = 0;
  const together = (parts = 2): PlaceUserOrdersIntent => {
    const actionKey = `split:${USER}:together-${++n}`;
    return {
      kind: 'place_orders',
      actionKey,
      orders: Array.from({ length: parts }, (_, i) => ({ ...order(), clientOrderKey: `${actionKey}:${i + 1}` })),
    };
  };
  const asAgent = (key: PrivateKeyAccount) => ({ role: 'agent' as const, address: key.address.toLowerCase() });

  it('this sign-in’s session key signs a split once: one action, each order answered on its own, no owner prompt', async () => {
    const w = world({ ordersPerAction: 10 });
    await approveBuilderFee(w);
    const { key, p } = await startSession(w);
    const before = w.ownerPrompts();
    const intent = together(3);
    const prepared = await w.door.prepare(p, { owner, signer: asAgent(key), intent });
    expect(prepared.prepared.signer).toEqual(asAgent(key));
    expect((prepared.prepared.intent as PlaceUserOrdersIntent).orders.map((o) => o.clientOrderKey)).toEqual(
      intent.orders.map((o) => o.clientOrderKey),
    );
    const sends = w.venueSends.length;
    const sent = await w.door.submit(p, prepared.actionKey, await signWith(key, prepared.prepared));
    expect(w.venueSends.slice(sends)).toEqual(['place_orders']);
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    if (!sent.outcome.definite || !sent.outcome.accepted) throw new Error('not accepted');
    expect(sent.outcome.legs).toHaveLength(3);
    for (const l of sent.outcome.legs!) expect(l).toMatchObject({ accepted: true });
    expect((await w.sim.openOrders(w.account)).value).toHaveLength(3);
    expect(w.ownerPrompts()).toBe(before);
  });

  it('an AI agent’s key is still refused trade.venue_together_owner_only, before anything is stored or sent', async () => {
    const w = world({ ordersPerAction: 10 });
    await approveBuilderFee(w);
    const p = person(SIGN_IN_A);
    // The assistant's key (J-agents-21): an agent the owner approved by name, not a trading session.
    const assistant = privateKeyToAccount(generatePrivateKey());
    const named = await w.door.prepare(p, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: assistant.address.toLowerCase(), agentName: 'assistant', validUntil: null },
      actionKey: `agent-approve:${USER}:assistant-together`,
    });
    await w.door.submit(p, named.actionKey, await signWith(ownerKey, named.prepared));
    // It still signs one order on its own.
    expect((await placeWithSessionKey(w, p, assistant)).outcome).toMatchObject({ accepted: true });
    const sends = w.venueSends.length;
    const intent = together();
    const err = await w.door.prepare(p, { owner, signer: asAgent(assistant), intent }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserVenueDoorError);
    expect(err).toMatchObject({ code: 'trade.venue_together_owner_only', status: 403 });
    // A key never approved at all is refused the same way.
    const stranger = privateKeyToAccount(generatePrivateKey());
    expect(await refusal(w.door.prepare(p, { owner, signer: asAgent(stranger), intent }))).toBe('trade.venue_together_owner_only');
    expect(await w.store.find(USER, intent.actionKey)).toBeNull();
    expect(w.venueSends.length).toBe(sends);
  });

  it('the session key through a server caller (an agent account, a run, a protection, Convert) is refused; so is another sign-in', async () => {
    const w = world({ ordersPerAction: 10 });
    await approveBuilderFee(w);
    const { key, p } = await startSession(w);
    for (const caller of [{ agentAccount: true }, { liveRun: true }, { protectionEngine: true }, { convert: true }]) {
      expect(await refusal(w.door.prepare(p, { owner, signer: asAgent(key), intent: together() }, caller))).toBe(
        'trade.venue_together_owner_only',
      );
    }
    // A sign-in that did not start this session: its key signs nothing here, together or alone.
    expect(await refusal(w.door.prepare(person(SIGN_IN_B), { owner, signer: asAgent(key), intent: together() }))).toBe(
      'trade.venue_session_signed_out',
    );
    // A token with no sign-in (an API key) cannot use it either.
    expect(await refusal(w.door.prepare(person(undefined), { owner, signer: asAgent(key), intent: together() }))).toBe(
      'trade.venue_session_signed_out',
    );
  });

  it('sent without review, each order is held to the largest instant order on its own', async () => {
    // TEST owner value: 1.5 USDC. Each order here is worth 1 USDC (0.001 at 1000): alone each is under it, together 2.
    const w = world({ ordersPerAction: 10, instantOrderMaxQuote: a('1.5') });
    await approveBuilderFee(w);
    const { key, p } = await startSession(w);
    const fine = await w.door.prepare(p, { owner, signer: asAgent(key), intent: together(2), instant: true });
    expect(fine.reused).toBe(false);
    const big = together(2);
    const over: PlaceUserOrdersIntent = { ...big, orders: [big.orders[0]!, { ...big.orders[1]!, amount: a('0.002') }] };
    expect(await refusal(w.door.prepare(p, { owner, signer: asAgent(key), intent: over, instant: true }))).toBe('trade.instant_over_cap');
    expect(await w.store.find(USER, over.actionKey)).toBeNull();
  });

  it('the daily loss limit counts each order on its own: blocking refuses the action, advisory keeps a warning per order', async () => {
    const limits = new InMemoryDailyLossLimitStore();
    const now = new Date('2026-11-09T10:00:00.000Z');
    const w = world({ ordersPerAction: 10, dailyLoss: new DailyLossGuard({ store: limits, now: () => now }) });
    await approveBuilderFee(w);
    const { key, p } = await startSession(w);
    const at = { userId: USER, venueId: w.sim.venue.id, owner };
    // A limit of zero (TEST) stands reached with no loss at all.
    const set = (mode: 'blocking' | 'advisory') =>
      limits.update(at, () => ({ ...at, asset: 'USDC', active: { mode, limit: ZERO }, pending: null, createdAt: now, updatedAt: now }));
    await set('blocking');
    const blocked = together(2);
    expect(await refusal(w.door.prepare(p, { owner, signer: asAgent(key), intent: blocked }))).toBe('trade.daily_loss_limit_reached');
    expect(await w.store.find(USER, blocked.actionKey)).toBeNull();
    await set('advisory');
    const warned = together(2);
    const prepared = await w.door.prepare(p, { owner, signer: asAgent(key), intent: warned });
    expect(prepared.warnings).toMatchObject([{ code: 'trade.daily_loss_limit_reached' }]);
    expect((await limits.warned(at)).map((o) => o.venueClientOrderId).sort()).toEqual(
      warned.orders.map((o) => venueClientOrderId(w.sim.venue.id, o.clientOrderKey)).sort(),
    );
  });
});
