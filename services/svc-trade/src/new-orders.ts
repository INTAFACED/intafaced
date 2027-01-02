// Whoever runs the host stops new orders with it, also when the public door and the sign-in are down:
//   node services/svc-trade/dist/new-orders.js stop "<why>" | allow | show
import { endsPlainly } from '@intafaced/feature-kit';
import postgres from 'postgres';
import { sslFor } from '@intafaced/db';
import { SqlNewOrdersStop } from './venue/new-orders-stop.js';

endsPlainly();
const [word, ...rest] = process.argv.slice(2);
const reason = rest.join(' ').trim();
const url = process.env.DATABASE_URL;
if (!url || !['stop', 'allow', 'show'].includes(word ?? '') || (word === 'stop' && reason === '')) {
  process.stderr.write('usage: new-orders.js stop "<why>" | allow | show   (DATABASE_URL names the database of svc-trade)\n');
  process.exit(2);
}
const sql = postgres(url, { max: 1, onnotice: () => undefined, ...sslFor(url, process.env.DATABASE_SSL === 'true') });
const stop = new SqlNewOrdersStop(sql);
if (word === 'stop') await stop.stop('host', reason);
if (word === 'allow') await stop.allow('host');
const standing = await stop.standing();
process.stdout.write(
  standing.length === 0
    ? 'New orders are allowed.\n'
    : standing.map((one) => `New orders are stopped since ${one.since.toISOString()} (${one.source}): ${one.reason}\n`).join(''),
);
await sql.end();
