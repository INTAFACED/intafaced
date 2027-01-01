import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { InMemoryServerAgentKeyStore, SERVER_AGENT_RENEW_BEFORE_MS, SERVER_AGENT_TTL_MS } from './server-agent-keys.js';
import { SessionKeys } from './session-key.js';
import { UserVenueDoor } from './user-venue-door.js';
import { VenueBotRuntime } from './venue-bot-runtime.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

const NOW = Date.parse('2026-12-13T00:00:00.000Z');
const MINUTE = 60_000;
const USER = '11111111-1111-4111-8111-1111111111d1';
const a = parseAmount;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const keyOf = (tag: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST permission places ${tag}`)));
const wallet = keyOf('wallet');
const owner = wallet.address.toLowerCase();
const sidOf = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;
const at = (n: number) =>
  ({
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-3333333333d3',
    fam: sidOf(n),
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(NOW + 400 * 86_400_000),
  }) as Principal;
const [LAPTOP, TABLET, DESKTOP, PHONE] = [0, 1, 2, 3] as const;

async function signed(key: PrivateKeyAccount, prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: key.address.toLowerCase() };
}

function world() {
  let clock = new Date(NOW);
  const now = () => clock;
  const sim = new TestVenueSimulator({ clock: now, markets: TEST_VENUE_MARKETS });
  const store = new InMemoryPreparedActionStore();
  const signedIn = new Map<string, Date | null>();
  const door = new UserVenueDoor({
    connect: async () => sim,
    appEnv: 'test',
    store,
    stepUp: { require: async () => ({ stepUpEventId: 'step-up-test', consumedAt: null, replayed: false }) },
    builder: { address: keyOf('builder').address.toLowerCase(), feeBps: a('1') },
    slippageCapBps: null,
    closeSlippageBps: 1000,
    now,
    liveSignIns: async () => signedIn,
    wait: async (ms: number) => void (clock = new Date(clock.getTime() + ms)),
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
  });
  const sessions = new SessionKeys({ door, store, now, liveSignIns: async () => signedIn });
  const stops = new VenueBotRuntime({
    kind: 'protections',
    door,
    keys: new InMemoryServerAgentKeyStore(),
    keySeed: 'intafaced unit TEST permission places seed',
    freeze: new MemoryFreezeRead(),
    now,
    seedUnsetError: () => new Error('no seed'),
  });
  const account = { venueId: sim.venue.id, owner, subAccount: null };
  sim.deposit(account, 'USDC', a('100000'), 'test:permission-places');
  let n = 0;
  const send = async (who: Principal, step: { actionKey: string; prepared: PreparedVenueAction }, key = wallet) =>
    (await door.submit(who, step.actionKey, await signed(key, step.prepared))).outcome;
  const w = {
    sim,
    door,
    sessions,
    signedIn,
    send,
    clock: now,
    advance: (ms: number) => void (clock = new Date(clock.getTime() + ms)),
    async allow(device: number) {
      const key = keyOf(`device ${device} ${(n += 1)}`);
      signedIn.set(sidOf(device), now());
      expect(await send(at(device), await sessions.start(at(device), owner, key.address))).toMatchObject({ accepted: true });
      return key;
    },
    async order(device: number, key: PrivateKeyAccount) {
      const intent = {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: a('0.001'),
        price: a('1000'),
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: `order:${USER}:places:${(n += 1)}`,
        builderFee: null,
      } as const;
      const signer = { role: 'agent', address: key.address.toLowerCase() } as const;
      return send(at(device), await door.prepare(at(device), { owner, signer, intent }), key);
    },
    /** One the person gave to another program: nothing of ours may end it. */
    async other(name: string) {
      const intent = { kind: 'approve_agent', agentAddress: keyOf(name).address.toLowerCase(), agentName: name, validUntil: null } as const;
      const step = await sim.prepare(account, { role: 'owner', address: owner }, intent);
      expect(await sim.submit(step, await signed(wallet, step))).toMatchObject({ accepted: true });
    },
    agent: (device: number) => stops.agentSummary({ principal: at(device), owner, activeUses: async () => 0 }),
    ask: (device: number) => stops.prepareAgentApproval({ principal: at(device), owner, frozenError: () => new Error('frozen') }),
    revoke: (device: number) => stops.revokeAgent({ principal: at(device), owner }),
    holds: async (key: PrivateKeyAccount) => (await sim.agents(account)).value.some((x) => x.address === key.address.toLowerCase()),
    count: async () => (await sim.agents(account)).value.length,
    resting: async () => (await sim.openOrders(account)).value.length,
  };
  return w;
}
/** Three browsers hold every place. The laptop was allowed first, and everything is asked for on it. */
async function three() {
  const w = world();
  const keys: PrivateKeyAccount[] = [];
  for (const device of [LAPTOP, TABLET, DESKTOP]) {
    keys.push(await w.allow(device));
    w.advance(MINUTE);
  }
  w.advance(60 * MINUTE);
  const [laptop, tablet, desktop] = keys as [PrivateKeyAccount, PrivateKeyAccount, PrivateKeyAccount];
  return { w, laptop, tablet, desktop };
}

describe('the exchange takes three permissions, and three browsers hold them', () => {
  // Catches: a person who trades in three browsers presses Allow stops and reads that there is no place, with nothing to press.
  it('allowing stops takes the place of the browser used longest ago, in one signature, and says which before', async () => {
    const { w, laptop, tablet, desktop } = await three();
    expect(await w.order(TABLET, tablet)).toMatchObject({ accepted: true });
    const traded = w.clock();
    w.advance(MINUTE);
    // The laptop was used least of all, and it is the one that asks.
    const told = await w.agent(LAPTOP);
    expect(told).toMatchObject({ approved: false, placesFull: false, makesRoom: { replaces: { sessionId: `${sidOf(DESKTOP)}.1` } } });
    expect(told.makesRoom!.replaces!.lastUsedAt.getTime()).toBeLessThan(traded.getTime());

    expect(await w.send(at(LAPTOP), await w.ask(LAPTOP))).toMatchObject({ accepted: true });
    expect(await w.agent(LAPTOP)).toMatchObject({ approved: true, makesRoom: null, placesFull: false });
    expect([await w.holds(laptop), await w.holds(tablet), await w.holds(desktop)]).toEqual([true, true, false]);
    expect(await w.order(LAPTOP, laptop)).toMatchObject({ accepted: true });
  });

  it('what the browser that goes had waiting at the exchange stays there', async () => {
    const { w, tablet, desktop } = await three();
    expect(await w.order(DESKTOP, desktop)).toMatchObject({ accepted: true });
    w.advance(MINUTE);
    expect(await w.order(TABLET, tablet)).toMatchObject({ accepted: true });
    expect(await w.send(at(LAPTOP), await w.ask(LAPTOP))).toMatchObject({ accepted: true });
    expect(await w.holds(desktop)).toBe(false);
    expect(await w.resting()).toBe(2);
  });

  it('a browser that signed out goes first, however lately it traded', async () => {
    const { w, tablet } = await three();
    expect(await w.order(TABLET, tablet)).toMatchObject({ accepted: true });
    w.signedIn.delete(sidOf(TABLET));
    expect(await w.agent(LAPTOP)).toMatchObject({ makesRoom: { replaces: null }, placesFull: false });
    expect(await w.send(at(LAPTOP), await w.ask(LAPTOP))).toMatchObject({ accepted: true });
    expect(await w.holds(tablet)).toBe(false);
  });

  // Catches: the stops stand under a browser's name by then, so the next browser takes that place and a waiting stop loses the key that sets it.
  it('no browser ever takes the place of the stops, also when it gets its own back', async () => {
    const { w } = await three();
    await w.send(at(LAPTOP), await w.ask(LAPTOP));
    for (const device of [PHONE, TABLET, DESKTOP, LAPTOP, PHONE]) {
      w.advance(MINUTE);
      await w.allow(device);
      expect(await w.agent(device)).toMatchObject({ approved: true });
      expect(await w.count()).toBe(3);
    }
  });

  it('asked again after the other browser was used, it is another one that goes, and the first asking can’t be signed any more', async () => {
    const { w, laptop, tablet, desktop } = await three();
    const first = await w.ask(LAPTOP);
    expect(await w.agent(LAPTOP)).toMatchObject({ makesRoom: { replaces: { sessionId: `${sidOf(TABLET)}.1` } } });
    w.advance(MINUTE);
    expect(await w.order(TABLET, tablet)).toMatchObject({ accepted: true });
    const second = await w.ask(LAPTOP);
    expect(second.actionKey).not.toBe(first.actionKey);
    expect((await w.ask(LAPTOP)).actionKey).toBe(second.actionKey);
    expect(await w.send(at(LAPTOP), first)).toMatchObject({ accepted: false, refusal: { code: 'never_sent' } });
    expect(await w.count()).toBe(3);
    expect(await w.send(at(LAPTOP), second)).toMatchObject({ accepted: true });
    expect([await w.holds(laptop), await w.holds(tablet), await w.holds(desktop)]).toEqual([true, true, false]);
    // A press whose answer got lost is the same press.
    expect(await w.send(at(LAPTOP), second)).toMatchObject({ accepted: true });
    expect(await w.count()).toBe(3);
  });

  // Catches: another window asked for a browser's place before the stops took it, and signs afterwards.
  it('an approval that was made ready before the stops took that place is not sent', async () => {
    const { w } = await three();
    w.signedIn.set(sidOf(PHONE), w.clock());
    const key = keyOf('late phone');
    const late = await w.sessions.start(at(PHONE), owner, key.address);
    // The laptop goes for the phone, so the stops are asked for on another one and take the same place.
    expect(await w.send(at(DESKTOP), await w.ask(DESKTOP))).toMatchObject({ accepted: true });
    await expect(w.send(at(PHONE), late)).rejects.toMatchObject({ code: 'trade.venue_permission_places_full' });
    expect(await w.agent(DESKTOP)).toMatchObject({ approved: true });
    w.advance(MINUTE);
    const again = await w.allow(PHONE);
    expect(await w.holds(again)).toBe(true);
    expect(await w.agent(DESKTOP)).toMatchObject({ approved: true });
  });

  it('given anew before it ends it stays in its place, and taken back it frees it', async () => {
    const { w } = await three();
    await w.send(at(LAPTOP), await w.ask(LAPTOP));
    w.advance(SERVER_AGENT_TTL_MS - SERVER_AGENT_RENEW_BEFORE_MS + MINUTE);
    for (const device of [LAPTOP, TABLET]) await w.allow(device);
    const before = await w.agent(LAPTOP);
    expect(before).toMatchObject({ approved: true, needsRenewal: true });
    expect(await w.send(at(LAPTOP), await w.ask(LAPTOP))).toMatchObject({ accepted: true });
    const after = await w.agent(LAPTOP);
    expect(after).toMatchObject({ approved: true, needsRenewal: false });
    expect(after.agentAddress).not.toBe(before.agentAddress);
    expect(await w.count()).toBe(3);
    expect(await w.send(at(LAPTOP), (await w.revoke(LAPTOP)).revoke!)).toMatchObject({ accepted: true });
    expect(await w.count()).toBe(2);
  });

  it('where everything else belongs to another program nothing is ended, and that is said before anybody signs', async () => {
    const w = world();
    for (const name of ['grid', 'copier']) await w.other(name);
    const laptop = await w.allow(LAPTOP);
    expect(await w.agent(LAPTOP)).toMatchObject({ approved: false, makesRoom: null, placesFull: true });
    await expect(w.ask(LAPTOP)).rejects.toMatchObject({ code: 'trade.venue_permission_places_full', status: 409 });
    expect(await w.holds(laptop)).toBe(true);
    expect(await w.count()).toBe(3);
  });

  // Catches: the page that says "end one you no longer need" can end none of them.
  it('the program that holds a place is named, is ended by its person alone, and makes the place for the stops', async () => {
    const w = world();
    for (const name of ['grid', 'copier']) await w.other(name);
    await w.allow(LAPTOP);
    const copier = keyOf('copier').address.toLowerCase();
    const { others } = await w.sessions.status(at(LAPTOP), owner);
    expect(others.map((one) => one.name)).toEqual(['grid', 'copier']);
    expect(await w.send(at(LAPTOP), await w.sessions.endOther(at(LAPTOP), owner, copier))).toMatchObject({ accepted: true });
    expect(await w.holds(keyOf('copier'))).toBe(false);
    expect(await w.send(at(LAPTOP), await w.ask(LAPTOP))).toMatchObject({ accepted: true });
    // What is ours is no other program: it is ended only where what stands on it is looked at first.
    const { agentAddress } = await w.agent(LAPTOP);
    expect((await w.sessions.status(at(LAPTOP), owner)).others.map((one) => one.name)).toEqual(['grid']);
    await expect(w.sessions.endOther(at(LAPTOP), owner, agentAddress)).rejects.toMatchObject({ code: 'trade.venue_session_none' });
  });

  it('a browser that lost its place to the stops is no way into a fourth one', async () => {
    const w = world();
    await w.other('grid');
    await w.allow(LAPTOP);
    w.advance(MINUTE);
    await w.allow(TABLET);
    w.advance(MINUTE);
    await w.send(at(TABLET), await w.ask(TABLET));
    w.advance(MINUTE);
    // Left are the other program, the tablet and the stops. Only the tablet may go.
    await w.allow(LAPTOP);
    expect(await w.count()).toBe(3);
    expect(await w.agent(LAPTOP)).toMatchObject({ approved: true });
  });
});
