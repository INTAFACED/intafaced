import type http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount, ZERO } from '@intafaced/ledger-client/money';
import {
  encodeVenueWire,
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
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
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
import { UserVenueDoor, type UserVenueDoorDeps } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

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
const left: { readonly account: UserVenueAccount; readonly entryKey: string }[] = [];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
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
  await seedTestVenue(sim);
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
  const connect = async (): Promise<UserVenue> => {
    const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 });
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
            const read = await target.orderByClientId(...args);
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
  const sign = async (prepared: PreparedVenueAction, by = wallet) => {
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await by.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return { digest: prepared.digest, signature, signedBy: by.address.toLowerCase() };
  };
  const byWallet = { role: 'owner' as const, address: owner };
  const bySession = { role: 'agent' as const, address: agent };
  const wallets = async (intent: VenueIntent, actionKey?: string) => {
    const made = await door.prepare(person, { owner, signer: byWallet, intent, ...(actionKey ? { actionKey } : {}), removesStop: true });
    return door.submit(person, made.actionKey, await sign(made.prepared));
  };
  sim.deposit(account, 'USDC', a('100000'), `chain:entry-with-exits:${tag}`);
  for (const [what, intent] of [
    ['leverage', { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' }],
    ['fee', { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') }],
    ['agent-approve', { kind: 'approve_agent', agentAddress: agent, agentName: 'desk', validUntil: null }],
  ] as const)
    expect((await wallets(intent, `${what}:${owner}:${tag}`)).outcome).toMatchObject({ accepted: true });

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
      await seedTestVenue(sim);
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

  // Catches: a crash or a lost answer between the signature and the venue leaving a breakout nobody can see, or placing a second one:
  // the venue would hold both, and both would fire. Nothing is locked while it waits, so no money is stranded at any of these points.
  it.each([
    ['landed', 'land_then_lose', 1],
    ['never landed', 'lose', 2],
  ] as const)('an answer that never came, %s: read back by its id, never placed under a new one', async (_what, step, sends) => {
    const t = await trader();
    const made = await t.door.prepare(t.person, { owner: t.owner, signer: t.bySession, intent: waits(t) });
    const signature = await t.sign(made.prepared, t.session);
    const before = t.sent.length;
    t.plan.push(step);
    expect((await t.door.submit(t.person, made.actionKey, signature)).outcome).toMatchObject({ definite: false });
    clock += 31_000;
    vi.setSystemTime(clock);
    expect((await t.door.submit(t.person, made.actionKey, signature)).outcome).toMatchObject({
      accepted: true,
      order: { trigger: { state: 'waiting' } },
    });
    expect(t.sent.slice(before).map((p) => p.digest)).toEqual(Array(sends).fill(made.prepared.digest));
    expect(await t.resting()).toHaveLength(1);
    sim.setMark(ETH, a('3150'));
    expect(await t.position()).toMatchObject({ size: a('1') });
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
