// run-all.mjs: every config runs, side by side, each run's lines together in config order, and a red one fails the whole.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { plan } from './run-all.mjs';

const SCRIPT = fileURLToPath(new URL('./run-all.mjs', import.meta.url));

/** run-all.mjs with a stand-in `vitest` on PATH: each config names how long it runs, what it prints and how it exits. */
function runAll(args) {
  const bin = mkdtempSync(join(tmpdir(), 'run-all-'));
  try {
    // `vitest run --config <name>.<ms>.<exit>.config.mjs`: prints a start and an end line around a wait of <ms>.
    writeFileSync(
      join(bin, 'vitest'),
      `#!/usr/bin/env node
const c = process.argv[process.argv.indexOf('--config') + 1];
const [name, ms, exit] = c.split('.');
console.log(name + ' start');
setTimeout(() => { console.log(name + ' end'); console.error(name + ' stderr'); process.exit(Number(exit)); }, Number(ms));
`,
    );
    chmodSync(join(bin, 'vitest'), 0o755);
    const t = Date.now();
    const r = spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
    });
    return { ...r, ms: Date.now() - t };
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

test('plan: one vitest run per config, each with the other arguments', () => {
  assert.deepEqual(plan(['a.config.ts', 'b.config.ts', '--shard=1/7']), [
    ['run', '--config', 'a.config.ts', '--shard=1/7'],
    ['run', '--config', 'b.config.ts', '--shard=1/7'],
  ]);
  assert.throws(() => plan(['--shard=1/7']), /name at least one vitest config/);
});

test('the runs go side by side: two 1.5 s runs end in well under 3 s', () => {
  const r = runAll(['app.1500.0.config.mjs', 'render.1500.0.config.mjs']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.ms < 2700, `took ${r.ms} ms: the runs went one after another`);
});

test("each run's lines stay together, in config order, even when a later run ends first", () => {
  const r = runAll(['app.1200.0.config.mjs', 'render.100.0.config.mjs']);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n').filter((l) => /^(app|render) /.test(l));
  assert.deepEqual(lines, ['app start', 'app end', 'render start', 'render end', 'render stderr']);
});

test('a red run fails the whole, after every run ran, and is named', () => {
  const r = runAll(['app.200.1.config.mjs', 'render.300.0.config.mjs']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /render end/);
  assert.match(r.stderr, /1 of 2 vitest runs failed:\n {2}vitest run --config app\.200\.1\.config\.mjs \(exit 1\)/);
  const late = runAll(['app.100.0.config.mjs', 'render.200.3.config.mjs']);
  assert.equal(late.status, 1);
  assert.match(late.stderr, /render\.200\.3\.config\.mjs \(exit 3\)/);
});
