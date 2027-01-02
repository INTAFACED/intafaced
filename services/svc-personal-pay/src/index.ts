import { endsPlainly } from '@intafaced/feature-kit';
import { readSettings } from './env.js';
import { build } from './server.js';

endsPlainly();
const settings = readSettings();
const { server, watch, abroad, passes, close } = await build(settings);
await server.listen({ host: settings.env.HTTP_HOST, port: settings.env.HTTP_PORT });
watch.start();
abroad?.start();
passes?.start();
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void close().then(() => process.exit(0)));
