import { JetStreamEventBus } from '@intafaced/events';
import { readSettings } from './env.js';
import { build } from './server.js';
import { Teller } from './tell.js';

const settings = readSettings();
const { env } = settings;
const { app, server, watch, close } = await build(settings);
let bus: Promise<JetStreamEventBus> | null = null;
/** Reached only once there is something to tell. A try that failed is made anew. */
const events = (): Promise<JetStreamEventBus> =>
  (bus ??= JetStreamEventBus.connect({
    servers: env.NATS_URL,
    producer: env.SERVICE_NAME,
    streamPrefix: env.NATS_STREAM_PREFIX,
    ownedStreams: ['money'],
  }).catch((err: unknown) => {
    bus = null;
    throw err;
  }));
const teller = new Teller(app, events);
await server.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
watch.start();
teller.start();
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(
    signal,
    () =>
      void teller
        .stop()
        .then(() => bus?.then((one) => one.close()).catch(() => undefined))
        .then(close)
        .then(() => process.exit(0)),
  );
