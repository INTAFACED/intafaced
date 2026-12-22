import { spawnSync } from 'node:child_process';
import { fileSteps, JOURNEY_TEST, journeyOf } from '../ci/journey-seal.mjs';
import { isLaunch } from '../ci/launch-journeys.mjs';

const REAL_APP_TESTS = 'apps/customer/tests/real-app/*.pw.mjs';
// project-state decision PR #5314: a journey that isn't in the launch gets its test when its turn comes, so its steps may
// leave with their test. A launch journey keeps its test, so its money steps hold the beta even when the test is gone.
export function stepsLeft(checkout, sha, journeys) {
  const r = spawnSync('git', ['-C', checkout, 'grep', '-I', '--no-color', '-e', 'test', '-e', '#[0-9]', sha, '--', REAL_APP_TESTS], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  const byFile = new Map();
  for (const line of (r.status === 0 ? r.stdout : '').split('\n')) {
    const [, file, text] = /^[^:]+:([^:]+):(.*)$/.exec(line) ?? [];
    if (file) byFile.set(file, `${byFile.get(file) ?? ''}${text}\n`);
  }
  const tested = new Set([...byFile].flatMap(([file, text]) => fileSteps(JOURNEY_TEST.exec(file)?.[1] ?? '', text)));
  const launch = new Set(journeys.filter(isLaunch).map((j) => j.id));
  if (!tested.size || !launch.size) throw new Error(`the journeys and their tests at ${String(sha).slice(0, 9)} are unread`);
  return (step) => !launch.has(journeyOf(step)) && !tested.has(step);
}
