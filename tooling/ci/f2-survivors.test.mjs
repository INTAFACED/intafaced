import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSerialSpec, replayTrailers, stepUsesAdmin } from './f2-survivors.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Catches: F2 replay step-scoping misclassifying serial specs as greppable (breaking step order) or missing admin usage in a step body (causing --no-admin to break founder-console replays); types and lint miss both.
test('F2 replay step metadata: serial detection, per-step admin reach on J-home-ia-11, and trailers', () => {
  const home = readFileSync(join(ROOT, 'apps/customer/tests/real-app/J-home-ia-11.pw.mjs'), 'utf8');
  assert.equal(isSerialSpec(home), false);
  assert.equal(isSerialSpec("test.describe.configure({ mode: 'serial' });"), true);
  assert.equal(isSerialSpec("test.describe.serial('s', () => {});"), true);

  assert.equal(stepUsesAdmin(home, 'J-home-ia-11#2', 'J-home-ia-11.pw.mjs'), true);
  assert.equal(stepUsesAdmin(home, 'J-home-ia-11#3', 'J-home-ia-11.pw.mjs'), false);
  assert.equal(stepUsesAdmin(home, 'J-home-ia-11#4', 'J-home-ia-11.pw.mjs'), false);
  assert.equal(stepUsesAdmin(home, 'J-home-ia-11#99', 'J-home-ia-11.pw.mjs'), true);

  const trailers = replayTrailers({ step: 'J-home-ia-11#4', serial: false, admin: false });
  assert.match(trailers, /^F2-Step: J-home-ia-11#4$/m);
  assert.match(trailers, /^F2-Step-Serial: no$/m);
  assert.match(trailers, /^F2-Step-Admin: no$/m);
});
