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
    /^apps\/customer\/src\/(app\/(navigation|navigation-copy|screen-types|rooms\/[^/]+)|features\/protocol\/routes|shared\/(preferences|locale|time))\.ts$/,
    'the route table J-home-ia-02 #2 reads (navigation.ts, its area files in rooms/) and the files it imports, preferences.ts and the time.ts it imports among them',
  ],
  [
    /^apps\/customer\/deployment\/(host-dispatch|render-security-headers|test-banner)\.mjs$/,
    'the host dispatch, headers and TEST banner the journeys import',
  ],
  [/^services\/svc-ops\/src\/capital\/test-venue-records\.ts$/, "the TEST venues' records J-ops-console-24 #1 compares the page with"],
  [/(^|\/)tests\/real-app\//, 'a real-app test folder'],
  [/^tooling\/scripts\/[^/]+\.mjs$/, 'the tool scripts'],
];
const UNIT_TEST = /\.test\.(mjs|ts|js)$/;
export const JOURNEY_FILE = /^apps\/customer\/tests\/real-app\/(J-[a-z0-9-]+)\.pw\.mjs$/;
const SKIPPED_UNIT_TEST = /^tooling\/scripts\/[^/]+$/;
export const judgedFile = (f) => !(UNIT_TEST.test(f) && SKIPPED_UNIT_TEST.test(f)) && JUDGE_PATHS.some(([re]) => re.test(f));

export const leftToJudge = (change, { judgeRuns }) => Boolean(judgeRuns) && change?.status !== 'D' && JOURNEY_FILE.test(change?.path ?? '');

export const JUDGE_JOB_CONDITIONS = [
  'github.event.pull_request.head.repo.full_name == github.repository',
  "github.event.pull_request.base.ref == 'main'",
];
export const judgeRunsFor = ({ baseRef, headRepo, repo }) => baseRef === 'main' && Boolean(headRepo) && headRepo === repo;
