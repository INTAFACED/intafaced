import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { compare, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import {
  VenueRefusalError,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueAccountSummary,
  type UserVenuePosition,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { marginUseOf, readDeskSnapshot } from './desk-snapshot.js';
import { InMemoryMarginUseStore } from './margin-use-store.js';
import { MarginUseUnreadError, MarginUseWatch, marginUseLevels, type MarginUseWarning } from './margin-use-watch.js';
import type { PreparedActionStore } from './prepared-action-store.js';
import { requestLane } from './venue-lane.js';
import { sampleOf, VenueMarginSamples } from './venue-margin-samples.js';

const a = parseAmount;
const PERSON = '11111111-1111-4111-8111-1111111111d1';
const OTHER = '11111111-1111-4111-8111-1111111111d2';
const LEVELS = marginUseLevels('80,90');

function wallet(name: string) {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST margin use ${name}`)));
  const owner = key.address.toLowerCase();
  return {
    owner,
    async run(sim: TestVenueSimulator, account: UserVenueAccount, intent: VenueIntent) {
      const prepared = await sim.prepare(account, { role: 'owner', address: owner }, intent);
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner });
    },
  };
}

const order = (symbol: string, side: 'buy' | 'sell', amount: string, price: string, key: string): VenueIntent => ({
  kind: 'place_order',
  symbol,
  side,
  type: 'limit',
  amount: a(amount),
  price: a(price),
  timeInForce: key.startsWith('maker') ? 'GTC' : 'IOC',
  reduceOnly: false,
  clientOrderKey: key,
  builderFee: null,
});

async function world(levels: readonly Amount[] | null = LEVELS) {
  let now = Date.UTC(2026, 11, 2, 6, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date((now += 1000)), markets: TEST_VENUE_MARKETS, chainId: 84532 });
  const maker = wallet('maker');
  const makerAccount: UserVenueAccount = { venueId: sim.venue.id, owner: maker.owner, subAccount: null };
  sim.deposit(makerAccount, 'USDC', a('1000000'), 'chain:margin-use:maker');

  const person = async (name: string, symbol: string, marginMode: 'cross' | 'isolated') => {
    const who = wallet(name);
    const account: UserVenueAccount = { venueId: sim.venue.id, owner: who.owner, subAccount: null };
    sim.deposit(account, 'USDC', a('1000'), `chain:margin-use:${name}`);
    const leverage: VenueIntent = { kind: 'update_leverage', symbol, leverageBps: 200_000, marginMode };
    await maker.run(sim, makerAccount, leverage);
    await who.run(sim, account, leverage);
    sim.setMark(symbol, a('100'));
    expect(await maker.run(sim, makerAccount, order(symbol, 'sell', '50', '100', `maker:${name}:ask`))).toMatchObject({ accepted: true });
    expect(await who.run(sim, account, order(symbol, 'buy', '50', '100', `order:${name}:open`))).toMatchObject({ accepted: true });
    const position = async () => (await sim.positions(account)).value.find((p) => p.symbol === symbol) ?? null;
    expect(await position()).toMatchObject({ marginMode });
    const use = async () => {
      const s = (await sim.accountSummary(account)).value;
      return marginUseOf(s.usedMargin, s.equity);
    };
    const pushPast = async (level: string) => {
      for (let p = 100; p > 1; p -= 0.25) {
        sim.setMark(symbol, a(p.toFixed(2)));
        const u = await use();
        if (u !== null && compare(a(u), a(level)) >= 0) {
          expect(await position(), `the position is still open at ${u}%`).not.toBeNull();
          return u;
        }
      }
      throw new Error(`margin use never reached ${level}%`);
    };
    const backToStart = async () => {
      sim.setMark(symbol, a('100'));
      return use();
    };
    return { account, use, pushPast, backToStart };
  };

  const signed: { userId: string; owner: string; subAccount: string | null }[] = [];
  const warnings: MarginUseWarning[] = [];
  const store = new InMemoryMarginUseStore();
  const kept: { owner: string; equity: string }[] = [];
  const watch = new MarginUseWatch({
    venue: async () => sim,
    accounts: async () => signed,
    orderedSince: async () => [],
    store,
    keepForMarginHistory: async (account, read) => {
      kept.push({ owner: account.owner, equity: formatAmount(read.value.equity) });
    },
    publish: async (w) => {
      warnings.push(w);
    },
    levels,
    now: () => new Date(now),
  });
  const link = (userId: string, account: UserVenueAccount) => signed.push({ userId, owner: account.owner, subAccount: account.subAccount });
  return { sim, person, watch, warnings, kept, link };
}

describe('the margin-use warning, on by default', () => {
  it('warns a cross-margin trader who turned nothing on, once per crossing, and Home carries it while past the level', async () => {
    const w = await world();
    const p = await w.person('cross', 'XCRS-PERP', 'cross');
    w.link(PERSON, p.account);
    const start = await p.use();
    expect(start !== null && compare(a(start), a('80')) < 0, `starts below 80% (at ${start}%)`).toBe(true);

    await w.watch.tick();
    expect(w.warnings).toEqual([]);
    expect(await w.watch.workItems(PERSON)).toEqual([]);

    const at = await p.pushPast('80');
    await w.watch.tick();
    const first = w.warnings.filter((x) => x.level === '80');
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      userId: PERSON,
      owner: p.account.owner,
      subAccount: null,
      level: '80',
      marginUse: at,
      asset: 'USDC',
      test: true,
      alertKey: `margin-use:${PERSON}:${p.account.venueId}:${p.account.owner}:-:80:0`,
    });
    await w.watch.tick();
    expect(w.warnings.filter((x) => x.level === '80')).toHaveLength(1);

    const items = await w.watch.workItems(PERSON);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: `margin_use:${p.account.venueId}:${p.account.owner}:-`,
      kind: 'margin_use',
      source: 'trade',
      severity: 'warning',
      titleKey: 'trade.margin_use.high',
      link: '/trade/positions',
    });
    expect(compare(a(items[0]!.ratio!), a('0.8'))).toBeGreaterThanOrEqual(0);
    expect(await w.watch.workItems(OTHER)).toEqual([]);

    await p.backToStart();
    await w.watch.tick();
    expect(await w.watch.workItems(PERSON)).toEqual([]);
    await p.pushPast('80');
    await w.watch.tick();
    const again = w.warnings.filter((x) => x.level === '80');
    expect(again.map((x) => x.alertKey)).toEqual([
      `margin-use:${PERSON}:${p.account.venueId}:${p.account.owner}:-:80:0`,
      `margin-use:${PERSON}:${p.account.venueId}:${p.account.owner}:-:80:1`,
    ]);
  });

  it('a read the venue budget refused is no reading: no warning, no mark set or re-armed, nothing kept (#13672)', async () => {
    const VENUE_ID = 'hyperliquid-testnet';
    const owner = '0x00000000000000000000000000000000000000d3';
    const at = new Date(Date.UTC(2026, 11, 5, 8, 0, 0));
    let used: string | 'refused' = '85';
    const summary = (usedMargin: string): UserVenueAccountSummary => ({
      asset: 'USDC',
      equity: a('100'),
      free: a('0'),
      usedMargin: a(usedMargin),
      maintenanceMargin: a('0'),
      marginRatio: { known: false },
    });
    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: VENUE_ID, proofLevel: 'partner-sandbox' }),
      accountSummary: async () => {
        if (used === 'refused')
          throw new VenueRefusalError({
            venueId: VENUE_ID,
            code: 'venue_down',
            detail: "info clearinghouseState not sent: the venue's rate limit holds reads for 8 s more",
          });
        return { venueId: VENUE_ID, value: summary(used), asOf: at };
      },
      positions: async () => ({ venueId: VENUE_ID, value: [partial<UserVenuePosition>({ symbol: 'BTC-PERP' })], asOf: at }),
    });
    const store = new InMemoryMarginUseStore();
    const warnings: MarginUseWarning[] = [];
    const kept: string[] = [];
    const watch = new MarginUseWatch({
      venue: async () => venue,
      accounts: async () => [{ userId: PERSON, owner, subAccount: null }],
      orderedSince: async () => [],
      store,
      keepForMarginHistory: async (account) => {
        kept.push(account.owner);
      },
      publish: async (w) => {
        warnings.push(w);
      },
      levels: LEVELS,
      now: () => at,
    });
    const who = { userId: PERSON, venueId: VENUE_ID, owner, subAccount: null };
    const marks = async () => Promise.all(LEVELS.map((l) => store.mark(who, l)));

    used = 'refused';
    expect(await watch.tick()).toMatchObject({ read: 1, failed: 1, published: 0 });
    expect(warnings).toEqual([]);
    expect(kept).toEqual([]);
    expect(await marks()).toEqual([null, null]);

    used = '85';
    expect(await watch.tick()).toMatchObject({ failed: 0, published: 1 });
    const disarmed = await marks();
    expect(disarmed[0]).toMatchObject({ armed: false, crossing: 0 });

    used = 'refused';
    expect(await watch.tick()).toMatchObject({ failed: 1, published: 0 });
    expect(await marks()).toEqual(disarmed);
    expect(await watch.workItems(PERSON)).toHaveLength(1);
    expect(kept).toHaveLength(1);

    used = '85';
    await watch.tick();
    expect(warnings).toHaveLength(1);

    // Past the second level it is a new warning. Back below both and past both at once it is one, not the same words twice.
    used = '95';
    expect(await watch.tick()).toMatchObject({ published: 1 });
    used = '50';
    await watch.tick();
    used = '95';
    expect(await watch.tick()).toMatchObject({ published: 1 });
    expect(warnings.map((x) => x.level)).toEqual(['80', '90', '90']);
    expect((await marks()).map((m) => m?.armed)).toEqual([false, false]);
    await watch.tick();
    expect(warnings).toHaveLength(3);
  });

  // Catches: an open position whose margin is read in the turn of its name among hundreds of accounts, so with the background
  // share spent its warning comes hours late or never (#17180); types see a list read in some order, and the
  // cases above have one account and a venue that answers.
  it('while the background share is spent: the open position is read every pass, a refused one is first on the next, and Home says when none was', async () => {
    const VENUE_ID = 'hyperliquid-testnet';
    const START = Date.UTC(2026, 11, 24, 2, 0, 0);
    let now = START;
    const nth = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
    const OPEN = nth(200);
    const ORDERED = nth(150);
    const everyone = Array.from({ length: 200 }, (_, i) => ({ userId: i === 199 ? PERSON : OTHER, owner: nth(i + 1), subAccount: null }));
    let refuse: 'background' | 'all' = 'background';
    let use = '50';
    const sent: { owner: string; lane: string }[] = [];
    const answer = <T>(owner: string, value: T) => {
      const lane = requestLane() ?? 'background';
      sent.push({ owner, lane });
      if (refuse === 'all' || lane === 'background')
        throw new VenueRefusalError({ venueId: VENUE_ID, code: 'venue_down', detail: 'TEST share spent', retryAfterSeconds: 8 });
      return { venueId: VENUE_ID, value, asOf: new Date(now) };
    };
    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: VENUE_ID, proofLevel: 'partner-sandbox' }),
      positions: async ({ owner }) => answer(owner, owner === OPEN ? [partial<UserVenuePosition>({ symbol: 'BTC-PERP' })] : []),
      accountSummary: async ({ owner }) =>
        answer(owner, partial<UserVenueAccountSummary>({ asset: 'USDC', equity: a('100'), usedMargin: a(use) })),
    });
    const store = new InMemoryMarginUseStore();
    await store.setRead(VENUE_ID, { owner: OPEN, subAccount: null, open: true, readAt: new Date(START) });
    const warnings: MarginUseWarning[] = [];
    const watch = new MarginUseWatch({
      venue: async () => venue,
      accounts: async () => everyone,
      orderedSince: async () => [{ owner: ORDERED, subAccount: null, at: new Date(START - 1_000) }],
      store,
      keepForMarginHistory: async () => undefined,
      publish: async (w) => {
        warnings.push(w);
      },
      levels: LEVELS,
      now: () => new Date(now),
      restPerMinute: 24,
    });
    const pass = async () => {
      sent.length = 0;
      await watch.tick();
      now += 15_000;
      return {
        inWatch: sent.filter((r) => r.lane === 'watch').map((r) => r.owner),
        others: sent.filter((r) => r.lane === 'background').length,
      };
    };

    expect(await pass()).toEqual({ inWatch: [ORDERED, OPEN], others: 1 });
    use = '85';
    expect(await pass()).toEqual({ inWatch: [OPEN], others: 1 });
    expect(warnings).toMatchObject([{ userId: PERSON, owner: OPEN, level: '80', marginUse: '85' }]);

    refuse = 'all';
    expect((await pass()).inWatch).toEqual([OPEN]);
    expect((await pass()).inWatch).toEqual([OPEN]);
    refuse = 'background';
    use = '50';
    expect((await pass()).inWatch).toEqual([OPEN]);
    expect(await watch.workItems(PERSON)).toEqual([]);

    refuse = 'all';
    for (let i = 0; i < 21; i += 1) await pass();
    await expect(watch.workItems(PERSON)).rejects.toBeInstanceOf(MarginUseUnreadError);
    expect(await watch.workItems(OTHER)).toEqual([]);
  });

  // Catches: portfolio-margin accounts (whole: { known: false }) where summary.equity is only the main perp slice causing false margin-use warnings, bogus desk-snapshot marginUse percentages, and polluted venue_margin_samples rows.
  it('skips margin-use warnings, desk-snapshot marginUse, and margin history samples when whole account equity is unknown (portfolio margin)', async () => {
    const VENUE_ID = 'hyperliquid-testnet';
    const owner = '0x00000000000000000000000000000000000000d4';
    const at = new Date(Date.UTC(2026, 11, 25, 4, 0, 0));
    let whole: UserVenueAccountSummary['whole'] = { known: false };
    const summaryOf = (): UserVenueAccountSummary => ({
      asset: 'USDC',
      equity: a('100'),
      whole,
      free: a('0'),
      usedMargin: a('95'),
      maintenanceMargin: a('80'),
      marginRatio: { known: false },
    });
    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: VENUE_ID, proofLevel: 'partner-sandbox', displayName: 'Hyperliquid' }),
      markets: async () => ({ venueId: VENUE_ID, value: [], asOf: at }),
      fills: async () => ({ venueId: VENUE_ID, value: [], asOf: at }),
      positions: async () => ({
        venueId: VENUE_ID,
        value: [
          partial<UserVenuePosition>({
            symbol: 'BTC-PERP',
            side: 'long',
            size: a('1'),
            entryPrice: a('100'),
            markPrice: a('100'),
            unrealisedPnl: a('0'),
            margin: a('95'),
            liquidationPrice: { known: false },
          }),
        ],
        asOf: at,
      }),
      accountSummary: async () => ({ venueId: VENUE_ID, value: summaryOf(), asOf: at }),
    });
    const store = new InMemoryMarginUseStore();
    const warnings: MarginUseWarning[] = [];
    let sqlCalls = 0;
    const samples = new VenueMarginSamples((() => {
      sqlCalls += 1;
      return Promise.resolve([]);
    }) as never);
    const watch = new MarginUseWatch({
      venue: async () => venue,
      accounts: async () => [{ userId: PERSON, owner, subAccount: null }],
      orderedSince: async () => [],
      store,
      keepForMarginHistory: (account, read) => samples.keep(account, read),
      publish: async (w) => {
        warnings.push(w);
      },
      levels: LEVELS,
      now: () => at,
    });

    // Portfolio margin (whole: { known: false }): no false alarm, no work item, no polluted sample.
    expect(await watch.tick()).toMatchObject({ read: 1, failed: 0, published: 0 });
    expect(warnings).toEqual([]);
    expect(await watch.workItems(PERSON)).toEqual([]);
    expect(sampleOf({ venueId: VENUE_ID, value: summaryOf(), asOf: at })).toBeNull();
    expect(sqlCalls).toBe(0);

    const preparedStore = partial<PreparedActionStore>({
      ownerSignedAccounts: async () => [{ owner, subAccount: null }],
    });
    const pmSnap = await readDeskSnapshot({
      venue: async () => venue,
      store: preparedStore,
      input: { userId: PERSON, since: at.toISOString() },
      now: () => at,
    });
    expect(pmSnap).toMatchObject({
      state: 'read',
      accounts: [{ owner, accountValue: null, marginUsed: '95', marginUse: null }],
    });

    // Unified mode (whole: { known: true, value: 100 }): warning fires, sample records, desk snapshot reports ratio.
    whole = { known: true, value: a('100') };
    expect(await watch.tick()).toMatchObject({ read: 1, failed: 0, published: 1 });
    expect(warnings).toMatchObject([{ userId: PERSON, owner, level: '90', marginUse: '95' }]);
    expect(sampleOf({ venueId: VENUE_ID, value: summaryOf(), asOf: at })).toMatchObject({
      asset: 'USDC',
      equity: a('100'),
      maintenanceMargin: a('80'),
      marginRatio: { known: false },
    });
    expect(sqlCalls).toBe(1);

    const unifiedSnap = await readDeskSnapshot({
      venue: async () => venue,
      store: preparedStore,
      input: { userId: PERSON, since: at.toISOString() },
      now: () => at,
    });
    expect(unifiedSnap).toMatchObject({
      state: 'read',
      accounts: [{ owner, accountValue: '100', marginUsed: '95', marginUse: '95' }],
    });
  });

  it('caches margin marks in memory across steady ticks while updating changed ratios, re-arming on recovery, and batching healthy accounts', async () => {
    const VENUE_ID = 'hyperliquid-testnet';
    let now = Date.UTC(2026, 11, 25, 5, 0, 0);
    const nth = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
    const accounts = Array.from({ length: 6 }, (_, i) => ({ userId: PERSON, owner: nth(i + 1), subAccount: null }));
    let usedByOwner: Record<string, string> = Object.fromEntries(accounts.map((x) => [x.owner, '50']));
    let inFlight = 0;
    let peakInFlight = 0;

    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: VENUE_ID, proofLevel: 'partner-sandbox' }),
      positions: async () => ({ venueId: VENUE_ID, value: [partial<UserVenuePosition>({ symbol: 'BTC-PERP' })], asOf: new Date(now) }),
      accountSummary: async ({ owner }) => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await Promise.resolve();
        inFlight -= 1;
        return {
          venueId: VENUE_ID,
          value: {
            asset: 'USDC',
            equity: a('100'),
            free: a('0'),
            usedMargin: a(usedByOwner[owner] ?? '0'),
            maintenanceMargin: a('0'),
            marginRatio: { known: false },
          },
          asOf: new Date(now),
        };
      },
    });

    const store = new InMemoryMarginUseStore();
    for (const acc of accounts) await store.setRead(VENUE_ID, { owner: acc.owner, subAccount: null, open: true, readAt: new Date(now) });
    let markReads = 0;
    let markWrites = 0;
    const realMark = store.mark.bind(store);
    const realSetMark = store.setMark.bind(store);
    store.mark = async (...args) => {
      markReads += 1;
      return realMark(...args);
    };
    store.setMark = async (...args) => {
      markWrites += 1;
      return realSetMark(...args);
    };

    const warnings: MarginUseWarning[] = [];
    const watch = new MarginUseWatch({
      venue: async () => venue,
      accounts: async () => accounts,
      orderedSince: async () => [],
      store,
      keepForMarginHistory: async () => undefined,
      publish: async (w) => {
        warnings.push(w);
      },
      levels: LEVELS,
      now: () => new Date(now),
    });

    // Tick 1: warms mark cache (6 accounts × 2 levels = 12 reads, 0 writes) and runs parallel batches (probe 1, then batch 4, then 1).
    expect(await watch.tick()).toMatchObject({ accounts: 6, read: 6, failed: 0, published: 0 });
    expect(markReads).toBe(12);
    expect(markWrites).toBe(0);
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(4);

    // Tick 2 (steady healthy): 0 store.mark reads and 0 store.setMark writes.
    now += 15_000;
    expect(await watch.tick()).toMatchObject({ read: 6, failed: 0, published: 0 });
    expect(markReads).toBe(12);
    expect(markWrites).toBe(0);

    // Tick 3: account 1 crosses 80% -> publishes once and writes 1 mark, 0 extra store.mark reads.
    usedByOwner = { ...usedByOwner, [accounts[0]!.owner]: '85' };
    now += 15_000;
    expect(await watch.tick()).toMatchObject({ read: 6, failed: 0, published: 1 });
    expect(markReads).toBe(12);
    expect(markWrites).toBe(1);

    // Tick 4: account 1 stays at 85% -> 0 extra store.mark reads and 0 extra store.setMark writes!
    now += 15_000;
    expect(await watch.tick()).toMatchObject({ read: 6, failed: 0, published: 0 });
    expect(markReads).toBe(12);
    expect(markWrites).toBe(1);

    // Tick 5: account 1 rises to 88% -> updates stored ratio (1 write) without re-alerting.
    usedByOwner = { ...usedByOwner, [accounts[0]!.owner]: '88' };
    now += 15_000;
    expect(await watch.tick()).toMatchObject({ read: 6, failed: 0, published: 0 });
    expect(markReads).toBe(12);
    expect(markWrites).toBe(2);
    expect((await watch.workItems(PERSON))[0]?.ratio).toBe('0.88');

    // Tick 6 + 7: recovers below 80% (re-arms) then crosses 80% again -> publishes crossing :1!
    usedByOwner = { ...usedByOwner, [accounts[0]!.owner]: '50' };
    now += 15_000;
    await watch.tick();
    expect(await watch.workItems(PERSON)).toEqual([]);
    usedByOwner = { ...usedByOwner, [accounts[0]!.owner]: '85' };
    now += 15_000;
    expect(await watch.tick()).toMatchObject({ read: 6, failed: 0, published: 1 });
    expect(warnings.map((w) => w.alertKey)).toEqual([
      `margin-use:${PERSON}:${VENUE_ID}:${accounts[0]!.owner}:-:80:0`,
      `margin-use:${PERSON}:${VENUE_ID}:${accounts[0]!.owner}:-:80:1`,
    ]);
    expect(markReads).toBe(12);
  });
});
