import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GuardError, assertLocalTarget, makeContext } from './local-test-gates.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(here, 'local-test-gates.mjs');
const run = (home, args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HOME: home }, encoding: 'utf8' });

const root = resolve(here, '..', '..');
const sourcePaths = {
  '@/*': [join(root, 'apps', 'admin', 'src', '*')],
  'server-only': [join(root, 'apps', 'admin', 'node_modules', 'server-only', 'empty.js')],
};
for (const dir of readdirSync(join(root, 'packages'))) {
  const manifest = join(root, 'packages', dir, 'package.json');
  if (!existsSync(manifest)) continue;
  const { name, exports = {} } = JSON.parse(readFileSync(manifest, 'utf8'));
  for (const [key, to] of Object.entries(exports)) {
    const target = typeof to === 'string' ? to : to?.default;
    if (!target) continue;
    sourcePaths[name + key.slice(1)] = [join(root, 'packages', dir, target.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'))];
  }
}
const sourceDir = mkdtempSync(join(tmpdir(), 'local-test-gates-source-'));
writeFileSync(join(sourceDir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { paths: sourcePaths } }));

const home = mkdtempSync(join(tmpdir(), 'local-test-gates-test-'));
const state = join(home, '.intafaced', 'local-test-stack');
const ports = { edge: 14500, ledger: 14501, identity: 14502, trade: 14504, matching: 14505, customer: 3210 };
const marker = (extra = {}) => JSON.stringify({ kind: 'intafaced-local-test-stack', ports, ...extra });
const refuses = (fn, re) => assert.throws(fn, (e) => e instanceof GuardError && re.test(e.message));
const shellState = process.env.LOCAL_STACK_STATE;
delete process.env.LOCAL_STACK_STATE;
try {
  refuses(() => assertLocalTarget({ home }), /state directory .* not found/);
  mkdirSync(state, { recursive: true });
  refuses(() => assertLocalTarget({ home }), /marker .* not found/);
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'something-else', ports }));
  refuses(() => assertLocalTarget({ home }), /not a local test stack marker/);
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), '{not json');
  refuses(() => assertLocalTarget({ home }), /unreadable/);

  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { edge: 14500 } }));
  refuses(() => assertLocalTarget({ home }), /does not list ports for ledger, identity, trade, matching/);

  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), marker());
  assert.ok(assertLocalTarget({ home }).marker);
  refuses(() => assertLocalTarget({ home, urls: ['http://example.com:14500'] }), /not http:\/\/127\.0\.0\.1/);
  refuses(() => assertLocalTarget({ home, urls: ['http://10.0.0.5:14504'] }), /not http:\/\/127\.0\.0\.1/);
  refuses(() => assertLocalTarget({ home, urls: ['https://127.0.0.1:14504'] }), /not http:\/\/127\.0\.0\.1/);
  refuses(() => assertLocalTarget({ home, urls: ['http://127.0.0.1:9999'] }), /not a port of the local test stack/);

  const empty = mkdtempSync(join(tmpdir(), 'local-test-gates-empty-'));
  await assert.rejects(
    () => makeContext({ home: empty }),
    (e) => e instanceof GuardError,
  );
  rmSync(empty, { recursive: true, force: true });

  const nothing = mkdtempSync(join(tmpdir(), 'local-test-gates-none-'));
  for (const cmd of ['apply', 'operators', 'lifecycle', 'open', 'verify', 'status', ['posting-freeze', 'on'], ['posting-freeze', 'off']]) {
    const r = run(nothing, [cmd].flat());
    assert.equal(r.status, 1, `${cmd}: ${r.stderr}`);
    assert.match(r.stderr, /refusing: state directory .* not found/);
  }
  rmSync(nothing, { recursive: true, force: true });
} finally {
  rmSync(home, { recursive: true, force: true });
  if (shellState !== undefined) process.env.LOCAL_STACK_STATE = shellState;
}
console.log('local-test-gates: guard checks passed');
