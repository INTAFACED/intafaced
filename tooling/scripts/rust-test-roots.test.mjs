import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./rust-test-roots.mjs', import.meta.url));
const run = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });

const MANIFEST = '[package]\nname = "svc-x"\nedition.workspace = true\n\n[lints]\nworkspace = true\n\n[dependencies]\nurl = "2"\n';

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'rust-test-roots-'));
  mkdirSync(join(dir, 'crates', 'svc-x', 'tests', 'support'), { recursive: true });
  mkdirSync(join(dir, 'crates', 'vendor', 'lib', 'tests'), { recursive: true });
  writeFileSync(join(dir, 'crates', 'svc-x', 'Cargo.toml'), MANIFEST);
  writeFileSync(join(dir, 'crates', 'svc-x', 'tests', 'boot.rs'), '');
  writeFileSync(join(dir, 'crates', 'svc-x', 'tests', 'a_pg.rs'), '');
  writeFileSync(join(dir, 'crates', 'svc-x', 'tests', 'support', 'mod.rs'), '');
  mkdirSync(join(dir, 'crates', 'svc-x', 'tests', 'parity'));
  writeFileSync(join(dir, 'crates', 'svc-x', 'tests', 'parity', 'main.rs'), '');
  writeFileSync(join(dir, 'crates', 'vendor', 'lib', 'tests', 'own.rs'), '');
  return dir;
}

test('the repo is current: every crate has its one test root and manifest entry', () => {
  const r = run(process.cwd(), '--check');
  assert.equal(r.status, 0, r.stderr);
});

test('--check fails, naming the file, on a test file added without rewriting the root (the planted fault)', () => {
  const dir = repo();
  try {
    run(dir);
    writeFileSync(join(dir, 'crates', 'svc-x', 'tests', 'planted.rs'), '');
    const r = run(dir, '--check');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /stale: .*crates\/svc-x\/tests\/it\.rs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
