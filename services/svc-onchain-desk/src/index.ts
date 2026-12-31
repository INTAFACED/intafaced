import { freezeReader, messageOf, signedInReader, patiently } from '@intafaced/feature-kit';
import Fastify from 'fastify';
import type { Address, Hex } from 'viem';
import type { App } from './app.js';
import { Chain } from './chain/chain.js';
import { CHAIN } from './chain/network.js';
import { askDoubtful, follows, matchTrades, readCursor, scanOnce, timeTrades, writeOffer } from './chain/scanner.js';
import { OrderBook } from './cow/order-book.js';
import { readTerms } from './cow/plan.js';
import { heldFor } from './domain/freeze.js';
import { placeOnce } from './domain/place.js';
import { readSettings } from './env.js';
import { reasonOf } from './errors.js';
import { practiceAt } from './practice.js';
import { Relay, type RelayedPlan } from './relay/relay.js';
import { refusalBody, registerApi } from './routes/api.js';
import { Limits } from './routes/limits.js';
import { armStopPoint } from './stop-point.js';
import { openDatabase } from './store/db.js';

const { env, ...settings } = readSettings();
const signedIn = signedInReader(settings.edge, env.SERVICE_NAME);
armStopPoint(env.ONCHAIN_DESK_STOP_AT, env.APP_ENV);

const server = Fastify({
  bodyLimit: 128 * 1024,
  // CoW's order numbers are 114 characters long.
  routerOptions: { maxParamLength: 128 },
  logger: { level: env.LOG_LEVEL, serializers: { req: (req) => ({ method: req.method, route: req.routeOptions?.url }) } },
});
const chain = new Chain(env.ONCHAIN_DESK_RPC_URL, env.ONCHAIN_DESK_LOG_RANGE);
/** Tries of the first question. A node may be starting itself, or refuse once. */
const FIRST_TRIES = 20;
/** Asks again when no answer came. An answer that says that something is set up wrong ends the server. */
async function answered<T>(ask: () => Promise<T>): Promise<T> {
  for (let left = FIRST_TRIES - 1; ; left--) {
    try {
      return await ask();
    } catch (err) {
      if (left === 0 || messageOf(err).startsWith('onchain_desk.')) throw err;
      server.log.warn({ err: reasonOf(err) }, 'the node did not answer the first questions; they are asked again');
    }
    await new Promise((resolve) => setTimeout(resolve, env.ONCHAIN_DESK_POLL_MS));
  }
}
const { repeat, stops, all: repeatOrders } = await answered(() => chain.checkAtBoot(settings.oldRepeatOrders));
const app: App = {
  sql: openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX),
  chain,
  book: new OrderBook(settings.orderBookUrl),
  freeze: patiently(freezeReader({ ...settings.identity, service: 'svc-onchain-desk', timeoutMs: 2_000 })),
  settings: {
    fee: settings.fee,
    repeat,
    stops,
    repeatOrders,
    maxOffMarketBps: settings.maxOffMarketBps,
    confirmations: env.ONCHAIN_DESK_CONFIRMATIONS,
    retrySeconds: env.ONCHAIN_DESK_RETRY_SECONDS,
    logsAgainMs: 5_000,
    answersWithinMs: 6_000,
    relay: env.ONCHAIN_DESK_RELAY === 'on',
  },
  practice: settings.practice ? await answered(() => practiceAt(settings.orderBookUrl)) : null,
  log: server.log,
};
const startBlock = env.ONCHAIN_DESK_START_BLOCK ?? null;
// Before the first order can be made, so that nothing can happen in front of the point we read from. When it can't be read now, the loop
// below tries again, and until then no repeated or stop order is made.
await scanOnce(app, startBlock).catch((err: unknown) => {
  if (messageOf(err).startsWith('onchain_desk.start_block_unset')) throw err;
  app.log.warn({ err: reasonOf(err) }, 'the first block could not be read yet; it is tried again');
});

const relay = new Relay({
  chain,
  book: app.book,
  log: app.log,
  plans: async (now) => {
    const rows = await app.sql<{ plan: Hex; account: Address; handler: Address; salt: Hex; static_input: Hex }[]>`
      SELECT p.plan, p.account, p.handler, p.salt, p.static_input FROM plans p
      WHERE p.ends_at >= ${now} AND EXISTS (SELECT 1 FROM schedules s WHERE s.account = p.account AND s.plan = p.plan AND s.revoked_block IS NULL)`;
    return rows.flatMap((row): RelayedPlan[] => {
      const params = { handler: row.handler, salt: row.salt, staticInput: row.static_input };
      const terms = readTerms(params, repeatOrders);
      return terms === null ? [] : [{ id: row.plan, account: row.account, params, terms }];
    });
  },
  document: async (hash) =>
    (await app.sql<{ document: string }[]>`SELECT document FROM app_data WHERE hash = ${hash}`)[0]?.document ?? null,
  retrySeconds: env.ONCHAIN_DESK_RETRY_SECONDS,
  follows: (head) => follows(app, head),
  offers: (plan, uid) => writeOffer(app, { account: plan.account, uid, plan: plan.id }),
  held: (plan) => heldFor(app, plan.terms.receiver),
});

const lastOk: Record<string, number> = {};
let stopping = false;
/** Runs one piece of work over and over, never twice at the same time. What fails is logged and tried again. */
async function loop(name: string, work: () => Promise<void>): Promise<void> {
  while (!stopping) {
    try {
      await work();
      lastOk[name] = Date.now();
    } catch (err) {
      app.log.warn({ loop: name, err: reasonOf(err) }, 'a round failed; the next one tries again');
    }
    await new Promise((resolve) => setTimeout(resolve, env.ONCHAIN_DESK_POLL_MS));
  }
}

server.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
server.get('/ready', async (_req, reply) => {
  const cursor = await readCursor(app.sql).catch(() => null);
  const fresh = Date.now() - (lastOk.scan ?? 0) < Math.max(60_000, env.ONCHAIN_DESK_POLL_MS * 10);
  const ready = cursor !== null && fresh;
  return reply.status(ready ? 200 : 503).send({ ready, chainId: CHAIN.id, testnet: true, countedTo: cursor?.number.toString() ?? null });
});
// What went wrong inside is for the log. It may name our node, and its address is often a key.
server.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
  const status = err.statusCode ?? 500;
  if (status < 500) return reply.status(status).send(refusalBody('onchain_desk.input_invalid', 'This request could not be read.'));
  req.log.error({ err: reasonOf(err) }, 'a request failed');
  // Whatever should have changed something may have done so: without a code of ours the front door says that it may have gone through.
  const message = 'Something went wrong on our side. Look at your orders before you try again.';
  return reply.status(500).send(req.method === 'GET' ? refusalBody('onchain_desk.internal', message) : { error: { message } });
});
registerApi(server, {
  app,
  signedIn,
  limits: new Limits(env.ONCHAIN_DESK_REQUESTS_PER_MINUTE, env.ONCHAIN_DESK_REQUESTS_PER_MINUTE_IN_ALL),
  reads: new Limits(env.ONCHAIN_DESK_READS_PER_MINUTE, env.ONCHAIN_DESK_READS_PER_MINUTE_IN_ALL),
});

await server.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
const loops = [
  loop('scan', async () => {
    await scanOnce(app, startBlock);
    await askDoubtful(app);
    await matchTrades(app);
    await timeTrades(app);
  }),
  loop('place', () => placeOnce(app)),
];
if (app.settings.relay) loops.push(loop('relay', () => relay.tick()));
app.log.info(
  { port: env.HTTP_PORT, chainId: CHAIN.id, repeat: repeat?.address ?? null, stops, relay: env.ONCHAIN_DESK_RELAY },
  'svc-onchain-desk ready',
);

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    void (async () => {
      stopping = true;
      await server.close();
      await Promise.all(loops);
      await app.sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
