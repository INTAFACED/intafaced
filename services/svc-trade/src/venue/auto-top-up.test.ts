import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, afterEach } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { add, formatAmount, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import { type PreparedVenueAction } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryAutoTopUpStore } from './auto-top-up-store.js';
import { VenueAutoTopUp, autoTopUpChangeKey } from './auto-top-up.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { InMemoryServerAgentKeyStore } from './server-agent-keys.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';
import { watchedVenue } from './watched-venue.test-harness.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const ETH = 'ETH-PERP';
const BUILDER = '0x00000000000000000000000000000000000000b3';
const SEED = 'intafaced unit TEST auto top-up seed';

describe('venue auto top-up (J-derivatives-06 #4)', { timeout: 60_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let door: UserVenueDoor;
  let actions: InMemoryPreparedActionStore;
  let store: InMemoryAutoTopUpStore;
  let keys: InMemoryServerAgentKeyStore;
  let freeze: MemoryFreezeRead;
  let engine: VenueAutoTopUp;
  let n = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;

  let wallet: PrivateKeyAccount;
  let owner: string;
  let person: Principal;
  let connection: MemoryWalletConnectionGate;

  const newEngine = () => new VenueAutoTopUp({ door, store, keys, keySeed: SEED, freeze, now: () => new Date(TEST_NOW_MS) });

  beforeEach(async () => {
    sim.setMark(ETH, a('3000'));
    sim.setIndex(ETH, a('3000'));
    await seedTestVenue(sim);
    door = new UserVenueDoor({
      connect: watchedVenue(() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 })).connect,
      appEnv: 'test',
      store: (actions = new InMemoryPreparedActionStore()),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore([ETH])),
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      ordersPageMax: 100,
      walletConnection: (connection = new MemoryWalletConnectionGate()),
      now: () => new Date(TEST_NOW_MS),
    } as never);
    store = new InMemoryAutoTopUpStore();
    keys = new InMemoryServerAgentKeyStore();
    freeze = new MemoryFreezeRead();
    engine = newEngine();
    const tag = id('person');
    wallet = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet svc-trade auto top-up ${tag}`)));
    owner = wallet.address.toLowerCase();
    const userId = `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
    person = {
      sub: userId,
      userId,
      sid: '33333333-3333-4333-8333-3333333333d4',
      scopes: ['trade:read', 'trade:write'],
      tier: 'basic',
      mfa: false,
      expiresAt: new Date(TEST_NOW_MS + 600_000),
    } as Principal;
    connection.connect(userId, owner);
  });

  async function signed(prepared: { digest: string; typedData: unknown }) {
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return { digest: prepared.digest, signature, signedBy: owner };
  }
  async function send(prepared: { actionKey: string; prepared: PreparedVenueAction }) {
    return door.submit(person, prepared.actionKey, await signed(prepared.prepared));
  }
  async function ownerAct(intent: Parameters<UserVenueDoor['prepare']>[1]['intent'], actionKey?: string) {
    const answer = await send(await door.prepare(person, { owner, signer: { role: 'owner', address: owner }, intent, actionKey }));
    expect(answer.outcome).toMatchObject({ definite: true, accepted: true });
  }

  async function isolatedLong() {
    const account = await door.account(owner);
    sim.deposit(account, 'USDC', a('100000'), `chain:auto-top-up:${id('d')}`);
    await ownerAct({ kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' }, `leverage:${owner}:${id('lev')}`);
    await ownerAct({ kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') }, `builder-fee:${owner}:${id('fee')}`);
    await ownerAct({
      kind: 'place_order',
      symbol: ETH,
      side: 'buy',
      type: 'market',
      amount: a('1'),
      price: a('3100'),
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${owner}:${id('open')}`,
      builderFee: null,
    });
  }

  async function position() {
    const p = (await sim.positions(await door.account(owner))).value.find((x) => x.symbol === ETH)!;
    return { ...p, withResult: add(p.margin, p.unrealisedPnl) };
  }

  async function marginTo(target: Amount) {
    const p = await position();
    sim.setMark(ETH, sub(p.markPrice, sub(p.withResult, target)));
    expect((await position()).withResult).toBe(target);
  }

  async function turnOn(terms: { level: Amount; each: string; cap: string; permissionCap: string }) {
    const view = await engine.set(person, {
      owner,
      symbol: ETH,
      triggerLevel: formatAmount(terms.level),
      amountEach: terms.each,
      cap: terms.cap,
      permissionCap: terms.permissionCap,
    });
    expect(view.permission).toMatchObject({ approved: false, cap: terms.permissionCap, used: '0' });
    expect(view.next).not.toBeNull();
    const after = await engine.submitPermission(person, {
      owner,
      symbol: ETH,
      actionKey: view.next!.actionKey,
      signature: await signed(view.next!),
    });
    expect(after.permission).toMatchObject({ approved: true, agentName: 'auto-top-up' });
    expect(after.next).toBeNull();
    return after;
  }

  const view = () => engine.get(person, owner, ETH);

  it("stops at the agent permission's own cap, across a raised position cap", async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '100', permissionCap: '15' });

    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 1 });
    expect(await engine.tick()).toEqual({ sent: 0 });
    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await position()).margin).toBe(add(start.margin, a('10')));
    const v = await view();
    expect(v.setting).toMatchObject({ added: '10', room: '90', stopped: 'permission_cap' });
    expect(v.permission).toMatchObject({ cap: '15', used: '10', room: '5' });

    await expect(
      engine.set(person, { owner, symbol: ETH, triggerLevel: formatAmount(level), amountEach: '10', cap: '100', permissionCap: '50' }),
    ).rejects.toMatchObject({ code: 'trade.auto_top_up_field_invalid', field: 'Agent permission cap' });
  });

  it('replays a top-up after a crash once the venue applied it, with no second send', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    await marginTo(sub(level, a('1')));

    const submit = door.submit.bind(door);
    const lost = vi.spyOn(door, 'submit').mockImplementationOnce(async (...args) => {
      await submit(...args);
      throw new Error('TEST: the worker stopped after the venue answered');
    });
    await engine.tick();
    lost.mockRestore();
    expect(store.rows.map((r) => r.state)).toEqual(['sending']);
    expect((await position()).margin).toBe(add(start.margin, a('10')));

    engine = newEngine();
    await engine.tick();
    await engine.tick();
    expect(store.rows.map((r) => r.state)).toEqual(['added']);
    expect((await position()).margin).toBe(add(start.margin, a('10')));
  });

  it('two workers on the same crossing send one top-up', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    await marginTo(sub(level, a('1')));
    const [x, y] = await Promise.all([newEngine().tick(), newEngine().tick()]);
    expect(x.sent + y.sent).toBe(1);
    expect((await position()).margin).toBe(add(start.margin, a('10')));
  });

  it('sends nothing before the venue lists the agent permission, or while the account is frozen', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    const v = await engine.set(person, {
      owner,
      symbol: ETH,
      triggerLevel: formatAmount(level),
      amountEach: '10',
      cap: '50',
      permissionCap: '50',
    });
    expect(v.permission?.approved).toBe(false);
    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(store.rows).toHaveLength(0);

    await engine.submitPermission(person, { owner, symbol: ETH, actionKey: v.next!.actionKey, signature: await signed(v.next!) });
    freeze.frozenUsers.add(person.userId);
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(store.rows).toHaveLength(0);
    freeze.frozenUsers.delete(person.userId);
    expect(await engine.tick()).toEqual({ sent: 1 });
    expect((await position()).margin).toBe(add(start.margin, a('10')));
  });

  it('keeps a signed top-up with no definite venue outcome in sending on freeze or key stop so the permission cap is never exceeded', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '10', permissionCap: '10' });

    const origSubmit = door.submit.bind(door);
    let intercepted = false;
    const spy = vi.spyOn(door, 'submit').mockImplementation(async (principal, actionKey, sig, opts) => {
      if (!intercepted && actionKey === autoTopUpChangeKey(owner, ETH, 1)) {
        intercepted = true;
        await actions.signOnce(principal.userId, actionKey, sig, new Date(TEST_NOW_MS));
        const uncertain: Awaited<ReturnType<UserVenueDoor['submit']>> = {
          actionKey,
          replayed: false,
          outcome: { definite: false, reason: 'timeout' },
          readBack: null,
        };
        return uncertain;
      }
      return origSubmit(principal, actionKey, sig, opts);
    });

    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 1 });
    spy.mockRestore();
    expect(store.rows[0]?.state).toBe('sending');

    freeze.frozenUsers.add(person.userId);
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(store.rows[0]?.state).toBe('sending');

    await engine.applySelfFreeze(person.userId);
    expect(store.rows[0]?.state).toBe('sending');

    freeze.frozenUsers.delete(person.userId);
    const afterFreeze = await view();
    expect(afterFreeze.permission?.used).toBe('10');
    expect(afterFreeze.permission?.room).toBe('0');

    const reenabled = await engine.set(person, { owner, symbol: ETH, triggerLevel: formatAmount(level), amountEach: '10', cap: '10' });
    const secondNext = reenabled.next;
    if (!secondNext) throw new Error('expected approve_agent after freeze');
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(store.rows[0]?.state).toBe('sending');
    await engine.submitPermission(person, { owner, symbol: ETH, actionKey: secondNext.actionKey, signature: await signed(secondNext) });
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]?.state).toBe('sending');
    const finalView = await view();
    expect(finalView.permission?.used).toBe('10');
    expect(finalView.permission?.room).toBe('0');
  });
});
