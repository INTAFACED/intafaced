// One practice exchange on the real market. Says with each of its own minute lines how much processor time it has used.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import inspector from 'node:inspector/promises';
import fs from 'node:fs';
const [port, dir] = process.argv.slice(2);
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (text, ...rest) => {
  if (String(text).includes('practice.minute')) {
    const { user, system } = process.cpuUsage();
    const { messages, subscriptions, away, restarts, coins } = JSON.parse(text);
    process.send?.({ at: Date.now(), cpu: (user + system) / 1000, messages, subscriptions, away, restarts, coins, rss: process.memoryUsage().rss / 1e6 });
    return true;
  }
  return write(text, ...rest);
};
const { serveTestVenue } = await import(pathToFileURL(path.resolve('tooling/scripts/local-test-venue.mjs')).href);
fs.mkdirSync(dir, { recursive: true });
await serveTestVenue({ host: '127.0.0.1', port: Number(port), appEnv: 'dev', betaPosture: undefined, kind: 'practice', practiceFile: path.join(dir, 'practice.sqlite') });
process.on('message', async ({ profile }) => {
  const s = new inspector.Session();
  s.connect();
  await s.post('Profiler.enable');
  await s.post('Profiler.start');
  await new Promise((r) => setTimeout(r, 40_000));
  fs.writeFileSync(profile, JSON.stringify((await s.post('Profiler.stop')).profile));
  process.send({ profiled: profile });
});
