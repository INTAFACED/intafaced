import { JetStreamEventBus } from '@intafaced/events';
import { endsPlainly } from '@intafaced/feature-kit';
import { readSettings } from './env.js';
import { Raises } from './raises.js';
import { build } from './server.js';
import { Teller } from './tell.js';

endsPlainly();
const settings = readSettings();
const { env } = settings;
const { app, server, watch, close } = await build(settings);
let bus: Promise<JetStreamEventBus> | null = null;
/** Reached only once there is something to tell. A try that failed is made anew. */
const events = (servers: string) => (): Promise<JetStreamEventBus> =>
  (bus ??= JetStreamEventBus.connect({
    servers,
    producer: env.SERVICE_NAME,
    streamPrefix: env.NATS_STREAM_PREFIX,
    ownedStreams: ['money'],
  }).catch((err: unknown) => {
    bus = null;
    throw err;
  }));
const teller = env.NATS_URL === undefined ? null : new Teller(app, events(env.NATS_URL));
await server.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
watch.start();
const raises = new Raises(app);
raises.start();
if (teller) teller.start();
else app.log.warn('NATS_URL is blank, so nobody is told of their money');
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(
    signal,
    () =>
      void Promise.all([teller?.stop(), raises.stop()])
        .then(() => bus?.then((one) => one.close()).catch(() => undefined))
        .then(close)
        .then(() => process.exit(0)),
  );
