import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, afterEach } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { add, formatAmount, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PreparedVenueAction, type VenueSignature, type VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryAutoTopUpStore } from './auto-top-up-store.js';
import { AutoTopUpError, VenueAutoTopUp, autoTopUpChangeKey } from './auto-top-up.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { InMemoryServerAgentKeyStore } from './server-agent-keys.js';
import { UserVenueDoor, UserVenueDoorError } from './user-venue-door.js';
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
  let watched: ReturnType<typeof watchedVenue>;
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
      connect: (watched = watchedVenue(() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }))).connect,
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

  function venueLosing(changeKey: string, mode: 'applied' | 'silent') {
    const real = door.venue.bind(door);
    const ctl: { mode: 'applied' | 'silent' | 'answers'; record: 'read' | 'venue_down' | 'not_offered'; sends: number } = {
      mode,
      record: 'read',
      sends: 0,
    };
    const spy = vi.spyOn(door, 'venue').mockImplementation(async () => {
      const v = await real();
      const submit = async (prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome> => {
        if (prepared.intent.kind !== 'update_isolated_margin' || prepared.intent.changeKey !== changeKey || ctl.mode === 'answers') {
          return v.submit(prepared, signature);
        }
        ctl.sends += 1;
        if (ctl.mode === 'silent') return { definite: false, reason: 'timeout' };
        await v.submit(prepared, signature);
        return ctl.sends === 1 ? { definite: false, reason: 'timeout' } : { definite: false, reason: 'already_submitted' };
      };
      const recordRefused = async () => {
        throw new VenueRefusalError({
          venueId: v.venue.id,
          code: ctl.record as 'venue_down' | 'not_offered',
          detail: 'TEST: the record is not read',
        });
      };
      return new Proxy(v, {
        get(target, prop) {
          if (prop === 'submit') return submit;
          if (prop === 'marginChange' && ctl.record !== 'read') return recordRefused;
          const value: unknown = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
    return { ctl, restore: () => spy.mockRestore() };
  }

  it('turned on and waiting for its permission, it still reads while the wallet connection has expired; turning it on again asks for the connection (#12887)', async () => {
    await isolatedLong();
    const level = sub((await position()).withResult, a('10'));
    const terms = { owner, symbol: ETH, triggerLevel: formatAmount(level), amountEach: '10', cap: '50', permissionCap: '50' };
    const on = await engine.set(person, terms);
    expect(on.next).not.toBeNull();
    connection.expired.add(`${person.userId}:${owner}`);
    const read = await view();
    expect([read.setting?.on, read.permission?.approved, read.next]).toEqual([true, false, null]);
    const refusal = await engine.set(person, terms).then(
      () => null,
      (err: unknown) => err,
    );
    expect(refusal).toBeInstanceOf(UserVenueDoorError);
    expect((refusal as UserVenueDoorError).code).toBe('trade.wallet_connection_expired');
    connection.connect(person.userId, owner);
    expect((await view()).next?.actionKey).toBe(on.next?.actionKey);
  });

  it('adds the set amount once each time margin falls to the level, and stops at its own cap', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '25', permissionCap: '100' });

    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await position()).margin).toBe(start.margin);

    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 1 });
    expect((await position()).margin).toBe(add(start.margin, a('10')));
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await position()).margin).toBe(add(start.margin, a('10')));

    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 1 });
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await position()).margin).toBe(add(start.margin, a('20')));

    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await position()).margin).toBe(add(start.margin, a('20')));

    const v = await view();
    expect(v.setting).toMatchObject({ on: true, added: '20', room: '5', stopped: 'cap' });
    expect(v.permission).toMatchObject({ cap: '100', used: '20', room: '80' });
    expect(v.topUps.map((t) => [t.sequence, t.changeKey, t.amount, t.state])).toEqual([
      [1, `margin:${owner}:eth-perp:auto:1`, '10', 'added'],
      [2, `margin:${owner}:eth-perp:auto:2`, '10', 'added'],
    ]);
    const agent = engine.agentKey(person.userId, owner).address.toLowerCase();
    for (const sequence of [1, 2]) {
      const stored = await actions.find(person.userId, autoTopUpChangeKey(owner, ETH, sequence));
      expect(stored?.prepared.signer).toEqual({ role: 'agent', address: agent });
      expect(stored?.prepared.intent).toMatchObject({ kind: 'update_isolated_margin', direction: 'add', amount: a('10') });
      expect(stored?.lastOutcome).toMatchObject({ definite: true, accepted: true });
    }
  });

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

  it('replays a top-up after a crash before it was sent, with no second send', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    await marginTo(sub(level, a('1')));

    const prepare = vi.spyOn(door, 'prepare').mockRejectedValueOnce(new Error('TEST: the worker stopped here'));
    expect(await engine.tick()).toEqual({ sent: 0 });
    prepare.mockRestore();
    expect(store.rows.map((r) => [r.sequence, r.state])).toEqual([[1, 'sending']]);
    expect((await position()).margin).toBe(start.margin);

    engine = newEngine();
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(store.rows.map((r) => [r.sequence, r.changeKey, r.state])).toEqual([[1, `margin:${owner}:eth-perp:auto:1`, 'added']]);
    expect((await position()).margin).toBe(add(start.margin, a('10')));
    for (let i = 0; i < 3; i += 1) await engine.tick();
    expect((await position()).margin).toBe(add(start.margin, a('10')));
    expect(store.rows).toHaveLength(1);
  });

  // Catches: a top-up written off as refused because the venue could not be asked for a moment; the level stays crossed, so no other is sent and the position runs on towards its liquidation. "venue_down" and a real refusal are one error class, so types pass.
  it.each(['prepare', 'submit'] as const)(
    'a top-up that finds the venue out of reach at its %s is added once on the next pass',
    async (step) => {
      await isolatedLong();
      const start = await position();
      const level = sub(start.withResult, a('20'));
      await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
      await marginTo(sub(level, a('1')));
      watched.downOnceAt(step);
      await engine.tick();
      expect(watched.asked.at(-1)).toEqual({ step, lane: 'order' });
      expect(store.rows.map((r) => [r.sequence, r.state, r.refusal])).toEqual([[1, 'sending', null]]);
      expect((await position()).margin).toBe(start.margin);
      for (let i = 0; i < 3; i += 1) await engine.tick();
      expect(store.rows.map((r) => [r.sequence, r.state])).toEqual([[1, 'added']]);
      expect((await position()).margin).toBe(add(start.margin, a('10')));
    },
  );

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

  it("settles a top-up whose answer was lost from the venue's record of the change, and the next crossing adds once", async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    const lost = venueLosing(autoTopUpChangeKey(owner, ETH, 1), 'applied');

    await marginTo(sub(level, a('1')));
    await engine.tick();
    expect((await position()).margin).toBe(add(start.margin, a('10')));
    expect(store.rows.map((r) => [r.sequence, r.state])).toEqual([[1, 'added']]);

    await marginTo(add(level, a('5')));
    await engine.tick();
    await engine.tick();
    await marginTo(sub(level, a('1')));
    await engine.tick();
    await engine.tick();
    lost.restore();
    expect(store.rows.map((r) => [r.sequence, r.state])).toEqual([
      [1, 'added'],
      [2, 'added'],
    ]);
    expect((await position()).margin).toBe(add(start.margin, a('20')));
    expect((await view()).setting).toMatchObject({ added: '20', stopped: null });
  });

  it('settles a lost top-up the venue applied after the agent key was renewed, and the next crossing adds once with the new key', async () => {
    let skew = 0;
    engine = new VenueAutoTopUp({ door, store, keys, keySeed: SEED, freeze, now: () => new Date(TEST_NOW_MS + skew) });
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    const first = await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    const lost = venueLosing(autoTopUpChangeKey(owner, ETH, 1), 'applied');

    lost.ctl.record = 'venue_down';
    await marginTo(sub(level, a('1')));
    await engine.tick();
    lost.ctl.record = 'read';
    expect(store.rows.map((r) => r.state)).toEqual(['sending']);
    expect((await position()).margin).toBe(add(start.margin, a('10')));

    skew = 77 * 24 * 60 * 60 * 1000;
    const due = await view();
    expect(due.permission?.needsRenewal).toBe(true);
    expect(due.next?.step).toBe('approve_agent');
    const renewed = await engine.submitPermission(person, {
      owner,
      symbol: ETH,
      actionKey: due.next!.actionKey,
      signature: await signed(due.next!),
    });
    expect(renewed.permission).toMatchObject({ approved: true });
    expect(renewed.permission!.agentAddress).not.toBe(first.permission!.agentAddress);

    await marginTo(add(level, a('5')));
    await engine.tick();
    await engine.tick();
    await marginTo(sub(level, a('1')));
    await engine.tick();
    await engine.tick();
    lost.restore();
    expect(store.rows.map((r) => [r.sequence, r.state])).toEqual([
      [1, 'added'],
      [2, 'added'],
    ]);
    expect((await position()).margin).toBe(add(start.margin, a('20')));
    const second = await actions.find(person.userId, autoTopUpChangeKey(owner, ETH, 2));
    expect(second?.prepared.signer).toEqual({ role: 'agent', address: renewed.permission!.agentAddress });
  });

  it('a top-up the venue never answers and holds no record of says auto top-up is not working, until it settles', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    const silent = venueLosing(autoTopUpChangeKey(owner, ETH, 1), 'silent');
    await marginTo(sub(level, a('1')));
    await engine.tick();
    await engine.tick();
    expect(store.rows.map((r) => r.state)).toEqual(['sending']);
    expect((await position()).margin).toBe(start.margin);
    expect((await view()).setting).toMatchObject({ on: true, stopped: 'unsettled' });

    silent.restore();
    await engine.tick();
    expect(store.rows.map((r) => r.state)).toEqual(['added']);
    expect((await position()).margin).toBe(add(start.margin, a('10')));
    expect((await view()).setting).toMatchObject({ stopped: null });
  });

  it('on a venue that keeps no record of the change, a lost top-up is still sent again and settles from its answer', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    const venue = venueLosing(autoTopUpChangeKey(owner, ETH, 1), 'silent');
    venue.ctl.record = 'not_offered';
    await marginTo(sub(level, a('1')));
    await engine.tick();
    await engine.tick();
    expect(store.rows.map((r) => r.state)).toEqual(['sending']);
    expect((await view()).setting).toMatchObject({ stopped: 'unsettled' });

    venue.ctl.mode = 'answers';
    await engine.tick();
    venue.restore();
    expect(store.rows.map((r) => r.state)).toEqual(['added']);
    expect((await position()).margin).toBe(add(start.margin, a('10')));
    expect((await view()).setting).toMatchObject({ stopped: null });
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

  it('refuses a setting in words before anything is stored', async () => {
    await isolatedLong();
    const terms = { owner, symbol: ETH, triggerLevel: '100', amountEach: '10', cap: '5', permissionCap: '50' };
    await expect(engine.set(person, terms)).rejects.toMatchObject({ code: 'trade.auto_top_up_field_invalid', field: 'Cap' });
    await expect(engine.set(person, { ...terms, cap: '50', amountEach: '0' })).rejects.toMatchObject({
      field: 'Amount each top-up',
    });
    await expect(engine.set(person, { ...terms, cap: '50', triggerLevel: '' })).rejects.toBeInstanceOf(AutoTopUpError);
    await expect(engine.set(person, { ...terms, cap: '50', permissionCap: null })).rejects.toMatchObject({
      field: 'Agent permission cap',
    });
    expect(store.settings.size).toBe(0);
    expect(store.permissions.size).toBe(0);
  });

  it('turned off, it stops signing and offers revoke; turned on again, it uses a new key, its cap counts afresh and its keys never repeat', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    const initial = await turnOn({ level, each: '10', cap: '10', permissionCap: '100' });
    const firstAgent = initial.permission!.agentAddress;
    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 1 });
    await engine.tick();
    const turnedOff = await engine.off(person, owner, ETH);
    expect(turnedOff.next?.step).toBe('revoke_agent');
    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 0 });
    const on = await engine.set(person, { owner, symbol: ETH, triggerLevel: formatAmount(level), amountEach: '10', cap: '10' });
    expect(on.setting).toMatchObject({ on: true, added: '0', room: '10' });
    expect(on.permission!.agentAddress).not.toBe(firstAgent);
    expect(on.permission!.approved).toBe(false);
    expect(on.next?.step).toBe('approve_agent');
    expect(await engine.tick()).toEqual({ sent: 0 });
    await engine.submitPermission(person, { owner, symbol: ETH, actionKey: on.next!.actionKey, signature: await signed(on.next!) });
    expect(await engine.tick()).toEqual({ sent: 1 });
    expect(store.rows.map((r) => r.changeKey)).toEqual([`margin:${owner}:eth-perp:auto:1`, `margin:${owner}:eth-perp:auto:2`]);
    expect((await position()).margin).toBe(add(start.margin, a('20')));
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
