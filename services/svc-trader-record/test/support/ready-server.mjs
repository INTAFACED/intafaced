/**
 * The real server, begun in two steps so that a test need not wait for the first. It loads what the server is made of, which does nothing by
 * itself, and waits. A line with the settings then lets `dist/index.js` run from its first line, as `node dist/index.js` does. Whoever began
 * it is gone: so is this.
 */
import { readFileSync } from 'node:fs';
import { createRequire, enableCompileCache, flushCompileCache } from 'node:module';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

/**
 * Between two rounds the server rests for so long. It does here too, but every further line ends one rest at once: a test that has nothing to
 * do but wait for a record need not sit it out. A rest that is always short would let many more rounds meet what the tests do meanwhile.
 */
const REST_MS = 250;
const later = globalThis.setTimeout;
let endRest = () => undefined;
let isNextOver = false;
globalThis.setTimeout = Object.assign((what, ms, ...more) => {
  if (ms !== REST_MS) return later(what, ms, ...more);
  const timer = later(
    () => {
      endRest = () => (isNextOver = true);
      what(...more);
    },
    isNextOver ? 0 : ms,
  );
  isNextOver = false;
  endRest = () => {
    clearTimeout(timer);
    // In the middle of a round it is the next rest that ends.
    endRest = () => (isNextOver = true);
    what(...more);
  };
  return timer;
}, later);

let told = false;
const settings = new Promise((resolve) => {
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    if (told) return void endRest();
    told = true;
    resolve(JSON.parse(line));
  });
  process.stdin.once('end', () => process.exit(0));
});
// What Node has made of the code is kept for the next server, which loads while a test works and should take little from it. Node would write it
// down when a process ends, and these are killed.
enableCompileCache();
// In the folder it was started in, which can be another checkout of this service.
const server = pathToFileURL(`${process.cwd()}/dist/index.js`);
for (const [, from] of readFileSync(server, 'utf8').matchAll(/^import .* from '(.+)';$/gm))
  await import(from.startsWith('.') ? new URL(from, server).href : pathToFileURL(createRequire(server).resolve(from)).href);
// Fastify loads half of itself only when the first one is made, and Node its `fetch` when it is first used. This one serves nobody, and this
// address leads nowhere.
createRequire(server)('fastify')({ logger: { level: 'silent' } });
await (await fetch('data:application/json,{}')).json();
flushCompileCache();
Object.assign(process.env, await settings);
await import(server.href);
