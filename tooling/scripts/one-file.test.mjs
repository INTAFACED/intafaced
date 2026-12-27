// A server in one file has to be the same server: the same answers, the same names, its own state anew at each start.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveEsbuild } from './fast-emit-ts.mjs';
import { HOST_SCRIPT, hostRequest, hostSocketPath } from './local-test-host.mjs';
import { builtFileOf, makeOneFiles, oneFileKey, oneFileOf } from './one-file.mjs';
import { removedAtExit } from './temp-dir.test-util.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOME = 'node_modules/.cache/intafaced-one-file';
const FILES = {
  'package.json': '{"name":"root"}',
  'packages/common/package.json': '{"name":"@intafaced/common","type":"module","exports":"./dist/index.js"}',
  'packages/common/dist/index.js': `let asked = 0;
export const ask = () => (asked += 1);
export class Refusal extends Error { constructor(m) { super(m); this.name = new.target.name; } }`,
  'node_modules/old-style/package.json': '{"name":"old-style","main":"index.js"}',
  'node_modules/old-style/index.js': `const fs = require('fs'), path = require('path');
module.exports = { said: fs.readFileSync(path.join(__dirname, 'said.txt'), 'utf8') };`,
  'node_modules/old-style/said.txt': 'from beside itself',
  'services/svc-one/own.txt': 'one’s own',
};
for (const name of ['one', 'two'])
  Object.assign(FILES, {
    [`services/svc-${name}/package.json`]: `{"name":"@intafaced/svc-${name}","type":"module"}`,
    [`services/svc-${name}/dist/state.js`]: `import { Refusal as Shared } from '@intafaced/common';
let starts = 0;
export const start = () => (starts += 1);
export class Refusal extends Shared { static first = new Refusal('${name}'); }`,
    [`services/svc-${name}/dist/late.js`]: `import { start } from './state.js'; export const again = () => start();`,
    [`services/svc-${name}/dist/index.js`]: `import fs from 'node:fs';
import old from 'old-style';
import { ask, Refusal as Shared } from '@intafaced/common';
import { Refusal, start } from './state.js';
start();
const { again } = await import('./late.js');
const own = new URL('../own.txt', import.meta.url);
console.log(JSON.stringify({ name: '${name}', starts: again(), asked: ask(), old: old.said, own: fs.existsSync(own) && fs.readFileSync(own, 'utf8'),
  names: [Shared.name, Refusal.name, new Refusal('x').name, Refusal.first.name] }));
process.once('SIGTERM', () => process.exit(0));`,
  });

const repo = removedAtExit(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'one-file-'))));
const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};
for (const [file, text] of Object.entries(FILES)) put(file, text);
fs.mkdirSync(path.join(repo, 'node_modules', '@intafaced'));
fs.symlinkSync('../../packages/common', path.join(repo, 'node_modules', '@intafaced', 'common'));

const esbuild = resolveEsbuild(REPO);
const built = ['one', 'two'].map((name) => path.join(repo, 'services', `svc-${name}`, 'dist', 'index.js'));
const sharedFiles = () => fs.readdirSync(path.join(repo, HOME, 'shared')).sort();
const make = async (mark, inUse) => {
  const key = oneFileKey(repo, [mark]);
  assert.equal(await makeOneFiles({ repo, key, built, inUse, esbuild }), true);
  return built.map((file) => oneFileOf(repo, key, file));
};
const run = (file) => JSON.parse(execFileSync(process.execPath, [file], { encoding: 'utf8' }));

test('a server in one file answers as it does from its built files, and is known as the same one', async () => {
  const one = await make('first');
  for (const [i, file] of one.entries()) {
    assert.notEqual(file, built[i]);
    assert.equal(builtFileOf(repo, file), built[i]);
    assert.match(file, /\/services\/svc-(one|two)\//);
    assert.deepEqual(run(file), run(built[i]));
  }
  assert.deepEqual(run(one[0]).names, ['Refusal', 'Refusal', 'Refusal', 'Refusal']);
  assert.equal(oneFileOf(repo, 'another-version', built[0]), built[0], 'a version nobody put together starts from its built files');
});

test('a change in one server leaves the files the others share, and a version in use stays', async () => {
  const [before] = await make('first');
  const had = sharedFiles();
  put('services/svc-two/dist/state.js', FILES['services/svc-two/dist/state.js'].replace('starts += 1', 'starts += 2'));
  const [, two] = await make('second', [before]);
  assert.equal(run(two).starts, 4);
  assert.ok(fs.existsSync(before));
  const now = sharedFiles();
  assert.ok(had.every((name) => now.includes(name)) && now.length < had.length * 2, `${had} then ${now}`);
  await make('third');
  assert.ok(!fs.existsSync(before));
  assert.ok(sharedFiles().length < now.length);
});

test('a server started again in the shared process has its own state anew, and shares what it shared', async () => {
  const entries = await make('third');
  const stateDir = path.join(repo, 'state');
  const host = spawn(process.execPath, [HOST_SCRIPT, stateDir], { env: { PATH: process.env.PATH, HOME: os.homedir() }, stdio: 'ignore' });
  after(() => host.kill('SIGKILL'));
  const sock = hostSocketPath(stateDir);
  const up = () =>
    hostRequest(sock, 'GET', '/health').then(
      ({ status }) => status === 200,
      () => false,
    );
  for (const until = Date.now() + 30_000; !(await up()) && Date.now() < until;) await new Promise((r) => setTimeout(r, 25));
  const started = async (at) => {
    const name = ['one', 'two'][at];
    const { body } = await hostRequest(sock, 'POST', '/start', { name, kind: 'service', entry: entries[at], env: {} });
    assert.equal(body.ok, true, body.error);
    return JSON.parse(
      fs
        .readFileSync(path.join(stateDir, 'logs', `${name}.log`), 'utf8')
        .trim()
        .split('\n')
        .at(-1),
    );
  };
  const seen = [await started(0), await started(1), await started(0)].map(({ starts, asked }) => ({ starts, asked }));
  assert.deepEqual(seen, [
    { starts: 2, asked: 1 },
    { starts: 4, asked: 2 },
    { starts: 2, asked: 3 },
  ]);
});
