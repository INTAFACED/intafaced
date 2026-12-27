import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const built = mkdtempSync(join(tmpdir(), 'workspace-kit-'));
const KIT = join(built, 'kit.mjs');
afterAll(() => rmSync(built, { recursive: true, force: true }));
/**
 * The real fixture and what it imports, from the sources as they are now, as one file of plain JavaScript. Seven processes start here, and
 * each one took a second to translate and load hundreds of files. The esbuild is the one `tsx` translates with.
 */
beforeAll(async () => {
  const tsx = createRequire(import.meta.url).resolve('tsx/package.json');
  const esbuild = createRequire(tsx)('esbuild') as { build(options: Record<string, unknown>): Promise<unknown> };
  await esbuild.build({
    entryPoints: [fileURLToPath(new URL('./practice.testkit.ts', import.meta.url))],
    outfile: KIT,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: `node${process.versions.node}`,
    // Only venue-sim reads files of its own folder while it loads, and it still finds them there.
    define: { 'import.meta.url': JSON.stringify(import.meta.resolve('@intafaced/venue-sim')) },
    banner: { js: "import { createRequire as requireFrom } from 'node:module'; const require = requireFrom(import.meta.filename);" },
    logLevel: 'error',
  });
});
/** Two worlds of its own and one on a path it was given, then `end`. */
const using = (end: string) => `import(${JSON.stringify(KIT)}).then(({ world }) => {
  world(); world(); world({ path: process.env.GIVEN });
  ${end}
});`;
const READY = `require('node:fs').writeSync(1, 'ready'); setInterval(() => {}, 1000);`;
const inWorker = (end: string, then: string) => `const { Worker } = require('node:worker_threads');
const worker = new Worker(${JSON.stringify(using(end))}, { eval: true });
${then}`;

// Catches: a practice test that is stopped, or whose thread vitest ends, leaving its databases in the temporary directory for good;
// and a cleanup that changes how the process ends, or that takes a directory it didn't make.
it.concurrent.for([
  { how: 'returns', code: using(''), ends: { code: 0, signal: null } },
  { how: 'throws', code: using(`throw new Error('on purpose');`), ends: { code: 1, signal: null } },
  { how: 'gets SIGTERM', code: using(READY), kill: 'SIGTERM', ends: { code: null, signal: 'SIGTERM' } },
  { how: 'gets SIGINT', code: using(READY), kill: 'SIGINT', ends: { code: null, signal: 'SIGINT' } },
  { how: 'gets SIGKILL', code: using(READY), kill: 'SIGKILL', ends: { code: null, signal: 'SIGKILL' } },
  {
    how: 'handles SIGTERM itself',
    code: using(`process.on('SIGTERM', () => process.exit(7)); ${READY}`),
    kill: 'SIGTERM',
    ends: { code: 7, signal: null },
  },
  {
    how: 'is a thread that its parent terminates',
    // The parent lives on until it is told to go: what is gone before that went with the thread.
    code: inWorker(
      `require('node:worker_threads').parentPort.postMessage('made'); setInterval(() => {}, 1000);`,
      `process.once('SIGUSR2', () => worker.terminate()); process.once('SIGTERM', () => process.exit(0)); worker.once('message', () => { ${READY} });`,
    ),
    thread: true,
    kill: 'SIGTERM',
    ends: { code: 0, signal: null },
  },
] as const)('leaves nothing behind when the worker $how', async ({ code, ends, ...stop }, { onTestFinished }) => {
  const place = mkdtempSync(join(tmpdir(), 'workspace-test-'));
  onTestFinished(() => rmSync(place, { recursive: true, force: true }));
  const temp = join(place, 'temp');
  const sibling = join(temp, 'practice-sibling');
  const given = join(temp, 'given');
  for (const dir of [temp, sibling, given]) mkdirSync(dir);
  writeFileSync(join(sibling, 'kept'), 'kept');
  const owned = () => readdirSync(temp).filter((name) => name !== 'practice-sibling' && name !== 'given');

  const child = spawn(process.execPath, ['-e', code], {
    env: { ...process.env, NODE_OPTIONS: '', TMPDIR: temp, GIVEN: join(given, 'accounts.sqlite') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let said = '';
  child.stderr.on('data', (chunk) => (said += chunk));
  const ended = new Promise((done) => child.once('exit', (exit, signal) => done({ code: exit, signal })));
  if ('kill' in stop) {
    await Promise.race([new Promise((ready) => child.stdout.once('data', ready)), ended]);
    expect(owned(), said).not.toEqual([]);
    if ('thread' in stop) {
      child.kill('SIGUSR2');
      await vi.waitFor(() => expect(owned()).toEqual([]), { timeout: 10_000 });
    }
    child.kill(stop.kill);
  }
  expect(await ended, said).toEqual(ends);

  await vi.waitFor(() => expect(owned()).toEqual([]), { timeout: 10_000 });
  expect(readFileSync(join(sibling, 'kept'), 'utf8')).toBe('kept');
  expect(existsSync(join(given, 'accounts.sqlite'))).toBe(true);
});
