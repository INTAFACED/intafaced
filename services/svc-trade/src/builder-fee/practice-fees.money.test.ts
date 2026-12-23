import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { MemoryLedger } from '@intafaced/ledger-client';
import type { UserVenue } from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { env } from '../env.js';
import type { JobHost } from '../futures/job-host.js';
import { tradeLedgerOver } from '../ledger-client.js';
import type { UserVenueDoor } from '../venue/user-venue-door.js';
import { wireBuilderFees } from './wire.js';

const SEED = 'TEST seed';
const ADDRESS = privateKeyToAccount(keccak256(toHex(`intafaced builder key\u0000${SEED}`))).address;
const SETTINGS = {
  TRADE_USER_VENUE_BUILDER_ADDRESS: ADDRESS,
  TRADE_USER_VENUE_BUILDER_FEE_BPS: '0.5',
  TRADE_OWN_FUNDS_FLOAT: '10',
  TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: '1000',
  TRADE_OWN_FUNDS_WALLET: `test:own=${ADDRESS}`,
  TRADE_BUILDER_KEY_SEED: SEED,
};
const settings: Record<string, unknown> = env;
let before: Record<string, unknown>;
beforeEach(() => {
  before = Object.fromEntries(Object.keys(SETTINGS).map((key) => [key, settings[key]]));
  Object.assign(settings, SETTINGS);
});
afterEach(() => {
  Object.assign(settings, before);
});

/** Every fee job once, and whether it went on to ask the exchange or our own tables. Both throw here. */
async function feeJobsAsking(practice?: true): Promise<Record<string, boolean>> {
  let asked = 0;
  const ask = () => {
    asked += 1;
    throw new Error('TEST: asked');
  };
  const venue = new Proxy(
    partial<UserVenue>({ venue: partial<UserVenue['venue']>({ id: 'test-venue', ...(practice ? { practice } : {}) }) }),
    {
      get: (target, key) => (key === 'venue' ? target.venue : key === 'then' ? undefined : ask),
    },
  );
  const door = partial<UserVenueDoor>({ venue: async () => venue, connectedVenueId: 'test-venue' });
  const jobs = new Map<string, () => void | Promise<void>>();
  wireBuilderFees({
    sql: partial<Sql>({}),
    ledger: tradeLedgerOver(new MemoryLedger()),
    userVenue: door,
    userVenueDoors: [door],
    log: { error: () => {}, warn: () => {} },
  }).scheduleJobs(
    partial<JobHost>({
      every: (name, _interval, tick) => {
        jobs.set(name, tick);
        return { name, stop: () => {} };
      },
    }),
  );
  jobs.delete('venue.builder_mode');
  const result: Record<string, boolean> = {};
  for (const [name, tick] of jobs) {
    asked = 0;
    const threw = await Promise.resolve()
      .then(tick)
      .then(
        () => false,
        () => true,
      );
    result[name] = threw || asked > 0;
  }
  return result;
}

// Catches: a fee paid in play money posted, collected or swept as if it were INTAFACED's own.
it('leaves the fees of a practice exchange out of our books, and no other exchange’s', async () => {
  const jobs = ['venue.builder_fees', 'venue.builder_fee_collect', 'venue.own_funds_sweep', 'venue.builder_fee_recon'];
  expect(await feeJobsAsking()).toEqual(Object.fromEntries(jobs.map((name) => [name, true])));
  expect(await feeJobsAsking(true)).toEqual(Object.fromEntries(jobs.map((name) => [name, false])));
});
