/**
 * Everything a person needs to try the page: our own Postgres, a venue and the service. Ctrl+C stops all of it.
 *   pnpm local              against the fake venue on this machine
 *   pnpm local --practice   the same as the beta's guests have it: see PARTNER_DESK_PRACTICE in src/env.ts
 *   pnpm local --testnet    against Hyperliquid's testnet; needs PARTNER_DESK_BUILDER_ADDRESS
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addressOf, call, newWallet } from '../test/support/client.js';
import { migrate, startFakeVenue, startPostgres, startService, type Running } from '../test/support/processes.js';

const TESTNET = process.argv.includes('--testnet');
const PRACTICE = process.argv.includes('--practice');
const port = process.env.HTTP_PORT ?? '4030';
const origin = `http://127.0.0.1:${port}`;
const running: Running[] = [];
let builder = process.env.PARTNER_DESK_BUILDER_ADDRESS;
let venueUrl: string | undefined;

if (!TESTNET) {
  const fake = await startFakeVenue(0, PRACTICE ? join(mkdtempSync(join(tmpdir(), 'partner-desk-practice-')), 'exchange') : undefined);
  running.push(fake.process);
  venueUrl = fake.url;
  builder = addressOf(newWallet());
  if (!PRACTICE) {
    await call(venueUrl, 'POST', '/_fake/user', { address: builder, value: '1000' });
    await call(venueUrl, 'POST', '/_fake/set', { everybodyHas: '5000' });
  }
}
if (!builder) throw new Error('PARTNER_DESK_BUILDER_ADDRESS is not set');

const postgres = await startPostgres();
let stopping = false;
async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  for (const p of running.reverse()) await p.kill();
  await postgres.stop();
  process.exit(code);
}
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));

await postgres.createDatabase('partner_desk_local');
await migrate(postgres.url('partner_desk_local'));
const service = startService({
  APP_ENV: TESTNET ? 'dev' : 'test',
  LOG_LEVEL: 'warn',
  HTTP_PORT: port,
  PUBLIC_ORIGIN: origin,
  DATABASE_URL: postgres.url('partner_desk_local'),
  PARTNER_DESK_BUILDER_ADDRESS: builder,
  // TEST values. The real ones are the owner's to set.
  PARTNER_DESK_APP_FEE_TENTHS_BP: '25',
  PARTNER_DESK_LEADER_SHARE_MAX: '60000',
  PARTNER_DESK_EARLY_SHARE: '70000',
  PARTNER_DESK_EARLY_MOST: '8',
  PARTNER_DESK_EARLY_DAYS: '365',
  // On an exchange of our own nobody else asks, so there is room for a crowd, as the beta starts it.
  VENUE_WEIGHT_PER_MINUTE: PRACTICE ? '100000' : '1100',
  // To try the early leader's part: the wallet the page shows, before its first desk.
  PARTNER_DESK_EARLY_LEADERS: process.env.PARTNER_DESK_EARLY_LEADERS ?? '',
  ...(venueUrl ? { HL_API_URL: venueUrl } : {}),
  ...(PRACTICE ? { PARTNER_DESK_PRACTICE: 'on' } : {}),
  PARTNER_DESK_APP_URL: process.env.PARTNER_DESK_APP_URL ?? '',
});
running.push(service);
for (;;) {
  if (
    await call(origin, 'GET', '/health').then(
      () => true,
      () => false,
    )
  )
    break;
  if (service.ended) {
    process.stdout.write(service.output);
    await stop(1);
  }
  await new Promise((r) => setTimeout(r, 100));
}
process.stdout.write(
  `Open ${origin}   (${TESTNET ? 'Hyperliquid testnet' : 'FAKE venue: everybody has 5,000 of practice money'}). Ctrl+C stops everything.\n`,
);
service.child.once('exit', () => {
  process.stdout.write(service.output);
  void stop(1);
});
