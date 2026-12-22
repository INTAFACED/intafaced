// tooling-tests: alone. It runs `git fetch` into the checkout's own .git (FETCH_HEAD, objects/maintenance.lock).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mainRef } from '../ci/lint-ratchet.mjs';
import { CEILINGS, ROOT, countTree, describe, forkPoint, judge, readCeilings, renamesSince } from './kit-ceilings.mjs';

const skip = !existsSync(join(ROOT, 'node_modules', '.bin', 'oxlint')) && 'no node_modules';

test(`the tree holds ${CEILINGS}: no count over its ceiling, none raised over main's`, { skip }, () => {
  const ref = mainRef();
  assert.ok(ref, "cannot fetch main: main's ceilings are what a change's are judged against");
  const read = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
  const base = read(['ls-tree', forkPoint(ref), CEILINGS]) ? JSON.parse(read(['show', `${forkPoint(ref)}:${CEILINGS}`])) : null;
  const problems = judge(countTree(), readCeilings(), base, renamesSince(ref));
  assert.deepEqual(problems.map(describe), []);
});
