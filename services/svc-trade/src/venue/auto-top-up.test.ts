import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, afterEach } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { add, compare, formatAmount, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PreparedVenueAction, type VenueSignature, type VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryAutoTopUpStore } from './auto-top-up-store.js';
import { VenueAutoTopUp, autoTopUpChangeKey } from './auto-top-up.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { InMemoryServerAgentKeyStore, ServerAgentKeys } from './server-agent-keys.js';
import { UserVenueDoor } from './user-venue-door.js';
import { VenueBotRuntime } from './venue-bot-runtime.js';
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

  let clock: number;
  const newEngine = () => new VenueAutoTopUp({ door, store, keys, keySeed: SEED, freeze, now: () => new Date(clock) });

  beforeEach(async () => {
    clock = TEST_NOW_MS;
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
    expect(after.permission).toMatchObject({ approved: true, agentName: 'protections' });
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

  // Catches: turning top-ups off stops the key that also places the person's stops, or a stop's permission that was taken back goes on adding margin.
  it('signs with the permission of the stops: turned off it leaves that one alone, and taken back there it adds nothing more', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    const stops = new VenueBotRuntime({
      kind: 'protections',
      sharedWith: () => [engine],
      door,
      keys,
      keySeed: SEED,
      freeze,
      now: () => new Date(clock),
      seedUnsetError: () => new Error('TEST: no seed'),
    });
    const summary = () => stops.agentSummary({ principal: person, owner, activeUses: async () => 0 });
    await send(await stops.prepareAgentApproval({ principal: person, owner, frozenError: () => new Error('TEST: frozen') }));
    const terms = { owner, symbol: ETH, triggerLevel: formatAmount(level), amountEach: '10', cap: '30', capsAddUp: true };

    const on = await engine.set(person, terms);
    expect(on).toMatchObject({ next: null, permission: { approved: true, agentName: 'protections', cap: '30' }, setting: { on: true } });
    expect(await summary()).toMatchObject({ approved: true, otherUses: 1 });
    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 1 });

    expect(await engine.off(person, owner, ETH)).toMatchObject({ next: null, setting: { on: false } });
    expect(await summary()).toMatchObject({ approved: true, otherUses: 0 });
    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 0 });

    expect(await engine.set(person, terms)).toMatchObject({ next: null, setting: { on: true, added: '0' } });
    await stops.revokeAgent({ principal: person, owner });
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await view()).setting).toMatchObject({ on: false });
    expect((await position()).margin).toBe(add(start.margin, a('10')));
  });

  // Catches: a freeze that ends the old agent and leaves the shared one adding margin.
  it('a freeze ends it under the shared permission too', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    await engine.applySelfFreeze(person.userId);
    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await view()).permission).toMatchObject({ approved: false });
    expect((await position()).margin).toBe(start.margin);
  });

  // The invariant of a total that nobody types: it is never more than what the caps the person agreed to can add.
  it('adds no more than the caps the person agreed to, however often they are given', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '10', permissionCap: '10' });
    const cross = async () => {
      await marginTo(add(level, a('5')));
      await engine.tick();
      await marginTo(sub(level, a('1')));
      await engine.tick();
      await engine.tick();
    };
    await cross();
    await cross();
    expect((await position()).margin).toBe(add(start.margin, a('10')));

    let agreed = a('10');
    for (const cap of ['10', '25', '30']) {
      await engine.off(person, owner, ETH);
      const on = await engine.set(person, {
        owner,
        symbol: ETH,
        triggerLevel: formatAmount(level),
        amountEach: '10',
        cap,
        capsAddUp: true,
      });
      const had = a(on.permission!.used);
      expect(on.permission!.cap).toBe(formatAmount(add(had, a(cap))));
      agreed = add(agreed, a(cap));
      for (let i = 0; i < 5; i += 1) await cross();
      const v = await view();
      expect(compare(a(v.setting!.added), a(cap)) <= 0).toBe(true);
      expect(compare(a(v.permission!.used), agreed) <= 0).toBe(true);
      expect((await position()).margin).toBe(add(start.margin, a(v.permission!.used)));
    }
    // 10, then 10 of 10, 20 of 25 and 30 of 30.
    expect((await view()).permission!.used).toBe('70');
    await expect(
      engine.set(person, {
        owner,
        symbol: ETH,
        triggerLevel: formatAmount(level),
        amountEach: '10',
        cap: '10',
        permissionCap: '5',
        capsAddUp: true,
      }),
    ).rejects.toMatchObject({ code: 'trade.auto_top_up_field_invalid', field: 'Agent permission cap' });
  });

  // Catches: a top-up somebody set for one trade puts money into the next one they open in that market.
  it('ends with its trade: the next one in that market gets nothing, and one missing look ends nothing', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    const real = door.venue.bind(door);
    let shows = true;
    vi.spyOn(door, 'venue').mockImplementation(async () => {
      const v = await real();
      return new Proxy(v, {
        get(target, prop) {
          const value: unknown = Reflect.get(target, prop, target);
          if (prop === 'positions' && !shows) return async (who: never) => ({ ...(await target.positions(who)), value: [] });
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
    shows = false;
    await engine.tick();
    clock += 30_000;
    shows = true;
    await engine.tick();
    clock += 45_000;
    shows = false;
    await engine.tick();
    expect((await store.enabled()).length).toBe(1);
    clock += 60_000;
    await engine.tick();
    expect((await store.enabled()).length).toBe(0);
    shows = true;
    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await position()).margin).toBe(start.margin);
  });

  it('turned off, it stops signing and offers revoke; turned on again, it uses a new key, its cap counts afresh and its keys never repeat', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    // Approved under its old name, before top-ups shared the agent of the stops.
    const old = new ServerAgentKeys({ store: keys, keySeed: SEED, now: () => new Date(clock) });
    await send((await old.prepareApproval({ door, principal: person, kind: 'auto-top-up', owner })).answer);
    const initial = await engine.set(person, {
      owner,
      symbol: ETH,
      triggerLevel: formatAmount(level),
      amountEach: '10',
      cap: '10',
      permissionCap: '100',
    });
    expect(initial.permission).toMatchObject({ approved: true, agentName: 'auto-top-up' });
    expect(initial.next).toBeNull();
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

  // Catches: closing an isolated position and opening a new one (within TRADE_ENDED_MS or across an OOM restart)
  // keeping the old auto top-up enabled and adding margin to the new trade the person never turned it on for.
  it('turns off via fill history when a position is closed and reopened within 60s or across a restart, while keeping same-trade scaling on (project-state#5683)', async () => {
    await isolatedLong();
    const level = a('200');
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });

    // Control: partially reducing the same trade must NOT turn off auto top-up.
    clock += 5_000;
    vi.setSystemTime(clock);
    await ownerAct({
      kind: 'place_order',
      symbol: ETH,
      side: 'sell',
      type: 'market',
      amount: a('0.4'),
      price: a('2900'),
      timeInForce: 'IOC',
      reduceOnly: true,
      clientOrderKey: `order:${owner}:${id('partial-close')}`,
      builderFee: null,
    });
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await store.enabled()).length).toBe(1);

    // Close the remaining 0.6 ETH and immediately reopen a fresh 1 ETH long 5s later (well under TRADE_ENDED_MS = 60s).
    clock += 5_000;
    vi.setSystemTime(clock);
    await ownerAct({
      kind: 'place_order',
      symbol: ETH,
      side: 'sell',
      type: 'market',
      amount: a('0.6'),
      price: a('2900'),
      timeInForce: 'IOC',
      reduceOnly: true,
      clientOrderKey: `order:${owner}:${id('full-close')}`,
      builderFee: null,
    });
    clock += 5_000;
    vi.setSystemTime(clock);
    await ownerAct({
      kind: 'place_order',
      symbol: ETH,
      side: 'buy',
      type: 'market',
      amount: a('1'),
      price: a('3100'),
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${owner}:${id('reopen')}`,
      builderFee: null,
    });

    // Even after an OOM restart (fresh engine with empty in-memory `gone`), the new trade gets no top-up.
    engine = newEngine();
    const reopened = await position();
    await marginTo(sub(level, a('1')));
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect((await store.enabled()).length).toBe(0);
    expect((await position()).margin).toBe(reopened.margin);
  });

  // Catches: on a venue without marginChange (not_offered), an applied top-up whose reply was lost loops door.submit forever
  // on every tick after receiving already_submitted.
  it('stops re-submitting after already_submitted when marginChange is not_offered while keeping the cap reserved (project-state#5683)', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
    const lost = venueLosing(autoTopUpChangeKey(owner, ETH, 1), 'applied');
    lost.ctl.record = 'not_offered';

    await marginTo(sub(level, a('1')));
    // Tick 1: first submit lands at venue, reply lost -> timeout; marginChange is not_offered.
    expect(await engine.tick()).toEqual({ sent: 1 });
    expect(lost.ctl.sends).toBe(1);
    expect(store.rows[0]?.state).toBe('sending');

    // Tick 2: resends once -> venue answers already_submitted.
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(lost.ctl.sends).toBe(2);

    // Ticks 3-6 (including after an OOM restart): must NOT keep hammering submit with the spent nonce.
    for (let i = 0; i < 3; i += 1) expect(await engine.tick()).toEqual({ sent: 0 });
    engine = newEngine();
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(lost.ctl.sends).toBe(2);
    expect(store.rows[0]?.state).toBe('sending');
    expect((await position()).margin).toBe(add(start.margin, a('10')));
    expect((await view()).permission?.used).toBe('10');

    // On a venue where marginChange is readable later, the same engine settles it to added without restarting or re-submitting.
    lost.ctl.record = 'read';
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(lost.ctl.sends).toBe(2);
    expect(store.rows[0]?.state).toBe('added');
    lost.restore();
  });

  // Catches: failing fills read (unknown continuity) still claiming and sending a top-up when armed and below trigger,
  // or a stale position during scale-up falsely turning off auto top-up.
  it('fails closed when fills cannot be read, and keeps a live scaled-up position on even with a stale position size (project-state#5683)', async () => {
    await isolatedLong();
    const start = await position();
    const level = sub(start.withResult, a('20'));
    await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });

    // Scale up +1 ETH while returning a stale 1 ETH position snapshot: positionBefore=+1 -> must stay ON.
    clock += 5_000;
    vi.setSystemTime(clock);
    await ownerAct({
      kind: 'place_order',
      symbol: ETH,
      side: 'buy',
      type: 'market',
      amount: a('1'),
      price: a('3100'),
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${owner}:${id('scale-up')}`,
      builderFee: null,
    });
    const real = door.venue.bind(door);
    let failFills = false;
    let stalePos = true;
    const freshCalls: boolean[] = [];
    const spy = vi.spyOn(door, 'venue').mockImplementation(async () => {
      const v = await real();
      return new Proxy(v, {
        get(target, prop) {
          if (prop === 'fills') {
            return async (who: never, since: never, past?: boolean, opts?: { fresh?: boolean }) => {
              freshCalls.push(opts?.fresh === true);
              if (failFills) throw new Error('TEST: fills unavailable');
              return target.fills(who, since, past, opts);
            };
          }
          if (prop === 'positions' && stalePos)
            return async (who: never) => ({
              ...(await target.positions(who)),
              value: (await target.positions(who)).value.map((p) => (p.symbol === ETH ? { ...p, size: a('1') } : p)),
            });
          const value: unknown = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });

    // Drop below trigger (size is 2 ETH, so -350 mark drops withResult by 700, well below level) while fills read fails:
    // must NOT send until fills can be verified.
    failFills = true;
    const beforeDrop = await position();
    sim.setMark(ETH, sub(beforeDrop.markPrice, a('350')));
    expect(compare((await position()).withResult, level) < 0).toBe(true);
    expect(await engine.tick()).toEqual({ sent: 0 });
    expect(store.rows).toHaveLength(0);
    expect((await position()).margin).toBe(beforeDrop.margin);

    // Once fills recover, even while positions still reports the stale pre-scale-up size (1 ETH),
    // positionBefore=+1 proves it is the same live trade, so it stays ON and tops up once with a fresh fills read.
    failFills = false;
    expect(await engine.tick()).toEqual({ sent: 1 });
    expect((await store.enabled()).length).toBe(1);
    expect(freshCalls.at(-1)).toBe(true);
    expect(store.rows.map((r) => r.state)).toEqual(['added']);
    expect((await position()).margin).toBe(add(beforeDrop.margin, a('10')));
    spy.mockRestore();
  });

  // Catches: pending unsigned or signed-but-unsent top-ups bypassing continuity checks after a crash and close+reopen.
  it.each(['unsigned', 'signed'] as const)(
    'does not sign or resend a %s pending top-up into a reopened trade (project-state#5683)',
    async (mode) => {
      await isolatedLong();
      const start = await position();
      const level = sub(start.withResult, a('20'));
      await turnOn({ level, each: '10', cap: '50', permissionCap: '50' });
      await marginTo(sub(level, a('1')));

      if (mode === 'unsigned') {
        watched.downOnceAt('prepare');
        await engine.tick();
      } else {
        const lost = venueLosing(autoTopUpChangeKey(owner, ETH, 1), 'silent');
        await engine.tick();
        lost.restore();
      }
      expect(store.rows).toHaveLength(1);
      expect(store.rows[0]?.state).toBe('sending');

      // Close the trade and open a new isolated long before the next tick recovers the pending row.
      clock += 5_000;
      vi.setSystemTime(clock);
      await ownerAct({
        kind: 'place_order',
        symbol: ETH,
        side: 'sell',
        type: 'market',
        amount: a('1'),
        price: a('2500'),
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: `order:${owner}:${id('close-pending')}`,
        builderFee: null,
      });
      clock += 5_000;
      vi.setSystemTime(clock);
      await ownerAct({
        kind: 'place_order',
        symbol: ETH,
        side: 'buy',
        type: 'market',
        amount: a('1'),
        price: a('3100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:${id('reopen-pending')}`,
        builderFee: null,
      });

      const reopened = await position();
      engine = newEngine();
      expect(await engine.tick()).toEqual({ sent: 0 });
      expect((await store.enabled()).length).toBe(0);
      expect((await position()).margin).toBe(reopened.margin);
      if (mode === 'unsigned') {
        expect(store.rows[0]).toMatchObject({ state: 'refused', refusal: 'trade_ended' });
      } else {
        // Signed row stays reserved in sending so the permission cap is never exceeded, and is not resent.
        expect(store.rows[0]?.state).toBe('sending');
      }
    },
  );
});
