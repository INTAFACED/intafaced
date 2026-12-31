import { readSettings } from './env.js';
import { build } from './server.js';

const settings = readSettings();
const { server, start, close } = await build(settings);
await server.listen({ host: settings.env.HTTP_HOST, port: settings.env.HTTP_PORT });
start();
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void close().then(() => process.exit(0)));
