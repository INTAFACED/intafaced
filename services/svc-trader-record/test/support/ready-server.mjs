/**
 * The real server, begun in two steps so that a test need not wait for the first. It loads what the server is made of, which does nothing by
 * itself, and waits. A line with the settings then lets `dist/index.js` run from its first line, as `node dist/index.js` does. Whoever began
 * it is gone: so is this.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

/**
 * Between two rounds the server rests for so long, and every record waits for the next round. No test is about that rest, so here it is short.
 * Every other wait stays as it is.
 */
const REST_MS = 250;
const SHORT_REST_MS = 20;
const later = globalThis.setTimeout;
globalThis.setTimeout = Object.assign((what, ms, ...more) => later(what, ms === REST_MS ? SHORT_REST_MS : ms, ...more), later);

let told = false;
const settings = new Promise((resolve) => {
  const lines = createInterface({ input: process.stdin });
  lines.once('line', (line) => {
    told = true;
    resolve(JSON.parse(line));
    lines.close();
    process.stdin.destroy();
  });
  process.stdin.once('end', () => told || process.exit(0));
});
// In the folder it was started in, which can be another checkout of this service.
const server = pathToFileURL(`${process.cwd()}/dist/index.js`);
for (const [, from] of readFileSync(server, 'utf8').matchAll(/^import .* from '(.+)';$/gm))
  await import(from.startsWith('.') ? new URL(from, server).href : pathToFileURL(createRequire(server).resolve(from)).href);
// Fastify loads half of itself only when the first one is made, and Node its `fetch` when it is first used. This one serves nobody, and this
// address leads nowhere.
createRequire(server)('fastify')({ logger: { level: 'silent' } });
await (await fetch('data:application/json,{}')).json();
Object.assign(process.env, await settings);
await import(server.href);
