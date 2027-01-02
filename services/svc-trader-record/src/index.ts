import { endsPlainly, logged, messageOf } from '@intafaced/feature-kit';
import Fastify from 'fastify';
import { marketsReader, type App } from './app.js';
import { ticks } from './clock.js';
import { Jobs } from './domain/jobs.js';
import { Pace } from './domain/pace.js';
import { readSettings } from './env.js';
import { EXCHANGE } from './exchange.js';
import { registerApi } from './routes/api.js';
import { registerPages } from './routes/pages.js';
import { armStopPoint } from './stop-point.js';
import { openDatabase } from './store/db.js';
import { storeKnownApps } from './venue/apps.js';
import { VenueClient } from './venue/client.js';
import { DayPrices } from './venue/proofs.js';

endsPlainly();
const { env, signer, door, publicUrl, settings } = readSettings();
armStopPoint(env.TRADER_RECORD_STOP_AT, env.APP_ENV);

const server = Fastify({
  bodyLimit: 16 * 1024,
  // Whoever sends a file this slowly makes room for the next one.
  requestTimeout: 5 * 60_000,
  // Who asks is decided in one place, `callerOf`, and Fastify believes no header.
  trustProxy: false,
  // Which address somebody looks up is their business: the log has the route only.
  logger: { level: env.LOG_LEVEL, serializers: logged },
});
const sql = openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
const venue = new VenueClient(settings, settings.weightPerMinute, settings.venueUrl === EXCHANGE.api);
const app: App = {
  sql,
  venue,
  pace: new Pace(settings.weightPerMinute),
  settings,
  signer,
  publicUrl,
  log: server.log,
  markets: marketsReader(),
  prices: new DayPrices(sql),
};
await storeKnownApps(app.sql);

const jobs = new Jobs(app);
let stopping = false;
let lastTick = -Infinity;
const loop = (async () => {
  while (!stopping) {
    try {
      await jobs.tick();
      lastTick = ticks();
    } catch (err) {
      app.log.warn({ err: messageOf(err).slice(0, 500) }, 'a round failed; the next one tries again');
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
})();

server.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
server.get('/ready', async (_req, reply) => {
  const ready = ticks() - lastTick < 30_000;
  return reply.status(ready ? 200 : 503).send({
    ready,
    signing: signer === null ? 'no key' : signer.test ? 'TEST key' : 'key set',
    ourFee: settings.ourFee === null ? 'not set' : 'set',
    exchangeShare: settings.weightPerMinute ?? 'not set',
  });
});
registerApi(server, { app, jobs, door });
registerPages(server);

await server.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT }, 'svc-trader-record ready');

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    void (async () => {
      stopping = true;
      await server.close();
      await loop;
      await jobs.stop();
      await app.sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
