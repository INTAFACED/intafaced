import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { MemoryLedger, formatAmount, parseAmount, recipes, venueBuilderAccount, venueBuilderFeeReceivable } from '@intafaced/ledger-client';
import {
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type UserVenue,
  type UserVenueAccount,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { partial } from '@intafaced/service-kit/testing';
import { env } from '../env.js';
import { createJobHost } from '../futures/job-host.js';
import { runVenueFeeShares, type VenueFeeShareStore } from '../copy/venue-fee-share.js';
import { collectBuilderFees } from './builder-fee-collect.js';
import { claimReader, wireBuilderFees } from './wire.js';
import { tradeLedgerOver } from '../ledger-client.js';
import type { UserVenueDoor } from '../venue/user-venue-door.js';

/**
 * Collect against the TEST venue's own claim record (J-derivatives-17; launch money model, rule 5): the collect job's
 * reader reads the venue's claims, and each posts `builderFeeReceive` once, keyed on the venue's claim id. TEST amounts.
 */
const a = parseAmount;
const BUILDER = '0x7e57000000000000000000000000000000000b1d';
const USER = '11111111-1111-4111-8111-1111111111c1';

function trader(sim: TestVenueSimulator, name: string) {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST collect-sim ${name}`)));
  const owner = key.address.toLowerCase();
  const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  const run = async (intent: VenueIntent) => {
    const prepared = await sim.prepare(account, { role: 'owner', address: owner }, intent);
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    expect(await sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner })).toMatchObject({ accepted: true });
  };
  return { account, run };
}

const order = (side: 'buy' | 'sell', key: string, fee: PlaceUserOrderIntent['builderFee']): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'BTC-USDC',
  side,
  type: 'limit',
  amount: a('0.01'),
  price: a('60000'),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: key,
  builderFee: fee,
});

describe('collect on the TEST venue claim record', () => {
  it('posts each claim the venue records once, and nothing before the builder claims', async () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 10, 14, 12)), markets: TEST_VENUE_MARKETS });
    const ledger = tradeLedgerOver(new MemoryLedger());
    const buyer = trader(sim, 'buyer');
    const seller = trader(sim, 'seller');
    sim.deposit(buyer.account, 'USDC', a('1000'), 'collect-sim:buyer');
    sim.deposit(seller.account, 'BTC', a('1'), 'collect-sim:seller');
    await seller.run({ kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('10') });
    await buyer.run(order('buy', 'order:buyer:bid', null));
    await seller.run(order('sell', 'order:seller:ask', { builder: BUILDER, feeBps: a('5') }));
    // Earned: what the poster posts from the fill (0.3 USDC: 5 bps of 600).
    await ledger.post(
      recipes.builderFeeEarn({
        venueId: sim.venue.id,
        venueAccount: seller.account.owner,
        fillId: 'sim-fill-1',
        assetId: 'USDC',
        amount: a('0.3'),
        userId: USER,
      }),
    );

    const reader = claimReader(sim);
    expect(reader).not.toBeNull();
    expect(await collectBuilderFees({ reader, builder: BUILDER, ledger })).toMatchObject({ status: 'ran', read: 0, posted: 0 });

    const [claim] = sim.claimBuilderFees(BUILDER);
    const first = await collectBuilderFees({ reader, builder: BUILDER, ledger });
    const again = await collectBuilderFees({ reader, builder: BUILDER, ledger });
    expect(first).toEqual({ status: 'ran', venueId: sim.venue.id, read: 1, posted: 1, notOurs: 0, refused: [] });
    expect(again).toMatchObject({ read: 1, refused: [] });
    expect(ledger.journal().filter((t) => t.reason === 'trade.builder_fee.received')).toHaveLength(1);
    expect(await ledger.getTxByKey(`builder-fee-payout:${sim.venue.id}:${claim!.claimId}`)).not.toBeNull();
    // Our builder account at the venue now holds the claim; the venue owes us nothing more.
    expect(formatAmount((await ledger.balance(venueBuilderAccount(sim.venue.id, 'USDC'))).amount)).toBe('-0.3');
    expect(formatAmount((await ledger.balance(venueBuilderFeeReceivable(sim.venue.id, 'USDC'))).amount)).toBe('0');
  });

  it('a venue whose adapter reads no claim record has no reader, so the job waits and says why', async () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(), markets: TEST_VENUE_MARKETS });
    const noClaims = Object.assign(Object.create(Object.getPrototypeOf(sim)), sim, { builderClaims: undefined });
    expect(claimReader(noClaims)).toBeNull();
    expect(await collectBuilderFees({ reader: null, builder: BUILDER, ledger: tradeLedgerOver(new MemoryLedger()) })).toEqual({
      status: 'waiting',
      reason: 'trade.builder_fee_claim_read_missing',
    });
  });

  it('asks a venue whose builderClaims answers not_offered once across collect and copy fee-share ticks, with no errors (#12448)', async () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(), markets: TEST_VENUE_MARKETS });
    let claimCalls = 0;
    const unsupportedVenue = new Proxy(sim as UserVenue, {
      get(target, key) {
        if (key === 'builderClaims') {
          return async () => {
            claimCalls += 1;
            throw new VenueRefusalError({
              venueId: target.venue.id,
              code: 'not_offered',
              detail: 'TEST venue (testnet) does not offer builderClaims',
            });
          };
        }
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const door = partial<UserVenueDoor>({
      venue: async () => unsupportedVenue,
      connectedVenueId: sim.venue.id,
    });
    const jobErrors: unknown[] = [];
    const loggedErrors: unknown[] = [];
    const ticks = new Map<string, () => Promise<void>>();
    const host = createJobHost({
      setIntervalFn: ((fn: () => Promise<void>) => {
        ticks.set(`t-${ticks.size}`, fn);
        return partial<ReturnType<typeof setInterval>>({});
      }) as typeof setInterval,
      clearIntervalFn: (() => {}) as typeof clearInterval,
      onError: (name, err) => jobErrors.push({ name, err }),
    });
    // Record job names in schedule order by wrapping host.every.
    const byName = new Map<string, () => Promise<void>>();
    const recordingHost = {
      ...host,
      every(name: string, intervalMs: number, tick: () => void | Promise<void>) {
        const before = ticks.size;
        const h = host.every(name, intervalMs, tick);
        const fn = ticks.get(`t-${before}`);
        if (fn) byName.set(name, fn);
        return h;
      },
    };
    const mutableEnv = env as { TRADE_USER_VENUE_BUILDER_ADDRESS: string; TRADE_USER_VENUE_BUILDER_FEE_BPS: string };
    const prevBuilder = mutableEnv.TRADE_USER_VENUE_BUILDER_ADDRESS;
    const prevBps = mutableEnv.TRADE_USER_VENUE_BUILDER_FEE_BPS;
    mutableEnv.TRADE_USER_VENUE_BUILDER_ADDRESS = BUILDER;
    mutableEnv.TRADE_USER_VENUE_BUILDER_FEE_BPS = '0.5';
    try {
      const wiring = wireBuilderFees({
        sql: partial({}),
        ledger: tradeLedgerOver(new MemoryLedger()),
        userVenue: door,
        userVenueDoors: [door],
        log: {
          error: (...args: unknown[]) => loggedErrors.push(args),
          warn: () => {},
        },
      });
      wiring.scheduleJobs(recordingHost);

      const collectTick = byName.get('venue.builder_fee_collect');
      expect(collectTick).toBeDefined();
      // Run collect 3 times: builderClaims must be asked once, not on every tick, and never throw/log an error.
      await collectTick!();
      await collectTick!();
      await collectTick!();
      expect(claimCalls).toBe(1);
      expect(jobErrors).toEqual([]);
      expect(loggedErrors).toEqual([]);

      // Sharing the capability state with copy.venue_fee_shares: asking claims there makes 0 extra calls.
      const shared = 'unsupportedCapabilities' in wiring ? wiring.unsupportedCapabilities : undefined;
      const reader = (claimReader as (v: UserVenue, u?: unknown) => ReturnType<typeof claimReader>)(unsupportedVenue, shared);
      const feeShareRun = await runVenueFeeShares({
        law: { published: true, leaderShareBps: 1000, earningsCapPerFollower: '100', decayRoundTrips: 10, decayShareBps: 500 },
        ledger: tradeLedgerOver(new MemoryLedger()),
        store: partial<VenueFeeShareStore>({
          recorded: async () => new Set(),
          owing: async () => [],
        }),
        copyFills: async () => [],
        claims: reader,
        builder: BUILDER,
      });
      expect(feeShareRun.status).toBe('ran');
      expect(claimCalls).toBe(1);
    } finally {
      mutableEnv.TRADE_USER_VENUE_BUILDER_ADDRESS = prevBuilder;
      mutableEnv.TRADE_USER_VENUE_BUILDER_FEE_BPS = prevBps;
    }
  });
});
