import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DISPATCH_GROUP_MAX,
  DOCS_READ,
  KEPT_MARK,
  PICK_ARTIFACT,
  afterReuse,
  currentPickArtifact,
  dispatchGroup,
  dispatchTarget,
  journeyTouch,
  pathKind,
  prPick,
  pullRunsCover,
  rerunPick,
  reusableRuns,
  touchStarted,
} from './journey-touch.mjs';
import { CRITICAL, flowsOf } from './critical-flows.mjs';
import { JOURNEYS_WORKFLOW, JOURNEY_TEST, judgeTouchedRun, sealPull } from './journey-seal.mjs';
delete process.env.PR_JOURNEYS;

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REPO = 'INTAFACED/intafaced';
const HEAD = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const run = (id, over = {}) => ({
  id,
  head_sha: HEAD,
  path: JOURNEYS_WORKFLOW,
  status: 'completed',
  conclusion: 'success',
  run_attempt: 1,
  created_at: `2026-11-08T0${id % 10}:00:00Z`,
  run_started_at: `2026-11-08T0${id % 10}:00:00Z`,
  head_repository: { full_name: REPO },
  repository: { full_name: REPO },
  ...over,
});
const clean = { red: [], failing: 0, missing: [] };
const red = (step) => ({ red: [{ step, why: 'failing, not in the baseline' }], failing: 1, missing: [] });

const REAL = 'apps/customer/tests/real-app/';
const walksHere = () => new Set(readdirSync(join(ROOT, REAL)).filter((f) => JOURNEY_TEST.test(`${REAL}${f}`)));

// Catches: a critical walk renamed or split away, so the flow it guards runs nothing on a pull request and says nothing.
test('critical flows: every walk exists, and the 12 journeys Nino named run whole', () => {
  const here = walksHere();
  const listed = CRITICAL.flatMap((f) => f.walks);
  assert.deepEqual(
    listed.filter((f) => !here.has(f)),
    [],
  );
  const TWELVE = [
    ['J-identity-01', 'J-identity-02', 'J-wallet-01', 'J-wallet-09', 'J-wallet-24', 'J-wallet-26'],
    ['J-cex-spot-01', 'J-cex-spot-05', 'J-derivatives-01', 'J-derivatives-04', 'J-derivatives-33', 'J-portfolio-01'],
  ].flat();
  const files = [...here].filter((f) => TWELVE.includes(JOURNEY_TEST.exec(`${REAL}${f}`)[1]));
  assert.deepEqual(
    files.filter((f) => !listed.includes(f)),
    [],
  );
});

// Catches: a list so wide that every change waits again, or so narrow that a money path changes with no walk.
test('critical flows: money, sign-in and order paths run their own walks; screens, styles, words and tests run none', () => {
  const flow = (p) => flowsOf([p]).map((f) => f.flow);
  for (const [path, want] of [
    ['services/svc-identity/src/session/tokens.ts', 'sign-in and permissions'],
    ['services/svc-edge/src/index.ts', 'sign-in and permissions'],
    ['services/svc-identity/src/step-up-router.ts', 'sign-in and permissions'],
    ['services/svc-identity/src/a-door-added-later.ts', 'sign-in and permissions'],
    ['apps/customer/src/shared/device-session-key.ts', 'sign-in and permissions'],
    ['packages/contracts/src/identity-auth-procedures.ts', 'sign-in and permissions'],
    ['apps/customer/src/features/money/move/Withdraw.tsx', 'deposit and withdraw with my own wallet'],
    ['services/svc-protocol/src/venue-wallet/router.ts', 'deposit and withdraw with my own wallet'],
    ['services/svc-pay/src/custody/service.ts', 'deposit and withdraw on our own books'],
    ['services/svc-trade/src/orders/place.ts', 'place, cancel and flatten an order'],
    ['services/svc-trade/src/private-rest.ts', 'place, cancel and flatten an order'],
    ['services/svc-trade/src/ledger-client.ts', 'place, cancel and flatten an order'],
    ['services/svc-trade/src/self-freeze-events.ts', 'place, cancel and flatten an order'],
    ['services/svc-trade/src/a-door-added-later.ts', 'place, cancel and flatten an order'],
    ['apps/customer/src/features/trade/risk/RiskControl.tsx', 'place, cancel and flatten an order'],
    ['crates/svc-ledger/src/post.rs', 'our own ledger and order book'],
    ['packages/ledger-client/src/recipes/trade.ts', 'our own ledger and order book'],
    ['packages/portfolio-view/src/index.ts', 'what I hold'],
    ['tooling/scripts/local-test-stack.mjs', 'the stack every walk runs on'],
  ])
    assert.ok(flow(path).includes(want), `${path}: ${flow(path)}`);
  for (const path of [
    'apps/customer/src/features/trade/screen/desk/exchange-desk.css',
    'apps/customer/src/features/trade/orders/copy.ts',
    'services/svc-trade/src/orders/place.test.ts',
    'apps/customer/src/features/news/screen/News.tsx',
    'services/svc-trade/src/private-rest.test.ts',
    'services/svc-trade/src/copy/copy-service.ts',
    'services/svc-identity/src/waitlist/waitlist-service.ts',
    'packages/contracts/src/identity-profile-procedures.ts',
    'services/svc-notify/src/router.ts',
    'packages/ui/src/app/parts.css',
    'docs/RUNNING.md',
    '.github/workflows/ci.yml',
  ])
    assert.deepEqual(flow(path), [], path);
});

test('prPick: its own walks and the critical flows it touches; nothing else, unless PR_JOURNEYS is all', () => {
  const here = walksHere();
  const pick = (paths, opts) => prPick(paths, { journeyFiles: here, ...opts });
  assert.equal(pick(['services/svc-notify/src/router.ts']).mode, 'none');
  const own = pick([`${REAL}J-bank-13.pw.mjs`]);
  assert.ok(own.files.includes('J-bank-13.pw.mjs') && own.files.every((f) => f.startsWith('J-bank-13')), own.files.join());
  assert.deepEqual(
    pick(['packages/venue-hyperliquid/recordings/J-cex-spot-04-hl-venue.json']).files,
    [...here].filter((f) => /^J-cex-spot-04[-.]/.test(f)).sort(),
    'every file of the journey: the verdict judges every proven step of a journey that ran (#16240)',
  );
  assert.equal(pick([`${REAL}J-zzz-99.pw.mjs`], { atHead: () => false }).mode, 'none', 'a walk the head removed runs nothing');
  const order = pick(['services/svc-trade/src/orders/place.ts']);
  assert.deepEqual(order.files, CRITICAL.find((f) => f.flow.startsWith('place')).walks.toSorted());
  assert.match(order.why, /place, cancel and flatten an order \(services\/svc-trade\/src\/orders\/place\.ts\)/);
  assert.doesNotMatch(pick(['services/svc-trade/src/orders/a\nb.ts']).why, /\n/, 'a file name writes no workflow command');
  assert.deepEqual(pick(['services/svc-notify/src/router.ts'], { every: true }).files, [...here].sort());
  assert.equal(pick(['docs/pay/x.md', 'services/svc-notify/src/a.test.ts'], { every: true }).mode, 'none', 'nothing a walk can meet');
});

test('the command line: reads the switch from PR_JOURNEYS, and falls back to every critical flow', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-touch-'));
  const cli = (args, env = {}) =>
    execFileSync('node', [join(ROOT, 'tooling/ci/journey-touch.mjs'), ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
  try {
    const list = join(dir, 'changed.txt');
    writeFileSync(list, 'services/svc-notify/src/router.ts\n');
    assert.equal(JSON.parse(cli(['--json', '--files-from', list])).mode, 'none');
    assert.equal(JSON.parse(cli(['--json', '--files-from', list], { PR_JOURNEYS: 'all' })).files.length, walksHere().size);
    assert.deepEqual(cli(['--fallback']).trim().split(' '), [...new Set(CRITICAL.flatMap((f) => f.walks))].sort());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches: the automatic revert on main passing over the commit that broke a walk, because its file reads as one no walk runs.
test('journeyTouch, for the revert: code, the stack and every script the journeys run uses can break any walk', () => {
  for (const p of [
    'services/svc-bank/src/a.ts',
    'crates/svc-tax/src/lib.rs',
    'pnpm-lock.yaml',
    'docs/roadmap/journeys.json',
    'tooling/profiles/x.json',
    `${REAL}way-in.mjs`,
    `${REAL}rooms-fit.pw.mjs`,
  ])
    assert.equal(journeyTouch([p]).mode, 'full', p);
  for (const p of [
    'tooling/ci/gates.mjs',
    'docs/pay/x.md',
    'AGENTS.md',
    'crates/svc-tax/tests/a.rs',
    'sdks/python/a.json',
    'services/svc-bank/src/a.test.ts',
  ])
    assert.equal(journeyTouch([p]).mode, 'none', p);
  assert.deepEqual(journeyTouch([`${REAL}J-bank-13.pw.mjs`]).files, ['J-bank-13.pw.mjs']);
  assert.deepEqual(journeyTouch([`${REAL}J-bank-13.pw.mjs`], () => false).mode, 'none');
  const seen = new Set();
  const queue = [...readFileSync(join(ROOT, JOURNEYS_WORKFLOW), 'utf8').matchAll(/tooling\/ci\/[\w-]+\.(?:mjs|sh)/g)].map((m) => m[0]);
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f) || /\.test\./.test(f) || !existsSync(join(ROOT, f))) continue;
    seen.add(f);
    for (const m of readFileSync(join(ROOT, f), 'utf8').matchAll(/from '\.\/([\w-]+\.mjs)'/g)) queue.push(`tooling/ci/${m[1]}`);
  }
  assert.ok(seen.size > 15, `followed ${seen.size} scripts`);
  assert.deepEqual(
    [...seen].filter((f) => pathKind(f).kind !== 'full'),
    [],
  );
});

const rep = (ran) => ({ states: {}, ran });
const touchedRun = (over) =>
  judgeTouchedRun({
    sha: HEAD,
    repo: REPO,
    files: ['J-bank-13.pw.mjs', 'J-bank-14.pw.mjs'],
    runs: [run(1)],
    reportOf: async (r) =>
      ({ 1: rep(['J-bank-13.pw.mjs', 'J-bank-14.pw.mjs']), 2: rep(['J-bank-13.pw.mjs']), 3: rep(['J-bank-14.pw.mjs']) })[r.id],
    verdictOf: async () => clean,
    branch: 'b1',
    ...over,
  });

test('judgeTouchedRun: every touched file run clean on the exact head passes, across one run or several', async () => {
  assert.equal((await touchedRun()).ok, true);
  assert.equal((await touchedRun({ runs: [run(2), run(3)] })).ok, true, 'two targeted runs between them cover both files');
});

test('judgeTouchedRun, planted: a missed touched file, a red step, an older head, a run going, an unreadable report', async () => {
  const miss = await touchedRun({ runs: [run(2)] });
  assert.equal(miss.ok, false, 'a run that missed a touched journey fails');
  assert.match(miss.lines.join('\n'), /ran J-bank-14\.pw\.mjs/);
  assert.match(miss.lines.join('\n'), /--ref b1 -f journeys="J-bank-14\.pw\.mjs"; the seal re-runs/);
  assert.doesNotMatch(miss.lines.join('\n'), /-f journeys="[^"]*J-bank-13/);
  const many = Array.from({ length: 63 }, (_, i) => `J-ops-console-${String(i).padStart(2, '0')}-announcements.pw.mjs`);
  const long = await touchedRun({ files: many, runs: [], branch: 'fix/ps-3298' });
  const asked = [...long.lines.join('\n').matchAll(/--ref fix\/ps-3298 -f journeys="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(asked.length > 1, 'a list too long for one run is split');
  assert.deepEqual(asked.join(' ').split(' '), many, 'the runs between them name every file once, in order');
  for (const a of asked) assert.ok(dispatchGroup('fix/ps-3298', a).length <= DISPATCH_GROUP_MAX, a);
  assert.equal((await touchedRun({ runs: [] })).ok, false, 'no run fails');
  assert.equal((await touchedRun({ verdictOf: async () => red('J-bank-13#2') })).ok, false, 'a red step fails');
  const newerRed = await touchedRun({ runs: [run(1), run(2)], verdictOf: async (_r, r) => (r.id === 2 ? red('J-bank-13#1') : clean) });
  assert.equal(newerRed.ok, false, 'a newer red run is not hidden behind an older clean one');
  assert.equal((await touchedRun({ runs: [run(1, { head_sha: OLD })] })).ok, false, 'a run on an older head counts for nothing');
  assert.equal((await touchedRun({ runs: [run(1), run(2, { status: 'in_progress' })] })).state, 'wait');
  assert.equal((await touchedRun({ runs: [run(1, { conclusion: 'cancelled' })] })).ok, false, 'a cancelled run says nothing');
  assert.equal((await touchedRun({ reportOf: async () => ({ error: 'no report' }) })).ok, false);
  assert.equal((await touchedRun({ reportOf: async () => Promise.reject(new Error('HTTP 500')) })).ok, false);
  assert.equal((await touchedRun({ verdictOf: async () => Promise.reject(new Error('HTTP 403')) })).ok, false);
});

test('judgeTouchedRun: a finished run that started no job is passed over and named; one with jobs and no report still fails closed', async () => {
  const noJob = run(4, { conclusion: 'failure', jobCount: 0, run_started_at: '2026-11-08T09:00:00Z' });
  const noReport = async (r) =>
    r.id === 4 ? { error: 'no real-app-journeys artifact from its current attempt' } : rep(['J-bank-13.pw.mjs', 'J-bank-14.pw.mjs']);
  const skipped = await touchedRun({ runs: [run(1, { jobCount: 3 }), noJob], reportOf: noReport });
  assert.equal(skipped.ok, true, 'the other runs prove the journeys');
  assert.equal(
    skipped.lines.filter((l) => /run 4 \(attempt 1\) started no job/.test(l)).length,
    1,
    'one printed line names the run passed over',
  );
  const lost = await touchedRun({ runs: [run(1), { ...noJob, jobCount: 2 }], reportOf: noReport });
  assert.equal(lost.ok, false);
  assert.match(lost.lines[0], /run 4 \(attempt 1\)'s report couldn't be read .*fails closed/);
  assert.equal((await touchedRun({ runs: [run(1), { ...noJob, jobCount: undefined }], reportOf: noReport })).ok, false);
  const alone = await touchedRun({ runs: [noJob], reportOf: noReport });
  assert.equal(alone.ok, false);
  assert.match(alone.lines.join('\n'), /no finished Real-app journeys run on this exact head ran J-bank-13\.pw\.mjs, J-bank-14\.pw\.mjs/);
  const going = await touchedRun({ runs: [run(1), { ...noJob, status: 'queued', conclusion: null }], reportOf: noReport });
  assert.equal(going.state, 'wait');
});

const BANK13 = "const J = 'J-bank-13';\ntest(`${J} #1 x`, () => {});\ntest(`${J} #2 y`, () => {});\n";
const BANK14 = "const J = 'J-bank-14';\ntest(`${J} #1 x`, () => {});\n";
const FULL = ['J-bank-13.pw.mjs', 'J-bank-14.pw.mjs', 'J-wallet-05.pw.mjs'];
const seal = ({
  title = 'x',
  body = '',
  files,
  runs,
  reports,
  verdict = async (r) => (r.ran.length < FULL.length ? { ...clean, missing: FULL.filter((f) => !r.ran.includes(f)) } : clean),
  branch = 'b',
  io = {},
}) =>
  sealPull({
    repo: REPO,
    number: 9,
    sha: HEAD,
    io: {
      pull: async () => ({ state: 'open', head: { sha: HEAD, ref: branch }, base: { sha: OLD }, title, body }),
      runs: async () => runs,
      reportOf: async (r) => reports[r.id],
      files: async () => files,
      text: async (f, ref) =>
        ref === HEAD
          ? ({ 'apps/customer/tests/real-app/J-bank-13.pw.mjs': BANK13, 'apps/customer/tests/real-app/J-bank-14.pw.mjs': BANK14 }[f] ??
            null)
          : null,
      verdictOf: verdict,
      ...io,
    },
  });
const fullRun = { states: {}, ran: FULL };
const partial = { states: {}, ran: ['J-bank-13.pw.mjs'] };
const STACK_FLOW = CRITICAL.at(-1).walks;
const canaryRun = { states: {}, ran: STACK_FLOW };

test('the seal: a change to a critical flow is held until its walks ran clean; any other product change waits for no walk', async () => {
  const files = ['tooling/scripts/local-test-market.mjs'];
  const bad = await seal({ files, runs: [run(1)], reports: { 1: partial } });
  assert.equal(bad.fullOk, false);
  assert.match(bad.lines.join('\n'), /no finished Real-app journeys run on this exact head ran [^;]*J-cex-spot-01\.pw\.mjs/);
  const good = await seal({ files, runs: [run(1)], reports: { 1: canaryRun } });
  assert.equal(good.ok, true, good.lines.join('\n'));
  assert.equal((await seal({ files: ['services/svc-notify/src/router.ts'], runs: [], reports: {} })).ok, true);
  process.env.PR_JOURNEYS = 'all';
  try {
    const every = await seal({
      files: ['services/svc-notify/src/router.ts'],
      runs: [],
      reports: {},
      io: { journeyFiles: async () => new Set(FULL) },
    });
    assert.equal(every.ok, false, 'PR_JOURNEYS=all holds it until every walk ran');
  } finally {
    delete process.env.PR_JOURNEYS;
  }
});

test('the seal still needs every titled step passing: a clean full run with a titled step red fails', async () => {
  const v = await seal({
    title: 'svc-bank: cards (J-bank-13 #1 #2)',
    files: ['services/svc-bank/src/cards.ts'],
    runs: [run(1)],
    reports: { 1: { ...fullRun, states: { 'J-bank-13#1': 'passed', 'J-bank-13#2': 'failed' } } },
  });
  assert.equal(v.ok, false);
  assert.equal(v.stepsOk, false);
});

test("GitHub's Revert form of a product change needs no run; a revert of shared setup still needs its walk", async () => {
  const revert = { title: 'Revert "svc-bank: cards"', body: 'Reverts INTAFACED/intafaced#7400' };
  assert.equal((await seal({ ...revert, files: ['services/svc-bank/src/cards.ts'], runs: [], reports: {} })).ok, true);
  assert.equal((await seal({ ...revert, files: ['tooling/scripts/local-test-market.mjs'], runs: [], reports: {} })).ok, false);
  assert.equal(
    (await seal({ ...revert, files: ['tooling/scripts/local-test-market.mjs'], runs: [run(1)], reports: { 1: canaryRun } })).ok,
    true,
    'a revert of shared setup with its walk run clean seals (its runs are read)',
  );
  assert.equal(
    (
      await seal({
        title: 'Revert "svc-bank: cards"',
        body: 'undo',
        files: ['services/svc-trade/src/orders/place.ts'],
        runs: [],
        reports: {},
      })
    ).ok,
    false,
    'a Revert title without GitHub’s body line is no revert',
  );
});

test('real-app-journeys.yml runs on ready pull requests, tests their head, and an empty plan says nothing', () => {
  const t = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8');
  assert.match(t, /\n  pull_request:\n    types: \[opened, synchronize, reopened, ready_for_review\]\n/);
  const checkouts = [...t.matchAll(/uses: actions\/checkout@[^\n]*\n((?: {8}[^\n]*\n)+)/g)].map((m) => m[1]);
  assert.ok(checkouts.length >= 5);
  for (const c of checkouts) if (!/path: \.base/.test(c)) assert.match(c, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.ok(checkouts.some((c) => /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/.test(c) && /path: \.base/.test(c)));
  assert.match(t, /node "\$GITHUB_WORKSPACE\/\.base\/tooling\/ci\/journey-touch\.mjs" --json --files-from/, "the base's copy");
  assert.match(
    t,
    /JOURNEY_FAIL_FAST: \$\{\{ env\.JOURNEYS_TARGET == '' && github\.event_name != 'schedule' && github\.event_name != 'pull_request'/,
  );
  assert.match(t, /if \[ "\$SAME_REPO" != true \]; then/);
  assert.doesNotMatch(t, /DRAFT/);
  assert.match(t, /\|\| full "this pull request's files couldn't be read"/);
  assert.match(t, /--pull-files "\$PR" "\$list" \|\| full /);
  assert.match(t, /=~ \^\[A-Za-z0-9\._,\\ -\]\*\$ \]\]/);
  assert.match(t, /m\.exemptions\(process\.env\.BODY\)\.steps/);
  assert.match(t, /m\.titleSteps\(process\.env\.TITLE\)/);
  assert.match(t, /none\) if \[ -n "\$named" \]; then \{ echo "mode=run"; echo "target=\$named"; \}/);
  assert.equal(
    t.split("(github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository)").length - 1,
    1,
  );
  assert.match(
    t,
    /\n {6}PLANS: \$\{\{ github\.event_name != 'pull_request' \|\| github\.event\.pull_request\.head\.repo\.full_name == github\.repository \}\}\n/,
  );
  for (const name of ["Last finished runs' reports", 'Plan', 'Fail-fast plan'])
    assert.match(
      t,
      new RegExp(
        `\\n {6}- name: ${name}\\n(?: {8}[^\\n]*\\n)*? {8}if: \\$\\{\\{ !cancelled\\(\\) && env\\.PLANS == 'true' && steps\\.touch\\.outputs\\.mode != 'none' && steps\\.first\\.outputs\\.deferred != 'true' \\}\\}\\n`,
      ),
    );
  assert.doesNotMatch(t, /\n  plan:\n/);
  assert.ok(
    t.includes(
      "\n    needs: [touch]\n    if: ${{ !cancelled() && (github.event_name != 'pull_request' || (needs.touch.result == 'success' && needs.touch.outputs.mode != 'none' && github.event.pull_request.head.repo.full_name == github.repository)) }}\n",
    ),
    'a pull request that runs no walk builds no stack; main always does',
  );
  assert.match(
    t,
    /\n  journeys:\n(?: {4}[^\n]*\n)*? {4}if: \$\{\{ !cancelled\(\) && needs\.touch\.result == 'success' && needs\.touch\.outputs\.mode != 'none' && /,
  );
  assert.match(t, /JOURNEYS_TARGET: \$\{\{ needs\.touch\.outputs\.target \}\}/);
});

test('real-app-journeys.yml on main: the touch step decides nothing, so a push, a scheduled run or a dispatch with a journeys input keeps an empty target and the full suite', () => {
  const t = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8');
  const at = t.indexOf('\n        id: pick\n');
  assert.ok(at > 0, 'the touch step');
  const from = t.indexOf('\n        run: |\n', at) + '\n        run: |\n'.length;
  const lines = [];
  for (const l of t.slice(from).split('\n')) {
    if (l !== '' && !l.startsWith('          ')) break;
    lines.push(l.slice(10));
  }
  const script = lines.join('\n');
  const dir = execFileSync('mktemp', ['-d'], { encoding: 'utf8' }).trim();
  try {
    const touch = (env) => {
      const out = join(dir, `out-${Math.random().toString(36).slice(2)}`);
      execFileSync('bash', ['-c', script], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, RUNNER_TEMP: dir, ...env },
      });
      return Object.fromEntries(
        readFileSync(out, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
      );
    };
    for (const EVENT of ['push', 'schedule', 'workflow_dispatch'])
      assert.deepEqual(
        touch({ GITHUB_REF: 'refs/heads/main', EVENT, JOURNEYS_TARGET: 'j-wallet-01.pw.mjs' }),
        { mode: 'run', target: '' },
        EVENT,
      );
    assert.deepEqual(touch({ GITHUB_REF: 'refs/heads/x', EVENT: 'workflow_dispatch', JOURNEYS_TARGET: 'j-wallet-01.pw.mjs' }), {
      mode: 'run',
      target: 'j-wallet-01.pw.mjs',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.match(
    t,
    /\n  JOURNEYS_TARGET: \$\{\{ github\.event_name == 'workflow_dispatch' && github\.ref != 'refs\/heads\/main' && inputs\.journeys \|\| '' \}\}\n/,
  );
  assert.match(
    t,
    /\n {6}target: \$\{\{ github\.ref != 'refs\/heads\/main' && steps\.first\.outputs\.deferred != 'true' && steps\.touch\.outputs\.target \|\| '' \}\}\n/,
  );
  assert.match(
    t,
    /\n {6}- name: Plan\n(?: {8}[^\n]*\n)*? {10}JOURNEYS_TARGET: \$\{\{ github\.ref != 'refs\/heads\/main' && steps\.touch\.outputs\.target \|\| '' \}\}\n/,
  );
});

test('an empty report (nothing to run) seals nothing and blocks nothing', async () => {
  const { readReport } = await import('./journey-verdict.mjs');
  const empty = readReport({ suites: [], errors: [], stats: { expected: 0, unexpected: 0 } });
  assert.deepEqual([Object.keys(empty.states).length, [...(empty.ran ?? [])].length], [0, 0]);
  const HEAD = 'a'.repeat(40);
  const REPO = 'INTAFACED/intafaced';
  const r = (id, over = {}) => ({
    id,
    head_sha: HEAD,
    path: JOURNEYS_WORKFLOW,
    status: 'completed',
    conclusion: 'success',
    created_at: `2026-11-08T0${id}:00:00Z`,
    run_started_at: `2026-11-08T0${id}:00:00Z`,
    head_repository: { full_name: REPO },
    repository: { full_name: REPO },
    ...over,
  });
  const reports = { 1: { states: { 'J-a-01#1': 'failed' }, ran: ['J-a-01.pw.mjs'] }, 2: empty };
  const v = await judgeTouchedRun({
    sha: HEAD,
    repo: REPO,
    files: ['J-a-01.pw.mjs'],
    runs: [r(1), r(2)],
    reportOf: async (x) => reports[x.id],
    verdictOf: async (rep) => ({ red: rep.states['J-a-01#1'] === 'failed' ? [{ step: 'J-a-01#1', why: 'failing' }] : [], missing: [] }),
  });
  assert.equal(v.ok, false);
  const alone = await judgeTouchedRun({
    sha: HEAD,
    repo: REPO,
    files: ['J-a-01.pw.mjs'],
    runs: [r(2)],
    reportOf: async () => empty,
    verdictOf: async () => ({ red: [], missing: [] }),
  });
  assert.equal(alone.ok, false, 'an empty run does not prove a touched file');
});

test('root Markdown runs no journeys because nothing the journeys run executes reads a root Markdown file (CI review on c8dccd77)', () => {
  const git = (...a) =>
    execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      .split('\n')
      .filter(Boolean);
  const rootMd = git('ls-files').filter((f) => /^[^/]+\.md$/.test(f));
  assert.ok(rootMd.includes('AGENTS.md') && rootMd.includes('README.md'), 'the root Markdown files are listed');
  const WORKFLOW = '.github/workflows/real-app-journeys.yml';
  const workflow = readFileSync(join(ROOT, WORKFLOW), 'utf8');
  const scripts = [...workflow.matchAll(/\b((?:tooling|apps|services|packages)\/[\w./-]+\.(?:mjs|cjs|js|ts))\b/g)].map((m) => m[1]);
  assert.ok(scripts.includes('tooling/scripts/local-test-stack.mjs'), 'the workflow runs the stack script');
  const queue = [WORKFLOW, ...git('ls-files', '.github/actions'), ...scripts, ...git('ls-files', 'apps/customer/tests/real-app')];
  const seen = new Set();
  const names = new RegExp(`(^|[^\\w/.-])(${rootMd.map((f) => f.replace(/\./g, '\\.')).join('|')})`);
  const reads =
    /\b(readFile|readFileSync|createReadStream|existsSync|statSync|openSync)\(|\bfetch\(|(^|[;&|]|\$\(|run:)\s*(cat|cp|head|tail|grep|sed|git show)\s|<\s*\S+\.md\b/;
  const named = [];
  while (queue.length) {
    const f = normalize(queue.shift());
    if (seen.has(f) || !existsSync(join(ROOT, f))) continue;
    seen.add(f);
    const text = readFileSync(join(ROOT, f), 'utf8');
    text.split('\n').forEach((line, i) => {
      const code = line.replace(/^\s*(\/\/|\*|\/\*|#).*$/, '').replace(/\s\/\/.*$/, '');
      if (names.test(code) && reads.test(code)) named.push(`${f}:${i + 1}`);
    });
    for (const m of text.matchAll(/(?:from\s+|import\(\s*|require\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g))
      queue.push(relative(ROOT, join(ROOT, dirname(f), m[1])));
  }
  assert.ok(seen.size > 50, `followed the journeys run's files (${seen.size})`);
  assert.deepEqual(named, [], 'nothing the journeys run executes reads a root Markdown file');
});

test('DOCS_READ holds every doc the journeys run, the stack or a service names by path, so the rest of docs/ runs none', () => {
  const git = (...a) =>
    execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      .split('\n')
      .filter(Boolean);
  const WORKFLOW = '.github/workflows/real-app-journeys.yml';
  const workflow = readFileSync(join(ROOT, WORKFLOW), 'utf8');
  const scripts = [...workflow.matchAll(/\b((?:tooling|apps|services|packages)\/[\w./-]+\.(?:mjs|cjs|js|ts))\b/g)].map((m) => m[1]);
  const product = git('ls-files', 'apps', 'services', 'packages').filter(
    (f) => /\.(m?[jt]sx?|cjs|json|ya?ml|sh)$/.test(f) && !/\.(test|spec)\.|\/tests?\/|__tests__/.test(f),
  );
  const queue = [
    WORKFLOW,
    ...git('ls-files', '.github/actions'),
    ...scripts,
    ...git('ls-files', 'apps/customer/tests/real-app'),
    ...product,
  ];
  const pnpmScripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts ?? {};
  const scriptFiles = (name, depth = 0) => {
    const cmd = pnpmScripts[name];
    if (!cmd || depth > 5) return [];
    return [
      ...[...cmd.matchAll(/\b((?:tooling|apps|services|packages)\/[\w./-]+\.(?:mjs|cjs|js|ts|sh))\b/g)].map((m) => m[1]),
      ...[...cmd.matchAll(/\bpnpm\s+(?:run\s+)?([\w:.-]+)/g)].flatMap((m) => scriptFiles(m[1], depth + 1)),
    ];
  };
  const SELF_CASES = new Set(['tooling/ci/journey-touch.mjs']);
  const covered = (n) => DOCS_READ.some((d) => n === d || `${n}/` === d || n.startsWith(d));
  const seen = new Set();
  const missed = [];
  while (queue.length) {
    const f = normalize(queue.shift());
    if (seen.has(f) || !existsSync(join(ROOT, f)) || !statSync(join(ROOT, f)).isFile()) continue;
    seen.add(f);
    const text = readFileSync(join(ROOT, f), 'utf8');
    const code = text
      .split('\n')
      .map((line) => line.replace(/^\s*(\/\/|\*|\/\*|#).*$/, '').replace(/\s\/\/.*$/, ''))
      .join('\n');
    const names = [
      ...[...code.matchAll(/(?<![\w.-])docs\/\w[\w./*-]*/g)].map((m) => m[0].replace(/[.*/]+$/, '')),
      ...[...code.matchAll(/['"`]docs\/['"`]/g)].map(() => 'docs'),
      ...[...code.matchAll(/[(,]\s*['"`]docs['"`](\s*,\s*['"`]([\w.-]+)['"`])?/g)].map((m) => (m[2] ? `docs/${m[2]}` : 'docs')),
    ];
    if (!SELF_CASES.has(f)) for (const n of names) if (!covered(n)) missed.push(`${f}: ${n}`);
    for (const m of code.matchAll(/\bpnpm\s+(?:run\s+)?([\w:.-]+)/g)) queue.push(...scriptFiles(m[1]));
    if (/\.(m?[jt]sx?|cjs)$/.test(f))
      for (const m of text.matchAll(/(?:from\s+|import\(\s*|require\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g))
        queue.push(relative(ROOT, join(ROOT, dirname(f), m[1])));
  }
  assert.ok(seen.size > 1000, `followed the journeys run's files and the product sources (${seen.size})`);
  assert.deepEqual(missed, [], 'a doc this code names is missing from DOCS_READ');
});

const byHand = (id, title, over = {}) => run(id, { event: 'workflow_dispatch', display_title: title, ...over });
const AT_HEAD = new Set(['J-a-01.pw.mjs', 'J-b-02.pw.mjs', 'J-c-03.pw.mjs']);
const reuse = (runs, ranShards = new Set(runs.map((r) => r.id))) =>
  reusableRuns(runs, { sha: HEAD, repo: REPO, journeyFiles: AT_HEAD, ranShards });

test("a pull request's run leaves out the journey files a targeted run by hand on its exact head already runs, and the rest still runs", () => {
  const r = reuse([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs,J-b-02.pw.mjs', { status: 'in_progress', conclusion: null })]);
  assert.deepEqual(afterReuse('J-a-01.pw.mjs J-c-03.pw.mjs', r), {
    target: 'J-c-03.pw.mjs',
    mode: 'run',
    why: '1 of its 2 journey file(s) already run by hand on this head (run 1), so this run leaves them out',
  });
  assert.equal(afterReuse('J-a-01.pw.mjs J-b-02.pw.mjs', r).mode, 'none');
  assert.equal(
    afterReuse('J-a-01.pw.mjs', reuse([byHand(2, 'Real-app journeys by hand, J-a-01.pw.mjs', { conclusion: 'failure' })])).mode,
    'none',
  );
});

test("project-state#3029: a hand-run file of a journey whose other file still runs here is not left out, so its steps don't read as missing", () => {
  const atHead = new Set(['J-derivatives-01.pw.mjs', 'J-derivatives-01-venue.pw.mjs', 'J-derivatives-08.pw.mjs', 'J-c-03.pw.mjs']);
  const r = reusableRuns([byHand(44248216382, 'Real-app journeys by hand, J-derivatives-08.pw.mjs J-derivatives-01-venue.pw.mjs')], {
    sha: HEAD,
    repo: REPO,
    journeyFiles: atHead,
    ranShards: new Set([44248216382]),
  });
  assert.deepEqual(afterReuse('J-c-03.pw.mjs J-derivatives-01-venue.pw.mjs J-derivatives-01.pw.mjs J-derivatives-08.pw.mjs', r), {
    target: 'J-c-03.pw.mjs J-derivatives-01-venue.pw.mjs J-derivatives-01.pw.mjs',
    mode: 'run',
    why: '1 of its 4 journey file(s) already run by hand on this head (run 44248216382), so this run leaves them out',
  });
  assert.equal(afterReuse('J-derivatives-01-venue.pw.mjs J-derivatives-08.pw.mjs', r).mode, 'none');
});

test('planted: nothing is left out for a full run, or a run by hand that ran no shard, is cancelled, or is not on this exact head', () => {
  const same = (runs, target = 'J-a-01.pw.mjs', ranShards) =>
    assert.deepEqual(afterReuse(target, reuse(runs, ranShards)), { target, mode: 'run', why: '' });
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs')], '');
  same([byHand(1, 'Real-app journeys by hand, full')]);
  same([byHand(1, 'Real-app journeys by hand, full')], '');
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs')], 'J-a-01.pw.mjs', new Set());
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs', { head_sha: OLD })]);
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs', { conclusion: 'cancelled' })]);
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs', { conclusion: 'skipped' })]);
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs', { repository: { full_name: 'x/y' } })]);
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs', { head_repository: { full_name: 'x/y' } })]);
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs', { path: '.github/workflows/other.yml' })]);
  same([run(1, { event: 'pull_request', display_title: 'Real-app journeys by hand, J-a-01.pw.mjs' })]);
  same([byHand(1, 'Real-app journeys')]);
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs J-zz-99.pw.mjs')]);
  same([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs;rm')]);
  assert.equal(
    reusableRuns([byHand(1, 'Real-app journeys by hand, J-a-01.pw.mjs')], {
      sha: HEAD,
      repo: REPO,
      journeyFiles: null,
      ranShards: new Set([1]),
    }).size,
    0,
  );
});

const byPr = (id, over = {}) => run(id, { event: 'pull_request', display_title: 'svc-x: J-a-01 #1', ...over });
const pick = (target, over = {}) => ({ head: HEAD, pr: 7, mode: 'run', target, named: '', named_read: true, ...over });
const cover = (runs, picks, { self = 100, named = [] } = {}) =>
  pullRunsCover(runs, {
    sha: HEAD,
    repo: REPO,
    pr: 7,
    self,
    named,
    picks: new Map(Object.entries(picks).map(([k, v]) => [Number(k), v])),
    journeyFiles: AT_HEAD,
  });

test("#8707: ready_for_review leaves out what this pull request's own earlier run on the same head runs", () => {
  for (const over of [{ status: 'in_progress', conclusion: null }, {}, { conclusion: 'failure' }])
    assert.equal(cover([byPr(1, over)], { 1: pick('') }).full, 1);
  assert.equal(cover([byPr(1)], { 1: pick('', { named: 'J-a-01.pw.mjs' }) }, { named: ['J-a-01.pw.mjs'] }).full, 1);
  const c = cover([byPr(1)], { 1: pick('J-a-01.pw.mjs J-b-02.pw.mjs') });
  assert.equal(c.full, null);
  assert.deepEqual(afterReuse('J-a-01.pw.mjs J-c-03.pw.mjs', c.files, 'by an earlier run'), {
    target: 'J-c-03.pw.mjs',
    mode: 'run',
    why: '1 of its 2 journey file(s) already run by an earlier run on this head (run 1), so this run leaves them out',
  });
  assert.equal(afterReuse('J-a-01.pw.mjs', c.files).mode, 'none');
});

test('#8707 planted: an earlier run that is cancelled, of another pull request, not on this head, not earlier, or with no pick covers nothing', () => {
  const none = (runs, picks, opts) => {
    const c = cover(runs, picks, opts);
    assert.equal(c.full, null);
    assert.equal(c.files.size, 0);
  };
  for (const conclusion of ['cancelled', 'skipped']) none([byPr(1, { conclusion })], { 1: pick('') });
  none([byPr(1, { head_sha: OLD })], { 1: pick('') });
  none([byPr(1)], { 1: pick('', { head: OLD }) });
  none([byPr(1)], { 1: pick('', { pr: 8 }) });
  none([byPr(1)], { 1: pick('', { mode: 'none' }) });
  none([byPr(1)], { 1: { head: HEAD, pr: 7, mode: 'run' } });
  none([byPr(1)], {});
  none([byPr(100)], { 100: pick('') }, { self: 100 });
  none([byPr(101)], { 101: pick('') }, { self: 100 });
  none([byPr(1, { repository: { full_name: 'x/y' } })], { 1: pick('') });
  none([byPr(1, { head_repository: { full_name: 'someone/fork' } })], { 1: pick('') });
  none([byPr(1, { path: '.github/workflows/other.yml' })], { 1: pick('') });
  none([byHand(1, 'Real-app journeys by hand, full')], { 1: pick('') });
  none([byPr(1)], { 1: pick('J-a-01.pw.mjs J-zz-99.pw.mjs') });
  none([byPr(1)], { 1: pick('J-a-01.pw.mjs\nmode=none') });
  none([byPr(1)], { 1: pick('') }, { named: ['J-b-02.pw.mjs'] });
  none([byPr(1)], { 1: pick('', { named: 'J-a-01.pw.mjs' }) }, { named: ['J-a-01.pw.mjs', 'J-b-02.pw.mjs'] });
  none([byPr(1)], { 1: pick('', { named_read: false }) });
  none([byPr(1)], { 1: pick('') }, { named: null });
  const c = cover([byPr(1)], { 1: pick('J-a-01.pw.mjs') });
  assert.deepEqual(afterReuse('', c.files), { target: '', mode: 'run', why: '' });
  const r = byPr(1, { run_started_at: '2026-11-17T01:00:00Z' });
  const art = (created_at, over = {}) => ({ id: 7, name: PICK_ARTIFACT, expired: false, created_at, ...over });
  assert.equal(currentPickArtifact(r, [art('2026-11-17T00:59:59Z')]), null);
  assert.equal(currentPickArtifact(r, [art('2026-11-17T01:00:05Z', { expired: true })]), null);
  assert.equal(currentPickArtifact(r, [art('2026-11-17T01:00:05Z', { name: 'real-app-journeys' })]), null);
  assert.equal(currentPickArtifact(r, [art('2026-11-17T01:00:05Z')]).id, 7);
});

// Catches: a push that changes no file leaving out the journeys an earlier run never ran, because it stopped in setup, so no run
// ever proves them (PR #16401, run 50836923814); pullRunsCover's own tests are handed its picks and never see the artifacts.
test('--reuse: a red run none of whose shards kept a report covers nothing; one whose shard kept one still does', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reuse-'));
  try {
    const file = 'J-cex-spot-01.pw.mjs';
    const pick = JSON.stringify({ head: OLD, pr: 7, mode: 'run', target: file, named: '', named_read: true });
    writeFileSync(join(dir, 'pick.json'), pick);
    execFileSync('zip', ['-qj', join(dir, 'pick.zip'), join(dir, 'pick.json')]);
    const past = run(1, { event: 'pull_request', head_sha: OLD, conclusion: 'failure', run_started_at: '2026-12-21T15:41:50Z' });
    writeFileSync(
      join(dir, 'gh'),
      `#!${process.execPath}
const path = process.argv[3] ?? '';
const say = (x) => process.stdout.write(typeof x === 'string' ? x : JSON.stringify(x));
const all = ['${PICK_ARTIFACT}', 'real-app-journeys', ...(process.env.SHARD ? ['real-app-journeys-shard-1'] : [])];
const arts = (n) => n.map((name, i) => ({ id: i + 1, name, expired: false, created_at: '2026-12-21T15:42:00Z' }));
if (path.endsWith('/zip')) process.stdout.write(require('node:fs').readFileSync('${join(dir, 'pick.zip')}'));
else if (path.includes('/artifacts?name=')) say({ total_count: 1, artifacts: arts(all.slice(0, 1)) });
else if (path.includes('/artifacts?')) say({ total_count: all.length, artifacts: arts(all) });
else if (path.includes('/jobs')) say({ total_count: 0, jobs: [] });
else if (path.includes('head_sha=${OLD}') && path.includes('event=pull_request')) say({ workflow_runs: [${JSON.stringify(past)}] });
else say({ workflow_runs: [] });
`,
      { mode: 0o755 },
    );
    const reuseOf = (SHARD) =>
      JSON.parse(
        execFileSync(process.execPath, [join(ROOT, 'tooling/ci/journey-touch.mjs'), '--reuse'], {
          cwd: ROOT,
          encoding: 'utf8',
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            RUNNER_TEMP: dir,
            GITHUB_REPOSITORY: REPO,
            GITHUB_RUN_ID: '9',
            GH_TOKEN: 'test',
            HEAD_SHA: HEAD,
            PR_NUMBER: '7',
            TARGET: file,
            CARRIED: OLD,
            NAMED: '',
            NAMED_READ: '1',
            SHARD,
          },
        }),
      );
    assert.deepEqual([reuseOf('').mode, reuseOf('').target], ['run', file]);
    assert.equal(reuseOf('1').mode, 'none');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#8707: real-app-journeys.yml runs a draft's journeys from its push, keeps what it runs, and ready never cancels it", () => {
  const t = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8');
  assert.doesNotMatch(t, /pull_request\.draft/, 'no job or group treats a draft differently');
  const keep = t.indexOf('\n      - name: Keep what this run runs\n');
  const touchEnd = t.indexOf('\n  release:\n');
  assert.ok(keep > t.indexOf('\n      - name: Targeted run has its plan\n') && keep < touchEnd, 'the last steps of the touch job');
  assert.match(
    t,
    /- name: Keep what this run runs\n {8}id: keep\n {8}if: github\.event_name == 'pull_request' && steps\.touch\.outputs\.mode == 'run' && steps\.first\.outputs\.deferred != 'true'\n/,
  );
  assert.match(t, /if: steps\.keep\.outcome == 'success'\n {8}continue-on-error: true\n/);
  assert.match(t, /\{ echo "named=\$named"; echo "named_read=1"; \} >> "\$GITHUB_OUTPUT"\n {10}case "\$mode" in/);
  assert.match(
    t,
    new RegExp(
      `if: steps\\.keep\\.outcome == 'success'\\n {8}continue-on-error: true\\n {8}uses: actions/upload-artifact@[0-9a-f]{40} # v[\\d.]+\\n {8}with:\\n {10}name: ${PICK_ARTIFACT}\\n`,
    ),
  );
  assert.match(
    t,
    /\(github\.event_name == 'pull_request' && github\.event\.action == 'ready_for_review'\) && format\('real-app-journeys-ready-\{0\}', github\.run_id\)/,
  );
});

test("real-app-journeys.yml's one-run-per-head step: off a pull request, or when the base copy can't reuse, the pick stands", () => {
  const t = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8');
  const at = t.indexOf('\n        id: touch\n');
  assert.ok(at > 0 && t.indexOf('\n        id: pick\n') < at, 'the step comes after the pick');
  const from = t.indexOf('\n        run: |\n', at) + '\n        run: |\n'.length;
  const lines = [];
  for (const l of t.slice(from).split('\n')) {
    if (l !== '' && !l.startsWith('          ')) break;
    lines.push(l.slice(10));
  }
  const dir = execFileSync('mktemp', ['-d'], { encoding: 'utf8' }).trim();
  try {
    const step = (env) => {
      const out = join(dir, `out-${Math.random().toString(36).slice(2)}`);
      execFileSync('bash', ['-c', lines.join('\n')], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, GITHUB_WORKSPACE: dir, ...env },
      });
      return Object.fromEntries(
        readFileSync(out, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
      );
    };
    const pick = { MODE: 'run', TARGET: 'J-a-01.pw.mjs' };
    assert.deepEqual(step({ ...pick, EVENT: 'push' }), { mode: 'run', target: 'J-a-01.pw.mjs' });
    assert.deepEqual(step({ ...pick, EVENT: 'pull_request' }), { mode: 'run', target: 'J-a-01.pw.mjs' });
    const base = join(dir, '.base/tooling/ci');
    mkdirSync(base, { recursive: true });
    const says = (json) => writeFileSync(join(base, 'journey-touch.mjs'), `console.log(${JSON.stringify(JSON.stringify(json))})`);
    says({ target: '', mode: 'none', why: 'covered' });
    assert.deepEqual(step({ ...pick, EVENT: 'pull_request' }), { mode: 'none', target: '', waits: '' });
    says({ target: '', mode: 'none', why: 'carried', waits: [45963553721] });
    assert.deepEqual(step({ ...pick, EVENT: 'pull_request' }), { mode: 'none', target: '', waits: '45963553721' });
    says({ target: '', mode: 'none', why: 'carried', waits: ['1; rm -rf /', 7] });
    assert.deepEqual(step({ ...pick, EVENT: 'pull_request' }), { mode: 'none', target: '', waits: '7' });
    says({ target: 'J-a-01.pw.mjs\nmode=none', mode: 'run', why: '' });
    assert.deepEqual(step({ ...pick, EVENT: 'pull_request' }), { mode: 'run', target: 'J-a-01.pw.mjs' });
    says({ target: '', mode: 'full', why: '' });
    assert.deepEqual(step({ ...pick, EVENT: 'pull_request' }), { mode: 'run', target: 'J-a-01.pw.mjs' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.match(t, /\nrun-name: \$\{\{ github\.event_name == 'workflow_dispatch' && format\('Real-app journeys by hand, \{0\}'/);
});

// Catches: a re-run attempt re-picking a moved pull request (or reading a forged or foreign marked line), so it runs other walks
// while a later run left its 202 files to it and the seal finds them nowhere; only the workflow's bash steps run together show it.
test('PR #15223, run 48900467494: a re-run attempt runs the 202 files its first attempt kept, never a new pick of the moved pull request', () => {
  const t = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8');
  const stepScript = (id) => {
    const at = t.indexOf(`\n        id: ${id}\n`);
    assert.ok(at > 0, `the ${id} step`);
    const from = t.indexOf('\n        run: |\n', at) + '\n        run: |\n'.length;
    const lines = [];
    for (const l of t.slice(from).split('\n')) {
      if (l !== '' && !l.startsWith('          ')) break;
      lines.push(l.slice(10));
    }
    return lines.join('\n');
  };
  const files = [...walksHere()].sort();
  assert.ok(files.length >= 202, 'the checkout has 202 journey files to pick');
  const first = files.slice(0, 202).join(' ');
  const SHA = '8cd4856b5cda45287893ff931b18a4e87b7dfc00';
  const RUN = 48900467494;
  const dir = execFileSync('mktemp', ['-d'], { encoding: 'utf8' }).trim();
  const bash = (script, env) => {
    const out = join(dir, `out-${Math.random().toString(36).slice(2)}`);
    writeFileSync(out, '');
    const said = execFileSync('bash', ['-e', '-c', script], {
      encoding: 'utf8',
      cwd: dir,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, GITHUB_WORKSPACE: dir, RUNNER_TEMP: dir, ...env },
    });
    const outputs = Object.fromEntries(
      readFileSync(out, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
    return { said, outputs };
  };
  try {
    const kept = bash(stepScript('keep'), {
      HEAD_SHA: SHA,
      PR_NUMBER: '15223',
      TARGET: first,
      NAMED: 'J-agents-21.pw.mjs',
      NAMED_READ: '1',
      GITHUB_RUN_ID: String(RUN),
    }).said;
    const line = kept.split('\n').find((l) => l.startsWith(`${KEPT_MARK} ${RUN}: `));
    assert.ok(line, 'the keep step prints the pick on one marked line');
    const forged = `${KEPT_MARK} ${RUN}: ${JSON.stringify({ head: SHA, pr: 15223, mode: 'run', target: files[0], named: '', named_read: true })}`;
    const log = [
      `2026-12-11T23:45:30.1000000Z   BODY: ${forged}`,
      `2026-12-11T23:45:30.2000000Z ${forged}`,
      ...kept.split('\n').map((l) => `2026-12-11T23:46:10.0000000Z ${l}`),
    ].join('\n');
    const journeyFiles = new Set(files);
    const want = { mode: 'run', target: first, named: 'J-agents-21.pw.mjs', named_read: true };
    assert.deepEqual(rerunPick(log, { runId: RUN, sha: SHA, pr: 15223, journeyFiles }), want, "the last marked line, the keep step's own");
    assert.equal(
      rerunPick(log, { runId: RUN, sha: '9197b9fcc12ef7f091568ec793405b46ebfce686', pr: 15223, journeyFiles }),
      null,
      'another head',
    );
    assert.equal(rerunPick(log, { runId: RUN, sha: SHA, pr: 15224, journeyFiles }), null, 'another pull request');
    assert.equal(rerunPick(log, { runId: RUN + 1, sha: SHA, pr: 15223, journeyFiles }), null, 'another run');
    assert.equal(
      rerunPick(log, { runId: RUN, sha: SHA, pr: 15223, journeyFiles: new Set(files.slice(1)) }),
      null,
      'a file not at this checkout',
    );
    assert.equal(
      rerunPick(`2026-12-11T23:45:30.1000000Z   BODY: ${forged}`, { runId: RUN, sha: SHA, pr: 15223, journeyFiles }),
      null,
      'text inside a line',
    );
    assert.equal(rerunPick('', { runId: RUN, sha: SHA, pr: 15223, journeyFiles }), null, 'no kept pick');

    const base = join(dir, '.base/tooling/ci');
    mkdirSync(base, { recursive: true });
    const stub = (keptJson) =>
      writeFileSync(
        join(base, 'journey-touch.mjs'),
        `const a = process.argv[2];
if (a === '--kept') { if (${JSON.stringify(keptJson)} === null) process.exit(1); console.log(JSON.stringify(${JSON.stringify(keptJson)})); }
else if (a === '--fallback') console.log('J-cex-spot-01.pw.mjs J-p2p-01.pw.mjs');
else if (a === '--reuse') console.log(JSON.stringify({ mode: 'none', target: '', why: 'every file already run by an earlier run' }));
else process.exit(1);`,
      );
    const pickEnv = (attempt) => ({
      GITHUB_REF: 'refs/pull/15223/merge',
      EVENT: 'pull_request',
      SAME_REPO: 'true',
      PR: '15223',
      PR_NUMBER: '15223',
      HEAD_SHA: SHA,
      GITHUB_RUN_ID: String(RUN),
      GITHUB_RUN_ATTEMPT: String(attempt),
    });
    stub({ ...want, why: 'kept' });
    const re = bash(stepScript('pick'), pickEnv(3)).outputs;
    assert.deepEqual(
      re,
      { mode: 'run', target: first, named: 'J-agents-21.pw.mjs', named_read: '1', kept: '1' },
      'attempt 3 runs the 202 files',
    );
    const touch = bash(stepScript('touch'), { EVENT: 'pull_request', MODE: re.mode, TARGET: re.target, KEPT: re.kept }).outputs;
    assert.deepEqual(touch, { mode: 'run', target: first });
    stub(null);
    for (const attempt of [1, 3]) {
      const fresh = bash(stepScript('pick'), pickEnv(attempt)).outputs;
      assert.equal(fresh.kept, undefined, `attempt ${attempt} keeps nothing`);
      assert.deepEqual([fresh.mode, fresh.target], ['run', 'J-cex-spot-01.pw.mjs J-p2p-01.pw.mjs']);
    }
    stub({ ...want, target: `${files[0]}; rm -rf /`, why: 'kept' });
    assert.equal(bash(stepScript('pick'), pickEnv(3)).outputs.kept, undefined, 'a kept target that is not file names is not used');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('15 Nov: a run by hand that names one file of a journey runs every file of it (run 43637111867)', () => {
  const head = new Set(['J-derivatives-01.pw.mjs', 'J-derivatives-01-venue.pw.mjs', 'J-derivatives-02.pw.mjs', 'J-bank-13.pw.mjs']);
  assert.equal(dispatchTarget('J-derivatives-01.pw.mjs', head), 'J-derivatives-01-venue.pw.mjs J-derivatives-01.pw.mjs');
  assert.equal(dispatchTarget('J-derivatives-01-venue.pw.mjs', head), 'J-derivatives-01-venue.pw.mjs J-derivatives-01.pw.mjs');
  assert.equal(
    dispatchTarget('J-bank-13.pw.mjs, J-derivatives-01.pw.mjs', head),
    'J-bank-13.pw.mjs J-derivatives-01-venue.pw.mjs J-derivatives-01.pw.mjs',
  );
  assert.equal(dispatchTarget('J-derivatives-02.pw.mjs', head), 'J-derivatives-02.pw.mjs', 'a one-file journey stays one file');
  assert.equal(dispatchTarget('nope.txt', head), 'nope.txt', 'a name that is no journey file stays, so the run refuses it');
  assert.equal(dispatchTarget('', head), '');
  const real = new Set(readdirSync(join(ROOT, 'apps/customer/tests/real-app')));
  assert.equal(
    dispatchTarget('J-derivatives-01-venue.pw.mjs', real),
    'J-derivatives-01-custodial.pw.mjs J-derivatives-01-hl-orders-venue.pw.mjs J-derivatives-01-hl-venue.pw.mjs J-derivatives-01-venue.pw.mjs',
  );
});

test('20 Nov: a run by hand given a bare journey id runs every file of that journey (run 44808167679, #9286)', () => {
  const head = new Set(['J-cex-spot-10.pw.mjs', 'J-cex-spot-10-venue.pw.mjs', 'J-home-ia-01-venue.pw.mjs', 'J-bank-13.pw.mjs']);
  assert.equal(dispatchTarget('J-cex-spot-10', head), 'J-cex-spot-10-venue.pw.mjs J-cex-spot-10.pw.mjs');
  assert.equal(dispatchTarget('J-bank-13 J-cex-spot-10', head), 'J-bank-13.pw.mjs J-cex-spot-10-venue.pw.mjs J-cex-spot-10.pw.mjs');
  assert.equal(dispatchTarget('J-home-ia-01', head), 'J-home-ia-01-venue.pw.mjs', 'an id whose only file is a part file');
  assert.equal(dispatchTarget('J-nope-01', head), 'J-nope-01', 'an id with no file at the head stays, so the run refuses it');
  assert.equal(dispatchTarget('J-cex-spot-10', null), 'J-cex-spot-10', 'the head unknown: the input as given');
  const real = new Set(readdirSync(join(ROOT, 'apps/customer/tests/real-app')));
  assert.equal(dispatchTarget('J-cex-spot-10', real), 'J-cex-spot-10-custodial.pw.mjs J-cex-spot-10-venue.pw.mjs J-cex-spot-10.pw.mjs');
});

test("real-app-journeys.yml: a pull request's run is never the full suite", () => {
  const t = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8');
  assert.doesNotMatch(t, /scope=full/, 'no full scope for a pull request');
  assert.doesNotMatch(t, /journey-retries/, 'the retries of a full pull-request run are gone with it');
  assert.match(t, /only\+=\(--pull\)/, 'the planner caps a pull request at PR_MAX_SHARDS');
  assert.match(t, /a pull request's journeys run is never the full suite/, 'an empty target on a pull request fails the touch job');
  assert.match(t, /journey-touch\.mjs" --fallback/, 'what cannot be judged runs every critical flow');
  const pick = t.slice(t.indexOf('- name: What this run runs'), t.indexOf('- name: One journeys run per head'));
  assert.doesNotMatch(pick.slice(pick.indexOf('if [ "$SAME_REPO" != true ]')), /echo "mode=run"; echo "target="; \}/);
});

test('#9255 (20 Nov 2026): a re-run of failed jobs keeps the pick its touch job made; a re-run of every job does not', () => {
  const r = { id: 44764109468, created_at: '2026-11-20T15:31:24Z', run_started_at: '2026-11-20T16:04:10Z', run_attempt: 2 };
  const pick = { id: 1, name: PICK_ARTIFACT, expired: false, created_at: '2026-11-20T15:32:02Z' };
  const jobs = [
    { name: 'Journeys (shard 5 of 17)', started_at: '2026-11-20T16:04:17Z' },
    { name: 'What this run runs', started_at: '2026-11-20T15:31:27Z' },
  ];
  assert.equal(touchStarted(jobs), '2026-11-20T15:31:27Z');
  assert.equal(currentPickArtifact(r, [pick], touchStarted(jobs))?.id, 1, 'the failed-jobs re-run keeps its pick');
  const again = [{ name: 'What this run runs', started_at: '2026-11-20T16:04:12Z' }];
  assert.equal(currentPickArtifact(r, [pick], touchStarted(again)), null);
  assert.equal(currentPickArtifact(r, [pick, { ...pick, id: 2, created_at: '2026-11-20T16:04:40Z' }], touchStarted(again))?.id, 2);
  assert.equal(touchStarted(null), null);
  assert.equal(currentPickArtifact(r, [pick], null), null);
});

test('#14603: the pick reads the pull request as it is now, never the event count a base change leaves stale', async () => {
  const wf = readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(wf, /pull_request\.changed_files/);
  assert.match(wf, /journey-touch\.mjs" --pull-files "\$PR" "\$list"/);
  const { pullPaths } = await import('./journey-touch.mjs');
  assert.equal(typeof pullPaths, 'function', 'journey-touch.mjs reads the pull request through pullPaths');
  const sha = 'a'.repeat(40);
  const listing = [{ filename: 'a.ts' }, { filename: 'b.ts', previous_filename: 'old-b.ts' }, { filename: 'c.ts' }];
  const fake =
    ({ head = sha, files = listing } = {}) =>
    async (path) => {
      if (path === '/repos/o/r/pulls/7') return { head: { sha: head }, changed_files: 26 };
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1]);
      return files.slice((page - 1) * 100, page * 100);
    };
  assert.deepEqual(await pullPaths(fake(), 'o/r', 7, sha), ['a.ts', 'b.ts', 'old-b.ts', 'c.ts']);
  await assert.rejects(pullPaths(fake({ head: 'b'.repeat(40) }), 'o/r', 7, sha), /not this run's checkout/);
  await assert.rejects(pullPaths(fake(), 'o/r', 7, ''), /not this run's checkout/);
  const many = Array.from({ length: 3000 }, (_, i) => ({ filename: `f${i}.ts` }));
  await assert.rejects(pullPaths(fake({ files: many }), 'o/r', 7, sha), /3,000 files/);
});
