/**
 * Tests for service-names.mjs: every `svc-*` named in code is a service that exists (#14332).
 * No network. Run: node --test tooling/ci/service-names.test.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { existingNames, goneIn, known, outside, registeredServices, scan } from './service-names.mjs';

/** A scratch git tree holding `files` ({ path: text }), each tracked. */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'service-names-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  return root;
}

const BASE = {
  'services/svc-pay/package.json': '{}',
  'crates/svc-ledger/Cargo.toml': '',
  'packages/config/src/modules.ts':
    "  chain: { id: 'chain', service: 'svc-chain', planes: ['protocol'], phase: '4P', custodial: false },\n",
};

test('#14332: every svc-* this repository names in code is a service that exists', () => {
  const { found, read, names } = scan();
  assert.ok(read > 1000, `read only ${read} files`);
  assert.ok(names.has('svc-ledger') && names.has('svc-pay'), [...names].join(', '));
  assert.deepEqual(
    found.map((f) => `${f.path}:${f.line} ${f.name}`),
    [],
  );
});

test('#14332: a planted gone name fails, at its file and line (svc-fix, removed in #13694)', () => {
  const root = tree({ ...BASE, 'tooling/ci/gates.mjs': "const a = 1;\n'the Java gateway: svc-fix with no tracer';\n" });
  try {
    assert.deepEqual(scan(root).found, [{ path: 'tooling/ci/gates.mjs', line: 2, name: 'svc-fix' }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the same name fails in a service source and a config file, and the run exits 1 naming it', () => {
  const root = tree({
    ...BASE,
    'services/svc-pay/src/a.ts': "const to = 'svc-wallet';\n",
    'docker-compose.yml': '  svc-bridge-old:\n',
  });
  try {
    const run = (() => {
      try {
        execFileSync(process.execPath, [join(import.meta.dirname, 'service-names.mjs')], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
        return { status: 0, err: '' };
      } catch (e) {
        return { status: e.status, err: String(e.stderr) };
      }
    })();
    assert.deepEqual(
      scan(root).found.map((f) => f.name),
      ['svc-bridge-old', 'svc-wallet'],
    );
    assert.equal(run.status, 1);
    assert.match(run.err, /services\/svc-pay\/src\/a\.ts:1 svc-wallet/);
    assert.match(run.err, /docker-compose\.yml:1 svc-bridge-old/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a folder, a registered service, a thing of a service and a placeholder each pass', () => {
  const root = tree(BASE);
  try {
    const names = existingNames(root);
    assert.deepEqual([...names].sort(), ['svc-chain', 'svc-ledger', 'svc-pay']);
    for (const n of [
      'svc-pay',
      'svc-ledger',
      'svc-chain',
      'svc-pay-test-secret-at-least-32',
      'svc-ledger-migrate',
      'svc-x',
      'svc-unknown',
    ]) {
      assert.ok(known(n, names), n);
    }
    for (const n of ['svc-fix', 'svc-payments', 'svc-chainy', 'svc-xy', 'svc-fix-dropcopy']) assert.ok(!known(n, names), n);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the registry is read as written in modules.ts', () => {
  assert.deepEqual(registeredServices("a: { id: 'a', service: 'svc-launch', planes: [] },\nb: { service:'svc-bridge' }"), [
    'svc-launch',
    'svc-bridge',
  ]);
});

test('tests, fixtures, recorded replies and docs are outside; code and config are read', () => {
  for (const p of [
    'services/svc-pay/src/a.test.ts',
    'apps/customer/tests/real-app/J-x-01.pw.mjs',
    'crates/svc-ledger/tests/door.rs',
    'tooling/ci/fixtures/x.json',
    'services/svc-market/src/wire-replay.golden/blank-1.json',
    'docs/roadmap/slices.json',
    'crates/svc-bank/README.md',
  ]) {
    assert.ok(outside(p), p);
  }
  for (const p of ['tooling/ci/gates.mjs', 'packages/auth/src/scopes.ts', 'docker-compose.yml', 'crates/svc-ledger/src/lib.rs']) {
    assert.equal(outside(p), null, p);
  }
});

test('a name inside a longer word is not read as a name', () => {
  assert.deepEqual(goneIn('a.ts', 'mysvc-fix x_svc-fix', new Set()), []);
  assert.deepEqual(
    goneIn('a.ts', 'intafaced-svc-fix', new Set()).map((f) => f.name),
    ['svc-fix'],
  );
});
