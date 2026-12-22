import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CANARY,
  CRITICAL,
  journeyOf,
  prPick,
  DOCS_READ,
  FACTORY_SCRIPTS,
  HELPER,
  STACK_CANARY,
  JOURNEY_CI,
  JUDGE_ONLY,
  ROOT_DEPLOY_FILE,
  RUN_FILE,
  STACK_FILE,
  UNPLACED,
  PICK_ARTIFACT,
  afterReuse,
  applyScopedReuse,
  checkoutJourneyTexts,
  currentPickArtifact,
  firstPullRunAt,
  touchStarted,
  pullRunsCover,
  dispatchTarget,
  reusableRuns,
  journeyTouch,
  namedInputs,
  namedJourneyIds,
  pathKind,
  stackImporters,
  CRATE,
  PR_MAX_FILES,
  pullPick,
  ranChanged,
  roomReach,
  unnarrowed,
  DISPATCH_GROUP_MAX,
  dispatchGroup,
  KEPT_MARK,
  checkoutJourneyFiles,
  rerunPick,
} from './journey-touch.mjs';
import { mapChosenAt } from './journey-seal.mjs';
import { JOURNEYS_WORKFLOW, JOURNEY_TEST, isSharedSetup, judgeTouchedRun, sealPull } from './journey-seal.mjs';
import { headWanted, importTargets, isTest, reachSelect } from './journey-reach-map.mjs';
process.env.PR_JOURNEYS = 'all';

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

test('pathKind: what needs the full run, what touches only its own journey file, and what touches none', () => {
  for (const p of [
    'tooling/scripts/local-test-market.mjs',
    'tooling/scripts/local-test-world.mjs',
    'tooling/scripts/journey-world.mjs',
    'tooling/scripts/local-founder-seed.mjs',
    'tooling/scripts/journey-shards.mjs',
    'apps/customer/tests/real-app/world-restore.mjs',
    'apps/customer/tests/real-app/journey.mjs',
    'apps/customer/tests/real-app/real-app.playwright.config.mjs',
    'apps/customer/tests/real-app/sub/J-bank-13.pw.mjs',
    '.github/workflows/real-app-journeys.yml',
    '.github/actions/test-infra/action.yml',
    'docs/roadmap/journeys.json',
    'docs/runbooks/INCIDENT-MONEY-PATH-RUNBOOK.md',
    'tooling/profiles/test-owner-values/trade.json',
    'pnpm-lock.yaml',
    'package.json',
    'docker-compose.apps.yml',
    '.env.example',
    'services/svc-bank/src/cards.ts',
    'services/svc-bank/package.json',
    'apps/customer/src/features/more/Support.tsx',
    'apps/customer/src/styles.css',
    'apps/admin/app/page.tsx',
    'packages/ledger-client/src/recipes.ts',
    'packages/ui/src/tokens.ts',
    'services/svc-protocol/contracts/out/TestToken.json',
    'docs/runbooks/INCIDENT-MONEY-PATH-RUNBOOK.md',
    'somewhere/new.txt',
  ])
    assert.equal(pathKind(p).kind, 'full', p);
  for (const p of [
    '.github/workflows/ci.yml',
    '.github/CODEOWNERS',
    'tooling/ci/ci-review.mjs',
    'tooling/ci/gates.mjs',
    'services/svc-bank/src/cards.test.ts',
    'apps/customer/src/features/more/Support.test.tsx',
    'packages/money-math/src/add.spec.ts',
    'AGENTS.md',
    'CLAUDE.md',
    'README.md',
    'docs/ci/checks-counted-2026-11-09.md',
    'docs/ARCHITECTURE.md',
    'docs/adr/2026-08-04-bank-vertical-law.md',
  ])
    assert.equal(pathKind(p).kind, 'none', p);
  for (const p of ['docs/roadmap/journeys.json', 'docs/runbooks/other.md', 'docs/RUNNING.md', 'docs/audits/a.md'])
    assert.equal(pathKind(p).kind, 'full', p);
  assert.equal(pathKind('docs/RUNNING.md.bak').kind, 'none', 'a listed file covers only itself');
  for (const p of ['docs/runbooks/INCIDENT-MONEY-PATH-RUNBOOK.md', 'docs/roadmap/x.md', 'apps/customer/public/developers/index.md'])
    assert.equal(pathKind(p).kind, 'full', p);
  assert.deepEqual(pathKind('apps/customer/tests/real-app/J-bank-13.pw.mjs'), { kind: 'file', file: 'J-bank-13.pw.mjs' });
  assert.deepEqual(pathKind('apps/customer/tests/real-app/J-ops-console-02-documents.pw.mjs'), {
    kind: 'file',
    file: 'J-ops-console-02-documents.pw.mjs',
  });
  assert.deepEqual(pathKind('packages/venue-hyperliquid/recordings/J-cex-spot-04-hl-venue.json'), {
    kind: 'file',
    file: 'J-cex-spot-04-hl-venue.pw.mjs',
  });
  for (const p of ['packages/venue-hyperliquid/recordings/order-btc-perp.json', 'packages/venue-hyperliquid/recordings/J-x-venue.ts'])
    assert.equal(pathKind(p).kind, 'full', p);
  assert.deepEqual(
    journeyTouch([
      'packages/venue-hyperliquid/recordings/J-cex-spot-04-hl-venue.json',
      'packages/venue-hyperliquid/recordings/J-derivatives-01-hl-venue.json',
    ]).files,
    ['J-cex-spot-04-hl-venue.pw.mjs', 'J-derivatives-01-hl-venue.pw.mjs'],
  );
  assert.equal(pathKind('apps/customer/tests/real-app/look-sweep-390.pw.mjs').kind, 'full');
  assert.equal(pathKind('apps/customer/tests/real-app/look-sweep-390.pw.mjs').sweep, 'look-sweep-390.pw.mjs');
  assert.equal(pathKind('apps/customer/tests/real-app/registry-blockers.pw.mjs').kind, 'full');
});

test('a path with a control character is full and is printed without it (no workflow command from a file name)', () => {
  const evil = 'apps/customer/tests/real-app/J-a-01\n::error::x.pw.mjs';
  assert.equal(pathKind(evil).kind, 'full');
  const t = journeyTouch([evil]);
  assert.equal(t.mode, 'full');
  assert.equal(t.full[0].path.includes('\n'), false);
});

test('journeyTouch: the most demanding path decides; a removed journey file runs nothing', () => {
  assert.deepEqual(journeyTouch(['.github/workflows/ci.yml']), { mode: 'none', full: [], files: [] });
  assert.deepEqual(journeyTouch([]), { mode: 'none', full: [], files: [] });
  const two = journeyTouch([
    'apps/customer/tests/real-app/J-bank-14.pw.mjs',
    'apps/customer/tests/real-app/J-bank-13.pw.mjs',
    'tooling/ci/gates.mjs',
  ]);
  assert.deepEqual([two.mode, two.files], ['files', ['J-bank-13.pw.mjs', 'J-bank-14.pw.mjs']]);
  const mixed = journeyTouch(['apps/customer/tests/real-app/J-bank-13.pw.mjs', 'services/svc-bank/src/cards.ts']);
  assert.equal(mixed.mode, 'full', 'a journey test with the product code it proves needs the full run');
  assert.deepEqual(
    mixed.full.map((x) => x.path),
    ['services/svc-bank/src/cards.ts'],
  );
  const gone = journeyTouch(['apps/customer/tests/real-app/J-old-01.pw.mjs'], () => false);
  assert.deepEqual(gone, { mode: 'none', full: [], files: [] }, 'a file the head removed has nothing to run');
  const renamed = journeyTouch(['apps/customer/tests/real-app/J-a-01.pw.mjs', 'apps/customer/tests/real-app/J-a-01-x.pw.mjs'], (f) =>
    f.endsWith('-x.pw.mjs'),
  );
  assert.deepEqual(renamed.files, ['J-a-01-x.pw.mjs']);
});

test('every SHARED_SETUP path is full, and RUN_FILE never takes a shared helper', () => {
  for (const f of execFileSync('git', ['ls-files', 'apps/customer/tests/real-app', 'tooling/scripts'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter(Boolean)) {
    if (isSharedSetup(f)) assert.equal(pathKind(f).kind, 'full', f);
    if (RUN_FILE.test(f)) assert.equal(isSharedSetup(f), false, f);
  }
});

function journeysRunSurface() {
  const ls = (...p) =>
    execFileSync('git', ['ls-files', ...p], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      .split('\n')
      .filter(Boolean);
  const wf = readFileSync(join(ROOT, JOURNEYS_WORKFLOW), 'utf8');
  const actions = ls('.github/actions');
  const named = new Set();
  for (const t of [wf, ...actions.map((a) => readFileSync(join(ROOT, a), 'utf8'))])
    for (const m of t.matchAll(/(?:tooling|\.github|apps|services|packages)\/[A-Za-z0-9_./-]+/g)) {
      const p = m[0].replace(/[.]+$/, '');
      if (existsSync(join(ROOT, p)) && !p.endsWith('/')) named.add(p);
    }
  const roots = [...ls('apps/customer/tests/real-app'), JOURNEYS_WORKFLOW, ...actions, ...named, ...JOURNEY_CI];
  const seen = new Set();
  const queue = [...roots];
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    if (!/\.(m?js|ts|tsx|cjs)$/.test(f) || !existsSync(join(ROOT, f))) continue;
    const text = readFileSync(join(ROOT, f), 'utf8');
    for (const m of text.matchAll(/(?:from\s+|import\(\s*|new URL\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const to = normalize(join(dirname(f), m[1]));
      if (!to.startsWith('..') && existsSync(join(ROOT, to))) queue.push(relative('.', to));
    }
  }
  return seen;
}

test('drift: every tooling/ci and .github file the journeys run executes or reads is full, never none', () => {
  const surface = journeysRunSurface();
  const ci = [...surface].filter((f) => f.startsWith('tooling/ci/') || f.startsWith('.github/'));
  assert.ok(ci.includes('tooling/ci/journey-verdict.mjs'), 'the surface reaches the verdict (sanity)');
  assert.ok(ci.includes('.github/actions/test-infra/action.yml') || ci.some((f) => f.startsWith('.github/actions/')), 'and the actions');
  for (const f of ci) {
    const k = pathKind(f).kind;
    if (JUDGE_ONLY.includes(f)) assert.equal(k, 'judge', f);
    else assert.equal(k, 'full', `${f} is part of the journeys run but would touch no journey`);
  }
  for (const f of surface) if (/^(apps|services|packages)\//.test(f)) assert.notEqual(pathKind(f).kind, 'none', f);
});

test('drift, planted: a CI file outside JOURNEY_CI is none, so the drift check above would catch an import of it', () => {
  assert.equal(pathKind('tooling/ci/new-helper.mjs').kind, 'none');
  assert.equal(JOURNEY_CI.includes('tooling/ci/new-helper.mjs'), false);
});

const codeOf = (f, text) =>
  /\.(m?[jt]sx?|cjs|mts|ya?ml|sh)$/.test(f) || !/\.[a-z]+$/i.test(f)
    ? text
        .split('\n')
        .map((l) =>
          l
            .replace(/^\s*(\/\/|\*|\/\*|#).*$/, '')
            .replace(/\s\/\/.*$/, '')
            .replace(/\s#\s.*$/, ''),
        )
        .join('\n')
    : text;

const names = (text, s) => {
  const rel = s.slice('tooling/scripts/'.length);
  const esc = (x) => x.replace(/[.]/g, '\\.');
  return new RegExp(`(?<![\\w.-])(${esc(rel)}|${esc(rel.split('/').pop())})(?![\\w-])`).test(text);
};

let reachedOnce;
function scriptsReached() {
  reachedOnce ??= scanScripts();
  return reachedOnce;
}

function scanScripts(read = (f) => readFileSync(join(ROOT, f), 'utf8')) {
  const all = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter(Boolean);
  const scripts = all.filter((f) => f.startsWith('tooling/scripts/'));
  const unit = (f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) && !f.startsWith('apps/customer/tests/real-app/');
  const roots = all.filter(
    (f) =>
      f === JOURNEYS_WORKFLOW ||
      f.startsWith('.github/actions/') ||
      (/^(apps|services|packages)\//.test(f) && !unit(f)) ||
      /^(turbo\.json|pnpm-workspace\.yaml|docker-compose[^/]*\.ya?ml|Dockerfile[^/]*|\.env\.example)$/.test(f) ||
      /^tooling\/(profiles|infra)\//.test(f) ||
      JOURNEY_CI.includes(f) ||
      isSharedSetup(f),
  );
  const byName = new Map();
  for (const sc of scripts)
    for (const n of [sc.slice('tooling/scripts/'.length), sc.split('/').pop()]) byName.set(n, [...(byName.get(n) ?? []), sc]);
  const alt = [...byName.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.]/g, '\\.'));
  const anyName = new RegExp(`(?<![\\w.-])(${alt.join('|')})(?![\\w-])`, 'g');
  const pnpm = JSON.parse(read('package.json')).scripts ?? {};
  const queue = [...roots];
  const runScript = (n) => {
    for (const k of [`pre${n}`, n, `post${n}`]) if (pnpm[k]) queue.push(`pnpm:${k}`);
  };
  for (const n of ['preinstall', 'install', 'postinstall', 'prepare']) runScript(n);
  const reached = new Map();
  const seen = new Set();
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    let text;
    try {
      text = f.startsWith('pnpm:') ? pnpm[f.slice(5)] : statSync(join(ROOT, f)).isFile() ? codeOf(f, read(f)) : '';
      if (f === 'tooling/ci/journey-touch.mjs') text = text.replace(/export const FACTORY_SCRIPTS = \[[^\]]*\];/, '');
    } catch {
      text = '';
    }
    for (const m of text.matchAll(anyName))
      for (const sc of byName.get(m[1]))
        if (!reached.has(sc)) {
          reached.set(sc, f);
          queue.push(sc);
        }
    for (const m of text.matchAll(/\bpnpm(?:\s+-\S+)*(?:\s+run)?(?:\s+-\S+)*\s+([\w:.][\w:.-]*)/g)) runScript(m[1]);
  }
  return { reached, seen };
}

test('FACTORY_SCRIPTS: nothing the journeys run, the stack or the app build reaches any of them, so they run no journeys', () => {
  const { reached, seen } = scriptsReached();
  assert.ok(seen.size > 1000, `followed the journeys run, the stack and the app sources (${seen.size})`);
  for (const s of [
    'tooling/scripts/local-test-stack.mjs',
    'tooling/scripts/roadmap.mjs',
    'tooling/scripts/journey-fund.mjs',
    'tooling/scripts/local-founder-seed.mjs',
    'tooling/scripts/owner-settings.mjs',
  ])
    assert.ok(reached.has(s), `the scan reaches ${s}`);
  const wrong = FACTORY_SCRIPTS.filter((s) => reached.has(s)).map((s) => `${s} (reached from ${reached.get(s)})`);
  assert.deepEqual(wrong, [], 'a listed factory script is reached by the journeys run, the stack or the app build');
  for (const s of FACTORY_SCRIPTS) {
    assert.ok(existsSync(join(ROOT, s)), `${s} exists`);
    assert.ok(!/\.d\.[cm]?ts$|\/fixtures\//.test(s), `${s}: type declarations and fixtures stay full`);
    assert.equal(pathKind(s).kind, 'none', s);
  }
});

test('FACTORY_SCRIPTS, planted: a script the run reaches, a new script and the app build’s inputs stay full', () => {
  assert.equal(names(codeOf('a.mjs', "import { x } from '../../tooling/scripts/ci-checks.mjs';"), 'tooling/scripts/ci-checks.mjs'), true);
  assert.equal(names(codeOf('a.mjs', "spawn('node', [join(dir, 'ci-checks.mjs')]);"), 'tooling/scripts/ci-checks.mjs'), true);
  assert.equal(names(codeOf('a.yml', 'run: node tooling/scripts/ci-checks.mjs'), 'tooling/scripts/ci-checks.mjs'), true);
  assert.equal(
    names(codeOf('a.ts', ' * the pre-push hook picks (tooling/scripts/ci-checks.mjs `ruleTest`).'), 'tooling/scripts/ci-checks.mjs'),
    false,
  );
  assert.equal(names(codeOf('a.ts', "x('my-ci-checks.mjs')"), 'tooling/scripts/ci-checks.mjs'), false);
  for (const p of [
    'tooling/scripts/local-test-stack.mjs',
    'tooling/scripts/journey-fund.mjs',
    'tooling/scripts/journey-fund.d.mts',
    'tooling/scripts/look-codemod.mjs',
    'tooling/scripts/sdk-from-openapi.ts',
    'tooling/scripts/fixtures/fail-fast-retries/plain.pw.mjs',
    'tooling/scripts/new-tool.mjs',
    'tooling/scripts/ci-checks.mjs.bak',
  ])
    assert.equal(pathKind(p).kind, 'full', p);
});

test('git hooks run no journeys: nothing the journeys run executes commits, pushes or reads .githooks', () => {
  const { seen } = scriptsReached();
  const hits = [];
  for (const f of seen) {
    if (f.startsWith('pnpm:') || !/\.(m?[jt]sx?|cjs|mts|ya?ml|sh)$/.test(f) || !existsSync(join(ROOT, f))) continue;
    const code = codeOf(f, readFileSync(join(ROOT, f), 'utf8'));
    if (
      /\.githooks|\bgit(\s+(-C|-c)\s+\S+|\s+--?[\w-]+(=\S+)?)*\s+(commit|push)\b|['"`]git['"`]\s*,\s*\[[^\]]*['"`](commit|push)['"`]/.test(
        code,
      )
    )
      hits.push(f);
  }
  const KNOWN = ['tooling/ci/journey-touch.mjs', 'tooling/ci/journeys-revert.mjs'];
  assert.deepEqual(hits.sort(), KNOWN, 'a file the journeys run executes commits, pushes or reads a git hook');
  const wf = readFileSync(join(ROOT, JOURNEYS_WORKFLOW), 'utf8');
  assert.deepEqual(
    [...new Set([...wf.matchAll(/journeys-revert\.mjs (\w+)/g)].map((m) => m[1]))],
    ['early'],
    'the journeys run starts the revert, never pushes it',
  );
  assert.deepEqual(readdirSync(join(ROOT, '.githooks')).sort(), ['pre-commit', 'pre-push'], 'only the commit and push hooks exist');
  assert.equal(pathKind('.githooks/pre-push').kind, 'none');
  assert.equal(pathKind('.githooks/pre-commit').kind, 'none');
});

test('a factory-only pull request (#8284’s file set) runs no journeys; app code or a journey file beside it still runs them', () => {
  const factory = [
    '.githooks/pre-commit',
    '.githooks/pre-push',
    '.github/workflows/ci.yml',
    'AGENTS.md',
    'tooling/scripts/pre-push-changed.mjs',
    'tooling/scripts/pre-push-changed.test.mjs',
    'tooling/scripts/pre-push-hook.test.mjs',
  ];
  assert.deepEqual(journeyTouch(factory), { mode: 'none', full: [], files: [] });
  const app = journeyTouch([...factory, 'apps/customer/src/features/more/Support.tsx']);
  assert.equal(app.mode, 'full', 'app code beside factory files needs the full run');
  assert.deepEqual(
    app.full.map((x) => x.path),
    ['apps/customer/src/features/more/Support.tsx'],
  );
  const journey = journeyTouch([...factory, 'apps/customer/tests/real-app/J-bank-13.pw.mjs']);
  assert.deepEqual([journey.mode, journey.files], ['files', ['J-bank-13.pw.mjs']], 'a journey file beside them runs that journey');
  const helper = journeyTouch([...factory, 'apps/customer/tests/real-app/journey.mjs']);
  assert.equal(helper.mode, 'full', 'a journey helper beside them needs the full run');
  const stack = journeyTouch([...factory, 'tooling/scripts/local-test-stack.mjs']);
  assert.equal(stack.mode, 'full', 'the stack beside them needs the full run');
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
const canaryRun = { states: {}, ran: CANARY };

test('planted 1: a shared-setup pull request whose run misses its bounded set fails the seal; with the set run clean it passes, and no full run is asked for', async () => {
  const files = ['tooling/scripts/local-test-market.mjs'];
  const bad = await seal({ files, runs: [run(1)], reports: { 1: partial } });
  assert.equal(bad.ok, false);
  assert.equal(bad.fullOk, false);
  assert.match(bad.lines.join('\n'), /no finished Real-app journeys run on this exact head ran [^;]*J-cex-spot-01\.pw\.mjs/);
  const good = await seal({ files, runs: [run(1)], reports: { 1: canaryRun } });
  assert.equal(good.ok, true, good.lines.join('\n'));
  assert.doesNotMatch(good.lines.join('\n'), /full run: /);
});

test('planted 2: a product pull request whose run misses a journey it touches fails the seal; with every one run it passes', async () => {
  const product = ['services/svc-bank/src/cards.ts', 'apps/customer/src/features/bank/Cards.tsx'];
  const bad = await seal({
    title: 'svc-bank: cards (J-bank-13 #1 #2)',
    files: product,
    runs: [run(1)],
    reports: { 1: { ...partial, states: { 'J-bank-13#1': 'passed', 'J-bank-13#2': 'passed' } } },
  });
  assert.equal(bad.ok, false, 'green named steps in a targeted run do not cover the bounded set product code runs');
  assert.equal(bad.stepsOk, true);
  assert.equal(bad.fullOk, false);
  assert.match(bad.lines.join('\n'), /no recorded run narrows/);
  const good = await seal({
    title: 'svc-bank: cards (J-bank-13 #1 #2)',
    files: product,
    runs: [run(1)],
    reports: { 1: { ...canaryRun, states: { 'J-bank-13#1': 'passed', 'J-bank-13#2': 'passed' } } },
  });
  assert.equal(good.ok, true, good.lines.join('\n'));
  const tests = ['apps/customer/tests/real-app/J-bank-13.pw.mjs', 'apps/customer/tests/real-app/J-bank-14.pw.mjs'];
  const states = { 'J-bank-13#1': 'passed', 'J-bank-13#2': 'passed', 'J-bank-14#1': 'passed' };
  const missed = await seal({
    title: 'test(journeys): J-bank-13 #1, J-bank-14 #1',
    files: tests,
    runs: [run(1)],
    reports: { 1: { states, ran: ['J-bank-13.pw.mjs'] } },
  });
  assert.equal(missed.ok, false, 'a run that missed a touched journey file fails');
  assert.match(missed.lines.join('\n'), /no finished Real-app journeys run on this exact head ran J-bank-14\.pw\.mjs/);
  const both = await seal({
    title: 'test(journeys): J-bank-13 #1, J-bank-14 #1',
    files: tests,
    runs: [run(1)],
    reports: { 1: { states, ran: ['J-bank-13.pw.mjs', 'J-bank-14.pw.mjs'] } },
  });
  assert.equal(both.ok, true, both.lines.join('\n'));
});

const HEAD_FILES = new Set(['J-bank-13.pw.mjs', 'J-bank-14.pw.mjs', 'J-wallet-05.pw.mjs', 'J-agents-12.pw.mjs']);
const ALWAYS_MAP = { mode: 'reach', full: { 'J-agents-12.pw.mjs': 'no run speaks for it', 'J-gone-01.pw.mjs': 'removed since' } };
const namedIo = { journeyFiles: async () => HEAD_FILES, reachMap: async () => ALWAYS_MAP };
const product = ['services/svc-bank/src/cards.ts', 'apps/customer/src/features/bank/Cards.tsx'];

test('journeyTouch, named: product code runs the named journey only, not the always-run list; another full path or no name stays full', () => {
  const named = namedInputs({
    ids: namedJourneyIds({ title: 'svc-bank: cards (J-bank-13 #1 #2)' }),
    journeyFiles: HEAD_FILES,
    map: ALWAYS_MAP,
  });
  assert.deepEqual(named, { ids: ['J-bank-13'], files: ['J-bank-13.pw.mjs'], journeyFiles: HEAD_FILES });
  const t = journeyTouch([...product, 'apps/customer/tests/real-app/J-bank-14.pw.mjs'], () => true, null, named);
  assert.equal(t.mode, 'files');
  assert.deepEqual(t.files, ['J-bank-13.pw.mjs', 'J-bank-14.pw.mjs']);
  assert.match(t.named, /it names J-bank-13/);
  assert.doesNotMatch(t.named, /always-run/);
  assert.equal(journeyTouch([...product, 'pnpm-lock.yaml'], () => true, null, named).mode, 'full', 'a root build file stays full');
  assert.equal(journeyTouch([...product, 'tooling/scripts/local-stack-services/bank.mjs'], () => true, null, named).mode, 'full');
  assert.equal(journeyTouch(product, () => true, null, null).mode, 'full', 'no name: product code is full');
  assert.equal(journeyTouch(['docs/x.md'], () => true, null, named).mode, 'none', 'a name adds nothing to a change that reaches none');
  assert.deepEqual(namedJourneyIds({ title: 'x', branch: 'agents-j-agents-19-sign' }), ['J-agents-19']);
  assert.deepEqual(namedJourneyIds({ title: 'test(customer): J-Portfolio-05 #1 (#7907)', branch: 'fix/7907' }), ['J-portfolio-05']);
  assert.equal(namedInputs({ ids: ['J-bank-99'], journeyFiles: HEAD_FILES, map: ALWAYS_MAP }), null);
  assert.equal(namedInputs({ ids: ['J-bank-13'], journeyFiles: null, map: ALWAYS_MAP }), null);
});

test('planted 3 (theo-01): a named-journey product pull request merges on its own journey alone, and is held when it breaks its own journey', async () => {
  const title = 'svc-bank: cards (J-bank-13 #1 #2)';
  const states = { 'J-bank-13#1': 'passed', 'J-bank-13#2': 'passed' };
  const ran = ['J-bank-13.pw.mjs', 'J-agents-12.pw.mjs'];
  const good = await seal({
    title,
    files: product,
    runs: [run(1)],
    reports: { 1: { states, ran } },
    verdict: async () => clean,
    io: namedIo,
  });
  assert.equal(good.ok, true, good.lines.join('\n'));
  assert.match(good.lines.join('\n'), /because it names J-bank-13/);
  const broke = await seal({
    title,
    files: product,
    runs: [run(1)],
    reports: { 1: { states: { 'J-bank-13#1': 'failed', 'J-bank-13#2': 'passed' }, ran } },
    verdict: async () => red('J-bank-13#1'),
    io: namedIo,
  });
  assert.equal(broke.ok, false, 'a named journey it breaks holds it');
  const own = await seal({
    title,
    files: product,
    runs: [run(1)],
    reports: { 1: { states, ran: ['J-bank-13.pw.mjs'] } },
    verdict: async () => clean,
    io: namedIo,
  });
  assert.equal(own.ok, true, own.lines.join('\n'));
  assert.doesNotMatch(own.lines.join('\n'), /J-agents-12/);
  const byBranch = await seal({
    title: 'svc-bank: cards',
    branch: 'j/j-bank-13',
    files: product,
    runs: [run(1)],
    reports: { 1: { states: {}, ran } },
    verdict: async () => clean,
    io: namedIo,
  });
  assert.equal(byBranch.ok, true, byBranch.lines.join('\n'));
  const unnamed = await seal({
    title: 'svc-bank: cards',
    files: product,
    runs: [run(1)],
    reports: { 1: { states: {}, ran } },
    io: namedIo,
  });
  assert.equal(unnamed.ok, false);
  assert.match(unnamed.lines.join('\n'), /no recorded run narrows/);
  const lock = await seal({
    title,
    files: [...product, 'pnpm-lock.yaml'],
    runs: [run(1)],
    reports: { 1: { states, ran: [...ran, ...CANARY] } },
    io: namedIo,
  });
  assert.equal(lock.ok, true, lock.lines.join('\n'));
  assert.match(lock.lines.join('\n'), /pnpm-lock\.yaml: a root build or environment file.*the journeys it names \(J-bank-13\)/);
  const lockShort = await seal({
    title,
    files: [...product, 'pnpm-lock.yaml'],
    runs: [run(1)],
    reports: { 1: { states, ran: ['J-agents-12.pw.mjs', ...CANARY] } },
    io: namedIo,
  });
  assert.equal(lockShort.ok, false, 'a run without the named journey does not cover the bounded set');
  const blind = await seal({
    title,
    files: product,
    runs: [run(1)],
    reports: { 1: { states, ran } },
    io: { ...namedIo, journeyFiles: async () => Promise.reject(new Error('HTTP 502')) },
  });
  assert.equal(blind.ok, false);
});

const STACK = 'tooling/scripts/local-stack-services/bank.mjs';
const STACK_VALUES = 'tooling/profiles/test-owner-values/bank.json';
const IMPORTS = new Map([
  ['J-wallet-05.pw.mjs', "import { X } from '../../../../tooling/scripts/local-stack-services/bank.mjs';"],
  ['J-cex-spot-17.pw.mjs', "readFileSync(path.join(REPO, 'tooling', 'profiles', 'test-owner-values', 'bank.json'))"],
  ['J-pay-05.pw.mjs', '// the reminder rule (tooling/profiles/test-owner-values/bank.json)'],
  ['staff.mjs', '// the roster (tooling/profiles/test-owner-values/\n// bank.json, read only on test)'],
  ['J-ops-01.pw.mjs', "import { staff } from './staff.mjs';"],
  ['J-ops-02.pw.mjs', "import { x } from './helper.mjs';"],
  ['helper.mjs', "import { staff } from './staff.mjs';"],
  ['J-other-01.pw.mjs', "// local-stack-services/trade.mjs, test-owner-values/bank2.json; import './unrelated.mjs'"],
  ['unrelated.mjs', '// nothing'],
]);

test('STACK_FILE: a service’s own stack file and nothing wider', () => {
  for (const p of [STACK, STACK_VALUES, 'tooling/scripts/local-stack-services/mining-pool.mjs']) assert.equal(STACK_FILE.test(p), true, p);
  assert.equal(STACK_FILE.test('tooling/scripts/local-test-stack.mjs'), false);
  for (const p of [
    'tooling/scripts/local-test-market.mjs',
    'tooling/scripts/local-stack-services/zz-planted.test.mjs',
    'tooling/scripts/local-stack-services/sub/bank.mjs',
    'tooling/scripts/local-stack-fixtures/bank.mjs',
    'tooling/profiles/test-owner-values/identity-breached-passwords.sha1',
    'tooling/profiles/test-owner-values.json',
    'xtooling/scripts/local-stack-services/bank.mjs',
  ]) {
    assert.equal(STACK_FILE.test(p), false, p);
    assert.equal(pathKind(p).stack, undefined, p);
  }
  assert.deepEqual({ kind: pathKind(STACK).kind, stack: pathKind(STACK).stack }, { kind: 'full', stack: true });
});

test('stackImporters: by import, split path, comment or a helper, and only that service', () => {
  assert.deepEqual(stackImporters([STACK], IMPORTS), ['J-wallet-05.pw.mjs']);
  assert.deepEqual(stackImporters([STACK_VALUES], IMPORTS), [
    'J-cex-spot-17.pw.mjs',
    'J-ops-01.pw.mjs',
    'J-ops-02.pw.mjs',
    'J-pay-05.pw.mjs',
  ]);
  assert.deepEqual(stackImporters([STACK, STACK_VALUES], new Map()), [], 'no importers is an answer, not an error');
  const real = checkoutJourneyTexts(ROOT);
  assert.ok(stackImporters([STACK], real).includes('J-wallet-05.pw.mjs'));
  assert.ok(stackImporters([STACK_VALUES], real).includes('J-cex-spot-17.pw.mjs'));
});

test('journeyTouch, stack (theo-01 part 2): a named change to a stack file runs the journeys importing it; anything else stays full', () => {
  const importers = (ps) => stackImporters(ps, IMPORTS);
  const named = namedInputs({ ids: ['J-bank-13'], journeyFiles: HEAD_FILES, map: ALWAYS_MAP, importers });
  const t = journeyTouch([STACK, ...product], () => true, null, named);
  assert.equal(t.mode, 'files');
  assert.deepEqual(t.files, ['J-bank-13.pw.mjs', 'J-wallet-05.pw.mjs']);
  assert.deepEqual(t.stack, [STACK]);
  assert.deepEqual(t.importers, ['J-wallet-05.pw.mjs']);
  assert.match(t.named, /1 stack file\(s\) run J-bank-13\.pw\.mjs/);
  assert.deepEqual(journeyTouch([STACK], () => true, null, named).files, t.files);
  for (const [paths, why] of [
    [[STACK, 'tooling/scripts/local-test-stack.mjs'], 'a stack-wide file'],
    [[STACK, 'apps/customer/tests/real-app/journey.mjs'], 'a shared helper'],
    [[STACK, 'pnpm-lock.yaml'], 'a root build file'],
    [[STACK_VALUES, '.github/workflows/real-app-journeys.yml'], 'the journeys workflow'],
  ]) {
    const v = journeyTouch(paths, () => true, null, named);
    assert.equal(v.mode, 'full', why);
    assert.ok(
      v.full.some((x) => x.path === paths[0]),
      `${why}: the stack file is listed too`,
    );
  }
  assert.equal(journeyTouch([STACK], () => true, null, null).mode, 'full', 'no name');
  const blind = namedInputs({ ids: ['J-bank-13'], journeyFiles: HEAD_FILES, map: ALWAYS_MAP });
  assert.equal(journeyTouch([STACK], () => true, null, blind).mode, 'full', 'journey files unreadable');
});

test('planted 4 (theo-01 part 2): a named stack-file pull request seals on the list its run was given, and is held when an importer is missing or red', async () => {
  const title = 'svc-bank: cards (J-bank-13 #1)';
  const files = [...product, STACK];
  const states = { 'J-bank-13#1': 'passed' };
  const ran = ['J-bank-13.pw.mjs', 'J-agents-12.pw.mjs', 'J-wallet-05.pw.mjs'];
  const io = { ...namedIo, journeyTexts: async () => IMPORTS };
  const opts = { title, files, runs: [run(1)], io };
  const good = await seal({ ...opts, reports: { 1: { states, ran } }, verdict: async () => clean });
  assert.equal(good.ok, true, good.lines.join('\n'));
  assert.match(good.lines.join('\n'), /journey file\(s\) using them/);
  const short = await seal({ ...opts, reports: { 1: { states, ran: ran.slice(0, 2) } }, verdict: async () => clean });
  assert.equal(short.ok, false, 'a run without the importer is held');
  assert.match(short.lines.join('\n'), /ran J-wallet-05\.pw\.mjs/);
  const broke = await seal({ ...opts, reports: { 1: { states, ran } }, verdict: async () => red('J-wallet-05#1') });
  assert.equal(broke.ok, false, 'the stack change breaking an importer holds it');
  const blind = await seal({
    ...opts,
    reports: { 1: { states, ran: [...ran, ...CANARY] } },
    verdict: async () => clean,
    io: { ...io, journeyTexts: async () => Promise.reject(new Error('HTTP 502')) },
  });
  assert.equal(blind.ok, true, blind.lines.join('\n'));
  assert.match(blind.lines.join('\n'), /local-stack-services\/bank\.mjs.*main's full run after the merge judges the rest/);
  const blindShort = await seal({
    ...opts,
    reports: { 1: { states, ran } },
    verdict: async () => clean,
    io: { ...io, journeyTexts: async () => Promise.reject(new Error('HTTP 502')) },
  });
  assert.equal(blindShort.ok, false, 'a run without the CANARY does not cover the bounded set');
  const noIo = await seal({ ...opts, reports: { 1: { states, ran: [...ran, ...CANARY] } }, verdict: async () => clean, io: namedIo });
  assert.equal(noIo.ok, true, 'an io with no way to read texts narrows nothing: the bounded set');
  assert.doesNotMatch(noIo.lines.join('\n'), /using them/);
  const stackWide = await seal({
    ...opts,
    files: [...files, 'tooling/scripts/local-test-world.mjs'],
    reports: { 1: { states, ran: ['J-wallet-05.pw.mjs'] } },
    verdict: async () => clean,
  });
  assert.equal(stackWide.ok, false, 'a stack-wide file runs the bounded set, which this run misses');
  const unnamed = await seal({ ...opts, title: 'svc-bank: cards', reports: { 1: { states: {}, ran } }, verdict: async () => clean });
  assert.equal(unnamed.ok, false);
  assert.match(unnamed.lines.join('\n'), /J-cex-spot-01\.pw\.mjs/);
  const asRevert = (r) =>
    seal({
      ...opts,
      title: 'Revert "svc-bank: cards (J-bank-13 #1)"',
      body: 'Reverts INTAFACED/intafaced#1',
      files: [STACK],
      reports: { 1: { states: {}, ran: r } },
      verdict: async () => clean,
    });
  assert.equal((await asRevert(ran.slice(0, 2))).ok, false, 'a revert of shared setup is held to what its run was given');
  assert.equal((await asRevert(ran)).ok, true, 'and seals once it ran');
});

const VENUE_READS = 'apps/customer/tests/real-app/venue-reads.mjs';
const LOOK_FIXTURES = 'apps/customer/tests/real-app/look-fixtures.mjs';
const SDK_SPEC = 'sdks/python/openapi/payments.openapi.json';
const HELPERS = new Map([
  ...IMPORTS,
  ['venue-reads.mjs', 'export const readVenue = () => 1;'],
  ['J-cex-spot-01.pw.mjs', "import { readVenue } from './venue-reads.mjs';"],
  ['J-cex-spot-03.pw.mjs', "import { x } from './spot-chain.mjs';"],
  ['spot-chain.mjs', "export { readVenue as x } from './venue-reads.mjs';"],
  ['look-fixtures.mjs', '// look answers'],
  ['J-home-ia-01.pw.mjs', "import { answers } from './look-fixtures.mjs';"],
  ...CANARY.map((f) => [f, `// ${f}`]).filter(([f]) => !['J-cex-spot-01.pw.mjs', 'J-home-ia-01.pw.mjs'].includes(f)),
]);
const namedWith = (texts, ids = ['J-bank-13']) =>
  namedInputs({ ids, journeyFiles: HEAD_FILES, importers: (ps) => stackImporters(ps, texts) });

test('14 Nov, #8321: an SDK file (sdks/python) runs no journeys', () => {
  assert.equal(pathKind(SDK_SPEC).kind, 'none');
  assert.equal(pathKind('sdks/python/intafaced_pay/operations.py').kind, 'none');
  assert.deepEqual(journeyTouch([...product, SDK_SPEC], () => true, null, namedWith(HELPERS)).files, ['J-bank-13.pw.mjs']);
});

test('14 Nov, #8322: a named change to venue-reads.mjs runs the journeys importing it, directly or through a helper', () => {
  const v = journeyTouch([VENUE_READS], () => true, null, namedWith(HELPERS));
  assert.equal(v.mode, 'files');
  assert.deepEqual(v.files, ['J-bank-13.pw.mjs', 'J-cex-spot-01.pw.mjs', 'J-cex-spot-03.pw.mjs']);
  assert.deepEqual(v.stack, [VENUE_READS]);
  const real = checkoutJourneyTexts(ROOT);
  const found = stackImporters([VENUE_READS], real);
  for (const f of ['J-cex-spot-01.pw.mjs', 'J-cex-spot-05.pw.mjs']) assert.ok(found.includes(f), `${f} imports venue-reads.mjs`);
  assert.deepEqual(found, [...found].sort(), 'sorted');
});

test('14 Nov, #8310: a named change to look-fixtures.mjs with product code runs the named journey and its importers', () => {
  const l = journeyTouch([...product, LOOK_FIXTURES], () => true, null, namedWith(HELPERS));
  assert.deepEqual([l.mode, l.files], ['files', ['J-bank-13.pw.mjs', 'J-home-ia-01.pw.mjs']]);
});

test('14 Nov, #8320: a named change to local-test-stack.mjs runs the named journeys and the canary, never the full suite', () => {
  const s = journeyTouch([...product, STACK_CANARY, STACK], () => true, null, namedWith(HELPERS));
  assert.equal(s.mode, 'files');
  assert.deepEqual(s.files, [...new Set(['J-bank-13.pw.mjs', 'J-wallet-05.pw.mjs', ...CANARY])].sort());
  assert.deepEqual(s.stack, [STACK_CANARY, STACK].sort());
  const real = checkoutJourneyTexts(ROOT);
  for (const f of CANARY) assert.ok(real.has(f), `${f}: a canary journey file at this checkout`);
  assert.deepEqual(stackImporters([STACK_CANARY], real), [...CANARY].sort());
});

test('planted: what still runs the full suite after the four paths narrow', () => {
  const named = namedWith(HELPERS);
  const full = (paths, n = named, why) => assert.equal(journeyTouch(paths, () => true, null, n).mode, 'full', why ?? paths.join(' '));
  for (const p of [VENUE_READS, LOOK_FIXTURES, STACK_CANARY]) {
    full([p], null, `${p}: no name`);
    full([p], namedInputs({ ids: ['J-bank-13'], journeyFiles: HEAD_FILES }), `${p}: texts unreadable`);
  }
  full(['apps/customer/tests/real-app/journey.mjs']);
  full(['apps/customer/tests/real-app/real-app.playwright.config.mjs']);
  full(
    [VENUE_READS],
    namedWith(new Map([...HELPERS, ['look-sweep-390.pw.mjs', "import './venue-reads.mjs';"]])),
    'a look sweep imports it',
  );
  full([VENUE_READS], namedWith(new Map([...HELPERS, ['journey.mjs', "import './venue-reads.mjs';"]])), 'a stack helper imports it');
  full(
    [VENUE_READS],
    namedWith(new Map([...HELPERS, ['fixture.config.mjs', "reporter: ['./venue-reads.mjs']"]])),
    'an entry point names it',
  );
  full([STACK_CANARY], namedWith(new Map([...HELPERS].filter(([f]) => f !== CANARY[0]))), 'a canary file removed');
  full(['tooling/scripts/local-test-market.mjs']);
  full(['tooling/scripts/local-test-seed.mjs']);
  full([STACK_CANARY, 'tooling/scripts/local-test-market.mjs']);
  full([VENUE_READS, 'pnpm-lock.yaml']);
  full([SDK_SPEC, '.github/workflows/real-app-journeys.yml']);
  for (const p of ['apps/customer/tests/real-app/sub/venue-reads.mjs', 'apps/customer/tests/real-app/fixtures.json']) {
    assert.equal(HELPER.test(p) && !p.includes('/sub/'), false, p);
    full([p]);
  }
});

test('planted 6: a named helper or stack change seals on its list, and is held when an importer or the canary is missing or red', async () => {
  const title = 'customer: spot (J-bank-13 #1)';
  const states = { 'J-bank-13#1': 'passed' };
  const io = { ...namedIo, journeyTexts: async () => HELPERS };
  const helper = { title, files: [VENUE_READS], runs: [run(1)], io };
  const ran = ['J-bank-13.pw.mjs', 'J-cex-spot-01.pw.mjs', 'J-cex-spot-03.pw.mjs'];
  const partial = async () => ({ ...clean, missing: ['J-bank-14.pw.mjs'] });
  const good = await seal({ ...helper, reports: { 1: { states, ran } }, verdict: partial });
  assert.equal(good.ok, true, good.lines.join('\n'));
  const short = await seal({ ...helper, reports: { 1: { states, ran: ran.slice(0, 2) } }, verdict: async () => clean });
  assert.equal(short.ok, false, 'a run without an importer is held');
  const broke = await seal({ ...helper, reports: { 1: { states, ran } }, verdict: async () => red('J-cex-spot-03#1') });
  assert.equal(broke.ok, false, 'breaking an importer holds it');
  const stack = { title, files: [...product, STACK_CANARY], runs: [run(1)], io };
  const canaryRan = ['J-bank-13.pw.mjs', ...CANARY];
  const sGood = await seal({ ...stack, reports: { 1: { states, ran: canaryRan } }, verdict: partial });
  assert.equal(sGood.ok, true, sGood.lines.join('\n'));
  const sShort = await seal({ ...stack, reports: { 1: { states, ran: canaryRan.slice(0, 3) } }, verdict: async () => clean });
  assert.equal(sShort.ok, false, 'a run without the whole canary is held');
  const sBroke = await seal({ ...stack, reports: { 1: { states, ran: canaryRan } }, verdict: async () => red('J-p2p-01#1') });
  assert.equal(sBroke.ok, false, 'a red canary holds it');
  const unnamed = await seal({ ...stack, title: 'stack: x', reports: { 1: { states: {}, ran: canaryRan } }, verdict: partial });
  assert.equal(unnamed.ok, true, unnamed.lines.join('\n'));
  const unnamedShort = await seal({
    ...stack,
    title: 'stack: x',
    reports: { 1: { states: {}, ran: canaryRan.slice(0, 3) } },
    verdict: partial,
  });
  assert.equal(unnamedShort.ok, false, 'unnamed: a run without the whole canary is held');
});

const COMPOSE = 'docker-compose.apps.yml';
const READS_COMPOSE = new Map([
  ...IMPORTS,
  ['J-home-ia-11.pw.mjs', "const COMPOSE = ['docker-compose.yml', 'docker-compose.apps.yml']; read('.env.example');"],
]);

test('ROOT_DEPLOY_FILE: the root compose files and .env.example, and nothing wider', () => {
  for (const p of ['docker-compose.yml', COMPOSE, 'docker-compose.outreach.yml', '.env.example']) {
    assert.equal(ROOT_DEPLOY_FILE.test(p), true, p);
    assert.deepEqual({ kind: pathKind(p).kind, stack: pathKind(p).stack }, { kind: 'full', stack: true }, p);
  }
  for (const p of [
    'pnpm-lock.yaml',
    'package.json',
    'turbo.json',
    '.env',
    '.env.tester.local',
    'Dockerfile',
    'apps/edge/Dockerfile',
    'infra/docker-compose.yml',
    'docker-compose.yml.bak',
    'Dockerfile.dev',
  ]) {
    assert.equal(ROOT_DEPLOY_FILE.test(p), false, p);
    assert.equal(pathKind(p).stack, undefined, p);
  }
});

test('journeyTouch, root deploy file: a named build runs the journeys naming it; unnamed, a root build file beside it, or unread journeys stay full', () => {
  const importers = (ps) => stackImporters(ps, READS_COMPOSE);
  const named = namedInputs({ ids: ['J-bank-13'], journeyFiles: HEAD_FILES, map: ALWAYS_MAP, importers });
  const t = journeyTouch([...product, COMPOSE, '.env.example', STACK], () => true, null, named);
  assert.equal(t.mode, 'files');
  assert.deepEqual(t.files, ['J-bank-13.pw.mjs', 'J-home-ia-11.pw.mjs', 'J-wallet-05.pw.mjs']);
  assert.deepEqual(t.stack, ['.env.example', COMPOSE, STACK]);
  assert.ok(t.files.includes('J-home-ia-11.pw.mjs'));
  assert.equal(journeyTouch([...product, COMPOSE], () => true, null, null).mode, 'full', 'no name');
  assert.equal(journeyTouch([...product, COMPOSE, 'pnpm-lock.yaml'], () => true, null, named).mode, 'full', 'a root build file');
  assert.equal(
    journeyTouch([...product, COMPOSE, 'tooling/scripts/local-test-stack.mjs'], () => true, null, named).mode,
    'full',
    'stack-wide setup',
  );
  const blind = namedInputs({ ids: ['J-bank-13'], journeyFiles: HEAD_FILES, map: ALWAYS_MAP });
  assert.equal(journeyTouch([...product, COMPOSE], () => true, null, blind).mode, 'full', 'journey texts unreadable');
});

test('planted 5: a named build changing a root deploy file seals on its list, and is held when the journey reading it is missing or red', async () => {
  const title = 'svc-bank: cards (J-bank-13 #1)';
  const states = { 'J-bank-13#1': 'passed' };
  const ran = ['J-bank-13.pw.mjs', 'J-agents-12.pw.mjs', 'J-home-ia-11.pw.mjs'];
  const io = { ...namedIo, journeyTexts: async () => READS_COMPOSE };
  const opts = { title, files: [...product, COMPOSE], runs: [run(1)], io };
  const good = await seal({ ...opts, reports: { 1: { states, ran } }, verdict: async () => clean });
  assert.equal(good.ok, true, good.lines.join('\n'));
  const short = await seal({ ...opts, reports: { 1: { states, ran: ran.slice(0, 2) } }, verdict: async () => clean });
  assert.equal(short.ok, false, 'a run without the journey reading the compose file is held');
  assert.match(short.lines.join('\n'), /ran J-home-ia-11\.pw\.mjs/);
  const broke = await seal({ ...opts, reports: { 1: { states, ran } }, verdict: async () => red('J-home-ia-11#1') });
  assert.equal(broke.ok, false, 'breaking the journey that reads it holds it');
  const short4 = async () => ({ ...clean, missing: ['J-bank-14.pw.mjs'] });
  const unnamed = await seal({ ...opts, title: 'svc-bank: cards', reports: { 1: { states: {}, ran } }, verdict: short4 });
  assert.equal(unnamed.ok, false, 'unnamed: the full run is still needed');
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

test("GitHub's Revert form of a product change needs no run; a revert of shared setup still needs its bounded set run", async () => {
  const revert = { title: 'Revert "svc-bank: cards"', body: 'Reverts INTAFACED/intafaced#7400' };
  assert.equal((await seal({ ...revert, files: ['services/svc-bank/src/cards.ts'], runs: [], reports: {} })).ok, true);
  assert.equal((await seal({ ...revert, files: ['tooling/scripts/local-test-market.mjs'], runs: [], reports: {} })).ok, false);
  assert.equal(
    (await seal({ ...revert, files: ['tooling/scripts/local-test-market.mjs'], runs: [run(1)], reports: { 1: canaryRun } })).ok,
    true,
    'a revert of shared setup with its bounded set run clean seals (its runs are read)',
  );
  assert.equal(
    (await seal({ title: 'Revert "svc-bank: cards"', body: 'undo', files: ['services/svc-bank/src/cards.ts'], runs: [], reports: {} })).ok,
    false,
    'a Revert title without GitHub’s body line is no revert',
  );
});

test('the seal: a factory-only pull request (#8284’s file set) merges with no journeys run; app code or a journey file beside it is held', async () => {
  const factory = [
    '.githooks/pre-commit',
    '.githooks/pre-push',
    '.github/workflows/ci.yml',
    'AGENTS.md',
    'tooling/scripts/pre-push-changed.mjs',
    'tooling/scripts/pre-push-changed.test.mjs',
    'tooling/scripts/pre-push-hook.test.mjs',
  ];
  assert.equal((await seal({ files: factory, runs: [], reports: {} })).ok, true, 'factory files alone need no journeys run');
  const app = [...factory, 'services/svc-bank/src/cards.ts'];
  assert.equal((await seal({ files: app, runs: [], reports: {} })).ok, false, 'planted: app code beside them needs its run');
  assert.equal((await seal({ files: app, runs: [run(1)], reports: { 1: partial } })).ok, false, 'and a partial run is not it');
  assert.equal((await seal({ files: app, runs: [run(1)], reports: { 1: canaryRun } })).ok, true, 'a clean run of its bounded set seals it');
  const journey = [...factory, 'apps/customer/tests/real-app/J-bank-13.pw.mjs'];
  const title = 'test(journeys): J-bank-13 #1';
  const own = { states: { 'J-bank-13#1': 'passed', 'J-bank-13#2': 'passed' }, ran: ['J-bank-13.pw.mjs'] };
  assert.equal(
    (await seal({ title, files: journey, runs: [], reports: {} })).ok,
    false,
    'planted: a journey file beside them needs its run',
  );
  const sealed = await seal({ title, files: journey, runs: [run(1)], reports: { 1: own } });
  assert.equal(sealed.ok, true, sealed.lines.join('\n'));
  const fixture = [...factory, 'apps/customer/tests/real-app/world-restore.mjs'];
  assert.equal(
    (await seal({ files: fixture, runs: [run(1)], reports: { 1: partial } })).ok,
    false,
    'a journey helper needs its bounded set',
  );
  assert.equal((await seal({ files: fixture, runs: [run(1)], reports: { 1: canaryRun } })).ok, true, 'and seals on it');
});

test('--json --files-from: a pull request file list, judged against this checkout of its head', () => {
  const dir = execFileSync('mktemp', ['-d'], { encoding: 'utf8' }).trim();
  const run = (lines) => {
    const f = join(dir, 'changed.txt');
    execFileSync('sh', ['-c', `printf '%s' "$1" > "$2"`, 'sh', lines.join('\n') + '\n', f]);
    return JSON.parse(
      execFileSync('node', [join(ROOT, 'tooling/ci/journey-touch.mjs'), '--json', '--files-from', f], { cwd: ROOT, encoding: 'utf8' }),
    );
  };
  const product = run(['services/svc-bank/src/a.ts']);
  assert.deepEqual(
    [product.mode, product.files],
    ['files', [...CANARY].sort()],
    'product code, no map: its bounded set, never the full suite',
  );
  assert.match(product.bounded, /main's full run after the merge judges the rest/);
  const files = run(['.github/workflows/ci.yml', 'apps/customer/tests/real-app/J-bank-13.pw.mjs']);
  assert.deepEqual([files.mode, files.files], ['files', ['J-bank-13.pw.mjs']], 'a journey test file: only it');
  assert.equal(run(['.github/workflows/ci.yml', 'services/svc-bank/src/a.test.ts']).mode, 'none', 'nothing a journeys run reads');
  assert.equal(run(['apps/customer/tests/real-app/J-zzz-99.pw.mjs']).mode, 'none', 'a journey file the head removed runs nothing');
  rmSync(dir, { recursive: true, force: true });
});

test('--json --files-from: tooling no rule places is judged, not left unsettled (the tooling-reach import cycle)', () => {
  const path = 'tooling/design/volt-keep-ids.mjs';
  assert.equal(pathKind(path).why, UNPLACED, `${path} is a path no rule places, so the CLI imports tooling-reach.mjs`);
  const dir = execFileSync('mktemp', ['-d'], { encoding: 'utf8' }).trim();
  writeFileSync(join(dir, 'changed.txt'), `${path}\n`);
  const r = spawnSync('node', [join(ROOT, 'tooling/ci/journey-touch.mjs'), '--json', '--files-from', 'changed.txt'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
  });
  rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, `exit ${r.status}\n${r.stderr}`);
  assert.ok(['none', 'files'].includes(JSON.parse(r.stdout).mode), r.stdout);
});

test('real-app-journeys.yml runs on ready pull requests, tests their head, and an empty plan says nothing', () => {
  const t = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8');
  assert.match(t, /\n  pull_request:\n    types: \[opened, synchronize, reopened, ready_for_review\]\n/);
  const checkouts = [...t.matchAll(/uses: actions\/checkout@[^\n]*\n((?: {8}[^\n]*\n)+)/g)].map((m) => m[1]);
  assert.ok(checkouts.length >= 5);
  for (const c of checkouts) if (!/path: \.base/.test(c)) assert.match(c, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.ok(checkouts.some((c) => /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/.test(c) && /path: \.base/.test(c)));
  assert.match(
    t,
    /node "\$GITHUB_WORKSPACE\/\.base\/tooling\/ci\/journey-touch\.mjs" --json --reach --files-from/,
    "the base's copy, with the touched-journeys map",
  );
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
    2,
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
  assert.match(
    t,
    /\n  build:\n(?: {4}[^\n]*\n)*? {4}if: \$\{\{ !cancelled\(\) && needs\.touch\.result == 'success' && needs\.touch\.outputs\.mode != 'none' && \(github\.event_name != 'pull_request'/,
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

test('DOCS_READ drift, planted: a doc named in code and not listed is caught by the same matcher', () => {
  const covered = (n) => DOCS_READ.some((d) => n === d || `${n}/` === d || n.startsWith(d));
  for (const n of ['docs/new-thing.md', 'docs/ci', 'docs']) assert.equal(covered(n), false, n);
  for (const n of ['docs/roadmap', 'docs/runbooks/journey-baseline.json', 'docs/RUNNING.md']) assert.equal(covered(n), true, n);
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
    const file = CANARY[0];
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

// Catches: a re-run attempt re-picking a moved pull request (or reading a forged or foreign marked line), so it runs only the CANARY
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
  const files = [...checkoutJourneyFiles(ROOT)].sort();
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

test('14 Nov, #8320: a named change to the stack runs both J-home-ia-01 files, never the canary file alone', () => {
  const real = checkoutJourneyTexts(ROOT);
  const files = new Set([...real.keys()].filter((f) => /^J-.*\.pw\.mjs$/.test(f)));
  assert.ok(files.has('J-home-ia-01-venue.pw.mjs'), 'J-home-ia-01 keeps steps in a second file at this checkout');
  const named = namedInputs({ ids: ['J-wallet-05'], journeyFiles: files, importers: (ps) => stackImporters(ps, real) });
  const t = journeyTouch(['services/svc-pay/src/router.ts', STACK_CANARY], () => true, null, named);
  assert.equal(t.mode, 'files');
  for (const f of ['J-home-ia-01.pw.mjs', 'J-home-ia-01-venue.pw.mjs']) assert.ok(t.files.includes(f), `${f} runs`);
});

test('a journey selected by name, the canary, an importer, the map or its own changed file runs all its files at the head', () => {
  const head = new Set(['J-bank-13.pw.mjs', 'J-a-01.pw.mjs', 'J-a-01-venue.pw.mjs', 'J-a-02.pw.mjs', 'J-a-010.pw.mjs']);
  const texts = new Map([...head].map((f) => [f, f === 'J-a-01.pw.mjs' ? "import './x-helper.mjs';" : '']).concat([['x-helper.mjs', '']]));
  const named = namedInputs({ ids: ['J-bank-13'], journeyFiles: head, importers: (ps) => stackImporters(ps, texts) });
  const h = journeyTouch(['apps/customer/tests/real-app/x-helper.mjs'], () => true, null, named);
  assert.deepEqual(h.files, ['J-a-01-venue.pw.mjs', 'J-a-01.pw.mjs', 'J-bank-13.pw.mjs']);
  assert.deepEqual(journeyTouch(['apps/customer/tests/real-app/J-a-01.pw.mjs'], () => true, null, named).files, [
    'J-a-01-venue.pw.mjs',
    'J-a-01.pw.mjs',
  ]);
  assert.deepEqual(journeyTouch(['apps/customer/tests/real-app/J-a-01.pw.mjs']).files, ['J-a-01.pw.mjs']);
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

const REPLAY = JSON.parse(readFileSync(new URL('./fixtures/journey-touch-named-reach.json', import.meta.url), 'utf8'));

const replayInputs = (c) => {
  const journeyFiles = new Set(c.journeyFiles);
  const ids = namedJourneyIds({ title: c.title, branch: c.branch });
  const named = namedInputs({ ids, journeyFiles, ...(c.importers ? { importers: () => c.importers } : {}) });
  const reach = {
    map: REPLAY.map,
    behind: 0,
    journeyFiles,
    subscribes: (p) => c.subscribes.includes(p),
    head: null,
    mode: 'reach',
  };
  return { named, reach };
};
const runsBroken = (t, broken) =>
  t.mode === 'full' || t.files.some((f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1] === broken);

test('replay, 4 real pull requests (#8113, #8153, #8542, #8139): a named pull request asks the map, so the journey it broke runs', () => {
  assert.deepEqual(
    REPLAY.cases.map((c) => [c.number, c.broken]),
    [
      [8113, 'J-campaigns-01'],
      [8153, 'J-cex-spot-17'],
      [8542, 'J-copy-bots-otc-03'],
      [8139, 'J-identity-04'],
    ],
  );
  for (const c of REPLAY.cases) {
    const { named, reach } = replayInputs(c);
    assert.ok(named, `#${c.number} names a journey with a file at its merge`);
    const before = journeyTouch(c.paths, () => true, null, named);
    assert.equal(before.mode, 'files', `#${c.number}: named-only narrows`);
    assert.equal(runsBroken(before, c.broken), false, `#${c.number}: named-only leaves ${c.broken} out`);
    const after = journeyTouch(c.paths, () => true, reach, named);
    assert.equal(runsBroken(after, c.broken), true, `#${c.number}: ${c.broken} runs on its own pull request`);
    assert.equal(after.mode, 'full', `#${c.number}: ${JSON.stringify(after.full?.[0])}`);
    for (const f of before.files) assert.ok(after.mode === 'full' || after.files.includes(f), `#${c.number} still runs ${f}`);
  }
});

test('a named pull request the map narrows runs its named journeys, its changed journey files, what the map selects and its always-run list', () => {
  const c = REPLAY.cases[0];
  const { named, reach } = replayInputs(c);
  const paths = ['apps/customer/src/features/account/Promotions.tsx', 'apps/customer/tests/real-app/J-campaigns-06.pw.mjs'];
  const t = journeyTouch(paths, () => true, reach, named);
  assert.equal(t.mode, 'files');
  const sel = reachSelect({ map: REPLAY.map, paths: [paths[0]], behind: 0, atHead: reach.journeyFiles, mode: 'reach' });
  assert.equal(sel.mode, 'files');
  for (const f of [...sel.files, ...named.files]) assert.ok(t.files.includes(f), f);
  const always = Object.keys(REPLAY.map.full).filter((f) => reach.journeyFiles.has(f));
  assert.ok(always.length, 'the fixture has an always-run journey at the head');
  for (const f of always) assert.ok(t.files.includes(f), f);
  assert.match(
    t.named,
    /it names J-campaigns-06, so its 1 product path\(s\) run J-campaigns-06\.pw\.mjs and the \d+ journey file\(s\) the touched-journeys map says reach them/,
  );
  assert.ok(
    t.reach?.some((l) => /journey file\(s\) the map can't speak for run with every change/.test(l)),
    JSON.stringify(t.reach),
  );
  assert.deepEqual(journeyTouch(paths, () => true, null, named).files, named.files);
  assert.equal(journeyTouch(paths, () => true, { ...reach, mode: 'off' }, named).mode, 'full');
});

const ALWAYS = JSON.parse(readFileSync(new URL('./fixtures/journey-touch-always-run.json', import.meta.url), 'utf8'));

const hourInputs = (c) => {
  const journeyFiles = new Set(c.journeyFiles);
  const named = namedInputs({ ids: namedJourneyIds({ title: c.title, branch: c.branch }), journeyFiles });
  const head = c.head && {
    texts: new Map(c.head.texts),
    dirs: new Map(c.head.dirs.map(([d, s]) => [d, new Set(s)])),
    based: new Set(c.head.based),
  };
  return { named, reach: { map: c.map, behind: 0, journeyFiles, subscribes: (p) => c.subscribes.includes(p), head, mode: 'reach' } };
};

test('replay, 5 named pull requests with the map of their hour (#8802, #8495, #8542, #8153, #8113): the journey each broke runs', () => {
  assert.deepEqual(
    ALWAYS.cases.map((c) => [c.number, c.broken]),
    [
      [8802, 'J-wallet-01'],
      [8495, 'J-agents-12'],
      [8542, 'J-copy-bots-otc-03'],
      [8153, 'J-cex-spot-17'],
      [8113, 'J-campaigns-01'],
    ],
  );
  for (const c of ALWAYS.cases) {
    const { named, reach } = hourInputs(c);
    assert.ok(named, `#${c.number} names a journey with a file at its head`);
    const t = journeyTouch(c.paths, () => true, reach, named);
    assert.equal(
      runsBroken(t, c.broken),
      true,
      `#${c.number}: ${c.broken} runs on its own pull request (${t.mode}, ${t.files.length} files)`,
    );
  }
  const c = ALWAYS.cases[0];
  assert.match(c.map.full['J-wallet-01.pw.mjs'], /afterAll record never came/);
  const { named, reach } = hourInputs(c);
  const sel = reachSelect({
    map: c.map,
    paths: c.paths.filter((p) => !RUN_FILE.test(p)),
    behind: 0,
    atHead: reach.journeyFiles,
    head: reach.head,
    mode: 'reach',
  });
  assert.equal(sel.mode, 'full', JSON.stringify(sel.because ?? sel.why));
  assert.equal(journeyTouch(c.paths, () => true, reach, named).mode, 'full');
  assert.ok(ALWAYS.cases[1].map.full['J-agents-12.pw.mjs']);
});

test('replay, the seal: each of the 4 named pull requests no longer seals on a run of its named journey alone', async () => {
  for (const c of REPLAY.cases) {
    const named = namedInputs({ ids: namedJourneyIds({ title: c.title, branch: c.branch }), journeyFiles: new Set(c.journeyFiles) });
    const ran = [...new Set([...named.files, ...(c.importers ?? [])])];
    const states = Object.fromEntries(
      [...c.title.matchAll(/ #(\d+)/g)].map((m) => [`${namedJourneyIds({ title: c.title })[0]}#${m[1]}`, 'passed']),
    );
    const newest = REPLAY.map.runs[0];
    const id = namedJourneyIds({ title: c.title })[0];
    const steps = `const J = '${id}';\n${Object.keys(states)
      .map((s) => `test(\`\${J} #${s.split('#')[1]} x\`, () => {});`)
      .join('\n')}\n`;
    const stackNames = c.paths.filter((p) => pathKind(p).stack).map((p) => `'../../../../${p}'`);
    const out = await sealPull({
      repo: REPO,
      number: c.number,
      sha: HEAD,
      io: {
        pull: async () => ({ state: 'open', head: { sha: HEAD, ref: c.branch }, base: { sha: OLD }, title: c.title, body: '' }),
        runs: async () => [run(1)],
        reportOf: async () => ({ states, ran }),
        files: async () => c.paths,
        text: async (f, ref) => (ref === HEAD && RUN_FILE.test(f) ? steps : ref === HEAD && c.subscribes.includes(f) ? '.subscribe(' : ''),
        journeyTexts: async () => new Map(c.journeyFiles.map((f) => [f, (c.importers ?? []).includes(f) ? stackNames.join('\n') : ''])),
        verdictOf: async (r) => ({ ...clean, missing: c.journeyFiles.filter((f) => !r.ran.includes(f)) }),
        reachMap: async () => REPLAY.map,
        mainRuns: async () => [run(2, { id: newest.id, head_branch: 'main', event: 'push', created_at: newest.created })],
        journeyFiles: async () => new Set(c.journeyFiles),
        reachMode: 'reach',
      },
    });
    assert.equal(out.ok, false, `#${c.number}: ${out.lines.join('\n')}`);
    const why = /touched journeys: .*(no recorded run narrows|past a pull request's)/;
    assert.match(out.lines.join('\n'), why, `#${c.number}: ${out.lines.join('\n')}`);
    assert.doesNotMatch(out.lines.join('\n'), /main's full run judges the rest/, `#${c.number}`);
    for (const s of Object.keys(states)) assert.match(out.lines.join('\n'), new RegExp(`${s}: passed`), `#${c.number}: ${s}`);
  }
});

const BOUND_HEAD = new Set([...CANARY, 'J-bank-13.pw.mjs', 'J-agents-12.pw.mjs', 'J-new-01.pw.mjs', 'J-wallet-05.pw.mjs']);
const BOUND_MAP = {
  v: 1,
  mode: 'reach',
  runs: [{ id: 1 }, { id: 2 }, { id: 3 }],
  journeys: [...BOUND_HEAD].filter((f) => f !== 'J-new-01.pw.mjs'),
  full: { 'J-agents-12.pw.mjs': 'no run speaks for it' },
};
const boundReach = { map: BOUND_MAP, behind: 0, journeyFiles: BOUND_HEAD, mode: 'reach' };

test('pullPick: a pick within the bound stands; a full change runs its changed and named journeys, the always-run list and the CANARY', () => {
  const small = journeyTouch(['apps/customer/tests/real-app/J-bank-13.pw.mjs']);
  assert.equal(
    pullPick(['apps/customer/tests/real-app/J-bank-13.pw.mjs'], small, { reach: boundReach }),
    small,
    'within the bound: as it is',
  );
  const paths = ['tooling/scripts/local-test-market.mjs', 'apps/customer/tests/real-app/J-bank-13.pw.mjs'];
  const touch = journeyTouch(paths);
  assert.equal(touch.mode, 'full', 'what it reaches: every journey');
  const named = namedInputs({ ids: ['J-wallet-05'], journeyFiles: BOUND_HEAD });
  const pick = pullPick(paths, touch, { reach: boundReach, named });
  assert.equal(pick.mode, 'files');
  assert.deepEqual(
    pick.files,
    [...new Set([...CANARY, 'J-agents-12.pw.mjs', 'J-bank-13.pw.mjs', 'J-new-01.pw.mjs', 'J-wallet-05.pw.mjs'])].sort(),
  );
  assert.match(
    pick.bounded,
    /tooling\/scripts\/local-test-market\.mjs: the journey stack’s shared setup.*the journeys it names \(J-wallet-05\).*the 1 journey file\(s\) it changes.*the 2 journey file\(s\) the map can't speak for and the CANARY; main's full run after the merge judges the rest/,
  );
  assert.deepEqual(pick.mainJudges, ['tooling/scripts/local-test-market.mjs']);
  const gone = pullPick(paths, touch, { atHead: () => false, reach: { ...boundReach, behind: null } });
  assert.deepEqual(gone.files, [...CANARY].sort());
  assert.deepEqual(pullPick(['Cargo.lock'], journeyTouch(['Cargo.lock'])).files, [...CANARY].sort());
  const bare = pullPick(['Cargo.lock'], journeyTouch(['Cargo.lock']), {
    reach: { ...boundReach, journeyFiles: new Set(['J-bank-13.pw.mjs']) },
  });
  for (const f of CANARY) assert.ok(bare.files.includes(f), f);
});

test('pullPick: the bounded set never asks for a journey file main added after the head (#11139)', async () => {
  const { targetFiles } = await import('../scripts/journey-shards.mjs');
  const added = 'J-cex-spot-01-hl-venue.pw.mjs';
  assert.ok(CANARY.includes(added), 'the past mistake: a CANARY file main added');
  const head = new Set([...BOUND_HEAD].filter((f) => f !== added));
  const newer = { ...BOUND_MAP, full: { ...BOUND_MAP.full, 'J-later-01.pw.mjs': 'no run speaks for it' } };
  const reach = { ...boundReach, map: newer, journeyFiles: head };
  const paths = ['tooling/scripts/local-test-market.mjs'];
  const pick = pullPick(paths, journeyTouch(paths), { reach });
  assert.equal(pick.mode, 'files');
  for (const f of [added, 'J-later-01.pw.mjs']) assert.ok(!pick.files.includes(f), `${f}: ${pick.files.join(' ')}`);
  assert.ok(pick.files.includes('J-agents-12.pw.mjs'), 'a full journey the head holds still runs');
  for (const f of CANARY.filter((f) => f !== added)) assert.ok(pick.files.includes(f), `${f}: the CANARY the head holds`);
  assert.deepEqual(targetFiles(pick.files.join(' '), [...head]), pick.files);
  const removes = ['tooling/scripts/local-test-market.mjs', `apps/customer/tests/real-app/${added}`];
  assert.ok(pullPick(removes, journeyTouch(removes), { atHead: () => false, reach }).files.includes(added));
});

test('pullPick: a changed run file with no journey steps (a look sweep) runs itself besides the bounded set (#12006)', async () => {
  const { targetFiles, journeyFiles } = await import('../scripts/journey-shards.mjs');
  const sweep = 'apps/customer/tests/real-app/rooms-fit.pw.mjs';
  const touch = journeyTouch([sweep]);
  assert.equal(touch.mode, 'full', 'what it reaches: still every journey, so main judges the rest');
  const pick = pullPick([sweep], touch, { reach: boundReach });
  assert.equal(pick.mode, 'files');
  assert.deepEqual(pick.files, [...new Set([...CANARY, 'J-agents-12.pw.mjs', 'J-new-01.pw.mjs', 'rooms-fit.pw.mjs'])].sort());
  assert.match(pick.bounded, /the 1 run file\(s\) with no journey steps it changes \(rooms-fit\.pw\.mjs\)/);
  assert.deepEqual(pick.mainJudges, [sweep]);
  const both = [sweep, 'apps/customer/tests/real-app/J-bank-13.pw.mjs', 'tooling/scripts/local-test-market.mjs'];
  const wide = pullPick(both, journeyTouch(both), { reach: boundReach });
  for (const f of ['rooms-fit.pw.mjs', 'J-bank-13.pw.mjs', 'J-agents-12.pw.mjs', ...CANARY]) assert.ok(wide.files.includes(f), f);
  assert.ok(!pullPick([sweep], touch, { atHead: () => false, reach: boundReach }).files.includes('rooms-fit.pw.mjs'));
  const dir = 'apps/customer/tests/real-app';
  const onDisk = journeyFiles(dir);
  const real = pullPick([sweep], touch, { reach: { ...boundReach, journeyFiles: new Set(onDisk.filter((f) => f.startsWith('J-'))) } });
  assert.ok(real.files.includes('rooms-fit.pw.mjs'));
  assert.deepEqual(targetFiles(real.files.join(' '), onDisk), real.files);
});

test('pullPick: a pick past PR_MAX_FILES runs the bounded set, and keeps the journeys it names', () => {
  assert.equal(PR_MAX_FILES, 100);
  const many = Array.from({ length: PR_MAX_FILES + 1 }, (_, i) => `J-many-${String(i).padStart(3, '0')}.pw.mjs`);
  const head = new Set([...BOUND_HEAD, ...many]);
  const touch = { mode: 'files', full: [], files: many, reach: ['services/svc-bank/src/a.ts: 101 journey file(s) reach it'] };
  const named = namedInputs({ ids: ['J-bank-13'], journeyFiles: head });
  const journeys = [...BOUND_MAP.journeys, ...many];
  const recorded = { 'services/svc-bank/src/a.ts': many.map((f) => journeys.indexOf(f)) };
  const reach = { ...boundReach, map: { ...BOUND_MAP, journeys, serviceFiles: recorded }, journeyFiles: head };
  const pick = pullPick(['services/svc-bank/src/a.ts'], touch, { reach, named });
  assert.ok(pick.files.length <= PR_MAX_FILES);
  const bare = pullPick(['services/svc-bank/src/a.ts'], touch, { reach: { ...reach, map: { ...reach.map, serviceFiles: {} } }, named });
  assert.equal(bare.files.length, head.size);
  assert.ok(pick.files.includes('J-bank-13.pw.mjs'), 'the named journey stays');
  assert.match(pick.bounded, /101 journey files, past a pull request's 100/);
  const at = touch.files.slice(0, PR_MAX_FILES);
  assert.deepEqual(pullPick(['x'], { ...touch, files: at }).files, at, 'exactly at the bound: as it is');
});

test('pullPick: a change that draws a Customer room runs every journey the map records reaching what it changes, past the bound (#9960)', () => {
  const head = new Set([...BOUND_HEAD, 'J-home-ia-05.pw.mjs', 'J-other-01.pw.mjs']);
  const journeys = [...BOUND_MAP.journeys, 'J-home-ia-05.pw.mjs', 'J-other-01.pw.mjs'];
  const table = 'apps/customer/src/features/trade/screen/desk/OrderTables.tsx';
  const map = { ...BOUND_MAP, journeys, customer: { [table]: [journeys.indexOf('J-home-ia-05.pw.mjs')] } };
  const reach = { ...boundReach, map, journeyFiles: head };
  const paths = [table, 'apps/customer/kit-ceilings.json'];
  const touch = journeyTouch(paths, () => true, reach);
  assert.equal(touch.mode, 'full', 'the kit ceilings still make it full');
  const pick = pullPick(paths, touch, { reach });
  assert.ok(pick.files.includes('J-home-ia-05.pw.mjs'), 'the journey the map records reaching the table runs');
  assert.ok(pick.files.includes('J-other-01.pw.mjs'), 'the kit ceilings could reach any journey');
  assert.ok(
    !pullPick(
      [table],
      journeyTouch([table], () => true, reach),
      { reach },
    ).files.includes('J-other-01.pw.mjs'),
  );
  for (const f of CANARY) assert.ok(pick.files.includes(f), f);
  assert.match(
    pick.bounded,
    /the 1 journey file\(s\) the map records reaching the 1 path\(s\) it can narrow \(it draws a Customer room or kit part/,
  );
  assert.equal(pullPick(paths, touch, { reach: { ...reach, map: { ...map, customer: {} } } }).files.length, head.size);
  const many = Array.from({ length: PR_MAX_FILES + 1 }, (_, i) => `J-many-${String(i).padStart(3, '0')}.pw.mjs`);
  const wide = { ...reach, map: { ...map, journeys: [...journeys, ...many] }, journeyFiles: new Set([...head, ...many]) };
  const over = { mode: 'files', full: [], files: many, reach: [] };
  assert.equal(pullPick([table], over, { reach: wide }).files.length, many.length);
  assert.match(pullPick([table], over, { reach: wide }).room, /draws a Customer room or kit part .*all 101 journey files/);
  const ranA = { 'services/svc-bank/src/a.ts': many.map((f) => wide.map.journeys.indexOf(f)) };
  assert.ok(
    pullPick(['services/svc-bank/src/a.ts'], over, { reach: { ...wide, map: { ...wide.map, serviceFiles: ranA } } }).files.length <=
      PR_MAX_FILES,
  );
  assert.equal(pullPick(['services/svc-bank/src/a.ts'], over, { reach: wide }).files.length, wide.journeyFiles.size);
  assert.equal(roomReach(['apps/customer/src/app/beta-volt.test.ts', 'Cargo.lock'], reach), null);
});

test('journeyTouch: a render record or a screen harness file runs no journeys; a product file beside it keeps its pick (#14764)', () => {
  const harness = [
    'apps/customer/render-record/otc.html',
    'apps/customer/render-record/trade__orders--empty.html',
    'apps/customer/src/screens/notifications/harness/main.tsx',
    'apps/customer/src/screens/notifications/harness/index.html',
    'apps/customer/src/screens/notifications/harness/harness-tokens.css',
    'apps/customer/src/features/home/screen/harness/main.tsx',
  ];
  for (const p of harness) assert.deepEqual(pathKind(p), { kind: 'none' }, p);
  assert.deepEqual(journeyTouch(harness), { mode: 'none', full: [], files: [] });
  for (const p of [
    'apps/customer/src/screens/notifications/BellPopover.tsx',
    'apps/customer/src/screens/notifications/harness.tsx',
    'apps/customer/src/app/render-record/compare-parts.tsx',
    'apps/customer/render-record/otc.tsx',
    'apps/customer/kit-ceilings.json',
  ])
    assert.equal(pathKind(p).product, true, p);
  const head = new Set([...BOUND_HEAD, 'J-otc-01.pw.mjs', 'J-other-01.pw.mjs']);
  const journeys = [...BOUND_MAP.journeys, 'J-otc-01.pw.mjs', 'J-other-01.pw.mjs'];
  const screen = 'apps/customer/src/screens/otc/Otc.tsx';
  const map = { ...BOUND_MAP, journeys, customer: { [screen]: [journeys.indexOf('J-otc-01.pw.mjs')] } };
  const reach = { ...boundReach, map, journeyFiles: head };
  const touch = journeyTouch([screen, ...harness], () => true, reach);
  assert.equal(touch.mode, 'files');
  assert.ok(touch.files.includes('J-otc-01.pw.mjs'), 'the screen picks its journey');
  assert.ok(!touch.files.includes('J-other-01.pw.mjs'), 'no render record could reach any journey');
  assert.equal(unnarrowed([screen, ...harness], reach, true), null);
  const grep = spawnSync('git', ['grep', '-lE', String.raw`from ['"][^'"]*/harness/`, '--', 'apps/customer', 'packages'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  assert.ok(grep.status === 0 || grep.status === 1, grep.stderr);
  const imports = grep.stdout.split('\n').filter(Boolean);
  for (const f of imports) assert.ok(/\/harness\//.test(f) || isTest(f), `${f} imports a harness file`);
});

test('pullPick: a bounded set also runs the journeys recorded running each file it changes, most specific first, within PR_MAX_FILES (#12793)', () => {
  const many = Array.from({ length: PR_MAX_FILES + 5 }, (_, i) => `J-hub-${String(i).padStart(3, '0')}.pw.mjs`);
  const journeys = [...BOUND_MAP.journeys, 'J-more-catalogue-09.pw.mjs', ...many];
  const head = new Set([...BOUND_HEAD, 'J-more-catalogue-09.pw.mjs', ...many]);
  const at = (f) => journeys.indexOf(f);
  const hub = 'services/svc-identity/src/auth/auth-service.ts';
  const own = 'services/svc-identity/src/auth/enroll-passkey.ts';
  const wide = 'services/svc-identity/src/sessions.ts';
  const map = {
    ...BOUND_MAP,
    journeys,
    services: { 'services/svc-identity': journeys.map((_, i) => i) },
    serviceFiles: {
      [hub]: journeys.map((_, i) => i),
      [own]: [at('J-more-catalogue-09.pw.mjs'), at('J-bank-13.pw.mjs')],
      [wide]: many.slice(0, PR_MAX_FILES - 2).map(at),
    },
  };
  const reach = { ...boundReach, map, journeyFiles: head, subscribes: () => false };
  const paths = [hub, own, 'services/svc-identity/src/auth/factor-gate.test.ts'];
  const touch = journeyTouch(paths, () => true, reach);
  assert.equal(touch.mode, 'full', 'what the service reaches holds every journey');
  const pick = pullPick(paths, touch, { reach });
  assert.ok(pick.files.includes('J-more-catalogue-09.pw.mjs'), 'a journey recorded running the changed file runs');
  assert.ok(pick.files.length < 20, `the hub every journey ran is left to main's full run: ${pick.files.length}`);
  assert.match(
    pick.bounded,
    /the 2 journey file\(s\) recorded running 1 of the files it changes \(1 more ran in too many journeys to fit 100\), the 2 journey file\(s\) the map can't speak for/,
  );
  const before = pullPick(paths, touch, { reach: { ...reach, map: { ...map, serviceFiles: undefined } } });
  assert.ok(before.files.includes('J-more-catalogue-09.pw.mjs'));
  assert.equal(before.files.length, head.size);
  for (const f of [...CANARY, 'J-agents-12.pw.mjs', 'J-new-01.pw.mjs']) assert.ok(pick.files.includes(f), f);
  const r = ranChanged([hub, own, wide], reach);
  assert.deepEqual([r.paths, r.left, r.files.length], [2, 1, PR_MAX_FILES]);
  assert.ok(r.files.includes('J-more-catalogue-09.pw.mjs'));
  assert.equal(ranChanged(['services/svc-identity/src/new.ts', 'Cargo.lock', paths[2]], reach), null);
  const card = 'apps/customer/src/features/bank/Cards.tsx';
  const cust = { ...reach, map: { ...map, customer: { [card]: [at('J-wallet-05.pw.mjs'), at('J-hub-000.pw.mjs')] } } };
  assert.deepEqual(ranChanged([card], { ...cust, journeyFiles: new Set(['J-wallet-05.pw.mjs']) }).files, ['J-wallet-05.pw.mjs']);
  assert.equal(pullPick(paths, touch, { reach: { ...reach, behind: null } }).files.length, head.size);
});

test("a Playwright file added inside the customer source runs no journeys and leaves the change's own pick (#13110)", () => {
  const dir = 'apps/customer/src/features/trade/screen/perps';
  const added = `${dir}/desk-fit/options-chain-asset-scanner-take-redesign-sizes.pw.mjs`;
  const css = ['options.css', 'redesign-panels.css', 'scanner.css'].map((f) => `${dir}/${f}`);
  const at = (f) => BOUND_MAP.journeys.indexOf(f);
  const map = {
    ...BOUND_MAP,
    full: {},
    customer: Object.fromEntries(css.map((p) => [p, [at('J-bank-13.pw.mjs')]])),
    importers: {},
  };
  assert.deepEqual(headWanted(map, [added, ...css]).dirs, []);
  const head = {
    texts: new Map([added, ...css].map((p) => [p, ''])),
    based: new Set(),
    dirs: new Map(),
  };
  const reach = { map, behind: 0, journeyFiles: new Set(map.journeys), mode: 'reach', head };
  const pick = (paths) =>
    pullPick(
      paths,
      journeyTouch(paths, () => true, reach),
      { reach },
    );
  assert.deepEqual(pick([added, ...css]), pick(css), 'the pick is the style sheets’ own');
  assert.deepEqual([pick(css).mode, pick(css).files], ['files', ['J-bank-13.pw.mjs']]);
  assert.equal(roomReach([added, 'Cargo.lock'], reach), null, 'a test draws no room');
  assert.equal(journeyTouch([added]).mode, 'none');
  for (const f of ['desk-fit/perps-fit.playwright.config.mjs', 'x.test-util.ts']) assert.equal(pathKind(`${dir}/${f}`).kind, 'none', f);
  for (const f of ['PerpDesk.tsx', 'options.css', 'perps.fixtures.mjs']) assert.equal(pathKind(`${dir}/${f}`).product, true, f);
  assert.equal(pathKind('apps/customer/tests/real-app/J-bank-13.pw.mjs').kind, 'file');
  const folder = join(ROOT, 'apps/customer/tests/real-app');
  for (const f of readdirSync(folder).filter((n) => n.endsWith('.mjs')))
    for (const t of importTargets(readFileSync(join(folder, f), 'utf8'), `apps/customer/tests/real-app/${f}`))
      assert.ok(!(t.startsWith('apps/customer/src/') && isTest(t)), `${f} loads ${t}`);
});

test("the lint config, the lint plugins and the agents' files run no journeys; a crate is its service (project-state#3377 item 3)", () => {
  for (const p of [
    '.oxlintrc.json',
    'tooling/lint/oxlint-plugin-garden/absent-rule.js',
    'apps/customer/vitest.render.config.ts',
    'services/svc-tax/vitest.config.ts',
    'tooling/scripts/pre-push-changed.mjs',
    '.claude/skills/verify-intafaced/SKILL.md',
    '.claude/rules/design.md',
  ])
    assert.equal(pathKind(p).kind, 'none', p);
  assert.notEqual(pathKind('apps/customer/vite.config.ts').kind, 'none', 'vite.config.ts builds the customer app and stays in scope');
  assert.equal(
    journeyTouch(['.oxlintrc.json', 'tooling/lint/x.js', 'apps/customer/vitest.render.config.ts', '.claude/settings.json']).mode,
    'none',
  );
  const readers = execFileSync(
    'git',
    [
      'grep',
      '-lE',
      'tooling/lint|\\.oxlintrc|\\.claude/',
      '--',
      'apps/customer/tests/real-app',
      'tooling/scripts/local-*.mjs',
      '.github/actions',
      'tooling/profiles',
      'tooling/infra',
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    },
  )
    .split('\n')
    .filter(Boolean);
  for (const f of readers)
    for (const line of readFileSync(join(ROOT, f), 'utf8')
      .split('\n')
      .filter((l) => /tooling\/lint|\.oxlintrc/.test(l) || l.includes('.claude/')))
      assert.match(line.trim(), /^(\/\/|\*|\/\*)/, `${f} names one outside a comment: ${line.trim()}`);
  assert.deepEqual(CRATE.exec('crates/svc-tax/src/wire.rs').slice(1), ['svc-tax', 'src/wire.rs']);
  assert.equal(CRATE.test('crates/service-kit/src/lib.rs'), false, 'the shared kit is no one service');
  const k = pathKind('crates/svc-tax/src/wire.rs');
  assert.equal(k.product, true);
  assert.equal(k.as, 'services/svc-tax/src/wire.rs');
  const map = {
    v: 1,
    mode: 'reach',
    runs: [{ id: 1 }, { id: 2 }, { id: 3 }],
    journeys: ['J-tax-01.pw.mjs', 'J-bank-13.pw.mjs'],
    full: {},
    services: { 'services/svc-tax': [0] },
  };
  const t = journeyTouch(['crates/svc-tax/src/wire.rs'], () => true, { map, behind: 0, journeyFiles: new Set(map.journeys) });
  assert.deepEqual([t.mode, t.files], ['files', ['J-tax-01.pw.mjs']], "the crate runs its service's journeys");
});

test("real-app-journeys.yml: a pull request's run is never the full suite", () => {
  const t = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8');
  assert.doesNotMatch(t, /scope=full/, 'no full scope for a pull request');
  assert.doesNotMatch(t, /journey-retries/, 'the retries of a full pull-request run are gone with it');
  assert.match(t, /only\+=\(--pull\)/, 'the planner caps a pull request at PR_MAX_SHARDS');
  assert.match(t, /a pull request's journeys run is never the full suite/, 'an empty target on a pull request fails the touch job');
  assert.match(t, /journey-touch\.mjs" --fallback/, 'what cannot be judged runs the CANARY');
  const pick = t.slice(t.indexOf('- name: What this run runs'), t.indexOf('- name: One journeys run per head'));
  assert.doesNotMatch(pick.slice(pick.indexOf('if [ "$SAME_REPO" != true ]')), /echo "mode=run"; echo "target="; \}/);
});

test('replay, 19 Nov 2026: no merged pull request picks the full suite or more than PR_MAX_SHARDS shards, and each keeps the journeys it names', async () => {
  const { loadMap } = await import('./journey-reach-map.mjs');
  const { PR_MAX_SHARDS, UNTIMED_STEP_MS, planShards, shardTarget, stepCounts, targetedShards } =
    await import('../scripts/journey-shards.mjs');
  const { prs } = JSON.parse(readFileSync(new URL('./fixtures/journey-touch-19-nov.json', import.meta.url), 'utf8'));
  assert.equal(prs.length, 147);
  const dir = join(ROOT, 'apps/customer/tests/real-app');
  const journeyFiles = new Set(readdirSync(dir).filter((f) => JOURNEY_TEST.test(`apps/customer/tests/real-app/${f}`)));
  const steps = stepCounts(dir, [...journeyFiles]);
  const durations = new Map([...journeyFiles].map((f) => [f, Math.max(1, steps.get(f)) * UNTIMED_STEP_MS]));
  const reach = { map: loadMap(), behind: 0, journeyFiles, subscribes: () => false, head: null, mode: 'reach' };
  const atHead = (p) => !RUN_FILE.test(p) || journeyFiles.has(RUN_FILE.exec(p)[1]);
  const limit = 40 * 60_000;
  let full = 0;
  let worst = 0;
  for (const pr of prs) {
    const named = namedInputs({ ids: namedJourneyIds({ title: pr.title, branch: pr.branch }), journeyFiles });
    const touch = journeyTouch(pr.paths, atHead, reach, named);
    if (touch.mode === 'full') full += 1;
    const pick = pullPick(pr.paths, touch, { atHead, reach, named });
    assert.notEqual(pick.mode, 'full', `#${pr.number}`);
    for (const f of named?.files ?? []) if (pick.mode !== 'none') assert.ok(pick.files.includes(f), `#${pr.number} keeps ${f}`);
    if (pick.mode === 'none') continue;
    const files = pick.files.filter((f) => durations.has(f));
    const n = targetedShards(files, durations, shardTarget(durations), limit, true);
    const plan = planShards(files, durations, n);
    const longest = Math.max(...plan.map((b) => b.ms));
    assert.ok(n <= PR_MAX_SHARDS, `#${pr.number}: ${n} shards`);
    assert.ok(longest <= limit, `#${pr.number}: a shard of ${Math.round(longest / 60_000)} minutes`);
    worst = Math.max(worst, n);
  }
  assert.ok(full > 60, `the old rule picks full for ${full} of 147`);
  assert.ok(worst <= PR_MAX_SHARDS);
});

test("#9251 (20 Nov 2026): a ready run and the seal read the map at the head's first pull request run, not their own or the newest", () => {
  const H = 'a'.repeat(40);
  const W = '.github/workflows/real-app-journeys.yml';
  const run = (id, created_at, over = {}) => ({ id, event: 'pull_request', head_sha: H, path: W, created_at, ...over });
  const push = run(44761467182, '2026-11-20T15:15:35Z');
  const ready = run(44767108590, '2026-11-20T15:49:19Z');
  const first = Date.parse('2026-11-20T15:15:35Z');
  assert.equal(firstPullRunAt([push, ready], ready), first, "the ready run reads the push run's map");
  assert.equal(firstPullRunAt([], push), first, 'the first run reads its own');
  assert.equal(firstPullRunAt([ready], push), first, 'a list read before the later run exists');
  assert.equal(
    firstPullRunAt(
      [
        run(1, '2026-11-20T14:00:00Z', { head_sha: 'b'.repeat(40) }),
        run(2, '2026-11-20T14:00:00Z', { path: '.github/workflows/ci.yml' }),
        run(3, '2026-11-20T14:00:00Z', { event: 'workflow_dispatch' }),
      ],
      ready,
    ),
    Date.parse(ready.created_at),
    'another head, workflow or event never counts',
  );
  const byHand = { id: 9, event: 'workflow_dispatch', head_sha: H, path: W, created_at: '2026-11-20T16:30:00Z' };
  assert.equal(mapChosenAt([push, ready, byHand]), first);
  assert.equal(mapChosenAt([ready, push]), firstPullRunAt([push], ready), 'the run and the seal agree');
  assert.equal(mapChosenAt([byHand, { ...byHand, created_at: '2026-11-20T16:00:00Z' }]), Date.parse(byHand.created_at));
  assert.equal(mapChosenAt([]), null);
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

test('replay, #14444: product code no recorded run narrows runs every journey that could reach it, never the CANARY alone', () => {
  const F = JSON.parse(readFileSync(new URL('./fixtures/journey-touch-14444.json', import.meta.url), 'utf8'));
  const journeyFiles = new Set(F.journeyFiles);
  const named = namedInputs({ ids: namedJourneyIds({ title: F.title, branch: F.branch }), journeyFiles });
  const reach = { map: F.map, behind: 0, journeyFiles, subscribes: () => false, head: null, mode: 'reach' };
  const touch = journeyTouch(F.paths, () => true, reach, named);
  assert.equal(touch.mode, 'full', 'the script still makes it full');
  const pick = pullPick(F.paths, touch, { reach, named });
  const ids = new Set(pick.files.map((f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1]));
  for (const id of F.broke) assert.ok(ids.has(id), `${id}: ${pick.files.length} files`);
  assert.equal(pick.files.length, journeyFiles.size);
  assert.match(
    pick.bounded,
    /the 414 journey file\(s\) that could reach the 6 product path\(s\) no recorded run narrows \(2 of them could reach any journey/,
  );
  const pkgs = F.paths.filter((p) => p.startsWith('packages/'));
  const alone = pullPick(
    pkgs,
    journeyTouch(pkgs, () => true, reach, named),
    { reach, named },
  );
  for (const id of F.broke)
    assert.ok(
      alone.files.some((f) => f.startsWith(`${id}.`) || f.startsWith(`${id}-`)),
      id,
    );
  const one = ['packages/venue-contracts/src/user-venue-calls.ts'];
  const contracts = pullPick(
    one,
    journeyTouch(one, () => true, reach, null),
    { reach },
  );
  assert.ok(contracts.files.length > PR_MAX_FILES, `${contracts.files.length}`);
  for (const id of F.broke)
    assert.ok(
      contracts.files.some((f) => f.startsWith(`${id}.`)),
      id,
    );
  assert.equal(pullPick(F.paths, touch, { reach: { ...reach, behind: null }, named }).files.length, journeyFiles.size);
  const script = ['tooling/scripts/local-test-venue.mjs'];
  assert.ok(
    pullPick(
      script,
      journeyTouch(script, () => true, reach, named),
      { reach, named },
    ).files.length < 20,
  );
  assert.equal(unnarrowed(F.paths, null, false), null);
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

const idOfFile = (f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1];

test('pullPick keeps reached journeys even when listed in proven-steps.json belowBrowser (project-state#4915: replays #15688, #15546, #15289, #15181, #15018, #14986, #14881)', () => {
  const below = new Set([
    'J-charts-desk-06',
    'J-developer-03',
    'J-charts-desk-07',
    'J-copy-bots-otc-06',
    'J-derivatives-34',
    'J-agents-06',
  ]);
  const cases = [
    ['#15688', 'apps/customer/src/features/charts/Desk.tsx', 'J-charts-desk-06.pw.mjs'],
    ['#15546', 'apps/customer/src/features/developer/Keys.tsx', 'J-developer-03.pw.mjs'],
    ['#15289', 'apps/customer/src/features/charts/Indicators.tsx', 'J-charts-desk-07.pw.mjs'],
    ['#15181', 'apps/customer/src/features/bots/OtcDesk.tsx', 'J-copy-bots-otc-06.pw.mjs'],
    ['#15018', 'apps/customer/src/features/derivatives/PerpBook.tsx', 'J-derivatives-34.pw.mjs'],
    ['#14986', 'apps/customer/src/features/derivatives/PerpMargin.tsx', 'J-derivatives-34.pw.mjs'],
    ['#14881', 'apps/customer/src/features/agents/AgentRun.tsx', 'J-agents-06.pw.mjs'],
  ];
  const allFiles = [...new Set([...cases.map(([, , f]) => f), 'J-wallet-01.pw.mjs', ...CANARY])];
  const customer = Object.fromEntries(cases.map(([, p, f]) => [p, [allFiles.indexOf(f)]]));
  const map = { v: 1, mode: 'reach', runs: [{ id: 1 }, { id: 2 }, { id: 3 }], journeys: allFiles, full: {}, customer };
  const reach = { map, behind: 0, journeyFiles: new Set(allFiles), mode: 'reach' };
  for (const [pr, path, file] of cases) {
    const soloTouch = { mode: 'files', full: [], files: [file] };
    const soloPick = pullPick([path], soloTouch, { reach, below });
    assert.equal(soloPick.mode, 'files', `${pr}: single belowBrowser journey must not collapse to mode none`);
    assert.deepEqual(soloPick.files, [file], `${pr}: keeps ${file}`);
    assert.equal(soloPick.belowBrowser, undefined, `${pr}: no belowBrowser note`);
    const viaTouch = journeyTouch([path], () => true, reach);
    const viaPick = pullPick([path], viaTouch, { reach, below });
    assert.equal(viaPick.mode, 'files', `${pr}: journeyTouch + pullPick stays in files mode`);
    assert.ok(viaPick.files.includes(file), `${pr}: journeyTouch + pullPick keeps reached ${file}`);
  }
  const combined = { mode: 'files', full: [], files: allFiles };
  const combinedPick = pullPick(['apps/customer/src/shared/time.ts'], combined, { below });
  assert.equal(combinedPick.mode, 'files');
  assert.deepEqual(combinedPick.files, allFiles);
  assert.equal(combinedPick.belowBrowser, undefined);

  const overFiles = [
    ...cases.map(([, , f]) => f),
    ...Array.from({ length: PR_MAX_FILES + 5 }, (_, i) => `J-extra-${String(i + 1).padStart(2, '0')}.pw.mjs`),
  ];
  const table = 'apps/customer/src/features/trade/screen/desk/OrderTables.tsx';
  const roomMap = {
    v: 1,
    mode: 'reach',
    runs: [{ id: 1 }, { id: 2 }, { id: 3 }],
    journeys: overFiles,
    full: {},
    customer: { [table]: overFiles.map((_, i) => i) },
  };
  const roomReachInputs = { map: roomMap, behind: 0, journeyFiles: new Set(overFiles), mode: 'reach' };
  const roomTouch = { mode: 'files', full: [], files: overFiles };
  const roomPick = pullPick([table], roomTouch, { reach: roomReachInputs, below });
  assert.equal(roomPick.mode, 'files');
  assert.ok(roomPick.room, 'room branch sets room note');
  assert.equal(roomPick.belowBrowser, undefined);
  assert.ok(roomPick.files.includes('J-charts-desk-06.pw.mjs'), 'room branch keeps belowBrowser journeys');
  assert.equal(roomPick.files.length, overFiles.length);

  const fullTouch = { mode: 'full', full: [{ path: 'tooling/scripts/local-stack-services/charts.mjs', why: 'shared' }], files: [] };
  const boundedMap = { ...map, full: { 'J-developer-03.pw.mjs': 'no run speaks for it' } };
  const boundedReach = { ...reach, map: boundedMap };
  const named = namedInputs({ ids: ['J-agents-06'], journeyFiles: new Set(allFiles) });
  const boundedPick = pullPick([cases[0][1], 'tooling/scripts/local-stack-services/charts.mjs'], fullTouch, {
    reach: boundedReach,
    named,
    below,
  });
  assert.equal(boundedPick.mode, 'files');
  assert.ok(boundedPick.bounded, 'bounded branch sets bounded note');
  assert.equal(boundedPick.belowBrowser, undefined);
  assert.ok(boundedPick.files.includes('J-charts-desk-06.pw.mjs'), 'bounded branch keeps reached belowBrowser journey');
  assert.ok(boundedPick.files.includes('J-developer-03.pw.mjs'), 'bounded branch keeps always-run belowBrowser journey');
  assert.ok(boundedPick.files.includes('J-agents-06.pw.mjs'), 'bounded branch keeps named belowBrowser journey');
  assert.ok(boundedPick.files.includes(CANARY[0]), 'bounded branch keeps CANARY');

  const directPath = ['apps/customer/tests/real-app/J-charts-desk-06.pw.mjs'];
  const directPick = pullPick(directPath, journeyTouch(directPath), { below });
  assert.equal(directPick.mode, 'files');
  assert.deepEqual(directPick.files, ['J-charts-desk-06.pw.mjs']);
  assert.equal(directPick.belowBrowser, undefined);

  const docsPick = pullPick(['docs/README.md'], journeyTouch(['docs/README.md']), { below });
  assert.equal(docsPick.mode, 'none');
  assert.deepEqual(docsPick.files, []);
  assert.equal(docsPick.belowBrowser, undefined);

  for (const [f, t] of checkoutJourneyTexts(ROOT) ?? []) {
    const id = idOfFile(f);
    if (!id) continue;
    const other = [...t.matchAll(/['"`](J-[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d+) #\d+/g)].map((m) => m[1]).find((x) => x !== id);
    assert.equal(other, undefined, `${f} holds a step of ${other}: every journey file holds only its own journey's steps`);
  }
});

test('replay, #14591: a crate integration test, bench or example touches no journey; its src/ is still product code', () => {
  const F = JSON.parse(readFileSync(new URL('./fixtures/journey-touch-14444.json', import.meta.url), 'utf8'));
  const journeyFiles = new Set(F.journeyFiles);
  const reach = { map: F.map, behind: 0, journeyFiles, subscribes: () => false, head: null, mode: 'reach' };
  const paths = ['crates/svc-ledger/tests/invariants.rs', 'crates/svc-ledger/tests/invariants_pg.rs', 'crates/svc-ledger/tests/it.rs'];
  for (const p of [
    ...paths,
    'crates/svc-matching/benches/book.rs',
    'crates/trade-signer/examples/shadow.rs',
    'crates/svc-tax/tests/fixtures/a.json',
  ])
    assert.deepEqual(pathKind(p), { kind: 'none' }, p);
  const touch = journeyTouch(paths, () => true, reach, null);
  assert.deepEqual(touch, { mode: 'none', full: [], files: [] });
  assert.equal(pullPick(paths, touch, { reach }).mode, 'none');
  const src = ['crates/svc-ledger/src/posting/mod.rs'];
  const alone = pullPick(
    src,
    journeyTouch(src, () => true, reach, null),
    { reach },
  );
  const both = pullPick(
    [...src, ...paths],
    journeyTouch([...src, ...paths], () => true, reach, null),
    { reach },
  );
  assert.deepEqual(both.files, alone.files);
  for (const p of ['crates/svc-ledger/src/posting/mod.rs', 'crates/svc-ledger/Cargo.toml', 'crates/svc-ledger/migrations/0001.sql']) {
    const k = pathKind(p);
    assert.equal(k.product, true, p);
    assert.equal(k.as, p.replace(/^crates\//, 'services/'), p);
  }
  assert.equal(alone.files.length, journeyFiles.size);
  for (const p of ['crates/svc-ledger/src/tests/mod.rs', 'crates/svc-ledger/src/tests.rs', 'services/svc-pay/tests/it.rs'])
    assert.notDeepEqual(pathKind(p), { kind: 'none' }, p);
  assert.ok(isTest('crates/svc-ledger/tests/it.rs') && !isTest('crates/svc-ledger/src/lib.rs'));
});

test('a full change runs its bounded set, never every browser-kept file (#14700, 8 Dec 2026)', () => {
  const journeyFiles = new Set(['J-a-01.pw.mjs', 'J-b-01.pw.mjs', 'J-c-01.pw.mjs', ...CANARY]);
  const below = new Set(['J-c-01']);
  const paths = ['tooling/ci/main-first.mjs'];
  const t = journeyTouch(paths);
  assert.equal(t.mode, 'full');
  const named = namedInputs({ ids: ['J-a-01'], journeyFiles });
  const pick = pullPick(paths, t, { named, below });
  assert.equal(pick.mode, 'files');
  assert.deepEqual([...pick.files].sort(), ['J-a-01.pw.mjs', ...CANARY].sort());
  assert.ok(!pick.files.includes('J-b-01.pw.mjs'), 'a browser-kept journey it neither changes, names nor reaches stays out');
  assert.doesNotMatch(pick.bounded, /browser-kept journey file\(s\) at the head instead/);
  assert.deepEqual([...pullPick(paths, t, { named }).files].sort(), [...pick.files].sort());
});

test('JUDGE_ONLY: a change only the judges read runs the CANARY, never the browser-kept set, and adds nothing beside other paths (8 Dec 2026)', () => {
  for (const f of JUDGE_ONLY) assert.equal(pathKind(f).kind, 'judge', f);
  const below = new Set(['J-a-01']);
  const base = ['docs/runbooks/journey-baseline.json', 'docs/runbooks/regression-issue-state.md'];
  const t = journeyTouch(base);
  assert.equal(t.mode, 'files');
  assert.deepEqual([...t.files].sort(), [...CANARY].sort());
  assert.deepEqual([...pullPick(base, t, { below }).files].sort(), [...CANARY].sort());
  for (const f of ['tooling/ci/journey-verdict.mjs', 'tooling/ci/journey-seal.mjs', 'tooling/ci/journey-touch.mjs'])
    assert.deepEqual([...journeyTouch([f]).files].sort(), [...CANARY].sort(), f);
  for (const f of ['tooling/ci/journey-shard.sh', 'tooling/ci/postgres-skip-durability.sh', 'docs/roadmap/journeys.json']) {
    const v = journeyTouch([f, 'tooling/ci/journey-verdict.mjs']);
    assert.equal(v.mode, 'full', f);
    assert.deepEqual(
      v.full.map((x) => x.path),
      [f],
      `${f}: the judge file is never the reason`,
    );
  }
  const mixed = journeyTouch(['tooling/ci/journey-verdict.mjs', 'apps/customer/src/app/App.tsx']);
  assert.deepEqual(
    mixed.full.map((x) => x.path),
    ['apps/customer/src/app/App.tsx'],
  );
});

// Catches: scoped reuse skipping an excluded journey or reusing a failed ancestor run instead of clean/in-progress runs, which types, lint and quiet-carry reuse tests miss.
test('applyScopedReuse (project-state#4915): leaves out untouched journeys from clean or running scoped runs, never excluded or failed ones', () => {
  const REPO = 'INTAFACED/intafaced';
  const OLD = 'a'.repeat(40);
  const FAIL_SHA = 'b'.repeat(40);
  const journeyFiles = new Set(['J-a-01.pw.mjs', 'J-b-01.pw.mjs', 'J-c-01.pw.mjs']);
  const prRun = (id, sha, over = {}) => ({
    id,
    head_sha: sha,
    event: 'pull_request',
    status: 'completed',
    conclusion: 'success',
    path: '.github/workflows/real-app-journeys.yml',
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    ...over,
  });
  const pickOf = (sha, target) => ({ head: sha, pr: 42, mode: 'run', target, named: '', named_read: true });
  const reused = new Map();
  const going = new Map();
  const how = applyScopedReuse({
    target: 'J-a-01.pw.mjs J-b-01.pw.mjs J-c-01.pw.mjs',
    reused,
    going,
    scoped: [
      { sha: FAIL_SHA, excluded: ['J-a-01.pw.mjs'] },
      { sha: OLD, excluded: ['J-a-01.pw.mjs'] },
    ],
    runsFor: (c) =>
      c === FAIL_SHA
        ? [prRun(50, FAIL_SHA, { conclusion: 'failure' })]
        : [prRun(40, OLD, { status: 'completed', conclusion: 'success' }), prRun(41, OLD, { status: 'in_progress', conclusion: null })],
    picksFor: (c) =>
      c === FAIL_SHA
        ? new Map([[50, pickOf(FAIL_SHA, 'J-a-01.pw.mjs J-b-01.pw.mjs J-c-01.pw.mjs')]])
        : new Map([
            [40, pickOf(OLD, 'J-a-01.pw.mjs J-b-01.pw.mjs')],
            [41, pickOf(OLD, 'J-c-01.pw.mjs')],
          ]),
    journeyFiles,
    named: [],
    repo: REPO,
    pr: 42,
    self: 99,
  });
  assert.match(how, /scoped carry across delta/);
  assert.equal(reused.has('J-a-01.pw.mjs'), false, 'excluded journey must re-run on head');
  assert.equal(reused.get('J-b-01.pw.mjs'), 40, 'clean completed scoped run covers untouched journey');
  assert.equal(reused.get('J-c-01.pw.mjs'), 41, 'in-progress scoped run covers untouched journey');
  assert.deepEqual([...going.keys()], [41], 'only in-progress carried run is waited on');
  const trimmed = afterReuse('J-a-01.pw.mjs J-b-01.pw.mjs J-c-01.pw.mjs', reused, how);
  assert.equal(trimmed.mode, 'run');
  assert.equal(trimmed.target, 'J-a-01.pw.mjs');
});

// Catches: a pull request that again runs, or a seal that again requires, every reached journey; one that drops a critical flow, or the journey file it edits. The reach tests above run on PR_JOURNEYS=all, so they miss it.
test('a pull request runs only the critical flows it reaches, and PR_JOURNEYS=all brings the rest back (Nino, 19 Dec 2026, project-state#5091)', () => {
  const files = (...xs) => ({ mode: 'files', full: [], files: xs });
  const product = ['services/svc-bank/src/a.ts'];
  delete process.env.PR_JOURNEYS;
  try {
    assert.equal(prPick(product, files('J-bank-13.pw.mjs', 'J-agents-12.pw.mjs')).mode, 'none', 'no critical flow reached: nothing runs');
    assert.deepEqual(prPick(product, files('J-bank-13.pw.mjs', 'J-cex-spot-01.pw.mjs', 'J-cex-spot-01-hl-venue.pw.mjs')).files, [
      'J-cex-spot-01.pw.mjs',
      'J-cex-spot-01-hl-venue.pw.mjs',
    ]);
    assert.deepEqual(
      prPick(['apps/customer/tests/real-app/J-bank-13.pw.mjs'], files('J-bank-13.pw.mjs')).files,
      ['J-bank-13.pw.mjs'],
      'its own journey file',
    );
    assert.deepEqual(
      prPick(product, files('J-bank-13.pw.mjs'), { named: { files: ['J-bank-13.pw.mjs'] } }).files,
      ['J-bank-13.pw.mjs'],
      'a journey its title names',
    );
    assert.deepEqual(
      prPick(
        ['packages/venue-hyperliquid/recordings/J-cex-spot-04-hl-venue.json'],
        files('J-bank-13.pw.mjs', 'J-cex-spot-04-hl-venue.pw.mjs', 'J-cex-spot-04-venue.pw.mjs', 'J-cex-spot-04.pw.mjs'),
      ).files,
      ['J-cex-spot-04-hl-venue.pw.mjs', 'J-cex-spot-04-venue.pw.mjs', 'J-cex-spot-04.pw.mjs'],
      'every file of the journey its own file belongs to: the verdict judges every proven step of a journey that ran (#16240)',
    );
    assert.deepEqual(
      prPick(product, files('J-bank-13.pw.mjs', 'J-bank-13-venue.pw.mjs', 'J-agents-12.pw.mjs'), {
        named: { files: ['J-bank-13.pw.mjs'] },
      }).files,
      ['J-bank-13.pw.mjs', 'J-bank-13-venue.pw.mjs'],
      'every file of a journey its title names',
    );
    assert.equal(CRITICAL.size, 12);
    assert.deepEqual(['J-cex-spot-01-hl-venue.pw.mjs', 'apps/customer/tests/real-app/J-wallet-26.pw.mjs'].map(journeyOf), [
      'J-cex-spot-01',
      'J-wallet-26',
    ]);
    assert.ok(
      CANARY.some((f) => CRITICAL.has(journeyOf(f))),
      'the canary keeps a critical flow',
    );
    process.env.PR_JOURNEYS = 'all';
    assert.deepEqual(
      prPick(product, files('J-bank-13.pw.mjs', 'J-agents-12.pw.mjs')),
      pullPick(product, files('J-bank-13.pw.mjs', 'J-agents-12.pw.mjs')),
    );
  } finally {
    process.env.PR_JOURNEYS = 'all';
  }
});
