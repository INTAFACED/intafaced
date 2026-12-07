/**
 * The paths the test judge rules on (tooling/ci/test-judge.mjs, the CI review's test part: the seal's `Test verdict`), in a module with no
 * imports, so test-diff-guard.mjs can read them from main's copy beside it (ci.yml copies the guard's imports from main).
 * The guard leaves only what the judge always rules on to it (leftToJudge); see test-diff-guard.mjs (R3 C6).
 */
/** The journey tests and the shared code they run on: a pull request that changes any of these is judged. */
export const JUDGE_PATHS = [
  [/^apps\/customer\/tests\/real-app\//, 'the journey tests and their harness'],
  [/^tooling\/scripts\/local-stack-services\//, "the local stack's per-service settings"],
  [/^tooling\/scripts\/local-stack-fixtures\//, "the local stack's fixtures"],
  [/^tooling\/scripts\/local-test-[^/]+$/, 'the local test world and stack tools'],
  [/^tooling\/scripts\/local-(founder-seed|video-store)\.mjs$/, 'the local stack tools the journeys call'],
  [/^tooling\/scripts\/journey-(world|fund|fail-fast|freeze-guard)\.mjs$/, 'the journey harness tools'],
  [/^tooling\/scripts\/seed-[^/]*test[^/]*\.mjs$/, 'the TEST seeds the journeys call'],
  [/^tooling\/scripts\/owner-settings\.mjs$/, 'the owner settings the journeys read'],
  [/^tooling\/profiles\/test-owner-values\//, 'the TEST owner values'],
  // Product files the journey tests and look sweeps import: what they answer or match decides what a test observes.
  [
    /^apps\/customer\/src\/(?:screens\/[^/]+|features\/[^/]+\/screen)\/[^/]+\.fixtures\.mjs$/,
    'the screen fixtures the look sweeps answer from',
  ],
  [/^apps\/customer\/src\/data\/__fixtures__\/[^/]+\.fixtures\.mjs$/, 'the wire fixtures the screen fixtures re-export'],
  [
    /^apps\/customer\/src\/app\/(feature-registry|path-match|beta-volt|waits-for-copy)\.ts$/,
    'the feature registry, path matcher, beta switch and blocked-room reasons the journeys import',
  ],
  [
    /^apps\/customer\/src\/(app\/(navigation|navigation-copy|screen-types|rooms\/[^/]+)|features\/protocol\/routes|shared\/(preferences|locale))\.ts$/,
    'the route table J-home-ia-02 #2 reads (navigation.ts, its area files in rooms/) and the files it imports',
  ],
  [
    /^apps\/customer\/deployment\/(host-dispatch|render-security-headers|test-banner)\.mjs$/,
    'the host dispatch, headers and TEST banner the journeys import',
  ],
  [
    /^services\/svc-edge\/src\/redesign\/(stored-shapes|no-counterpart)\.json$/,
    "the redesign routes' stored shapes and no-counterpart fields redesign-routes.pw.mjs checks each answer against",
  ],
  [/^services\/svc-ops\/src\/capital\/test-venue-records\.ts$/, "the TEST venues' records J-ops-console-24 #1 compares the page with"],
  // Everything proof v2's reach reads covered (project-state tooling/proof-v2/request.mjs, reachKind), so the judge can
  // stand in for them: any tests/real-app/ folder, and every tool script under tooling/scripts/ (its unit tests aside).
  [/(^|\/)tests\/real-app\//, 'a real-app test folder'],
  [/^tooling\/scripts\/[^/]+\.mjs$/, 'the tool scripts'],
];
const UNIT_TEST = /\.test\.(mjs|ts|js)$/;
/** A journey's step file: each test in it is a step the judge reads against its words (testsIn, stepsTouched). */
export const JOURNEY_FILE = /^apps\/customer\/tests\/real-app\/(J-[a-z0-9-]+)\.pw\.mjs$/;
/** Whether a file is shared test code or a journey test the judge rules on. */
// A unit test is skipped only where proof v2's reachKind skips one: directly under tooling/scripts/. Anywhere else
// (any tests/real-app/ folder, the TEST config folders) a file named like a unit test is still judged.
const SKIPPED_UNIT_TEST = /^tooling\/scripts\/[^/]+$/;
export const judgedFile = (f) => !(UNIT_TEST.test(f) && SKIPPED_UNIT_TEST.test(f)) && JUDGE_PATHS.some(([re]) => re.test(f));

/**
 * Whether test-diff-guard.mjs leaves a change to the test judge instead of asking for a Test-change line: a journey step
 * file that is added or modified (never deleted, which the guard always reports), on a pull request the judge's job runs
 * for (`judgeRuns`: same repository, base main; ci-review.yml's `review` job condition, whose `Test verdict` step judges it). The judge always reads such a file:
 * its changed tests are steps judged one by one, and a change outside its tests is judged file-level. A look sweep, a
 * harness, a config or a unit-test-shaped file is judged only when a journey reaches it, so the guard keeps those.
 */
export const leftToJudge = (change, { judgeRuns }) => Boolean(judgeRuns) && change?.status !== 'D' && JOURNEY_FILE.test(change?.path ?? '');

/**
 * Whether ci-review.yml's `review` job (the CI review, whose test part is the judge) runs for a pull request's head, as
 * its `if:` says: the head is this repository's own and the base is main (`JUDGE_JOB_CONDITIONS`); its other terms only
 * skip an `edited` event that changes no base, which a head's own opening or push has already reviewed, and a draft,
 * which is reviewed on the same head when it is marked ready and can't merge before.
 * test-diff-guard.mjs reads it from CI's env; judged-paths.test.mjs holds the workflow's condition to exactly these, so
 * the guard can't leave a file to a judge that doesn't run.
 */
export const JUDGE_JOB_CONDITIONS = [
  'github.event.pull_request.head.repo.full_name == github.repository',
  "github.event.pull_request.base.ref == 'main'",
];
export const judgeRunsFor = ({ baseRef, headRepo, repo }) => baseRef === 'main' && Boolean(headRepo) && headRepo === repo;
