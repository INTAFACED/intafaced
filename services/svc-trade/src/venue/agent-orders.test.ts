import http from 'node:http';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { type Principal } from '@intafaced/auth';
import { StepUpCheckError, type AgentKeyRead, type StepUpCheck, type StepUpCheckRequest } from '@intafaced/contracts';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PreparedVenueAction, type UserVenue, type UserVenueAccount } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { AgentAccountError, AgentAccounts, parseAgentAccountValues, type AgentAccountView } from './agent-account.js';
import { InMemoryAgentAccountStore } from './agent-account-store.js';
import { InMemoryAgentConnectionStore } from './agent-connection-store.js';
import type { AgentKeyReader } from './agent-key-read-client.js';
import { AgentOrders, agentLeverageKey, agentOrderKey, dailyLossOf } from './agent-orders.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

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
  expiresAt: new Date(Date.now() + 600_000),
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
  const total = async (account: UserVenueAccount, asset: string) =>
    (await sim.balances(account)).value.find((b) => b.asset === asset)?.total ?? a('0');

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
      now: () => new Date(),
    });
    accountStore = new InMemoryAgentAccountStore();
    connections = new InMemoryAgentConnectionStore();
    keys = keyTable();
    freeze = new MemoryFreezeRead();
    accounts = new AgentAccounts({ door, store: accountStore, stepUp, values, freeze, now: () => new Date() });
    orders = new AgentOrders({
      door,
      accounts: accountStore,
      connections,
      keys: keys.reader,
      stepUp,
      values,
      freeze,
      now: () => new Date(),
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












  async function builderApproved(sub: UserVenueAccount) {
    const prepared = await door.prepare(person, {
      owner,
      subAccount: sub.subAccount,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') },
      actionKey: `approve:${sub.subAccount}:builder`,
    });
    const sent = await door.submit(person, prepared.actionKey, await sign(prepared.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
  }
  const perp = (clientOrderId: string, amount: string, extra: Record<string, unknown> = {}) => ({
    clientOrderId,
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'market',
    amount,
    price: '60100',
    timeInForce: 'IOC',
    leverage: '1',
    ...extra,
  });





  it("#18: once the day's loss reaches the person's daily-loss cap, the assistant's next order is refused naming the cap; open positions are untouched", async () => {
    const values = parseAgentAccountValues({ ...rawValues(), TRADE_AGENT_MAX_LEVERAGE: '5', TRADE_AGENT_MAX_DAILY_LOSS: '100' });
    const { keyId, sub, account } = await connected(values);
    await builderApproved(sub);
    await accounts.setLimits(person, account.accountId, { maxLeverage: '2', maxDailyLoss: '0.03' });
    expect((await orders.place(assistant(keyId), perp('dl-open', '0.0008', { leverage: '2' }))).state).toBe('accepted');
    expect(
      (
        await orders.place(assistant(keyId), {
          ...perp('dl-close', '0.0004', { side: 'sell', price: '59900', reduceOnly: true }),
          leverage: undefined,
        })
      ).state,
    ).toBe('accepted');
    const since = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
    const fills = (await sim.fills(sub, since)).value;
    expect(fills).toHaveLength(2);
    const loss = dailyLossOf(fills, 'USDC') ?? expect.unreachable('every fee today is in USDC, so the loss is counted');
    expect(loss).toBeGreaterThanOrEqual(a('0.03'));
    const before = {
      sub: (await sim.balances(sub)).value,
      orders: (await sim.openOrders(sub)).value,
      positions: (await sim.positions(sub)).value,
    };
    expect(before.positions).toEqual([expect.objectContaining({ symbol: 'BTC-PERP', side: 'long', size: a('0.0004') })]);

    for (const [id, order] of [
      ['dl-next', perp('dl-next', '0.0001', { leverage: '2' })],
      ['dl-spot', buy('dl-spot', '0.0001')],
    ] as const) {
      const refused = await refusedAs(orders.place(assistant(keyId), order));
      expect([refused.code, refused.status]).toEqual(['agents.daily_loss_cap_reached', 422]);
      expect(refused.detail).toEqual({ cap: '0.03', loss: formatAmount(loss), since: since.toISOString() });
      expect(refused.message).toContain('daily-loss cap');
      expect(refused.message).toContain('0.03 USDC');
      expect(await door.stored(person, agentOrderKey(keyId, id))).toBeNull();
      expect(await door.stored(person, agentLeverageKey(keyId, id))).toBeNull();
    }
    expect({
      sub: (await sim.balances(sub)).value,
      orders: (await sim.openOrders(sub)).value,
      positions: (await sim.positions(sub)).value,
    }).toEqual(before);

    const tomorrow = new Date(since.getTime() + 86_400_000 + 60_000);
    const nextDay = new AgentOrders({
      door,
      accounts: accountStore,
      connections,
      keys: keys.reader,
      stepUp: { require: async () => ({ stepUpEventId: 'step-up-test', consumedAt: null, replayed: false }) },
      values,
      freeze: new MemoryFreezeRead(),
      now: () => tomorrow,
    });
    expect((await nextDay.place(assistant(keyId), buy('dl-tomorrow', '0.0001'))).state).toBe('accepted');
  });

  it("#18: the day's loss is realised results less every fee, a base-asset fee valued at its fill price; a gain is no loss", () => {
    const fill = (realisedPnl: string | null, fee: string, feeAsset = 'USDC', price = '60000', symbol = 'BTC-USDC') => ({
      symbol,
      price: a(price),
      venueFee: a(fee),
      builderFee: a('0'),
      feeAsset,
      realisedPnl: realisedPnl === null ? null : a(realisedPnl),
    });
    expect(dailyLossOf([], 'USDC')).toBe(a('0'));
    expect(dailyLossOf([fill(null, '0.02'), fill('-0.01', '0.01')], 'USDC')).toBe(a('0.04'));
    expect(dailyLossOf([fill('5', '0.02')], 'USDC')).toBe(a('0'));
    expect(dailyLossOf([fill(null, '0.000001', 'BTC')], 'USDC')).toBe(a('0.06'));
    expect(dailyLossOf([{ ...fill('-1', '0'), builderFee: a('0.5') }], 'USDC')).toBe(a('1.5'));
    expect(dailyLossOf([fill(null, '0.5', 'USDT', '60000', 'BTC-USDT')], 'USDC')).toBeNull();
    expect(dailyLossOf([fill('-1', '0.02'), fill(null, '0.5', 'USDT', '60000', 'BTC-USDT')], 'USDC')).toBeNull();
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



    it('once revoked, another key on the same account places nothing and no key can be connected to it', async () => {
      const { keyId, sub, account } = await withResting();
      const second = uuid('beef');
      keys.add(second, USER, 'agent', ['trade:read', 'trade:write']);
      await orders.connect(person, account.accountId, { keyId: second, stepUpApprovalId: 'ok' });
      const view = await orders.revoke(person, keyId);
      expect(view.agentKeyDropped).toBe(true);
      expect(view.agent).toEqual({ address: account.agentAddress, onVenue: true });
      const e = await refusedAs(orders.place(assistant(second), buy('second-1', '0.0001')));
      expect([e.code, e.status]).toEqual(['agents.agent_revoked', 409]);
      expect(await door.stored(person, agentOrderKey(second, 'second-1'))).toBeNull();
      const copyRefusal = await refusedAs(
        orders.placeOnAccount(person, account.accountId, `copy:${uuid('c0')}`, {
          symbol: 'BTC-USDC',
          side: 'buy',
          amount: a('0.0001'),
          price: a('60100'),
          timeInForce: 'IOC',
        }),
      );
      expect([copyRefusal.code, copyRefusal.status]).toEqual(['agents.agent_revoked', 409]);
      const restarted = new AgentOrders({
        door,
        accounts: accountStore,
        connections,
        keys: keys.reader,
        stepUp: { require: async () => ({ stepUpEventId: 'step-up-test', consumedAt: null, replayed: false }) },
        values: VALUES,
        freeze,
        now: () => new Date(),
      });
      const afterRestart = await refusedAs(restarted.place(assistant(second), buy('second-restart', '0.0001')));
      expect([afterRestart.code, afterRestart.status]).toEqual(['agents.agent_revoked', 409]);
      expect(await door.stored(person, agentOrderKey(second, 'second-restart'))).toBeNull();
      expect((await sim.openOrders(sub)).value).toEqual([]);
      const third = uuid('beef');
      keys.add(third, USER, 'agent', ['trade:read', 'trade:write']);
      expect((await refusedAs(orders.connect(person, account.accountId, { keyId: third, stepUpApprovalId: 'ok' }))).code).toBe(
        'agents.agent_revoked',
      );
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
      now: () => new Date(),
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
      now: () => new Date(),
    });
    const refused = await refusedAs(restarted.place(assistant(keyId), buy('cap-timeout-2', '0.0025', '60100')));
    expect([refused.code, refused.status]).toEqual(['agents.order_cap_exceeded', 422]);
  });
});

function rawValues() {
  return {
    TRADE_AGENT_ACCOUNT_CEILING: '500',
    TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
    TRADE_AGENT_KEY_SEED: 'intafaced unit TEST agent orders seed',
    TRADE_AGENT_MAX_ORDER_NOTIONAL: '1000',
    TRADE_AGENT_WORST_PRICE_BPS: '200',
    TRADE_AGENT_MARKETS: 'BTC-USDC,BTC-PERP',
  };
}
