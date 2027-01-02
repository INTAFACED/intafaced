import { freezeReader, patiently, stopReader } from '@intafaced/feature-kit';
import { moneyDoor } from '@intafaced/money-contract';
import Fastify from 'fastify';
import type { App, Room } from './app.js';
import { Chain } from './chain/chain.js';
import { CHAIN } from './chain/network.js';
import { Lines } from './chain/line.js';
import { Relayer } from './chain/relayer.js';
import { readCursor } from './chain/cursor.js';
import { readChain, sameContract, searchMissing } from './chain/scanner.js';
import { readSettings } from './env.js';
import { Practice } from './practice.js';
import { readiness } from './readiness.js';
import { dollarAt, makeReady } from './room/network.js';
import { People, whoReader } from './room/people.js';
import { Promises } from './room/promises.js';
import { Stops } from './room/stops.js';
import { registerRoom } from './room/routes.js';
import { registerApi } from './routes/api.js';
import { registerPages } from './routes/pages.js';
import { armStopPoint } from './stop-point.js';
import { openDatabase } from './store/db.js';
import { Webhooks } from './webhooks/deliver.js';

const { env, node, practice, relayer: relayerAccount, contract, settings, room: inApp } = readSettings();
armStopPoint(env.PAYOUT_DESK_STOP_AT, env.APP_ENV);

const server = Fastify({
  bodyLimit: 1024 * 1024,
  logger: {
    level: env.LOG_LEVEL,
    // Codes of approvals and receipts are in the address; a log does not need them.
    serializers: { req: (req) => ({ method: req.method, route: req.routeOptions?.url }) },
  },
});
if (inApp !== null && relayerAccount !== null) await makeReady(node, { dollar: inApp.token, contract, relayer: relayerAccount.address });
const dollar = inApp === null ? undefined : await dollarAt(node, inApp.token);
const chain = new Chain(node, env.PAYOUT_DESK_LOG_RANGE, { contract, dollar });
await chain.checkAtBoot();
const practised = practice ? await Practice.begin(node, relayerAccount?.address, settings.limits.perPayout) : null;

const sql = openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
const service = 'svc-payout-desk';
const room: Room | null = inApp && {
  who: whoReader(inApp.trust, env.SERVICE_NAME),
  people: new People({ identityUrl: inApp.identity, protocolUrl: inApp.protocol, log: server.log }),
  promises: new Promises({
    sql,
    door: moneyDoor({ url: inApp.money, secret: inApp.secret, s2s: inApp.s2s, service }),
    contract,
    log: server.log,
  }),
  freeze: patiently(freezeReader({ url: inApp.identity, secret: inApp.secret, s2s: inApp.s2s, service, timeoutMs: 2_000 })),
  stop: stopReader({ url: inApp.ledger }),
};
const app: App = {
  sql,
  chain,
  lines: new Lines(chain),
  settings,
  practice: practised,
  room,
  log: server.log,
  head: 0n,
  synced: false,
  syncedAt: 0,
  why: null,
  saidAt: 0,
  stopped: null,
  strayHeads: 0,
  strayedSince: 0,
  relayer: relayerAccount === null ? 'off' : 'on',
  relayerShared: false,
  numberTaken: false,
  relayerAddress: relayerAccount?.address,
};
const webhooks = new Webhooks(app);
const stops = inApp === null || dollar === undefined ? null : new Stops({ sql, node, dollar, log: server.log });
const relayer = relayerAccount === null ? null : new Relayer(app, relayerAccount);
// Before the first payout can be approved, so that nothing can happen in front of the point we read from. A desk that has such a point
// opens at once: after a long time away it can take minutes to prove the way to the newest block, and until then `/ready` says no.
const known = await readCursor(app.sql);
if (known === null) await readChain(app);
else sameContract(known, contract);

let stopping = false;
/** Runs one piece of work over and over, never twice at the same time. What fails is logged and tried again. */
function loop(name: string, everyMs: number, work: () => Promise<void>): Promise<void> {
  return (async () => {
    while (!stopping) {
      try {
        await work();
      } catch (err) {
        app.log.warn(
          { loop: name, err: (err instanceof Error ? err.message : String(err)).slice(0, 500) },
          'a round failed; the next one tries again',
        );
      }
      await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
  })();
}

server.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
server.get('/ready', async (_req, reply) => {
  const seen = await readiness(app, Math.max(60_000, env.PAYOUT_DESK_POLL_MS * 10));
  const { cursor, unclear } = seen;
  const why = seen.why ?? (room?.promises.told === false ? 'svc-money has not heard yet what is promised' : null);
  const ready = why === null;
  return reply.status(ready ? 200 : 503).send({
    ready,
    why,
    chainId: CHAIN.id,
    testnet: true,
    countedUpTo: cursor?.counted.toString() ?? null,
    finalUpTo: cursor?.final.number.toString() ?? null,
    stopped: cursor?.stopped ?? null,
    unclear,
    head: app.head.toString(),
    paidAfterSeconds: settings.paidAfterSeconds,
    relayer: app.relayer,
    relayerAccountShared: app.relayerShared || app.numberTaken,
  });
});
// One of the two. Behind the app's front door nobody signs in with a wallet or uses a key, and there is no page.
if (room === null) {
  registerApi(server, app);
  registerPages(server, app, env.PAYOUT_DESK_TEST_WALLET_RPC);
} else registerRoom(server, app, room);

const loops = [
  // One after the other: the relayer only works on a fresh picture, and in a loop of its own it would hardly ever meet one on a slow node.
  loop('scan', env.PAYOUT_DESK_POLL_MS, async () => {
    await readChain(app);
    await relayer?.tick();
  }),
  loop('search', env.PAYOUT_DESK_POLL_MS, () => searchMissing(app)),
  ...(room === null ? [] : [loop('promises', 2_000, () => room.promises.round())]),
  ...(stops === null ? [] : [loop('stops', 1_000, () => stops.round())]),
  loop('webhooks', Math.min(env.PAYOUT_DESK_POLL_MS, 1_000), () => webhooks.tick()),
];
// Usually the first round takes a moment only. After a long time away it does not hold up the pages.
for (let left = 50; left > 0 && app.syncedAt === 0; left--) await new Promise((resolve) => setTimeout(resolve, 100));
await server.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT, chainId: CHAIN.id, relayer: app.relayer }, 'svc-payout-desk ready');

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    void (async () => {
      stopping = true;
      await server.close();
      await Promise.all(loops);
      await Promise.all([webhooks.idle(), relayer?.idle(), practised?.idle()]);
      await app.sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
