import http from 'node:http';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { AuthError, type Principal } from '@intafaced/auth';
import { StepUpCheckError, type AgentKeyRead, type StepUpCheck, type StepUpCheckRequest } from '@intafaced/contracts';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PreparedVenueAction, type UserVenue, type UserVenueAccount } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { AgentAccountError, AgentAccounts, parseAgentAccountValues, type AgentAccountView } from './agent-account.js';
import { InMemoryAgentAccountStore } from './agent-account-store.js';
import { InMemoryAgentConnectionStore } from './agent-connection-store.js';
import type { AgentKeyReader } from './agent-key-read-client.js';
import { AgentOrders, AgentVenueRefusal, agentLeverageKey, agentOrderKey, agentRevokeKey, dailyLossOf } from './agent-orders.js';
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

  describe('#6 connect', () => {
    async function openAccount() {
      let v = await accounts.create(person, {
        accountId: uuid('acc'),
        owner,
        asset: 'USDC',
        cap: '200',
        fund: '150',
        stepUpApprovalId: 'ok',
      });
      for (let i = 0; v.next && i < 5; i += 1)
        v = await accounts.submit(person, v.accountId, v.next.actionKey, await sign(v.next.prepared));
      return v;
    }

    it("binds the person's own agent key with trade scopes, after step-up naming the key and the account", async () => {
      const v = await openAccount();
      const keyId = uuid('beef');
      keys.add(keyId, USER, 'agent', ['trade:read', 'trade:write']);
      const before = stepUps.length;
      const c = await orders.connect(person, v.accountId, { keyId, stepUpApprovalId: 'approval' });
      expect(c).toMatchObject({ keyId, accountId: v.accountId, subAccount: v.subAccount });
      expect(stepUps.slice(before)).toEqual([
        expect.objectContaining({
          scope: 'trade.step_up.venue.agentConnect',
          fields: { keyId, accountId: v.accountId },
          requestId: `venue.agentConnect:${keyId}`,
        }),
      ]);
      // The same again is the same connection; no second step-up.
      expect(await orders.connect(person, v.accountId, { keyId })).toMatchObject({ keyId, accountId: v.accountId });
      expect(stepUps.length).toBe(before + 1);
      expect(await orders.connections(person)).toHaveLength(1);
    });

    it("refuses, before step-up, a key that is not the caller's, not an agent key, revoked, or holding any non-trade scope", async () => {
      const v = await openAccount();
      const cases: Array<[string, () => void, string]> = [
        ['other', () => keys.add(ids.other!, OTHER_USER, 'agent', ['trade:write']), 'agents.key_unknown'],
        ['personal', () => keys.add(ids.personal!, USER, 'personal', ['trade:read', 'trade:write']), 'agents.key_not_agent'],
        ['revoked', () => keys.add(ids.revoked!, USER, 'agent', ['trade:write'], true), 'agents.key_revoked'],
        ['scoped', () => keys.add(ids.scoped!, USER, 'agent', ['trade:write', 'bank:read']), 'agents.key_scope_not_trade'],
        ['readonly', () => keys.add(ids.readonly!, USER, 'agent', ['trade:read']), 'agents.key_scope_not_trade'],
      ];
      const ids = Object.fromEntries(cases.map(([name]) => [name, uuid('beef')])) as Record<string, string>;
      const before = stepUps.length;
      for (const [name, add, code] of cases) {
        add();
        expect((await refusedAs(orders.connect(person, v.accountId, { keyId: ids[name], stepUpApprovalId: 'ok' }))).code, name).toBe(code);
      }
      keys.setDown(true);
      const down = await refusedAs(orders.connect(person, v.accountId, { keyId: uuid('beef'), stepUpApprovalId: 'ok' }));
      expect([down.code, down.status]).toEqual(['agents.key_read_unavailable', 503]);
      expect(stepUps.length).toBe(before);
      expect(await orders.connections(person)).toEqual([]);
    });

    it("is refused from an API key (the assistant cannot connect itself), and on an account not open or not the caller's", async () => {
      const v = await openAccount();
      const keyId = uuid('beef');
      keys.add(keyId, USER, 'agent', ['trade:write']);
      await expect(orders.connect(assistant(keyId), v.accountId, { keyId, stepUpApprovalId: 'ok' })).rejects.toBeInstanceOf(AuthError);
      const stranger = { ...person, userId: OTHER_USER, sub: OTHER_USER } as Principal;
      expect((await refusedAs(orders.connect(stranger, v.accountId, { keyId, stepUpApprovalId: 'ok' }))).code).toBe(
        'agents.account_unknown',
      );
      await accountStore.update(USER, v.accountId, { status: 'closed', closedAt: new Date() });
      expect((await refusedAs(orders.connect(person, v.accountId, { keyId, stepUpApprovalId: 'ok' }))).code).toBe(
        'agents.account_not_open',
      );
    });

    it('a key trades one account: connecting it to a second refuses agents.key_already_connected', async () => {
      const first = await openAccount();
      const second = await openAccount();
      const keyId = uuid('beef');
      keys.add(keyId, USER, 'agent', ['trade:write']);
      await orders.connect(person, first.accountId, { keyId, stepUpApprovalId: 'ok' });
      expect((await refusedAs(orders.connect(person, second.accountId, { keyId, stepUpApprovalId: 'ok' }))).code).toBe(
        'agents.key_already_connected',
      );
    });

    // ── #19: the key's end date against the venue's longest agent permission ──
    const DAY = 86_400_000;
    it("#19: a key ending later than the venue's longest agent permission is refused naming it, before step-up; a valid one shows its end date", async () => {
      const v = await openAccount();
      const maxMs = sim.venue.agentValidityMaxMs!;
      expect(maxMs).toBe(180 * DAY);
      const tooLong = uuid('beef');
      const longEnd = new Date(Date.now() + maxMs + DAY).toISOString();
      keys.add(tooLong, USER, 'agent', ['trade:read', 'trade:write'], false, longEnd);
      const before = stepUps.length;
      const refused = await refusedAs(orders.connect(person, v.accountId, { keyId: tooLong, stepUpApprovalId: 'ok' }));
      expect([refused.code, refused.status]).toEqual(['agents.key_expiry_above_venue_max', 422]);
      expect(refused.message).toContain('at most 180 days');
      expect(refused.message).toContain(sim.venue.displayName);
      expect(stepUps.length).toBe(before);
      expect(await orders.connections(person)).toEqual([]);

      const valid = uuid('beef');
      const end = new Date(Date.now() + 30 * DAY).toISOString();
      keys.add(valid, USER, 'agent', ['trade:read', 'trade:write'], false, end);
      const c = await orders.connect(person, v.accountId, { keyId: valid, stepUpApprovalId: 'ok' });
      expect(c.expiry).toEqual({ known: true, expiresAt: new Date(end) });
      expect((await orders.connections(person)).map((x) => [x.keyId, x.expiry])).toEqual([
        [valid, { known: true, expiresAt: new Date(end) }],
      ]);
    });

    it('#19: a key with no end date connects with none; an identity that could not be asked leaves the end date unknown, never blank', async () => {
      const v = await openAccount();
      const keyId = uuid('beef');
      keys.add(keyId, USER, 'agent', ['trade:write']);
      expect((await orders.connect(person, v.accountId, { keyId, stepUpApprovalId: 'ok' })).expiry).toEqual({
        known: true,
        expiresAt: null,
      });
      keys.setDown(true);
      expect((await orders.connections(person)).map((x) => x.expiry)).toEqual([{ known: false }]);
    });

    it('#19: on a venue that declares no longest agent permission, a dated key is refused agents.venue_agent_expiry_max_unknown', async () => {
      const v = await openAccount();
      const real = await door.venue();
      const venueOf = door.venue.bind(door);
      door.venue = async () => {
        const u = await venueOf();
        return new Proxy(u, {
          get: (t, p, r) => (p === 'venue' ? { ...real.venue, agentValidityMaxMs: undefined } : Reflect.get(t, p, r)),
        });
      };
      const keyId = uuid('beef');
      keys.add(keyId, USER, 'agent', ['trade:write'], false, new Date(Date.now() + DAY).toISOString());
      const before = stepUps.length;
      expect((await refusedAs(orders.connect(person, v.accountId, { keyId, stepUpApprovalId: 'ok' }))).code).toBe(
        'agents.venue_agent_expiry_max_unknown',
      );
      expect(stepUps.length).toBe(before);
    });
  });

  // ── #7 #10: the assistant's orders ────────────────────────────────────────────────────────────────────────────

  it('#7: a buy fills on the agent sub-account as the venue reports it; the main account is unchanged; origin agent:<keyId>', async () => {
    const { keyId, sub } = await connected();
    const mainUsdc = await total(main(), 'USDC');
    const mainBtc = await total(main(), 'BTC');
    const view = await orders.place(assistant(keyId), buy('buy-1', '0.001'));
    expect(view).toMatchObject({
      state: 'accepted',
      origin: `agent:${keyId}`,
      actionKey: agentOrderKey(keyId, 'buy-1'),
      account: { owner, subAccount: sub.subAccount },
      replayed: false,
      test: true,
    });
    // The fill, as the venue reports it: 0.001 BTC less the venue's own fee, on the sub-account.
    const btc = await total(sub, 'BTC');
    expect(btc).toBeGreaterThan(a('0'));
    expect(btc).toBeLessThanOrEqual(a('0.001'));
    expect(view.order?.filled).toBe(a('0.001'));
    expect(await total(sub, 'USDC')).toBeLessThan(a('150'));
    expect(await total(main(), 'USDC')).toBe(mainUsdc);
    expect(await total(main(), 'BTC')).toBe(mainBtc);
    // The person's own order list shows it, tagged by its origin.
    const listed = await door.orderByKey(person, agentOrderKey(keyId, 'buy-1'));
    expect(listed).toMatchObject({ state: 'accepted', origin: `agent:${keyId}` });
  });

  it('a key not connected, or a person session, refuses before anything is prepared', async () => {
    await connected();
    const loose = uuid('beef');
    const e = await refusedAs(orders.place(assistant(loose), buy('x-1', '0.001')));
    expect([e.code, e.status]).toEqual(['agents.key_not_connected', 403]);
    // Another person's API key naming this person's connected key id is not connected for them.
    const { keyId } = await connected();
    expect((await refusedAs(orders.place(assistant(keyId, OTHER_USER), buy('x-2', '0.001')))).code).toBe('agents.key_not_connected');
    expect((await refusedAs(orders.place(person, buy('x-3', '0.001')))).code).toBe('agents.order_needs_agent_key');
    expect(await actions.listByPrefix(USER, 'agent:order:')).toEqual([]);
  });

  it('a key connected to an account that is closed refuses agents.account_not_open', async () => {
    const { keyId, account } = await connected();
    await accountStore.update(USER, account.accountId, { status: 'closed', closedAt: new Date() });
    expect((await refusedAs(orders.place(assistant(keyId), buy('closed-1', '0.001')))).code).toBe('agents.account_not_open');
    expect(await actions.listByPrefix(USER, 'agent:order:')).toEqual([]);
  });

  it('an order past the cap refuses agents.order_cap_exceeded before the agent key signs; the venue never sees it', async () => {
    const { keyId, sub } = await connected();
    const before = (await sim.openOrders(sub)).value.length;
    const e = await refusedAs(orders.place(assistant(keyId), buy('big-1', '0.005'))); // ~300 USDC on a cap of 200
    expect([e.code, e.status]).toEqual(['agents.order_cap_exceeded', 422]);
    const stored = await door.stored(assistant(keyId), agentOrderKey(keyId, 'big-1'));
    expect(stored?.signature ?? null).toBeNull();
    expect((await sim.openOrders(sub)).value.length).toBe(before);
    expect(formatAmount(await total(sub, 'USDC'))).toBe('150');
  });

  it("an order past the owner's largest agent order refuses agents.order_above_bound", async () => {
    const { keyId } = await connected(parseAgentAccountValues({ ...rawValues(), TRADE_AGENT_MAX_ORDER_NOTIONAL: '50' }));
    expect((await refusedAs(orders.place(assistant(keyId), buy('bound-1', '0.001')))).code).toBe('agents.order_above_bound');
  });

  it("#10: an order costing more than the account holds is the venue's refusal, named; nothing open; main never drawn", async () => {
    const { keyId, sub } = await connected();
    const mainUsdc = await total(main(), 'USDC');
    // ~180 USDC: inside the cap of 200, more than the 150 the sub-account holds. A resting (GTC) bid below the book.
    let refusal: AgentVenueRefusal | null = null;
    try {
      await orders.place(assistant(keyId), { ...buy('poor-1', '0.003', '59900'), timeInForce: 'GTC' });
    } catch (error) {
      refusal = error as AgentVenueRefusal;
    }
    expect(refusal).toBeInstanceOf(AgentVenueRefusal);
    expect(refusal!.refusal.code).toBe('insufficient_balance');
    expect(refusal!.message).toContain(sim.venue.displayName);
    expect((await sim.openOrders(sub)).value).toEqual([]);
    expect(formatAmount(await total(sub, 'USDC'))).toBe('150');
    expect(await total(main(), 'USDC')).toBe(mainUsdc);
    const read = await door.orderByKey(person, agentOrderKey(keyId, 'poor-1'));
    expect(read.state).not.toBe('accepted');
  });

  it('a retry with the same clientOrderId is the same order: sent once; other terms under it refuse', async () => {
    const { keyId, sub } = await connected();
    const order = { ...buy('rest-1', '0.001', '59000'), timeInForce: 'GTC' };
    const first = await orders.place(assistant(keyId), order);
    const second = await orders.place(assistant(keyId), order);
    expect(first.state).toBe('accepted');
    expect(second).toMatchObject({ state: 'accepted', replayed: true });
    expect(second.order?.venueClientOrderId).toBe(first.order?.venueClientOrderId);
    expect((await sim.openOrders(sub)).value.filter((o) => o.venueClientOrderId === first.order?.venueClientOrderId)).toHaveLength(1);
    await expect(orders.place(assistant(keyId), { ...order, amount: '0.002' })).rejects.toMatchObject({ code: 'idempotency.conflict' });
  });

  it('a crash after the order is signed and sent, before the answer is read, is read back by client order id: one order', async () => {
    const { keyId, sub } = await connected();
    const order = { ...buy('crash-1', '0.001', '59000'), timeInForce: 'GTC' };
    submitFault = 'lost_after_send';
    await expect(orders.place(assistant(keyId), order)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    const signed = await door.stored(person, agentOrderKey(keyId, 'crash-1'));
    expect(signed?.signature).not.toBeNull();
    const again = await orders.place(assistant(keyId), order);
    expect(again).toMatchObject({ state: 'accepted', replayed: true });
    expect(again.order?.venueClientOrderId).toBe(signed!.prepared.venueClientOrderId);
    expect((await sim.openOrders(sub)).value.filter((o) => o.venueClientOrderId === signed!.prepared.venueClientOrderId)).toHaveLength(1);
    // The signature was never made again: the stored bytes are the first ones.
    expect((await door.stored(person, agentOrderKey(keyId, 'crash-1')))?.signature).toEqual(signed!.signature);
  });

  it('a crash after the order is signed but before it reached the venue re-sends the stored bytes once', async () => {
    const { keyId, sub } = await connected();
    const order = { ...buy('crash-2', '0.001', '59000'), timeInForce: 'GTC' };
    submitFault = 'lost_before_send';
    await expect(orders.place(assistant(keyId), order)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    const signed = await door.stored(person, agentOrderKey(keyId, 'crash-2'));
    expect(signed?.signature).not.toBeNull();
    expect((await sim.orderByClientId(sub, signed!.prepared.venueClientOrderId!)).value).toBeNull();
    const again = await orders.place(assistant(keyId), order);
    expect(again.state).toBe('accepted');
    expect((await sim.openOrders(sub)).value.filter((o) => o.venueClientOrderId === signed!.prepared.venueClientOrderId)).toHaveLength(1);
    expect((await door.stored(person, agentOrderKey(keyId, 'crash-2')))?.signature).toEqual(signed!.signature);
  });

  it('a JSON number is never money', async () => {
    const { keyId } = await connected();
    expect((await refusedAs(orders.place(assistant(keyId), { ...buy('num-1', '0.001'), amount: 0.001 }))).code).toBe(
      'agents.order_request_invalid',
    );
  });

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

  it('#8: a perp opens isolated at the named leverage on the agent sub-account; its margin is taken there and nowhere else', async () => {
    const { keyId, sub, account } = await connected();
    await builderApproved(sub);
    const mainBefore = { usdc: await total(main(), 'USDC'), positions: (await sim.positions(main())).value };
    const view = await orders.place(assistant(keyId), perp('perp-1', '0.001'));
    expect(view).toMatchObject({ state: 'accepted', origin: `agent:${keyId}`, account: { owner, subAccount: sub.subAccount } });
    // The agent key set the market isolated at 1x on the sub-account first, under its own business key.
    expect((await sim.leverage(sub, 'BTC-PERP')).value).toMatchObject({ leverageBps: 10_000, marginMode: 'isolated' });
    const lev = await door.stored(person, agentLeverageKey(keyId, 'perp-1'));
    expect(lev?.prepared.intent).toMatchObject({
      kind: 'update_leverage',
      symbol: 'BTC-PERP',
      leverageBps: 10_000,
      marginMode: 'isolated',
    });
    expect(lev?.prepared.account).toEqual(sub);
    expect(lev?.prepared.signer).toEqual({ role: 'agent', address: account.agentAddress });
    // One long position on the sub-account, its margin the venue's, out of the sub-account's 150.
    const positions = (await sim.positions(sub)).value;
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ symbol: 'BTC-PERP', side: 'long', size: a('0.001'), leverageBps: 10_000 });
    expect(positions[0]!.margin).toBeGreaterThan(a('0'));
    expect(await total(sub, 'USDC')).toBeLessThan(a('150'));
    // The main venue account is untouched.
    expect(await total(main(), 'USDC')).toBe(mainBefore.usdc);
    expect((await sim.positions(main())).value).toEqual(mainBefore.positions);
  });

  it('#8: a setting the venue already shows is not signed again; a reduce-only close needs none and signs none', async () => {
    const { keyId, sub } = await connected();
    await builderApproved(sub);
    await orders.place(assistant(keyId), perp('perp-a', '0.001'));
    await orders.place(assistant(keyId), perp('perp-b', '0.001'));
    expect(await door.stored(person, agentLeverageKey(keyId, 'perp-b'))).toBeNull();
    const closed = await orders.place(assistant(keyId), {
      ...perp('perp-close', '0.002', { side: 'sell', price: '59900', reduceOnly: true }),
      leverage: undefined,
    });
    expect(closed.state).toBe('accepted');
    expect(await door.stored(person, agentLeverageKey(keyId, 'perp-close'))).toBeNull();
    expect((await sim.positions(sub)).value).toEqual([]);
  });

  it('#8: an opening perp names its leverage; spot takes none; a leverage cut past the cap is refused before signing', async () => {
    const { keyId, sub } = await connected();
    await builderApproved(sub);
    const noLev = await refusedAs(orders.place(assistant(keyId), { ...perp('perp-x', '0.001'), leverage: undefined }));
    expect([noLev.code, noLev.status]).toEqual(['agents.order_request_invalid', 400]);
    expect((await refusedAs(orders.place(assistant(keyId), perp('perp-y', '0.001', { leverage: 2 })))).code).toBe(
      'agents.order_request_invalid',
    );
    expect((await refusedAs(orders.place(assistant(keyId), { ...buy('spot-lev', '0.001'), leverage: '2' }))).code).toBe(
      'agents.order_request_invalid',
    );
    expect((await sim.leverage(sub, 'BTC-PERP')).value).toBeNull();
    expect(await actions.listByPrefix(USER, 'agent:')).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ businessKey: expect.stringMatching(/^agent:(order|leverage):/) })]),
    );
  });

  it("#17: an order above the person's per-order cap, then one above their leverage cap, each refused naming the cap before anything is signed", async () => {
    const { keyId, sub, account } = await connected(
      parseAgentAccountValues({ ...rawValues(), TRADE_AGENT_MAX_LEVERAGE: '5', TRADE_AGENT_MAX_DAILY_LOSS: '100' }),
    );
    await builderApproved(sub);
    await accounts.setLimits(person, account.accountId, { maxOrderNotional: '50', maxLeverage: '2' });
    const before = {
      usdc: await total(sub, 'USDC'),
      orders: (await sim.openOrders(sub)).value,
      positions: (await sim.positions(sub)).value,
    };
    // 0.001 × 60100 = 60.1 USDC, above the per-order cap of 50 (and inside the cap of 200 and the owner's bound).
    const size = await refusedAs(orders.place(assistant(keyId), buy('size-1', '0.001')));
    expect([size.code, size.status]).toEqual(['agents.order_size_cap_exceeded', 422]);
    expect(size.detail).toEqual({ cap: '50', notional: '60.1' });
    expect(size.message).toContain('50 USDC');
    // 3x on a perp, above the leverage cap of 2x, on an order inside the per-order cap.
    const lev = await refusedAs(orders.place(assistant(keyId), perp('lev-1', '0.0005', { leverage: '3' })));
    expect([lev.code, lev.status]).toEqual(['agents.leverage_cap_exceeded', 422]);
    expect(lev.detail).toEqual({ cap: '2', leverage: '3' });
    // Before anything is signed: no order and no leverage setting stored or sent; the venue shows nothing new.
    for (const k of [agentOrderKey(keyId, 'size-1'), agentOrderKey(keyId, 'lev-1'), agentLeverageKey(keyId, 'lev-1')]) {
      expect(await door.stored(person, k), k).toBeNull();
    }
    expect((await sim.leverage(sub, 'BTC-PERP')).value).toBeNull();
    expect({
      usdc: await total(sub, 'USDC'),
      orders: (await sim.openOrders(sub)).value,
      positions: (await sim.positions(sub)).value,
    }).toEqual(before);
    // At the caps, the same orders go through.
    expect((await orders.place(assistant(keyId), buy('size-2', '0.0008'))).state).toBe('accepted');
    expect((await orders.place(assistant(keyId), perp('lev-2', '0.0005', { leverage: '2' }))).state).toBe('accepted');
  });

  it("#18: once the day's loss reaches the person's daily-loss cap, the assistant's next order is refused naming the cap; open positions are untouched", async () => {
    const values = parseAgentAccountValues({ ...rawValues(), TRADE_AGENT_MAX_LEVERAGE: '5', TRADE_AGENT_MAX_DAILY_LOSS: '100' });
    const { keyId, sub, account } = await connected(values);
    await builderApproved(sub);
    await accounts.setLimits(person, account.accountId, { maxLeverage: '2', maxDailyLoss: '0.03' });
    // Opens 0.0008 long at 2x: its taker fee (~0.02 USDC) is under the cap, so the close goes on.
    expect((await orders.place(assistant(keyId), perp('dl-open', '0.0008', { leverage: '2' }))).state).toBe('accepted');
    // Closes half across the spread: a realised loss and a second fee take the day's loss past 0.03.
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

    // The next order, any order: refused naming the cap and the day's loss, before anything is stored or signed.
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
    // Open positions untouched: nothing closed, cancelled or moved on the venue.
    expect({
      sub: (await sim.balances(sub)).value,
      orders: (await sim.openOrders(sub)).value,
      positions: (await sim.positions(sub)).value,
    }).toEqual(before);

    // A new UTC day starts from no loss: the same account's assistant may order again.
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
    // 0.000001 BTC of fee at 60000 is 0.06 USDC.
    expect(dailyLossOf([fill(null, '0.000001', 'BTC')], 'USDC')).toBe(a('0.06'));
    expect(dailyLossOf([{ ...fill('-1', '0'), builderFee: a('0.5') }], 'USDC')).toBe(a('1.5'));
    // A fee in a third asset (a spot sell on a USDT market pays USDT) has no USDC price here: the fill price is BTC's, not
    // USDT's, so the day's loss is not counted at all, never 0.5 x 60000.
    expect(dailyLossOf([fill(null, '0.5', 'USDT', '60000', 'BTC-USDT')], 'USDC')).toBeNull();
    expect(dailyLossOf([fill('-1', '0.02'), fill(null, '0.5', 'USDT', '60000', 'BTC-USDT')], 'USDC')).toBeNull();
  });

  it("#10: a perp needing more margin than the account holds is the venue's refusal, named; nothing locked; main never drawn", async () => {
    const { keyId, sub } = await connected();
    await builderApproved(sub);
    await orders.place(assistant(keyId), perp('perp-m1', '0.001'));
    const before = { sub: (await sim.balances(sub)).value, main: await total(main(), 'USDC'), positions: (await sim.positions(sub)).value };
    // ~96 USDC of margin at 1x: inside the cap of 200 with the open position (~60), more than the ~90 the sub-account has free.
    let refusal: AgentVenueRefusal | null = null;
    try {
      await orders.place(assistant(keyId), perp('perp-m2', '0.0016'));
    } catch (error) {
      refusal = error as AgentVenueRefusal;
    }
    expect(refusal).toBeInstanceOf(AgentVenueRefusal);
    expect(refusal!.refusal.code).toBe('insufficient_balance');
    expect(refusal!.refusal.detail).toContain('margin');
    expect(refusal!.message).toContain(sim.venue.displayName);
    expect((await sim.balances(sub)).value).toEqual(before.sub);
    expect((await sim.positions(sub)).value).toEqual(before.positions);
    expect(await total(main(), 'USDC')).toBe(before.main);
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

    it("ends the connection, cancels the assistant's resting order once, drops our agent key and asks the wallet to sign the venue's revoke", async () => {
      const { keyId, sub, account, resting } = await withResting();
      const btc = await total(sub, 'BTC');
      const view = await orders.revoke(person, keyId);
      expect(view).toMatchObject({ keyId, accountId: account.accountId, subAccount: sub.subAccount, agentKeyDropped: true, test: true });
      expect(view.cancels).toEqual([
        {
          orderKey: agentOrderKey(keyId, 'rest-1'),
          venueClientOrderId: resting.order?.venueClientOrderId,
          symbol: 'BTC-USDC',
          state: 'cancelled',
        },
      ]);
      // Cancelled on the venue; the holding stays, and the venue still lists the agent until the wallet signs.
      expect((await sim.openOrders(sub)).value).toEqual([]);
      expect((await sim.orderByClientId(sub, resting.order!.venueClientOrderId!)).value?.status).toBe('canceled');
      expect(await total(sub, 'BTC')).toBe(btc);
      expect(view.agent).toEqual({ address: account.agentAddress, onVenue: true });
      expect(view.next).toMatchObject({ actionKey: `agent:account:${account.accountId}:revoke`, step: 'revoke_agent', signed: false });
      expect(view.next!.prepared.intent).toEqual({ kind: 'revoke_agent', agentAddress: account.agentAddress });
      expect(view.next!.prepared.signer).toEqual({ role: 'owner', address: owner });
      expect(view.next!.prepared.account.subAccount).toBe(sub.subAccount);
      // From here the key places nothing, and the person's list of connections is empty.
      expect((await refusedAs(orders.place(assistant(keyId), buy('after-1', '0.0001')))).code).toBe('agents.key_not_connected');
      expect(await orders.connections(person)).toEqual([]);

      // The wallet signs the venue's revoke: the venue no longer lists the agent, and nothing is left to sign.
      const done = await orders.revoke(person, keyId, { actionKey: view.next!.actionKey, signature: await sign(view.next!.prepared) });
      expect(done.agent.onVenue).toBe(false);
      expect(done.next).toBeNull();
      expect((await sim.agents(sub)).value.map((x) => x.address.toLowerCase())).not.toContain(account.agentAddress);
      expect(await total(sub, 'BTC')).toBe(btc);
    });

    // Catches: a revoke the wallet has not signed dropping out of every read once its connection ends, so a reload loses the only way to finish it; types miss it, the connection list is right to be empty.
    it('a revoke the wallet has not signed stays listed after the connection ends, until the venue takes it (#14870)', async () => {
      const { keyId, account } = await withResting();
      expect(await orders.revokesWaiting(person)).toEqual([]);
      const view = await orders.revoke(person, keyId);
      // The page is reloaded here: the connection is gone, but the revoke the wallet was asked for is still listed.
      expect(await orders.connections(person)).toEqual([]);
      expect(await orders.revokesWaiting(person)).toEqual([{ keyId, accountId: account.accountId }]);
      // Asked again from that list, the same stored revoke comes back, and once signed nothing waits.
      const again = await orders.revoke(person, keyId);
      expect(again.next?.prepared.digest).toBe(view.next?.prepared.digest);
      await orders.revoke(person, keyId, { actionKey: again.next!.actionKey, signature: await sign(again.next!.prepared) });
      expect(await orders.revokesWaiting(person)).toEqual([]);
    });

    it('a repeat sends nothing new: the same cancel, the same stored revoke, never a second signature', async () => {
      const { keyId } = await withResting();
      const first = await orders.revoke(person, keyId);
      const cancelKey = `agent:revoke:${keyId}:cancel:${agentOrderKey(keyId, 'rest-1')}`;
      const signed = await door.stored(person, cancelKey);
      const again = await orders.revoke(person, keyId);
      expect(again.cancels).toEqual(first.cancels);
      expect(again.endedAt).toEqual(first.endedAt);
      expect(again.next?.prepared.digest).toBe(first.next?.prepared.digest);
      expect(await door.stored(person, cancelKey)).toEqual(signed);
      expect(await actions.listByPrefix(USER, `agent:revoke:${keyId}:`)).toHaveLength(1);
    });

    it("leaves the person's own order on the agent account as it is", async () => {
      const { keyId, sub, account } = await withResting();
      const own = await door.prepare(
        person,
        {
          owner,
          subAccount: sub.subAccount,
          signer: { role: 'owner', address: owner },
          intent: {
            kind: 'place_order',
            symbol: 'BTC-USDC',
            side: 'buy',
            type: 'limit',
            amount: a('0.0002'),
            price: a('49000'),
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: `order:${account.accountId}:own`,
            builderFee: null,
          },
        },
        { agentAccount: true },
      );
      await door.submit(person, own.actionKey, await sign(own.prepared), { agentAccount: true });
      const view = await orders.revoke(person, keyId);
      expect(view.cancels.map((c) => c.orderKey)).toEqual([agentOrderKey(keyId, 'rest-1')]);
      expect((await sim.openOrders(sub)).value.map((o) => o.venueClientOrderId)).toEqual([own.prepared.venueClientOrderId]);
    });

    it('once revoked, another key on the same account places nothing and no key can be connected to it', async () => {
      const { keyId, sub, account } = await withResting();
      const second = uuid('beef');
      keys.add(second, USER, 'agent', ['trade:read', 'trade:write']);
      await orders.connect(person, account.accountId, { keyId: second, stepUpApprovalId: 'ok' });
      const view = await orders.revoke(person, keyId);
      // Before the wallet signs the venue's revoke, the venue still trusts the agent key, yet our side cannot sign.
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
      // Across a process restart (a fresh AgentOrders over the same stores), storage still blocks re-deriving and signing.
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

    it("is the person's own: refused from an API key, and for a key that trades no account of theirs", async () => {
      const { keyId } = await connected();
      await expect(orders.revoke(assistant(keyId), keyId)).rejects.toBeInstanceOf(AuthError);
      const stranger = { ...person, userId: OTHER_USER, sub: OTHER_USER } as Principal;
      expect((await refusedAs(orders.revoke(stranger, keyId))).code).toBe('agents.key_not_connected');
      expect((await refusedAs(orders.revoke(person, uuid('beef')))).code).toBe('agents.key_not_connected');
      // Nothing ended: the assistant still trades.
      expect(await orders.connections(person)).toHaveLength(1);
      // A signature for anything but this revoke's own action is refused before anything is sent.
      expect((await refusedAs(orders.revoke(person, keyId, { actionKey: 'agent:account:x:create', signature: {} as never }))).code).toBe(
        'agents.account_action_unknown',
      );
    });

    it('a crash after the cancel reached the venue, before its answer, is finished by the same call: cancelled once', async () => {
      const { keyId, sub, resting } = await withResting();
      submitFault = 'lost_after_send';
      await expect(orders.revoke(person, keyId)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
      // The connection ended first, so the key placed nothing in between; our key is not yet dropped.
      expect(await orders.connections(person)).toEqual([]);
      expect(await door.stored(person, `agent:account:${(await connections.latest(keyId))!.accountId}:revoke`)).toBeNull();
      const view = await orders.revoke(person, keyId);
      expect(view.agentKeyDropped).toBe(true);
      expect((await sim.openOrders(sub)).value).toEqual([]);
      expect((await sim.orderByClientId(sub, resting.order!.venueClientOrderId!)).value?.status).toBe('canceled');
      expect(view.cancels).toHaveLength(1);
    });
  });

  // ── #9: the connected key reaches nothing but its own order route ────────────────────────────────────────────

  // ── J-wallet-13: the owner's own freeze ─────────────────────────────────────────────────────────────────────────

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
      // A second open account of the person with no assistant connected: its agent key is ours too.
      const idle = await openFor(person);
      // Another person, connected, untouched by this person's freeze.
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
      // None of another person's.
      expect(await orders.connections(other)).toHaveLength(1);
      expect(await door.stored(other, agentRevokeKey(theirs.accountId))).toBeNull();

      // Delivered twice: one revoke. The same stored revoke, the same single cancel, nothing new prepared.
      const cancels = await actions.listByPrefix(USER, `agent:revoke:${c.keyId}:`);
      expect(cancels).toHaveLength(1);
      expect(await orders.applySelfFreeze(USER)).toEqual({ connections: 0, accounts: 2 });
      expect((await door.stored(person, agentRevokeKey(c.account.accountId)))?.prepared.digest).toBe(dropped?.prepared.digest);
      expect(await actions.listByPrefix(USER, `agent:revoke:${c.keyId}:`)).toEqual(cancels);

      // #4: after the lift nothing comes back. The dropped key signs nothing, for the assistant or a copy, and no key
      // connects to that account: a new permission is signed on a new account.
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
      // A move back out is the person's own and still passes the freeze (it is the venue's to answer).
      const out = await accounts.withdraw(person, second.accountId, { moveId: uuid('b0'), amount: '1' });
      expect(out.moves.some((m) => m.direction === 'out_of_sub_account')).toBe(true);
      // Nothing was made, connected or changed.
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
        now: () => new Date(),
      });
      const e = await refusedAs(unwired.setCap(person, v.accountId, { cap: '150' }));
      expect([e.code, e.status]).toEqual(['trade.freeze_unavailable', 503]);
      expect((await accountStore.find(USER, v.accountId))?.cap).toEqual(a('200'));
    });
  });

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

  it('INVARIANT: no order from this route names any account but the bound agent sub-account, whatever the request says', async () => {
    const { keyId, sub, account } = await connected();
    const mainOrders = (await sim.openOrders(main())).value.length;
    // A request that names the main account, another owner or another sub-account is placed on the bound sub-account only.
    await orders.place(assistant(keyId), { ...buy('inv-1', '0.001', '30000'), timeInForce: 'GTC', owner, subAccount: null });
    await orders.place(assistant(keyId), {
      ...buy('inv-2', '0.001', '30000'),
      timeInForce: 'GTC',
      owner: '0x00000000000000000000000000000000000000ff',
      subAccount: 'someone-else',
      account: main(),
    });
    await orders.place(assistant(keyId), buy('inv-3', '0.001'));
    const placed = await actions.listByPrefix(USER, 'agent:order:');
    expect(placed.length).toBe(3);
    for (const row of placed) {
      expect(row.prepared.account).toEqual({ venueId: sim.venue.id, owner, subAccount: sub.subAccount });
      expect(row.prepared.signer).toEqual({ role: 'agent', address: account.agentAddress });
    }
    expect((await sim.openOrders(main())).value.length).toBe(mainOrders);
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
