import http from 'node:http';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { type Principal } from '@intafaced/auth';
import { StepUpCheckError, type AgentKeyRead, type StepUpCheck, type StepUpCheckRequest } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PreparedVenueAction, type UserVenue, type UserVenueAccount } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { AgentAccountError, AgentAccounts, parseAgentAccountValues, type AgentAccountView } from './agent-account.js';
import { InMemoryAgentAccountStore } from './agent-account-store.js';
import { InMemoryAgentConnectionStore } from './agent-connection-store.js';
import type { AgentKeyReader } from './agent-key-read-client.js';
import { AgentOrders, agentOrderKey, agentRevokeKey } from './agent-orders.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111e1';
const OTHER_USER = '11111111-1111-4111-8111-1111111111e2';
const SESSION = '33333333-3333-4333-8333-3333333333e3';
const person = {
  sub: USER,
  userId: USER,
  sid: SESSION,
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;
const assistant = (kid: string, userId = USER) => ({ ...person, userId, sub: userId, kid }) as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade agent orders')));
const owner = key.address.toLowerCase();
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

const VALUES = parseAgentAccountValues({
  TRADE_AGENT_ACCOUNT_CEILING: '500',
  TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
  TRADE_AGENT_KEY_SEED: 'intafaced unit TEST agent orders seed',
  TRADE_AGENT_MAX_ORDER_NOTIONAL: '1000',
  TRADE_AGENT_WORST_PRICE_BPS: '200',
  TRADE_AGENT_MARKETS: 'BTC-USDC,BTC-PERP',
  TRADE_AGENT_MAX_LEVERAGE: '5',
  TRADE_AGENT_MAX_DAILY_LOSS: '100',
});

let n = 0;
const uuid = (tail: string) => {
  n += 1;
  return `${tail.padEnd(8, '0').slice(0, 8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
};

async function refusedAs(promise: Promise<unknown>): Promise<AgentAccountError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AgentAccountError);
    return error as AgentAccountError;
  }
  throw new Error('expected an AgentAccountError');
}

function keyTable() {
  const keys = new Map<string, { userId: string; read: Extract<AgentKeyRead, { state: 'found' }> }>();
  let down = false;
  const reader: AgentKeyReader = {
    async read(userId, keyId) {
      if (down) return null;
      const k = keys.get(keyId);
      return k && k.userId === userId ? k.read : { state: 'none' };
    },
  };
  return {
    reader,
    add(keyId: string, userId: string, kind: 'agent' | 'personal', scopes: string[], revoked = false, expiresAt: string | null = null) {
      keys.set(keyId, { userId, read: { state: 'found', keyId, kind, scopes, revoked, expiresAt } });
    },
    setDown(v: boolean) {
      down = v;
    },
  };
}

describe("the assistant's trade path on its agent account (TEST venue)", () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  const main = (): UserVenueAccount => ({ venueId: sim.venue.id, owner, subAccount: null });

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
  });
  afterAll(
    async () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let accounts: AgentAccounts;
  let orders: AgentOrders;
  let door: UserVenueDoor;
  let actions: InMemoryPreparedActionStore;
  let accountStore: InMemoryAgentAccountStore;
  let connections: InMemoryAgentConnectionStore;
  let keys: ReturnType<typeof keyTable>;
  let stepUps: StepUpCheckRequest[];
  let freeze: MemoryFreezeRead;
  let submitFault: 'none' | 'lost_after_send' | 'lost_before_send' = 'none';

  function build(values = VALUES) {
    actions = new InMemoryPreparedActionStore();
    stepUps = [];
    const stepUp: StepUpCheck = {
      async require(req) {
        stepUps.push(req);
        if (!req.approvalId) throw new StepUpCheckError('confirm first', 'identity.step_up_required');
        return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
      },
    };
    door = new UserVenueDoor({
      connect: async () => {
        const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return new Proxy(venue, {
          get(target, prop, receiver) {
            if (prop === 'submit') {
              return async (...args: Parameters<UserVenue['submit']>) => {
                const fault = submitFault;
                submitFault = 'none';
                const lost = () =>
                  new VenueRefusalError({ venueId: target.venue.id, code: 'venue_down', detail: 'TEST: the answer was lost' });
                if (fault === 'lost_before_send') throw lost();
                const answer = await target.submit(...args);
                if (fault === 'lost_after_send') throw lost();
                return answer;
              };
            }
            const v = Reflect.get(target, prop, receiver);
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      },
      appEnv: 'test',
      store: actions,
      stepUp,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      now: () => new Date(TEST_NOW_MS),
    });
    accountStore = new InMemoryAgentAccountStore();
    connections = new InMemoryAgentConnectionStore();
    keys = keyTable();
    freeze = new MemoryFreezeRead();
    accounts = new AgentAccounts({ door, store: accountStore, stepUp, values, freeze, now: () => new Date(TEST_NOW_MS) });
    orders = new AgentOrders({
      door,
      accounts: accountStore,
      connections,
      keys: keys.reader,
      stepUp,
      values,
      freeze,
      now: () => new Date(TEST_NOW_MS),
    });
  }

  let topUps = 0;
  beforeEach(() => {
    build();
    submitFault = 'none';
    topUps += 1;
    sim.deposit(main(), 'USDC', a('1000'), `deposit:test:agent-orders:top-up:${topUps}`);
  });

  async function connected(values = VALUES) {
    if (values !== VALUES) build(values);
    let v: AgentAccountView = await accounts.create(person, {
      accountId: uuid('acc'),
      owner,
      asset: 'USDC',
      cap: '200',
      fund: '150',
      stepUpApprovalId: 'approval-1',
    });
    for (let i = 0; v.next && i < 5; i += 1) v = await accounts.submit(person, v.accountId, v.next.actionKey, await sign(v.next.prepared));
    expect(v.status).toBe('open');
    const keyId = uuid('beef');
    keys.add(keyId, USER, 'agent', ['trade:read', 'trade:write']);
    await orders.connect(person, v.accountId, { keyId, stepUpApprovalId: 'approval-2' });
    const sub: UserVenueAccount = { ...main(), subAccount: v.subAccount };
    return { account: v, keyId, sub };
  }

  const buy = (clientOrderId: string, amount: string, price = '60100') => ({
    clientOrderId,
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount,
    price,
    timeInForce: 'IOC',
  });

  describe('#12 revoke', () => {
    async function withResting() {
      const c = await connected();
      await orders.place(assistant(c.keyId), buy('held-1', '0.0005'));
      const resting = await orders.place(assistant(c.keyId), { ...buy('rest-1', '0.0002', '50000'), timeInForce: 'GTC' });
      expect((await sim.openOrders(c.sub)).value.map((o) => o.venueClientOrderId)).toEqual([resting.order?.venueClientOrderId]);
      return { ...c, resting };
    }

    // Catches: a revoke the wallet has not signed dropping out of every read once its connection ends, so a reload loses the only way to finish it; types miss it, the connection list is right to be empty.
    it('a revoke the wallet has not signed stays listed after the connection ends, until the venue takes it (#14870)', async () => {
      const { keyId, account } = await withResting();
      expect(await orders.revokesWaiting(person)).toEqual([]);
      const view = await orders.revoke(person, keyId);
      expect(await orders.connections(person)).toEqual([]);
      expect(await orders.revokesWaiting(person)).toEqual([{ keyId, accountId: account.accountId }]);
      const again = await orders.revoke(person, keyId);
      expect(again.next?.prepared.digest).toBe(view.next?.prepared.digest);
      await orders.revoke(person, keyId, { actionKey: again.next!.actionKey, signature: await sign(again.next!.prepared) });
      expect(await orders.revokesWaiting(person)).toEqual([]);
    });

    function keyMap(name: 'signers' | 'holdingMarks' | 'orderMarks'): Map<string, unknown> {
      const value: unknown = Reflect.get(orders, name);
      if (!(value instanceof Map)) throw new Error(`expected AgentOrders.${name} to be a Map`);
      return value;
    }

    it('agentKeyDropped is false if our signer copy stays in memory after revoke, and true only when memory and storage both drop it', async () => {
      const { keyId, account } = await withResting();
      const signers = keyMap('signers');
      const holdingMarks = keyMap('holdingMarks');
      const orderMarks = keyMap('orderMarks');
      expect(signers.has(account.agentAddress)).toBe(true);
      expect(holdingMarks.has(account.agentAddress)).toBe(true);
      expect(orderMarks.has(account.agentAddress)).toBe(true);

      const realDelete = signers.delete.bind(signers);
      signers.delete = () => false;
      const leaked = await orders.revoke(person, keyId);
      expect(signers.has(account.agentAddress)).toBe(true);
      expect(leaked.agentKeyDropped).toBe(false);

      signers.delete = realDelete;
      const dropped = await orders.revoke(person, keyId);
      expect(signers.has(account.agentAddress)).toBe(false);
      expect(holdingMarks.has(account.agentAddress)).toBe(false);
      expect(orderMarks.has(account.agentAddress)).toBe(false);
      expect(dropped.agentKeyDropped).toBe(true);
    });

    it('an in-flight order racing with revoke cannot sign once our agent key is dropped, even while the venue still trusts it', async () => {
      const { keyId, sub, account } = await withResting();
      const second = uuid('beef');
      keys.add(second, USER, 'agent', ['trade:read', 'trade:write']);
      await orders.connect(person, account.accountId, { keyId: second, stepUpApprovalId: 'ok' });

      const raceKey = agentOrderKey(second, 'race-after-revoke');
      let entered!: () => void;
      const atPrepare = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let resume!: () => void;
      const proceed = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const realInsertOnce = actions.insertOnce.bind(actions);
      actions.insertOnce = async (userId, businessKey, prepared, at) => {
        const stored = await realInsertOnce(userId, businessKey, prepared, at);
        if (businessKey === raceKey) {
          entered();
          await proceed;
        }
        return stored;
      };

      const racing = orders.place(assistant(second), { ...buy('race-after-revoke', '0.0002', '50000'), timeInForce: 'GTC' });
      await atPrepare;
      const view = await orders.revoke(person, keyId);
      expect(view.agentKeyDropped).toBe(true);
      expect(view.agent).toEqual({ address: account.agentAddress, onVenue: true });
      resume();

      const err = await refusedAs(racing);
      expect([err.code, err.status]).toEqual(['agents.agent_revoked', 409]);
      expect((await door.stored(person, raceKey))?.signature ?? null).toBeNull();
      expect((await sim.openOrders(sub)).value).toEqual([]);
      expect(keyMap('signers').has(account.agentAddress)).toBe(false);
    });
  });

  describe("J-wallet-13 the owner's own freeze", () => {
    const other = { ...person, userId: OTHER_USER, sub: OTHER_USER } as Principal;

    async function openFor(p: Principal) {
      let v = await accounts.create(p, { accountId: uuid('acc'), owner, asset: 'USDC', cap: '200', fund: '50', stepUpApprovalId: 'ok' });
      for (let i = 0; v.next && i < 5; i += 1) v = await accounts.submit(p, v.accountId, v.next.actionKey, await sign(v.next.prepared));
      expect(v.status).toBe('open');
      return v;
    }

    it('#1 the event revokes every connection and agent key of that person at once, none of another, and twice is one revoke', async () => {
      const c = await connected();
      await orders.place(assistant(c.keyId), { ...buy('rest-f', '0.0002', '50000'), timeInForce: 'GTC' });
      expect((await sim.openOrders(c.sub)).value).toHaveLength(1);
      const idle = await openFor(person);
      const theirs = await openFor(other);
      const theirKey = uuid('beef');
      keys.add(theirKey, OTHER_USER, 'agent', ['trade:read', 'trade:write']);
      await orders.connect(other, theirs.accountId, { keyId: theirKey, stepUpApprovalId: 'ok' });

      freeze.frozenUsers.add(USER);
      expect(await orders.applySelfFreeze(USER)).toEqual({ connections: 1, accounts: 2 });
      expect(await orders.connections(person)).toEqual([]);
      expect((await sim.openOrders(c.sub)).value).toEqual([]);
      const dropped = await door.stored(person, agentRevokeKey(c.account.accountId));
      expect(dropped?.prepared.intent).toEqual({ kind: 'revoke_agent', agentAddress: c.account.agentAddress });
      expect((await door.stored(person, agentRevokeKey(idle.accountId)))?.prepared.intent).toEqual({
        kind: 'revoke_agent',
        agentAddress: idle.agentAddress,
      });
      expect(await orders.connections(other)).toHaveLength(1);
      expect(await door.stored(other, agentRevokeKey(theirs.accountId))).toBeNull();

      const cancels = await actions.listByPrefix(USER, `agent:revoke:${c.keyId}:`);
      expect(cancels).toHaveLength(1);
      expect(await orders.applySelfFreeze(USER)).toEqual({ connections: 0, accounts: 2 });
      expect((await door.stored(person, agentRevokeKey(c.account.accountId)))?.prepared.digest).toBe(dropped?.prepared.digest);
      expect(await actions.listByPrefix(USER, `agent:revoke:${c.keyId}:`)).toEqual(cancels);

      freeze.frozenUsers.delete(USER);
      const k2 = uuid('beef');
      keys.add(k2, USER, 'agent', ['trade:read', 'trade:write']);
      expect((await refusedAs(orders.connect(person, c.account.accountId, { keyId: k2, stepUpApprovalId: 'ok' }))).code).toBe(
        'agents.agent_revoked',
      );
      const copy = await refusedAs(
        orders.placeOnAccount(person, idle.accountId, `copy:${uuid('c0')}`, {
          symbol: 'BTC-USDC',
          side: 'buy',
          amount: a('0.0001'),
          price: a('60100'),
          timeInForce: 'IOC',
        }),
      );
      expect(copy.code).toBe('agents.agent_revoked');
      expect(await orders.connections(person)).toEqual([]);
    });

    it('#2 while frozen, every agent permission change is refused with the freeze reason; funds stay put', async () => {
      const c = await connected();
      const second = await openFor(person);
      freeze.frozenUsers.add(USER);
      const k2 = uuid('beef');
      keys.add(k2, USER, 'agent', ['trade:read', 'trade:write']);
      const refusals = {
        create: await refusedAs(
          accounts.create(person, { accountId: uuid('acc'), owner, asset: 'USDC', cap: '100', fund: '10', stepUpApprovalId: 'ok' }),
        ),
        fund: await refusedAs(accounts.fund(person, second.accountId, { moveId: uuid('a0'), amount: '5' })),
        cap: await refusedAs(accounts.setCap(person, second.accountId, { cap: '150' })),
        limits: await refusedAs(accounts.setLimits(person, second.accountId, { maxOrderNotional: '10' })),
        connect: await refusedAs(orders.connect(person, second.accountId, { keyId: k2, stepUpApprovalId: 'ok' })),
        order: await refusedAs(orders.place(assistant(c.keyId), buy('frozen-1', '0.0001'))),
      };
      for (const [door_, e] of Object.entries(refusals)) {
        expect([e.code, e.status], door_).toEqual(['trade.account_frozen_self', 423]);
        expect(e.message, door_).toMatch(/you froze this account/);
        expect(e.message, door_).toMatch(/Your funds stay in your own wallet and venue account/);
      }
      const out = await accounts.withdraw(person, second.accountId, { moveId: uuid('b0'), amount: '1' });
      expect(out.moves.some((m) => m.direction === 'out_of_sub_account')).toBe(true);
      expect(await accounts.list(person)).toHaveLength(2);
      expect(await orders.connections(person)).toHaveLength(1);
    });

    it('#2 a freeze that cannot be read refuses each door (fail closed), and so does a deployment with no freeze read', async () => {
      const v = await openFor(person);
      freeze.down = true;
      const k = uuid('beef');
      keys.add(k, USER, 'agent', ['trade:read', 'trade:write']);
      for (const e of [
        await refusedAs(accounts.setCap(person, v.accountId, { cap: '150' })),
        await refusedAs(accounts.fund(person, v.accountId, { moveId: uuid('d0'), amount: '5' })),
        await refusedAs(orders.connect(person, v.accountId, { keyId: k, stepUpApprovalId: 'ok' })),
      ])
        expect([e.code, e.status]).toEqual(['trade.freeze_unavailable', 503]);
      const unwired = new AgentAccounts({
        door,
        store: accountStore,
        stepUp: { require: async () => ({}) as never },
        values: VALUES,
        freeze: null,
        now: () => new Date(TEST_NOW_MS),
      });
      const e = await refusedAs(unwired.setCap(person, v.accountId, { cap: '150' }));
      expect([e.code, e.status]).toEqual(['trade.freeze_unavailable', 503]);
      expect((await accountStore.find(USER, v.accountId))?.cap).toEqual(a('200'));
    });
  });

  // Catches: the assistant's daily loss limit trapping a person in a losing position by refusing the order that closes it.
  it('#16480: at the daily loss limit an opening order is refused, and one that only closes fills', async () => {
    const { account, keyId, sub } = await connected();
    const me = assistant(keyId);
    const approval = {
      owner,
      subAccount: sub.subAccount,
      signer: { role: 'owner' as const, address: owner },
      intent: { kind: 'approve_builder_fee' as const, builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') },
      actionKey: `approve:${account.accountId}:builder`,
    };
    const { prepared } = await door.prepare(person, approval);
    await door.submit(person, approval.actionKey, await sign(prepared));
    const perp = (clientOrderId: string, more: Record<string, unknown>) => ({
      clientOrderId,
      symbol: 'BTC-PERP',
      type: 'market',
      amount: '0.0008',
      timeInForce: 'IOC',
      ...more,
    });
    const open = (id: string, leverage = '2') => perp(id, { side: 'buy', price: '60100', leverage });
    const close = (id: string, amount = '0.0008') => perp(id, { side: 'sell', price: '59900', reduceOnly: true, amount });
    await orders.place(me, open('open-1'));
    await orders.place(me, buy('spot-1', '0.0005'));
    await accounts.setLimits(person, account.accountId, { maxDailyLoss: '0.0001', maxOrderNotional: '50', maxLeverage: '2' });

    const refusals = {
      long: await refusedAs(orders.place(me, open('open-2'))),
      short: await refusedAs(orders.place(me, perp('open-3', { side: 'sell', price: '59900', leverage: '2' }))),
      spotBuy: await refusedAs(orders.place(me, buy('spot-2', '0.0002'))),
      copyBuy: await refusedAs(
        orders.placeOnAccount(person, account.accountId, `copy:${uuid('c0')}`, {
          symbol: 'BTC-USDC',
          side: 'buy',
          amount: a('0.0002'),
          price: a('60100'),
          timeInForce: 'IOC',
        }),
      ),
    };
    for (const [door_, e] of Object.entries(refusals)) {
      expect([e.code, e.status], door_).toEqual(['agents.daily_loss_cap_reached', 422]);
      expect(e.message, door_).toMatch(/your daily-loss cap for this assistant is 0\.0001/);
    }
    expect((await refusedAs(orders.place(me, close('close-big', '0.001')))).code).toBe('agents.order_size_cap_exceeded');
    expect((await refusedAs(orders.place(me, open('open-4', '3')))).code).toBe('agents.leverage_cap_exceeded');

    const closed = await orders.place(me, close('close-1'));
    expect([closed.state, closed.order?.filled]).toEqual(['accepted', a('0.0008')]);
    expect((await sim.positions(sub)).value).toEqual([]);

    const sold = await orders.place(me, { ...buy('spot-3', '0.0002', '59900'), side: 'sell' });
    expect([sold.state, sold.order?.filled]).toEqual(['accepted', a('0.0002')]);
    const copySold = await orders.placeOnAccount(person, account.accountId, `copy.flatten:${uuid('c0')}`, {
      symbol: 'BTC-USDC',
      side: 'sell',
      amount: a('0.0002'),
      price: a('59900'),
      timeInForce: 'IOC',
    });
    expect([copySold.state, copySold.order?.filled]).toEqual(['accepted', a('0.0002')]);
  });

  it('#9: confined() is true for an API key ever connected to an agent account of its own person, and stays true after the connection ends', async () => {
    const { keyId } = await connected();
    expect(await orders.confined(assistant(keyId))).toBe(true);
    expect(await orders.confined(assistant(keyId, OTHER_USER))).toBe(false);
    expect(await orders.confined(assistant(uuid('beef')))).toBe(false);
    expect(await orders.confined(person)).toBe(false);

    await orders.revoke(person, keyId);
    expect(await orders.confined(assistant(keyId))).toBe(true);
    expect((await refusedAs(orders.place(assistant(keyId), buy('after-end-1', '0.0001')))).code).toBe('agents.key_not_connected');

    const { keyId: frozenKeyId } = await connected();
    await orders.applySelfFreeze(USER);
    expect(await orders.confined(assistant(frozenKeyId))).toBe(true);
  });

  it('#12651: after a restart, a stored signed order with no definite answer still counts against the cap', async () => {
    const { keyId, sub } = await connected();
    sim.deposit(sub, 'USDC', a('200'), 'deposit:test:agent-orders:12651');
    const stepUp: StepUpCheck = {
      async require() {
        return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
      },
    };
    const order1 = buy('cap-restart-1', '0.0025', '60100');
    const order2 = buy('cap-restart-2', '0.0025', '60100');

    submitFault = 'lost_before_send';
    await expect(orders.place(assistant(keyId), order1)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    const stored1 = await door.stored(person, agentOrderKey(keyId, 'cap-restart-1'));
    expect(stored1?.signature).not.toBeNull();
    expect(stored1?.lastOutcome).toBeNull();

    const beforeRestart = await refusedAs(orders.place(assistant(keyId), buy('cap-restart-ctrl', '0.0025', '60100')));
    expect([beforeRestart.code, beforeRestart.status]).toEqual(['agents.order_cap_exceeded', 422]);
    expect((await door.stored(person, agentOrderKey(keyId, 'cap-restart-ctrl')))?.signature).toBeNull();

    const restarted = new AgentOrders({
      door,
      accounts: accountStore,
      connections,
      keys: keys.reader,
      stepUp,
      values: VALUES,
      freeze,
      now: () => new Date(TEST_NOW_MS),
    });

    const afterRestart = await refusedAs(restarted.place(assistant(keyId), order2));
    expect([afterRestart.code, afterRestart.status]).toEqual(['agents.order_cap_exceeded', 422]);
    expect((await door.stored(person, agentOrderKey(keyId, 'cap-restart-2')))?.signature).toBeNull();

    const retried = await restarted.place(assistant(keyId), order1);
    expect(retried.state).toBe('accepted');
    expect(retried.replayed).toBe(true);
    expect((await door.stored(person, agentOrderKey(keyId, 'cap-restart-1')))?.lastOutcome).toMatchObject({
      definite: true,
      accepted: true,
    });
    expect((await restarted.place(assistant(keyId), buy('cap-restart-fit', '0.0006', '60100'))).state).toBe('accepted');
    const over = await refusedAs(restarted.place(assistant(keyId), buy('cap-restart-over', '0.0005', '60100')));
    expect([over.code, over.status]).toEqual(['agents.order_cap_exceeded', 422]);
  });

  it('#12651: after a restart, an order with a definite:false outcome also counts against the cap until settled', async () => {
    const { keyId, sub } = await connected();
    sim.deposit(sub, 'USDC', a('200'), 'deposit:test:agent-orders:12651-timeout');
    const stepUp: StepUpCheck = {
      async require() {
        return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
      },
    };
    const order1 = buy('cap-timeout-1', '0.0025', '60100');
    submitFault = 'lost_before_send';
    await expect(orders.place(assistant(keyId), order1)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    await actions.recordOutcome(USER, agentOrderKey(keyId, 'cap-timeout-1'), { definite: false, reason: 'timeout' });

    const restarted = new AgentOrders({
      door,
      accounts: accountStore,
      connections,
      keys: keys.reader,
      stepUp,
      values: VALUES,
      freeze,
      now: () => new Date(TEST_NOW_MS),
    });
    const refused = await refusedAs(restarted.place(assistant(keyId), buy('cap-timeout-2', '0.0025', '60100')));
    expect([refused.code, refused.status]).toEqual(['agents.order_cap_exceeded', 422]);
  });
});
