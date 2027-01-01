import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { DeskTerms, OrdersPlacedElsewhere } from '@intafaced/partner-desk-contract';
import {
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueMarket,
} from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from '../venue/http-user-venue.js';
import { InMemoryPreparedActionStore } from '../venue/prepared-action-store.js';
import { UserVenueDoor, type BuilderFeeValue } from '../venue/user-venue-door.js';
import { listedTestStore } from '../venue/venue-listing-store.js';
import { StoreVenueRoutingGate } from '../venue/venue-listing.js';
import { finishLeaderParts, reportOf, type LeaderPartOrder, type LeaderPartOrders } from './desk-orders.js';
import {
  DeskRefused,
  DeskUnavailable,
  LeaderParts,
  createPartnerDeskClient,
  partOf,
  withLeadersPart,
  type LastKnownTerms,
  type PartnerDesk,
} from './desk-terms.js';
import { wirePartnerDesk } from './wire.js';

const NOW = Date.parse('2026-12-26T12:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111157d1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333357d1',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(NOW + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade partner desk member')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b1', feeBps: a('2.5') };
/** Our fee on an order as it's signed. */
const FEE = { builder: BUILDER.address, feeBps: BUILDER.feeBps };
const LEADER = '0x00000000000000000000000000000000000000d1';
const TERMS: DeskTerms = {
  deskId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  version: 3,
  builder: BUILDER.address,
  agreedMaxTenthsBp: 25,
  recipients: [{ address: LEADER, share: 60_000 }],
};
const PARTS = [{ address: LEADER, perHundredThousand: 60_000 }];
const noStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) };

async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

class Remembered implements LastKnownTerms {
  readonly rows = new Map<string, DeskTerms | null>();
  read = async (account: string) => this.rows.get(account) ?? null;
  write = async (account: string, terms: DeskTerms | null) => void this.rows.set(account, terms);
}

/** A stand-in for svc-partner-desk: what it says about everybody, or that it's away. */
function desk(says: DeskTerms | null | 'away') {
  const it = {
    says,
    asked: [] as (Date | undefined)[],
    told: [] as OrdersPlacedElsewhere[],
    async terms(_account: string, at?: Date) {
      it.asked.push(at);
      if (it.says === 'away') throw new DeskUnavailable('TEST: away');
      return it.says;
    },
    async placedElsewhere(orders: OrdersPlacedElsewhere) {
      if (it.says === 'away') throw new DeskUnavailable('TEST: away');
      it.told.push(orders);
    },
  };
  return it;
}
const partsOf = (from: Pick<PartnerDesk, 'terms'>, lastKnown: LastKnownTerms = new Remembered()) =>
  new LeaderParts({ desk: from, lastKnown, now: () => new Date(), warn: () => undefined });

let running: http.Server[] = [];
afterEach(async () => {
  for (const server of running) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  running = [];
});

/** An exchange of its own, with a book, on which the member approved our fee. `live`: it says that it is no test. */
async function exchange() {
  const { server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 });
  running.push(server);
  await seedTestVenue(sim, { symbols: new Set(['BTC-PERP', 'BTC-USDC']) });
  const account = { venueId: sim.venue.id, owner, subAccount: null };
  sim.deposit(account, 'USDC', a('200000'), 'deposit:test:partner-desk');
  sim.deposit(account, 'BTC', a('1'), 'deposit:test:partner-desk-btc');
  const door = (leaderParts?: Pick<LeaderParts, 'of'>, over: { builder?: BuilderFeeValue; live?: boolean } = {}) => {
    const store = new InMemoryPreparedActionStore();
    const door = new UserVenueDoor({
      connect: async () => {
        const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5_000 });
        if (over.live) Object.defineProperty(venue, 'venue', { value: { ...venue.venue, proofLevel: 'live' } });
        return venue as never;
      },
      appEnv: over.live ? 'prod' : 'test',
      store,
      stepUp: noStepUp,
      builder: over.builder ?? BUILDER,
      slippageCapBps: 1000,
      spreadLimitBps: 1000,
      closeSlippageBps: 1000,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'], sim.venue.id)),
      ...(leaderParts ? { leaderParts } : {}),
      // Real money only from prod, and prod checks the wallet before every order.
      ...(over.live ? { walletConnection: { assertLive: async () => {}, screenAddress: async () => {} } as never } : {}),
    });
    return Object.assign(door, { store });
  };
  const first = door();
  const act = async (intent: Parameters<typeof first.prepare>[1]['intent'], actionKey: string) => {
    const prepared = await first.prepare(principal, { owner, signer, intent, actionKey });
    return first.submit(principal, prepared.actionKey, await sign(prepared.prepared));
  };
  await act({ kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('2.5') }, `approve-builder:${USER}:partner-desk`);
  await act({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' }, `leverage:${USER}:partner-desk`);
  return { sim, door };
}

const order = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'buy',
  type: 'market',
  amount: a('0.01'),
  price: a('61000'),
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: `order:${USER}:partner-desk:1`,
  builderFee: null,
  ...over,
});
const earned = async (sim: TestVenueSimulator, address: string) => {
  const read = (await sim.builderTotals(address)).value;
  return read.known ? (read.value.assets.find((one) => one.asset === 'USDC')?.earned ?? 0n) : 0n;
};

describe("a member's order carries the leader's part", () => {
  it('the exchange pays the leader exactly the part the member agreed to, and the note says what is still to do', async () => {
    const { sim, door } = await exchange();
    const d = door(partsOf(desk(TERMS)));
    const preview = await d.preview(principal, owner, order());
    expect(preview.value.builderFeeBps).toBe(a('2.5'));
    const { prepared, actionKey } = await d.prepare(principal, { owner, signer, intent: order() });
    expect(prepared.builderFee).toEqual({ ...FEE, shares: PARTS });
    expect((await d.stored(principal, actionKey))?.leaderPart).toEqual({ basis: 'answered', terms: TERMS, state: 'to_report' });
    await d.submit(principal, actionKey, await sign(prepared));
    const fee = (await sim.fills(prepared.account, new Date(0))).value.reduce((sum, fill) => sum + fill.builderFee, 0n);
    expect(fee).toBeGreaterThan(0n);
    expect(await earned(sim, LEADER)).toBe((fee * 60n) / 100n);
    expect(await earned(sim, BUILDER.address)).toBe(fee - (fee * 60n) / 100n);
  });

  // Catches: a fee above what the member said yes to when they joined.
  it('a member who agreed to less than our fee pays no more than that', async () => {
    const { door } = await exchange();
    const d = door(partsOf(desk({ ...TERMS, agreedMaxTenthsBp: 10 })));
    expect((await d.preview(principal, owner, order())).value.builderFeeBps).toBe(a('1'));
    const { prepared } = await d.prepare(principal, { owner, signer, intent: order() });
    expect(prepared.builderFee).toEqual({ builder: BUILDER.address, feeBps: a('1'), shares: PARTS });
  });

  // Catches: a sign of the desk in the order of somebody who joined none. Two exchanges at the same moment give out the same numbers.
  it('an order without a desk is signed exactly as with the switch off', async () => {
    const off = await exchange();
    const on = await exchange();
    const before = await off.door().prepare(principal, { owner, signer, intent: order() });
    const d = on.door(partsOf(desk(null)));
    const after = await d.prepare(principal, { owner, signer, intent: order() });
    expect(JSON.stringify(after.prepared, bigints)).toBe(JSON.stringify(before.prepared, bigints));
    expect((await d.stored(principal, after.actionKey))?.leaderPart).toBeNull();
  });

  // Catches: real money that follows a desk nobody decided on yet.
  it('a live exchange never carries a part, and coins carry none', async () => {
    const { door } = await exchange();
    const live = door(partsOf(desk(TERMS)), { live: true });
    const sent = await live.prepare(principal, { owner, signer, intent: order() });
    expect(sent.prepared.builderFee).toEqual(FEE);
    const coins = door(partsOf(desk(TERMS)));
    const sell = order({ symbol: 'BTC-USDC', side: 'sell', price: a('59000'), clientOrderKey: `order:${USER}:partner-desk:coin` });
    const sold = await coins.prepare(principal, { owner, signer, intent: sell });
    expect(sold.prepared.builderFee).toEqual(FEE);
    expect((await coins.stored(principal, sold.actionKey))?.leaderPart).toBeNull();
  });

  // Catches: the same press under one key that becomes another order, or is refused, because the desk's answer changed meanwhile.
  it('the same order asked for again stays the same, whatever the desk says by then', async () => {
    const { sim, door } = await exchange();
    const service = desk(TERMS);
    const d = door(partsOf(service));
    const first = await d.prepare(principal, { owner, signer, intent: order() });
    for (const says of [null, 'away', { ...TERMS, version: 4, agreedMaxTenthsBp: 5 }] as const) {
      service.says = says;
      const again = await d.prepare(principal, { owner, signer, intent: order() });
      expect([again.reused, again.prepared.digest]).toEqual([true, first.prepared.digest]);
    }
    await d.submit(principal, first.actionKey, await sign(first.prepared));
    expect((await d.prepare(principal, { owner, signer, intent: order() })).signed).toBe(true);
    expect(
      (await sim.fills(first.prepared.account, new Date(0))).value.every((f) => f.venueClientOrderId === first.prepared.venueClientOrderId),
    ).toBe(true);
  });
});

it('without an address in the settings nothing about desks runs', () => {
  expect(wirePartnerDesk({ url: ' ', sql: {} as never, internalSecret: '', s2s: undefined })).toBeNull();
});

describe("while the desk's service is away", () => {
  // Catches: an order that waits for it, or a leader's part that is gone without a word.
  it('an order goes out at once: with the last known part, or with a note that nobody could say', async () => {
    const { door } = await exchange();
    const service = desk('away');
    const lastKnown = new Remembered();
    const d = door(partsOf(service, lastKnown));
    const unknown = await d.prepare(principal, { owner, signer, intent: order() });
    expect(unknown.prepared.builderFee).toEqual(FEE);
    expect((await d.stored(principal, unknown.actionKey))?.leaderPart).toEqual({ basis: 'unknown', terms: null, state: 'to_check' });
    lastKnown.rows.set(owner, TERMS);
    const next = door(partsOf(service, lastKnown));
    const known = await next.prepare(principal, { owner, signer, intent: order({ clientOrderKey: `order:${USER}:partner-desk:2` }) });
    expect(known.prepared.builderFee).toEqual({ ...FEE, shares: PARTS });
    expect((await next.stored(principal, known.actionKey))?.leaderPart).toEqual({ basis: 'last_known', terms: TERMS, state: 'to_report' });
  });

  it('a service that hangs costs one order less than a second, and after three such questions no order asks for a while', async () => {
    vi.useRealTimers();
    let questions = 0;
    const hangs: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        questions += 1;
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      });
    const client = createPartnerDeskClient({ baseUrl: 'http://desk.test', internalSecret: 'x'.repeat(40), s2s: undefined, fetchFn: hangs });
    const parts = partsOf(client);
    const started = performance.now();
    for (let i = 0; i < 6; i += 1) expect(await parts.of(owner)).toEqual({ basis: 'unknown', terms: null });
    expect(questions).toBe(3);
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  it('who left the desk is no longer paid for by what was known before', async () => {
    const service = desk(TERMS);
    const lastKnown = new Remembered();
    const parts = partsOf(service, lastKnown);
    await parts.of(owner);
    service.says = null;
    await parts.of(owner);
    service.says = 'away';
    expect(await parts.of(owner)).toEqual({ basis: 'unknown', terms: null });
  });

  it('terms that name another builder than ours are noted, never signed', async () => {
    const { door } = await exchange();
    const d = door(partsOf(desk({ ...TERMS, builder: '0x00000000000000000000000000000000000000b2' })));
    const { prepared, actionKey } = await d.prepare(principal, { owner, signer, intent: order() });
    expect(prepared.builderFee).toEqual(FEE);
    expect((await d.stored(principal, actionKey))?.leaderPart?.state).toBe('to_check');
  });
});

const TESTNET = 'hyperliquid-testnet';
const at = new Date(NOW);
function sent(
  over: Partial<Omit<LeaderPartOrder, 'prepared'>> & { venueId?: string; intent?: PreparedVenueAction['intent'] } = {},
): LeaderPartOrder {
  const { venueId = TESTNET, intent = order({ builderFee: { ...FEE, shares: PARTS } }), ...rest } = over;
  return {
    userId: USER,
    businessKey: `order:${USER}:partner-desk:1`,
    signedAt: at,
    prepared: {
      venueId,
      account: { venueId, owner, subAccount: null },
      signer,
      intent,
      nonce: String(NOW),
      venueClientOrderId: null,
      typedData: {},
      digest: '0x01',
      builderFee: { ...FEE, shares: PARTS },
      preparedAt: at,
      expiresAtMs: NOW + 60_000,
    },
    lastOutcome: { definite: true, accepted: true, venueRef: '77', order: null, asOf: at },
    leaderPart: { basis: 'answered', terms: TERMS, state: 'to_report' },
    ...rest,
  };
}
const refusal = {
  definite: true,
  accepted: false,
  refusal: { venueId: TESTNET, code: 'venue_rejected', detail: 'TEST' },
  asOf: at,
} as const;

class Kept implements LeaderPartOrders {
  readonly ended = new Map<string, string>();
  constructor(readonly orders: LeaderPartOrder[]) {}
  due = async () => this.orders.filter((one) => !this.ended.has(one.businessKey));
  settle = async (one: LeaderPartOrder, state: string) => void this.ended.set(one.businessKey, state);
}
async function finish(kept: Kept, service: ReturnType<typeof desk>, practice = false, parts = partsOf(service), id = TESTNET) {
  const alerts: string[] = [];
  const venue = partial<UserVenue>({
    venue: partial<UserVenue['venue']>({ id, proofLevel: 'partner-sandbox', ...(practice ? { practice: true } : {}) }),
    markets: async () => ({ value: [partial<UserVenueMarket>({ symbol: 'BTC-PERP', baseAsset: 'BTC' })], asOf: at, venueId: TESTNET }),
  });
  const run = finishLeaderParts({
    orders: kept,
    desk: service,
    venues: [venue],
    now: () => at,
    refusedByVenue: (terms) => parts.refusedByVenue(terms),
    alert: (alert) => alerts.push(alert),
  });
  return { run: await run.catch((error: unknown) => error), alerts };
}

describe('what an order left open is finished afterwards', () => {
  it("the desk's service is told once, with the fee, the account and the terms the order was signed under", async () => {
    const kept = new Kept([sent()]);
    const service = desk(TERMS);
    expect((await finish(kept, service)).run).toEqual({ reported: 1, missed: 0, refused: 0 });
    await finish(kept, service);
    expect(service.told).toEqual([
      {
        network: TESTNET,
        member: owner,
        account: owner,
        deskId: TERMS.deskId,
        termsVersion: 3,
        feeTenthsBp: 25,
        nonce: String(NOW),
        preparedAt: at.toISOString(),
        expiresAt: new Date(NOW + 60_000).toISOString(),
        orders: [
          {
            cloid: venueClientOrderId(TESTNET, order().clientOrderKey),
            venueOrderId: '77',
            coin: 'BTC',
            side: 'buy',
            size: '0.01',
            limitPrice: '61000',
            tif: 'Ioc',
            reduceOnly: false,
            outcome: 'accepted',
          },
        ],
      },
    ]);
  });

  it('while it is away the order waits, and it is told as soon as it is back', async () => {
    const kept = new Kept([sent()]);
    const service = desk('away');
    expect((await finish(kept, service)).run).toBeInstanceOf(DeskUnavailable);
    expect(kept.ended.size).toBe(0);
    service.says = TERMS;
    await finish(kept, service);
    expect(service.told).toHaveLength(1);
  });

  // Catches: a leader who lost their part while the service was away, and nobody who knows.
  it('an order that carried nothing is looked up at the time it was made: a member is an alert, everybody else is done', async () => {
    const open = { basis: 'unknown', terms: null, state: 'to_check' } as const;
    const member = new Kept([sent({ leaderPart: open })]);
    const service = desk(TERMS);
    expect(await finish(member, service)).toEqual({ run: { reported: 0, missed: 1, refused: 0 }, alerts: ['trade.leader_part_missed'] });
    expect(service.asked).toEqual([at]);
    expect([...member.ended.values()]).toEqual(['missed']);
    const nobody = new Kept([sent({ leaderPart: open })]);
    expect((await finish(nobody, desk(null))).alerts).toEqual([]);
    expect([...nobody.ended.values()]).toEqual(['done']);
  });

  // Catches: a leader who reads nothing of what a trade in the app paid them, because our own exchange names its orders in letters.
  it('an order on our own practice exchange is told too, and found by the id it was sent with', async () => {
    const id = 'intafaced-practice';
    const service = desk(TERMS);
    const answer = { definite: true, accepted: true, venueRef: '0123abcd-1-2', order: null, asOf: at } as const;
    const { run, alerts } = await finish(new Kept([sent({ venueId: id, lastOutcome: answer })]), service, true, partsOf(service), id);
    expect([run, alerts]).toEqual([{ reported: 1, missed: 0, refused: 0 }, []]);
    const cloid = venueClientOrderId(id, order().clientOrderKey);
    expect(service.told).toMatchObject([{ network: id, orders: [{ cloid, venueOrderId: null, outcome: 'accepted' }] }]);
  });

  it('a refused order owes nobody anything, and another practice exchange is never told of', async () => {
    const service = desk(TERMS);
    const kept = new Kept([sent({ lastOutcome: refusal })]);
    await finish(kept, service);
    const practice = new Kept([sent()]);
    await finish(practice, service, true);
    expect([service.told, [...kept.ended.values()], [...practice.ended.values()]]).toEqual([[], ['done'], ['done']]);
  });

  // Catches: a member who can't trade, and can't close, because the exchange doesn't know the address of their leader.
  it('after an order refused for whom it pays, the next ones go without the part, and what is due is noted', async () => {
    const service = desk(TERMS);
    const parts = partsOf(service);
    const because = (detail: string) => new Kept([sent({ lastOutcome: { ...refusal, refusal: { ...refusal.refusal, detail } } })]);
    expect((await finish(because('Insufficient margin'), service, false, parts)).alerts).toEqual([]);
    expect((await parts.of(owner)).basis).toBe('answered');
    expect((await finish(because('Builder does not exist'), service, false, parts)).alerts).toEqual(['trade.leader_part_refused_by_venue']);
    const answer = await parts.of(owner);
    const dear = { ...FEE, feeBps: a('5') };
    expect(withLeadersPart(dear, answer)).toEqual(FEE);
    expect(partOf(FEE, answer)).toEqual({ basis: 'withheld', terms: TERMS, state: 'to_check' });
    vi.setSystemTime(NOW + 61 * 60_000);
    expect((await parts.of(owner)).basis).toBe('answered');
  });

  it('one order the service does not take holds no other up, and a person hears of it', async () => {
    const service = desk(TERMS);
    const take = service.placedElsewhere;
    service.placedElsewhere = async (orders) => {
      if (orders.nonce === '1') throw new DeskRefused('it answered 409');
      return take(orders);
    };
    const strange = sent();
    const kept = new Kept([{ ...strange, businessKey: 'strange', prepared: { ...strange.prepared, nonce: '1' } }, sent()]);
    const { run, alerts } = await finish(kept, service);
    expect(run).toEqual({ reported: 1, missed: 0, refused: 1 });
    expect(alerts).toEqual(['trade.leader_part_not_reported']);
    expect(kept.ended.get('strange')).toBe('report_refused');
  });

  it('of several orders in one action only those that can have reached the book are told, and an unclear answer is told as one', () => {
    const fee = { ...FEE, shares: PARTS };
    const leg = (part: string, over: Partial<PlaceUserOrderIntent> = {}) =>
      order({ clientOrderKey: `order:${USER}:group:${part}`, builderFee: fee, ...over });
    const intent = {
      kind: 'place_orders' as const,
      actionKey: `order:${USER}:group`,
      orders: [
        leg('entry'),
        leg('stop_loss', { side: 'sell', reduceOnly: true, trigger: { price: a('50000'), source: 'mark', role: 'stop_loss' } }),
        leg('take_profit', { side: 'sell', reduceOnly: true, trigger: { price: a('90000'), source: 'mark', role: 'take_profit' } }),
      ],
    };
    const taken = { definite: true, accepted: true, venueRef: '8', order: null, asOf: at } as const;
    const held = { ...taken, venueRef: null };
    const group = sent({ intent, lastOutcome: { ...taken, legs: [taken, held, refusal] } });
    const coins = new Map([['BTC-PERP', 'BTC']]);
    const told = reportOf(group, { terms: TERMS, fee }, coins)!;
    expect(told.orders.map((one) => [one.venueOrderId, one.tif, one.outcome])).toEqual([
      ['8', 'Ioc', 'accepted'],
      [null, 'Gtc', 'accepted'],
    ]);
    const unclear = reportOf({ ...group, lastOutcome: null }, { terms: TERMS, fee }, coins)!;
    expect(unclear.orders.map((one) => one.outcome)).toEqual(['unknown', 'unknown', 'unknown']);
  });
});

const bigints = (_key: string, value: unknown) => (typeof value === 'bigint' ? value.toString() : value);
