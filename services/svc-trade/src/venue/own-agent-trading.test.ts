import http from 'node:http';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  subAccountTransferAssetOf,
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { AgentAccountError, parseAgentAccountValues } from './agent-account.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryAllowanceStore } from './own-agent-allowance-store.js';
import { FixedOwnAgentPolicy } from './own-agent-policy-client.js';
import { OwnAgentTrading, allowanceRevokeKey, type AllowanceView } from './own-agent-trading.js';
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
const USER = '11111111-1111-4111-8111-1111111111f1';
const AGENT = '22222222-2222-4222-8222-2222222222f2';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333f3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade own agent trading')));
const owner = key.address.toLowerCase();
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

const VALUES = parseAgentAccountValues({
  TRADE_AGENT_ACCOUNT_CEILING: '500',
  TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
  TRADE_AGENT_KEY_SEED: 'intafaced unit TEST own agent trading seed',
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
  throw new Error('expected a refusal');
}

const noStepUp: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'unused', consumedAt: null, replayed: false };
  },
};

describe("a person's own agent trading their venue sub-account under an allowance (TEST venue)", () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  const main = (): UserVenueAccount => ({ venueId: sim.venue.id, owner, subAccount: null });

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      mergesSameId: false,
    }));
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

  let trading: OwnAgentTrading;
  let actions: InMemoryPreparedActionStore;
  let store: InMemoryAllowanceStore;
  let freeze: MemoryFreezeRead;
  let submitFault: 'none' | 'lost_after_send' = 'none';
  let fillsAs: ((fills: readonly UserVenueFill[]) => readonly UserVenueFill[]) | null = null;
  let subA: UserVenueAccount;
  let subB: UserVenueAccount;

  async function own(account: UserVenueAccount, intent: VenueIntent) {
    const prepared = await sim.prepare(account, { role: 'owner', address: owner }, intent);
    const outcome = await sim.submit(prepared, await sign(prepared));
    expect(outcome.definite && outcome.accepted).toBe(true);
    return outcome;
  }

  function build(p: FixedOwnAgentPolicy | null = new FixedOwnAgentPolicy()) {
    actions = new InMemoryPreparedActionStore();
    const door = new UserVenueDoor({
      connect: async () => {
        const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return new Proxy(venue, {
          get(target, prop, receiver) {
            if (prop === 'submit') {
              return async (...args: Parameters<UserVenue['submit']>) => {
                const fault = submitFault;
                submitFault = 'none';
                const answer = await target.submit(...args);
                if (fault === 'lost_after_send')
                  throw new VenueRefusalError({ venueId: target.venue.id, code: 'venue_down', detail: 'TEST: the answer was lost' });
                return answer;
              };
            }
            if (prop === 'fills' && fillsAs) {
              const shape = fillsAs;
              return async (...args: Parameters<UserVenue['fills']>) => {
                const read = await target.fills(...args);
                return { ...read, value: shape(read.value) };
              };
            }
            const v = Reflect.get(target, prop, receiver);
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      },
      appEnv: 'test',
      store: actions,
      stepUp: noStepUp,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
      slippageCapBps: null,
      closeSlippageBps: 1000,
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      now: () => new Date(TEST_NOW_MS),
    });
    store = new InMemoryAllowanceStore();
    freeze = new MemoryFreezeRead();
    trading = new OwnAgentTrading({ door, store, policy: p, values: VALUES, freeze, now: () => new Date(TEST_NOW_MS) });
  }

  let runs = 0;
  beforeEach(async () => {
    runs += 1;
    sim.deposit(main(), 'USDC', a('1000'), `deposit:test:own-agent:${runs}`);
    const made: string[] = [];
    for (const name of ['A', 'B']) {
      const o = await own(main(), { kind: 'create_sub_account', name: `own-${runs}-${name}`, subAccountKey: `own:${runs}:${name}` });
      made.push((o as { venueRef: string }).venueRef);
    }
    subA = { ...main(), subAccount: made[0]! };
    subB = { ...main(), subAccount: made[1]! };
    await own(main(), {
      kind: 'sub_account_transfer',
      subAccount: subA.subAccount!,
      direction: 'into_sub_account',
      asset: subAccountTransferAssetOf({}, 'USDC'),
      amount: a('50'),
      moveKey: `own:${runs}:fund`,
    });
    build();
    submitFault = 'none';
    fillsAs = null;
  });

  const grant = (allowanceId: string, amount: string | undefined = '20', period = 'week', subAccount = subA.subAccount) =>
    trading.grant(person, AGENT, { allowanceId, owner, subAccount, amount, period });

  async function active(amount = '20'): Promise<AllowanceView> {
    let v = await grant(uuid('a11'), amount);
    for (let i = 0; v.next && i < 3; i += 1)
      v = await trading.submit(person, AGENT, v.allowanceId, v.next.actionKey, await sign(v.next.prepared));
    expect(v.status).toBe('active');
    return v;
  }

  const buy = (orderId: string, size = '0.0001') => ({ orderId, side: 'buy', base: 'BTC', size, type: 'market' });
  const agentKeys = () => actions.listByPrefix(USER, 'agent:order:');
  const allRows = () => actions.listByPrefix(USER, '');

  it('#3: an order before any allowance or agent permission refuses agents.allowance_unset, and nothing is prepared or sent', async () => {
    const e = await refusedAs(trading.preview(person, AGENT, buy(uuid('0e'))));
    expect(e.code).toBe('agents.allowance_unset');
    expect(e.message).toContain('no allowance');
    expect((await refusedAs(trading.place(person, AGENT, buy(uuid('0e')), 'hand'))).code).toBe('agents.allowance_unset');
    expect(await agentKeys()).toEqual([]);
    expect((await sim.openOrders(subA)).value).toEqual([]);
    expect((await sim.openOrders(main())).value).toEqual([]);
  });

  it("#4: svc-agents' gate refusing the sub-account refuses the grant with its code; with no gate, policy_unavailable", async () => {
    build(new FixedOwnAgentPolicy({ allowed: false, code: 'agents.access_account_denied' }));
    expect((await refusedAs(grant(uuid('a11'), '20', 'week', subB.subAccount))).code).toBe('agents.access_account_denied');
    build(null);
    expect((await refusedAs(grant(uuid('a11')))).code).toBe('agents.policy_unavailable');
    expect(await allRows()).toEqual([]);
  });

  it('#6 money: a draw that was refused is refused again on its order id, never signed or sent outside the allowance', async () => {
    const v = await active('20');
    const orderId = uuid('0e');
    const p = await trading.preview(person, AGENT, buy(orderId));
    const d = {
      userId: USER,
      orderId,
      allowanceId: v.allowanceId,
      symbol: p.symbol,
      side: 'buy' as const,
      type: 'market' as const,
      size: p.size,
      price: p.price,
      amount: p.notional,
      state: 'admitted' as const,
      createdAt: new Date(TEST_NOW_MS),
    };
    expect((await store.admit(d, new Date(TEST_NOW_MS))).admitted).toBe(true);
    await store.refuse(USER, orderId);
    expect(await store.admit(d, new Date(TEST_NOW_MS))).toMatchObject({ admitted: false, refusal: 'draw_refused' });
    expect((await refusedAs(trading.place(person, AGENT, buy(orderId), 'hand'))).code).toBe('agents.order_refused');
    expect(await agentKeys()).toEqual([]);
    expect((await sim.openOrders(subA)).value).toEqual([]);
    expect((await sim.fills(subA, new Date(0))).value).toEqual([]);
  });

  it('#6 money: two draws at once that together exceed the allowance admit one', async () => {
    await active('20');
    const [x, y] = await Promise.allSettled([
      trading.place(person, AGENT, buy(uuid('0e'), '0.0002'), 'hand'),
      trading.place(person, AGENT, buy(uuid('0e'), '0.0002'), 'hand'),
    ]);
    const outcomes = [x, y].map((r) => (r.status === 'fulfilled' ? 'placed' : (r.reason as AgentAccountError).code)).sort();
    expect(outcomes).toEqual(['agents.allowance_exceeded', 'placed']);
    const btc = (await sim.balances(subA)).value.find((b) => b.asset === 'BTC')!.total;
    expect(btc > a('0.0001999') && btc <= a('0.0002')).toBe(true);
  });

  it('#7: revoking ends admission at once, then asks the wallet to sign the venue revoke; an order already sent is read back', async () => {
    const v = await active();
    const first = await trading.place(person, AGENT, buy(uuid('0e')), 'hand');
    expect((await trading.list(person, AGENT))[0]).toMatchObject({ status: 'active', agentKeyHeld: true });
    const revoked = await trading.revoke(person, AGENT, v.allowanceId);
    expect(revoked).toMatchObject({ status: 'revoked', permissionOnVenue: true, agentKeyHeld: false });
    expect(revoked.next).toMatchObject({ step: 'revoke_agent', actionKey: allowanceRevokeKey(v.allowanceId) });
    const sentBefore = (await agentKeys()).length;
    expect((await refusedAs(trading.place(person, AGENT, buy(uuid('0e')), 'hand'))).code).toBe('agents.allowance_revoked');
    expect((await refusedAs(trading.preview(person, AGENT, buy(uuid('0e'))))).code).toBe('agents.allowance_revoked');
    expect((await agentKeys()).length).toBe(sentBefore);
    const done = await trading.submit(person, AGENT, v.allowanceId, revoked.next!.actionKey, await sign(revoked.next!.prepared));
    expect(done).toMatchObject({ status: 'revoked', permissionOnVenue: false, agentKeyHeld: false, next: null });
    expect((await sim.agents(subA)).value.map((x) => x.address.toLowerCase())).not.toContain(v.agentAddress);
    const orders = await trading.orders(person, AGENT);
    expect(orders.map((o) => [o.orderId, o.state])).toEqual([[first.orderId, 'accepted']]);
  });

  it('J-wallet-13 #1: the event revokes every live allowance of that person at once, none of another, and twice is one revoke', async () => {
    const v = await active();
    await trading.place(person, AGENT, buy(uuid('0e')), 'hand');
    const AGENT2 = '22222222-2222-4222-8222-2222222222f3';
    const waiting = await trading.grant(person, AGENT2, {
      allowanceId: uuid('a12'),
      owner,
      subAccount: subA.subAccount,
      amount: '5',
      period: 'week',
    });
    expect(waiting.status).toBe('signing');
    const OTHER = '11111111-1111-4111-8111-1111111111f9';
    const theirId = uuid('a13');
    await store.insertOnce({
      ...(await store.find(USER, v.allowanceId))!,
      userId: OTHER,
      allowanceId: theirId,
      status: 'signing',
      agentAddress: '0x00000000000000000000000000000000000000c1',
    });
    await store.activate(OTHER, theirId, new Date(TEST_NOW_MS));

    freeze.frozenUsers.add(USER);
    expect(await trading.applySelfFreeze(USER)).toEqual({ allowances: 2 });
    expect((await store.find(USER, v.allowanceId))?.status).toBe('revoked');
    expect((await store.find(USER, waiting.allowanceId))?.status).toBe('abandoned');
    expect((await store.listLive(OTHER)).map((r) => r.status)).toEqual(['active']);
    const revokedAt = (await store.find(USER, v.allowanceId))?.revokedAt;
    expect(await trading.applySelfFreeze(USER)).toEqual({ allowances: 0 });
    expect((await store.find(USER, v.allowanceId))?.revokedAt).toEqual(revokedAt);
    const [view] = await trading.list(person, AGENT);
    expect(view).toMatchObject({ status: 'revoked', agentKeyHeld: false, next: { step: 'revoke_agent' } });
    freeze.frozenUsers.delete(USER);
    expect((await refusedAs(trading.place(person, AGENT, buy(uuid('0e')), 'hand'))).code).toBe('agents.allowance_revoked');
  });

  /** Something else happens right before the permission reaches the exchange's door, or right before its signature is stored. */
  const meanwhile = async (when: 'before the door' | 'before it is stored', does: (allowanceId: string) => Promise<unknown>) => {
    const v = await grant(uuid('a11'), '20');
    const next = v.next!;
    const signature = await sign(next.prepared);
    let said: Promise<unknown> | null = null;
    const once = async () => {
      if (said) return;
      said = does(v.allowanceId).catch((error: unknown) => error);
      await said;
    };
    if (when === 'before the door') {
      const submit = trading['deps'].door.submit.bind(trading['deps'].door);
      vi.spyOn(trading['deps'].door, 'submit').mockImplementationOnce(async (...asked) => (await once(), submit(...asked)));
    } else {
      const signOnce = actions.signOnce.bind(actions);
      vi.spyOn(actions, 'signOnce').mockImplementationOnce(async (...asked) => (await once(), signOnce(...asked)));
    }
    const answer = await trading.submit(person, AGENT, v.allowanceId, next.actionKey, signature);
    const isListed = (await sim.agents(subA)).value.some((one) => one.address.toLowerCase() === v.agentAddress.toLowerCase());
    return { answer, said: await (said as Promise<unknown> | null), isListed };
  };

  it('gives no permission that was taken back before it was sent, on whatever device', async () => {
    // Catches: "abandoned", and a moment later the exchange has the permission, which nothing names or takes back any more.
    const { answer, isListed } = await meanwhile('before the door', (allowanceId) => trading.abandon(person, AGENT, allowanceId));
    expect([answer.status, isListed]).toEqual(['abandoned', false]);
  });

  it('takes back no permission that is being signed right now, and a freeze ends it', async () => {
    const { answer, said, isListed } = await meanwhile('before it is stored', (allowanceId) => trading.abandon(person, AGENT, allowanceId));
    expect(said).toMatchObject({ code: 'agents.allowance_action_signed' });
    expect([answer.status, isListed]).toEqual(['active', true]);
  });

  it('offers the way to take a permission back that was being signed as the account was frozen', async () => {
    const { answer, isListed } = await meanwhile('before it is stored', () => trading.applySelfFreeze(USER));
    expect([answer.status, isListed]).toEqual(['revoked', true]);
    expect(answer.next).toMatchObject({ step: 'revoke_agent' });
  });

  it('J-wallet-13 #2: while frozen, granting, signing an allowance and an agent order are refused with the freeze reason; unread refuses too', async () => {
    const v = await active();
    const pending = await trading.grant(person, '22222222-2222-4222-8222-2222222222f4', {
      allowanceId: uuid('a14'),
      owner,
      subAccount: subA.subAccount,
      amount: '5',
      period: 'week',
    });
    freeze.frozenUsers.add(USER);
    const refusals = [
      await refusedAs(grant(uuid('a15'), '5', 'week', subB.subAccount)),
      await refusedAs(
        trading.submit(
          person,
          '22222222-2222-4222-8222-2222222222f4',
          pending.allowanceId,
          pending.next!.actionKey,
          await sign(pending.next!.prepared),
        ),
      ),
      await refusedAs(trading.place(person, AGENT, buy(uuid('0e')), 'hand')),
    ];
    for (const e of refusals) {
      expect([e.code, e.status]).toEqual(['trade.account_frozen_self', 423]);
      expect(e.message).toMatch(/you froze this account/);
    }
    expect(await store.listForAgent(USER, AGENT)).toHaveLength(1);
    expect((await store.find(USER, pending.allowanceId))?.status).toBe('signing');
    expect((await trading.revoke(person, AGENT, v.allowanceId)).status).toBe('revoked');
    freeze.frozenUsers.delete(USER);
    freeze.down = true;
    const unread = await refusedAs(grant(uuid('a16'), '5', 'week', subB.subAccount));
    expect([unread.code, unread.status]).toEqual(['trade.freeze_unavailable', 503]);
  });
});
