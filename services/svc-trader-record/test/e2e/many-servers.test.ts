import type { TraderRecord } from '@intafaced/trader-record-contract';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { HARD, ManyServers, USUAL } from '../support/many-servers.js';
import { DAY } from '../support/trader.js';
import { World } from '../support/world.js';

/**
 * The venue has many servers, and some are behind. Read from them while the accounts trade on: what is signed is what happened, a record
 * with a hole is never signed, and "the venue was too busy" is not "there is something wrong with this address".
 */
let w: World;
let there: ManyServers;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
});
afterEach(() => there?.close());
afterAll(() => w?.stop());

async function begin(seed: number, traders: number, env: Record<string, string> = {}): Promise<void> {
  there = new ManyServers(seed, traders);
  await there.open();
  there.live();
  await w.service?.kill();
  // Each of these venues has rates of its own.
  await w.sql`TRUNCATE funding_rates, counterparts, bridge_proofs`;
  await w.start({
    TRADER_RECORD_VENUE_URL: there.url,
    TRADER_RECORD_APP_FILES_URL: there.url,
    TRADER_RECORD_EXPLORER_URL: there.url,
    TRADER_RECORD_ARBITRUM_URL: `${there.url}/arbitrum`,
    ...env,
  });
}
const record = async (address: string): Promise<TraderRecord> => w.finished(await w.ask(address));
const problems = (r: TraderRecord): string =>
  JSON.stringify(r.failure ?? { says: r.result!.says, checks: r.result!.checks.filter((c) => c.outcome !== 'passed') });

/** Whether it is signed. If it is, it has to be what happened. */
async function signed(address: string, r: TraderRecord): Promise<boolean> {
  const file = await w.askFile(r.id, 'csv');
  if (r.result?.signable !== true) {
    expect(file.status).toBe(409);
    return false;
  }
  expect((await w.verify(file.bytes)).genuine).toBe(true);
  expect(there.differs(address, r.result, await w.events(r.id)), address).toEqual([]);
  return true;
}

describe.each([
  ['an ordinary day', USUAL, [1, 2]],
  ['a hard day', HARD, [3, 4, 5]],
] as const)('%s', (_, mix, seeds) => {
  it.each(seeds)('seed %i: read while they trade', async (seed) => {
    await begin(seed, 6);
    there.goOn(mix);
    const during = await Promise.all(there.traders.map(record));
    let [right, busy] = [0, 0];
    for (const [i, r] of during.entries()) {
      if (await signed(there.traders[i]!, r)) right++;
      else {
        // Nothing is wrong with these accounts, so nobody may be told so.
        expect(['trader_record.venue_unsettled', 'trader_record.venue_unavailable'], problems(r)).toContain(r.failure?.code);
        expect(r.failure!.says).toMatch(/That says nothing about this address|Neither says anything bad about it/);
        busy++;
      }
    }
    process.stderr.write(`seed ${seed}: ${right} signed and right, ${busy} to ask again later\n`);
    if (process.env.SHOW)
      process.stderr.write(`${w.told()}
`);
    // Once the servers agree everybody gets a file, also on top of what was read before.
    there.stand();
    for (const address of there.traders) {
      const r = await record(address);
      expect(await signed(address, r), problems(r)).toBe(true);
    }
  });
});

describe('a hole that stays', () => {
  it.each([
    ['a trade', 'userFillsByTime', 11],
    ['a payment of funding', 'userFunding', 12],
    ['a transfer', 'userNonFundingLedgerUpdates', 13],
  ] as const)('%s is on no list: never signed, on a hard day and after it', async (_what, type, seed) => {
    await begin(seed, 3);
    // One row of each account, somewhere in its days.
    const gone = new Set<string>();
    for (const [i, who] of there.traders.entries()) {
      const { fills, funding, ledger } = there.venue.world.known(who)!;
      const list = { userFillsByTime: fills, userFunding: funding, userNonFundingLedgerUpdates: ledger }[type];
      const { row } = list[Math.floor(((i + 1) * list.length) / 4)]!;
      gone.add(JSON.stringify(row));
    }
    there.hides = (asked, row) => asked === type && gone.has(JSON.stringify(row));
    there.goOn(HARD);
    for (const [i, r] of (await Promise.all(there.traders.map(record))).entries())
      expect(await signed(there.traders[i]!, r), problems(r)).toBe(false);
    there.stand();
    for (const address of there.traders) {
      const r = await record(address);
      expect(r.result?.signable, problems(r)).toBe(false);
      expect((await w.askFile(r.id, 'csv')).status).toBe(409);
      // Here it is an answer about the address, and it says where.
      expect(r.result!.completeness).toBe('no_match');
      expect(r.result!.problem?.at).not.toBeNull();
    }
    // The venue finds the row again: what was read before does not stand in the way.
    there.hides = () => false;
    for (const address of there.traders) {
      const r = await record(address);
      expect(await signed(address, r), problems(r)).toBe(true);
    }
  });
});

it('the list of markets comes back empty from a bad moment: nobody is judged by it', async () => {
  await begin(23, 2);
  there.venue.aim({ what: 'allPerpMetas', fault: 'unknown' });
  for (const r of await Promise.all(there.traders.map(record))) expect(await signed(r.address, r), problems(r)).toBe(true);
});

it('turned away for asking too much: it waits as long as it is told, and the record comes out right', async () => {
  await begin(21, 1);
  const [who] = there.traders;
  there.venue.aim({ what: 'webData2', fault: '429' });
  there.venue.limit.retryAfterSeconds = 1;
  const r = await record(who!);
  expect(await signed(who!, r), problems(r)).toBe(true);
});

it('the venue answers nobody: a call with a start date says busy, and nothing is begun', async () => {
  await begin(22, 1);
  there.venue.isDown = true;
  const from = new Date(there.venue.world.now() - 3 * DAY).toISOString();
  const no = await w.call('/v1/records', { address: there.traders[0], from });
  expect(no.body.error, JSON.stringify(no)).toMatchObject({ code: 'trader_record.busy' });
  expect(await w.sql`SELECT 1 FROM records WHERE address = ${there.traders[0]!}`).toHaveLength(0);
});
