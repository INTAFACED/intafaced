import { JetStreamEventBus } from '@intafaced/events';
import { endsPlainly } from '@intafaced/feature-kit';
import { DRAWN } from '@intafaced/follow-contract/drawn';
import { parseAmount } from '@intafaced/ledger-client/money';
import { buildApp } from './app.js';
import { readSettings } from './env.js';
import { Besides } from './beside.js';
import { DrawnReader } from './drawn-reader.js';
import { Follows } from './follows.js';
import { Looks } from './looks.js';
import { Source } from './source.js';
import { openDatabase, Store } from './store.js';
import { Teller } from './tell.js';

endsPlainly();
const { env, signedIn } = readSettings();
const sql = openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
const store = new Store(sql);
const { FOLLOW_SOURCE_URL: source, FOLLOW_APP_FEE_BPS: fee } = env;
let bus: Promise<JetStreamEventBus> | null = null;
/** Reached only when there is something to tell, so that a look never waits for it. One that failed is tried anew. */
const events = (): Promise<JetStreamEventBus> =>
  (bus ??= JetStreamEventBus.connect({
    servers: env.NATS_URL,
    producer: env.SERVICE_NAME,
    streamPrefix: env.NATS_STREAM_PREFIX,
    ownedStreams: ['follow'],
  }).catch((error: unknown) => {
    bus = null;
    throw error;
  }));
const teller = new Teller({ store, bus: events, warn: (what) => app.log.warn(what) });
const looks =
  source === undefined || fee === undefined
    ? null
    : new Looks({
        store,
        source: new Source(source.replace(/\/+$/, '')),
        appFeeBps: parseAmount(fee),
        warn: (what) => app.log.warn(what),
        over: () => teller.wake(),
      });
const follows =
  looks === null || source === undefined || fee === undefined
    ? null
    : new Follows({
        sql,
        source: new Source(source.replace(/\/+$/, '')),
        appFeeBps: parseAmount(fee),
        warn: (what) => app.log.warn(what),
      });
const besides =
  source === undefined || fee === undefined
    ? null
    : new Besides({
        store,
        source: new Source(source.replace(/\/+$/, '')),
        appFeeBps: parseAmount(fee),
        warn: (what) => app.log.warn(what),
      });
const app = buildApp({
  store,
  looks,
  follows,
  besides,
  unset: fee === undefined ? 'follow.app_fee_unset' : source === undefined ? 'follow.source_unset' : null,
  signedIn,
  perHour: env.FOLLOW_LOOKS_PER_HOUR,
  drawn: env.FOLLOW_READS_DRAWN === 'on' ? DRAWN : [],
  logLevel: env.LOG_LEVEL,
  isUp: () =>
    sql`SELECT 1`.then(
      () => true,
      () => false,
    ),
});

const forgetOld = () =>
  void store.forgetOld(env.FOLLOW_KEEP_DAYS).catch(() => app.log.warn('old looks were not deleted; it is tried again in an hour'));
const cleaner = setInterval(forgetOld, 3_600_000);
await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
forgetOld();
// Whatever waited when the service stopped goes on.
looks?.wake();
const drawnReader =
  looks && env.FOLLOW_READS_DRAWN === 'on' ? new DrawnReader({ store, looks, drawn: DRAWN, warn: (what) => app.log.warn(what) }) : null;
drawnReader?.start();
teller.wake();

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    void (async () => {
      clearInterval(cleaner);
      await app.close();
      await drawnReader?.stop();
      await looks?.stop();
      await follows?.stop();
      await besides?.stop();
      await teller.stop();
      await bus?.then((one) => one.close()).catch(() => undefined);
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
