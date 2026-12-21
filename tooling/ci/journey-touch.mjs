#!/usr/bin/env node
import { runJobs, runJobsSync } from './run-jobs.mjs';
import { execFileSync } from 'node:child_process';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JOURNEY_TEST, isSharedSetup, pullFiles } from './journey-seal.mjs';
import { TOUCH_JOB } from './main-first.mjs';
import {
  REACH_MAP_MODE,
  alwaysRun,
  builtMap,
  fileReach,
  headWanted,
  isTest,
  loadMap,
  mapProblem,
  newerMap,
  pathReach,
  reachSelect,
  readHead,
  runsBehind,
  subscribesVia,
} from './journey-reach-map.mjs';
import { runGh } from './api-budget.mjs';
import { reachesLook } from './look-paths.mjs';
import { carriedHeads, supersededRuns } from './journey-carry.mjs';
import { changesHiding } from './night-tests.mjs';

export const RUN_FILE = /^apps\/customer\/tests\/real-app\/([A-Za-z0-9._-]+\.pw\.mjs)$/;
export const HL_RECORDING = /^packages\/venue-hyperliquid\/recordings\/(J-[A-Za-z0-9._-]+-venue)\.json$/;

export const printable = (p) => String(p).replace(/[\u0000-\u001f\u007f]/g, '?');

export const JOURNEY_CI = [
  'tooling/ci/journey-seal.mjs',
  'tooling/ci/journey-touch.mjs',
  'tooling/ci/journey-shard.sh',
  'tooling/ci/journey-shard.test.mjs',
  'tooling/ci/postgres-skip-durability.sh',
  'tooling/ci/test-env.sh',
  'tooling/ci/journey-carry.mjs',
  'tooling/ci/journey-carry.test.mjs',
  'tooling/ci/journey-verdict.mjs',
  'tooling/ci/journey-verdict.test.mjs',
  'tooling/ci/proven-steps.json',
  'tooling/ci/proven-steps.mjs',
  'tooling/ci/beta-hides.mjs',
  'tooling/ci/night-tests.mjs',
  'tooling/ci/beta-proof-held.json',
  'tooling/ci/shard-download.mjs',
  'tooling/ci/stack-log-window.mjs',
  'tooling/ci/journey-reach-map.mjs',
  'tooling/ci/journey-reach-map.json',
  'tooling/ci/tooling-reach.mjs',
  'tooling/ci/post-merge-trust.mjs',
  'tooling/ci/menu-reach.mjs',
  'tooling/ci/menu-reach.test.mjs',
  'tooling/ci/review-marker.mjs',
  'tooling/ci/look-paths.mjs',
  'tooling/ci/workflow-concurrency.test.mjs',
  'tooling/ci/factory-switch.mjs',
  'tooling/ci/api-budget.mjs',
  'tooling/ci/api-count.mjs',
  'tooling/ci/github-fetch.mjs',
  'tooling/ci/run-jobs.mjs',
  'tooling/ci/main-first.mjs',
  'tooling/ci/journeys-revert.mjs',
  'tooling/ci/journeys-revert-probe.mjs',
  'tooling/ci/journeys-revert-probe.sh',
  'tooling/ci/app-token.mjs',
  'tooling/ci/bisect-main.mjs',
  'tooling/ci/exact-revert.mjs',
  'tooling/ci/assert-test-db-env.mjs',
  'tooling/ci/test-judge.mjs',
  'tooling/ci/judged-paths.mjs',
  'tooling/ci/test-judge/JUDGE.md',
];

export const JUDGE_ONLY = [
  'tooling/ci/journey-seal.mjs',
  'tooling/ci/journey-touch.mjs',
  'tooling/ci/journey-carry.mjs',
  'tooling/ci/journey-carry.test.mjs',
  'tooling/ci/journey-verdict.mjs',
  'tooling/ci/journey-verdict.test.mjs',
  'tooling/ci/proven-steps.json',
  'tooling/ci/proven-steps.mjs',
  'tooling/ci/beta-hides.mjs',
  'tooling/ci/night-tests.mjs',
  'tooling/ci/beta-proof-held.json',
  'tooling/ci/tooling-reach.mjs',
  'tooling/ci/post-merge-trust.mjs',
  'tooling/ci/menu-reach.mjs',
  'tooling/ci/menu-reach.test.mjs',
  'tooling/ci/review-marker.mjs',
  'tooling/ci/look-paths.mjs',
  'tooling/ci/workflow-concurrency.test.mjs',
  'tooling/ci/factory-switch.mjs',
  'tooling/ci/api-budget.mjs',
  'tooling/ci/api-count.mjs',
  'tooling/ci/github-fetch.mjs',
  'tooling/ci/run-jobs.mjs',
  'tooling/ci/journeys-revert.mjs',
  'tooling/ci/app-token.mjs',
  'tooling/ci/bisect-main.mjs',
  'tooling/ci/exact-revert.mjs',
  'tooling/ci/test-judge.mjs',
  'tooling/ci/judged-paths.mjs',
  'tooling/ci/test-judge/JUDGE.md',
  'docs/runbooks/journey-baseline.json',
  'docs/runbooks/regression-issue-state.md',
];
export const DOCS_READ = [
  'docs/roadmap/',
  'docs/runbooks/',
  'docs/audits/',
  'docs/agents/',
  'docs/adr/2026-11-10-launch-money-model.md',
  'docs/decisions/s2s-body-bind.md',
  'docs/pay/MERCHANT-PUBLIC-API-QUICKSTART.md',
  'docs/CODEOWNERS',
  'docs/LOCAL-TEST-STACK.md',
  'docs/OWNER-OPS-CHECKLIST-2026-07-31.md',
  'docs/OWNER-SETTINGS.md',
  'docs/RUNNING.md',
  'docs/THREAT-MODEL-BLUEPRINT-ATTESTATIONS.md',
];

export const FACTORY_SCRIPTS = [
  'tooling/scripts/agent-models.test.mjs',
  'tooling/scripts/fleet-tip-image.mjs',
  'tooling/scripts/journey-baseline-guard.test.mjs',
  'tooling/scripts/journey-fail-fast-retries.test.mjs',
  'tooling/scripts/journey-freeze-guard.test.mjs',
  'tooling/scripts/journey-reach.test.mjs',
  'tooling/scripts/journey-screens.test.mjs',
  'tooling/scripts/journey-world.test.mjs',
  'tooling/scripts/local-founder-seed.test.mjs',
  'tooling/scripts/local-jobs.test.mjs',
  'tooling/scripts/local-tester-seed.test.mjs',
  'tooling/scripts/mvn-run.test.mjs',
  'tooling/scripts/order-path-cx8-boot.test.mjs',
  'tooling/scripts/owner-settings.test.mjs',
  'tooling/scripts/pre-push-bug-imports.mjs',
  'tooling/scripts/pre-push-bug-imports.test.mjs',
  'tooling/scripts/pre-push-changed.mjs',
  'tooling/scripts/pre-push-changed.property.test.mjs',
  'tooling/scripts/pre-push-changed.test.mjs',
  'tooling/scripts/pre-push-ci-running.mjs',
  'tooling/scripts/pre-push-ci-running.test.mjs',
  'tooling/scripts/pre-push-hook.test.mjs',
  'tooling/scripts/pre-push-wire-replay.mjs',
  'tooling/scripts/pre-push-wire-replay.test.mjs',
  'tooling/scripts/real-app-navigation.test.mjs',
  'tooling/scripts/real-app-services.test.mjs',
  'tooling/scripts/real-app-tool-error.test.mjs',
  'tooling/scripts/review-before-push.mjs',
  'tooling/scripts/review-before-push.test.mjs',
  'tooling/scripts/roadmap.test.mjs',
  'tooling/scripts/runtime-safety.test.mjs',
  'tooling/scripts/service-reach.test.mjs',
  'tooling/scripts/services-map.mjs',
  'tooling/scripts/services-map.test.mjs',
  'tooling/scripts/setup-github.mjs',
  'tooling/scripts/truth-check.mjs',
  'tooling/scripts/truth-check.test.mjs',
];

const FULL_RULES = [
  [
    /^tooling\/scripts\//,
    'a script under tooling/scripts (the stack, the TEST market maker, the seed, world-restore or a script journeys import)',
  ],
  [/^\.github\/workflows\/real-app-journeys\.yml$/, 'the journeys workflow'],
  [/^\.github\/actions\//, 'an action the journeys workflow uses'],
  [
    { test: (p) => DOCS_READ.some((d) => (d.endsWith('/') ? p.startsWith(d) : p === d)) },
    'a doc the journeys run, the stack or a service reads or names (DOCS_READ)',
  ],
  [/^tooling\/(profiles|infra)\//, 'the stack’s environment (tooling/profiles, tooling/infra)'],
  [
    /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json|tsconfig[^/]*\.json|\.npmrc|\.nvmrc|\.node-version|\.env\.example|docker-compose[^/]*\.ya?ml)$/,
    'a root build or environment file',
  ],
];

const NONE_RULES = [
  (p) => p.startsWith('.github/') && !/^\.github\/(workflows\/real-app-journeys\.yml|actions\/)/.test(p),
  (p) => p.startsWith('.githooks/'),
  (p) => p.startsWith('tooling/ci/') && !JOURNEY_CI.includes(p),
  (p) => /^(apps|services|packages)\//.test(p) && /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) && !p.startsWith('apps/customer/tests/real-app/'),
  (p) => p.startsWith('apps/customer/src/') && isTest(p),
  (p) => p.startsWith('crates/') && isTest(p),
  (p) => LOOK_HARNESS.test(p),
  (p) => /^[^/]+\.md$/.test(p),
  (p) => p.startsWith('docs/'),
  (p) => p === '.oxlintrc.json' || p.startsWith('tooling/lint/') || p.startsWith('.claude/'),
  (p) => /^(apps|services|packages)\//.test(p) && /(?:^|\/)vitest(?:\.[^/]+)?\.config\.[cm]?[jt]s$/.test(p),
  (p) => p.startsWith('sdks/'),
];

export const LOOK_HARNESS = /^apps\/customer\/(?:render-record\/[^/]+\.html|src\/(?:[^/]+\/)*harness\/[^/]+)$/;

const PRODUCT = 'product code, and no map recorded from real runs says which journeys reach it yet';

export const CRATE = /^crates\/(svc-[a-z0-9-]+)\/(.+)$/;

const JOURNEY_ID = /\bJ-[a-z0-9]+(?:-[a-z0-9]+)*-\d+\b/gi;

export function namedJourneyIds({ title = '', branch = '' } = {}) {
  const ids = new Set();
  for (const t of [title, branch]) for (const m of String(t ?? '').matchAll(JOURNEY_ID)) ids.add(m[0].toLowerCase().replace(/^j-/, 'J-'));
  return [...ids].sort();
}

export function namedInputs({ ids, journeyFiles, importers = null }) {
  if (!ids?.length || !journeyFiles) return null;
  const want = new Set(ids);
  const files = [...journeyFiles].filter((f) => want.has(JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1])).sort();
  if (!files.length) return null;
  return { ids: [...ids], files, journeyFiles, ...(importers ? { importers } : {}) };
}

export function withSiblings(files, journeyFiles) {
  const list = [...new Set(files)];
  if (!journeyFiles) return list.sort();
  const idOf = (f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1];
  const ids = new Set(list.map(idOf).filter(Boolean));
  return [...new Set([...list, ...[...journeyFiles].filter((f) => ids.has(idOf(f)))])].sort();
}

export function dispatchTarget(input, journeyFiles) {
  const idOf = (f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1];
  const names = String(input ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .flatMap((f) => {
      if (!journeyFiles || JOURNEY_FILE_NAME.test(f)) return [f];
      const files = [...journeyFiles].filter((j) => idOf(j) === f);
      return files.length ? files : [f];
    });
  return withSiblings(names, journeyFiles).join(' ');
}

export const STACK_FILE = /^tooling\/(?:scripts\/local-stack-services\/[a-z0-9-]+\.mjs|profiles\/test-owner-values\/[a-z0-9-]+\.json)$/;

export const ROOT_DEPLOY_FILE = /^(?:docker-compose[^/]*\.ya?ml|\.env\.example)$/;

export const HELPER = /^apps\/customer\/tests\/real-app\/([A-Za-z0-9._-]+\.mjs)$/;

export const STACK_HELPERS = [
  'admin.mjs',
  'agents.mjs',
  'closed-in-view.mjs',
  'copy.mjs',
  'desk.mjs',
  'dex.mjs',
  'fail-fast-once.mjs',
  'futures-desk.mjs',
  'journey.mjs',
  'market.mjs',
  'merchant.mjs',
  'notices.mjs',
  'p2p.mjs',
  'real-app.playwright.config.mjs',
  'services.mjs',
  'stack.mjs',
  'staff.mjs',
  'test-wallet.mjs',
  'venue.mjs',
  'world-line.mjs',
  'world-restore.mjs',
];

export const STACK_CANARY = 'tooling/scripts/local-test-stack.mjs';

export const CANARY = [
  'J-cex-spot-01-hl-venue.pw.mjs',
  'J-cex-spot-01.pw.mjs',
  'J-home-ia-01-custodial.pw.mjs',
  'J-home-ia-01-venue.pw.mjs',
  'J-home-ia-01.pw.mjs',
  'J-identity-01.pw.mjs',
  'J-p2p-01.pw.mjs',
];

const narrowHelper = (p) => {
  const m = HELPER.exec(p);
  return Boolean(m) && !m[1].endsWith('.pw.mjs') && !STACK_HELPERS.includes(m[1]);
};

export const joinedPaths = (t) =>
  String(t)
    .replace(/['"`]\s*,\s*['"`]/g, '/')
    .replace(/\/[ \t]*\r?\n[ \t]*(?:\/\/|\*)[ \t]*/g, '/');

export function stackImporters(paths, texts) {
  const all = [...new Set(paths)].map(String);
  const helpers = all.filter(narrowHelper).map((p) => HELPER.exec(p)[1]);
  const canary = all.includes(STACK_CANARY);
  const names = all.filter((p) => !narrowHelper(p) && p !== STACK_CANARY).map((p) => p.replace(/^tooling\/(?:scripts|profiles)\//, ''));
  const sources = new Map([...texts].map(([f, t]) => [f, joinedPaths(t)]));
  const reaches = new Set(
    [...sources].filter(([f, t]) => names.some((n) => t.includes(n)) || helpers.some((h) => f !== h && t.includes(h))).map(([f]) => f),
  );
  const uses = new Map([...sources].map(([f, t]) => [f, [...t.matchAll(/(['"`])\.\/([A-Za-z0-9._-]+\.mjs)\1/g)].map((m) => m[2])]));
  for (let grew = true; grew;) {
    grew = false;
    for (const [f, deps] of uses)
      if (!reaches.has(f) && deps.some((d) => reaches.has(d))) {
        reaches.add(f);
        grew = true;
      }
  }
  const isJourney = (f) => JOURNEY_TEST.test(`apps/customer/tests/real-app/${f}`);
  if (helpers.length) {
    const named = (f) => [...sources].some(([g, t]) => g !== f && t.includes(f));
    for (const f of reaches) {
      if (isJourney(f) || helpers.includes(f)) continue;
      if (f.endsWith('.pw.mjs') || STACK_HELPERS.includes(f) || !named(f)) return null;
    }
  }
  const out = [...reaches].filter(isJourney);
  if (canary) {
    if (!CANARY.every((f) => sources.has(f))) return null;
    out.push(...CANARY);
  }
  return [...new Set(out)].sort();
}

export function pathKind(path) {
  const k = kindOf(String(path));
  const p = String(path);
  return STACK_FILE.test(p) || ROOT_DEPLOY_FILE.test(p) || narrowHelper(p) || p === STACK_CANARY ? { ...k, stack: true } : k;
}

function kindOf(p) {
  if (isSharedSetup(p)) return { kind: 'full', why: 'the journey stack’s shared setup (SHARED_SETUP)' };
  const run = RUN_FILE.exec(p);
  if (run && JOURNEY_TEST.test(p)) return { kind: 'file', file: run[1] };
  if (run)
    return {
      kind: 'full',
      why: 'a run file that holds no journey steps (a look sweep), which runs itself, while only a clean full run shows it broke nothing else',
      sweep: run[1],
    };
  const recording = HL_RECORDING.exec(p);
  if (recording && JOURNEY_TEST.test(`apps/customer/tests/real-app/${recording[1]}.pw.mjs`))
    return { kind: 'file', file: `${recording[1]}.pw.mjs` };
  if (JUDGE_ONLY.includes(p)) return { kind: 'judge', why: 'a file only the judges read (JUDGE_ONLY)' };
  if (JOURNEY_CI.includes(p)) return { kind: 'full', why: 'a check the journeys run uses (JOURNEY_CI)' };
  if (FACTORY_SCRIPTS.includes(p)) return { kind: 'none' };
  for (const [re, why] of FULL_RULES) if (re.test(p)) return { kind: 'full', why };
  if (NONE_RULES.some((r) => r(p))) return { kind: 'none' };
  if (/^(apps|services|packages)\//.test(p)) return { kind: 'full', why: PRODUCT, product: true };
  const crate = CRATE.exec(p);
  if (crate) return { kind: 'full', why: PRODUCT, product: true, as: `services/${crate[1]}/${crate[2]}` };
  return { kind: 'full', why: UNPLACED };
}

export const UNPLACED = 'a path no rule places, so the safe default';

export function quietTooling(path, reach = null) {
  const p = String(path);
  if (!reach || !/^tooling\/[A-Za-z0-9_.@/-]+$/.test(p) || kindOf(p).why !== UNPLACED) return false;
  return !reach.some((e) => (e.endsWith('/') || e.endsWith('*') ? p.startsWith(e.replace(/[*]$/, '')) : e === p));
}

export const mayBeQuiet = (paths) => [...(paths ?? [])].some((p) => String(p).startsWith('tooling/') && kindOf(String(p)).why === UNPLACED);

export function journeyTouch(paths, atHead = () => true, reach = null, named = null, tooling = null) {
  const all = [...new Set(paths ?? [])];
  const quiet = (p) => quietTooling(p, tooling);
  if (all.length && all.some(quiet) && all.every((p) => quiet(p) || pathKind(p).kind === 'none'))
    return { mode: 'none', full: [], files: [] };
  const full = [];
  const product = [];
  const stack = [];
  const files = new Set();
  const spelled = new Map();
  for (const p of [...new Set(paths ?? [])].sort()) {
    const k = pathKind(p);
    if (k.kind === 'full' && k.product) {
      product.push(k.as ?? p);
      if (k.as) spelled.set(k.as, p);
    } else if (k.stack) stack.push({ path: printable(p), why: k.why });
    else if (k.kind === 'full') full.push({ path: printable(p), why: k.why });
    else if (k.kind === 'file' && atHead(p)) files.add(k.file);
    else if (k.kind === 'judge') for (const f of CANARY) files.add(f);
  }
  let because;
  let byName;
  if (product.length && named && !reach) {
    if (full.length) for (const p of product) full.push({ path: printable(spelled.get(p) ?? p), why: PRODUCT });
    else {
      for (const f of named.files) files.add(f);
      byName = `it names ${named.ids.join(', ')}, so its ${product.length} product path(s) run ${named.files.join(', ')}, and main's full run judges the rest`;
    }
  } else if (product.length && !full.length && reach) {
    const sel = reachSelect({
      map: reach.map,
      paths: product,
      behind: reach.behind,
      atHead: reach.journeyFiles,
      subscribes: reach.subscribes,
      head: reach.head ?? null,
      ...(reach.mode ? { mode: reach.mode } : {}),
    });
    if (sel.mode === 'files') {
      for (const f of sel.files) files.add(f);
      because = sel.because.map(printable);
      if (named) {
        for (const f of named.files) files.add(f);
        byName = `it names ${named.ids.join(', ')}, so its ${product.length} product path(s) run ${named.files.join(', ')} and the ${sel.files.length} journey file(s) the touched-journeys map says reach them`;
      }
    } else for (const p of product) full.push({ path: printable(spelled.get(p) ?? p), why: printable(sel.why) });
  } else for (const p of product) full.push({ path: printable(spelled.get(p) ?? p), why: PRODUCT });
  const importers = stack.length && !full.length ? (named?.importers?.(stack.map((x) => x.path)) ?? null) : null;
  if (importers) {
    for (const f of [...named.files, ...importers]) files.add(f);
    byName = `${byName ? `${byName}; ` : ''}it names ${named.ids.join(', ')}, so its ${stack.length} stack file(s) run ${named.files.join(', ')} and the ${importers.length} journey file(s) using them`;
  } else full.push(...stack);
  full.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const list = withSiblings(files, named?.journeyFiles ?? reach?.journeyFiles ?? null);
  const out = { mode: full.length ? 'full' : list.length ? 'files' : 'none', full, files: list };
  if (byName && !full.length)
    return {
      ...out,
      named: printable(byName),
      ...(because ? { reach: because } : {}),
      ...(importers ? { stack: stack.map((x) => x.path), importers } : {}),
    };
  return because && !full.length ? { ...out, reach: because } : out;
}

export const PR_MAX_FILES = 100;

export function pullPick(paths, touch, opts = {}) {
  const night = nightOnly(paths, opts);
  if (!night.size) return dayPick(paths, touch, opts);
  const day = (files) => files.filter((f) => !night.has(f));
  const pick = dayPick(paths, touch.mode === 'files' ? { ...touch, files: day(touch.files) } : touch, opts);
  if (pick.mode !== 'files') return pick;
  const files = day(pick.files);
  return { ...pick, files: files.length ? files : CANARY.filter((f) => opts.reach.journeyFiles.has(f)) };
}

export const CRITICAL = new Set([
  'J-identity-01',
  'J-identity-02',
  'J-wallet-24',
  'J-wallet-09',
  'J-wallet-26',
  'J-wallet-01',
  'J-cex-spot-01',
  'J-derivatives-01',
  'J-cex-spot-05',
  'J-derivatives-04',
  'J-derivatives-33',
  'J-portfolio-01',
]);
export const journeyOf = (file) => /^(J-[a-z][\w-]*?-\d+)(?![\d])/.exec(String(file).split('/').pop())?.[1] ?? null;
export function prPick(paths, touch, opts = {}) {
  const pick = pullPick(paths, touch, opts);
  if (pick.mode !== 'files' || process.env.PR_JOURNEYS === 'all') return pick;
  const own = [...(paths ?? [])].map(pathKind).flatMap((k) => (k.kind === 'file' ? [k.file] : []));
  const wholeJourneys = new Set([...own, ...(opts.named?.files ?? [])].map(journeyOf).filter(Boolean));
  const files = pick.files.filter((f) => CRITICAL.has(journeyOf(f)) || wholeJourneys.has(journeyOf(f)));
  if (files.length) return { ...pick, files };
  return {
    mode: 'none',
    full: [],
    files: [],
    why: 'it reaches no critical flow, so its journeys run on main after the merge (project-state#5091)',
  };
}

export function nightOnly(paths, { reach = null, named = null } = {}) {
  const all = [...new Set(paths ?? [])];
  const waits = reach?.map?.night;
  if (!Array.isArray(waits) || !(reach.journeyFiles instanceof Set) || changesHiding(all)) return new Set();
  if (mapProblem(reach.map, reach.behind, reach.mode ?? REACH_MAP_MODE)) return new Set();
  const own = all.map(pathKind).flatMap((k) => (k.kind === 'file' ? [k.file] : []));
  const runs = new Set(withSiblings([...own, ...(named?.files ?? [])], reach.journeyFiles));
  return new Set(waits.filter((f) => !runs.has(f)));
}

function dayPick(paths, touch, { atHead = () => true, reach = null, named = null } = {}) {
  const over = touch.mode === 'files' && touch.files.length > PR_MAX_FILES;
  if (touch.mode !== 'full' && !over) return touch;
  const journeyFiles = named?.journeyFiles ?? reach?.journeyFiles ?? null;
  const known = journeyFiles instanceof Set;
  const mapOk = Boolean(reach) && known && !mapProblem(reach.map, reach.behind, reach.mode ?? REACH_MAP_MODE);
  const room = mapOk ? roomReach(paths, reach) : null;
  if (room && over)
    return {
      ...touch,
      room: printable(
        `it draws a Customer room or kit part (${room.part}), so it runs all ${touch.files.length} journey files the map records reaching it, past a pull request's ${PR_MAX_FILES}`,
      ),
    };
  const always = mapOk ? alwaysRun(reach.map, journeyFiles) : [];
  const ranIt = mapOk ? ranChanged(paths, reach) : null;
  const wide = unnarrowed(paths, reach, mapOk);
  const own = [...new Set(paths ?? [])]
    .map((p) => [p, pathKind(p)])
    .filter(([p, k]) => k.kind === 'file' && atHead(p))
    .map(([, k]) => k.file);
  const sweep = [...new Set(paths ?? [])]
    .map((p) => [p, pathKind(p)])
    .filter(([p, k]) => k.sweep && atHead(p))
    .map(([, k]) => k.sweep);
  const changed = new Set((paths ?? []).map((p) => pathKind(p)).flatMap((k) => (k.kind === 'file' ? [k.file] : [])));
  const newer = (f) => known && !journeyFiles.has(f) && !changed.has(f);
  const canary = CANARY.every(newer) ? CANARY : CANARY.filter((f) => !newer(f));
  const files = withSiblings(
    [
      ...own,
      ...sweep,
      ...(named?.files ?? []),
      ...always,
      ...canary,
      ...(room?.files ?? []),
      ...(ranIt?.files ?? []),
      ...(wide?.files ?? []),
    ],
    known ? journeyFiles : null,
  );
  const cause = over
    ? `the journeys its paths reach are ${touch.files.length} journey files, past a pull request's ${PR_MAX_FILES}`
    : `${touch.full.length} path(s) no recorded run narrows (${touch.full
        .slice(0, 3)
        .map((x) => `${x.path}: ${x.why}`)
        .join('; ')}${touch.full.length > 3 ? `; ${touch.full.length - 3} more` : ''})`;
  const bounded = `${cause}, so it runs ${named ? `the journeys it names (${named.ids.join(', ')}), ` : ''}${own.length ? `the ${own.length} journey file(s) it changes, ` : ''}${sweep.length ? `the ${sweep.length} run file(s) with no journey steps it changes (${sweep.join(', ')}), ` : ''}${room ? `the ${room.files.length} journey file(s) the map records reaching the ${room.paths} path(s) it can narrow (it draws a Customer room or kit part: ${room.part}), ` : ''}${ranIt ? `the ${ranIt.files.length} journey file(s) recorded running ${ranIt.paths} of the files it changes${ranIt.left ? ` (${ranIt.left} more ran in too many journeys to fit ${PR_MAX_FILES})` : ''}, ` : ''}${wide ? `the ${wide.files.length} journey file(s) that could reach the ${wide.paths} product path(s) no recorded run narrows${wide.all ? ` (${wide.all} of them could reach any journey, so every journey file runs)` : ''}, ` : ''}the ${always.length} journey file(s) the map can't speak for and the CANARY; main's full run after the merge judges the rest`;
  const pick = { mode: 'files', full: [], files, bounded: printable(bounded), mainJudges: touch.full.map((x) => x.path) };
  return pick;
}

export function unnarrowed(paths, reach, mapOk) {
  const journeyFiles = reach?.journeyFiles;
  if (!(journeyFiles instanceof Set)) return null;
  const picked = new Set();
  let count = 0;
  let all = 0;
  for (const p of [...new Set(paths ?? [])].sort()) {
    const k = pathKind(p);
    if (!k.product) continue;
    const key = k.as ?? p;
    if (mapOk && fileReach(reach.map, key).some((i) => journeyFiles.has(reach.map.journeys[i]))) continue;
    let r = null;
    if (mapOk)
      try {
        r = pathReach(reach.map, key, reach.subscribes?.(key) ?? false, reach.head ?? null);
      } catch {
        r = null;
      }
    count++;
    if (r?.journeys) for (const i of r.journeys) picked.add(reach.map.journeys[i]);
    else {
      all++;
      for (const f of journeyFiles) picked.add(f);
    }
  }
  return count ? { files: [...picked].filter((f) => journeyFiles.has(f)).sort(), paths: count, all } : null;
}

export function ranChanged(paths, reach) {
  const each = [];
  for (const p of [...new Set(paths ?? [])].sort()) {
    const k = pathKind(p);
    if (!k.product) continue;
    const files = fileReach(reach.map, k.as ?? p)
      .map((i) => reach.map.journeys[i])
      .filter((f) => reach.journeyFiles.has(f));
    if (files.length) each.push({ p, files });
  }
  each.sort((a, b) => a.files.length - b.files.length || (a.p < b.p ? -1 : 1));
  const picked = new Set();
  let used = 0;
  let left = 0;
  for (const { files } of each) {
    const next = files.filter((f) => !picked.has(f));
    if (picked.size + next.length > PR_MAX_FILES) left++;
    else {
      for (const f of next) picked.add(f);
      used++;
    }
  }
  return used ? { files: [...picked].sort(), paths: used, left } : null;
}

export function roomReach(paths, reach) {
  const all = [...new Set(paths ?? [])];
  const drawn = all.filter((p) => reachesLook([p]) && pathKind(p).product);
  const part = drawn.find((p) => /\/src\//.test(p)) ?? drawn[0];
  if (!part) return null;
  const picked = new Set();
  let narrowed = 0;
  for (const p of all) {
    const k = pathKind(p);
    if (!k.product) continue;
    let r;
    try {
      r = pathReach(reach.map, k.as ?? p, reach.subscribes?.(k.as ?? p) ?? false, reach.head ?? null);
    } catch {
      continue;
    }
    if (r.full) continue;
    narrowed++;
    for (const i of r.journeys) picked.add(reach.map.journeys[i]);
  }
  const files = [...picked].filter((f) => reach.journeyFiles.has(f)).sort();
  return narrowed ? { files, paths: narrowed, part: printable(part) } : null;
}

export const DISPATCH_TITLE = /^Real-app journeys by hand, (.+)$/;

/**
 * External: GitHub refuses to start a run whose concurrency group is longer than 400 characters: the run ends "failure" with no
 * jobs ("This run likely failed because of a workflow file issue"). real-app-journeys.yml's group for a run by hand
 * holds the branch and the whole journeys input (one group per branch and selection, workflow-concurrency.test.mjs
 * rule 3), and GitHub's expressions can neither measure nor hash a string, so a long input can't start: 63 files on
 * fix/ps-3298 (1556 characters) failed in run 44766798876. Measured on 20 Nov 2026 with the same group expression:
 * a 400-character group started (run 44768303533) and a 401-character one failed (run 44768324557).
 */
export const DISPATCH_GROUP_MAX = 400;
export const dispatchGroup = (branch, journeys) => `real-app-journeys-refs/heads/${branch}:${journeys}`;

export function dispatchBatches(branch, files) {
  const batches = [];
  for (const f of files ?? []) {
    const last = batches.at(-1);
    if (last && dispatchGroup(branch, [...last, f].join(' ')).length <= DISPATCH_GROUP_MAX) last.push(f);
    else batches.push([f]);
  }
  return batches;
}

export const dispatchCommands = (branch, files, repo = '') =>
  dispatchBatches(branch, files).map(
    (b) => `gh workflow run real-app-journeys.yml${repo ? ` -R ${repo}` : ''} --ref ${branch} -f journeys="${b.join(' ')}"`,
  );
const JOURNEY_FILE_NAME = /^[A-Za-z0-9._-]+\.pw\.mjs$/;
export const SHARD_JOB = /^Journeys \(shard \d+ of \d+\)$/;

export function reusableRuns(runs, { sha, repo, journeyFiles, ranShards, workflow = '.github/workflows/real-app-journeys.yml' }) {
  const files = new Map();
  for (const r of runs ?? []) {
    if (r?.event !== 'workflow_dispatch' || r?.head_sha !== sha || r?.path !== workflow) continue;
    if (r?.repository?.full_name !== repo || r?.head_repository?.full_name !== repo) continue;
    if (r.status === 'completed' && (['cancelled', 'skipped'].includes(r.conclusion) || !ranShards?.has(r.id))) continue;
    const m = DISPATCH_TITLE.exec(String(r.display_title ?? ''));
    if (!m || m[1] === 'full') continue;
    const names = m[1].split(/[\s,]+/).filter(Boolean);
    if (!journeyFiles || !names.length || !names.every((f) => JOURNEY_FILE_NAME.test(f) && journeyFiles.has(f))) continue;
    for (const f of names) if (!files.has(f)) files.set(f, r.id);
  }
  return files;
}

export function afterReuse(target, reused, how = 'by hand') {
  const want = String(target ?? '')
    .split(/\s+/)
    .filter(Boolean);
  const idOf = (f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1] ?? f;
  const runsHere = new Set(want.filter((f) => !reused.has(f)).map(idOf));
  const rest = want.filter((f) => !reused.has(f) || runsHere.has(idOf(f)));
  if (!want.length || rest.length === want.length) return { target: want.join(' '), mode: 'run', why: '' };
  const ids = [...new Set(want.filter((f) => reused.has(f)).map((f) => reused.get(f)))];
  const why = `${want.length - rest.length} of its ${want.length} journey file(s) already run ${how} on this head (run ${ids.join(', ')}), so this run leaves them out`;
  return rest.length ? { target: rest.join(' '), mode: 'run', why } : { target: '', mode: 'none', why: `${why} and runs nothing` };
}

export const PICK_ARTIFACT = 'real-app-journeys-pick';

export const noShardReported = (list) =>
  Array.isArray(list?.artifacts) &&
  list.total_count === list.artifacts.length &&
  !list.artifacts.some((a) => String(a?.name).startsWith('real-app-journeys-shard-'));
export const PICK_FILE = 'pick.json';

export function pullRunsCover(
  runs,
  { sha, repo, pr, self, picks, journeyFiles, named = null, workflow = '.github/workflows/real-app-journeys.yml' },
) {
  let full = null;
  const files = new Map();
  for (const r of [...(runs ?? [])].sort((a, b) => Number(a?.id) - Number(b?.id))) {
    if (r?.event !== 'pull_request' || r?.head_sha !== sha || r?.path !== workflow) continue;
    if (r?.repository?.full_name !== repo || r?.head_repository?.full_name !== repo) continue;
    if (!(Number(r.id) < Number(self))) continue;
    if (r.status === 'completed' && ['cancelled', 'skipped'].includes(r.conclusion)) continue;
    const p = picks?.get(r.id);
    if (!p || p.head !== sha || p.pr !== Number(pr) || !Number(pr) || p.mode !== 'run' || typeof p.target !== 'string') continue;
    const names = p.target.split(/\s+/).filter(Boolean);
    if (!names.length) {
      const had = new Set(
        String(p.named ?? '')
          .split(/\s+/)
          .filter(Boolean),
      );
      if (p.named_read === true && Array.isArray(named) && named.every((f) => had.has(f))) full ??= r.id;
      continue;
    }
    if (!journeyFiles || !names.every((f) => JOURNEY_FILE_NAME.test(f) && journeyFiles.has(f))) continue;
    for (const f of names) if (!files.has(f)) files.set(f, r.id);
  }
  return { full, files };
}

export function currentPickArtifact(run, artifacts, touchStart = null) {
  const start = Date.parse(touchStart ?? run?.run_started_at ?? run?.created_at ?? '');
  const fits = (artifacts ?? []).filter(
    (a) => a?.name === PICK_ARTIFACT && !a.expired && Number.isFinite(start) && Date.parse(a.created_at ?? '') >= start,
  );
  return fits.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null;
}

export function touchStarted(jobs) {
  const j = (jobs ?? []).find((x) => x?.name === TOUCH_JOB && x?.started_at);
  return j ? j.started_at : null;
}

export function checkoutJourneyTexts(root = '.') {
  try {
    const dir = `${root}/apps/customer/tests/real-app`;
    return new Map(
      readdirSync(dir)
        .filter((f) => f.endsWith('.mjs'))
        .map((f) => [f, readFileSync(`${dir}/${f}`, 'utf8')]),
    );
  } catch {
    return null;
  }
}

export function checkoutJourneyFiles(root = '.') {
  try {
    return new Set(
      readdirSync(`${root}/apps/customer/tests/real-app`).filter((f) => JOURNEY_TEST.test(`apps/customer/tests/real-app/${f}`)),
    );
  } catch {
    return null;
  }
}

export async function subscribesIn(paths, root = '.') {
  const read = (p) => {
    const f = `${root}/${p}`;
    return existsSync(f) && statSync(f).isFile() ? readFileSync(f, 'utf8') : null;
  };
  const subs = new Set();
  for (const p of paths) if (p.startsWith('services/') && (await subscribesVia(p, read))) subs.add(p);
  return (p) => subs.has(p);
}

export async function checkoutHead(map, paths, { root = '.', base }) {
  const want = headWanted(map, paths);
  if (!want) return null;
  try {
    return await readHead(map, want, {
      read: (p) => (existsSync(`${root}/${p}`) ? readFileSync(`${root}/${p}`, 'utf8') : null),
      list: (d) => readdirSync(`${root}/${d}`),
      ...(await base()),
    });
  } catch {
    return {};
  }
}

async function mergeBaseReader() {
  const repo = process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced';
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const base = process.env.GITHUB_BASE_REF || 'main';
  const mb = JSON.parse(ghApi(`repos/${repo}/compare/${encodeURIComponent(base)}...${sha}?per_page=1`))?.merge_base_commit?.sha;
  if (!/^[0-9a-f]{40}$/.test(String(mb))) throw new Error('no merge base');
  const compare = async (a, b) => JSON.parse(ghApi(`repos/${repo}/compare/${a}...${b}`));
  const atBase = async (p) => {
    const res = await githubFetch(`/repos/${repo}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=${mb}`, {
      headers: {
        authorization: `Bearer ${githubToken()}`,
        accept: 'application/vnd.github.raw+json',
      },
    });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`contents: HTTP ${res.status}`);
    return true;
  };
  return { mergeBase: mb, atBase, compare };
}

function behindFromApi(map) {
  try {
    const repo = process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced';
    const out = runGh(['api', `repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=100`]);
    return runsBehind(map, JSON.parse(out).workflow_runs, repo);
  } catch {
    return null;
  }
}

const ghApi = (path, encoding = 'utf8') => runGh(['api', path], { encoding });

function mapTime() {
  try {
    const repo = process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced';
    const self = JSON.parse(ghApi(`repos/${repo}/actions/runs/${Number(process.env.GITHUB_RUN_ID)}`));
    const at = Date.parse(self.created_at);
    if (!process.env.GITHUB_RUN_ID || !Number.isFinite(at)) return Date.now();
    if (self.event !== 'pull_request' || !/^[0-9a-f]{40}$/.test(String(self.head_sha))) return at;
    try {
      return firstPullRunAt(pullRunsOnHead(repo, self.head_sha), self) ?? at;
    } catch {
      return at;
    }
  } catch {}
  return Date.now();
}

export function firstPullRunAt(runs, self, workflow = '.github/workflows/real-app-journeys.yml') {
  const made = [...(runs ?? []), self]
    .filter((r) => r?.event === 'pull_request' && r?.head_sha === self?.head_sha && (r?.path ?? workflow) === workflow)
    .map((r) => Date.parse(r?.created_at))
    .filter(Number.isFinite);
  return made.length ? Math.min(...made) : null;
}

export function scopedCarryPath(sha) {
  return join(process.env.RUNNER_TEMP || tmpdir(), `carried-scope-${sha}.json`);
}

export function applyScopedReuse({ target, reused, going, scoped, runsFor, picksFor, journeyFiles, named, repo, pr, self }) {
  let how = null;
  const want = String(target ?? '')
    .split(/\s+/)
    .filter(Boolean);
  for (const entry of scoped ?? []) {
    const c = entry?.sha;
    if (!/^[0-9a-f]{40}$/.test(c)) continue;
    const excl = new Set(entry?.excluded ?? []);
    const runsThere = (runsFor(c) ?? []).filter((r) => r.status !== 'completed' || r.conclusion === 'success');
    if (!runsThere.length) continue;
    const had = pullRunsCover(runsThere, { sha: c, repo, pr, self, picks: picksFor(c, runsThere), journeyFiles, named });
    const statusOf = new Map(runsThere.map((r) => [r.id, r.status]));
    const use = (id) => {
      if (statusOf.get(id) !== 'completed') going.set(id, c);
    };
    if (had.full) {
      for (const f of want) {
        if (!excl.has(f) && !reused.has(f)) {
          reused.set(f, had.full);
          use(had.full);
          how = `by this pull request's clean run on ${c.slice(0, 10)} (scoped carry across delta),`;
        }
      }
      continue;
    }
    for (const [f, id] of had.files) {
      if (!excl.has(f) && !reused.has(f)) {
        reused.set(f, id);
        use(id);
        how = `by this pull request's clean run on ${c.slice(0, 10)} (scoped carry across delta),`;
      }
    }
  }
  return how;
}

function reuseMain() {
  const target = process.env.TARGET ?? '';
  const sha = process.env.HEAD_SHA ?? '';
  const repo = process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced';
  let out = { target, mode: 'run', why: '' };
  const going = new Map();
  try {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('no head');
    const runs = JSON.parse(
      ghApi(`repos/${repo}/actions/workflows/real-app-journeys.yml/runs?head_sha=${sha}&event=workflow_dispatch&per_page=100`),
    ).workflow_runs;
    const ranShards = new Set();
    for (const r of runs ?? [])
      if (
        r?.event === 'workflow_dispatch' &&
        r?.head_sha === sha &&
        r?.status === 'completed' &&
        DISPATCH_TITLE.test(String(r.display_title ?? ''))
      ) {
        const jobs = runJobsSync(`repos/${repo}/actions/runs/${Number(r.id)}/jobs`, (p) => JSON.parse(ghApi(p))) ?? [];
        if (
          jobs.some((j) => SHARD_JOB.test(String(j?.name)) && ['success', 'failure'].includes(j?.conclusion)) &&
          !endedWithNoReport(repo, r)
        )
          ranShards.add(r.id);
      }
    const journeyFiles = checkoutJourneyFiles();
    const reused = reusableRuns(runs, { sha, repo, journeyFiles, ranShards });
    let how = 'by hand';
    try {
      const prRuns = pullRunsOnHead(repo, sha);
      const self = Number(process.env.GITHUB_RUN_ID);
      const named =
        process.env.NAMED_READ === '1'
          ? String(process.env.NAMED ?? '')
              .split(/\s+/)
              .filter(Boolean)
          : null;
      const pr = Number(process.env.PR_NUMBER);
      const picks = readPicks(repo, sha, prRuns, self);
      const cover = pullRunsCover(prRuns, { sha, repo, pr, self, picks, journeyFiles, named });
      if (cover.full) {
        console.log(
          JSON.stringify({
            target: '',
            mode: 'none',
            why: `run ${cover.full}, this pull request's own run on this exact head, already runs the full suite, so this run runs nothing`,
            waits: [],
          }),
        );
        return;
      }
      for (const [f, id] of cover.files)
        if (!reused.has(f)) {
          reused.set(f, id);
          how = "by hand or by this pull request's earlier run";
        }
      for (const c of String(process.env.CARRIED ?? '')
        .split(/\s+/)
        .filter((x) => /^[0-9a-f]{40}$/.test(x) && x !== sha)) {
        const runsThere = pullRunsOnHead(repo, c);
        const had = pullRunsCover(runsThere, { sha: c, repo, pr, self, picks: readPicks(repo, c, runsThere, self), journeyFiles, named });
        const statusOf = new Map(runsThere.map((r) => [r.id, r.status]));
        const use = (id) => {
          if (statusOf.get(id) !== 'completed') going.set(id, c);
        };
        if (had.full) {
          use(had.full);
          console.log(
            JSON.stringify({
              target: '',
              mode: 'none',
              why: `run ${had.full} on ${c.slice(0, 10)}, whose runs count for this head (nothing a journeys run executes changed since), runs the full suite, so this run runs nothing`,
              waits: [...going.keys()].map(Number),
            }),
          );
          return;
        }
        for (const [f, id] of had.files)
          if (!reused.has(f)) {
            reused.set(f, id);
            use(id);
            how = `by this pull request's run on ${c.slice(0, 10)}, whose runs count for this head (nothing a journeys run executes changed since),`;
          }
      }
      let scopedEntries = [];
      try {
        const sp = scopedCarryPath(sha);
        if (existsSync(sp)) {
          const parsed = JSON.parse(readFileSync(sp, 'utf8'));
          if (parsed?.head === sha && Array.isArray(parsed?.scoped)) scopedEntries = parsed.scoped;
        }
      } catch {
        scopedEntries = [];
      }
      const scopedHow = applyScopedReuse({
        target,
        reused,
        going,
        scoped: scopedEntries.filter((e) => e?.sha !== sha),
        runsFor: (c) => pullRunsOnHead(repo, c),
        picksFor: (c, runsThere) => readPicks(repo, c, runsThere, self),
        journeyFiles,
        named,
        repo,
        pr,
        self,
      });
      if (scopedHow) how = scopedHow;
    } catch (e) {
      console.error(`this pull request's earlier runs on this head couldn't be read (${printable(e.message).slice(0, 200)})`);
    }
    out = afterReuse(target, reused, how);
  } catch (e) {
    out.why = `the runs by hand on this head couldn't be read (${printable(e.message).slice(0, 200)}), so nothing is left out`;
  }
  const left = new Set(String(target).split(/\s+/).filter(Boolean));
  for (const f of String(out.target ?? '').split(/\s+/)) left.delete(f);
  console.log(JSON.stringify({ ...out, waits: left.size ? [...going.keys()].map(Number) : [] }));
}

async function carriedMain() {
  const sha = process.env.HEAD_SHA ?? '';
  const pr = Number(process.env.PR_NUMBER);
  const repo = process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced';
  const branch = process.env.GITHUB_HEAD_REF ?? '';
  const self = Number(process.env.GITHUB_RUN_ID);
  const json = (p) => JSON.parse(ghApi(p));
  let carry = { heads: [], scoped: [], lines: [] };
  let stop = [];
  try {
    if (!/^[0-9a-f]{40}$/.test(sha) || !(pr > 0)) throw new Error('no head or pull request');
    const commits = [];
    for (let page = 1; page <= 3; page++) {
      const got = json(`repos/${repo}/pulls/${pr}/commits?per_page=100&page=${page}`);
      if (!Array.isArray(got)) throw new Error('its commits: not a list');
      commits.push(...got.map((c) => c?.sha));
      if (got.length < 100) break;
    }
    const [owner, name] = repo.split('/');
    const text = (path, ref) => {
      try {
        const got = JSON.parse(
          runGh([
            'api',
            'graphql',
            '-f',
            'query=query($o: String!, $n: String!, $e: String!) { repository(owner: $o, name: $n) { object(expression: $e) { ... on Blob { text isTruncated isBinary } } } }',
            '-F',
            `o=${owner}`,
            '-F',
            `n=${name}`,
            '-F',
            `e=${ref}:${path}`,
          ]),
        );
        const b = got?.data?.repository?.object;
        return typeof b?.text === 'string' && !b.isTruncated && !b.isBinary ? b.text : null;
      } catch {
        return null;
      }
    };
    let map = loadMap();
    try {
      const built = await builtMap({
        get: (path) => json(path.replace(/^\//, '')),
        raw: (path) => ghApi(path.replace(/^\//, ''), 'buffer'),
        before: mapTime(),
        repo,
      });
      map = newerMap(built, map);
    } catch {}
    carry = await carriedHeads({
      head: sha,
      commits,
      compare: (a, b) => json(`repos/${repo}/compare/${a}...${b}?per_page=250`),
      text,
      map,
    });
    try {
      if (carry.scoped?.length) writeFileSync(scopedCarryPath(sha), JSON.stringify({ head: sha, scoped: carry.scoped }));
    } catch {}
    if (json(`repos/${repo}/pulls/${pr}`)?.head?.sha === sha && branch) {
      const runs = json(
        `repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=${encodeURIComponent(branch)}&event=pull_request&per_page=100`,
      ).workflow_runs;
      stop = supersededRuns(runs, { head: sha, carried: carry.heads, scoped: carry.scoped, complete: carry.complete, self, repo, branch });
    }
  } catch (e) {
    carry.lines.push(`could not be read (${printable(String(e?.message ?? e)).slice(0, 200)}): nothing carried`);
  }
  console.log(JSON.stringify({ heads: carry.heads, scoped: carry.scoped ?? [], stop, lines: carry.lines.map(printable) }));
}

function pullRunsOnHead(repo, sha) {
  return (
    JSON.parse(ghApi(`repos/${repo}/actions/workflows/real-app-journeys.yml/runs?head_sha=${sha}&event=pull_request&per_page=100`))
      .workflow_runs ?? []
  );
}

const endedWithNoReport = (repo, r) =>
  r?.status === 'completed' &&
  r.conclusion !== 'success' &&
  noShardReported(JSON.parse(ghApi(`repos/${repo}/actions/runs/${Number(r.id)}/artifacts?per_page=100`)));

function readPicks(repo, sha, runs, self) {
  const picks = new Map();
  const dir = mkdtempSync(join(tmpdir(), 'pick-'));
  try {
    for (const r of runs) {
      if (r?.head_sha !== sha || !(Number(r.id) < self) || (r.status === 'completed' && ['cancelled', 'skipped'].includes(r.conclusion)))
        continue;
      try {
        if (endedWithNoReport(repo, r)) continue;
        const arts = JSON.parse(ghApi(`repos/${repo}/actions/runs/${Number(r.id)}/artifacts?name=${PICK_ARTIFACT}&per_page=20`)).artifacts;
        let touch = null;
        try {
          touch = touchStarted(runJobsSync(`repos/${repo}/actions/runs/${Number(r.id)}/jobs?filter=latest`, (p) => JSON.parse(ghApi(p))));
        } catch {}
        const art = currentPickArtifact(r, arts, touch);
        if (!art) continue;
        const zip = join(dir, `${Number(r.id)}.zip`);
        writeFileSync(zip, ghApi(`repos/${repo}/actions/artifacts/${Number(art.id)}/zip`, 'buffer'));
        picks.set(r.id, JSON.parse(execFileSync('unzip', ['-p', zip, PICK_FILE], { encoding: 'utf8' })));
      } catch {}
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return picks;
}

export const KEPT_MARK = 'journeys-pick-kept';

export function rerunPick(log, { runId, sha, pr, journeyFiles }) {
  const mark = `${KEPT_MARK} ${Number(runId)}: `;
  let found = null;
  for (const line of String(log ?? '').split(/\r?\n/)) {
    const at = line.indexOf(mark);
    if (at >= 0 && /^(?:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z )?$/.test(line.slice(0, at))) found = line.slice(at + mark.length).trim();
  }
  if (found === null) return null;
  let p;
  try {
    p = JSON.parse(found);
  } catch {
    return null;
  }
  if (p?.head !== sha || !/^[0-9a-f]{40}$/.test(String(sha)) || p?.pr !== Number(pr) || !(Number(pr) > 0) || p?.mode !== 'run') return null;
  if (typeof p.target !== 'string' || typeof p.named !== 'string' || typeof p.named_read !== 'boolean') return null;
  const names = p.target.split(/\s+/).filter(Boolean);
  const named = p.named.split(/\s+/).filter(Boolean);
  const ok = (f) => JOURNEY_FILE_NAME.test(f) && journeyFiles?.has(f);
  if (!names.length || !names.every(ok) || !named.every(ok)) return null;
  return { mode: 'run', target: names.join(' '), named: named.join(' '), named_read: p.named_read };
}

async function keptMain() {
  const repo = process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced';
  const runId = Number(process.env.GITHUB_RUN_ID);
  const attempt = Number(process.env.GITHUB_RUN_ATTEMPT);
  const sha = process.env.HEAD_SHA ?? '';
  const pr = Number(process.env.PR_NUMBER);
  if (!(runId > 0) || !(attempt > 1)) throw new Error('not a re-run attempt');
  const journeyFiles = checkoutJourneyFiles();
  const get = async (path) => {
    const res = await githubFetch(`/${path}`, {
      headers: { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res;
  };
  for (let k = 1; k < attempt; k++) {
    const jobs = (await runJobs(`repos/${repo}/actions/runs/${runId}/attempts/${k}/jobs`, async (p) => (await get(p)).json())) ?? [];
    const job = jobs.find((j) => j?.name === TOUCH_JOB && j?.conclusion === 'success');
    if (!job) continue;
    const pick = rerunPick(await (await get(`repos/${repo}/actions/jobs/${Number(job.id)}/logs`)).text(), { runId, sha, pr, journeyFiles });
    if (pick) {
      console.log(
        JSON.stringify({
          ...pick,
          why: `attempt ${attempt} of run ${runId} runs the pick attempt ${k} kept (${pick.target.split(' ').length} journey file(s)), word for word: a run on this head that left them out read that pick`,
        }),
      );
      return;
    }
  }
  throw new Error(`no earlier attempt of run ${runId} kept a pick`);
}

export async function pullPaths(get, repo, n, sha) {
  const head = (await get(`/repos/${repo}/pulls/${n}`))?.head?.sha;
  if (!sha || head !== sha) throw new Error(`#${n}'s head is ${head ?? 'unreadable'}, not this run's checkout ${sha || '(none)'}`);
  return pullFiles(get, repo, n);
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--reuse') return reuseMain();
  if (args[0] === '--kept') return keptMain();
  if (args[0] === '--carried') return carriedMain();
  if (args[0] === '--pull-files') {
    const paths = await pullPaths(
      async (path) => JSON.parse(ghApi(path.replace(/^\//, ''))),
      process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced',
      Number(args[1]),
      process.env.HEAD_SHA,
    );
    return writeFileSync(args[2], paths.map((p) => `${p}\n`).join(''));
  }
  if (args[0] === '--dispatch') return console.log(dispatchTarget(process.env.JOURNEYS_TARGET, checkoutJourneyFiles()));
  if (args[0] === '--fallback')
    return console.log(
      pullPick([], { mode: 'full', full: [], files: [] }, { named: null, reach: { journeyFiles: checkoutJourneyFiles() } }).files.join(' '),
    );
  let paths;
  let atHead = (p) => existsSync(p);
  const b = args.indexOf('--base');
  const f = args.indexOf('--files');
  const from = args.indexOf('--files-from');
  if (from >= 0 && args[from + 1]) {
    paths = readFileSync(args[from + 1], 'utf8')
      .split('\n')
      .filter(Boolean);
  } else if (b >= 0 && args[b + 1]) {
    paths = execFileSync('git', ['diff', '--name-only', '--no-renames', `${args[b + 1]}...HEAD`], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean);
  } else if (f >= 0) {
    paths = args.slice(f + 1);
    atHead = () => true;
  } else {
    console.error('usage: journey-touch.mjs [--json] --base <ref> | --files <path>... | --files-from <file>');
    process.exit(2);
  }
  const arg = (k) => (args.indexOf(k) >= 0 ? args[args.indexOf(k) + 1] : undefined);
  const ids = namedJourneyIds({
    title: arg('--title') ?? (args.includes('--reach') ? process.env.TITLE : ''),
    branch: arg('--branch') ?? (args.includes('--reach') ? process.env.GITHUB_HEAD_REF : ''),
  });
  let reach = null;
  if (args.includes('--reach')) {
    const repo = process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced';
    const built = await builtMap({
      get: (path) => JSON.parse(ghApi(path.replace(/^\//, ''))),
      raw: (path) => ghApi(path.replace(/^\//, ''), 'buffer'),
      before: mapTime(),
      repo,
    });
    const map = newerMap(built, loadMap());
    reach = {
      map,
      behind: behindFromApi(map),
      journeyFiles: checkoutJourneyFiles(),
      subscribes: await subscribesIn(paths),
      head: await checkoutHead(map, paths, { base: mergeBaseReader }),
    };
  }
  const texts = paths.some((p) => pathKind(p).stack) ? checkoutJourneyTexts() : null;
  const named = namedInputs({
    ids,
    journeyFiles: checkoutJourneyFiles(),
    importers: texts ? (stack) => stackImporters(stack, texts) : null,
  });
  let tooling = null;
  if (mayBeQuiet(paths))
    try {
      const { checkoutTree, reachOf } = await import('./tooling-reach.mjs');
      tooling = reachOf(checkoutTree(process.cwd()))?.journeys ?? null;
    } catch {}
  const t = prPick(paths, journeyTouch(paths, atHead, reach, named, tooling), { atHead, reach, named });
  if (t.named && args.includes('--json')) console.error(`journey-touch: ${t.named}`);
  if (t.bounded && args.includes('--json')) console.error(`journey-touch: ${t.bounded}`);
  if (args.includes('--json')) return console.log(JSON.stringify(t));
  if (t.mode === 'files') {
    for (const l of t.reach ?? []) console.log(`  reach: ${l}`);
    if (t.named) console.log(`  named: ${t.named}`);
    if (t.bounded) console.log(`  bounded: ${t.bounded}`);
    for (const p of (t.mainJudges ?? []).slice(0, 20)) console.log(`  main's full run judges: ${printable(p)}`);
    let branch = '';
    try {
      branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {}
    for (const c of dispatchCommands(branch && branch !== 'HEAD' ? branch : '<branch>', t.files, 'INTAFACED/intafaced'))
      console.log(`files: ${c}`);
  } else console.log('none: no journeys run executes or reads what this change touches');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
