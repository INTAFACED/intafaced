import { describe, expect, it } from 'vitest';
import { MemoryLedger } from '@intafaced/ledger-client';
import { VenueRefusalError, type UserVenue } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator } from '@intafaced/venue-sim';
import { partial } from '@intafaced/service-kit/testing';
import { env } from '../env.js';
import { createJobHost } from '../futures/job-host.js';
import { runVenueFeeShares, type VenueFeeShareStore } from '../copy/venue-fee-share.js';
import { claimReader, wireBuilderFees } from './wire.js';
import { tradeLedgerOver } from '../ledger-client.js';
import type { UserVenueDoor } from '../venue/user-venue-door.js';

const BUILDER = '0x7e57000000000000000000000000000000000b1d';

describe('collect on the TEST venue claim record', () => {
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
