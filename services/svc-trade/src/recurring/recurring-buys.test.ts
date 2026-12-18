import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, afterEach } from 'vitest';
import { keccak256, toHex, type TypedDataDefinition } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, UserVenueAccount } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from '../venue/http-user-venue.js';
import { InMemoryPreparedActionStore } from '../venue/prepared-action-store.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { UserVenueDoor, UserVenueDoorError } from '../venue/user-venue-door.js';
import { MemoryWalletConnectionGate } from '../venue/wallet-connection.testkit.js';
import { MemoryVenueListingStore } from '../venue/venue-listing-store.js';
import { StoreVenueRoutingGate } from '../venue/venue-listing.js';
import { CARD_FUNDING_OFF, RecurringBuys, RecurringError, convertOrderKey, recurringAgentKey, slotOrderKey } from './recurring-buys.js';
import { recurringTrpcError } from './router.js';
import { InMemoryRecurringStore } from './store.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-11111111c516';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333d1',
  scopes: ['trade:read', 'trade:write'],
  tier: 'full',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;
const BUILDER = '0x00000000000000000000000000000000000000b4';
const REGION = 'DE';
const SEED = 'intafaced unit TEST recurring buy seed';
const key = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST recurring buy ${name}`)));
const DAY = 86_400_000;

async function refused(p: Promise<unknown>): Promise<RecurringError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof RecurringError) return err;
    throw err;
  }
  throw new Error('expected a RecurringError');
}

describe('the recurring buy on the venue (J-copy-bots-otc-16)', { timeout: 60_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let venueId: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    venueId = ((await (await fetch(`${url}/venue`)).json()) as { venue: { id: string } }).venue.id;
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let n = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;
  let door: UserVenueDoor;
  let store: InMemoryRecurringStore;
  let recurring: RecurringBuys;
  let notices: { ruleId: string; slot: number }[];
  let clock: Date;
  let freeze: MemoryFreezeRead;
  let wallet: PrivateKeyAccount;
  let owner: string;
  let connection: MemoryWalletConnectionGate;
  let SYMS: string[] = [];
  const maker = key('maker');

  const account = (who: string): UserVenueAccount => ({ venueId, owner: who, subAccount: null });
  const free = async (asset: string, who = owner) =>
    (await sim.balances(account(who))).value.find((b) => b.asset === asset)?.free ?? a('0');

  async function outside(k: PrivateKeyAccount, intent: Omit<PlaceUserOrderIntent, 'kind' | 'builderFee' | 'reduceOnly'>) {
    const who = k.address.toLowerCase();
    const prepared = await sim.prepare(
      account(who),
      { role: 'owner', address: who },
      { kind: 'place_order', reduceOnly: false, builderFee: null, ...intent },
    );
    const signature = await k.signTypedData(prepared.typedData as TypedDataDefinition);
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: who });
  }
  async function outsideCancel(k: PrivateKeyAccount, symbol: string, clientOrderKey: string) {
    const who = k.address.toLowerCase();
    const prepared = await sim.prepare(account(who), { role: 'owner', address: who }, { kind: 'cancel_order', symbol, clientOrderKey });
    const signature = await k.signTypedData(prepared.typedData as TypedDataDefinition);
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: who });
  }
  async function signAsWallet(prepared: { actionKey: string; prepared: { typedData: unknown; digest: string } }) {
    const signature = await wallet.signTypedData(prepared.prepared.typedData as TypedDataDefinition);
    return door.submit(person, prepared.actionKey, { digest: prepared.prepared.digest, signature, signedBy: owner });
  }

  beforeEach(async () => {
    const listings = new MemoryVenueListingStore();
    SYMS = [];
    for (const tag of ['A', 'B', 'C']) {
      const base = `RB${tag}${(n += 1)}`;
      const symbol = `${base}-USDC`;
      const added = await fetch(`${url}/test/market-add`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ symbol, baseAsset: base, quoteAsset: 'USDC', maxOrderQty: null, maxOrderNotional: null }),
      });
      expect(added.status).toBe(200);
      await listings.appendListing({
        venueId,
        symbol,
        version: 1,
        change: 'listing',
        opensAt: new Date('2026-01-01T00:00:00.000Z'),
        delistsAt: null,
        routing: 'show',
        approvalId: `test-stack-listing:${venueId}:${symbol}`,
        proposerId: 'TEST fixture',
        approverId: 'TEST fixture approval',
        executorId: 'TEST fixture',
        reason: 'TEST fixture listing',
        recordedAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      sim.deposit(account(maker.address.toLowerCase()), base, a('1000'), `chain:recurring:${id('d')}`);
      sim.deposit(account(maker.address.toLowerCase()), 'USDC', a('100000'), `chain:recurring:${id('d')}`);
      await outside(maker, {
        symbol,
        side: 'sell',
        type: 'limit',
        amount: a('500'),
        price: a('10'),
        timeInForce: 'GTC',
        clientOrderKey: `order:maker:${symbol}:ask`,
      });
      await outside(maker, {
        symbol,
        side: 'buy',
        type: 'limit',
        amount: a('500'),
        price: a('9.9'),
        timeInForce: 'GTC',
        clientOrderKey: `order:maker:${symbol}:bid`,
      });
      SYMS.push(symbol);
    }
    wallet = key(`wallet ${id('w')}`);
    owner = wallet.address.toLowerCase();
    sim.deposit(account(owner), 'USDC', a('100'), `chain:recurring:${id('d')}`);
    connection = new MemoryWalletConnectionGate();
    connection.connect(USER, owner);
    door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      ordersPageMax: 100,
      slippageCapBps: 500,
      closeSlippageBps: 1000,
      spreadLimitBps: 5000,
      walletConnection: connection,
      now: () => new Date(TEST_NOW_MS),
    } as never);
    store = new InMemoryRecurringStore();
    notices = [];
    clock = new Date(TEST_NOW_MS);
    freeze = new MemoryFreezeRead();
    recurring = new RecurringBuys({
      door,
      store,
      verification: () => ({ mode: 'required', level: 'full' }),
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      notices: { suspended: async (x) => void notices.push({ ruleId: x.ruleId, slot: x.slot }) },
      topUpCap: new Map([['USDC', a('100')]]),
      now: () => clock,
    });
  });

  async function approveBuilder() {
    await signAsWallet(
      await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
        actionKey: `builder-fee:${owner}:${id('fee')}`,
      }),
    );
  }

  const create = (over: Record<string, unknown> = {}) =>
    recurring.create(
      person,
      {
        clientRequestId: `recurring-${id('k')}`,
        owner,
        funding: 'venue',
        basket: [
          { symbol: SYMS[0]!, weightPct: '50' },
          { symbol: SYMS[1]!, weightPct: '30' },
          { symbol: SYMS[2]!, weightPct: '20' },
        ],
        amount: '10',
        frequency: 'daily',
        maxInvestment: null,
        ...over,
      },
      REGION,
    );

  async function sign(view: Awaited<ReturnType<typeof create>>) {
    if (!view.next) return recurring.get(person, view.ruleId);
    const next = view.next;
    const stored = await door.stored(person, next.actionKey);
    const signature = await wallet.signTypedData(stored!.prepared.typedData as TypedDataDefinition);
    return recurring.submitPermission(person, {
      ruleId: view.ruleId,
      actionKey: next.actionKey,
      signature: { digest: next.digest, signature, signedBy: owner },
    });
  }

  async function nextDay(ruleId: string) {
    store.age(ruleId, DAY);
    await recurring.tickAll();
    return recurring.get(person, ruleId);
  }

  it('refuses weights that total 90, a range with min above max, card funding and a blank amount by name, saving nothing', async () => {
    await approveBuilder();
    expect(
      await refused(
        create({
          basket: [
            { symbol: SYMS[0], weightPct: '50' },
            { symbol: SYMS[1], weightPct: '30' },
            { symbol: SYMS[2], weightPct: '10' },
          ],
        }),
      ),
    ).toMatchObject({
      code: 'trade.recurring_weights_not_100',
      message: 'The weights add up to 90%. They must add up to 100%.',
    });
    expect(await refused(create({ basket: [{ symbol: SYMS[0], weightPct: '100', lowestPrice: '20', highestPrice: '10' }] }))).toMatchObject(
      { code: 'trade.recurring_price_range_inverted', message: 'Coin 1: the lowest price must be below the highest price' },
    );
    expect(await refused(create({ funding: 'card' }))).toMatchObject({
      code: 'trade.recurring_card_funding_off',
      message: CARD_FUNDING_OFF,
    });
    expect(await refused(create({ amount: '' }))).toMatchObject({
      code: 'trade.recurring_field_invalid',
      message: 'Amount each time is required',
    });
    expect((await refused(create({ owner: '' }))).code).toBe('trade.recurring_wallet_required');
    expect((await refused(create({ basket: [{ symbol: 'NOPE-USDC', weightPct: '100' }] }))).code).toBe('trade.recurring_market_not_found');
    expect(await store.listForUser(USER)).toEqual([]);
    expect(recurringTrpcError(await refused(create({ funding: 'card' })))).toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('refuses an unapproved builder fee: ending the rule sells, and every sell carries it', async () => {
    expect((await refused(create())).code).toBe('trade.recurring_builder_fee_unapproved');
  });

  it('waits for the agent permission, then buys 50, 30 and 20 percent of each slot as one venue order per coin under its key', async () => {
    await approveBuilder();
    const made = await create();
    expect(made.status).toBe('signing');
    expect(made.next?.actionKey).toBe(recurringAgentKey(owner, made.venue.agentAddress));
    await recurring.tickAll();
    expect(await free('USDC')).toBe(a('100'));
    const active = await sign(made);
    expect(active.status).toBe('active');
    expect(active.slots).toHaveLength(1);
    const [slot] = active.slots;
    expect(slot!.amount).toBe('10');
    expect(slot!.orders.map((o) => [o.orderKey, o.status, o.filled, o.spent])).toEqual([
      [slotOrderKey(made.ruleId, 0, SYMS[0]!), 'filled', '0.5', '5'],
      [slotOrderKey(made.ruleId, 0, SYMS[1]!), 'filled', '0.3', '3'],
      [slotOrderKey(made.ruleId, 0, SYMS[2]!), 'filled', '0.2', '2'],
    ]);
    expect(await free('USDC')).toBe(a('90'));
    expect((await create({ clientRequestId: made.clientRequestId })).ruleId).toBe(made.ruleId);
    await recurring.tickAll();
    expect((await recurring.get(person, made.ruleId)).slots).toHaveLength(1);
  });

  it('a rule waiting for its permission still opens while the wallet connection has expired; asking to sign needs the connection (#12887)', async () => {
    await approveBuilder();
    const made = await create();
    expect(made.status).toBe('signing');
    connection.expired.add(`${USER}:${owner}`);
    const read = await recurring.get(person, made.ruleId);
    expect([read.ruleId, read.status, read.next]).toEqual([made.ruleId, 'signing', null]);
    const refusal = await recurring.get(person, made.ruleId, { prepare: true }).then(
      () => null,
      (err: unknown) => err,
    );
    expect(refusal).toBeInstanceOf(UserVenueDoorError);
    expect((refusal as UserVenueDoorError).code).toBe('trade.wallet_connection_expired');
    connection.connect(USER, owner);
    const fresh = await recurring.get(person, made.ruleId, { prepare: true });
    expect(fresh.next?.actionKey).toBe(made.next?.actionKey);
    expect((await sign(fresh)).status).toBe('active');
  });

  it('a change saved while the permission is due for renewal and the connection has expired answers the rule (#12887)', async () => {
    await approveBuilder();
    const made = await sign(await create());
    expect(made.status).toBe('active');
    clock = new Date(Date.parse(made.venue.validUntil!) - 13 * DAY);
    connection.expired.add(`${USER}:${owner}`);
    const updated = await recurring.update(person, { ruleId: made.ruleId, amount: '20', maxInvestment: '' });
    expect([updated.amount, updated.venue.needsRenewal, updated.next]).toEqual(['20', true, null]);
    expect((await recurring.get(person, made.ruleId)).amount).toBe('20');
    const refusal = await recurring.get(person, made.ruleId, { prepare: true }).then(
      () => null,
      (err: unknown) => err,
    );
    expect((refusal as UserVenueDoorError).code).toBe('trade.wallet_connection_expired');
  });

  it('changes the amount from 10 to 20: the next slot buys 20, the earlier one keeps 10', async () => {
    await approveBuilder();
    const made = await sign(await create());
    const updated = await recurring.update(person, { ruleId: made.ruleId, amount: '20', maxInvestment: '' });
    expect(updated.amount).toBe('20');
    expect(updated.slots.map((s) => [s.amount, s.spent])).toEqual([['10', '10']]);
    const after = await nextDay(made.ruleId);
    expect(after.slots.map((s) => [s.amount, s.spent])).toEqual([
      ['10', '10'],
      ['20', '20'],
    ]);
    expect(await free('USDC')).toBe(a('70'));
  });

  it('suspends once for insufficient funds with one notice, and funds arriving resume it once', async () => {
    await approveBuilder();
    const made = await sign(await create({ amount: '60' }));
    expect(await free('USDC')).toBe(a('40'));
    const short = await nextDay(made.ruleId);
    expect(short.status).toBe('suspended_insufficient_funds');
    expect(short.slots.at(-1)?.outcome).toBe('skipped_insufficient_funds');
    expect(notices).toEqual([{ ruleId: made.ruleId, slot: 1 }]);
    await recurring.tickAll();
    await recurring.tickAll();
    expect(notices).toHaveLength(1);
    expect((await recurring.get(person, made.ruleId)).status).toBe('suspended_insufficient_funds');
    expect(await free('USDC')).toBe(a('40'));
    sim.deposit(account(owner), 'USDC', a('100'), `chain:recurring:${id('d')}`);
    await recurring.tickAll();
    const resumed = await recurring.get(person, made.ruleId);
    expect(resumed.status).toBe('active');
    expect(resumed.slots).toHaveLength(2);
    expect(notices).toHaveLength(1);
    expect((await nextDay(made.ruleId)).slots.at(-1)?.outcome).toBe('bought');
  });

  // Catches: a paused rule still buying on the tick, or a resumed one buying the dates it missed late, so a person who paused is charged anyway; the tick reads status by a list and no type ties pause to it.
  it('pauses: no buy on the dates it misses; resumes on the next date still ahead, never late; ends from paused (#15209)', async () => {
    await approveBuilder();
    const made = await sign(await create());
    expect(made.slots).toHaveLength(1);
    const paused = await recurring.pause(person, made.ruleId);
    expect(paused.status).toBe('paused');
    expect((await recurring.pause(person, made.ruleId)).status).toBe('paused');
    store.age(made.ruleId, 3 * DAY);
    await recurring.tickAll();
    await recurring.tickAll();
    const still = await recurring.get(person, made.ruleId);
    expect(still.status).toBe('paused');
    expect(still.slots).toHaveLength(1);
    expect(await free('USDC')).toBe(a('90'));
    const resumed = await recurring.resume(person, made.ruleId);
    expect(resumed.status).toBe('active');
    expect(new Date(resumed.nextRunAt!).getTime()).toBe(clock.getTime() + DAY);
    await recurring.tickAll();
    expect((await recurring.get(person, made.ruleId)).slots).toHaveLength(1);
    expect(await free('USDC')).toBe(a('90'));
    expect((await recurring.resume(person, made.ruleId)).status).toBe('active');
    const next = await nextDay(made.ruleId);
    expect(next.slots.map((s) => s.outcome)).toEqual(['bought', 'bought']);
    expect(await free('USDC')).toBe(a('80'));
    await recurring.pause(person, made.ruleId);
    expect((await recurring.terminate(person, made.ruleId)).status).toBe('terminated');
    expect((await refused(recurring.resume(person, made.ruleId))).code).toBe('trade.recurring_ended');
    expect((await refused(recurring.pause(person, made.ruleId))).code).toBe('trade.recurring_ended');
  });

  // Catches: a rule still waiting for its wallet permission moved to paused or active by a stray resume, skipping the signature that lets it trade.
  it('refuses to pause a rule still waiting for its permission, and resuming one that never paused', async () => {
    await approveBuilder();
    const waiting = await create();
    expect(waiting.status).toBe('signing');
    expect((await refused(recurring.pause(person, waiting.ruleId))).code).toBe('trade.recurring_not_running');
    expect((await refused(recurring.resume(person, waiting.ruleId))).code).toBe('trade.recurring_not_paused');
    expect((await recurring.get(person, waiting.ruleId)).status).toBe('signing');
  });

  it('with max investment blank never closes itself; set, a slot past it completes the rule and buys nothing', async () => {
    await approveBuilder();
    const open = await sign(await create());
    expect(open.maxInvestment).toBeNull();
    for (let i = 0; i < 3; i++) await nextDay(open.ruleId);
    expect((await recurring.get(person, open.ruleId)).status).toBe('active');
    const capped = await sign(await create({ maxInvestment: '15' }));
    const done = await nextDay(capped.ruleId);
    expect(done.status).toBe('completed');
    expect(done.statusReason).toBe('max_investment_reached');
    expect(done.slots.map((s) => s.outcome)).toEqual(['bought', 'skipped_not_permitted']);
  });

  it('made by an API key, the rule waits in signing and is never asked to sign: the person signs in their own session', async () => {
    await approveBuilder();
    const viaKey = { ...person, kid: 'key-recurring-0001' } as Principal;
    const made = await recurring.create(
      viaKey,
      {
        clientRequestId: `recurring-${id('k')}`,
        owner,
        funding: 'venue',
        basket: [{ symbol: SYMS[0]!, weightPct: '100' }],
        amount: '10',
        frequency: 'daily',
        maxInvestment: null,
      },
      REGION,
    );
    expect([made.status, made.next]).toEqual(['signing', null]);
    expect((await recurring.get(viaKey, made.ruleId)).next).toBeNull();
    expect(await door.stored(person, recurringAgentKey(owner, made.venue.agentAddress))).toBeNull();
    const active = await sign(await recurring.get(person, made.ruleId));
    expect(active.status).toBe('active');
    expect(active.slots.map((s) => s.outcome)).toEqual(['bought']);
  });

  it('tops up once per key: the most to invest rises by the amount, the same key again raises nothing, and the next slot runs', async () => {
    await approveBuilder();
    const rule = await sign(await create({ maxInvestment: '15' }));
    expect(rule.slots.map((s) => s.outcome)).toEqual(['bought']);
    const up = await recurring.topUp(person, { ruleId: rule.ruleId, clientId: 'topup-key-0001', amount: '20' });
    expect(up.maxInvestment).toBe('35');
    const again = await recurring.topUp(person, { ruleId: rule.ruleId, clientId: 'topup-key-0001', amount: '20' });
    expect(again.maxInvestment).toBe('35');
    const other = await refused(recurring.topUp(person, { ruleId: rule.ruleId, clientId: 'topup-key-0001', amount: '21' }));
    expect(other.code).toBe('trade.recurring_request_conflict');
    expect((await recurring.get(person, rule.ruleId)).maxInvestment).toBe('35');
    const next = await nextDay(rule.ruleId);
    expect([next.status, next.slots.map((s) => s.outcome)]).toEqual(['active', ['bought', 'bought']]);
    expect(await free('USDC')).toBe(a('80'));
  });

  it('refuses a top-up past the owner cap naming the cap, with it blank, with no most to invest, and once ended; nothing changes', async () => {
    await approveBuilder();
    const rule = await sign(await create({ maxInvestment: '50' }));
    const before = await free('USDC');
    const past = await refused(recurring.topUp(person, { ruleId: rule.ruleId, clientId: 'topup-key-past', amount: '51' }));
    expect(await free('USDC')).toBe(before);
    expect((await recurring.get(person, rule.ruleId)).maxInvestment).toBe('50');
    expect([past.code, past.data]).toEqual(['trade.recurring_topup_cap', { cap: '100', maxInvestment: '50', asset: 'USDC' }]);
    expect(recurringTrpcError(past)).toMatchObject({ code: 'BAD_REQUEST' });
    expect((await recurring.topUp(person, { ruleId: rule.ruleId, clientId: 'topup-key-full', amount: '50' })).maxInvestment).toBe('100');
    const blank = new RecurringBuys({
      door,
      store,
      verification: () => ({ mode: 'required', level: 'full' }),
      keySeed: SEED,
      liveTier: async () => 'full',
      freeze,
      now: () => clock,
    });
    const unset = await refused(blank.topUp(person, { ruleId: rule.ruleId, clientId: 'topup-key-unset', amount: '1' }));
    expect([unset.code, unset.data]).toEqual(['trade.recurring_topup_cap_unset', { asset: 'USDC' }]);
    const open = await sign(await create());
    const noMax = await refused(recurring.topUp(person, { ruleId: open.ruleId, clientId: 'topup-key-nomax', amount: '1' }));
    expect(noMax.code).toBe('trade.recurring_topup_no_max');
    await recurring.terminate(person, rule.ruleId);
    const ended = await refused(recurring.topUp(person, { ruleId: rule.ruleId, clientId: 'topup-key-ended', amount: '1' }));
    expect(ended.code).toBe('trade.recurring_ended');
    expect((await recurring.get(person, rule.ruleId)).maxInvestment).toBe('100');
    expect(await store.findTopUp(rule.ruleId, 'topup-key-past')).toBeNull();
    for (const k of ['topup-key-unset', 'topup-key-nomax', 'topup-key-ended']) expect(await store.findTopUp(rule.ruleId, k)).toBeNull();
  });

  it('terminates: no more slots, each coin converted once as a venue sell under its key; ending again sends nothing', async () => {
    await approveBuilder();
    const made = await sign(await create());
    const ended = await recurring.terminate(person, made.ruleId);
    expect(ended.status).toBe('terminated');
    expect(ended.nextRunAt).toBeNull();
    expect(ended.conversions.map((c) => [c.orderKey, c.status])).toEqual(SYMS.map((s) => [convertOrderKey(made.ruleId, s), 'filled']));
    const usdc = await free('USDC');
    const again = await recurring.terminate(person, made.ruleId);
    expect(again.conversions).toEqual(ended.conversions);
    expect(await free('USDC')).toBe(usdc);
    store.age(made.ruleId, DAY);
    await recurring.tickAll();
    expect((await recurring.get(person, made.ruleId)).slots).toHaveLength(1);
    expect((await refused(recurring.update(person, { ruleId: made.ruleId, amount: '5' }))).code).toBe('trade.recurring_ended');
  });

  it('sends no sell when a frozen person ends the rule: each conversion is recorded refused and the coins stay', async () => {
    await approveBuilder();
    const made = await sign(await create());
    const bases = SYMS.map((s) => s.replace(/-USDC$/, ''));
    const held = await Promise.all(bases.map((b) => free(b)));
    expect(held.every((h) => h > 0n)).toBe(true);
    freeze.frozenUsers.add(person.userId);
    const ended = await recurring.terminate(person, made.ruleId);
    expect(ended.status).toBe('terminated');
    expect(ended.conversions.map((c) => [c.orderKey, c.status])).toEqual(SYMS.map((s) => [convertOrderKey(made.ruleId, s), 'refused']));
    expect(await Promise.all(bases.map((b) => free(b)))).toEqual(held);
    freeze.frozenUsers.clear();
    await recurring.terminate(person, made.ruleId);
    expect(await Promise.all(bases.map((b) => free(b)))).toEqual(held);
  });

  it('shows cost always; value Not set while a coin has no mark, and the profit percentage once every coin has one', async () => {
    await approveBuilder();
    const made = await sign(await create());
    const priced = await recurring.get(person, made.ruleId);
    expect(priced.result.cost).toBe('10');
    expect(priced.result.value).not.toBeNull();
    expect(priced.result.profitPct).not.toBeNull();
    expect(Number(priced.result.profitPct)).toBeLessThan(0);
    await outsideCancel(maker, SYMS[1]!, `order:maker:${SYMS[1]}:bid`);
    const unpriced = await recurring.get(person, made.ruleId);
    expect(unpriced.result).toEqual({ cost: '10', value: null, profitPct: null });
  });

  it('keeps one order per slot and coin when the same slot is run again after a crash', async () => {
    await approveBuilder();
    const made = await sign(await create());
    const before = (await store.orders(made.ruleId)).map((o) => o.orderKey);
    await store.setSlotOutcome(made.ruleId, 0, 'pending');
    await recurring.tickAll();
    expect((await store.orders(made.ruleId)).map((o) => o.orderKey)).toEqual(before);
    expect(await free('USDC')).toBe(a('90'));
    expect(formatAmount((await free(made.basket[0]!.baseAsset)) as Amount)).not.toBe('0');
  });

  it('still runs a due slot after the first attempt to insert it fails', async () => {
    await approveBuilder();
    const made = await sign(await create());
    const spy = vi.spyOn(store, 'insertSlot').mockRejectedValueOnce(new Error('TEST: database connection lost before insert'));
    try {
      await nextDay(made.ruleId);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await free('USDC')).toBe(a('90'));
    } finally {
      spy.mockRestore();
    }
    await recurring.tickAll();
    expect(await free('USDC')).toBe(a('80'));
    expect((await recurring.get(person, made.ruleId)).slots).toHaveLength(2);
  });

  it('retries a timed-out slot order that never reached the venue under its original key', async () => {
    await approveBuilder();
    const made = await create({ basket: [{ symbol: SYMS[0]!, weightPct: '100' }] });
    const submit = sim.submit.bind(sim);
    const spy = vi
      .spyOn(sim, 'submit')
      .mockImplementation(async (prepared, signature) =>
        prepared.intent.kind === 'place_order' ? { definite: false, reason: 'timeout' } : submit(prepared, signature),
      );
    try {
      await sign(made);
      expect(await free('USDC')).toBe(a('100'));
      expect((await store.slots(made.ruleId))[0]?.outcome).toBe('pending');
    } finally {
      spy.mockRestore();
    }
    await recurring.tickAll();
    const retried = await recurring.get(person, made.ruleId);
    expect(retried.slots).toHaveLength(1);
    expect(retried.slots[0]?.orders).toMatchObject([{ orderKey: slotOrderKey(made.ruleId, 0, SYMS[0]!), status: 'filled', spent: '10' }]);
    expect((await store.slots(made.ruleId))[0]?.outcome).toBe('bought');
    expect(await free('USDC')).toBe(a('90'));
  });
});
