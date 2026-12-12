import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { keepParkedNeeds, parseJourneys, passedSteps, PROGRESS_LOG_MAX_BYTES } from './roadmap.mjs';

const JOURNEY = [
  '# Cex-spot journeys',
  '',
  '## J-cex-spot-01: I sign up and trade',
  '- Persona: pro-trader',
  '- Tier: core',
  '- Order: 1',
  '- Starts: a visitor',
  '',
  '| # | The person does | They see | Slices | Proof today |',
  '| - | - | - | - | - |',
  '| 1 | Signs up | An account | I-kyc-compliance-06 | trade-onboarding.journey.ts (API) |',
  '| 2 | Places a limit buy | It rests | SP-order-entry-01, SP-lifecycle-history-01 | none |',
  '| 3 | Shares the order | A link | NO-SLICE | none |',
  '',
  '## J-cex-spot-02: I retry safely',
  '- Persona: pro-trader',
  '- Order: 2',
  '',
  '| # | The person does | They see | Slices | Proof today |',
  '| - | - | - | - | - |',
  '| 1 | Presses twice | One order | SP-order-entry-01 | none |',
  '',
  '## Coverage',
  '- Slices in no journey: SP-order-03: acceptance only',
].join('\n');

test('DEFERRED in brackets defers only the slices it names; the step stays live', () => {
  const text = JOURNEY.replace(
    '| 2 | Places a limit buy | It rests | SP-order-entry-01, SP-lifecycle-history-01 | none |',
    '| 2 | Places a limit buy | It rests | SP-order-entry-01 (history: SP-lifecycle-history-01, DEFERRED until launch prep) | none |',
  );
  const step = parseJourneys(text, 'cex-spot')[0].steps[1];
  assert.equal(step.deferred, undefined, 'the step is still counted');
  assert.deepEqual(step.slices, ['SP-order-entry-01']);
});

test('needed slices are kept through a slice no journey names, and for a live journey with no Order (review of #7197)', () => {
  const journeys = [
    { id: 'J-a-01', order: 1, steps: [{ n: 1, slices: ['A-live-01'] }] },
    { id: 'J-a-03', order: 0, steps: [{ n: 1, slices: ['A-live-02'] }] },
    { id: 'J-a-02', order: 3, parked: true, steps: [{ n: 1, slices: ['A-parked-01', 'A-parked-02'] }] },
  ];
  const slices = [
    { id: 'A-live-01', order: 1, depends: ['A-free-01'] },
    { id: 'A-free-01', order: 0, depends: ['A-parked-01'] },
    { id: 'A-live-02', order: 0, depends: ['A-parked-02'] },
    { id: 'A-parked-01', order: 0, depends: [] },
    { id: 'A-parked-02', order: 0, depends: [] },
  ];
  const kept = new Map(keepParkedNeeds(slices, journeys).map((s) => [s.id, s]));
  assert.equal(kept.get('A-parked-01').order, 1, 'through A-free-01, which no journey names');
  assert.deepEqual(kept.get('A-parked-01').keptFor, ['A-free-01']);
  assert.equal(kept.get('A-free-01').keptFor, undefined, 'only parked-only slices are marked');
  assert.deepEqual(kept.get('A-parked-02').keptFor, ['A-live-02'], 'kept for a live journey with no Order');
  assert.equal(kept.get('A-parked-02').order, 0, 'no order to give, but marked kept');
});

test('a test that passed only on its retry is not a pass on the scoreboard (CI review on #7363, 1fbf031)', () => {
  const report = {
    suites: [
      {
        specs: [
          { title: 'J-cex-spot-01 #1 signs up', ok: true, tests: [{ status: 'expected' }] },
          { title: 'J-cex-spot-01 #2 places a limit buy', ok: true, tests: [{ status: 'flaky' }] },
          { title: 'J-cex-spot-02 #1 presses twice', ok: true, tests: [{ status: 'expected' }, { status: 'flaky' }] },
        ],
      },
    ],
  };
  assert.deepEqual([...passedSteps(report)], ['J-cex-spot-01#1']);
});

test("--progress reads main's whole 120-day log, past node's 1 MiB default", () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const log = execFileSync('git', ['log', 'HEAD', '--since=120 days ago', '--format=%cI%x09%s'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: PROGRESS_LOG_MAX_BYTES,
  });
  assert.ok(
    Buffer.byteLength(log) < PROGRESS_LOG_MAX_BYTES / 4,
    `the log is ${Buffer.byteLength(log)} bytes: raise PROGRESS_LOG_MAX_BYTES`,
  );
  const run = spawnSync(process.execPath, ['tooling/scripts/roadmap.mjs', '--progress', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.doesNotMatch(run.stderr, /ENOBUFS/);
  assert.equal(run.status, 0, run.stderr.slice(0, 500));
});
