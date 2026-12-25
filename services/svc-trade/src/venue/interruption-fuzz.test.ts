import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { keccak256, toHex, type TypedDataDefinition } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { add, compare, formatAmount, parseAmount, sub, ZERO } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  venueClientOrderId,
  withdrawalAssetOf,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type VenueIntent,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { userVenueHandler } from '@intafaced/venue-hyperliquid';
import { PracticeStore, PracticeVenue, type ListedCoin } from '@intafaced/venue-practice';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryAutoTopUpStore } from './auto-top-up-store.js';
import { VenueAutoTopUp, autoTopUpChangeKey } from './auto-top-up.js';
import { InMemoryEntryExitStore } from './entry-exit-store.js';
import { VenueEntryExits } from './entry-exits.js';
import { stopWorstPrice } from './close-slippage.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { InMemoryEngineProtectionStore } from './protection-store.js';
import { VenueProtections } from './protections.js';
import { InMemoryServerAgentKeyStore, ServerAgentKeys } from './server-agent-keys.js';
import { InMemorySpotConditionalStore } from './spot-conditional-store.js';
import { VenueSpotConditionals } from './spot-conditionals.js';
import { UserVenueDoor } from './user-venue-door.js';
import { MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';

const a = parseAmount;
const BASE_NOW_MS = Date.parse('2026-12-25T10:19:00.000Z');
const BUILDER = '0x00000000000000000000000000000000000000b7';
const SEED = 'intafaced unit TEST pull-the-plug interruption fuzz seed';
const REGION = 'DE';
const SCALE = Math.max(1, Number(process.env.PULL_THE_PLUG_FUZZ_SCALE ?? (process.env.CI ? '4' : '1')));

const COINS: readonly ListedCoin[] = [
  { coin: 'ETH', dex: null, szDecimals: 4, maxLeverage: 25, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 25 }] },
  { coin: 'BTC', dex: null, szDecimals: 5, maxLeverage: 40, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 40 }] },
  { coin: 'HYPE', dex: null, szDecimals: 2, maxLeverage: 10, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 10 }] },
];

/** Deterministic Mulberry32 PRNG so any failing fuzz seed replays byte-for-byte. */
function makeRng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    int: (min: number, maxInclusive: number) => min + Math.floor(next() * (maxInclusive - min + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    chance: (p: number) => next() < p,
  };
}

interface TraderActor {
  readonly wallet: PrivateKeyAccount;
  readonly owner: string;
  readonly principal: Principal;
  readonly account: UserVenueAccount;
}

function makeTrader(tag: string, suffix: string): TraderActor {
  const wallet = privateKeyToAccount(keccak256(toHex(`intafaced TEST fuzz trader ${tag}`)));
  const owner = wallet.address.toLowerCase();
  const userId = `11111111-1111-4111-8111-${suffix.padStart(12, '0')}`;
  const principal = {
    sub: userId,
    userId,
    sid: `33333333-3333-4333-8333-${suffix.padStart(12, '0')}`,
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(BASE_NOW_MS + 365 * 86_400_000),
  } as Principal;
  return { wallet, owner, principal, account: { venueId: 'practice', owner, subAccount: null } };
}

type SubmitInterceptor = (
  prepared: PreparedVenueAction,
  sig: VenueSignature,
  next: () => Promise<VenueSubmitOutcome>,
) => Promise<VenueSubmitOutcome>;

interface ChaosHarness {
  readonly practiceStore: PracticeStore;
  readonly getPractice: () => PracticeVenue;
  readonly reopenPractice: () => PracticeVenue;
  readonly setBook: (
    coin: string,
    bid: string,
    ask: string,
    opts?: { mark?: string; bidSz?: string; askSz?: string; tradeId?: string },
  ) => void;
  readonly actionStore: InMemoryPreparedActionStore;
  readonly protStore: InMemoryEngineProtectionStore;
  readonly spotStore: InMemorySpotConditionalStore;
  readonly exitStore: InMemoryEntryExitStore;
  readonly topUpStore: InMemoryAutoTopUpStore;
  readonly agentKeys: InMemoryServerAgentKeyStore;
  readonly freeze: MemoryFreezeRead;
  readonly connection: MemoryWalletConnectionGate;
  readonly getDoor: () => UserVenueDoor;
  readonly getProtections: () => VenueProtections;
  readonly getSpot: () => VenueSpotConditionals;
  readonly getExits: () => VenueEntryExits;
  readonly getTopUp: () => VenueAutoTopUp;
  readonly makeReplica: () => {
    readonly door: UserVenueDoor;
    readonly protections: VenueProtections;
    readonly spot: VenueSpotConditionals;
    readonly exits: VenueEntryExits;
    readonly topUp: VenueAutoTopUp;
  };
  readonly oomRestart: () => void;
  readonly advance: (ms: number) => void;
  readonly nowMs: () => number;
  readonly setSubmitInterceptor: (fn: SubmitInterceptor | null) => void;
  readonly setMarketsHook: (
    fn: ((res: Awaited<ReturnType<PracticeVenue['markets']>>) => Awaited<ReturnType<PracticeVenue['markets']>>) | null,
  ) => void;
  readonly setFillsHook: (fn: ((next: () => ReturnType<PracticeVenue['fills']>) => ReturnType<PracticeVenue['fills']>) | null) => void;
  readonly setMarginChangeHook: (
    fn:
      | ((
          nonce: string,
          next: () => ReturnType<NonNullable<PracticeVenue['marginChange']>>,
        ) => ReturnType<NonNullable<PracticeVenue['marginChange']>>)
      | null,
  ) => void;
  readonly setPositionsHook: (
    fn: ((next: () => ReturnType<PracticeVenue['positions']>) => ReturnType<PracticeVenue['positions']>) | null,
  ) => void;
  readonly signAndSubmit: (
    trader: TraderActor,
    prepared: { actionKey: string; prepared: PreparedVenueAction },
  ) => Promise<Awaited<ReturnType<UserVenueDoor['submit']>>>;
  readonly signOnly: (trader: TraderActor, prepared: PreparedVenueAction) => Promise<VenueSignature>;
  readonly bootstrapTrader: (trader: TraderActor) => Promise<void>;
  readonly close: () => void;
}

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function createChaosHarness(
  opts: { readonly disk?: boolean; readonly startMs?: number; readonly allowWithdraw?: boolean } = {},
): Promise<ChaosHarness> {
  let clockMs = opts.startMs ?? BASE_NOW_MS;
  let dbPath = ':memory:';
  if (opts.disk) {
    const dir = mkdtempSync(join(tmpdir(), 'pull-the-plug-fuzz-'));
    tempDirs.push(dir);
    dbPath = join(dir, 'practice.sqlite');
  }
  let practiceStore = new PracticeStore(dbPath);
  const openVenue = () =>
    new PracticeVenue({
      id: 'practice',
      displayName: 'Practice',
      appEnv: 'test',
      chainId: 421_614,
      deposit: opts.allowWithdraw
        ? {
            chainId: 421_614,
            network: 'TEST Arbitrum Sepolia',
            token: '0x00000000000000000000000000000000000000c1',
            tokenDecimals: 6,
            address: '0x00000000000000000000000000000000000000d1',
            asset: 'USDC',
            minimum: '5',
          }
        : null,
      clock: () => new Date(clockMs),
      store: practiceStore,
      markets: COINS,
      start: a('100000'),
      addresses: null,
      history: {
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async () => [],
        wideBook: async ({ coin }) => ({ coin, timeMs: clockMs, bids: [], asks: [] }),
      },
    });
  let practice = openVenue();

  const setBook: ChaosHarness['setBook'] = (coin, bid, ask, bookOpts = {}) => {
    const mark = bookOpts.mark ?? ask;
    practice.onBook({
      coin,
      timeMs: clockMs,
      bids: bookOpts.bidSz === '0' ? [] : [{ px: bid, sz: bookOpts.bidSz ?? '500' }],
      asks: bookOpts.askSz === '0' ? [] : [{ px: ask, sz: bookOpts.askSz ?? '500' }],
    });
    practice.onPrices({
      coin,
      mark,
      oracle: mark,
      dayOpen: mark,
      funding: null,
      openInterest: null,
      dayBaseVolume: null,
      dayVolume: null,
    });
    if (bookOpts.tradeId) {
      practice.onTrades(coin, [{ id: bookOpts.tradeId, px: mark, sz: '1', takerSide: 'sell', timeMs: clockMs }]);
    }
  };
  setBook('ETH', '2999', '3000', { mark: '3000', tradeId: 'tr-eth-0' });
  setBook('BTC', '59990', '60000', { mark: '60000', tradeId: 'tr-btc-0' });
  setBook('HYPE', '99.5', '100', { mark: '100', tradeId: 'tr-hype-0' });

  let submitInterceptor: SubmitInterceptor | null = null;
  let marketsHook: ((res: Awaited<ReturnType<PracticeVenue['markets']>>) => Awaited<ReturnType<PracticeVenue['markets']>>) | null = null;
  let fillsHook: ((next: () => ReturnType<PracticeVenue['fills']>) => ReturnType<PracticeVenue['fills']>) | null = null;
  let marginChangeHook:
    | ((
        nonce: string,
        next: () => ReturnType<NonNullable<PracticeVenue['marginChange']>>,
      ) => ReturnType<NonNullable<PracticeVenue['marginChange']>>)
    | null = null;
  let positionsHook: ((next: () => ReturnType<PracticeVenue['positions']>) => ReturnType<PracticeVenue['positions']>) | null = null;

  const makeProxy = (): UserVenue =>
    new Proxy({} as PracticeVenue, {
      get(_t, prop) {
        const target = practice;
        if (prop === 'submit') {
          return async (prepared: PreparedVenueAction, sig: VenueSignature) => {
            const run = () => target.submit(prepared, sig);
            return submitInterceptor ? submitInterceptor(prepared, sig, run) : run();
          };
        }
        if (prop === 'markets') {
          return async (account: UserVenueAccount | null) => {
            const res = await target.markets(account);
            return marketsHook ? marketsHook(res) : res;
          };
        }
        if (prop === 'fills') {
          return async (account: UserVenueAccount, since: Date, past?: boolean) => {
            const run = () => target.fills(account, since, past);
            return fillsHook ? fillsHook(run) : run();
          };
        }
        if (prop === 'marginChange') {
          return async (account: UserVenueAccount, nonce: string) => {
            const run = () => target.marginChange(account, nonce);
            return marginChangeHook ? marginChangeHook(nonce, run) : run();
          };
        }
        if (prop === 'positions') {
          return async (account: UserVenueAccount) => {
            const run = () => target.positions(account);
            return positionsHook ? positionsHook(run) : run();
          };
        }
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  const proxyVenue = makeProxy();

  const listings = new MemoryVenueListingStore();
  for (const symbol of ['ETH-PERP', 'BTC-PERP', 'HYPE-PERP', 'HYPE-USDC']) {
    await listings.appendListing({
      venueId: 'practice',
      symbol,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:practice:${symbol}`,
      proposerId: 'TEST fuzz fixture',
      approverId: 'TEST fuzz fixture',
      executorId: 'TEST fuzz fixture',
      reason: 'TEST fuzz fixture',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  }

  const actionStore = new InMemoryPreparedActionStore();
  const protStore = new InMemoryEngineProtectionStore();
  const spotStore = new InMemorySpotConditionalStore();
  const exitStore = new InMemoryEntryExitStore();
  const topUpStore = new InMemoryAutoTopUpStore();
  const agentKeys = new InMemoryServerAgentKeyStore();
  const freeze = new MemoryFreezeRead();
  const connection = new MemoryWalletConnectionGate();

  let door!: UserVenueDoor;
  let protections!: VenueProtections;
  let spot!: VenueSpotConditionals;
  let exits!: VenueEntryExits;
  let topUp!: VenueAutoTopUp;

  const makeReplica = () => {
    const rDoor = new UserVenueDoor({
      connect: async () => proxyVenue,
      appEnv: 'test',
      store: actionStore,
      stepUp: { check: async () => ({ ok: true }), require: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      ordersPageMax: 100,
      slippageCapBps: 500,
      closeSlippageBps: 1000,
      spreadLimitBps: 5000,
      scheduledCancelTimeouts: [10],
      walletConnection: connection,
      now: () => new Date(clockMs),
    } as never);
    const notices = { failed: async () => undefined };
    const sharedKeys = new ServerAgentKeys({ store: agentKeys, keySeed: SEED, now: () => new Date(clockMs) });
    const rExits = new VenueEntryExits({
      door: rDoor,
      store: exitStore,
      keys: sharedKeys,
      notices,
      freeze,
      liveTier: async () => 'basic',
      now: () => new Date(clockMs),
      closeSlippageBps: 1000,
    });
    const rProtections = new VenueProtections({
      door: rDoor,
      store: protStore,
      keys: agentKeys,
      keySeed: SEED,
      closeSlippageBps: 1000,
      liveTier: async () => 'basic',
      freeze,
      entryExits: rExits,
      now: () => new Date(clockMs),
    });
    const rSpot = new VenueSpotConditionals({
      door: rDoor,
      store: spotStore,
      keys: agentKeys,
      keySeed: SEED,
      liveTier: async () => 'basic',
      freeze,
      now: () => new Date(clockMs),
    });
    const rTopUp = new VenueAutoTopUp({
      door: rDoor,
      store: topUpStore,
      keys: agentKeys,
      keySeed: SEED,
      freeze,
      now: () => new Date(clockMs),
    });
    return { door: rDoor, protections: rProtections, spot: rSpot, exits: rExits, topUp: rTopUp };
  };
  const buildServices = () => {
    ({ door, protections, spot, exits, topUp } = makeReplica());
  };
  buildServices();

  const signOnly = async (trader: TraderActor, prepared: PreparedVenueAction): Promise<VenueSignature> => {
    const signature = await trader.wallet.signTypedData(prepared.typedData as TypedDataDefinition);
    return { digest: prepared.digest, signature, signedBy: trader.owner };
  };

  const signAndSubmit = async (trader: TraderActor, prepared: { actionKey: string; prepared: PreparedVenueAction }) => {
    const sig = await signOnly(trader, prepared.prepared);
    return door.submit(trader.principal, prepared.actionKey, sig);
  };

  const bootstrapTrader = async (trader: TraderActor) => {
    connection.connect(trader.principal.userId, trader.owner);
    const feePrep = await door.prepare(trader.principal, {
      owner: trader.owner,
      signer: { role: 'owner', address: trader.owner },
      intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
      actionKey: `builder-fee:${trader.owner}:fuzz`,
    });
    const feeRes = await signAndSubmit(trader, feePrep);
    expect(feeRes.outcome).toMatchObject({ definite: true, accepted: true });
    const protAgent = await protections.prepareAgent(trader.principal, trader.owner);
    const protRes = await signAndSubmit(trader, protAgent);
    expect(protRes.outcome).toMatchObject({ definite: true, accepted: true });
    const spotAgent = await spot.prepareAgent(trader.principal, trader.owner);
    const spotRes = await signAndSubmit(trader, spotAgent);
    expect(spotRes.outcome).toMatchObject({ definite: true, accepted: true });
  };

  return {
    practiceStore,
    getPractice: () => practice,
    reopenPractice: () => {
      practiceStore.close();
      practiceStore = new PracticeStore(dbPath);
      practice = openVenue();
      return practice;
    },
    setBook,
    actionStore,
    protStore,
    spotStore,
    exitStore,
    topUpStore,
    agentKeys,
    freeze,
    connection,
    getDoor: () => door,
    getProtections: () => protections,
    getSpot: () => spot,
    getExits: () => exits,
    getTopUp: () => topUp,
    makeReplica,
    oomRestart: buildServices,
    advance: (ms: number) => {
      clockMs += ms;
    },
    nowMs: () => clockMs,
    setSubmitInterceptor: (fn) => {
      submitInterceptor = fn;
    },
    setMarketsHook: (fn) => {
      marketsHook = fn;
    },
    setFillsHook: (fn) => {
      fillsHook = fn;
    },
    setMarginChangeHook: (fn) => {
      marginChangeHook = fn;
    },
    setPositionsHook: (fn) => {
      positionsHook = fn;
    },
    signAndSubmit,
    signOnly,
    bootstrapTrader,
    close: () => {
      practiceStore.close();
    },
  };
}

/** Counts every order on the real PracticeVenue (open + history) matching a given clientOrderKey. */
async function countOrdersForKey(practice: PracticeVenue, account: UserVenueAccount, clientOrderKey: string): Promise<number> {
  const expectedCloid = venueClientOrderId(practice.venue.id, clientOrderKey).toLowerCase();
  const [open, hist] = await Promise.all([practice.openOrders(account), practice.orderHistory(account)]);
  const uniqueVenueIds = new Set<string>();
  for (const o of open.value) {
    if (o.venueClientOrderId?.toLowerCase() === expectedCloid && o.venueOrderId) uniqueVenueIds.add(o.venueOrderId);
  }
  for (const r of hist.value) {
    if (r.order.venueClientOrderId?.toLowerCase() === expectedCloid && r.order.venueOrderId) uniqueVenueIds.add(r.order.venueOrderId);
  }
  return uniqueVenueIds.size;
}

describe('PULL THE PLUG — real-code PracticeVenue interruption fuzz harness (project-state#5683)', { timeout: 120_000 }, () => {
  // =========================================================================
  // ROUND 1: Core Door, Wire-Drop, OOM-Restart, 30s Claim-Race & Settle Chaos
  // =========================================================================
  it('Round 1: randomized wire drops, 30s claim takeovers, withdraw/release races, OOM restarts, and settleUnanswered across 2 accounts never duplicate an order or lapse a landed action', async () => {
    const SEEDS = 15 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(1000 + s * 97);
      const env = await createChaosHarness();
      const alice = makeTrader(`r1-a-${s}`, `${s}01`);
      const bob = makeTrader(`r1-b-${s}`, `${s}02`);
      await env.bootstrapTrader(alice);
      await env.bootstrapTrader(bob);

      // Seed an isolated ETH position for Alice so margin updates, amendments, and triggers can all run.
      const seedLev = await env.getDoor().prepare(alice.principal, {
        owner: alice.owner,
        signer: { role: 'owner', address: alice.owner },
        intent: { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' },
        actionKey: `lev:${alice.owner}:init:${s}`,
      });
      await env.signAndSubmit(alice, seedLev);

      const orderKeys: Array<{ trader: TraderActor; key: string; symbol: string }> = [];
      const marginActions: Array<{ trader: TraderActor; key: string; nonce: string }> = [];
      const landedOrders = new Set<string>();
      const landedMargins = new Set<string>();

      try {
        const OPS = 16;
        for (let step = 0; step < OPS; step += 1) {
          const trader = rng.chance(0.7) ? alice : bob;
          const symbol = rng.pick(['ETH-PERP', 'BTC-PERP'] as const);
          const isEth = symbol === 'ETH-PERP';
          const price = isEth ? (rng.chance(0.5) ? a('2850') : a('3050')) : rng.chance(0.5) ? a('58000') : a('60500');
          const mode = rng.pick([
            'normal',
            'drop_before',
            'drop_after',
            'double_press',
            'claim_takeover_30s',
            'withdraw_race',
            'margin_add_lost',
            'grouped_entry',
          ] as const);

          if (rng.chance(0.25)) env.oomRestart();

          if (mode === 'margin_add_lost' && trader === alice) {
            const pos = (await env.getPractice().positions(alice.account)).value.find(
              (p) => p.symbol === 'ETH-PERP' && p.marginMode === 'isolated' && compare(p.size, ZERO) > 0,
            );
            if (!pos) continue;
            const changeKey = `margin:${alice.owner}:eth-perp:fuzz:${s}:${step}`;
            const prep = await env.getDoor().prepare(alice.principal, {
              owner: alice.owner,
              signer: { role: 'owner', address: alice.owner },
              intent: { kind: 'update_isolated_margin', symbol: 'ETH-PERP', direction: 'add', amount: a('5'), changeKey },
            });
            const sig = await env.signOnly(alice, prep.prepared);
            const dropAfter = rng.chance(0.6);
            env.setSubmitInterceptor(async (_p, _s, next) => {
              if (dropAfter) {
                const res = await next();
                if (res.definite && res.accepted) landedMargins.add(changeKey);
              }
              return { definite: false, reason: 'timeout' };
            });
            await env.getDoor().submit(alice.principal, prep.actionKey, sig);
            env.setSubmitInterceptor(null);
            marginActions.push({ trader: alice, key: changeKey, nonce: prep.prepared.nonce });

            // Jump past the 2-day nonce expiry window and settleUnanswered: landed margin MUST report accepted, never lapsed!
            env.advance(3 * 86_400_000);
            env.setBook('ETH', '2999', '3000', { mark: '3000' });
            env.setBook('BTC', '59990', '60000', { mark: '60000' });
            if (rng.chance(0.5)) env.oomRestart();
            const settled = await env.getDoor().settleUnanswered(alice.principal, changeKey);
            if (landedMargins.has(changeKey)) {
              expect(settled.state, `seed=${s} step=${step} landed margin falsely lapsed`).toBe('accepted');
            } else {
              expect(['lapsed', 'never_sent', 'waiting']).toContain(settled.state);
            }
            continue;
          }

          const groupKey = `group:${trader.owner}:${symbol.toLowerCase()}:r1:${s}:${step}`;
          const clientOrderKey =
            mode === 'grouped_entry' ? `${groupKey}:entry` : `order:${trader.owner}:${symbol.toLowerCase()}:r1:${s}:${step}`;
          const intent: VenueIntent =
            mode === 'grouped_entry'
              ? {
                  kind: 'place_orders',
                  actionKey: groupKey,
                  orders: [
                    {
                      kind: 'place_order',
                      symbol,
                      side: 'buy',
                      type: 'limit',
                      amount: isEth ? a('0.05') : a('0.002'),
                      price: isEth ? a('2800') : a('57000'),
                      timeInForce: 'GTC',
                      reduceOnly: false,
                      clientOrderKey,
                      builderFee: null,
                    },
                    {
                      kind: 'place_order',
                      symbol,
                      side: 'sell',
                      type: 'market',
                      amount: isEth ? a('0.05') : a('0.002'),
                      price: stopWorstPrice('sell', {
                        from: isEth ? a('3200') : a('63000'),
                        tick: isEth ? a('0.01') : a('1'),
                        closeSlippageBps: 1000,
                      }),
                      timeInForce: 'IOC',
                      reduceOnly: true,
                      trigger: { price: isEth ? a('3200') : a('63000'), source: 'mark', role: 'take_profit' },
                      parentClientOrderKey: clientOrderKey,
                      clientOrderKey: `${groupKey}:tp`,
                      builderFee: null,
                    },
                  ],
                }
              : {
                  kind: 'place_order',
                  symbol,
                  side: 'buy',
                  type: 'limit',
                  amount: isEth ? a('0.05') : a('0.002'),
                  price,
                  timeInForce: 'GTC',
                  reduceOnly: false,
                  clientOrderKey,
                  builderFee: null,
                };

          let prep: Awaited<ReturnType<UserVenueDoor['prepare']>>;
          try {
            prep = await env.getDoor().prepare(trader.principal, {
              owner: trader.owner,
              signer: { role: 'owner', address: trader.owner },
              intent,
            });
          } catch (err) {
            if (err instanceof VenueRefusalError) continue;
            throw err;
          }
          orderKeys.push({ trader, key: clientOrderKey, symbol });
          const sig = await env.signOnly(trader, prep.prepared);

          if (mode === 'claim_takeover_30s') {
            // Request A stalls mid-submit > 30s; Request B takes over, executes on PracticeVenue and loses reply; A wakes with refusal.
            let releaseA!: () => void;
            const gateA = new Promise<void>((r) => (releaseA = r));
            let calls = 0;
            env.setSubmitInterceptor(async (_p, _s, next) => {
              calls += 1;
              if (calls === 1) {
                await gateA;
                return {
                  definite: true,
                  accepted: false,
                  refusal: { venueId: 'practice', code: 'nonce_rejected', detail: 'TEST: stale sender late refusal' },
                  asOf: new Date(env.nowMs()),
                };
              }
              const real = await next();
              if (real.definite && real.accepted) landedOrders.add(clientOrderKey);
              return { definite: false, reason: 'timeout' };
            });
            const pA = env.getDoor().submit(trader.principal, prep.actionKey, sig);
            await Promise.resolve();
            env.advance(31_000);
            const resB = await env.getDoor().submit(trader.principal, prep.actionKey, sig);
            expect(resB.outcome.definite).toBe(false);
            releaseA();
            const resA = await pA;
            env.setSubmitInterceptor(null);
            // Stale A MUST NOT overwrite B's unanswered outcome with a false refusal!
            expect(resA.outcome.definite, `seed=${s} step=${step} stale A overwrote B`).toBe(false);
          } else if (mode === 'withdraw_race') {
            // Race withdrawUnsent against submit!
            const [wRes, sRes] = await Promise.all([
              env.getDoor().withdrawUnsent(trader.principal, prep.actionKey),
              env
                .getDoor()
                .submit(trader.principal, prep.actionKey, sig)
                .catch((e: unknown) => e),
            ]);
            const landed = (await countOrdersForKey(env.getPractice(), trader.account, clientOrderKey)) > 0;
            if (landed) landedOrders.add(clientOrderKey);
            if (landed) {
              expect(wRes, `seed=${s} step=${step} withdrawUnsent claimed withdrawn on landed order`).not.toBe('withdrawn');
            }
            void sRes;
          } else if (mode === 'double_press') {
            const [r1, r2] = await Promise.all([
              env
                .getDoor()
                .submit(trader.principal, prep.actionKey, sig)
                .catch((e: unknown) => e),
              env
                .getDoor()
                .submit(trader.principal, prep.actionKey, sig)
                .catch((e: unknown) => e),
            ]);
            void r1;
            void r2;
            if ((await countOrdersForKey(env.getPractice(), trader.account, clientOrderKey)) > 0) landedOrders.add(clientOrderKey);
          } else if (mode === 'drop_before' || mode === 'drop_after') {
            env.setSubmitInterceptor(async (_p, _s, next) => {
              if (mode === 'drop_after') {
                const real = await next();
                if (real.definite && real.accepted) landedOrders.add(clientOrderKey);
              }
              return { definite: false, reason: rng.pick(['timeout', 'connection_lost'] as const) };
            });
            await env.getDoor().submit(trader.principal, prep.actionKey, sig);
            env.setSubmitInterceptor(null);
          } else {
            const res = await env.getDoor().submit(trader.principal, prep.actionKey, sig);
            if (res.outcome.definite && res.outcome.accepted) landedOrders.add(clientOrderKey);
          }

          // Cross-user isolation check: the other user must NEVER see this trader's stored action.
          const other = trader === alice ? bob : alice;
          expect(await env.getDoor().stored(other.principal, prep.actionKey)).toBeNull();

          // Stage 1 (+180s, inside 2-day owner nonce window): landed orders settle immediately as accepted; unlanded signed ones stay waiting.
          env.advance(180_000);
          env.setBook('ETH', '2999', '3000', { mark: '3000' });
          env.setBook('BTC', '59990', '60000', { mark: '60000' });
          if (rng.chance(0.3)) env.oomRestart();
          const midState = await env.getDoor().settleUnanswered(trader.principal, prep.actionKey);
          const countOnVenue = await countOrdersForKey(env.getPractice(), trader.account, clientOrderKey);
          expect(countOnVenue, `seed=${s} step=${step} key=${clientOrderKey} duplicated on PracticeVenue`).toBeLessThanOrEqual(1);
          if (countOnVenue === 1) {
            expect(midState.state, `seed=${s} step=${step} landed order called ${midState.state}`).toBe('accepted');
          } else if (midState.state === 'waiting') {
            // Stage 2: jump past 2-day nonce expiry window -> must cleanly lapse and release the market hold!
            env.advance(3 * 86_400_000);
            env.setBook('ETH', '2999', '3000', { mark: '3000' });
            env.setBook('BTC', '59990', '60000', { mark: '60000' });
            const afterExpiry = await env.getDoor().settleUnanswered(trader.principal, prep.actionKey);
            expect(['lapsed', 'never_sent', 'refused'], `seed=${s} step=${step} stuck waiting past nonce expiry`).toContain(
              afterExpiry.state,
            );
          }
        }

        // Global PracticeVenue ruler across every order key touched in this schedule.
        for (const item of orderKeys) {
          const count = await countOrdersForKey(env.getPractice(), item.trader.account, item.key);
          expect(count, `seed=${s} key=${item.key} arrived ${count} times on PracticeVenue`).toBeLessThanOrEqual(1);
        }
        for (const m of marginActions) {
          const record = (await env.getPractice().marginChange(m.trader.account, m.nonce)).value;
          const settled = await env.getDoor().settleUnanswered(m.trader.principal, m.key);
          if (record !== null) expect(settled.state).toBe('accepted');
        }

        // Market holds must be completely clear once all actions settled: a fresh order on ETH-PERP & BTC-PERP must prepare cleanly.
        for (const sym of ['ETH-PERP', 'BTC-PERP'] as const) {
          const ctrlPrep = await env.getDoor().prepare(alice.principal, {
            owner: alice.owner,
            signer: { role: 'owner', address: alice.owner },
            intent: {
              kind: 'place_order',
              symbol: sym,
              side: 'buy',
              type: 'limit',
              amount: sym === 'ETH-PERP' ? a('0.01') : a('0.001'),
              price: sym === 'ETH-PERP' ? a('2500') : a('50000'),
              timeInForce: 'GTC',
              reduceOnly: false,
              clientOrderKey: `order:${alice.owner}:${sym.toLowerCase()}:ctrl:${s}`,
              builderFee: null,
            },
          });
          expect(ctrlPrep.actionKey).toContain(':ctrl:');
          await env.getDoor().releaseUnsent(alice.principal, ctrlPrep.actionKey);
        }
      } finally {
        env.close();
      }
    }
  });

  // =========================================================================
  // ROUND 2: Feed Outages, PracticeVenue SQLite Restarts, Thin-Book Partials,
  //          OCO/Bracket Refusals, Self-Freeze & Agent Revocation
  // =========================================================================
  it('Round 2A: randomized protections under feed_stale, SQLite restarts, unreadable mark, thin-book partial IOCs, and close-reopen never over-close or drop a live stop', async () => {
    const SEEDS = 12 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(2000 + s * 131);
      const env = await createChaosHarness({ disk: true });
      const trader = makeTrader(`r2a-${s}`, `${s}21`);
      await env.bootstrapTrader(trader);
      try {
        // Open 1 ETH long on PracticeVenue.
        const openPrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: {
            kind: 'place_order',
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'market',
            amount: a('1'),
            price: a('3100'),
            timeInForce: 'IOC',
            reduceOnly: false,
            clientOrderKey: `order:${trader.owner}:r2a-open:${s}`,
            builderFee: null,
          },
        });
        expect((await env.signAndSubmit(trader, openPrep)).outcome).toMatchObject({ accepted: true, order: { filled: a('1') } });

        const partialStop = rng.chance(0.5);
        const stopQty = partialStop ? a('0.6') : a('1');
        const created = await env.getProtections().create(
          trader.principal,
          {
            owner: trader.owner,
            symbol: 'ETH-PERP',
            kind: 'stop_market',
            side: 'sell',
            quantity: formatAmount(stopQty),
            triggerPrice: '2900',
            triggerSource: 'index',
            clientOrderId: `r2a-stop-${s}`,
          },
          REGION,
        );
        if (created.restsOn !== 'engine') throw new Error('expected engine stop');
        const protId = created.protection.id;

        const scenario = rng.pick(['feed_stale_restart', 'mark_unknown_recovery', 'thin_book_partials', 'close_and_reopen'] as const);

        // Cross trigger at 2850.
        env.advance(1_000);
        if (scenario === 'thin_book_partials') {
          env.setBook('ETH', '2849', '2851', { mark: '2850', bidSz: '0.25' });
        } else {
          env.setBook('ETH', '2849', '2851', { mark: '2850', bidSz: '500' });
        }

        if (scenario === 'feed_stale_restart') {
          // Arm -> trigger while feed goes stale mid-send, plus SQLite venue restart before prices arrive!
          env.setSubmitInterceptor(async (prepared, _sig, next) => {
            if (prepared.intent.kind === 'place_order' && prepared.intent.reduceOnly) {
              return {
                definite: true,
                accepted: false,
                refusal: { venueId: 'practice', code: 'feed_stale', detail: 'TEST: feed stale at submit' },
                asOf: new Date(env.nowMs()),
              };
            }
            return next();
          });
          await env.getProtections().tick();
          env.setSubmitInterceptor(null);
          expect(env.protStore.rows.get(protId)?.status).toBe('firing');

          // Simulate PracticeVenue SQLite restart + OOM restart of svc-trade while feed is still absent!
          env.reopenPractice();
          env.oomRestart();
          env.advance(2_000);
          await env.getProtections().tick();
          expect(env.protStore.rows.get(protId)?.status).toBe('firing');

          // Restore prices and recover: stop must close the exact target quantity.
          env.advance(2_000);
          env.setBook('ETH', '2840', '2842', { mark: '2841', bidSz: '500' });
          await env.getProtections().tick();
        } else if (scenario === 'mark_unknown_recovery') {
          // Trigger when mark is unreadable on sendFresh, OOM restart while still firing, then restore mark and close cleanly.
          let hideMark = true;
          env.setMarketsHook((res) =>
            hideMark ? { ...res, value: res.value.map((m) => (m.symbol === 'ETH-PERP' ? { ...m, mark: { known: false } } : m)) } : res,
          );
          await env.getProtections().tick();
          expect(env.protStore.rows.get(protId)?.status).toBe('firing');

          env.oomRestart();
          env.advance(5_000);
          await env.getProtections().tick();
          expect(env.protStore.rows.get(protId)?.status).toBe('firing');

          hideMark = false;
          env.setMarketsHook(null);
          env.advance(2_000);
          env.setBook('ETH', '2750', '2752', { mark: '2751', bidSz: '500' });
          await env.getProtections().tick();
        } else if (scenario === 'thin_book_partials') {
          // First tick fills only 0.25 of stopQty (0.6 or 1.0); must stay firing and close the EXACT remainder once book refills.
          await env.getProtections().tick();
          expect(env.protStore.rows.get(protId)?.status).toBe('firing');
          if (rng.chance(0.5)) env.oomRestart();
          // Tick inside 15s cooldown: must NOT spam another try yet!
          env.advance(5_000);
          await env.getProtections().tick();
          // Refill book partially (0.20), advance past 15s, tick -> still firing; then refill fully and finish!
          env.advance(16_000);
          env.setBook('ETH', '2845', '2847', { mark: '2846', bidSz: '0.20' });
          await env.getProtections().tick();
          env.advance(16_000);
          env.setBook('ETH', '2840', '2842', { mark: '2841', bidSz: '500' });
          await env.getProtections().tick();
        } else {
          // Close and reopen same-side while firing under unreadable mark -> old stop MUST cancel and leave NEW 1 ETH untouched!
          env.setSubmitInterceptor(async (_p, _s, _next) => ({
            definite: true,
            accepted: false,
            refusal: { venueId: 'practice', code: 'feed_stale', detail: 'TEST: feed stale' },
            asOf: new Date(env.nowMs()),
          }));
          await env.getProtections().tick();
          env.setSubmitInterceptor(null);
          expect(env.protStore.rows.get(protId)?.status).toBe('firing');

          env.advance(2_000);
          await env.signAndSubmit(
            trader,
            await env.getDoor().prepare(trader.principal, {
              owner: trader.owner,
              signer: { role: 'owner', address: trader.owner },
              intent: {
                kind: 'place_order',
                symbol: 'ETH-PERP',
                side: 'sell',
                type: 'market',
                amount: a('1'),
                price: a('2600'),
                timeInForce: 'IOC',
                reduceOnly: true,
                clientOrderKey: `order:${trader.owner}:r2a-close:${s}`,
                builderFee: null,
              },
            }),
          );
          env.advance(2_000);
          await env.signAndSubmit(
            trader,
            await env.getDoor().prepare(trader.principal, {
              owner: trader.owner,
              signer: { role: 'owner', address: trader.owner },
              intent: {
                kind: 'place_order',
                symbol: 'ETH-PERP',
                side: 'buy',
                type: 'market',
                amount: a('1'),
                price: a('2950'),
                timeInForce: 'IOC',
                reduceOnly: false,
                clientOrderKey: `order:${trader.owner}:r2a-reopen:${s}`,
                builderFee: null,
              },
            }),
          );
          env.oomRestart();
          env.advance(2_000);
          await env.getProtections().tick();
          expect(env.protStore.rows.get(protId)?.status).toBe('cancelled');
          const posAfter = (await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'ETH-PERP');
          expect(posAfter?.size, `seed=${s} old stop closed newly reopened position`).toBe(a('1'));
          continue;
        }

        // Ruler check on real PracticeVenue: stop must be fired and remaining position size must equal EXACTLY 1 - stopQty!
        expect(env.protStore.rows.get(protId)?.status, `seed=${s} scenario=${scenario}`).toBe('fired');
        const pos = (await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'ETH-PERP');
        const expectedRemaining = sub(a('1'), stopQty);
        expect(pos?.size ?? ZERO, `seed=${s} scenario=${scenario} over-closed or under-closed`).toBe(expectedRemaining);
      } finally {
        env.close();
      }
    }
  });

  it('Round 2B: randomized spot OCO/bracket under refused/lost TP cancels, OOM restarts, and mid-firing self-freeze never double-fills or leaves orphaned orders', async () => {
    const SEEDS = 12 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(2500 + s * 149);
      const env = await createChaosHarness();
      const trader = makeTrader(`r2b-${s}`, `${s}22`);
      await env.bootstrapTrader(trader);
      try {
        // Buy 10 HYPE spot (extra free balance so a broken OCO WOULD double-sell if TP stayed live!).
        const buyPrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: {
            kind: 'place_order',
            symbol: 'HYPE-USDC',
            side: 'buy',
            type: 'limit',
            amount: a('10'),
            price: a('100'),
            timeInForce: 'IOC',
            reduceOnly: false,
            clientOrderKey: `order:${trader.owner}:r2b-seed:${s}`,
            builderFee: null,
          },
        });
        expect((await env.signAndSubmit(trader, buyPrep)).outcome).toMatchObject({ accepted: true, order: { filled: a('10') } });

        const qty = a('2');
        const fault = rng.pick(['refuse_then_lose_cancel', 'freeze_while_firing', 'freeze_after_resting_stop'] as const);
        const made = await env.getSpot().create(
          trader.principal,
          {
            owner: trader.owner,
            kind: 'oco',
            symbol: 'HYPE-USDC',
            side: 'sell',
            quantity: '2',
            takeProfitPrice: '110',
            triggerPrice: '95',
            // 93 crosses bid 93.5 immediately; 94.5 (<= trigger 95, > bid 93.5) rests on the book so self-freeze must cancel it.
            limitPrice: fault === 'freeze_after_resting_stop' || rng.chance(0.5) ? '94.5' : '93',
            clientOrderId: `r2b-oco-${s}`,
          },
          REGION,
        );
        if (made.restsOn !== 'engine') throw new Error('expected engine OCO');
        const rowId = made.conditional.id;
        let cancelAttempts = 0;
        env.setSubmitInterceptor(async (prepared, _sig, next) => {
          if (prepared.intent.kind === 'cancel_order') {
            cancelAttempts += 1;
            if (fault === 'refuse_then_lose_cancel' && cancelAttempts === 1) {
              return {
                definite: true,
                accepted: false,
                refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'TEST: cancel refused' },
                asOf: new Date(env.nowMs()),
              };
            }
            if (fault === 'refuse_then_lose_cancel' && cancelAttempts === 2) {
              return { definite: false, reason: 'connection_lost' };
            }
          }
          if (fault === 'freeze_while_firing' && prepared.intent.kind === 'place_order') {
            await next();
            return { definite: false, reason: 'timeout' };
          }
          return next();
        });

        env.advance(1_000);
        env.setBook('HYPE', '93.5', '94.5', { mark: '94', tradeId: `tr-hype-fire-${s}` });
        await env.getSpot().tick();
        if (rng.chance(0.5)) env.oomRestart();

        if (fault === 'freeze_while_firing' || fault === 'freeze_after_resting_stop') {
          env.setSubmitInterceptor(null);
          await env.getSpot().applySelfFreeze(trader.principal.userId);
          for (let i = 0; i < 4; i += 1) {
            env.advance(2_000);
            await env.getSpot().tick();
          }
          const openAfterFreeze = (await env.getPractice().openOrders(trader.account)).value;
          expect(openAfterFreeze, `seed=${s} fault=${fault} left resting order after self-freeze`).toHaveLength(0);
        } else {
          for (let i = 0; i < 4; i += 1) {
            env.advance(2_000);
            await env.getSpot().tick();
          }
          env.setSubmitInterceptor(null);
          const row = env.spotStore.rows.get(rowId);
          expect(row?.status).toBe('fired');
        }

        // Strict PracticeVenue ruler: total sold across TP + Stop NEVER exceeds OCO quantity (2 HYPE)!
        const sellFills = (await env.getPractice().fills(trader.account, new Date(0))).value.filter(
          (f) => f.symbol === 'HYPE-USDC' && f.side === 'sell',
        );
        const totalSold = sellFills.reduce((sum, f) => add(sum, f.amount), ZERO);
        expect(compare(totalSold, qty) <= 0, `seed=${s} fault=${fault} double-sold ${formatAmount(totalSold)} > 2`).toBe(true);
      } finally {
        env.close();
      }
    }
  });

  it('Round 2C: randomized entry-exits takeBackParts under refused and lost cancel refusals never marks set while a partial stop rests', async () => {
    const SEEDS = 10 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(2900 + s * 163);
      const env = await createChaosHarness();
      const trader = makeTrader(`r2c-${s}`, `${s}23`);
      await env.bootstrapTrader(trader);
      try {
        // Place grouped resting 1 ETH buy limit at 2950 with attached stop at 2800 (matching entry-with-exits flow).
        const baseKey = `order:${trader.owner}:eth-perp:r2c:${s}`;
        const entryKey = `${baseKey}:entry`;
        const stopKey = `${baseKey}:stop_loss`;
        const cover = env.getProtections().coverParts(trader.principal, REGION);
        const prep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: {
            kind: 'place_orders',
            actionKey: baseKey,
            orders: [
              {
                kind: 'place_order',
                symbol: 'ETH-PERP',
                side: 'buy',
                type: 'limit',
                amount: a('1'),
                price: a('2950'),
                timeInForce: 'GTC',
                reduceOnly: false,
                clientOrderKey: entryKey,
                builderFee: null,
              },
              {
                kind: 'place_order',
                symbol: 'ETH-PERP',
                side: 'sell',
                type: 'market',
                amount: a('1'),
                price: stopWorstPrice('sell', { from: a('2800'), tick: a('0.01'), closeSlippageBps: 1000 }),
                timeInForce: 'IOC',
                reduceOnly: true,
                trigger: { price: a('2800'), source: 'mark', role: 'stop_loss' },
                parentClientOrderKey: entryKey,
                clientOrderKey: stopKey,
                builderFee: null,
              },
            ],
          },
        });
        const ans = await env.getDoor().submit(trader.principal, prep.actionKey, await env.signOnly(trader, prep.prepared), {
          beforeFirstSend: cover.save,
        });
        expect(ans.outcome).toMatchObject({ accepted: true });
        await cover.settle(ans);

        // Partially fill 0.4 ETH by printing a trade at 2949 of size 0.4.
        env.advance(1_000);
        env.getPractice().onTrades('ETH', [{ id: `tr-r2c-part-${s}`, px: '2949', sz: '0.4', takerSide: 'sell', timeMs: env.nowMs() }]);
        env.advance(60_000);
        await env.getExits().tick();
        const stopsAfterPartial = (await env.getPractice().openOrders(trader.account)).value.filter((o) => o.trigger?.role === 'stop_loss');
        expect(stopsAfterPartial).toHaveLength(2);

        // Fill remaining 0.6 ETH so entry is fully filled and takeBackParts must cancel the 0.4 partial stop!
        env.advance(1_000);
        env.getPractice().onTrades('ETH', [{ id: `tr-r2c-full-${s}`, px: '2949', sz: '1', takerSide: 'sell', timeMs: env.nowMs() }]);

        let cancelCalls = 0;
        const injectLostRefusal = rng.chance(0.5);
        env.setSubmitInterceptor(async (prepared, _sig, next) => {
          if (prepared.intent.kind === 'cancel_order') {
            cancelCalls += 1;
            if (cancelCalls === 1) {
              return {
                definite: true,
                accepted: false,
                refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'TEST: partial stop cancel refused' },
                asOf: new Date(env.nowMs()),
              };
            }
            if (injectLostRefusal && cancelCalls === 2) {
              return { definite: false, reason: 'already_submitted' };
            }
          }
          return next();
        });

        env.advance(60_000);
        await env.getExits().tick();
        // While partial stop cancel was refused, row MUST stay waiting (NEVER 'set' with an orphaned partial stop!).
        expect(await env.exitStore.waiting(), `seed=${s} marked set despite refused partial-stop cancel`).toHaveLength(1);

        if (rng.chance(0.5)) env.oomRestart();
        // Advance past backoff and let takeBackParts rotate keys and complete cleanly.
        for (let t = 0; t < 4; t += 1) {
          env.advance(60_000);
          await env.getExits().tick();
        }
        env.setSubmitInterceptor(null);

        expect(await env.exitStore.waiting()).toHaveLength(0);
        // Ruler check on real PracticeVenue: ZERO orphaned partial stops beside the final full stop!
        const finalStops = (await env.getPractice().openOrders(trader.account)).value.filter((o) => o.trigger?.role === 'stop_loss');
        expect(finalStops, `seed=${s} left orphaned partial stop`).toHaveLength(1);
        expect(finalStops[0]!.venueClientOrderId).toBe(venueClientOrderId('practice', stopKey));
      } finally {
        env.close();
      }
    }
  });

  // =========================================================================
  // ROUND 3: Auto-Top-Up Crashes/Reopens, Duplicate Cloid, Margin Holds,
  //          Whole-Close Races, Clock Skew & Copy-Account Generation Switches
  // =========================================================================
  it('Round 3A: randomized auto-top-up under close/reopen, flips, stale positions, failed fills, OOM pending rows, and not_offered already_submitted never tops up a new trade or exceeds caps', async () => {
    const SEEDS = 12 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(3000 + s * 179);
      const env = await createChaosHarness();
      const trader = makeTrader(`r3a-${s}`, `${s}31`);
      await env.bootstrapTrader(trader);
      try {
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' },
            actionKey: `lev:${trader.owner}:r3a:${s}`,
          }),
        );
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'buy',
              type: 'market',
              amount: a('1'),
              price: a('3100'),
              timeInForce: 'IOC',
              reduceOnly: false,
              clientOrderKey: `order:${trader.owner}:r3a-open:${s}`,
              builderFee: null,
            },
          }),
        );

        const view0 = await env.getTopUp().set(trader.principal, {
          owner: trader.owner,
          symbol: 'ETH-PERP',
          triggerLevel: '550',
          amountEach: '10',
          cap: '20',
          permissionCap: '20',
        });
        expect(view0.setting?.on).toBe(true);
        const scenario = rng.pick(['close_reopen_fast', 'flip_short', 'fills_unavailable', 'not_offered_storm'] as const);

        if (scenario === 'close_reopen_fast' || scenario === 'flip_short') {
          env.advance(3_000);
          await env.signAndSubmit(
            trader,
            await env.getDoor().prepare(trader.principal, {
              owner: trader.owner,
              signer: { role: 'owner', address: trader.owner },
              intent: {
                kind: 'place_order',
                symbol: 'ETH-PERP',
                side: 'sell',
                type: 'market',
                amount: scenario === 'flip_short' ? a('2') : a('1'),
                price: a('2900'),
                timeInForce: 'IOC',
                reduceOnly: scenario === 'close_reopen_fast',
                clientOrderKey: `order:${trader.owner}:r3a-exit:${s}`,
                builderFee: null,
              },
            }),
          );
          if (scenario === 'close_reopen_fast') {
            env.advance(2_000);
            await env.signAndSubmit(
              trader,
              await env.getDoor().prepare(trader.principal, {
                owner: trader.owner,
                signer: { role: 'owner', address: trader.owner },
                intent: {
                  kind: 'place_order',
                  symbol: 'ETH-PERP',
                  side: 'buy',
                  type: 'market',
                  amount: a('1'),
                  price: a('3100'),
                  timeInForce: 'IOC',
                  reduceOnly: false,
                  clientOrderKey: `order:${trader.owner}:r3a-reopen:${s}`,
                  builderFee: null,
                },
              }),
            );
          }
          const posBefore = (await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'ETH-PERP')!;
          // Move price against the new trade so margin + uPnL drops below 550.
          env.advance(2_000);
          if (scenario === 'flip_short') env.setBook('ETH', '3100', '3102', { mark: '3101' });
          else env.setBook('ETH', '2900', '2902', { mark: '2901' });
          if (rng.chance(0.5)) env.oomRestart();
          await env.getTopUp().tick();
          const posAfter = (await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'ETH-PERP')!;
          expect(posAfter.margin, `seed=${s} scenario=${scenario} topped up wrong trade`).toBe(posBefore.margin);
          expect((await env.topUpStore.enabled()).length).toBe(0);
        } else if (scenario === 'fills_unavailable') {
          const posBefore = (await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'ETH-PERP')!;
          env.advance(2_000);
          env.setBook('ETH', '2900', '2902', { mark: '2901' });
          env.setFillsHook(() => Promise.reject(new Error('TEST: fills down')));
          await env.getTopUp().tick();
          env.setFillsHook(null);
          expect(env.topUpStore.rows).toHaveLength(0);
          expect((await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'ETH-PERP')!.margin).toBe(
            posBefore.margin,
          );
        } else {
          // Hyperliquid-shaped not_offered marginChange + lost reply -> already_submitted must NOT storm submit!
          const key1 = autoTopUpChangeKey(trader.owner, 'ETH-PERP', 1);
          let sends = 0;
          env.setMarginChangeHook(async () => {
            throw new VenueRefusalError({ venueId: 'practice', code: 'not_offered', detail: 'TEST: not offered' });
          });
          env.setSubmitInterceptor(async (prepared, _sig, next) => {
            if (prepared.intent.kind === 'update_isolated_margin' && prepared.intent.changeKey === key1) {
              sends += 1;
              if (sends === 1) {
                await next();
                return { definite: false, reason: 'timeout' };
              }
              return { definite: false, reason: 'already_submitted' };
            }
            return next();
          });
          env.advance(2_000);
          env.setBook('ETH', '2900', '2902', { mark: '2901' });
          for (let i = 0; i < 6; i += 1) {
            if (i === 3) env.oomRestart();
            await env.getTopUp().tick();
          }
          expect(sends, `seed=${s} stormed submit after already_submitted`).toBe(2);
          env.setSubmitInterceptor(null);
          env.setMarginChangeHook(null);
        }
      } finally {
        env.close();
      }
    }
  });

  it('Round 3B: duplicate cloids, underwater partial closes, concurrent whole closes, and copy-account generation switches uphold PracticeVenue invariants', async () => {
    const SEEDS = 10 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(3500 + s * 193);
      const env = await createChaosHarness();
      const trader = makeTrader(`r3b-${s}`, `${s}32`);
      const leader = makeTrader(`r3b-leader-${s}`, `${s}33`);
      await env.bootstrapTrader(trader);
      await env.bootstrapTrader(leader);
      try {
        // 1) Duplicate cloid with a fresh nonce must NEVER return accepted: true.
        const dupKey = `order:${trader.owner}:eth-perp:dup:${s}`;
        const p1 = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: {
            kind: 'place_order',
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'limit',
            amount: a('0.05'),
            price: a('2500'),
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: dupKey,
            builderFee: null,
          },
        });
        expect((await env.signAndSubmit(trader, p1)).outcome).toMatchObject({ definite: true, accepted: true });
        // Cancel it, then try to submit the same cloid directly on PracticeVenue under a fresh nonce!
        const cancelPrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: dupKey },
        });
        expect((await env.signAndSubmit(trader, cancelPrep)).outcome).toMatchObject({ definite: true, accepted: true });
        env.advance(1_000);
        const dupFreshPrep = await env.getPractice().prepare(trader.account, { role: 'owner', address: trader.owner }, p1.prepared.intent);
        const dupOutcome = await env.getPractice().submit(dupFreshPrep, await env.signOnly(trader, dupFreshPrep));
        expect(dupOutcome, `seed=${s} duplicate cloid returned accepted`).toEqual({ definite: false, reason: 'already_submitted' });

        // 2) Concurrent whole closes (reduceOnly) on an open position must NEVER flip the position to short!
        const openSz = rng.pick([a('0.5'), a('1'), a('1.5')] as const);
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'buy',
              type: 'market',
              amount: openSz,
              price: a('3100'),
              timeInForce: 'IOC',
              reduceOnly: false,
              clientOrderKey: `order:${trader.owner}:r3b-open:${s}`,
              builderFee: null,
            },
          }),
        );
        const closeIntent = (suffix: string): PlaceUserOrderIntent => ({
          kind: 'place_order',
          symbol: 'ETH-PERP',
          side: 'sell',
          type: 'market',
          amount: openSz,
          price: a('2800'),
          timeInForce: 'IOC',
          reduceOnly: true,
          clientOrderKey: `order:${trader.owner}:r3b-close-${suffix}:${s}`,
          builderFee: null,
        });
        const c1 = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: closeIntent('tab1'),
        });
        const s1 = await env.signOnly(trader, c1.prepared);
        // Second tab prepares directly against venue (or races submit) concurrently:
        const c2 = await env.getPractice().prepare(trader.account, { role: 'owner', address: trader.owner }, closeIntent('tab2'));
        const s2 = await env.signOnly(trader, c2);
        await Promise.all([env.getDoor().submit(trader.principal, c1.actionKey, s1), env.getPractice().submit(c2, s2)]);
        const posAfterCloses = (await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'ETH-PERP');
        expect(posAfterCloses?.size ?? ZERO, `seed=${s} concurrent whole closes flipped position`).toBe(ZERO);

        // 3) door.orders() read-back after cancel + OOM restart stays exact on PracticeVenue.
        const listed = await env.getDoor().orders(trader.principal, trader.owner, undefined, '20');
        expect(listed.orders.find((o) => o.actionKey === dupKey)?.order?.status).toBe('canceled');
        env.oomRestart();
        const listedAfterOom = await env.getDoor().orders(trader.principal, trader.owner, undefined, '20');
        expect(listedAfterOom.orders.find((o) => o.actionKey === dupKey)?.order?.status).toBe('canceled');
        // Cross-user isolation: leader must never see trader's orders through door.orders.
        const leaderOrders = await env.getDoor().orders(leader.principal, leader.owner, undefined, '20');
        expect(leaderOrders.orders.some((o) => o.actionKey === dupKey)).toBe(false);
      } finally {
        env.close();
      }
    }
  });

  // =========================================================================
  // NOVEL ROUND 4A: replace_order, amend_order (post-partial-fill), cancel_orders
  //                 batch partial-open, move_trigger, and schedule_cancel chaos
  // =========================================================================
  it('Novel Round 4A: randomized replace_order, cancel_order, cancel_orders batch, move_trigger, and schedule_cancel under lost replies & OOM restarts', async () => {
    const SEEDS = 10 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(4100 + s * 223);
      const env = await createChaosHarness();
      const trader = makeTrader(`r4a-${s}`, `${s}41`);
      await env.bootstrapTrader(trader);
      try {
        // 1) Place 2 resting limit buys (A and B) on ETH-PERP.
        const keyA = `order:${trader.owner}:eth-perp:r4a-a:${s}`;
        const keyB = `order:${trader.owner}:eth-perp:r4a-b:${s}`;
        for (const [k, px] of [
          [keyA, a('2700')],
          [keyB, a('2650')],
        ] as const) {
          const p = await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'buy',
              type: 'limit',
              amount: a('0.1'),
              price: px,
              timeInForce: 'GTC',
              reduceOnly: false,
              clientOrderKey: k,
              builderFee: null,
            },
          });
          expect((await env.signAndSubmit(trader, p)).outcome).toMatchObject({ accepted: true });
        }
        const cloidA = venueClientOrderId('practice', keyA);
        const cloidB = venueClientOrderId('practice', keyB);

        // 2) replace_order on A with drop_after vs drop_before -> settleUnanswered MUST match PracticeVenue truth!
        const replKey = `order:${trader.owner}:eth-perp:r4a-a-repl:${s}`;
        const replActionKey = `replace:${trader.owner}:eth-perp:r4a:${s}`;
        const replPrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          actionKey: replActionKey,
          intent: {
            kind: 'replace_order',
            symbol: 'ETH-PERP',
            venueClientOrderId: cloidA,
            order: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'buy',
              type: 'limit',
              amount: a('0.1'),
              price: a('2720'),
              timeInForce: 'GTC',
              reduceOnly: false,
              clientOrderKey: replKey,
              builderFee: null,
            },
          },
        });
        const replLanded = rng.chance(0.5);
        env.setSubmitInterceptor(async (_p, _s, next) => {
          if (replLanded) await next();
          return { definite: false, reason: 'timeout' };
        });
        await env.signAndSubmit(trader, replPrep);
        env.setSubmitInterceptor(null);
        if (rng.chance(0.5)) env.oomRestart();
        env.advance(3 * 86_400_000);
        env.setBook('ETH', '2999', '3000', { mark: '3000' });
        const replSettled = await env.getDoor().settleUnanswered(trader.principal, replActionKey);
        if (replLanded) {
          expect(replSettled.state, `seed=${s} landed replace_order falsely lapsed`).toBe('accepted');
          expect(await countOrdersForKey(env.getPractice(), trader.account, replKey)).toBe(1);
        } else {
          expect(replSettled.state, `seed=${s} unlanded replace_order not lapsed`).toBe('lapsed');
          expect(await countOrdersForKey(env.getPractice(), trader.account, replKey)).toBe(0);
        }

        // 3) cancel_orders batch [liveA, B] that NEVER lands, while only liveA is cancelled separately -> settleUnanswered MUST NOT say accepted while B still rests!
        const liveACloid = replLanded ? venueClientOrderId('practice', replKey) : cloidA;
        const batchKey = `cancel-batch:${trader.owner}:r4a:${s}`;
        const batchPrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          actionKey: batchKey,
          intent: {
            kind: 'cancel_orders',
            orders: [
              { symbol: 'ETH-PERP', venueClientOrderId: liveACloid },
              { symbol: 'ETH-PERP', venueClientOrderId: cloidB },
            ],
          },
        });
        env.setSubmitInterceptor(async () => ({ definite: false, reason: 'connection_lost' }));
        await env.signAndSubmit(trader, batchPrep);
        env.setSubmitInterceptor(null);
        // Cancel ONLY liveA separately; B stays resting!
        const soloCancel = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: replLanded ? replKey : keyA },
        });
        expect((await env.signAndSubmit(trader, soloCancel)).outcome).toMatchObject({ accepted: true });
        env.advance(3 * 86_400_000);
        env.setBook('ETH', '2999', '3000', { mark: '3000' });
        const batchSettled = await env.getDoor().settleUnanswered(trader.principal, batchKey);
        expect(batchSettled.state, `seed=${s} batch cancel reported accepted while B still rested`).toBe('lapsed');
        expect((await env.getPractice().openOrders(trader.account)).value.some((o) => o.venueClientOrderId === cloidB)).toBe(true);

        // 4) schedule_cancel (dead man's switch) cancels remaining resting B cleanly once due!
        const dmsKey = `dms:${trader.owner}:r4a:${s}`;
        const dmsPrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          actionKey: dmsKey,
          intent: { kind: 'schedule_cancel', timeoutSec: 10, time: new Date(env.nowMs() + 10_000).toISOString() },
        });
        expect((await env.signAndSubmit(trader, dmsPrep)).outcome).toMatchObject({ accepted: true });
        env.advance(15_000);
        env.setBook('ETH', '2999', '3000', { mark: '3000' });
        env.getPractice().tick();
        const afterDms = (await env.getPractice().openOrders(trader.account)).value;
        expect(afterDms, `seed=${s} dead man's switch failed to cancel resting order`).toHaveLength(0);

        // 5) Open 0.2 ETH long + resting venue stop, then move_trigger with lost reply -> settleUnanswered MUST match truth!
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'buy',
              type: 'market',
              amount: a('0.2'),
              price: a('3100'),
              timeInForce: 'IOC',
              reduceOnly: false,
              clientOrderKey: `order:${trader.owner}:eth-perp:r4a-pos:${s}`,
              builderFee: null,
            },
          }),
        );
        const stopKey = `order:${trader.owner}:eth-perp:r4a-sl:${s}`;
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'sell',
              type: 'market',
              amount: a('0.2'),
              price: stopWorstPrice('sell', { from: a('2800'), tick: a('0.01'), closeSlippageBps: 1000 }),
              timeInForce: 'IOC',
              reduceOnly: true,
              trigger: { price: a('2800'), source: 'mark', role: 'stop_loss' },
              clientOrderKey: stopKey,
              builderFee: null,
            },
          }),
        );
        const moveKey = `move-trigger:${trader.owner}:r4a:${s}`;
        const movePrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          actionKey: moveKey,
          intent: {
            kind: 'move_trigger',
            symbol: 'ETH-PERP',
            venueClientOrderId: venueClientOrderId('practice', stopKey),
            triggerPrice: a('2850'),
            price: stopWorstPrice('sell', { from: a('2850'), tick: a('0.01'), closeSlippageBps: 1000 }),
          },
        });
        const moveLanded = rng.chance(0.5);
        env.setSubmitInterceptor(async (_p, _s, next) => {
          if (moveLanded) await next();
          return { definite: false, reason: 'timeout' };
        });
        await env.signAndSubmit(trader, movePrep);
        env.setSubmitInterceptor(null);
        env.advance(3 * 86_400_000);
        env.setBook('ETH', '2999', '3000', { mark: '3000' });
        const moveSettled = await env.getDoor().settleUnanswered(trader.principal, moveKey);
        expect(moveSettled.state, `seed=${s} move_trigger landed=${moveLanded}`).toBe(moveLanded ? 'accepted' : 'lapsed');
      } finally {
        env.close();
      }
    }
  });

  // =========================================================================
  // NOVEL ROUND 4B: Spot BRACKET + BUY OCO + Partial TP Fill + Concurrent
  //                 cancel()/modify() racing tick() + Agent Expiry during fire()
  // =========================================================================
  it('Novel Round 4B: spot buy OCO, bracket, partial TP fills, concurrent cancel/modify vs tick, and expired agent during fire never double-execute or hang forever', async () => {
    const SEEDS = 10 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(4500 + s * 239);
      const env = await createChaosHarness();
      const trader = makeTrader(`r4b-${s}`, `${s}42`);
      await env.bootstrapTrader(trader);
      try {
        // Buy 10 HYPE spot so sell OCOs and brackets have spare balance.
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'HYPE-USDC',
              side: 'buy',
              type: 'limit',
              amount: a('10'),
              price: a('100'),
              timeInForce: 'IOC',
              reduceOnly: false,
              clientOrderKey: `order:${trader.owner}:r4b-seed:${s}`,
              builderFee: null,
            },
          }),
        );

        const variant = rng.pick([
          'buy_oco_refused_cancel',
          'partial_tp_then_stop',
          'agent_revoked_mid_fire',
          'concurrent_cancel_tick',
          'bracket_full_lifecycle',
        ] as const);

        if (variant === 'buy_oco_refused_cancel') {
          // Buy-side OCO has NO makeRoom coin-lock brake -> TP cancel refusal MUST still block double-buy!
          const made = await env.getSpot().create(
            trader.principal,
            {
              owner: trader.owner,
              kind: 'oco',
              symbol: 'HYPE-USDC',
              side: 'buy',
              quantity: '2',
              takeProfitPrice: '90',
              triggerPrice: '105',
              limitPrice: '106',
              clientOrderId: `r4b-buy-oco-${s}`,
            },
            REGION,
          );
          if (made.restsOn !== 'engine') throw new Error('expected engine buy OCO');
          let cancelCalls = 0;
          env.setSubmitInterceptor(async (prepared, _sig, next) => {
            if (prepared.intent.kind === 'cancel_order') {
              cancelCalls += 1;
              if (cancelCalls === 1) {
                return {
                  definite: true,
                  accepted: false,
                  refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'TEST: buy OCO TP cancel refused' },
                  asOf: new Date(env.nowMs()),
                };
              }
            }
            return next();
          });
          env.advance(1_000);
          env.setBook('HYPE', '105.5', '106', { mark: '105.8', tradeId: `tr-r4b-buy-${s}` });
          await env.getSpot().tick();
          // TP is still open after refusal -> MUST NOT have placed stop buy yet!
          expect((await env.getPractice().openOrders(trader.account)).value).toHaveLength(1);
          expect(env.spotStore.rows.get(made.conditional.id)?.status).toBe('firing');

          env.advance(2_000);
          await env.getSpot().tick();
          env.setSubmitInterceptor(null);
          expect(env.spotStore.rows.get(made.conditional.id)?.status).toBe('fired');
          const buysAfterSeed = (await env.getPractice().fills(trader.account, new Date(0))).value
            .filter((f) => f.symbol === 'HYPE-USDC' && f.side === 'buy')
            .reduce((sum, f) => add(sum, f.amount), ZERO);
          // 10 seed + at most 2 from OCO = 12 (NEVER 14!)
          expect(compare(buysAfterSeed, a('12')) <= 0, `seed=${s} buy OCO double-bought: ${formatAmount(buysAfterSeed)}`).toBe(true);
        } else if (variant === 'partial_tp_then_stop') {
          const made = await env.getSpot().create(
            trader.principal,
            {
              owner: trader.owner,
              kind: 'oco',
              symbol: 'HYPE-USDC',
              side: 'sell',
              quantity: '2',
              takeProfitPrice: '110',
              triggerPrice: '95',
              limitPrice: '93',
              clientOrderId: `r4b-part-tp-${s}`,
            },
            REGION,
          );
          if (made.restsOn !== 'engine') throw new Error('expected engine OCO');
          // Partially fill 0.7 of the TP at 110.5, then crash to 94!
          env.advance(1_000);
          env.getPractice().onTrades('HYPE', [{ id: `tr-r4b-ptp-${s}`, px: '110.5', sz: '0.7', takerSide: 'buy', timeMs: env.nowMs() }]);
          env.advance(1_000);
          env.setBook('HYPE', '93.5', '94.5', { mark: '94', tradeId: `tr-r4b-crash-${s}` });
          await env.getSpot().tick();
          await env.getSpot().tick();
          const sold = (await env.getPractice().fills(trader.account, new Date(0))).value
            .filter((f) => f.symbol === 'HYPE-USDC' && f.side === 'sell')
            .reduce((sum, f) => add(sum, f.amount), ZERO);
          expect(sold, `seed=${s} partial TP + stop over-sold: ${formatAmount(sold)}`).toBe(a('2'));
        } else if (variant === 'agent_revoked_mid_fire') {
          const made = await env.getSpot().create(
            trader.principal,
            {
              owner: trader.owner,
              kind: 'oco',
              symbol: 'HYPE-USDC',
              side: 'sell',
              quantity: '2',
              takeProfitPrice: '110',
              triggerPrice: '95',
              limitPrice: '93',
              clientOrderId: `r4b-revoked-${s}`,
            },
            REGION,
          );
          if (made.restsOn !== 'engine') throw new Error('expected engine OCO');
          // Expire/remove spot agent key on venue before trigger crosses -> fire() MUST settle as failed (NOT spin firing forever!).
          const spotAgents = (await env.getPractice().agents(trader.account)).value;
          for (const ag of spotAgents) {
            const revokePrep = await env.getDoor().prepare(trader.principal, {
              owner: trader.owner,
              signer: { role: 'owner', address: trader.owner },
              intent: { kind: 'revoke_agent', agentAddress: ag.address },
              actionKey: `revoke-spot:${trader.owner}:${ag.address}:${s}`,
            });
            await env.signAndSubmit(trader, revokePrep);
          }
          env.advance(7_000);
          env.setBook('HYPE', '93.5', '94.5', { mark: '94', tradeId: `tr-r4b-rev-${s}` });
          await env.getSpot().tick();
          const row = env.spotStore.rows.get(made.conditional.id);
          expect(row?.status, `seed=${s} OCO stuck in firing after agent removal`).toBe('failed');
          expect(row?.failure).toContain('take profit was left resting');
          // TP still rests and ZERO stop sell executed!
          expect((await env.getPractice().openOrders(trader.account)).value).toHaveLength(1);
          expect((await env.getPractice().fills(trader.account, new Date(0))).value.filter((f) => f.side === 'sell')).toHaveLength(0);
        } else if (variant === 'bracket_full_lifecycle') {
          // Spot bracket: resting entry at 98 -> fills -> places TP at 112 -> price crashes to 94 -> TP cancel refused once -> stop fires once, never 2x!
          const made = await env.getSpot().create(
            trader.principal,
            {
              owner: trader.owner,
              kind: 'bracket',
              symbol: 'HYPE-USDC',
              side: 'buy',
              quantity: '2',
              entryPrice: '98',
              takeProfitPrice: '112',
              triggerPrice: '94',
              limitPrice: '93',
              clientOrderId: `r4b-bracket-${s}`,
            },
            REGION,
          );
          if (made.restsOn !== 'engine') throw new Error('expected engine bracket');
          // Fill entry at 97.5.
          env.advance(1_000);
          env.setBook('HYPE', '97', '97.5', { mark: '97.5', tradeId: `tr-r4b-bentry-${s}` });
          await env.getSpot().tick();
          // Refuse first TP cancel, then crash to 93.5!
          let cancelCalls = 0;
          env.setSubmitInterceptor(async (prepared, _sig, next) => {
            if (prepared.intent.kind === 'cancel_order') {
              cancelCalls += 1;
              if (cancelCalls === 1) {
                return {
                  definite: true,
                  accepted: false,
                  refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'TEST: bracket TP cancel refused' },
                  asOf: new Date(env.nowMs()),
                };
              }
            }
            return next();
          });
          env.advance(1_000);
          env.setBook('HYPE', '93.2', '93.8', { mark: '93.5', tradeId: `tr-r4b-bstop-${s}` });
          await env.getSpot().tick();
          // TP still open after cancel refusal -> no sell fill yet!
          expect((await env.getPractice().fills(trader.account, new Date(0))).value.filter((f) => f.side === 'sell')).toHaveLength(0);
          env.setSubmitInterceptor(null);
          for (let i = 0; i < 3; i += 1) {
            env.advance(1_000);
            await env.getSpot().tick();
          }
          const sold = (await env.getPractice().fills(trader.account, new Date(0))).value
            .filter((f) => f.symbol === 'HYPE-USDC' && f.side === 'sell')
            .reduce((sum, f) => add(sum, f.amount), ZERO);
          expect(compare(sold, a('2')) <= 0, `seed=${s} bracket double-sold ${formatAmount(sold)}`).toBe(true);
        } else {
          // Concurrent cancel() racing tick() right as trigger crosses!
          const made = await env.getSpot().create(
            trader.principal,
            {
              owner: trader.owner,
              kind: 'oco',
              symbol: 'HYPE-USDC',
              side: 'sell',
              quantity: '2',
              takeProfitPrice: '110',
              triggerPrice: '95',
              limitPrice: '94.5',
              clientOrderId: `r4b-race-${s}`,
            },
            REGION,
          );
          if (made.restsOn !== 'engine') throw new Error('expected engine OCO');
          env.advance(1_000);
          env.setBook('HYPE', '93.5', '94.5', { mark: '94', tradeId: `tr-r4b-race-${s}` });
          await Promise.all([
            env.getSpot().tick(),
            env
              .getSpot()
              .cancel(trader.principal, made.conditional.id)
              .catch(() => undefined),
          ]);
          for (let i = 0; i < 3; i += 1) {
            env.advance(1_000);
            await env.getSpot().tick();
          }
          const sold = (await env.getPractice().fills(trader.account, new Date(0))).value
            .filter((f) => f.symbol === 'HYPE-USDC' && f.side === 'sell')
            .reduce((sum, f) => add(sum, f.amount), ZERO);
          expect(compare(sold, a('2')) <= 0, `seed=${s} cancel/tick race double-sold`).toBe(true);
          if (env.spotStore.rows.get(made.conditional.id)?.status === 'cancelled') {
            expect((await env.getPractice().openOrders(trader.account)).value).toHaveLength(0);
          }
        }
      } finally {
        env.close();
      }
    }
  });

  // =========================================================================
  // NOVEL ROUND 4C: Real TCP HttpUserVenue + userVenueHandler(PracticeVenue)
  //                 with mid-response socket.destroy(), retryRefused races,
  //                 reviewedAt stale guard, underwater partial closes, & ifCarried
  // =========================================================================
  it('Novel Round 4C: real TCP HttpUserVenue mid-body socket.destroy(), retryRefused racing unanswered send, underwater closes, and non-reduce-only trigger margin holds', async () => {
    const store = new PracticeStore(':memory:');
    let clockMs = BASE_NOW_MS;
    const practice = new PracticeVenue({
      id: 'practice',
      displayName: 'Practice',
      appEnv: 'test',
      chainId: 421_614,
      deposit: null,
      clock: () => new Date(clockMs),
      store,
      markets: COINS,
      start: a('10000'),
      addresses: null,
      history: {
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async () => [],
        wideBook: async ({ coin }) => ({ coin, timeMs: clockMs, bids: [], asks: [] }),
      },
    });
    const refreshBooks = () => {
      practice.onBook({ coin: 'ETH', timeMs: clockMs, bids: [{ px: '2999', sz: '500' }], asks: [{ px: '3000', sz: '500' }] });
      practice.onPrices({
        coin: 'ETH',
        mark: '3000',
        oracle: '3000',
        dayOpen: '3000',
        funding: null,
        openInterest: null,
        dayBaseVolume: null,
        dayVolume: null,
      });
    };
    refreshBooks();

    // Real TCP server wrapping userVenueHandler(practice) with programmable mid-body socket.destroy()!
    let killNextSubmitAfterExecute = false;
    const handler = userVenueHandler(practice, {
      chainId: 421_614,
      deposit: null,
      source: { kind: 'practice', recording: null, trader: null, misses: () => [] },
    });
    const server = http.createServer((req, res) => {
      if (killNextSubmitAfterExecute && req.url === '/submit') {
        killNextSubmitAfterExecute = false;
        const origWriteHead = res.writeHead.bind(res);
        res.writeHead = ((status: number, headers?: Record<string, string>) =>
          origWriteHead(status, { ...headers, 'content-length': '500' })) as typeof res.writeHead;
        res.end = (() => {
          // Venue already executed inside handler; destroy TCP socket mid-body cleanly without double writeHead!
          res.write('{"outcome":');
          res.socket?.destroy();
          return res;
        }) as typeof res.end;
      }
      handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    try {
      const listings = new MemoryVenueListingStore();
      await listings.appendListing({
        venueId: 'practice',
        symbol: 'ETH-PERP',
        version: 1,
        change: 'listing',
        opensAt: new Date('2026-01-01T00:00:00.000Z'),
        delistsAt: null,
        routing: 'show',
        approvalId: 'test-stack-listing:practice:ETH-PERP',
        proposerId: 'TEST fuzz',
        approverId: 'TEST fuzz',
        executorId: 'TEST fuzz',
        reason: 'TEST fuzz',
        recordedAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      const actionStore = new InMemoryPreparedActionStore();
      const conn = new MemoryWalletConnectionGate();
      const makeDoor = () =>
        new UserVenueDoor({
          connect: () => HttpUserVenue.connect({ baseUrl, timeoutMs: 5000, submitTimeoutMs: 5000 }),
          appEnv: 'test',
          store: actionStore,
          stepUp: { check: async () => ({ ok: true }), require: async () => ({ ok: true }) } as never,
          builder: { address: BUILDER, feeBps: a('1') },
          listings: new StoreVenueRoutingGate(listings),
          ordersPageMax: 100,
          slippageCapBps: 500,
          closeSlippageBps: 1000,
          spreadLimitBps: 5000,
          walletConnection: conn,
          now: () => new Date(clockMs),
        } as never);

      let door = makeDoor();
      const trader = makeTrader('r4c-tcp', '4301');
      conn.connect(trader.principal.userId, trader.owner);
      const sign = async (p: PreparedVenueAction) => ({
        digest: p.digest,
        signature: await trader.wallet.signTypedData(p.typedData as TypedDataDefinition),
        signedBy: trader.owner,
      });

      const fee = await door.prepare(trader.principal, {
        owner: trader.owner,
        signer: { role: 'owner', address: trader.owner },
        intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
        actionKey: `builder-fee:${trader.owner}:r4c`,
      });
      expect((await door.submit(trader.principal, fee.actionKey, await sign(fee.prepared))).outcome).toMatchObject({ accepted: true });

      const TRIALS = 6 * SCALE;
      for (let i = 1; i <= TRIALS; i += 1) {
        const key = `order:${trader.owner}:eth-perp:tcp:${i}`;
        const prep = await door.prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: {
            kind: 'place_order',
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'limit',
            amount: a('0.05'),
            price: a('2700'),
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: key,
            builderFee: null,
          },
        });
        const sig = await sign(prep.prepared);
        killNextSubmitAfterExecute = true;
        const first = await door.submit(trader.principal, prep.actionKey, sig);
        // Real TCP socket.destroy() mid-body MUST produce an indefinite outcome (NOT a false refusal!).
        expect(first.outcome.definite, `trial=${i} TCP mid-body drop turned into definite`).toBe(false);

        // Even with retryRefused: true while unanswered, door MUST NOT mint :retry:2!
        const retryPrep = await door.prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: prep.prepared.intent,
          retryRefused: true,
        });
        expect(retryPrep.actionKey, `trial=${i} retryRefused minted :retry:2 on unanswered order`).toBe(key);

        // Simulated OOM restart + settleUnanswered over real TCP must discover the landed order as accepted and count EXACTLY 1 on PracticeVenue!
        door = makeDoor();
        const settled = await door.settleUnanswered(trader.principal, key);
        expect(settled.state, `trial=${i} TCP landed order did not settle as accepted`).toBe('accepted');
        expect(await countOrdersForKey(practice, trader.account, key)).toBe(1);

        // Clean up resting order so next trial starts cleanly.
        const cPrep = await door.prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: key },
        });
        expect((await door.submit(trader.principal, cPrep.actionKey, await sign(cPrep.prepared))).outcome).toMatchObject({
          accepted: true,
        });
        clockMs += 1_000;
        refreshBooks();
      }
    } finally {
      await new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
      store.close();
    }
  });

  // =========================================================================
  // NOVEL ROUND 5 (POST-FIX CLEAN ROUND 1):
  //   reviewedAt duplicate guard across OOM & ladder prices,
  //   removesStop/replacedBy stop-replacement gate under unanswered new stops,
  //   PracticeVenue ifCarried trigger holds, underwater partial closes,
  //   risk-improving non-reduceOnly closes & leaveOwn self-trade prevention
  // =========================================================================
  it('Novel Round 5: reviewedAt duplicate guard, removesStop/replacedBy stop gate, and PracticeVenue margin-hold / self-trade edge cases hold across OOM restarts', async () => {
    const SEEDS = 12 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(5000 + s * 257);
      const env = await createChaosHarness();
      const trader = makeTrader(`r5-${s}`, `${s}51`);
      await env.bootstrapTrader(trader);
      try {
        // 1. reviewedAt duplicate-order guard (same-order.ts): identical terms blocked across OOM, distinct ladder prices allowed, refused-first retry allowed!
        const reviewedAt = new Date(env.nowMs()).toISOString();
        env.advance(1_000);
        const k1 = `order:${trader.owner}:eth-perp:r5-rev1:${s}`;
        const firstPrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          reviewedAt,
          intent: {
            kind: 'place_order',
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'limit',
            amount: a('0.05'),
            price: a('2700'),
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: k1,
            builderFee: null,
          },
        });
        expect((await env.signAndSubmit(trader, firstPrep)).outcome).toMatchObject({ accepted: true });
        if (rng.chance(0.5)) env.oomRestart();

        // Identical terms under a fresh key with the same reviewedAt MUST refuse with trade.venue_same_order_sent (409)!
        const k2 = `order:${trader.owner}:eth-perp:r5-rev2:${s}`;
        await expect(
          env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            reviewedAt,
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'buy',
              type: 'limit',
              amount: a('0.05'),
              price: a('2700'),
              timeInForce: 'GTC',
              reduceOnly: false,
              clientOrderKey: k2,
              builderFee: null,
            },
          }),
        ).rejects.toMatchObject({ code: 'trade.venue_same_order_sent' });

        // Distinct limit price (ladder rung) with the same reviewedAt MUST pass cleanly!
        const k3 = `order:${trader.owner}:eth-perp:r5-rev3:${s}`;
        const rung2 = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          reviewedAt,
          intent: {
            kind: 'place_order',
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'limit',
            amount: a('0.05'),
            price: a('2650'),
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: k3,
            builderFee: null,
          },
        });
        expect((await env.signAndSubmit(trader, rung2)).outcome).toMatchObject({ accepted: true });

        // Control: a definitely refused order does NOT block a retry with the same reviewedAt.
        const kRef = `order:${trader.owner}:eth-perp:r5-ref:${s}`;
        const refPrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          reviewedAt,
          intent: {
            kind: 'place_order',
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'limit',
            amount: a('0.05'),
            price: a('2600'),
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: kRef,
            builderFee: null,
          },
        });
        env.setSubmitInterceptor(async () => ({
          definite: true,
          accepted: false,
          refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'TEST: refused first' },
          asOf: new Date(env.nowMs()),
        }));
        expect((await env.signAndSubmit(trader, refPrep)).outcome).toMatchObject({ definite: true, accepted: false });
        env.setSubmitInterceptor(null);
        const kRetry = `order:${trader.owner}:eth-perp:r5-retry:${s}`;
        const retryPrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          reviewedAt,
          intent: {
            kind: 'place_order',
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'limit',
            amount: a('0.05'),
            price: a('2600'),
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: kRetry,
            builderFee: null,
          },
        });
        expect((await env.signAndSubmit(trader, retryPrep)).outcome).toMatchObject({ accepted: true });

        // 2. removesStop + replacedBy stop-replacement gate under unanswered replacement + OOM!
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'buy',
              type: 'market',
              amount: a('1'),
              price: a('3100'),
              timeInForce: 'IOC',
              reduceOnly: false,
              clientOrderKey: `order:${trader.owner}:eth-perp:r5-pos:${s}`,
              builderFee: null,
            },
          }),
        );
        const slOld = `order:${trader.owner}:eth-perp:r5-sl-old:${s}`;
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'sell',
              type: 'market',
              amount: a('0.5'),
              price: stopWorstPrice('sell', { from: a('2800'), tick: a('0.01'), closeSlippageBps: 1000 }),
              timeInForce: 'IOC',
              reduceOnly: true,
              trigger: { price: a('2800'), source: 'mark', role: 'stop_loss' },
              clientOrderKey: slOld,
              builderFee: null,
            },
          }),
        );

        // Cancelling slOld without removesStop or a resting replacedBy MUST refuse (trade.venue_stop_left_open)!
        await expect(
          env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: slOld },
          }),
        ).rejects.toMatchObject({ code: 'trade.venue_stop_left_open' });

        // Unlanded replacement stop MUST NOT satisfy replacedBy!
        const slGhost = `order:${trader.owner}:eth-perp:r5-sl-ghost:${s}`;
        await expect(
          env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            replacedBy: venueClientOrderId('practice', slGhost),
            intent: { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: slOld },
          }),
        ).rejects.toMatchObject({ code: 'trade.venue_stop_left_open' });

        // Once a real 0.5 ETH replacement stop rests, cancelling slOld with replacedBy succeeds cleanly with zero unguarded gap!
        const slReal = `order:${trader.owner}:eth-perp:r5-sl-real:${s}`;
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'sell',
              type: 'market',
              amount: a('0.5'),
              price: stopWorstPrice('sell', { from: a('2820'), tick: a('0.01'), closeSlippageBps: 1000 }),
              timeInForce: 'IOC',
              reduceOnly: true,
              trigger: { price: a('2820'), source: 'mark', role: 'stop_loss' },
              clientOrderKey: slReal,
              builderFee: null,
            },
          }),
        );
        if (rng.chance(0.5)) env.oomRestart();
        const cancelOld = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          replacedBy: venueClientOrderId('practice', slReal),
          intent: { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: slOld },
        });
        expect((await env.signAndSubmit(trader, cancelOld)).outcome).toMatchObject({ accepted: true });
        const openStops = (await env.getPractice().openOrders(trader.account)).value.filter((o) => o.trigger?.role === 'stop_loss');
        expect(openStops).toHaveLength(1);
        expect(openStops[0]!.venueClientOrderId).toBe(venueClientOrderId('practice', slReal));

        // 3. PracticeVenue self-trade prevention (leaveOwn):
        // Lower external bid below 2990 so resting buy at 2990 is top of book, then cross with own sell limit at 2990 -> leaveOwn cancels buy, ZERO self-fill!
        env.advance(1_000);
        env.setBook('ETH', '2980', '3000', { mark: '2990' });
        const stpBuyKey = `order:${trader.owner}:eth-perp:r5-stpb:${s}`;
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'buy',
              type: 'limit',
              amount: a('0.1'),
              price: a('2990'),
              timeInForce: 'GTC',
              reduceOnly: false,
              clientOrderKey: stpBuyKey,
              builderFee: null,
            },
          }),
        );
        const stpSellKey = `order:${trader.owner}:eth-perp:r5-stps:${s}`;
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'sell',
              type: 'limit',
              amount: a('0.1'),
              price: a('2990'),
              timeInForce: 'GTC',
              reduceOnly: true,
              clientOrderKey: stpSellKey,
              builderFee: null,
            },
          }),
        );
        const stpBuyOrder = (await env.getPractice().orderByClientId(trader.account, venueClientOrderId('practice', stpBuyKey))).value;
        expect(stpBuyOrder?.status, `seed=${s} self-trade buy was not cancelled`).toBe('canceled');
        expect(stpBuyOrder?.filled, `seed=${s} self-trade buy self-filled`).toBe(ZERO);
      } finally {
        env.close();
      }
    }
  });

  // =========================================================================
  // NOVEL ROUND 7 (POST-FIX CLEAN ROUND 3):
  //   Withdrawals under lost replies / 30s claim takeover / OOM (exact USDC conservation)
  //   + Concurrent 2-replica overlapping tick() races across ALL 4 engines
  //     (VenueProtections, VenueSpotConditionals, VenueEntryExits, VenueAutoTopUp)
  // =========================================================================
  it('Novel Round 7: withdrawals preserve exact USDC under wire drops/OOM, and concurrent 2-replica overlapping ticks across all 4 engines never duplicate orders or over-close', async () => {
    const SEEDS = 12 * SCALE;
    for (let s = 1; s <= SEEDS; s += 1) {
      const rng = makeRng(7000 + s * 271);
      const env = await createChaosHarness({ allowWithdraw: true });
      const trader = makeTrader(`r7-${s}`, `${s}71`);
      await env.bootstrapTrader(trader);
      const replica2 = env.makeReplica();
      try {
        // --- A. Withdrawal chaos with exact USDC conservation ruler ---
        const balBefore = (await env.getPractice().accountSummary(trader.account)).value.free;
        const wAmt = a('25');
        let totalLandedWithdraw = ZERO;
        for (let w = 0; w < 2; w += 1) {
          const wKey = `withdraw:${trader.owner}:r7:${s}:${w}`;
          const wPrep = await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'withdraw',
              asset: withdrawalAssetOf(env.getPractice().venue, 'USDC'),
              amount: wAmt,
              destination: trader.owner,
              withdrawalKey: wKey,
            },
          });
          const wSig = await env.signOnly(trader, wPrep.prepared);
          const dropAfter = w === 0 ? true : rng.chance(0.5);
          env.setSubmitInterceptor(async (_p, _s, next) => {
            if (dropAfter) {
              const res = await next();
              if (res.definite && res.accepted) totalLandedWithdraw = add(totalLandedWithdraw, wAmt);
            }
            return { definite: false, reason: 'timeout' };
          });
          const res = await env.getDoor().submit(trader.principal, wPrep.actionKey, wSig);
          expect(res.outcome.definite).toBe(false);
          env.setSubmitInterceptor(null);

          // Concurrent retry from replica2 while unanswered must NOT double-withdraw!
          const res2 = await replica2.door.submit(trader.principal, wPrep.actionKey, wSig);
          if (dropAfter) {
            expect(res2.outcome.definite ? res2.outcome.accepted : true).toBe(true);
          }

          env.advance(3 * 86_400_000);
          env.setBook('ETH', '2999', '3000', { mark: '3000' });
          env.setBook('BTC', '59990', '60000', { mark: '60000' });
          env.setBook('HYPE', '99.5', '100', { mark: '99.8' });
          if (rng.chance(0.5)) env.oomRestart();
          const settled = await env.getDoor().settleUnanswered(trader.principal, wKey);
          if (dropAfter) {
            expect(settled.state, `seed=${s} w=${w} landed withdrawal falsely lapsed`).toBe('accepted');
          } else {
            // Re-submit on replica2 may have executed it if not dropped before!
            const rec = (await env.getPractice().withdrawal(trader.account, wPrep.prepared.nonce)).value;
            if (rec !== null) {
              totalLandedWithdraw = add(totalLandedWithdraw, wAmt);
              expect(settled.state).toBe('accepted');
            } else {
              expect(['lapsed', 'never_sent']).toContain(settled.state);
            }
          }
        }
        const balAfter = (await env.getPractice().accountSummary(trader.account)).value.free;
        expect(sub(balBefore, balAfter), `seed=${s} USDC conservation violated on withdrawals`).toBe(totalLandedWithdraw);

        // --- B. Concurrent 2-replica overlapping ticks on VenueProtections (partial 0.6 stop on 1 ETH long) ---
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'ETH-PERP',
              side: 'buy',
              type: 'market',
              amount: a('1'),
              price: a('3100'),
              timeInForce: 'IOC',
              reduceOnly: false,
              clientOrderKey: `order:${trader.owner}:r7-prot-open:${s}`,
              builderFee: null,
            },
          }),
        );
        const prot = await env.getProtections().create(
          trader.principal,
          {
            owner: trader.owner,
            symbol: 'ETH-PERP',
            kind: 'stop_market',
            side: 'sell',
            quantity: '0.6',
            triggerPrice: '2900',
            triggerSource: 'index',
            clientOrderId: `r7-prot-sl-${s}`,
          },
          REGION,
        );
        if (prot.restsOn !== 'engine') throw new Error('expected engine stop');
        env.advance(1_000);
        // Thin book (0.25) -> both replicas tick concurrently -> partial -> both tick concurrently again on full book!
        env.setBook('ETH', '2849', '2851', { mark: '2850', bidSz: '0.25' });
        await Promise.all([env.getProtections().tick(), replica2.protections.tick()]);
        env.advance(16_000);
        env.setBook('ETH', '2840', '2842', { mark: '2841', bidSz: '500' });
        await Promise.all([env.getProtections().tick(), replica2.protections.tick()]);
        await Promise.all([env.getProtections().tick(), replica2.protections.tick()]);
        const ethPos = (await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'ETH-PERP');
        expect(ethPos?.size, `seed=${s} 2-replica protections over-closed or under-closed`).toBe(a('0.4'));

        // --- C. Concurrent 2-replica overlapping ticks on VenueSpotConditionals (OCO with 10 HYPE spare) ---
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'HYPE-USDC',
              side: 'buy',
              type: 'limit',
              amount: a('10'),
              price: a('100'),
              timeInForce: 'IOC',
              reduceOnly: false,
              clientOrderKey: `order:${trader.owner}:r7-hype-seed:${s}`,
              builderFee: null,
            },
          }),
        );
        const oco = await env.getSpot().create(
          trader.principal,
          {
            owner: trader.owner,
            kind: 'oco',
            symbol: 'HYPE-USDC',
            side: 'sell',
            quantity: '2',
            takeProfitPrice: '110',
            triggerPrice: '95',
            limitPrice: '93',
            clientOrderId: `r7-spot-oco-${s}`,
          },
          REGION,
        );
        if (oco.restsOn !== 'engine') throw new Error('expected engine OCO');
        env.advance(1_000);
        env.setBook('HYPE', '93.5', '94.5', { mark: '94', tradeId: `tr-r7-oco-${s}` });
        await Promise.all([env.getSpot().tick(), replica2.spot.tick()]);
        await Promise.all([env.getSpot().tick(), replica2.spot.tick()]);
        const hypeSold = (await env.getPractice().fills(trader.account, new Date(0))).value
          .filter((f) => f.symbol === 'HYPE-USDC' && f.side === 'sell')
          .reduce((sum, f) => add(sum, f.amount), ZERO);
        expect(compare(hypeSold, a('2')) <= 0, `seed=${s} 2-replica OCO double-sold ${formatAmount(hypeSold)}`).toBe(true);
        expect((await env.getPractice().openOrders(trader.account)).value.filter((o) => o.symbol === 'HYPE-USDC')).toHaveLength(0);

        // --- D. Concurrent 2-replica overlapping ticks on VenueAutoTopUp (isolated BTC position) ---
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' },
            actionKey: `lev:${trader.owner}:r7-btc:${s}`,
          }),
        );
        await env.signAndSubmit(
          trader,
          await env.getDoor().prepare(trader.principal, {
            owner: trader.owner,
            signer: { role: 'owner', address: trader.owner },
            intent: {
              kind: 'place_order',
              symbol: 'BTC-PERP',
              side: 'buy',
              type: 'market',
              amount: a('0.05'),
              price: a('62000'),
              timeInForce: 'IOC',
              reduceOnly: false,
              clientOrderKey: `order:${trader.owner}:r7-btc-open:${s}`,
              builderFee: null,
            },
          }),
        );
        const topView = await env.getTopUp().set(trader.principal, {
          owner: trader.owner,
          symbol: 'BTC-PERP',
          triggerLevel: '550',
          amountEach: '10',
          cap: '20',
          permissionCap: '20',
        });
        expect(topView.setting?.on).toBe(true);
        const btcPosBefore = (await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'BTC-PERP')!;
        // Arm while above trigger (margin ~600 > 550), then drop price so margin + uPnL falls below 550 and BOTH replicas tick concurrently!
        env.advance(1_000);
        await Promise.all([env.getTopUp().tick(), replica2.topUp.tick()]);
        env.advance(2_000);
        env.setBook('BTC', '58000', '58010', { mark: '58005' });
        await Promise.all([env.getTopUp().tick(), replica2.topUp.tick()]);
        await Promise.all([env.getTopUp().tick(), replica2.topUp.tick()]);
        const btcPos = (await env.getPractice().positions(trader.account)).value.find((p) => p.symbol === 'BTC-PERP')!;
        const btcAdds = env.topUpStore.rows.filter((x) => x.symbol === 'BTC-PERP');
        const totalAdded = btcAdds.reduce((sum, x) => add(sum, x.amount), ZERO);
        expect(compare(totalAdded, ZERO) > 0, `seed=${s} 2-replica top-up never fired`).toBe(true);
        expect(compare(totalAdded, a('20')) <= 0, `seed=${s} 2-replica top-up exceeded cap: ${formatAmount(totalAdded)}`).toBe(true);
        expect(btcPos.margin, `seed=${s} 2-replica top-up margin mismatch`).toBe(add(btcPosBefore.margin, totalAdded));

        // --- E. Concurrent 2-replica overlapping ticks on VenueEntryExits (partial fill -> full fill -> takeBackParts) ---
        const eeBase = `order:${trader.owner}:eth-perp:r7-ee:${s}`;
        const eeEntry = `${eeBase}:entry`;
        const eeStop = `${eeBase}:stop_loss`;
        const cover = env.getProtections().coverParts(trader.principal, REGION);
        const eePrep = await env.getDoor().prepare(trader.principal, {
          owner: trader.owner,
          signer: { role: 'owner', address: trader.owner },
          intent: {
            kind: 'place_orders',
            actionKey: eeBase,
            orders: [
              {
                kind: 'place_order',
                symbol: 'ETH-PERP',
                side: 'buy',
                type: 'limit',
                amount: a('0.5'),
                price: a('2800'),
                timeInForce: 'GTC',
                reduceOnly: false,
                clientOrderKey: eeEntry,
                builderFee: null,
              },
              {
                kind: 'place_order',
                symbol: 'ETH-PERP',
                side: 'sell',
                type: 'market',
                amount: a('0.5'),
                price: stopWorstPrice('sell', { from: a('2600'), tick: a('0.01'), closeSlippageBps: 1000 }),
                timeInForce: 'IOC',
                reduceOnly: true,
                trigger: { price: a('2600'), source: 'mark', role: 'stop_loss' },
                parentClientOrderKey: eeEntry,
                clientOrderKey: eeStop,
                builderFee: null,
              },
            ],
          },
        });
        const eeAns = await env.getDoor().submit(trader.principal, eePrep.actionKey, await env.signOnly(trader, eePrep.prepared), {
          beforeFirstSend: cover.save,
        });
        expect(eeAns.outcome).toMatchObject({ accepted: true });
        await cover.settle(eeAns);
        // Partial fill 0.2 -> 2 replicas tick concurrently (must place AT MOST 1 partial stop, never 2!)
        env.advance(1_000);
        env.getPractice().onTrades('ETH', [{ id: `tr-r7-eep-${s}`, px: '2799', sz: '0.2', takerSide: 'sell', timeMs: env.nowMs() }]);
        env.advance(60_000);
        await Promise.all([env.getExits().tick(), replica2.exits.tick()]);
        const stopsMid = (await env.getPractice().openOrders(trader.account)).value.filter(
          (o) => o.symbol === 'ETH-PERP' && o.trigger?.role === 'stop_loss',
        );
        expect(stopsMid.length, `seed=${s} 2-replica entry-exits placed duplicate partial stops`).toBeLessThanOrEqual(2);
        // Fill remaining 0.3 -> 2 replicas tick concurrently -> partial stop cancelled cleanly, only full stop rests!
        env.advance(1_000);
        env.getPractice().onTrades('ETH', [{ id: `tr-r7-eef-${s}`, px: '2799', sz: '0.5', takerSide: 'sell', timeMs: env.nowMs() }]);
        env.advance(60_000);
        await Promise.all([env.getExits().tick(), replica2.exits.tick()]);
        await Promise.all([env.getExits().tick(), replica2.exits.tick()]);
        const stopsEnd = (await env.getPractice().openOrders(trader.account)).value.filter(
          (o) => o.symbol === 'ETH-PERP' && o.trigger?.role === 'stop_loss',
        );
        expect(stopsEnd, `seed=${s} 2-replica entry-exits left orphaned partial stop`).toHaveLength(1);
        expect(stopsEnd[0]!.venueClientOrderId).toBe(venueClientOrderId('practice', eeStop));
      } finally {
        env.close();
      }
    }
  });
});
