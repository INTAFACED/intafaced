import http from 'node:http';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { AgentOrders, agentOrderKey } from './agent-orders.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

// J-agents-21 #6 #7 #10 at the service (piece 1: the assistant's trade path), against the TEST venue simulator over
// loopback HTTP. Every figure is TEST. The person's wallet is a fixed TEST key; the assistant is an API-key principal.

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

// Bounds wide enough that the person's cap (200) decides; the bound's own refusal is checked with its own values below.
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

/** Identity's read of a person's key: a table of keys by owner. */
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
  /** What the next submit to the venue does: send normally, send then lose the answer, or lose it before sending. */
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
        // A crash between the signature and the venue's answer, planted at the venue's edge.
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
      // Set so perpetual market opens are allowed under the slippage cap rule (J-derivatives-02 #5).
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

  /** An open agent account (cap 200, funded 150) and an agent key with trade scopes connected to it. */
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

  // ── #6: connecting the assistant ──────────────────────────────────────────────────────────────────────────────

  // ── #7 #10: the assistant's orders ────────────────────────────────────────────────────────────────────────────

  // ── #8: a perpetual, isolated on the agent account ──────────────────────────────────────────────────────────────

  /** The person's own wallet approves our builder fee on the agent sub-account, once, as on any account they trade. */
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

  // ── #12: the person revokes the assistant ───────────────────────────────────────────────────────────────────

  describe('#12 revoke', () => {
    /** A connected assistant with one filled buy (a holding) and one buy resting below the book. */
    async function withResting() {
      const c = await connected();
      await orders.place(assistant(c.keyId), buy('held-1', '0.0005'));
      const resting = await orders.place(assistant(c.keyId), { ...buy('rest-1', '0.0002', '50000'), timeInForce: 'GTC' });
      expect((await sim.openOrders(c.sub)).value.map((o) => o.venueClientOrderId)).toEqual([resting.order?.venueClientOrderId]);
      return { ...c, resting };
    }

    /** Read one of AgentOrders' in-memory agent-key maps by name, checked at runtime. */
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

      // Simulate a missing signers.delete: the revoke row exists in storage, but the key is still held in memory.
      const realDelete = signers.delete.bind(signers);
      signers.delete = () => false;
      const leaked = await orders.revoke(person, keyId);
      expect(signers.has(account.agentAddress)).toBe(true);
      expect(leaked.agentKeyDropped).toBe(false);

      // Once memory actually drops the signer too, agentKeyDropped reports true and nothing remains in memory.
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

  // ── #9: the connected key reaches nothing but its own order route ────────────────────────────────────────────

  // ── J-wallet-13: the owner's own freeze ─────────────────────────────────────────────────────────────────────────

  it('#9: confined() is true for an API key ever connected to an agent account of its own person, and stays true after the connection ends', async () => {
    const { keyId } = await connected();
    expect(await orders.confined(assistant(keyId))).toBe(true);
    expect(await orders.confined(assistant(keyId, OTHER_USER))).toBe(false);
    expect(await orders.confined(assistant(uuid('beef')))).toBe(false);
    expect(await orders.confined(person)).toBe(false);

    // Ending the connection (manual revoke or support/self freeze) must never restore main-account access.
    await orders.revoke(person, keyId);
    expect(await orders.confined(assistant(keyId))).toBe(true);
    expect((await refusedAs(orders.place(assistant(keyId), buy('after-end-1', '0.0001')))).code).toBe('agents.key_not_connected');

    const { keyId: frozenKeyId } = await connected();
    await orders.applySelfFreeze(USER);
    expect(await orders.confined(assistant(frozenKeyId))).toBe(true);
  });

  it('#12651: after a restart, a stored signed order with no definite answer still counts against the cap', async () => {
    const { keyId, sub } = await connected();
    // Sub-account holds 350 USDC (150 funded + 200 direct deposit) against a 200 USDC cap.
    sim.deposit(sub, 'USDC', a('200'), 'deposit:test:agent-orders:12651');
    const stepUp: StepUpCheck = {
      async require() {
        return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
      },
    };
    const order1 = buy('cap-restart-1', '0.0025', '60100'); // 150.25 USDC (crosses ask and fills)
    const order2 = buy('cap-restart-2', '0.0025', '60100'); // 150.25 USDC

    // 1. First 150.25 USDC order is signed and stored, then the venue send fails before reaching the venue.
    submitFault = 'lost_before_send';
    await expect(orders.place(assistant(keyId), order1)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    const stored1 = await door.stored(person, agentOrderKey(keyId, 'cap-restart-1'));
    expect(stored1?.signature).not.toBeNull();
    expect(stored1?.lastOutcome).toBeNull();

    // Control without restart: second 150.25 USDC order is refused before signing.
    const beforeRestart = await refusedAs(orders.place(assistant(keyId), buy('cap-restart-ctrl', '0.0025', '60100')));
    expect([beforeRestart.code, beforeRestart.status]).toEqual(['agents.order_cap_exceeded', 422]);
    expect((await door.stored(person, agentOrderKey(keyId, 'cap-restart-ctrl')))?.signature).toBeNull();

    // 2. Restart AgentOrders over the same stores (fresh in-memory signer maps).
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

    // 3. Second 150.25 USDC order must still be refused: the unsettled order leaves less than 50 USDC of room.
    const afterRestart = await refusedAs(restarted.place(assistant(keyId), order2));
    expect([afterRestart.code, afterRestart.status]).toEqual(['agents.order_cap_exceeded', 422]);
    expect((await door.stored(person, agentOrderKey(keyId, 'cap-restart-2')))?.signature).toBeNull();

    // 4. Retrying the first order succeeds and settles it; ~150 USDC is now held in BTC, within the 200 USDC cap.
    const retried = await restarted.place(assistant(keyId), order1);
    expect(retried.state).toBe('accepted');
    expect(retried.replayed).toBe(true);
    expect((await door.stored(person, agentOrderKey(keyId, 'cap-restart-1')))?.lastOutcome).toMatchObject({
      definite: true,
      accepted: true,
    });
    // Room left is now ~50 USDC (the 0.0025 BTC holding on the venue): a ~36 USDC order passes, a ~30 USDC order after it refuses.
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
    // Simulate a recorded non-definite outcome (e.g., venue submit timed out).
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
