// The hosted beta's update round builds at a builder's CPU weight, not the beta unit's 1000 (#12926): its stack sets the
// switch build-scope.mjs reads, and the stack's build commands, and only those, go through buildCommand. Read from the
// beta's stack settings and the stack's source alone, so it runs (and fails) on the code before the fix too.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { betaPaths, stackEnv } from './beta-host.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SWITCH = 'LOCAL_STACK_BUILD_SCOPE';

test("the beta's stack sets the switch; no other stack does", () => {
  assert.equal(stackEnv(betaPaths('/home/x'), {})[SWITCH], 'low');
  assert.equal(stackEnv(betaPaths('/home/x'), { [SWITCH]: 'other' })[SWITCH], 'low');
});

test("the stack's build commands go through buildCommand, and nothing that serves does", () => {
  const src = fs.readFileSync(path.join(here, '../scripts/local-test-stack.mjs'), 'utf8');
  const body = (name) => src.slice(src.indexOf(`function ${name}(`), src.indexOf('\n}\n', src.indexOf(`function ${name}(`)));
  assert.match(body('ensureRustBinaries'), /spawnSync\(\.\.\.buildCommand\(cargo, \['build'/, 'cargo build');
  assert.match(body('runPnpm'), /spawnSync\(\.\.\.buildCommand\(/, 'every pnpm build (backend, customer, admin, invitation)');
  // runPnpm runs builds only; migrations and services start through runPnpmAsync and spawn, which stay in the unit.
  const labels = [...src.matchAll(/\brunPnpm\((\[[^\]]*\]|\[\.\.\.[^\n]*?\]), '([^']+)'/g)].map((m) => m[2]);
  assert.equal(labels.length, src.match(/\brunPnpm\(/g).length - 1, 'every runPnpm call read (all but its definition)');
  for (const label of labels) assert.match(label, /^build-/, `runPnpm ${label}`);
  assert.equal(src.match(/buildCommand\(/g).length, 2, 'only those two call sites');
});
