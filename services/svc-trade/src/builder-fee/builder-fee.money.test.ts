import type http from 'node:http';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { MemoryLedger, formatAmount, houseFees, parseAmount, recipes, venueBuilderFeeReceivable } from '@intafaced/ledger-client';
import { splitBuilderFee, type PlaceUserOrderIntent, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from '../venue/http-user-venue.js';
import { InMemoryPreparedActionStore } from '../venue/prepared-action-store.js';
import { UserVenueDoor, type BuilderFeeValue } from '../venue/user-venue-door.js';
import { postBuilderFees } from './builder-fee-poster.js';
import { builderFeeRecon, expectedBuilderFee } from './builder-fee-recon.js';
import { bookFoundFees, forgottenOrders } from './builder-fee-found.js';
import { tellDeskOfForgotten } from '../partner-desk/forgotten-orders.js';
import { DeskUnavailable, type PartnerDesk } from '../partner-desk/desk-terms.js';
import type { DeskTerms, OrdersPlacedElsewhere } from '@intafaced/partner-desk-contract';
import { InMemoryBuilderFeeStore, type BuilderFeeAccount } from './builder-fee-store.js';
import { listedTestStore } from '../venue/venue-listing-store.js';
import { StoreVenueRoutingGate } from '../venue/venue-listing.js';
import { tradeLedgerOver } from '../ledger-client.js';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterAll(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111b7';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333b7',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade builder fee')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b7', feeBps: a('1') };
const approveStepUp: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
  },
};

async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

let server: http.Server;
let sim: TestVenueSimulator;
let url: string;
let door: UserVenueDoor;
const actions = new InMemoryPreparedActionStore();
const start = new Date(TEST_NOW_MS - 60_000);

beforeAll(async () => {
  ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  const { seedTestVenue } = await import('@intafaced/venue-sim');
  await seedTestVenue(sim);
  sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('200000'), 'deposit:test:builder-fee');
  sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'BTC', a('10'), 'deposit:test:builder-fee:btc');
  door = new UserVenueDoor({
    connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
    appEnv: 'test',
    store: actions,
    stepUp: approveStepUp,
    builder: BUILDER,
    slippageCapBps: null,
    closeSlippageBps: 1000,
    now: () => new Date(TEST_NOW_MS),
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
  });
  const approve = await door.prepare(principal, {
    owner,
    signer,
    intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') },
    actionKey: `approve-builder:${USER}:1`,
  });
  await door.submit(principal, approve.actionKey, await sign(approve.prepared));
  for (const n of [1, 2]) {
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'sell',
      type: 'limit',
      amount: a('0.1'),
      price: a('59990'),
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `order:${USER}:builder-fee:${n}`,
      builderFee: null,
    };
    const prepared = await door.prepare(principal, { owner, signer, intent });
    const out = await door.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(out.outcome).toMatchObject({ definite: true, accepted: true });
  }
});
afterAll(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
);

let ledger: MemoryLedger & RecipePoster;
let store: InMemoryBuilderFeeStore;
const account = (): BuilderFeeAccount => ({ userId: USER, account: { venueId: sim.venue.id, owner, subAccount: null }, since: start });
beforeEach(() => {
  ledger = tradeLedgerOver(new MemoryLedger({ idempotencyConflict: 'refuse' }));
  store = new InMemoryBuilderFeeStore(() => [account()]);
});
const venue = () => door.venue();
const routedOrders = (venueId: string, ids: readonly string[]) => actions.builderFeeOrders(venueId, ids);
const ourOrders = (venueId: string, acct: { owner: string; subAccount: string | null }, ids: readonly string[]) =>
  actions.builderFeeSharesOf(venueId, acct, ids);
const deps = () => ({ venue, ledger, store, routedOrders, ourOrders, builder: BUILDER.address, now: () => new Date(TEST_NOW_MS) });
const period = () => [start, new Date(TEST_NOW_MS + 60_000)] as const;
const market = async (symbol: string) => (await (await venue()).markets(null)).value.find((m) => m.symbol === symbol)!;
const venueFees = async () => (await (await venue()).fills(account().account, start)).value.filter((f) => f.builderFee > 0n);

describe('the builder-fee poster', () => {
  it('posts one builderFeeEarn per fill with a builder fee, however often it runs; revenue equals the venue fees', async () => {
    const fills = await venueFees();
    expect(fills.length).toBeGreaterThanOrEqual(2);
    const first = await postBuilderFees(deps());
    const again = await postBuilderFees(deps());
    expect(first).toMatchObject({ venueId: sim.venue.id, accounts: 1, posted: fills.length, refused: 0 });
    expect(again.posted).toBe(0);
    const asset = fills[0]!.feeAsset;
    const sum = fills.filter((f) => f.feeAsset === asset).reduce((s, f) => s + f.builderFee, 0n);
    expect((await ledger.balance(houseFees('builder', asset))).amount).toBe(sum);
    expect((await ledger.balance(venueBuilderFeeReceivable(sim.venue.id, asset))).amount).toBe(-sum);
    for (const f of fills) {
      const tx = await ledger.getTxByKey(`builder-fee:${sim.venue.id}:${owner}:${f.fillId}`);
      expect(tx?.entries.length).toBe(2);
    }
  });

  it('a crash after the post and before the record: the re-run posts nothing new and records the fill', async () => {
    let fail = true;
    const crashing = Object.assign(Object.create(store) as InMemoryBuilderFeeStore, {
      record: async (...args: Parameters<InMemoryBuilderFeeStore['record']>) => {
        if (fail) throw new Error('crash before the record');
        return store.record(...args);
      },
      accounts: (id: string) => store.accounts(id),
    });
    await expect(postBuilderFees({ ...deps(), store: crashing })).rejects.toThrow('crash before the record');
    const asset = (await venueFees())[0]!.feeAsset;
    const once = (await ledger.balance(houseFees('builder', asset))).amount;
    fail = false;
    await postBuilderFees(deps());
    expect((await ledger.balance(houseFees('builder', asset))).amount).toBeGreaterThanOrEqual(once);
    const fills = await venueFees();
    expect((await ledger.balance(houseFees('builder', asset))).amount).toBe(fills.reduce((s, f) => s + f.builderFee, 0n));
    expect(store.rows.size).toBe(fills.length);
  });
});

describe('the builder-fee recon (J-derivatives-17 #1 #2)', () => {
  it("#1 #3 over HTTP: the TEST venue's own totals for our builder address match the ledger's earned and owed; its switch reads them not known", async () => {
    await postBuilderFees(deps());
    const v = (await builderFeeRecon(deps(), ...period())).venues[0]!;
    if (v.state !== 'read') throw new Error('venue not read');
    const fills = await venueFees();
    const earned = fills.reduce((sum, f) => sum + f.builderFee, 0n);
    expect(v).toMatchObject({ verdict: 'matched', compared: fills.length });
    expect(v.venueTotals).toMatchObject({
      state: 'known',
      builder: BUILDER.address,
      rows: [{ assetId: fills[0]!.feeAsset, venueEarned: formatAmount(earned), ledgerEarned: formatAmount(earned), earnedMatched: true }],
    });
    expect(v.venueTotals.state === 'known' && v.venueTotals.rows[0]!.venueUnclaimed).toBe(v.owed[0]!.amount);
    sim.switches.builderTotalsUnknown = true;
    try {
      const off = (await builderFeeRecon(deps(), ...period())).venues[0]!;
      expect(off).toMatchObject({
        verdict: 'totals_unknown',
        matched: false,
        venueTotals: { state: 'unknown', reason: 'venue_not_known' },
      });
    } finally {
      sim.switches.builderTotalsUnknown = false;
    }
  });

  it('#2: a fee the ledger holds and the venue does not report is a break too, never netted away', async () => {
    await postBuilderFees(deps());
    const ghost = { venueId: sim.venue.id, venueAccount: owner, fillId: 'ghost-1', assetId: 'USDC', amount: a('0.3'), userId: USER };
    const tx = await ledger.post(recipes.builderFeeEarn(ghost));
    await store.record(
      { ...ghost, account: account().account, filledAt: new Date(TEST_NOW_MS), status: 'posted', refusalCode: null, ledgerTxId: tx.id },
      new Date(TEST_NOW_MS),
    );
    const v = (await builderFeeRecon(deps(), ...period())).venues[0]!;
    if (v.state !== 'read') throw new Error('venue not read');
    expect(v.matched).toBe(false);
    expect(v.lines.find((l) => l.fillId === 'ghost-1')).toMatchObject({
      status: 'not_reported_by_venue',
      venueAmount: null,
      ledgerAmount: '0.3',
    });
    const usdc = v.totals.find((t) => t.assetId === 'USDC');
    if (usdc) expect(usdc.matched).toBe(false);
  });
});

describe('the builder-fee recon (J-derivatives-17 #3 #4 #5)', () => {
  const read = async (d = deps()) => {
    const v = (await builderFeeRecon(d, ...period())).venues[0]!;
    if (v.state !== 'read') throw new Error('venue not read');
    return v;
  };

  it('#3: fees earned and not yet paid out are owed by the venue, from the ledger; a payout received lowers it', async () => {
    expect((await read()).owed).toEqual([]);
    await postBuilderFees(deps());
    const fills = await venueFees();
    const asset = fills[0]!.feeAsset;
    const earned = fills.reduce((s, f) => s + f.builderFee, 0n);
    expect((await read()).owed).toEqual([{ assetId: asset, amount: formatAmount(earned), state: 'owed' }]);
    expect((await ledger.balance(venueBuilderFeeReceivable(sim.venue.id, asset))).amount).toBe(-earned);
    const part = earned / 2n;
    await ledger.post(recipes.builderFeeReceive({ venueId: sim.venue.id, claimId: 'payout-1', assetId: asset, amount: part }));
    expect((await read()).owed).toEqual([{ assetId: asset, amount: formatAmount(earned - part), state: 'owed' }]);
    await ledger.post(recipes.builderFeeReceive({ venueId: sim.venue.id, claimId: 'payout-2', assetId: asset, amount: earned }));
    expect((await read()).owed).toEqual([{ assetId: asset, amount: formatAmount(-part), state: 'overpaid' }]);
    expect(ledger.journal().filter((t) => t.reason !== 'trade.builder_fee.earned' && t.reason !== 'trade.builder_fee.received')).toEqual(
      [],
    );
  });

  it('#4: a fill charged other than its order rate, or charged with no routed order of ours, is a named gap', async () => {
    const routed = (await venueFees()).sort((x, y) => x.filledAt.getTime() - y.filledAt.getTime() || x.fillId.localeCompare(y.fillId));
    const higher = async (venueId: string, ids: readonly string[]) =>
      new Map([...(await routedOrders(venueId, ids))].map(([id]) => [id, a('2')] as const));
    const v = await read({ ...deps(), routedOrders: higher });
    expect(v.volume[0]).toMatchObject({ matched: false });
    expect(v.volumeGaps.map((g) => [g.fillId, g.reason, g.feeBps])).toEqual(routed.map((f) => [f.fillId, 'fee_differs', '2']));
    for (const g of v.volumeGaps) {
      const f = routed.find((x) => x.fillId === g.fillId)!;
      const expected = expectedBuilderFee(f, await market(f.symbol), a('2'))!;
      expect(g).toMatchObject({
        expectedFee: formatAmount(expected),
        chargedFee: formatAmount(f.builderFee),
        gap: formatAmount(f.builderFee - expected),
      });
    }
    const none = await read({ ...deps(), routedOrders: async () => new Map() });
    expect(none.volumeGaps.map((g) => g.reason)).toEqual(routed.map(() => 'not_a_routed_order'));
    expect(none.volume).toEqual([]);
    const [first, second] = routed;
    const offset = async (venueId: string, ids: readonly string[]) => {
      const out = new Map(await routedOrders(venueId, ids));
      out.set(first!.venueClientOrderId!, a('0.5'));
      out.set(second!.venueClientOrderId!, a('1.5'));
      return out;
    };
    const mixed = await read({ ...deps(), routedOrders: offset });
    expect(mixed.volume[0]).toMatchObject({ matched: false });
    expect(mixed.volumeGaps.map((g) => g.fillId)).toEqual([first!.fillId, second!.fillId]);
    const unlisted = await read({
      ...deps(),
      venue: async () => {
        const real = await venue();
        return new Proxy(real, {
          get: (target, key) =>
            key === 'markets'
              ? async () => ({ value: [], asOf: new Date(TEST_NOW_MS) })
              : typeof Reflect.get(target, key) === 'function'
                ? Reflect.get(target, key).bind(target)
                : Reflect.get(target, key),
        });
      },
    });
    expect(unlisted.volumeGaps.map((g) => [g.reason, g.expectedFee, g.gap])).toEqual(routed.map(() => ['market_unknown', null, null]));
  });
});

const ledgerBefore = (fills: readonly { readonly venueClientOrderId: string | null }[], known: string | null) =>
  fills.filter((fill) => fill.venueClientOrderId === known).length;

describe('review fixes: what stops a run, what is skipped, and what is a break', () => {
  // Catches: the fee of an order from another app booked as income of ours.
  it('a fee on an order that is not ours is written down and never booked', async () => {
    const fills = await venueFees();
    const run = await postBuilderFees({ ...deps(), ourOrders: async () => new Map() });
    expect(run).toMatchObject({ posted: 0, notOurOrder: fills.length });
    expect(ledger.journal()).toHaveLength(0);
    expect([...store.rows.values()].map((row) => row.status)).toEqual(fills.map(() => 'not_our_order'));
  });

  const found = async (over: Partial<Parameters<typeof builderFeeRecon>[0]> = {}, cameBackAt: Date | null = null) => {
    const [read] = (await builderFeeRecon({ ...deps(), ...over }, ...period())).venues;
    if (read?.state !== 'read') throw new Error('the venue was not read');
    return { read, ...(await bookFoundFees({ ledger, store, now: deps().now, cameBackAt }, read)) };
  };

  // Catches: a fee on an order of ours that the exchange lists after a newer one, which the poster has passed by then, told every day and never booked.
  it('a fill that is listed late is booked by the comparison with the exchange, once', async () => {
    const fills = await venueFees();
    for (const fill of fills.slice(1))
      await ledger.postRecipe({
        recipe: 'builderFeeEarn',
        input: {
          venueId: sim.venue.id,
          venueAccount: owner,
          fillId: fill.fillId,
          assetId: fill.feeAsset,
          amount: formatAmount(fill.builderFee),
          userId: USER,
        },
      });
    expect(await found()).toMatchObject({ late: 1, forgotten: 0, read: { verdict: 'break' } });
    expect(await found()).toMatchObject({ late: 0, forgotten: 0, read: { matched: true } });
    await postBuilderFees(deps());
    expect(ledger.journal()).toHaveLength(fills.length);
  });

  // Catches: our fees on the last orders before a loss, which the restored database has forgotten, missing from our books for good; and the same
  // rule booking a fee that another app earned.
  it('after a comeback the fees on forgotten orders are booked when they are exactly what the exchange owes us more', async () => {
    const fills = await venueFees();
    const [first] = fills;
    const knows = (ids: readonly string[]) => new Map(ids.filter((id) => id === first!.venueClientOrderId).map((id) => [id, []] as const));
    const over = { ourOrders: async (_venue: string, _account: unknown, ids: readonly string[]) => knows(ids) };
    await postBuilderFees({ ...deps(), ...over });
    expect(ledger.journal().length).toBeLessThan(fills.length);
    const back = new Date(TEST_NOW_MS + 1);
    // Without a comeback, or with one from before these trades, nobody forgot anything.
    for (const when of [null, start]) expect(await found(over, when)).toMatchObject({ late: 0, forgotten: 0 });

    // One of them was another app's: the exchange owes us less than all the unknown ones together.
    const totals = (less: bigint) => async () => {
      const real = await door.venue();
      return new Proxy(real, {
        get: (own, name) => {
          const value = Reflect.get(own, name, own);
          if (name !== 'builderTotals') return typeof value === 'function' ? value.bind(own) : value;
          return async (builder: string) => {
            const read = await own.builderTotals!(builder);
            if (!read.value.known) return read;
            const assets = read.value.value.assets.map((one) => ({ ...one, earned: one.earned - less, unclaimed: one.unclaimed - less }));
            return { ...read, value: { known: true, value: { ...read.value.value, assets } } };
          };
        },
      });
    };
    expect(await found({ ...over, venue: totals(1n) }, back)).toMatchObject({ forgotten: 0, read: { verdict: 'break' } });
    expect(await found(over, back)).toMatchObject({ late: 0, forgotten: fills.length - ledgerBefore(fills, first!.venueClientOrderId) });
    expect(ledger.journal()).toHaveLength(fills.length);
    expect(await found(over, back)).toMatchObject({ forgotten: 0, read: { matched: true } });
  });

  // Catches: after a comeback nothing of our fee booked at all as soon as one forgotten order was of a leader's group, because the exchange
  // credited us only our part; or the leader's part booked as ours.
  it('after a comeback the fee on a forgotten order of a leader’s group is booked without the leader’s part, once', async () => {
    const fills = await venueFees();
    const shares = [{ address: '0x00000000000000000000000000000000000000c7', perHundredThousand: 20_000 }];
    const kept = fills.map((fill) => splitBuilderFee(fill.builderFee, shares).kept);
    const all = kept.reduce((sum, one) => sum + one, 0n);
    const credited = async () => {
      const real = await door.venue();
      return new Proxy(real, {
        get: (own, name) => {
          const value = Reflect.get(own, name, own);
          if (name !== 'builderTotals') return typeof value === 'function' ? value.bind(own) : value;
          return async (builder: string) => {
            const read = await own.builderTotals!(builder);
            if (!read.value.known) return read;
            const assets = read.value.value.assets.map((one) => ({ ...one, earned: all, unclaimed: all }));
            return { ...read, value: { known: true, value: { ...read.value.value, assets } } };
          };
        },
      });
    };
    const over = { ourOrders: async () => new Map(), venue: credited };
    const back = new Date(TEST_NOW_MS + 1);
    await postBuilderFees({ ...deps(), ...over });
    expect(await found(over, back)).toMatchObject({ late: 0, forgotten: 0, read: { verdict: 'break' } });
    const asks = { ...over, forgottenShares: async () => shares };
    expect(await found(asks, back)).toMatchObject({ late: 0, forgotten: fills.length });
    const asset = fills[0]!.feeAsset;
    expect((await ledger.balance(houseFees('builder', asset))).amount).toBe(all);
    expect([...store.rows.values()].map((row) => row.amount)).toEqual(kept);
    expect(await found(asks, back)).toMatchObject({ late: 0, forgotten: 0, read: { matched: true } });
    expect(ledger.journal()).toHaveLength(fills.length);
  });

  // Catches: a leader paid by the exchange for an order that the lost database took from their desk too, so that their statement never adds up; our
  // fee booked before the desk knows, after which nobody looks at the order again; and a stop from before the loss that goes off after it, which
  // kept every other forgotten fee out of our books.
  it('after a comeback the leaders’ desk hears of a forgotten order before its fee is booked, also of one that fills later', async () => {
    const fills = await venueFees();
    const placedAt = new Date(TEST_NOW_MS - 1);
    const listed = async (id = sim.venue.id) => {
      const real = await door.venue();
      const placed = fills.map((fill) => ({
        placedAt,
        order: { ...fill, venueOrderId: '7', type: 'limit', timeInForce: 'GTC', reduceOnly: false },
      }));
      return new Proxy(real, {
        get: (own, name) => {
          const value = Reflect.get(own, name, own);
          if (name === 'orderHistory') return async () => ({ value: placed, asOf: new Date(TEST_NOW_MS) });
          if (name === 'venue') return { ...own.venue, id };
          return typeof value === 'function' ? value.bind(own) : value;
        },
      });
    };
    const over = { ourOrders: async () => new Map() };
    const reports: OrdersPlacedElsewhere[] = [];
    let away = true;
    const terms: DeskTerms = {
      deskId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      version: 3,
      builder: BUILDER.address,
      agreedMaxTenthsBp: 10,
      recipients: [{ address: '0x00000000000000000000000000000000000000c7', share: 20_000 }],
    };
    const desk: PartnerDesk = {
      terms: async () => terms,
      placedElsewhere: async (report) => {
        if (away) throw new DeskUnavailable('away');
        expect(ledger.journal()).toHaveLength(0);
        reports.push(report);
      },
    };
    // The fills themselves are from after the comeback. Only their orders are from before it.
    const back = fills[0]!.filledAt;
    const run = async () => {
      const [read] = (await builderFeeRecon({ ...deps(), ...over, venue: () => listed(), cameBackAt: back }, ...period())).venues;
      if (read?.state !== 'read') throw new Error('the venue was not read');
      const tellLeadersDesk = async (lines: Parameters<typeof forgottenOrders>[1]) => {
        await tellDeskOfForgotten(
          { desk, venue: await listed('intafaced-practice'), alert: () => undefined },
          forgottenOrders(read.venueId, lines),
        );
      };
      return bookFoundFees({ ledger, store, now: deps().now, cameBackAt: back, tellLeadersDesk }, read);
    };
    await expect(run()).rejects.toThrow(DeskUnavailable);
    expect(ledger.journal()).toHaveLength(0);
    away = false;
    expect(await run()).toMatchObject({ late: 0, forgotten: fills.length });
    expect(ledger.journal()).toHaveLength(fills.length);
    expect(reports.map((one) => one.orders[0]!.cloid).toSorted()).toEqual(
      [...new Set(fills.map((one) => one.venueClientOrderId))].toSorted(),
    );
    for (const report of reports) {
      const fill = fills.find((one) => one.venueClientOrderId === report.orders[0]!.cloid)!;
      expect(report).toMatchObject({ member: owner, deskId: terms.deskId, termsVersion: 3, feeTenthsBp: 10 });
      expect(report.orders).toMatchObject([
        { coin: 'BTC', side: fill.side, size: formatAmount(fill.amount), outcome: 'accepted', tif: 'Gtc' },
      ]);
    }
    expect(await run()).toMatchObject({ late: 0, forgotten: 0 });
    expect(reports).toHaveLength(new Set(fills.map((one) => one.venueClientOrderId)).size);
  });

  // Catches: two workers, or one that starts while the old one still runs, that each book the same fee.
  it('two runs at the same moment book every fill once', async () => {
    const fills = await venueFees();
    await Promise.all([1, 2, 3].map(() => postBuilderFees(deps())));
    expect(ledger.journal()).toHaveLength(fills.length);
    const asset = fills[0]!.feeAsset;
    expect((await ledger.balance(houseFees('builder', asset))).amount).toBe(fills.reduce((sum, f) => sum + f.builderFee, 0n));
  });

  it('the posting freeze or an idempotency conflict stops the run; it is never recorded against a fill', async () => {
    for (const code of ['ledger.frozen', 'ledger.idempotency_conflict']) {
      const refusing = { post: async () => Promise.reject(Object.assign(new Error(code), { code })) };
      await expect(postBuilderFees({ ...deps(), ledger: tradeLedgerOver(refusing) })).rejects.toThrow(code);
    }
    expect(store.rows.size).toBe(0);
  });

  it('the same amount in another asset is a break, and each side counts in its own asset', async () => {
    const [fill] = await venueFees();
    const other = fill!.feeAsset === 'USDC' ? 'USDT' : 'USDC';
    const tx = await ledger.post(
      recipes.builderFeeEarn({
        venueId: sim.venue.id,
        venueAccount: owner,
        fillId: fill!.fillId,
        assetId: other,
        amount: fill!.builderFee,
        userId: USER,
      }),
    );
    await store.record(
      {
        venueId: sim.venue.id,
        fillId: fill!.fillId,
        userId: USER,
        account: account().account,
        assetId: other,
        amount: fill!.builderFee,
        filledAt: fill!.filledAt,
        status: 'posted',
        refusalCode: null,
        ledgerTxId: tx.id,
      },
      new Date(TEST_NOW_MS),
    );
    const v = (await builderFeeRecon(deps(), ...period())).venues[0]!;
    if (v.state !== 'read') throw new Error('venue not read');
    expect(v.lines.find((l) => l.fillId === fill!.fillId)).toMatchObject({ status: 'amounts_differ', ledgerAssetId: other });
    expect(v.totals.find((t) => t.assetId === other)).toMatchObject({ venueTotal: '0', matched: false });
  });

  it('a fill recorded as posted whose transaction the ledger does not have, and the venue no longer reports, is listed', async () => {
    await store.record(
      {
        venueId: sim.venue.id,
        fillId: 'lost-1',
        userId: USER,
        account: account().account,
        assetId: 'USDC',
        amount: a('0.1'),
        filledAt: new Date(TEST_NOW_MS),
        status: 'posted',
        refusalCode: null,
        ledgerTxId: 'tx-gone',
      },
      new Date(TEST_NOW_MS),
    );
    const v = (await builderFeeRecon(deps(), ...period())).venues[0]!;
    if (v.state !== 'read') throw new Error('venue not read');
    expect(v.matched).toBe(false);
    expect(v.lines.find((l) => l.fillId === 'lost-1')).toMatchObject({ status: 'ledger_missing', venueAmount: null, ledgerAmount: null });
  });
});
