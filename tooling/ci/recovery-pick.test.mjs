import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { SHORT_REPORT } from './main-trust.mjs';
import { PATHS, touched } from './recovery-pick.mjs';

const named = (...names) => names.map((filename) => ({ filename }));
const { jobs } = parse(fs.readFileSync('.github/workflows/real-app-journeys.yml', 'utf8'));

// Catches: a payment sent twice, a draft that counts as a yes or a lost stop coming to main while nobody walks the day that would show it.
test('a change to the walk, a payment, an assistant or the stop walks the interrupted day, and no other does', () => {
  for (const file of [
    'tooling/walk/interrupted.mjs',
    'tooling/walk/day/after.mjs',
    'tooling/walk/settled.mjs',
    'services/svc-personal-pay/src/outcomes.ts',
    'services/svc-personal-pay/drizzle/20261231120000_personal_pay_promises.sql',
    'apps/customer/src/next/live/moves/sending/by-us.ts',
    'services/svc-identity/src/agents/assistant-jobs.ts',
    'apps/customer/src/next/live/orders/guards.ts',
  ])
    assert.equal(touched(named('docs/a.md', file)), file);
  assert.equal(
    touched([{ filename: 'services/svc-personal-pay/src/gone.ts', previous_filename: 'services/svc-personal-pay/src/outcomes.ts' }]),
    'services/svc-personal-pay/src/outcomes.ts',
    'one that moved away',
  );
  const unrelated = [
    'apps/customer/src/next/ui/desk/parts/Ledger.tsx',
    'services/svc-strategy-lab/src/lab/tests.ts',
    'services/svc-personal-pay/src/passes/index.ts',
    'services/svc-identity/src/agents/assistant-jobs.pg.test.ts',
    'apps/customer/src/next/live/pay/pay.feature.ts',
    'tooling/walk/phone/android.mjs',
  ];
  assert.equal(touched(named(...unrelated)), null);
});

test('a list that could not be read whole counts as touched', () => {
  assert.ok(touched(undefined));
  assert.ok(touched(Array.from({ length: 300 }, () => ({ filename: 'docs/a.md' }))));
});

// Catches: a file that was renamed, after which a change to it would walk nothing.
test('every path it looks for is there', () => {
  const files = execFileSync('git', ['ls-files'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n');
  assert.deepEqual(
    PATHS.filter((at) => !files.some((file) => file.startsWith(at))),
    [],
  );
});

test('the run asks it about what was pushed, and an answer that never came walks the day', () => {
  const step = jobs.touch.steps.find((one) => one.id === 'recovery');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-pick-'));
  try {
    fs.writeFileSync(
      path.join(temp, 'gh'),
      '#!/bin/sh\n[ "$2" = "repos/o/r/compare/aaa...bbb" ] || exit 9\n[ -n "$CAME" ] || exit 1\necho "$CAME"\n',
      { mode: 0o755 },
    );
    const answers = (came) => {
      const output = path.join(temp, 'output');
      fs.writeFileSync(output, '');
      const env = { ...process.env, PATH: `${temp}:${process.env.PATH}`, CAME: came, RUNNER_TEMP: temp, GITHUB_OUTPUT: output };
      Object.assign(env, { GITHUB_REPOSITORY: 'o/r', BEFORE: 'aaa', GITHUB_SHA: 'bbb' });
      const { status } = spawnSync('bash', ['-e', '-c', step.run], { env, encoding: 'utf8' });
      return [status, fs.readFileSync(output, 'utf8')];
    };
    const files = (...names) => JSON.stringify({ files: named(...names) });
    assert.deepEqual(answers(files('docs/a.md')), [0, 'touched=no\n']);
    assert.deepEqual(answers(files('tooling/walk/interrupted.mjs')), [0, 'touched=tooling/walk/interrupted.mjs\n']);
    for (const none of ['', '{}x']) assert.deepEqual(answers(none), [1, ''], 'then the output is empty, which is not "no"');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  assert.equal(step['continue-on-error'], true);
  assert.match(jobs.interrupted.if, /!cancelled\(\) && \(\(github\.event_name == 'push' && needs\.touch\.outputs\.recovery != 'no'\)/);
});

// Catches: the day holding back the beta or a merge, standing on the page of the ordinary day, or ending red without an alarm.
test('it walks on the build of the run like the rest of the day, stops nothing, and the alarm reads its report', () => {
  const { interrupted, short } = jobs;
  assert.deepEqual(interrupted.steps, short.steps);
  assert.ok(!/^(Short walk|The day) \(/.test(interrupted.name));
  assert.ok(Object.values(jobs).every((job) => ![job.needs ?? []].flat().includes('interrupted')));
  const kept = interrupted.steps.find((one) => one.name === 'Keep what the day showed').with.name;
  assert.equal(kept, `${SHORT_REPORT}\${{ env.REPORT || format('day-{0}', matrix.part) }}`);
  assert.equal(interrupted.env.REPORT, 'interrupted');
  assert.equal(short.env.REPORT, undefined);
});
