import { readSettings } from './env.js';
import { Tests } from './lab/tests.js';
import { History } from './market/history.js';
import { Venue } from './market/venue.js';
import { messageOf } from './refusal.js';
import { buildApp } from './routes/app.js';
import { armStopPoint } from './stop-point.js';
import { openDatabase } from './store/db.js';

const settings = readSettings();
const { env } = settings;
armStopPoint(env.LAB_STOP_AT, env.LAB_STOP_FILE);

const sql = openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
const log = (message: string, detail?: unknown): void => app.log.warn({ detail }, message);
const venue = new Venue(settings.historyUrl);
const history = new History(sql, venue);
const tests = new Tests({ sql, appFee: settings.appFee, perHour: env.LAB_TESTS_PER_HOUR, log });
const app = buildApp({ sql, settings, history, venue, tests });

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });

const look = (): void => void tests.look().catch((error: unknown) => log('looking for tests failed', messageOf(error)));
const lookForTests = setInterval(look, 5_000);
look();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      clearInterval(lookForTests);
      tests.stop();
      await app.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
