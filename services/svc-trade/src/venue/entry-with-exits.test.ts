import http from 'node:http';
import { userVenueHandler } from '@intafaced/venue-hyperliquid';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount, ZERO } from '@intafaced/ledger-client/money';
import {
  encodeVenueWire,
  exitProtectsNow,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PlaceUserOrdersIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type VenueIntent,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { venueStatusSchema } from '@intafaced/contracts/trade-venue-door';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { PracticeStore, PracticeVenue, type ListedCoin } from '@intafaced/venue-practice';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryEntryExitStore } from './entry-exit-store.js';
import { VenueEntryExits } from './entry-exits.js';
import { stopWorstPrice } from './close-slippage.js';
import { FixedFeeSaver } from './fee-saver-client.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { InMemoryEngineProtectionStore } from './protection-store.js';
import { VenueProtections } from './protections.js';
import { InMemoryServerAgentKeyStore, ServerAgentKeys } from './server-agent-keys.js';
import { requestLane } from './venue-lane.js';
import { UserVenueDoor, type UserVenueDoorDeps } from './user-venue-door.js';
import { listedTestStore, MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { applyUnsigned, askDirectly, seedTestVenueUnsigned, SignedHere } from './venue-without-wait.testkit.js';

const TEST_NOW_MS = Date.parse('2026-12-22T00:00:00.000Z');
const a = parseAmount;
const ETH = 'ETH-PERP';
const BUILDER = '0x00000000000000000000000000000000000000e3';
const CLOSE_BPS = 1000;
const other = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet entry with exits, the other side'))).address.toLowerCase();

type Step = 'lose' | 'land_then_lose' | 'refuse';
let clock = TEST_NOW_MS;
let server: http.Server;
let sim: TestVenueSimulator;
let url: string;
let runs = 0;
const signedHere = new SignedHere();
const left: { readonly account: UserVenueAccount; readonly entryKey: string }[] = [];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, mergesSameId: false }));
});
afterAll(async () => {
  vi.useRealTimers();
  await new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
});
beforeEach(async () => {
  clock += 3_600_000;
  vi.setSystemTime(clock);
  sim.setMark(ETH, a('3000'));
  sim.setIndex(ETH, a('3000'));
  await seedTestVenueUnsigned(sim);
  sim.declareExitsWithEntry(true);
});
afterEach(async () => {
  for (const { account, entryKey } of left.splice(0)) {
    if ((await sim.openOrders(account)).value.length === 0) continue;
    sim.testApplyUnsigned(
      account,
      { role: 'owner', address: account.owner },
      { kind: 'cancel_order', symbol: ETH, clientOrderKey: entryKey },
    );
  }
  sim.declareExitsWithEntry(false);
});

const legsOf = (outcome: VenueSubmitOutcome) => {
  if (!outcome.definite || !outcome.accepted) throw new Error(`expected it taken, got ${JSON.stringify(encodeVenueWire(outcome))}`);
  return outcome.legs ?? [];
};

async function trader(over: Partial<UserVenueDoorDeps> = {}) {
  runs += 1;
  const tag = `run${runs}`;
  const user = `11111111-1111-4111-8111-${String(runs).padStart(12, '0')}`;
  const person = {
    sub: user,
    userId: user,
    sid: '33333333-3333-4333-8333-3333333333e3',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 90 * 24 * 3_600_000),
  } as Principal;
  const wallet = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet entry with exits ${tag}`)));
  const session = privateKeyToAccount(keccak256(toHex(`intafaced TEST session entry with exits ${tag}`)));
  const owner = wallet.address.toLowerCase();
  const agent = session.address.toLowerCase();
  const plan: Step[] = [];
  const sent: PreparedVenueAction[] = [];
  const hidden = new Set<string>();
  const venueSays = { why: true };
  const stale = new Map<string, Awaited<ReturnType<UserVenue['orderByClientId']>>>();
  /** In which lane each look at an order went, and whether the room our own jobs share is used up. */
  const looks: string[] = [];
  const others = { spentAll: false };
  const connect = async (): Promise<UserVenue> => {
    const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000, fetch: askDirectly(server) });
    return new Proxy(inner, {
      get(target, prop) {
        const v = Reflect.get(target, prop, target) as unknown;
        if (prop === 'submit')
          return async (...args: Parameters<UserVenue['submit']>) => {
            sent.push(args[0]);
            const step = plan.shift();
            if (step === 'lose') return { definite: false as const, reason: 'timeout' as const };
            if (step === 'refuse') {
              const refusal = { venueId: args[0].venueId, code: 'venue_rejected' as const, detail: 'TEST refused' };
              return { definite: true as const, accepted: false as const, refusal, asOf: new Date(clock) };
            }
            const outcome = await target.submit(...args);
            return step === 'land_then_lose' ? { definite: false as const, reason: 'connection_lost' as const } : outcome;
          };
        if (prop === 'orderByClientId')
          return async (...args: Parameters<UserVenue['orderByClientId']>) => {
            const lane = requestLane() ?? 'background';
            looks.push(lane);
            if (others.spentAll && lane === 'background') throw new Error('TEST the room of our own jobs is used up');
            const said = stale.get(args[1].toLowerCase()) ?? (await target.orderByClientId(...args));
            const read = said.value && !venueSays.why ? { ...said, value: { ...said.value, cancelReason: null } } : said;
            return hidden.has(args[1].toLowerCase()) ? { ...read, value: null } : read;
          };
        return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(target) : v;
      },
    });
  };
  const store = new InMemoryPreparedActionStore();
  const now = () => new Date(clock);
  const door = new UserVenueDoor({
    connect,
    appEnv: 'test',
    store,
    stepUp: { check: async () => ({ ok: true }) } as never,
    builder: { address: BUILDER, feeBps: a('1') },
    listings: new StoreVenueRoutingGate(listedTestStore([ETH])),
    slippageCapBps: 50,
    closeSlippageBps: CLOSE_BPS,
    ordersPageMax: 100,
    now,
    recoverSigner: signedHere.recover,
    ...over,
  });
  const keySeed = `intafaced unit TEST entry with exits seed ${tag}`;
  const keys = new InMemoryServerAgentKeyStore();
  const gates = { liveTier: async () => 'basic' as const, freeze: new MemoryFreezeRead() };
  const exitStore = new InMemoryEntryExitStore();
  const told: string[] = [];
  const exits = new VenueEntryExits({
    door,
    store: exitStore,
    keys: new ServerAgentKeys({ store: keys, keySeed, now }),
    notices: {
      failed: async (e) => {
        told.push(`${e.kind} ${formatAmount(e.unprotected)}`);
      },
    },
    closeSlippageBps: CLOSE_BPS,
    ...gates,
    now,
  });
  const protections = new VenueProtections({
    door,
    store: new InMemoryEngineProtectionStore(),
    entryExits: exits,
    keys,
    keySeed,
    closeSlippageBps: CLOSE_BPS,
    ...gates,
    now,
  });
  const account = await door.account(owner);
  const sign = (prepared: PreparedVenueAction, by = wallet) => signedHere.sign(by, prepared);
  const byWallet = { role: 'owner' as const, address: owner };
  const bySession = { role: 'agent' as const, address: agent };
  const wallets = async (intent: VenueIntent, actionKey?: string) => {
    const made = await door.prepare(person, { owner, signer: byWallet, intent, ...(actionKey ? { actionKey } : {}), removesStop: true });
    return door.submit(person, made.actionKey, await sign(made.prepared));
  };
  sim.deposit(account, 'USDC', a('100000'), `chain:entry-with-exits:${tag}`);
  applyUnsigned(sim, account, { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' });
  applyUnsigned(sim, account, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') });
  applyUnsigned(sim, account, { kind: 'approve_agent', agentAddress: agent, agentName: 'desk', validUntil: null });

  const base = `order:${owner}:${ETH}:${tag}`;
  left.push({ account, entryKey: `${base}:entry` });
  const send = async (intent: VenueIntent) => {
    const made = await door.prepare(person, { owner, signer: bySession, intent });
    return door.submit(person, made.actionKey, await sign(made.prepared, session));
  };
  const cover = protections.coverParts(person, 'DE');
  const confirm = async (actionKey: string, signature: VenueSignature) => {
    const answer = await door.submit(person, actionKey, signature, { beforeFirstSend: cover.save });
    await cover.settle(answer);
    return answer;
  };
  const enter = async (intent: VenueIntent) => {
    const made = await door.prepare(person, { owner, signer: bySession, intent });
    return confirm(made.actionKey, await sign(made.prepared, session));
  };
  const orderOf = async (key: string) => (await sim.orderByClientId(account, venueClientOrderId(sim.venue.id, key))).value;
  const position = async () => (await sim.positions(account)).value.find((p) => p.symbol === ETH && p.size !== ZERO) ?? null;
  const resting = async () => (await sim.openOrders(account)).value.filter((o) => o.symbol === ETH);
  const pass = async () => {
    clock += 60_000;
    vi.setSystemTime(clock);
    await exits.tick();
  };
  const approveEngine = async () => {
    const approval = await protections.prepareAgent(person, owner);
    return door.submit(person, approval.actionKey, await sign(approval.prepared));
  };
  return {
    person,
    owner,
    agent,
    account,
    door,
    store,
    exits,
    exitStore,
    told,
    protections,
    plan,
    sent,
    hidden,
    venueSays,
    stale,
    looks,
    others,
    base,
    bySession,
    byWallet,
    sign,
    session,
    send,
    confirm,
    enter,
    wallets,
    orderOf,
    position,
    resting,
    pass,
    approveEngine,
  };
}

const plain = (over: Partial<PlaceUserOrderIntent>): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: ETH,
  side: 'buy',
  type: 'market',
  amount: a('1'),
  price: a('3010'),
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: 'unused',
  builderFee: null,
  ...over,
});
const LIMIT = { type: 'limit', price: a('3000'), timeInForce: 'GTC' } as const;
const WORST = { 2850: '2565', 3200: '2880', 2900: '2610', 3050: '2745' } as Record<string, string>;
function group(
  base: string,
  entry: Partial<PlaceUserOrderIntent> = {},
  at: { stop_loss?: string; take_profit?: string } = { stop_loss: '2850', take_profit: '3200' },
): PlaceUserOrdersIntent {
  const opens = plain({ clientOrderKey: `${base}:entry`, ...entry });
  const exits = (['stop_loss', 'take_profit'] as const).flatMap((role) => {
    const trigger = at[role];
    if (!trigger) return [];
    return [
      plain({
        side: 'sell',
        amount: opens.amount,
        price: a(WORST[trigger]!),
        reduceOnly: true,
        clientOrderKey: `${base}:${role}`,
        parentClientOrderKey: opens.clientOrderKey,
        trigger: { role, source: 'mark', price: a(trigger) },
      }),
    ];
  });
  return { kind: 'place_orders', actionKey: base, orders: [opens, ...exits] };
}

async function sellInto(size: string) {
  const account = { venueId: sim.venue.id, owner: other, subAccount: null };
  const signer = { role: 'owner' as const, address: other };
  runs += 1;
  sim.deposit(account, 'USDC', a('100000'), `chain:entry-with-exits:other:${runs}`);
  sim.testApplyUnsigned(account, signer, { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' });
  const sold = sim.testApplyUnsigned(
    account,
    signer,
    plain({ side: 'sell', type: 'limit', amount: a(size), price: a('3000'), clientOrderKey: `order:${other}:${runs}` }),
  );
  expect(sold).toMatchObject({ accepted: true, order: { status: 'filled' } });
}

describe('an entry whose take profit and stop loss leave in one signed action', { timeout: 60_000 }, () => {
  // Catches: the stop sent a request after the entry again, or a second Confirm opening a second position or a second stop; both
  // are rows the venue accepts, so only counting what it holds shows them.
  it('session key, market entry: one signature, the exits stand from the fill, each under its own client id; Confirm again changes nothing', async () => {
    const t = await trader();
    const intent = group(t.base);
    const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent });
    expect(made.prepared.venueClientOrderId).toBe(venueClientOrderId(sim.venue.id, `${t.base}:entry`));
    const signature = await t.sign(made.prepared, t.session);
    const before = t.sent.length;
    const first = await t.door.submit(t.person, made.actionKey, signature);
    expect(t.sent.length - before).toBe(1);
    const [entry, stop, target] = legsOf(first.outcome);
    expect(entry).toMatchObject({ accepted: true, order: { status: 'filled', filled: a('1') } });
    for (const leg of [stop, target])
      expect(leg).toMatchObject({ accepted: true, order: { status: 'open', reduceOnly: true, amount: a('1') } });

    expect(await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent })).toMatchObject({ reused: true, signed: true });
    expect(await t.door.submit(t.person, made.actionKey, signature)).toMatchObject({ replayed: true, outcome: first.outcome });
    expect(t.sent.length - before).toBe(1);
    expect(await t.position()).toMatchObject({ side: 'long', size: a('1') });
    expect((await t.resting()).map((o) => o.trigger?.role).sort()).toEqual(['stop_loss', 'take_profit']);

    expect((await t.protections.list(t.person, t.owner)).map((v) => [v.kind, v.status, v.triggerPrice, v.quantity]).sort()).toEqual([
      ['stop_loss', 'armed', '2850', '1'],
      ['take_profit', 'armed', '3200', '1'],
    ]);
    expect((await t.door.placedOrderKeys(t.person, t.account)).map((k) => k.clientOrderKey)).toEqual(
      intent.orders.map((o) => o.clientOrderKey),
    );
    expect(await t.exitStore.waiting()).toEqual([]);

    sim.setMark(ETH, a('2840'));
    expect(await t.position()).toBeNull();
    expect(await t.orderOf(`${t.base}:stop_loss`)).toMatchObject({ status: 'filled' });
  });

  // Catches: the wallet's own signature refused on the new action, for a trader who has no session key.
  // Catches: opening the session key to orders signed together that are neither an entry with its exits nor a reverse, whose open is no
  // larger than its close; an agent account signs each order under its cap. All are the same intent kind, so no type tells them apart.
  it('a session key signs no other pair, and an agent account signs no group', async () => {
    const t = await trader();
    const pair: PlaceUserOrdersIntent = {
      kind: 'place_orders',
      actionKey: t.base,
      orders: [plain({ clientOrderKey: `${t.base}:close`, reduceOnly: true }), plain({ clientOrderKey: `${t.base}:open`, amount: a('2') })],
    };
    const refusal = { code: 'trade.venue_together_owner_only', status: 403 };
    await expect(t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: pair })).rejects.toMatchObject(refusal);
    await expect(
      t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base) }, { agentAccount: true }),
    ).rejects.toMatchObject(refusal);
    expect(await t.store.find(t.person.userId, t.base)).toBeNull();
  });

  // Catches: signing an exit at a price the review never showed, or one the venue fires or refuses the moment the entry fills; the
  // venue answers both only after the entry has filled.
  it.each([
    ['a stop above the mark of a long', {}, { stop_loss: '3050' }, 'trade.protection_wrong_side'],
    ['a target below the mark of a long', {}, { take_profit: '2900' }, 'trade.protection_wrong_side'],
    ['a stop above the limit a long waits at', { ...LIMIT, price: a('2800') }, { stop_loss: '2850' }, 'trade.protection_wrong_side'],
  ] as const)('%s is refused before anything is signed', async (_what, entry, at, code) => {
    const t = await trader();
    await expect(t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base, entry, at) })).rejects.toMatchObject(
      { code },
    );
    expect(await t.store.find(t.person.userId, t.base)).toBeNull();
  });

  // Catches: the service and the app rounding a worst price differently, so every Confirm with exits is refused; the app pins the same
  // figures in apps/customer/src/features/trade/screen/futures/exits-with-entry.test.ts, and no type holds the two together.
  it.each([
    ['sell', '85000', '1', 1000, '76500'],
    ['buy', '95000', '1', 1000, '104500'],
    ['sell', '2850.5', '0.1', 1000, '2565.5'],
    ['buy', '0.012345', '0.000001', 1000, '0.013579'],
    ['sell', '1.2345', '0.0001', 1, '1.2344'],
    ['sell', '0.0002', '0.0001', 1000, '0.0001'],
  ] as const)('%s %s, tick %s, %i bps: worst %s', (side, trigger, tick, closeSlippageBps, worst) => {
    expect(stopWorstPrice(side, { from: a(trigger), tick: a(tick), closeSlippageBps })).toBe(a(worst));
  });

  // Catches: the worst price of an exit changed between review and signature, by our setting or by the app, and signed unseen.
  it('an exit whose worst price is not the one our tolerance gives is refused: review it again', async () => {
    const t = await trader();
    const intent = group(t.base, {}, { stop_loss: '2850' });
    const [entry, stop] = intent.orders;
    await expect(
      t.door.prepare(t.person, {
        owner: t.owner,
        signer: t.bySession,
        intent: { ...intent, orders: [entry!, { ...stop!, price: a('2560') }] },
      }),
    ).rejects.toMatchObject({ code: 'trade.venue_exit_price_changed', status: 409, message: expect.stringContaining('2565') });
  });

  // Catches: a reduce-only order, a spot-sized exit or a second stop carried into the action; the venue would take some of them.
  it.each([
    ['a reduce-only entry', (i: PlaceUserOrdersIntent) => [{ ...i.orders[0]!, reduceOnly: true }, i.orders[1]!]],
    ['an exit of another size', (i: PlaceUserOrdersIntent) => [i.orders[0]!, { ...i.orders[1]!, amount: a('0.5') }]],
    ['two stops', (i: PlaceUserOrdersIntent) => [...i.orders, { ...i.orders[1]!, clientOrderKey: `${i.actionKey}:stop_loss_2` }]],
  ])('%s is refused', async (_what, change) => {
    const t = await trader();
    const intent = group(t.base, {}, { stop_loss: '2850' });
    await expect(
      t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: { ...intent, orders: change(intent) } }),
    ).rejects.toMatchObject({ code: 'trade.venue_request_invalid' });
  });

  // Catches: two targets signed for a venue that takes one, which would say so only after the wallet has signed.
  it('two targets are refused before anybody signs where the venue takes one', async () => {
    const t = await trader();
    const intent = group(t.base, {}, { take_profit: '3200' });
    const [entry, target] = intent.orders;
    const half = { ...target!, amount: entry!.amount / 2n };
    await expect(
      t.door.prepare(t.person, {
        owner: t.owner,
        signer: t.bySession,
        intent: { ...intent, orders: [entry!, half, { ...half, clientOrderKey: `${intent.actionKey}:t2:take_profit` }] },
      }),
    ).rejects.toMatchObject({ code: 'trade.venue_several_targets_not_offered', status: 409 });
    expect(venueStatusSchema.parse(encodeVenueWire(await t.door.status()))).toMatchObject({ severalTargets: false });
  });

  // Catches: a coupon spent once per leg, or legs at two builder fees in an action that carries only one; each leg alone is valid.
  it('one action, one builder fee: a discount is taken once and every leg carries it', async () => {
    const coupons = new FixedFeeSaver({ voucherId: 'vch_test_exits', code: 'TEST-SAVER', discountBps: 5000 }, 3);
    const t = await trader({ feeDiscounts: { rankBps: async () => 0, coupons } });
    const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base) });
    if (made.prepared.intent.kind !== 'place_orders') throw new Error('expected the group');
    expect(made.prepared.intent.orders.map((o) => o.builderFee?.feeBps)).toEqual([a('0.5'), a('0.5'), a('0.5')]);
    expect(coupons.calls.filter((c) => c.mode === 'take').map((c) => c.orderKey)).toEqual([`${t.base}:entry`]);
    expect(await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base) })).toMatchObject({
      reused: true,
      prepared: { digest: made.prepared.digest },
    });
  });

  // Catches: an entry shown protected when the venue refused its stop, or undone because of it; the answer as a whole is "accepted".
  it('the entry fills and its stop is refused: said leg by leg, and one press sets the missing stop on what filled', async () => {
    const t = await trader();
    const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base) });
    sim.setMark(ETH, a('2840'));
    const sent = await t.door.submit(t.person, made.actionKey, await t.sign(made.prepared, t.session));
    const [entry, stop, target] = legsOf(sent.outcome);
    expect(entry).toMatchObject({ accepted: true, order: { status: 'filled' } });
    expect(stop).toMatchObject({ accepted: false, refusal: { code: 'venue_rejected' } });
    expect(target).toMatchObject({ accepted: true });
    expect((await t.protections.list(t.person, t.owner)).map((v) => v.kind)).toEqual(['take_profit']);
    const set = await t.protections.create(
      t.person,
      {
        owner: t.owner,
        symbol: ETH,
        side: 'sell',
        kind: 'stop_loss',
        quantity: '1',
        triggerPrice: '2700',
        triggerSource: 'mark',
        clientOrderId: 'set-again',
        attachTo: `${t.base}:entry`,
        signer: t.bySession,
      },
      'DE',
    );
    if (set.restsOn !== 'venue') throw new Error('expected the venue');
    expect((await t.door.submit(t.person, set.actionKey, await t.sign(set.prepared, t.session))).outcome).toMatchObject({ accepted: true });
    expect((await t.resting()).filter((o) => o.trigger?.role === 'stop_loss')).toHaveLength(1);
  });

  // Catches: a stop shown as armed that protects nothing, because the order it was signed with only made a position smaller; the
  // venue takes it, and only what it would close shows it.
  it('an order that only makes a position smaller takes no exits, and one that turns it round does', async () => {
    const t = await trader();
    await t.wallets(plain({ clientOrderKey: `${t.base}-held` }));
    const short = (size: string) => {
      const { orders, ...rest } = group(t.base, { side: 'sell', price: a('2990'), amount: a(size) }, {});
      const [entry] = orders;
      const exit = plain({
        amount: a(size),
        price: stopWorstPrice('buy', { from: a('3150'), tick: a('0.1'), closeSlippageBps: CLOSE_BPS }),
        reduceOnly: true,
        clientOrderKey: `${t.base}:stop_loss`,
        parentClientOrderKey: entry!.clientOrderKey,
        trigger: { role: 'stop_loss', source: 'mark', price: a('3150') },
      });
      return { ...rest, orders: [entry!, exit] };
    };
    for (const size of ['0.4', '1'])
      await expect(t.enter(short(size))).rejects.toMatchObject({ code: 'trade.venue_exits_protect_nothing', status: 400 });
    expect(await t.position()).toMatchObject({ side: 'long', size: a('1') });
    expect((await t.enter(short('2'))).outcome).toMatchObject({ accepted: true });
    expect(await t.position()).toMatchObject({ side: 'short', size: a('1') });
  });

  // Catches: exits kept, or cover left waiting, for an entry the venue refused.
  it.each([
    ['market', { price: a('2000') }, []],
    ['limit', LIMIT, ['refuse']],
  ] as const)('a %s entry the venue refuses leaves no position, no exit and nothing for our engine', async (_kind, entry, plan) => {
    const t = await trader();
    t.plan.push(...plan);
    const sent = await t.enter(group(t.base, entry));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: false });
    expect(await t.position()).toBeNull();
    expect(await t.resting()).toEqual([]);
    expect(await t.exitStore.waiting()).toEqual([]);
  });

  describe('an answer that never came', () => {
    // Catches: a lost answer re-sent as a new order: a second position. The venue would accept it, so only the count shows it.
    it('landed: every leg is read back by its own client id and nothing is sent again', async () => {
      const t = await trader();
      const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base) });
      const signature = await t.sign(made.prepared, t.session);
      const before = t.sent.length;
      t.plan.push('land_then_lose');
      expect((await t.door.submit(t.person, made.actionKey, signature)).outcome).toMatchObject({ definite: false });
      clock += 31_000;
      vi.setSystemTime(clock);
      const read = await t.door.submit(t.person, made.actionKey, signature);
      expect(legsOf(read.outcome)).toMatchObject([
        { accepted: true, order: { status: 'filled' } },
        { accepted: true, order: { trigger: { role: 'stop_loss' } } },
        { accepted: true, order: { trigger: { role: 'take_profit' } } },
      ]);
      expect(t.sent.length - before).toBe(1);
      expect(await t.position()).toMatchObject({ size: a('1') });
    });

    // Catches: an action that never reached the venue called done or lost, or signed anew under another id.
    it('never landed: the same signed bytes go again, and one position and one stop come of it', async () => {
      const t = await trader();
      const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base) });
      const signature = await t.sign(made.prepared, t.session);
      const before = t.sent.length;
      t.plan.push('lose');
      expect((await t.door.submit(t.person, made.actionKey, signature)).outcome).toMatchObject({ definite: false });
      expect(await t.position()).toBeNull();
      clock += 31_000;
      vi.setSystemTime(clock);
      expect(legsOf((await t.door.submit(t.person, made.actionKey, signature)).outcome)).toHaveLength(3);
      expect(t.sent.slice(before).map((p) => p.digest)).toEqual([made.prepared.digest, made.prepared.digest]);
      expect(await t.position()).toMatchObject({ size: a('1') });
      expect((await t.resting()).filter((o) => o.trigger?.role === 'stop_loss')).toHaveLength(1);
    });

    // Catches: an exit the venue has no record of reported as standing, or reported missing in the first seconds, while the venue's
    // reads still trail its fills.
    it('landed with an exit the venue has no record of: unknown first, then said missing, never standing', async () => {
      const t = await trader();
      const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base) });
      const signature = await t.sign(made.prepared, t.session);
      t.hidden.add(venueClientOrderId(sim.venue.id, `${t.base}:stop_loss`).toLowerCase());
      t.plan.push('land_then_lose', 'lose');
      await t.door.submit(t.person, made.actionKey, signature);
      clock += 31_000;
      vi.setSystemTime(clock);
      expect((await t.door.submit(t.person, made.actionKey, signature)).outcome).toMatchObject({ definite: false });
      clock += 61_000;
      vi.setSystemTime(clock);
      const [entry, stop, target] = legsOf((await t.door.submit(t.person, made.actionKey, signature)).outcome);
      expect(entry).toMatchObject({ accepted: true });
      expect(stop).toMatchObject({ accepted: false, refusal: { code: 'unknown_order' } });
      expect(target).toMatchObject({ accepted: true });
    });

    // Catches: a stop that stands recorded for good as refused because the wallet was asked most of a minute before the send: the venue's
    // read of it still trails, and the wrong answer is a well-typed one that every later Confirm repeats.
    it('landed after a long wallet prompt: the exits get their minute from the send, not from the review', async () => {
      const t = await trader();
      const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base) });
      const signature = await t.sign(made.prepared, t.session);
      const stop = venueClientOrderId(sim.venue.id, `${t.base}:stop_loss`).toLowerCase();
      const before = t.sent.length;
      clock += 55_000;
      vi.setSystemTime(clock);
      t.hidden.add(stop);
      t.plan.push('land_then_lose');
      await t.confirm(made.actionKey, signature);
      clock += 6_000;
      vi.setSystemTime(clock);
      expect((await t.confirm(made.actionKey, signature)).outcome).toMatchObject({ definite: false });
      expect(t.sent.length - before).toBe(1);
      t.hidden.delete(stop);
      expect(legsOf((await t.confirm(made.actionKey, signature)).outcome)).toMatchObject([
        { accepted: true },
        { accepted: true },
        { accepted: true },
      ]);
    });
  });

  describe('a limit entry that rests', () => {
    // The stops a test leaves standing go off here, or they would sell into the next trader's entry.
    afterEach(() => {
      sim.setMark(ETH, a('2840'));
      sim.setMark(ETH, a('3000'));
    });
    const waiting = async (t: Awaited<ReturnType<typeof trader>>) => {
      const sent = await t.enter(group(t.base, LIMIT));
      expect(legsOf(sent.outcome)).toMatchObject([
        { order: { status: 'open' } },
        { order: { status: 'open', waitsForEntry: true } },
        { order: { status: 'open', waitsForEntry: true } },
      ]);
      expect(await t.exitStore.waiting()).toHaveLength(2);
      return sent;
    };
    const stopSizes = async (t: Awaited<ReturnType<typeof trader>>) =>
      (await t.resting()).filter((o) => o.trigger?.role === 'stop_loss').map((o) => [o.amount, o.waitsForEntry === true]);

    // Catches: a part that filled left with no stop because the venue's own exits wait for the whole entry, or two stops on one
    // position once it has filled; the venue takes both, and only fills in parts show it.
    it('our engine covers each part, and hands over to the venue once the whole entry has filled', async () => {
      const t = await trader();
      await waiting(t);
      await t.approveEngine();
      await sellInto('0.4');
      await t.pass();
      expect(await stopSizes(t)).toEqual([
        [a('1'), true],
        [a('0.4'), false],
      ]);
      await sellInto('0.6');
      await t.pass();
      expect(await stopSizes(t)).toEqual([[a('1'), false]]);
      expect([...t.exitStore.rows.values()].map((r) => r.status)).toEqual(['set', 'set']);
      sim.setMark(ETH, a('2840'));
      expect(await t.position()).toBeNull();
    });

    describe('while many people wait for one address (project-state#5781)', () => {
      const watched = (t: Awaited<ReturnType<typeof trader>>) => {
        const heard: Parameters<typeof t.door.watchPublicTrades>[1][] = [];
        vi.spyOn(t.door, 'watchPublicBook').mockRejectedValue(new Error('TEST no book'));
        vi.spyOn(t.door, 'watchPublicTrades').mockImplementation(async (_symbol, listener) => {
          heard.push(listener);
          return () => undefined;
        });
        const trades = (price: string) =>
          heard
            .at(-1)
            ?.onTrades(
              [{ symbol: ETH, tradeId: price, price: a(price), amount: a('0.4'), takerSide: 'sell', tradedAt: new Date(clock) }],
              true,
            );
        return { trades, heard };
      };
      const seconds = async (t: Awaited<ReturnType<typeof trader>>, n: number) => {
        for (let i = 0; i < n; i += 1) {
          clock += 1_000;
          vi.setSystemTime(clock);
          await t.exits.tick();
        }
      };

      // Catches: a part that filled and waits for its stop behind our own looks at accounts.
      it('a part that fills gets its stop also when our other jobs have used up their room', async () => {
        const t = await trader();
        const { trades } = watched(t);
        await waiting(t);
        await t.approveEngine();
        await seconds(t, 1);
        t.others.spentAll = true;
        await seconds(t, 35);
        await sellInto('0.4');
        trades('3000');
        await seconds(t, 6);
        expect(await stopSizes(t)).toEqual([
          [a('1'), true],
          [a('0.4'), false],
        ]);
      });

      // Catches: a part that stays bare for half a minute because the first look after its trade still got the answer from before it.
      it('looks again within seconds when the first look was too early to see the fill', async () => {
        const t = await trader();
        const { trades } = watched(t);
        await waiting(t);
        await t.approveEngine();
        await seconds(t, 7);
        const id = venueClientOrderId(sim.venue.id, `${t.base}:entry`).toLowerCase();
        t.stale.set(id, await sim.orderByClientId(t.account, id));
        await sellInto('0.4');
        trades('3000');
        await seconds(t, 1);
        t.stale.clear();
        await seconds(t, 6);
        expect(await stopSizes(t)).toContainEqual([a('0.4'), false]);
      });

      // Catches: looking seldom because the book still comes, while nobody hears the trades that fill a part.
      it('looks as often as before while only the book comes', async () => {
        const t = await trader();
        let book: Parameters<typeof t.door.watchPublicBook>[2] | undefined;
        vi.spyOn(t.door, 'watchPublicTrades').mockImplementation(async (_symbol, listener) => {
          listener.onRefusal({ venueId: sim.venue.id, code: 'venue_down', detail: 'TEST no room for another stream' });
          return () => undefined;
        });
        vi.spyOn(t.door, 'watchPublicBook').mockImplementation(async (_symbol, _depth, listener) => {
          book = listener;
          return () => undefined;
        });
        await waiting(t);
        await seconds(t, 1);
        const far = await sim.book(ETH, 1);
        book?.onBook({ ...far, value: { ...far.value, asks: [{ price: a('3050'), amount: a('1') }] }, test: true });
        t.looks.length = 0;
        await seconds(t, 30);
        expect(t.looks.length).toBeGreaterThanOrEqual(6);
      });

      // Catches: every waiting entry asking every five seconds, which alone filled the minute with a dozen people.
      it('asks seldom while its price is away, and as often as before when nobody hears the trades', async () => {
        const t = await trader();
        const { trades, heard } = watched(t);
        await waiting(t);
        await t.approveEngine();
        await seconds(t, 1);
        const asked = async () => {
          t.looks.length = 0;
          await seconds(t, 60);
          return t.looks.length;
        };
        trades('3050');
        const quiet = await asked();
        heard.at(-1)?.onRefusal({ venueId: sim.venue.id, code: 'venue_down', detail: 'TEST the stream is away' });
        const unheard = await asked();
        expect([quiet, unheard]).toEqual([2, 12]);
      });
    });

    // Catches: an entry that rests while our engine never learned of its stop, because saving that came after the send and failed:
    // the answer was a plain success and nothing said the parts had no cover.
    it('is not sent while our engine cannot keep its exits, and the same Confirm sends it once it can', async () => {
      const t = await trader();
      await t.approveEngine();
      const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: group(t.base, LIMIT) });
      const signature = await t.sign(made.prepared, t.session);
      const before = t.sent.length;
      const down = vi.spyOn(t.exitStore, 'createOnce').mockRejectedValue(new Error('TEST the database is away'));
      await expect(t.confirm(made.actionKey, signature)).rejects.toThrow('the database is away');
      expect(t.sent.length).toBe(before);
      down.mockRestore();
      await t.confirm(made.actionKey, signature);
      await sellInto('0.4');
      await t.pass();
      expect(await stopSizes(t)).toEqual([
        [a('1'), true],
        [a('0.4'), false],
      ]);
    });

    // Catches: a part left with no stop because the venue's answer to its entry was lost and nobody pressed Confirm again.
    it('covers a part of an entry whose answer never came', async () => {
      const t = await trader();
      await t.approveEngine();
      t.plan.push('land_then_lose');
      expect((await t.enter(group(t.base, LIMIT))).outcome).toMatchObject({ definite: false });
      await sellInto('0.4');
      await t.pass();
      expect(await stopSizes(t)).toEqual([
        [a('1'), true],
        [a('0.4'), false],
      ]);
    });

    // Catches: our engine asking the venue for ever about an entry that never reached it, or giving up on one the venue did take
    // because a single read missed it.
    it('stops asking after an entry that never landed once its signature has run out, never after one the venue took', async () => {
      const t = await trader();
      t.plan.push('lose');
      await t.enter(group(t.base, LIMIT));
      await t.pass();
      expect(await t.exitStore.waiting()).toHaveLength(2);
      const taken = await trader();
      await waiting(taken);
      taken.hidden.add(venueClientOrderId(sim.venue.id, `${taken.base}:entry`).toLowerCase());
      clock += 49 * 3_600_000;
      await t.pass();
      await taken.pass();
      expect([...t.exitStore.rows.values()].map((r) => r.status)).toEqual(['cancelled', 'cancelled']);
      expect(await taken.exitStore.waiting()).toHaveLength(2);
    });

    // Catches: a part said to be covered by an exit that still waits, for a trader who never let our engine sign.
    it('without the permission the part that filled is said to have no stop, and the whole fill needs none', async () => {
      const t = await trader();
      await waiting(t);
      await sellInto('0.4');
      await t.pass();
      expect((await t.exits.list(t.person, t.owner)).exits).toMatchObject([
        { kind: 'stop_loss', status: 'waiting', unprotected: '0.4', venueHolds: true },
        { kind: 'take_profit', status: 'waiting', unprotected: '0.4', venueHolds: true },
      ]);
      expect(await t.protections.list(t.person, t.owner)).toEqual([]);
      await sellInto('0.6');
      await t.pass();
      expect(await stopSizes(t)).toEqual([[a('1'), false]]);
      expect((await t.exits.list(t.person, t.owner)).exits).toEqual([]);
    });

    // Catches: a part closed at once because the price had already passed its stop, then closed a second time by the exits the venue
    // holds for the whole entry, or a trader told that it failed. The venue cancels the entry that rests, because the close meets it.
    it('a part whose stop had already passed is closed once, and nothing of the group stays behind', async () => {
      // Stops other tests left standing would fire at 2,840 and sell into this trader's resting entry, so they go first.
      sim.setMark(ETH, a('2840'));
      sim.setMark(ETH, a('3000'));
      await seedTestVenueUnsigned(sim);
      const t = await trader();
      await waiting(t);
      await t.approveEngine();
      await sellInto('0.4');
      sim.setMark(ETH, a('2840'));
      for (let i = 0; i < 3; i += 1) await t.pass();
      expect(await t.position()).toBeNull();
      expect(await t.resting()).toEqual([]);
      expect(t.sent.filter((p) => p.intent.kind === 'place_order').map((p) => p.intent)).toMatchObject([
        { amount: a('0.4'), side: 'sell', reduceOnly: true, clientOrderKey: expect.stringContaining('protection:') },
      ]);
      expect([...t.exitStore.rows.values()].map((r) => [r.kind, r.status])).toEqual([
        ['stop_loss', 'set'],
        ['take_profit', 'cancelled'],
      ]);
      expect(t.told).toEqual([]);
    });

    // Catches: exits left behind for an entry the trader cancelled, or the filled part losing the stop our engine set on it.
    it('cancelled after a part filled: the waiting exits end with it and the stop on the part stays', async () => {
      const t = await trader();
      await waiting(t);
      await t.approveEngine();
      await sellInto('0.4');
      await t.pass();
      const made = await t.door.prepare(t.person, {
        owner: t.owner,
        signer: t.bySession,
        intent: { kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}:entry` },
      });
      expect((await t.door.submit(t.person, made.actionKey, await t.sign(made.prepared, t.session))).outcome).toMatchObject({
        accepted: true,
      });
      await t.pass();
      expect(await stopSizes(t)).toEqual([[a('0.4'), false]]);
      expect([...t.exitStore.rows.values()].map((r) => r.status)).toEqual(['set', 'set']);
    });

    // Catches: an exit the person took off while it waited set again by our engine when the entry fills, because only the cancel of an
    // entry was looked at; the venue takes it, so only the orders that stand show it. The other exit has to stay.
    it.each(
      (['stop_loss', 'take_profit'] as const).flatMap((role) =>
        (['said', 'lost'] as const).flatMap((answer) => [false, true].map((afterPart) => ({ role, answer, afterPart }))),
      ),
    )(
      '$role taken off alone, answer $answer, after a part filled $afterPart: nothing sets it again',
      async ({ role, answer, afterPart }) => {
        const t = await trader();
        await waiting(t);
        await t.approveEngine();
        const standing = async (which: string) =>
          (await t.resting()).filter((o) => o.trigger?.role === which && exitProtectsNow(o)).map((o) => formatAmount(o.remaining));
        const other = role === 'stop_loss' ? 'take_profit' : 'stop_loss';
        if (afterPart) {
          await sellInto('0.4');
          await t.pass();
          expect([await standing(role), await standing(other)]).toEqual([['0.4'], ['0.4']]);
        }
        if (answer === 'lost') t.plan.push('land_then_lose');
        await t.enter({ kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}:${role}` });
        expect(await t.orderOf(`${t.base}:${role}`)).toMatchObject({ status: 'canceled' });
        await sellInto('0.3');
        await t.pass();
        expect(await standing(role)).toEqual(afterPart ? ['0.4'] : []);
        expect((await standing(other)).reduce((sum, size) => sum + a(size), 0n)).toBe(a(afterPart ? '0.7' : '0.3'));
        await sellInto(afterPart ? '0.3' : '0.7');
        await t.pass();
        await t.pass();
        // The stop a part got while the exit still waited is an order of its own, which nobody took off.
        expect(await standing(role)).toEqual(afterPart ? ['0.4'] : []);
        expect(await standing(other)).toEqual(['1']);
        expect([...t.exitStore.rows.values()].map((r) => [r.kind, r.status]).sort()).toEqual(
          [
            [role, 'cancelled'],
            [other, 'set'],
          ].sort(),
        );
      },
    );

    // Catches: protection dropped for a cancel that never took hold.
    it.each(['refuse', 'lose'] as const)('a cancel of the waiting stop that did not go through (%s) keeps the cover', async (how) => {
      const t = await trader();
      await waiting(t);
      await t.approveEngine();
      t.plan.push(how);
      await t.enter({ kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}:stop_loss` });
      await sellInto('0.4');
      await t.pass();
      expect(await stopSizes(t)).toEqual([
        [a('1'), true],
        [a('0.4'), false],
      ]);
    });

    // Catches: on a venue that gives no reason, an exit that left with its entry taken for one the person cancelled, or the reverse.
    it.each([
      { taken: true, covered: false },
      { taken: false, covered: true },
    ])('the last part of a cancelled entry, no reason given, its stop taken off: $taken', async ({ taken, covered }) => {
      const t = await trader();
      t.venueSays.why = false;
      await waiting(t);
      await t.approveEngine();
      await sellInto('0.4');
      for (const leg of taken ? ['stop_loss', 'entry'] : ['entry'])
        await t.send({ kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}:${leg}` });
      await t.pass();
      expect(await stopSizes(t)).toEqual(covered ? [[a('0.4'), false]] : []);
      expect((await t.resting()).filter((o) => o.trigger?.role === 'take_profit').map((o) => o.amount)).toEqual([a('0.4')]);
    });

    // Catches: a part left with no stop because its entry was cancelled while our engine was setting that stop: the exits that left with
    // it read as cancelled, and the entry as read before still rests.
    it('an entry cancelled while the stop of its part is being set, no reason given: the stop is still set', async () => {
      const t = await trader();
      t.venueSays.why = false;
      await waiting(t);
      await t.approveEngine();
      await sellInto('0.4');
      const kept = t.exitStore.setUnprotected.bind(t.exitStore);
      vi.spyOn(t.exitStore, 'setUnprotected').mockImplementationOnce(async (id, amount) => {
        await t.send({ kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}:entry` });
        await kept(id, amount);
      });
      await t.pass();
      expect(await t.orderOf(`${t.base}:entry`)).toMatchObject({ status: 'canceled', filled: a('0.4') });
      expect(await stopSizes(t)).toEqual([[a('0.4'), false]]);
      await t.pass();
      expect((await t.resting()).map((o) => [o.trigger?.role, o.amount]).sort()).toEqual([
        ['stop_loss', a('0.4')],
        ['take_profit', a('0.4')],
      ]);
    });

    // Catches: a cancel made at the venue itself, which we never signed, read from an entry that was kept from a moment ago: the stop
    // dropped for good because its entry had ended, or set again though only the stop was taken off.
    it.each([
      { leg: 'entry', covered: true },
      { leg: 'stop_loss', covered: false },
    ])('the $leg cancelled at the venue itself, no reason given and the entry read late', async ({ leg, covered }) => {
      const t = await trader();
      t.venueSays.why = false;
      await waiting(t);
      await t.approveEngine();
      await sellInto('0.4');
      const entryId = venueClientOrderId(sim.venue.id, `${t.base}:entry`).toLowerCase();
      t.stale.set(entryId, await sim.orderByClientId(t.account, entryId));
      applyUnsigned(sim, t.account, { kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}:${leg}` });
      await t.pass();
      expect(await stopSizes(t)).toEqual([]);
      expect((await t.exitStore.waiting()).map((row) => row.kind)).toContain('stop_loss');
      t.stale.clear();
      await t.pass();
      expect(await stopSizes(t)).toEqual(covered ? [[a('0.4'), false]] : []);
      expect([...t.exitStore.rows.values()].find((row) => row.kind === 'stop_loss')?.status).toBe(covered ? 'waiting' : 'cancelled');
    });

    // Catches: a changed price silently dropping the exits the trader reviewed: the venue does not say whether a change keeps them.
    it('is not changed while the venue holds its exits: refused in words, nothing sent', async () => {
      const t = await trader();
      await waiting(t);
      sim.declareAmendsInPlace(true);
      try {
        const actionKey = `change:${t.base}`;
        const intent = {
          kind: 'amend_order' as const,
          symbol: ETH,
          venueClientOrderId: venueClientOrderId(sim.venue.id, `${t.base}:entry`),
          amount: a('0.5'),
          price: a('3000'),
        };
        await expect(t.door.prepare(t.person, { owner: t.owner, signer: t.byWallet, actionKey, intent })).rejects.toMatchObject({
          code: 'trade.venue_order_holds_exits',
          status: 409,
        });
      } finally {
        sim.declareAmendsInPlace(false);
      }
    });

    // Catches: a waiting exit counted as the stop that stays, so the only real stop could be cancelled without a word.
    it('an exit that still waits is no stop: the only standing stop is not cancelled without asking', async () => {
      const t = await trader();
      await t.wallets(group(`${t.base}-held`, {}, { stop_loss: '2850' }));
      await waiting(t);
      await expect(
        t.door.prepare(t.person, {
          owner: t.owner,
          signer: t.byWallet,
          intent: { kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}-held:stop_loss` },
        }),
      ).rejects.toMatchObject({ code: 'trade.venue_stop_left_open' });
    });
  });

  // Catches: money or size out of nothing over a run of partial fills, refusals and repeats: more stop than one per entry, an exit
  // that opens a position, or cover above what filled.
  it('invariant: whatever fills, our standing stops cover no less than the position once a pass has run, and firing them leaves it flat', async () => {
    for (const parts of [['1'], ['0.3', '0.7'], ['0.2', '0.2', '0.6'], ['0.5']]) {
      await seedTestVenueUnsigned(sim);
      const t = await trader();
      await t.approveEngine();
      await t.enter(group(t.base, LIMIT, { stop_loss: '2850' }));
      for (const part of parts) {
        await sellInto(part);
        await t.pass();
        const held = (await t.position())!.size;
        const standing = (await t.resting()).filter((o) => o.trigger?.role === 'stop_loss' && !o.waitsForEntry);
        expect(standing.reduce((sum, o) => sum + o.remaining, 0n)).toBe(held);
      }
      sim.setMark(ETH, a('2840'));
      const failure = (await t.orderOf(`${t.base}:stop_loss`))?.trigger?.failure ?? null;
      expect({ parts, failure, position: await t.position() }).toEqual({ parts, failure: null, position: null });
      sim.setMark(ETH, a('3000'));
      await t.wallets({ kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}:entry` }, `cancel:${t.base}`);
    }
  });

  // Catches: today's path broken by the new one: an order with no exits, or a venue that takes no group.
});

describe('an entry that waits for its price: a breakout or a touch the venue holds', { timeout: 60_000 }, () => {
  beforeEach(() => sim.declareEntersOnTrigger(true));
  afterEach(() => sim.declareEntersOnTrigger(false));

  const waits = (t: Awaited<ReturnType<typeof trader>>, over: Partial<PlaceUserOrderIntent> = {}) =>
    plain({
      clientOrderKey: `${t.base}:entry`,
      price: a('3115.5'),
      trigger: { role: 'stop_loss', source: 'mark', price: a('3100') },
      ...over,
    });
  const at = (price: string, role: 'stop_loss' | 'take_profit') => ({ trigger: { role, source: 'mark' as const, price: a(price) } });

  // Catches: a breakout that opens now, twice, or without our fee, or one Confirm that signs a second order; each is a well-typed
  // answer, and only counting what the venue holds before and after the mark moves shows it.
  it.each(['session', 'wallet'] as const)(
    'signed by the %s: one order waits, locks nothing, and opens one position when the mark reaches it',
    async (by) => {
      const t = await trader();
      const [signer, key] = by === 'session' ? [t.bySession, t.session] : [t.byWallet, undefined];
      const intent = waits(t);
      const free = (await sim.balances(t.account)).value;
      const review = (await t.door.preview(t.person, t.owner, intent)).value;
      expect(review).toMatchObject({
        lock: { amount: a('624.813525') },
        atTrigger: { holds: { known: true, value: ZERO } },
        refusal: null,
      });
      const made = await t.door.prepare(t.person, { owner: t.owner, signer, intent });
      expect(made.prepared.builderFee).toMatchObject({ builder: BUILDER, feeBps: a('1') });
      const signature = await t.sign(made.prepared, key);
      const before = t.sent.length;
      const first = await t.door.submit(t.person, made.actionKey, signature);
      expect(first.outcome).toMatchObject({
        accepted: true,
        order: { status: 'open', reduceOnly: false, locked: ZERO, trigger: { state: 'waiting' } },
      });
      expect(await t.door.submit(t.person, made.actionKey, signature)).toMatchObject({ replayed: true });
      expect(t.sent.length - before).toBe(1);
      expect((await sim.balances(t.account)).value).toEqual(free);
      expect(await t.position()).toBeNull();
      sim.setMark(ETH, a('3100'));
      expect(await t.position()).toMatchObject({ side: 'long', size: a('1') });
      expect(await t.orderOf(`${t.base}:entry`)).toMatchObject({ status: 'filled', trigger: { state: 'triggered' } });
    },
  );

  // Catches: an order the trader meant for later filling at once, a worst price past the owner's cap, or an old venue asked for what
  // it can't hold; every one is a valid order on its own, so only a check against the mark and the venue stops it.
  it('refused before anything is signed, with the reason', async () => {
    const t = await trader();
    const refused = async (over: Partial<PlaceUserOrderIntent>, expected: Record<string, unknown>, by = t) => {
      const intent = waits(by, over);
      await expect(by.door.prepare(by.person, { owner: by.owner, signer: by.bySession, intent })).rejects.toMatchObject(expected);
      await expect(by.door.preview(by.person, by.owner, intent)).rejects.toMatchObject(expected);
    };
    const now = { code: 'trade.venue_entry_fires_now', status: 409 };
    await refused(
      { ...at('2900', 'stop_loss'), price: a('2914.5') },
      { ...now, message: expect.stringContaining('must be above the mark price') },
    );
    await refused(at('3100', 'take_profit'), { ...now, message: expect.stringContaining('must be below the mark price') });
    await refused({ side: 'sell', ...at('3000', 'stop_loss'), price: a('2985') }, now);
    await refused({ price: a('3115.6') }, { code: 'trade.venue.price_outside_protection' });
    await refused({ price: a('3099') }, { code: 'trade.venue_request_invalid' });
    sim.declareEntersOnTrigger(false);
    const elsewhere = await trader();
    await refused({}, { refusal: { code: 'not_offered', detail: expect.stringContaining('not offered by this venue') } }, elsewhere);
    expect(venueStatusSchema.parse(encodeVenueWire(await elsewhere.door.status()))).toMatchObject({ entersOnTrigger: false });
    expect(await t.store.find(t.person.userId, `${t.base}:entry`)).toBeNull();
  });

  // Catches: a sell breakout under a long counted as that position's stop, so its real stop can be taken off without a word; both are
  // waiting sell triggers, and only reduce-only tells them apart.
  it("is never a position's protection: the real stop can't be cancelled because of it, and it can't be moved as one", async () => {
    const t = await trader();
    await t.send(group(t.base, {}, { stop_loss: '2850' }));
    const entryKey = `${t.base}:below`;
    const sent = await t.wallets(waits(t, { clientOrderKey: entryKey, side: 'sell', price: a('2885.5'), ...at('2900', 'stop_loss') }));
    expect(sent.outcome).toMatchObject({ accepted: true });
    const cancel = { kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}:stop_loss` } as const;
    await expect(
      t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: cancel, actionKey: `cancel:${t.base}` }),
    ).rejects.toMatchObject({ code: 'trade.venue_stop_left_open' });
    const id = venueClientOrderId(sim.venue.id, entryKey);
    await expect(
      t.protections.move(t.person, { owner: t.owner, symbol: ETH, venueClientOrderId: id, triggerPrice: '2890', signer: t.bySession }),
    ).rejects.toMatchObject({ code: 'trade.trigger_not_resting' });
    expect((await t.wallets({ ...cancel, clientOrderKey: entryKey }, `cancel:${entryKey}`)).outcome).toMatchObject({ accepted: true });
  });
});

describe('an entry that waits for its price and brings its stop', { timeout: 60_000 }, () => {
  beforeEach(() => sim.declareEntersOnTrigger(true));
  afterEach(() => sim.declareEntersOnTrigger(false));

  const breakout = (t: Awaited<ReturnType<typeof trader>>, over: Partial<PlaceUserOrderIntent> = {}) =>
    plain({
      clientOrderKey: `${t.base}:entry`,
      price: a('3115.5'),
      trigger: { role: 'stop_loss', source: 'mark', price: a('3100') },
      exitsOnFill: [
        { role: 'stop_loss', source: 'mark', price: a('3000') },
        { role: 'take_profit', source: 'mark', price: a('3300') },
      ],
      ...over,
    });
  const guards = async (t: Awaited<ReturnType<typeof trader>>) =>
    (await t.resting())
      .filter((o) => o.reduceOnly)
      .map((o) => `${o.trigger?.role} ${formatAmount(o.amount)} at ${formatAmount(o.trigger?.price ?? ZERO)}`)
      .sort();

  // Catches: an entry that stands at the exchange although nobody would set its stop, which looks right until it fires.
  it('leaves only once its stop is kept, and only while we may set it', async () => {
    const t = await trader();
    const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: breakout(t) });
    const signature = await t.sign(made.prepared, t.session);
    const before = t.sent.length;
    await expect(t.door.submit(t.person, made.actionKey, signature)).rejects.toMatchObject({ code: 'trade.entry_exits_not_kept' });
    await expect(t.enter(breakout(t, { clientOrderKey: `${t.base}:two` }))).rejects.toMatchObject({
      code: 'trade.entry_exits_not_allowed',
    });
    expect(t.sent.length).toBe(before);
    expect(await t.resting()).toEqual([]);
    expect([...t.exitStore.rows.values()]).toEqual([]);
  });

  it('fires by itself, and its stop and target stand for what filled, whether or not the answer came back', async () => {
    for (const lost of [false, true]) {
      const t = await trader();
      await t.approveEngine();
      if (lost) t.plan.push('land_then_lose');
      const sent = await t.enter(breakout(t));
      expect(sent.outcome).toMatchObject(lost ? { definite: false } : { accepted: true, order: { trigger: { state: 'waiting' } } });
      expect((await t.exits.list(t.person, t.owner)).exits.map((one) => [one.kind, one.status, one.entryId])).toEqual(
        ['stop_loss', 'take_profit'].map((kind) => [kind, 'waiting', venueClientOrderId(sim.venue.id, `${t.base}:entry`)]),
      );
      await t.pass();
      expect(await guards(t)).toEqual([]);
      sim.setMark(ETH, a('3100'));
      expect(await t.position()).toMatchObject({ side: 'long', size: a('1') });
      await t.pass();
      expect(await guards(t)).toEqual(['stop_loss 1 at 3000', 'take_profit 1 at 3300']);
      await t.pass();
      expect(await guards(t)).toEqual(['stop_loss 1 at 3000', 'take_profit 1 at 3300']);
      expect([...t.exitStore.rows.values()].map((row) => row.status)).toEqual(['set', 'set']);
      sim.setMark(ETH, a('2999'));
      expect(await t.position()).toBeNull();
      sim.setMark(ETH, a('3000'));
    }
  });

  // Catches: looking seldom at an order the mark price sets off, which no trade on this market has to show (project-state#5781).
  it('gets its stop within seconds of firing while nobody traded at its price', async () => {
    const t = await trader();
    await t.approveEngine();
    vi.spyOn(t.door, 'watchPublicBook').mockResolvedValue(() => undefined);
    vi.spyOn(t.door, 'watchPublicTrades').mockResolvedValue(() => undefined);
    await t.enter(breakout(t));
    const seconds = async (n: number) => {
      for (let i = 0; i < n; i += 1) {
        clock += 1_000;
        vi.setSystemTime(clock);
        await t.exits.tick();
      }
    };
    await seconds(12);
    sim.setMark(ETH, a('3100'));
    await seconds(6);
    expect(await guards(t)).toEqual(['stop_loss 1 at 3000', 'take_profit 1 at 3300']);
  });

  it('closes at the market what a jump carried through both prices', async () => {
    const t = await trader();
    await t.approveEngine();
    await t.enter(breakout(t));
    sim.setMark(ETH, a('3105'));
    sim.setMark(ETH, a('2950'));
    expect(await t.position()).toMatchObject({ side: 'long', size: a('1') });
    await t.pass();
    expect(await t.position()).toBeNull();
    await t.pass();
    expect(await t.resting()).toEqual([]);
  });

  it('forgets the stop with an entry that was cancelled, refused or never arrived', async () => {
    const t = await trader();
    await t.approveEngine();
    await t.enter(breakout(t));
    const cancel = { kind: 'cancel_order', symbol: ETH, clientOrderKey: `${t.base}:entry` } as const;
    expect((await t.wallets(cancel, `cancel:${t.base}`)).outcome).toMatchObject({ accepted: true });
    await t.pass();
    t.plan.push('refuse');
    expect((await t.enter(breakout(t, { clientOrderKey: `${t.base}:b` }))).outcome).toMatchObject({ accepted: false });
    t.plan.push('lose');
    await t.enter(breakout(t, { clientOrderKey: `${t.base}:c` }));
    await t.pass();
    expect([...t.exitStore.rows.values()].map((row) => row.status)).toEqual([...Array(4).fill('cancelled'), 'waiting', 'waiting']);
    clock += 2 * 24 * 3_600_000;
    await t.pass();
    expect(await t.exits.waitingFor(t.person.userId, t.owner)).toBe(0);
    sim.setMark(ETH, a('3100'));
    expect(await t.position()).toBeNull();
  });

  it('takes the entry back before a freeze ends our key', async () => {
    const t = await trader();
    await t.approveEngine();
    await t.enter(breakout(t));
    await t.exits.settleForFreeze(t.person.userId, performance.now() + 5_000);
    expect(await t.resting()).toEqual([]);
    expect(await t.exits.waitingFor(t.person.userId, t.owner)).toBe(0);
  });

  it('refuses a stop on the wrong side of the price it gets in at, and exits on an order that waits for nothing', async () => {
    const t = await trader();
    const refused = async (over: Partial<PlaceUserOrderIntent>, words: string) =>
      expect(t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: breakout(t, over) })).rejects.toMatchObject({
        code: 'trade.venue_request_invalid',
        message: expect.stringContaining(words),
      });
    const exit = (role: 'stop_loss' | 'take_profit', price: string) => ({
      exitsOnFill: [{ role, source: 'mark' as const, price: a(price) }],
    });
    await refused(exit('stop_loss', '3100'), 'below the price it gets in at');
    await refused(exit('take_profit', '3100'), 'above the price it gets in at');
    await refused({ ...exit('stop_loss', '3060'), type: 'limit', timeInForce: 'GTC', price: a('3050') }, 'below the price it gets in at');
    await refused({ trigger: null }, 'waits for its price');
    await refused({ exitsOnFill: [] }, 'one stop loss');
  });
});

describe('entry-exits takeBackParts against the real practice exchange (project-state#5683)', { timeout: 60_000 }, () => {
  const ETH_COINS: readonly ListedCoin[] = [
    { coin: 'ETH', dex: null, szDecimals: 4, maxLeverage: 20, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 20 }] },
  ];

  async function practiceEntry(
    mode: 'native' | 'rapid' | 'lost' | 'offline' | 'refuse' | 'stale' | 'rest',
    older = '0',
    loseClose = false,
  ) {
    let clockMs = TEST_NOW_MS;
    const practiceStore = new PracticeStore(':memory:');
    const practice = new PracticeVenue({
      id: 'practice',
      displayName: 'Practice',
      appEnv: 'test',
      chainId: 421_614,
      deposit: null,
      clock: () => new Date(clockMs),
      store: practiceStore,
      markets: ETH_COINS,
      start: a('100000'),
      addresses: null,
      history: {
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async () => [],
        wideBook: async ({ coin }) => ({ coin, timeMs: clockMs, bids: [], asks: [] }),
      },
    });
    const setMarket = (bid: string, ask: string, mark: string, askSize = '500') => {
      practice.onBook({
        coin: 'ETH',
        timeMs: clockMs,
        bids: [{ px: bid, sz: '500' }],
        asks: [{ px: ask, sz: askSize }],
      });
      practice.onPrices({
        coin: 'ETH',
        mark,
        oracle: mark,
        dayOpen: mark,
        funding: null,
        openInterest: null,
        dayBaseVolume: null,
        dayVolume: null,
      });
    };
    setMarket('2999', '3000', '3000', '500');

    let cancelCalls = 0;
    const sentStops: string[] = [];
    let lose = mode === 'lost';
    let venue: UserVenue = practice;
    if (mode === 'native') {
      const endpoint = http.createServer(userVenueHandler(practice, { chainId: 421_614, deposit: null }));
      await new Promise<void>((done) => endpoint.listen(0, '127.0.0.1', done));
      onTestFinished(() => {
        endpoint.closeAllConnections();
        endpoint.close();
      });
      const at = endpoint.address();
      if (!at || typeof at === 'string') throw new Error('practice server did not start');
      venue = await HttpUserVenue.connect({ baseUrl: `http://127.0.0.1:${at.port}`, timeoutMs: 5000 });
    }
    const wrappedVenue = new Proxy(venue, {
      get(target, prop, receiver) {
        // Exercise the service handover on a venue that only signs the original whole-entry groups.
        if (mode !== 'native' && prop === 'venue') return { ...target.venue, protectsEachFill: undefined };
        if ((mode === 'offline' || mode === 'native') && (prop === 'watchBook' || prop === 'watchTrades')) return undefined;
        if (prop === 'submit') {
          return async (prepared: PreparedVenueAction, sig: VenueSignature) => {
            if (prepared.intent.kind === 'place_order' && prepared.intent.trigger) {
              sentStops.push(prepared.intent.clientOrderKey);
              if (mode === 'stale' && sentStops.length === 2) {
                return {
                  definite: true as const,
                  accepted: false as const,
                  asOf: new Date(clockMs),
                  refusal: { venueId: 'practice', code: 'feed_stale' as const, detail: 'TEST prices went away during signing' },
                };
              }
              if (mode === 'lost' && sentStops.length === 2) {
                clockMs += 25;
                practice.onTrades('ETH', [{ id: 'during-send', px: '2999', sz: '0.05', takerSide: 'sell', timeMs: clockMs }]);
              }
              if (lose) {
                lose = false;
                await target.submit(prepared, sig);
                return { definite: false as const, reason: 'connection_lost' as const };
              }
            }
            if (loseClose && prepared.intent.kind === 'place_order' && prepared.intent.reduceOnly && !prepared.intent.trigger) {
              loseClose = false;
              await target.submit(prepared, sig);
              return { definite: false as const, reason: 'connection_lost' as const };
            }
            if (mode === 'refuse' && prepared.intent.kind === 'cancel_order') {
              cancelCalls += 1;
              if (cancelCalls === 1) {
                return {
                  definite: true as const,
                  accepted: false as const,
                  refusal: { venueId: 'practice', code: 'venue_rejected' as const, detail: 'TEST: transient cancel refusal' },
                  asOf: new Date(clockMs),
                };
              }
              if (cancelCalls === 2) {
                return { definite: false as const, reason: 'connection_lost' as const };
              }
            }
            return target.submit(prepared, sig);
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    const user = '11111111-1111-4111-8111-999999990001';
    const person = {
      sub: user,
      userId: user,
      sid: '33333333-3333-4333-8333-999999990001',
      scopes: ['trade:read', 'trade:write'],
      tier: 'basic',
      mfa: false,
      expiresAt: new Date(TEST_NOW_MS + 90 * 24 * 3_600_000),
    } as Principal;
    const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet takeback practice')));
    const owner = wallet.address.toLowerCase();
    const acct: UserVenueAccount = { venueId: 'practice', owner, subAccount: null };
    const signOwner = async (prepared: PreparedVenueAction) => {
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return { digest: prepared.digest, signature, signedBy: owner };
    };

    const listings = new MemoryVenueListingStore();
    await listings.appendListing({
      venueId: 'practice',
      symbol: ETH,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:practice:${ETH}`,
      proposerId: 'TEST fixture',
      approverId: 'TEST fixture approval',
      executorId: 'TEST fixture',
      reason: 'TEST fixture listing',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const store = new InMemoryPreparedActionStore();
    const now = () => new Date(clockMs);
    const door = new UserVenueDoor({
      connect: async () => wrappedVenue,
      appEnv: 'test',
      store,
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      slippageCapBps: 500,
      closeSlippageBps: CLOSE_BPS,
      ordersPageMax: 100,
      now,
    });
    const keySeed = 'intafaced unit TEST takeback practice seed';
    const keys = new InMemoryServerAgentKeyStore();
    const exitStore = new InMemoryEntryExitStore();
    const startExits = () =>
      new VenueEntryExits({
        door,
        store: exitStore,
        watchPractice: mode !== 'refuse',
        keys: new ServerAgentKeys({ store: keys, keySeed, now }),
        notices: { failed: async () => undefined },
        closeSlippageBps: CLOSE_BPS,
        liveTier: async () => 'basic',
        freeze: new MemoryFreezeRead(),
        now,
      });
    const exits = startExits();
    const protections = new VenueProtections({
      door,
      store: new InMemoryEngineProtectionStore(),
      entryExits: exits,
      keys,
      keySeed,
      closeSlippageBps: CLOSE_BPS,
      liveTier: async () => 'basic',
      freeze: new MemoryFreezeRead(),
      now,
    });

    try {
      // Approve builder fee and protections engine agent.
      const feePrep = await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
        actionKey: `builder-fee:${owner}:takeback`,
      });
      expect((await door.submit(person, feePrep.actionKey, await signOwner(feePrep.prepared))).outcome).toMatchObject({ accepted: true });
      const agentPrep = await protections.prepareAgent(person, owner);
      expect((await door.submit(person, agentPrep.actionKey, await signOwner(agentPrep.prepared))).outcome).toMatchObject({
        accepted: true,
      });

      if (older !== '0') {
        const opened = await door.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: plain({ clientOrderKey: `order:${owner}:${ETH}:older`, amount: a(older) }),
        });
        expect((await door.submit(person, opened.actionKey, await signOwner(opened.prepared))).outcome).toMatchObject({
          accepted: true,
          order: { filled: a(older) },
        });
        clockMs += 25;
      }

      // Place a 1 ETH limit buy entry at 3000 with an attached stop-loss at 2850, while only 0.5 ETH is on the ask book so it partially fills 0.5!
      setMarket('2999', mode === 'rest' ? '3001' : '3000', '3000', '0.5');
      const baseKey = `order:${owner}:${ETH}:takeback`;
      const bundle: PlaceUserOrdersIntent = {
        kind: 'place_orders',
        actionKey: baseKey,
        orders: [
          {
            kind: 'place_order',
            symbol: ETH,
            side: 'buy',
            type: 'limit',
            timeInForce: 'GTC',
            amount: a('1'),
            price: a('3000'),
            reduceOnly: false,
            clientOrderKey: `${baseKey}:entry`,
            builderFee: null,
          },
          {
            kind: 'place_order',
            symbol: ETH,
            side: 'sell',
            type: 'market',
            timeInForce: 'IOC',
            amount: a('1'),
            price: stopWorstPrice('sell', { from: a('2850'), tick: a('0.01'), closeSlippageBps: CLOSE_BPS }),
            reduceOnly: true,
            trigger: { price: a('2850'), source: 'mark', role: 'stop_loss' },
            parentClientOrderKey: `${baseKey}:entry`,
            clientOrderKey: `${baseKey}:stop_loss`,
            builderFee: null,
          },
        ],
      };
      const cover = protections.coverParts(person, 'DE');
      const prep = await door.prepare(person, { owner, signer: { role: 'owner', address: owner }, intent: bundle });
      const ans = await door.submit(person, prep.actionKey, await signOwner(prep.prepared), { beforeFirstSend: cover.save });
      await cover.settle(ans);
      expect(ans.outcome).toMatchObject({ accepted: true });
      if (mode === 'native') {
        expect(legsOf(ans.outcome)[1]).toMatchObject({ order: { remaining: a('0.5'), waitsForEntry: false } });
        expect(await exitStore.waiting()).toEqual([]);
        const retry = await door.prepare(person, { owner, signer: { role: 'owner', address: owner }, intent: bundle });
        expect(retry.prepared.digest).toBe(prep.prepared.digest);
      }

      const advance = (ms: number) => (clockMs += ms);
      const trade = (sz: string) => {
        advance(25);
        practice.onTrades('ETH', [{ id: `fill-${clockMs}`, px: '2999', sz, takerSide: 'sell', timeMs: clockMs }]);
      };
      const check = async (size: string) => {
        const orders = (await practice.openOrders(acct)).value;
        const stops = orders.filter((o) => exitProtectsNow(o) && o.trigger?.role === 'stop_loss' && o.side === 'sell');
        expect((await practice.positions(acct)).value[0]?.size).toBe(a(size));
        expect(stops.reduce((sum, o) => sum + o.remaining, 0n)).toBe(a(size));
      };
      const submit = async (intent: VenueIntent, actionKey?: string) => {
        const made = await door.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent,
          ...(actionKey ? { actionKey } : {}),
        });
        const sent = await door.submit(person, made.actionKey, await signOwner(made.prepared), { beforeFirstSend: cover.save });
        await cover.settle(sent);
        expect(sent.outcome).toMatchObject({ accepted: true });
      };
      return {
        practice,
        practiceStore,
        acct,
        baseKey,
        exits,
        startExits,
        now,
        exitStore,
        store,
        user,
        advance,
        trade,
        check,
        setMarket,
        sentStops,
        submit,
        cancelCalls: () => cancelCalls,
      };
    } catch (err) {
      practiceStore.close();
      throw err;
    }
  }

  // Catches: signing a stop after its mark passed, or selling an older position on a retry. The initial stop fires before the engine reads the burst.
  it.each([
    { rebound: false, older: '0', loseClose: false },
    { rebound: true, older: '0.2', loseClose: true },
  ])('closes only this entry through a fast crossing, rebound=$rebound', async ({ rebound, older, loseClose }) => {
    const t = await practiceEntry('rapid', older, loseClose);
    try {
      const sales = async () =>
        (await t.practice.fills(t.acct, new Date(0))).value.filter((f) => f.side === 'sell').map((f) => formatAmount(f.amount));
      t.trade('0.1');
      t.trade('0.15');
      t.advance(1);
      t.setMarket('2840', '2841', '2840', '0.025');
      if (rebound) {
        t.advance(2);
        t.setMarket('3000', '3001', '3000');
      }
      expect(await sales()).toEqual(['0.5']);
      await vi.waitFor(async () => expect(await sales()).toEqual(['0.5', '0.275']));
      for (let i = 0; i < 3; i++) {
        t.advance(1000);
        t.setMarket('2999', '3001', '2840');
        await t.exits.tick();
      }
      expect(await sales()).toEqual(['0.5', '0.275']);
      expect((await t.practice.positions(t.acct)).value[0]?.size ?? ZERO).toBe(a(older));
      expect((await t.practice.openOrders(t.acct)).value.filter(exitProtectsNow)).toHaveLength(0);
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: the exits of one entry adding up to anything but what that entry filled, in whichever order fills and prices arrive.
  describe.each(['buy', 'sell'] as const)('an entry that fills in parts beside an older position (%s)', (side) => {
    const KEY = `both:${side}`;
    const up = side === 'buy' ? 1 : -1;
    const at = (away: number) => String(3000 + up * away);
    const closes = side === 'buy' ? 'sell' : 'buy';

    /** An older 0.2 and a resting entry of 1 with a stop 150 behind it and, when asked, a target 200 ahead. */
    async function open(roles: readonly ('stop_loss' | 'take_profit')[], mode: 'native' | 'offline' = 'offline') {
      const t = await practiceEntry(mode);
      // The entry the helper opens is closed first, so what this test counts is its own.
      await t.submit(
        { kind: 'cancel_orders', orders: [{ symbol: ETH, venueClientOrderId: venueClientOrderId('practice', `${t.baseKey}:entry`) }] },
        `cancel:${t.baseKey}`,
      );
      await t.submit(plain({ side: 'sell', amount: a('0.5'), price: a('2900'), reduceOnly: true, clientOrderKey: `${KEY}:clear` }));
      await t.exits.tick();
      t.advance(1000);
      price(t, 0);
      await t.submit(plain({ side, amount: a('0.2'), price: a(at(30)), clientOrderKey: `${KEY}:older` }));
      t.advance(1000);
      const entry = plain({ side, ...LIMIT, clientOrderKey: `${KEY}:entry` });
      const exits = roles.map((role) => {
        const trigger = a(at(role === 'stop_loss' ? -150 : 200));
        return plain({
          side: closes,
          price: stopWorstPrice(closes, { from: trigger, tick: a('0.01'), closeSlippageBps: CLOSE_BPS }),
          reduceOnly: true,
          trigger: { price: trigger, source: 'mark' as const, role },
          parentClientOrderKey: entry.clientOrderKey,
          clientOrderKey: `${KEY}:${role}`,
        });
      });
      const from = t.now();
      await t.submit({ kind: 'place_orders', actionKey: KEY, orders: [entry, ...exits] });
      const fills = async () => (await t.practice.fills(t.acct, from)).value;
      const closed = async () => (await fills()).filter((f) => f.side === closes).reduce((sum, f) => sum + f.amount, 0n);
      const position = async () => (await t.practice.positions(t.acct)).value[0];
      const standing = async (role = 'stop_loss') =>
        (await t.practice.openOrders(t.acct)).value
          .filter((o) => exitProtectsNow(o) && o.trigger?.role === role)
          .reduce((sum, o) => sum + o.remaining, 0n);
      const part = async (size: string) => {
        t.advance(1000);
        t.practice.onTrades('ETH', [
          { id: `part-${t.now().getTime()}`, px: at(-1), sz: size, takerSide: closes, timeMs: t.now().getTime() },
        ]);
        await t.exits.tick();
      };
      const settled = async (exits = t.exits) => {
        for (let i = 0; i < 4; i++) {
          t.advance(1000);
          await exits.tick();
        }
      };
      return { ...t, closed, position, standing, part, settled };
    }

    /** One move of the whole market, the book and then the mark: `away` in the entry's favour. */
    function price(t: Pick<Awaited<ReturnType<typeof practiceEntry>>, 'setMarket'>, away: number) {
      const mid = 3000 + up * away;
      if (side === 'buy') t.setMarket(String(mid + 0.5), String(mid + 1), String(mid));
      else t.setMarket(String(mid - 1), String(mid - 0.5), String(mid));
    }

    const olderAlone = async (t: Awaited<ReturnType<typeof open>>, bought: string) => {
      expect(formatAmount(await t.closed())).toBe(bought);
      expect(await t.position()).toMatchObject({ size: a('0.2'), side: side === 'buy' ? 'long' : 'short' });
      expect((await t.practice.openOrders(t.acct)).value).toEqual([]);
      expect(await t.exitStore.waiting()).toEqual([]);
    };

    // Catches: a price crossing before any service tick, a duplicate service exit, or cancelling the unfilled part taking off the cover.
    it('protects each native fill before a tick and keeps both exits on cancellation', async () => {
      const t = await open(['stop_loss', 'take_profit'], 'native');
      try {
        const fill = (sz: string) => {
          t.advance(1000);
          t.practice.onTrades('ETH', [{ id: 'partial-' + sz, px: at(-1), sz, takerSide: closes, timeMs: t.now().getTime() }]);
        };
        const covered = async (amount: string) => {
          expect(await t.standing()).toBe(a(amount));
          expect(await t.standing('take_profit')).toBe(a(amount));
          expect(t.sentStops).toEqual([]);
        };
        fill('0.3');
        await covered('0.3');
        t.practice.onPrices({
          coin: 'ETH',
          mark: at(-160),
          oracle: at(-160),
          dayOpen: '3000',
          funding: null,
          openInterest: null,
          dayBaseVolume: null,
          dayVolume: null,
        });
        expect(await t.closed()).toBe(a('0.3'));
        await covered('0');
        price(t, 0);
        fill('0.2');
        fill('0.1');
        await covered('0.3');
        await t.submit(
          { kind: 'cancel_orders', orders: [{ symbol: ETH, venueClientOrderId: venueClientOrderId('practice', KEY + ':entry') }] },
          'cancel:' + KEY,
        );
        await t.settled(t.startExits());
        await covered('0.3');
        price(t, 210);
        price(t, -160);
        await olderAlone(t, '0.6');
      } finally {
        t.practiceStore.close();
      }
    });

    // Catches: a second target that is refused, that the service sets once more, or that takes the stop away from what is left.
    it('takes two targets with one entry, and the stop stays on what neither has closed', async () => {
      const t = await open(['stop_loss'], 'native');
      try {
        await t.submit(
          { kind: 'cancel_orders', orders: [{ symbol: ETH, venueClientOrderId: venueClientOrderId('practice', `${KEY}:entry`) }] },
          `cancel:${KEY}`,
        );
        const entry = plain({ side, ...LIMIT, clientOrderKey: `${KEY}2:entry` });
        const leg = (role: 'stop_loss' | 'take_profit', part: string, away: number, amount = entry.amount) => {
          const trigger = a(at(away));
          return plain({
            side: closes,
            amount,
            price: stopWorstPrice(closes, { from: trigger, tick: a('0.01'), closeSlippageBps: CLOSE_BPS }),
            reduceOnly: true,
            trigger: { price: trigger, source: 'mark' as const, role },
            parentClientOrderKey: entry.clientOrderKey,
            clientOrderKey: `${KEY}2:${part}`,
          });
        };
        const legs = [
          leg('stop_loss', 'stop_loss', -150),
          leg('take_profit', 'take_profit', 200, a('0.4')),
          leg('take_profit', 't2:take_profit', 300, a('0.3')),
        ];
        await t.submit({ kind: 'place_orders', actionKey: `${KEY}2`, orders: [entry, ...legs] });
        t.advance(1000);
        t.practice.onTrades('ETH', [{ id: 'two-targets', px: at(-1), sz: '1', takerSide: closes, timeMs: t.now().getTime() }]);
        await t.settled();
        expect(t.sentStops).toEqual([]);
        const held = async () => [await t.standing(), await t.standing('take_profit')].map((v) => formatAmount(v));
        expect(await held()).toEqual(['1', '0.7']);
        price(t, 210);
        await t.settled();
        expect(await held()).toEqual(['0.6', '0.3']);
        price(t, 310);
        await t.settled();
        expect(await held()).toEqual(['0.3', '0']);
        price(t, -160);
        await olderAlone(t, '1');
      } finally {
        t.practiceStore.close();
      }
    });

    it.each([
      { roles: ['stop_loss'] as const, restart: false },
      { roles: ['stop_loss', 'take_profit'] as const, restart: false },
      { roles: ['stop_loss'] as const, restart: true },
    ])('one move through the limit and the stop, $roles, restart=$restart', async ({ roles, restart }) => {
      const t = await open(roles);
      try {
        for (const size of ['0.1', '0.15', '0.05']) await t.part(size);
        expect(formatAmount(await t.standing())).toBe('0.3');
        t.advance(1000);
        price(t, -160);
        await t.settled(restart ? t.startExits() : t.exits);
        await olderAlone(t, '1');
      } finally {
        t.practiceStore.close();
      }
    });

    it('two moves: the entry fills whole first, and the stop goes off before the parts are taken back', async () => {
      const t = await open(['stop_loss']);
      try {
        await t.part('0.3');
        t.advance(1000);
        price(t, -10);
        expect((await t.position())?.size).toBe(a('1.2'));
        t.advance(1);
        price(t, -160);
        await t.settled();
        await olderAlone(t, '1');
      } finally {
        t.practiceStore.close();
      }
    });

    it('a part that was stopped out is not closed again by the stop of the whole entry', async () => {
      const t = await open(['stop_loss', 'take_profit']);
      try {
        await t.part('0.3');
        t.advance(1000);
        // Only the mark dips: the book never reaches the limit.
        t.practice.onPrices({
          coin: 'ETH',
          mark: at(-160),
          oracle: at(-160),
          dayOpen: '3000',
          funding: null,
          openInterest: null,
          dayBaseVolume: null,
          dayVolume: null,
        });
        expect(formatAmount(await t.closed())).toBe('0.3');
        t.advance(1000);
        price(t, 0);
        await t.part('0.7');
        await t.settled();
        expect(formatAmount(await t.standing())).toBe('0.7');
        expect(formatAmount(await t.standing('take_profit'))).toBe('0.7');
        t.advance(1000);
        price(t, -160);
        await t.settled();
        await olderAlone(t, '1');
      } finally {
        t.practiceStore.close();
      }
    });

    it('a target that closed the parts leaves no stop of theirs behind', async () => {
      const t = await open(['stop_loss', 'take_profit']);
      try {
        await t.part('0.3');
        await t.submit(
          { kind: 'cancel_orders', orders: [{ symbol: ETH, venueClientOrderId: venueClientOrderId('practice', `${KEY}:entry`) }] },
          `cancel:${KEY}`,
        );
        t.advance(1000);
        price(t, 210);
        expect(formatAmount(await t.closed())).toBe('0.3');
        expect(await t.standing()).toBe(0n);
        t.advance(1000);
        price(t, -160);
        await t.settled();
        await olderAlone(t, '0.3');
      } finally {
        t.practiceStore.close();
      }
    });

    // Catches: the practice exchange keeping "waits for its entry" on an exit that was cancelled, read as an exit still to be set.
    it.each([
      { gone: 'stop_loss', stays: 'take_profit' },
      { gone: 'take_profit', stays: 'stop_loss' },
    ] as const)('$gone taken off alone while the entry waits: only $stays covers what fills', async ({ gone, stays }) => {
      const t = await open(['stop_loss', 'take_profit']);
      try {
        await t.submit(
          { kind: 'cancel_orders', orders: [{ symbol: ETH, venueClientOrderId: venueClientOrderId('practice', `${KEY}:${gone}`) }] },
          `cancel:${KEY}:${gone}`,
        );
        expect((await t.exitStore.waiting()).map((row) => row.kind)).toEqual([stays]);
        for (const [size, filled] of [
          ['0.3', '0.3'],
          ['0.7', '1'],
        ] as const) {
          await t.part(size);
          await t.settled();
          expect(formatAmount(await t.standing(gone))).toBe('0');
          expect(formatAmount(await t.standing(stays))).toBe(filled);
        }
        expect(await t.exitStore.waiting()).toEqual([]);
      } finally {
        t.practiceStore.close();
      }
    });

    // Catches: the last part covered by a stop that was cancelled in the same press as its entry, only because the entry went first.
    it.each([
      { legs: ['entry', 'stop_loss'], covered: '0' },
      { legs: ['stop_loss', 'entry'], covered: '0' },
      { legs: ['entry'], covered: '0.3' },
    ])('a part fills just before one cancel of $legs: its stop covers $covered', async ({ legs, covered }) => {
      const t = await open(['stop_loss', 'take_profit']);
      try {
        t.advance(1000);
        t.practice.onTrades('ETH', [{ id: 'just-before', px: at(-1), sz: '0.3', takerSide: closes, timeMs: t.now().getTime() }]);
        await t.submit(
          {
            kind: 'cancel_orders',
            orders: legs.map((leg) => ({ symbol: ETH, venueClientOrderId: venueClientOrderId('practice', `${KEY}:${leg}`) })),
          },
          `cancel:${KEY}:${legs.join('+')}`,
        );
        await t.settled();
        expect(formatAmount(await t.standing())).toBe(covered);
        expect(formatAmount(await t.standing('take_profit'))).toBe('0.3');
        expect(await t.exitStore.waiting()).toEqual([]);
      } finally {
        t.practiceStore.close();
      }
    });

    // Catches: a target sized on top of what the stop had already closed, once that stop was taken off and its row had ended.
    it('a stop that closed a part and is then taken off leaves the target only what fills after it', async () => {
      const t = await open(['stop_loss', 'take_profit']);
      try {
        const mark = (away: number) =>
          t.practice.onPrices({
            coin: 'ETH',
            mark: at(away),
            oracle: at(away),
            dayOpen: '3000',
            funding: null,
            openInterest: null,
            dayBaseVolume: null,
            dayVolume: null,
          });
        t.advance(1000);
        mark(-160);
        await t.part('0.3');
        expect(formatAmount(await t.closed())).toBe('0.3');
        t.advance(1000);
        price(t, 0);
        await t.submit(
          { kind: 'cancel_orders', orders: [{ symbol: ETH, venueClientOrderId: venueClientOrderId('practice', `${KEY}:stop_loss`) }] },
          `cancel:${KEY}:stop_loss`,
        );
        const submit = vi.spyOn(t.practice, 'submit');
        await t.part('0.2');
        const targets = submit.mock.calls.flatMap(([{ intent }]) => (intent.kind === 'place_order' ? [intent] : []));
        expect(targets.map((o) => [o.trigger?.role, formatAmount(o.amount)])).toEqual([['take_profit', '0.2']]);
        expect(formatAmount(await t.standing())).toBe('0');
      } finally {
        t.practiceStore.close();
      }
    });

    it.each(['lost', 'late'] as const)('the stop of a part meets an entry that has just filled whole, its answer %s', async (how) => {
      const t = await open(['stop_loss']);
      try {
        await t.part('0.3');
        const submit = t.practice.submit.bind(t.practice);
        const placed = vi.spyOn(t.practice, 'submit').mockImplementationOnce(async (prepared, signature) => {
          price(t, -10);
          if (how === 'late') return submit(prepared, signature);
          await submit(prepared, signature);
          return { definite: false, reason: 'connection_lost' };
        });
        await t.part('0.2');
        expect(placed.mock.calls[0]?.[0].intent).toMatchObject({ trigger: { role: 'stop_loss' }, amount: a('0.2') });
        t.advance(1000);
        price(t, -160);
        await t.settled();
        await olderAlone(t, '1');
        expect(new Set(t.sentStops).size).toBe(t.sentStops.length);
      } finally {
        t.practiceStore.close();
      }
    });
  });

  // Catches: using a cached market list while the position is already past its stop, even before a first partial stop exists.
  it('uses the current practice mark for the first fill inside the market cache window', async () => {
    const t = await practiceEntry('rest');
    try {
      expect((await t.practice.positions(t.acct)).value).toHaveLength(0);
      await t.practice.markets(null);
      t.trade('0.1');
      t.advance(1);
      t.setMarket('2840', '2841', '2840', '0.025');
      await vi.waitFor(async () => expect((await t.practice.positions(t.acct)).value).toHaveLength(0));
      expect((await t.practice.fills(t.acct, new Date(0))).value.filter((f) => f.side === 'sell').map((f) => f.amount)).toEqual([
        a('0.125'),
      ]);
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: applying an earlier crossing to a later fill of the same entry, or marking that later fill covered without placing its stop.
  it('arms a separate stop for a new fill after the rebound', async () => {
    const t = await practiceEntry('rapid');
    try {
      t.trade('0.1');
      t.advance(1);
      t.setMarket('2840', '2841', '2840', '0.025');
      t.advance(2);
      t.setMarket('3000', '3001', '3000');
      t.trade('0.15');
      await vi.waitFor(() => t.check('0.15'));
      expect((await t.practice.fills(t.acct, new Date(0))).value.filter((f) => f.side === 'sell').map((f) => f.amount)).toEqual([
        a('0.5'),
        a('0.125'),
      ]);
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: a crossed part below the venue minimum blocking the next stop or ending protection when the entry is cancelled.
  it.each(['rapid', 'offline'] as const)('protects a larger fill after a subminimum crossing (%s)', async (mode) => {
    const t = await practiceEntry(mode, '0.2');
    try {
      const active = async () => (await t.practice.openOrders(t.acct)).value.filter(exitProtectsNow).map((o) => o.remaining);
      t.trade('0.002');
      await t.exits.tick();
      expect(await active()).toEqual([a('0.5')]);
      t.advance(1);
      t.setMarket('2840', '3001', '2840');
      t.advance(2);
      t.setMarket('3000', '3001', '3000');
      t.trade('0.3');
      if (mode === 'rapid') await vi.waitFor(async () => expect(await active()).toEqual([a('0.302')]));
      await t.submit(
        {
          kind: 'cancel_orders',
          orders: [{ symbol: ETH, venueClientOrderId: venueClientOrderId('practice', `${t.baseKey}:entry`) }],
        },
        `cancel:${t.baseKey}`,
      );
      await t.exits.tick();
      await t.exits.tick();
      expect(await active()).toEqual([a('0.302')]);
      expect(t.sentStops).toHaveLength(2);
      expect([...t.exitStore.rows.values()].map((row) => row.status)).toEqual(['set']);
      t.advance(1000);
      t.setMarket('2840', '3001', '2840');
      await t.exits.tick();
      expect((await t.practice.fills(t.acct, new Date(0))).value.filter((f) => f.side === 'sell').map((f) => f.amount)).toEqual([
        a('0.5'),
        a('0.302'),
      ]);
      expect((await t.practice.positions(t.acct)).value[0]?.size).toBe(a('0.2'));
      expect(await active()).toEqual([]);
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: missing the whole-position exception or treating its loss during signing as a permanent refusal.
  it.each([false, true])('closes a tiny remainder only while it is the entire position, fill during signing=%s', async (duringSend) => {
    const t = await practiceEntry('offline');
    try {
      t.trade('0.002');
      t.advance(1);
      t.setMarket('2840', '3001', '2840');
      t.advance(2);
      t.setMarket('3000', '3001', '3000');
      const submit = t.practice.submit.bind(t.practice);
      const close = vi.spyOn(t.practice, 'submit').mockImplementationOnce((prepared, signature) => {
        if (duringSend) t.trade('0.3');
        return submit(prepared, signature);
      });
      await t.exits.tick();
      expect(close).toHaveBeenCalledOnce();
      expect(close.mock.calls[0]?.[0].intent).toMatchObject({ kind: 'place_order', reduceOnly: true, amount: a('0.002') });
      await t.exits.tick();
      await t.exits.tick();
      if (duringSend) {
        await t.check('0.302');
        expect(t.sentStops).toHaveLength(2);
      } else {
        expect((await t.practice.positions(t.acct)).value).toHaveLength(0);
        expect(t.sentStops).toHaveLength(1);
      }
      expect((await t.practice.fills(t.acct, new Date(0))).value.filter((f) => f.side === 'sell').map((f) => f.amount)).toEqual(
        duringSend ? [a('0.5')] : [a('0.5'), a('0.002')],
      );
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: later fills waiting for the next five-second read. Counting the attached stop or checking only after a full fill hides it.
  it('covers each new practice fill between ticks, then retires every part when the native stop takes over', async () => {
    const t = await practiceEntry('rapid');
    try {
      await t.check('0.5');
      t.trade('0.1');
      t.trade('0.15');
      await vi.waitFor(() => t.check('0.75'));
      t.advance(25);
      t.setMarket('2999', '3000', '3000', '0.1');
      await vi.waitFor(() => t.check('0.85'));
      t.trade('0.15');
      await vi.waitFor(async () => expect(await t.exitStore.waiting()).toHaveLength(0));
      await t.check('1');
      expect((await t.practice.openOrders(t.acct)).value.map((o) => o.venueClientOrderId)).toEqual([
        venueClientOrderId('practice', `${t.baseKey}:stop_loss`),
      ]);
      t.setMarket('2840', '2841', '2840');
      expect((await t.practice.positions(t.acct)).value).toHaveLength(0);
      expect((await t.practice.openOrders(t.acct)).value).toHaveLength(0);
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: an entry that fired and filled in parts left without a stop until the next tick, or one stop for more than filled.
  it.each(['market', 'limit'] as const)('covers what a breakout (%s) fills with each new book, without a tick', async (type) => {
    const t = await practiceEntry('rapid');
    try {
      await t.submit(
        plain({
          kind: 'place_order',
          clientOrderKey: `${t.baseKey}:out`,
          side: 'sell',
          price: a('2900'),
          amount: a('0.5'),
          reduceOnly: true,
        }),
      );
      // The rest of the entry the helper opened ended with that sale.
      await vi.waitFor(async () => {
        await t.exits.tick();
        expect(await t.exitStore.waiting()).toHaveLength(0);
      });
      expect((await t.practice.positions(t.acct)).value).toHaveLength(0);
      const key = `${t.baseKey}:breakout`;
      await t.submit(
        plain({
          clientOrderKey: key,
          type,
          timeInForce: type === 'limit' ? 'GTC' : 'IOC',
          price: a('3110'),
          trigger: { role: 'stop_loss', source: 'mark', price: a('3100') },
          exitsOnFill: [{ role: 'stop_loss', source: 'mark', price: a('3000') }],
        }),
      );
      expect((await t.practice.openOrders(t.acct)).value).toMatchObject([{ locked: ZERO, trigger: { state: 'waiting' } }]);
      t.advance(25);
      t.setMarket('3100', '3101', '3100', '0.4');
      await vi.waitFor(() => t.check('0.4'));
      t.advance(25);
      t.setMarket('3101', '3102', '3101', '0.35');
      await vi.waitFor(() => t.check('0.75'));
      t.advance(25);
      t.setMarket('3101', '3103', '3102', '5');
      await vi.waitFor(() => t.check('1'));
      await t.exits.tick();
      expect(await t.exitStore.waiting()).toHaveLength(0);
      t.setMarket('2990', '2991', '2990');
      expect((await t.practice.positions(t.acct)).value).toHaveLength(0);
      expect((await t.practice.openOrders(t.acct)).value).toHaveLength(0);
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: spending a whole pass resolving a lost stop reply, or sending the first stop twice instead of covering the next fill.
  it('reads a lost stop back by key and covers the new amount on that same wake', async () => {
    const t = await practiceEntry('lost');
    try {
      await t.check('0.5');
      t.trade('0.2');
      await vi.waitFor(() => t.check('0.75'));
      await Promise.all([t.exits.tick(), t.exits.tick()]);
      expect(t.sentStops).toHaveLength(3);
      expect(new Set(t.sentStops).size).toBe(3);
      await t.check('0.75');
      // Cross the stop while a quarter of the entry still waits. The attached exit cannot sell any of this position.
      t.advance(25);
      t.setMarket('2840', '3001', '2840');
      expect((await t.practice.positions(t.acct)).value).toHaveLength(0);
      expect(
        (await t.practice.fills(t.acct, new Date(0))).value.filter((f) => f.side === 'sell').reduce((sum, f) => sum + f.amount, 0n),
      ).toBe(a('0.75'));
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: a temporary refusal as the market disconnects ending coverage forever, even after the prices return.
  it('keeps the stop due when prices disappear after a fill and covers it when they return', async () => {
    const t = await practiceEntry('offline');
    try {
      t.trade('0.2');
      t.practice.onAway(['ETH'], 'TEST prices disconnected');
      t.advance(1000);
      await t.exits.tick();
      expect([...t.exitStore.rows.values()].map((row) => [row.status, row.failure, formatAmount(row.unprotected)])).toEqual([
        ['waiting', null, '0.2'],
      ]);
      t.advance(1000);
      t.setMarket('2999', '3001', '3000');
      await t.exits.tick();
      await t.check('0.7');
      expect(t.sentStops).toHaveLength(2);
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: a definitive stale-feed refusal saved under the old key barring the next attempt, or a retry selling the same part twice.
  it('recovers a stop refused while signing after the feed had looked live', async () => {
    const t = await practiceEntry('stale');
    try {
      t.trade('0.2');
      await t.exits.tick();
      expect(await t.exitStore.waiting()).toHaveLength(1);
      expect(t.sentStops).toHaveLength(2);
      t.advance(1000);
      await t.exits.tick();
      await t.check('0.7');
      expect(new Set(t.sentStops).size).toBe(3);
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: still waiting five seconds with both streams down, or dropping the last fill when the rest is cancelled and placed anew.
  it('covers a disconnected entry on the next tick and the last fill on cancel, separately from the replacement', async () => {
    const t = await practiceEntry('offline');
    try {
      await t.exits.tick();
      t.trade('0.1');
      t.advance(1000);
      await t.exits.tick();
      await t.check('0.6');
      t.trade('0.1');
      await t.submit(
        { kind: 'cancel_orders', orders: [{ symbol: ETH, venueClientOrderId: venueClientOrderId('practice', `${t.baseKey}:entry`) }] },
        `cancel:${t.baseKey}`,
      );
      await t.check('0.7');
      expect((await t.practice.openOrders(t.acct)).value.some((o) => o.waitsForEntry)).toBe(false);
      t.advance(25);
      t.setMarket('2999', '3000', '3000', '0.1');
      await t.submit(group(`${t.baseKey}-new`, { ...LIMIT, amount: a('0.3') }, { stop_loss: '2850' }));
      await t.check('0.8');
      t.trade('0.2');
      t.advance(1000);
      await t.exits.tick();
      await t.check('1');
      expect(await t.exitStore.waiting()).toHaveLength(0);
      t.setMarket('2840', '2841', '2840');
      expect((await t.practice.positions(t.acct)).value).toHaveLength(0);
      expect((await t.practice.openOrders(t.acct)).value).toHaveLength(0);
      expect(
        (await t.practice.fills(t.acct, new Date(0))).value.filter((f) => f.side === 'sell').reduce((sum, f) => sum + f.amount, 0n),
      ).toBe(a('1'));
    } finally {
      t.practiceStore.close();
    }
  });

  // Catches: takeBackParts ignoring a definite cancel_order refusal and marking the row 'set',
  // abandoning a live partial stop beside the full native attached stop on the exchange.
  it('keeps waiting and retries cancelling a partial stop when the first cancel is refused, leaving only the native stop on the practice exchange', async () => {
    const { practice, practiceStore, acct, baseKey, exits, exitStore, store, user, advance, cancelCalls } = await practiceEntry('refuse');
    try {
      // Tick 1: entry is partially filled (0.5 ETH) -> engine places a 0.5 ETH partial stop on PracticeVenue.
      advance(60_000);
      await exits.tick();
      const stopsAfterPartial = (await practice.openOrders(acct)).value.filter((o) => o.trigger?.role === 'stop_loss');
      expect(stopsAfterPartial).toHaveLength(2); // native waiting stop (for full 1 ETH) + partial stop (for 0.5 ETH)

      // Remaining 0.5 ETH fills via trade at 2999 -> entry is now 'filled' and native stop activates.
      const clockMs = advance(1_000);
      practice.onTrades('ETH', [{ id: 'tr-fill-rest', px: '2999', sz: '1', takerSide: 'sell', timeMs: clockMs }]);
      expect((await practice.orderByClientId(acct, venueClientOrderId('practice', `${baseKey}:entry`))).value?.status).toBe('filled');

      // Tick 2: takeBackParts tries to cancel the 0.5 ETH partial stop -> cancel #1 is REFUSED!
      // Row MUST remain 'waiting' (NOT marked 'set' while 2 stops still rest on PracticeVenue!).
      advance(60_000);
      await exits.tick();
      expect(await exitStore.waiting()).toHaveLength(1);
      expect((await practice.openOrders(acct)).value.filter((o) => o.trigger?.role === 'stop_loss')).toHaveLength(2);
      expect(cancelCalls()).toBe(1);

      // Tick 2b (5s later, inside 15s refusal backoff): stays waiting and does NOT spam a new cancel attempt.
      advance(5_000);
      await exits.tick();
      expect(cancelCalls()).toBe(1);
      expect(await exitStore.waiting()).toHaveLength(1);

      // Tick 3 (past 15s backoff): retries cancel under :retry:2 -> reply lost! Row still 'waiting', partial stop still resting.
      advance(60_000);
      await exits.tick();
      expect(cancelCalls()).toBe(2);
      expect(await exitStore.waiting()).toHaveLength(1);

      // Tick 4: reuses :retry:2 (no :retry:3), cancels the partial stop cleanly, and marks row 'set' with ONLY 1 stop resting!
      advance(60_000);
      await exits.tick();
      expect(await exitStore.waiting()).toHaveLength(0);
      const finalStops = (await practice.openOrders(acct)).value.filter((o) => o.trigger?.role === 'stop_loss');
      expect(finalStops).toHaveLength(1);
      expect(finalStops[0]!.venueClientOrderId).toBe(venueClientOrderId('practice', `${baseKey}:stop_loss`));
      const cancelRows = (await store.listByPrefix(user, 'cancel:')).map((r) => r.businessKey).sort();
      expect(cancelRows).toHaveLength(2);
      expect(cancelRows[1]).toBe(`${cancelRows[0]}:retry:2`);
    } finally {
      practiceStore.close();
    }
  });

  // Catches: a lost cancel refusal whose nonce was already spent returning already_submitted forever on resend,
  // leaving the partial stop stuck resting indefinitely.
  it('rotates to a new cancel key when an unanswered cancel comes back as already_submitted while the partial stop still rests', async () => {
    let clockMs = TEST_NOW_MS;
    const practiceStore = new PracticeStore(':memory:');
    const practice = new PracticeVenue({
      id: 'practice',
      displayName: 'Practice',
      appEnv: 'test',
      chainId: 421_614,
      deposit: null,
      clock: () => new Date(clockMs),
      store: practiceStore,
      markets: ETH_COINS,
      start: a('100000'),
      addresses: null,
      history: {
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async () => [],
        wideBook: async ({ coin }) => ({ coin, timeMs: clockMs, bids: [], asks: [] }),
      },
    });
    const setMarket = (bid: string, ask: string, mark: string, askSize = '500') => {
      practice.onBook({ coin: 'ETH', timeMs: clockMs, bids: [{ px: bid, sz: '500' }], asks: [{ px: ask, sz: askSize }] });
      practice.onPrices({
        coin: 'ETH',
        mark,
        oracle: mark,
        dayOpen: mark,
        funding: null,
        openInterest: null,
        dayBaseVolume: null,
        dayVolume: null,
      });
    };
    setMarket('2999', '3000', '3000', '0.5');

    // First cancel's refusal was lost (nonce spent on venue -> resend gets already_submitted!).
    let spentNonce: string | null = null;
    const wrappedVenue = new Proxy(practice, {
      get(target, prop, receiver) {
        // The service only needs to take back parts of a whole-entry group.
        if (prop === 'venue') return { ...target.venue, protectsEachFill: undefined };
        if (prop === 'submit') {
          return async (prepared: PreparedVenueAction, sig: VenueSignature) => {
            if (prepared.intent.kind === 'cancel_order') {
              if (spentNonce === null) {
                spentNonce = prepared.nonce;
                return { definite: false as const, reason: 'connection_lost' as const };
              }
              if (prepared.nonce === spentNonce) {
                return { definite: false as const, reason: 'already_submitted' as const };
              }
            }
            return target.submit(prepared, sig);
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    const user = '11111111-1111-4111-8111-999999990002';
    const person = {
      sub: user,
      userId: user,
      sid: '33333333-3333-4333-8333-999999990002',
      scopes: ['trade:read', 'trade:write'],
      tier: 'basic',
      mfa: false,
      expiresAt: new Date(TEST_NOW_MS + 90 * 24 * 3_600_000),
    } as Principal;
    const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet takeback spent')));
    const owner = wallet.address.toLowerCase();
    const acct: UserVenueAccount = { venueId: 'practice', owner, subAccount: null };
    const signOwner = async (prepared: PreparedVenueAction) => {
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return { digest: prepared.digest, signature, signedBy: owner };
    };
    const listings = new MemoryVenueListingStore();
    await listings.appendListing({
      venueId: 'practice',
      symbol: ETH,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:practice:${ETH}`,
      proposerId: 'TEST fixture',
      approverId: 'TEST fixture approval',
      executorId: 'TEST fixture',
      reason: 'TEST fixture listing',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const store = new InMemoryPreparedActionStore();
    const now = () => new Date(clockMs);
    const door = new UserVenueDoor({
      connect: async () => wrappedVenue,
      appEnv: 'test',
      store,
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      slippageCapBps: 500,
      closeSlippageBps: CLOSE_BPS,
      ordersPageMax: 100,
      now,
    });
    const keySeed = 'intafaced unit TEST takeback spent seed';
    const keys = new InMemoryServerAgentKeyStore();
    const exitStore = new InMemoryEntryExitStore();
    const exits = new VenueEntryExits({
      door,
      store: exitStore,
      keys: new ServerAgentKeys({ store: keys, keySeed, now }),
      notices: { failed: async () => undefined },
      closeSlippageBps: CLOSE_BPS,
      liveTier: async () => 'basic',
      freeze: new MemoryFreezeRead(),
      now,
    });
    const protections = new VenueProtections({
      door,
      store: new InMemoryEngineProtectionStore(),
      entryExits: exits,
      keys,
      keySeed,
      closeSlippageBps: CLOSE_BPS,
      liveTier: async () => 'basic',
      freeze: new MemoryFreezeRead(),
      now,
    });

    try {
      const feePrep = await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
        actionKey: `builder-fee:${owner}:takeback-spent`,
      });
      expect((await door.submit(person, feePrep.actionKey, await signOwner(feePrep.prepared))).outcome).toMatchObject({ accepted: true });
      const agentPrep = await protections.prepareAgent(person, owner);
      expect((await door.submit(person, agentPrep.actionKey, await signOwner(agentPrep.prepared))).outcome).toMatchObject({
        accepted: true,
      });

      const baseKey = `order:${owner}:${ETH}:takeback-spent`;
      const bundle: PlaceUserOrdersIntent = {
        kind: 'place_orders',
        actionKey: baseKey,
        orders: [
          {
            kind: 'place_order',
            symbol: ETH,
            side: 'buy',
            type: 'limit',
            timeInForce: 'GTC',
            amount: a('1'),
            price: a('3000'),
            reduceOnly: false,
            clientOrderKey: `${baseKey}:entry`,
            builderFee: null,
          },
          {
            kind: 'place_order',
            symbol: ETH,
            side: 'sell',
            type: 'market',
            timeInForce: 'IOC',
            amount: a('1'),
            price: stopWorstPrice('sell', { from: a('2850'), tick: a('0.01'), closeSlippageBps: CLOSE_BPS }),
            reduceOnly: true,
            trigger: { price: a('2850'), source: 'mark', role: 'stop_loss' },
            parentClientOrderKey: `${baseKey}:entry`,
            clientOrderKey: `${baseKey}:stop_loss`,
            builderFee: null,
          },
        ],
      };
      const cover = protections.coverParts(person, 'DE');
      const prep = await door.prepare(person, { owner, signer: { role: 'owner', address: owner }, intent: bundle });
      const ans = await door.submit(person, prep.actionKey, await signOwner(prep.prepared), { beforeFirstSend: cover.save });
      await cover.settle(ans);

      // Tick 1: places 0.5 partial stop.
      clockMs += 60_000;
      await exits.tick();
      expect((await practice.openOrders(acct)).value.filter((o) => o.trigger?.role === 'stop_loss')).toHaveLength(2);

      // Fill remainder.
      clockMs += 1_000;
      practice.onTrades('ETH', [{ id: 'tr-fill-spent', px: '2999', sz: '1', takerSide: 'sell', timeMs: clockMs }]);

      // Tick 2: cancel #1 gets lost refusal (connection_lost).
      clockMs += 60_000;
      await exits.tick();
      expect(await exitStore.waiting()).toHaveLength(1);

      // Tick 3: resending cancel #1 gets already_submitted (nonce spent on venue!).
      clockMs += 60_000;
      await exits.tick();
      expect(await exitStore.waiting()).toHaveLength(1);

      // Tick 4: rotates to :retry:2 with a fresh nonce and cancels the partial stop cleanly!
      clockMs += 60_000;
      await exits.tick();
      expect(await exitStore.waiting()).toHaveLength(0);
      const finalStops = (await practice.openOrders(acct)).value.filter((o) => o.trigger?.role === 'stop_loss');
      expect(finalStops).toHaveLength(1);
      expect(finalStops[0]!.venueClientOrderId).toBe(venueClientOrderId('practice', `${baseKey}:stop_loss`));
    } finally {
      practiceStore.close();
    }
  });
});
