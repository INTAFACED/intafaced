import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPostgres } from '@intafaced/feature-test-kit';
import { madeUpPeople } from '../test/support/made-up.js';
import { buildService, migrate, startService } from '../test/support/service.js';
import { writeTestKey } from '../test/support/test-key.js';
import { World } from '../test/support/world.js';

export interface Local {
  readonly url: string;
  stop(): Promise<void>;
}

/**
 * The service with a database of its own and a TEST KEY. `live`: on public data of the real exchange, and only with a share of its limit in
 * `TRADER_RECORD_WEIGHT_PER_MINUTE`. Otherwise with a stand-in for the exchange on this computer, and nothing leaves it.
 */
export async function startLocal(live: boolean, port = 4036): Promise<Local> {
  buildService();
  const postgres = await startPostgres('trader-record');
  const undo = [postgres.stop];
  const stop = async (): Promise<void> => {
    for (const step of undo.splice(0).reverse()) await step();
  };
  try {
    const databaseUrl = await postgres.database('trader_record');
    migrate(databaseUrl);
    const env = { APP_ENV: 'dev', TRADER_RECORD_PUBLIC_URL: `http://localhost:${port}`, TRADER_RECORD_RECORDS_PER_HOUR: '100' };
    if (live) {
      const dir = await mkdtemp(join(tmpdir(), 'trader-record-'));
      undo.push(() => rm(dir, { recursive: true, force: true }));
      const key = await writeTestKey(join(dir, 'signing-key.json'));
      const service = await startService(port, { ...env, DATABASE_URL: databaseUrl, TRADER_RECORD_SIGNING_KEY_FILE: key });
      undo.push(service.stop);
      return { url: service.url, stop };
    }
    const world = await World.create(databaseUrl);
    undo.push(() => world.stop());
    // With a small share it is as slow as in earnest.
    const share = process.env.TRADER_RECORD_WEIGHT_PER_MINUTE;
    // Only to show the comparison. INTAFACED hasn't set a fee.
    const fee = { TRADER_RECORD_OUR_PERP_FEE_BPS: '2.5', TRADER_RECORD_OUR_SPOT_FEE_BPS: '10' };
    await world.start({ ...env, ...fee, ...(share === undefined ? {} : { TRADER_RECORD_WEIGHT_PER_MINUTE: share }) }, port);
    for (const { account, rules } of madeUpPeople()) await world.put(account, rules);
    return { url: world.service.url, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

if (process.argv[1]?.endsWith('local.ts')) {
  const live = process.argv.includes('--live');
  const local = await startLocal(live);
  const people = madeUpPeople().map(({ who, account }) => `  ${account.address}  ${who}`);
  console.log(
    [
      '',
      `Open http://localhost:4036 and paste ${live ? 'a public Hyperliquid address' : 'one of these made-up addresses'}.`,
      ...(live ? [] : [...people, 'Nothing leaves this computer: the exchange is a stand-in, and every file says that it is made up.']),
      'Files are signed with a TEST KEY that proves nothing. Ctrl+C stops everything.',
      '',
    ].join('\n'),
  );
  process.once('SIGINT', () => void local.stop().then(() => process.exit(0)));
}
