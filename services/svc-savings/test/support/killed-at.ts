import { readSettings } from '../../src/env.js';
import { build } from '../../src/server.js';

/** The real service, which ends the way a power cut ends it: at once, the first time it gets to the point named in the command. */
const settings = readSettings();
const { server, watch } = await build(settings, (point) => {
  if (point === process.argv[2]) process.kill(process.pid, 'SIGKILL');
});
await server.listen({ host: settings.env.HTTP_HOST, port: settings.env.HTTP_PORT });
watch.start();
