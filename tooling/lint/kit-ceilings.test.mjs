// tooling-tests: alone. It runs `git fetch` into the checkout's own .git (FETCH_HEAD, objects/maintenance.lock).
// The kit-look rules on planted room files, the ceilings' judge on planted counts, and the tree against its committed
// ceilings and main's copy of them (intafaced issue 9326).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mainRef } from '../ci/lint-ratchet.mjs';
import { judgedCopy } from '../ci/exact-revert.mjs';
import { CEILINGS, ROOT, countTree, describe, forkPoint, judge, readCeilings, renamesSince } from './kit-ceilings.mjs';

const skip = !existsSync(join(ROOT, 'node_modules', '.bin', 'oxlint')) && 'no node_modules';

test(`the tree holds ${CEILINGS}: no count over its ceiling, none raised over main's`, { skip }, () => {
  const ref = mainRef();
  assert.ok(ref, "cannot fetch main: main's ceilings are what a change's are judged against");
  // A revert of X by main-bisect may restore X^'s ceilings, never more (exact-revert.mjs judgedCopy).
  const read = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
  const base = judgedCopy(CEILINGS, { env: process.env, main: ref, fork: forkPoint(ref), read });
  const problems = judge(countTree(), readCeilings(), base, renamesSince(ref));
  assert.deepEqual(problems.map(describe), []);
});
