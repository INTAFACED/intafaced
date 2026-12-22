import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { refusedIssuePath, refusedPass } from './beta-refused.mjs';

test('a version the beta refused is reported once (#11417)', () => {
  const opened = [];
  const deps = { find: () => null, open: (a) => (opened.push(a.title), 900), comment: () => {}, close: () => {} };
  const file = refusedIssuePath(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-refused-')));
  const status = {
    state: 'up',
    sha: 'a'.repeat(40),
    refused: { sha: 'b'.repeat(40), reason: 'the TEST funds check failed', findings: [] },
  };
  refusedPass({ status, file, deps });
  refusedPass({ status, file, deps });
  assert.deepEqual(opened, ['beta: main bbbbbbbbb refused (the TEST funds check failed); the beta stays on aaaaaaaaa']);
});
