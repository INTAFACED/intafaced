import { parseAmount } from '@intafaced/ledger-client/money';
import { buildApp } from './app.js';
import { readSettings } from './env.js';
import { Follows } from './follows.js';
import { Looks } from './looks.js';
import { Source } from './source.js';
import { openDatabase, Store } from './store.js';

const { env, signedIn } = readSettings();
const sql = openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
const store = new Store(sql);
const { FOLLOW_SOURCE_URL: source, FOLLOW_APP_FEE_BPS: fee } = env;
const looks =
  source === undefined || fee === undefined
    ? null
    : new Looks({
        store,
        source: new Source(source.replace(/\/+$/, '')),
        appFeeBps: parseAmount(fee),
        warn: (what) => app.log.warn(what),
      });
const follows =
  looks === null || source === undefined
    ? null
    : new Follows({ sql, source: new Source(source.replace(/\/+$/, '')), warn: (what) => app.log.warn(what) });
const app = buildApp({
  store,
  looks,
  follows,
  unset: fee === undefined ? 'follow.app_fee_unset' : source === undefined ? 'follow.source_unset' : null,
  signedIn,
  perHour: env.FOLLOW_LOOKS_PER_HOUR,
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

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    void (async () => {
      clearInterval(cleaner);
      await app.close();
      await looks?.stop();
      await follows?.stop();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
