import { JetStreamEventBus } from '@intafaced/events';
import { endsPlainly } from '@intafaced/feature-kit';
import { readSettings } from './env.js';
import { build } from './server.js';
import { Teller } from './tell.js';

endsPlainly();
const settings = readSettings();
const { env } = settings;
const { app, server, start, close } = await build(settings);
let bus: Promise<JetStreamEventBus> | null = null;
/** Reached only once there is something to tell. A try that failed is made anew. The stream is svc-money's: until it is there, a notice waits. */
const events = (servers: string) => (): Promise<JetStreamEventBus> =>
  (bus ??= JetStreamEventBus.connect({ servers, producer: env.SERVICE_NAME, streamPrefix: env.NATS_STREAM_PREFIX }).catch(
    (err: unknown) => {
      bus = null;
      throw err;
    },
  ));
const teller = env.NATS_URL === undefined ? null : new Teller(app, events(env.NATS_URL));
await server.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
start();
if (teller) teller.start();
else app.log.warn('NATS_URL is blank, so no seller is told of another wallet and none counts after its day');
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(
    signal,
    () =>
      void Promise.resolve(teller?.stop())
        .then(() => bus?.then((one) => one.close()).catch(() => undefined))
        .then(close)
        .then(() => process.exit(0)),
  );
