import { readSettings } from './env.js';
import { build } from './server.js';

const settings = readSettings();
const { server, watch, abroad, close } = await build(settings);
await server.listen({ host: settings.env.HTTP_HOST, port: settings.env.HTTP_PORT });
watch.start();
abroad?.start();
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void close().then(() => process.exit(0)));
