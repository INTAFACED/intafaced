/**
 * The real server, begun in two steps so that a test need not wait for the first. It loads what the server is made of, which is the same every
 * time and does nothing by itself, and waits. A line with the settings then lets `dist/index.js` run from its first line, as `node
 * dist/index.js` does. Whoever began it is gone: so is this.
 */
import { readFileSync, writeSync } from 'node:fs';
import { createInterface } from 'node:readline';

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
const server = new URL('../../dist/index.js', import.meta.url);
for (const [, from] of readFileSync(server, 'utf8').matchAll(/^import .* from '(.+)';$/gm))
  await import(from.startsWith('.') ? new URL(from, server).href : from);
Object.assign(process.env, await settings);
// Its last step is to listen. If another process has the port, it ends here and this is never said.
await import(server.href);
writeSync(1, 'LISTENING\n');
