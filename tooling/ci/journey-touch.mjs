#!/usr/bin/env node
import { runJobs, runJobsSync } from './run-jobs.mjs';
import { execFileSync } from 'node:child_process';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JOURNEY_TEST, isSharedSetup, pullFiles } from './journey-seal.mjs';
import { TOUCH_JOB } from './main-first.mjs';
import { runGh } from './api-budget.mjs';
import { CRITICAL, flowsOf } from './critical-flows.mjs';
import { carriedHeads, supersededRuns } from './journey-carry.mjs';

export const RUN_FILE = /^apps\/customer\/tests\/real-app\/([A-Za-z0-9._-]+\.pw\.mjs)$/;
export const HL_RECORDING = /^packages\/venue-hyperliquid\/recordings\/(J-[A-Za-z0-9._-]+-venue)\.json$/;

export const printable = (p) => String(p).replace(/[\u0000-\u001f\u007f]/g, '?');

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

const FULL_RULES = [
  [
    /^tooling\/scripts\/(?!.*\.test\.mjs$)/,
    'a script under tooling/scripts (the stack, the TEST market maker, the seed, world-restore or a script journeys import)',
  ],
  [
    /^tooling\/ci\/(?!.*\.test\.mjs$)(journey|proven-steps|night-tests|beta-|menu-reach|main-first|shard-download|stack-log-window|postgres-skip|test-env|test-judge|assert-test-db|post-merge-trust|review-marker|look-paths|judged-paths|factory-switch|api-budget|api-count|github-fetch|run-jobs|app-token|bisect-main|exact-revert|tooling-reach|critical-flows|import-graph)/,
    'a script the journeys run or its verdict uses',
  ],
  [/^\.github\/(workflows\/real-app-journeys\.yml$|actions\/)/, 'the journeys workflow and its actions'],
  [
    { test: (p) => DOCS_READ.some((d) => (d.endsWith('/') ? p.startsWith(d) : p === d)) },
    'a doc the journeys run, the stack or a service reads or names (DOCS_READ)',
  ],
  [/^tooling\/(profiles|infra)\//, 'the stack’s environment (tooling/profiles, tooling/infra)'],
];

/** What no journeys run executes or reads. */
const NOT_RUN = [
  /^(\.github|\.githooks|\.claude|docs|sdks|tooling\/(ci|lint|scripts))\//,
  /^(\.oxlintrc\.json|[^/]+\.md)$/,
  /^(apps|services|packages)\/.*(\.(test|spec|test-util|testkit)\.[cm]?[jt]sx?|\/vitest(\.[^/]+)?\.config\.[cm]?[jt]s)$/,
  /^apps\/customer\/(src\/.*(\.pw\.mjs|playwright\.config\.[cm]?[jt]s|\/harness\/[^/]+)|render-record\/[^/]+\.html)$/,
  /^crates\/[^/]+\/(tests|benches|examples)\//,
];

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

const HELPER = /^apps\/customer\/tests\/real-app\/[A-Za-z0-9._-]+\.mjs$/;

/** What a changed path can do to a journeys run: `none` nothing, `file` that one run file, `full` any step. */
export function pathKind(path) {
  const p = String(path);
  const run = RUN_FILE.exec(p);
  if (run)
    return {
      kind: 'file',
      file: run[1],
      ...(JOURNEY_TEST.test(p) ? {} : { sweep: true, why: 'a sweep that shares its stack with other walks' }),
    };
  const recording = HL_RECORDING.exec(p);
  if (recording && JOURNEY_TEST.test(`apps/customer/tests/real-app/${recording[1]}.pw.mjs`))
    return { kind: 'file', file: `${recording[1]}.pw.mjs` };
  if (isSharedSetup(p) || HELPER.test(p)) return { kind: 'full', why: 'the setup every walk runs on' };
  const why = FULL_RULES.find(([re]) => re.test(p))?.[1];
  if (!why && NOT_RUN.some((re) => re.test(p))) return { kind: 'none' };
  return { kind: 'full', why: why ?? 'code a walk may run' };
}

/** The journeys a commit could have broken, which the automatic revert on main reads (journeys-revert.mjs). */
export function journeyTouch(paths, atHead = () => true) {
  const all = [...new Set(paths ?? [])].map(String).sort();
  const full = all.map((path) => ({ path, ...pathKind(path) })).filter((x) => x.kind === 'full' || x.sweep);
  const files = [...new Set(all.filter(atHead).flatMap((p) => pathKind(p).file ?? []))].sort();
  return {
    mode: full.length ? 'full' : files.length ? 'files' : 'none',
    full: full.map(({ path, why }) => ({ path: printable(path), why })),
    files,
  };
}

/**
 * The walks a pull request waits for: the run files it changes and those of the critical flows it touches
 * (critical-flows.mjs). `PR_JOURNEYS=all` runs every walk on any change a walk can meet.
 */
export function prPick(paths, { atHead = () => true, journeyFiles = null, every = process.env.PR_JOURNEYS === 'all' } = {}) {
  const all = [...new Set(paths ?? [])].map(String);
  const own = withSiblings(
    all.filter(atHead).flatMap((p) => pathKind(p).file ?? []),
    journeyFiles,
  );
  if (every && all.some((p) => pathKind(p).kind !== 'none'))
    return {
      mode: 'files',
      files: [...new Set([...own, ...(journeyFiles ?? everyCritical())])].sort(),
      why: 'PR_JOURNEYS is all, so every walk runs',
      flows: CRITICAL.map((f) => f.flow),
    };
  const flows = flowsOf(all);
  const walks = flows.flatMap((f) => f.walks).filter((f) => !journeyFiles || journeyFiles.has(f));
  const files = [...new Set([...own, ...walks])].sort();
  if (!files.length) return { mode: 'none', files, why: 'it touches no critical flow, so its walks run on main right after the merge' };
  const because = [
    ...(own.length ? [`the walks it changes (${own.join(', ')})`] : []),
    ...flows.map((f) => `${f.flow} (${printable(f.path)})`),
  ];
  return { mode: 'files', files, why: `it touches ${because.join('; ')}`, ...(flows.length ? { flows: flows.map((f) => f.flow) } : {}) };
}

/** What runs when a pull request's files can't be read: every critical flow. */
export const everyCritical = (journeyFiles) =>
  [...new Set(CRITICAL.flatMap((f) => f.walks))].filter((f) => !journeyFiles || journeyFiles.has(f)).sort();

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

export function checkoutJourneyFiles(root = '.') {
  try {
    return new Set(
      readdirSync(`${root}/apps/customer/tests/real-app`).filter((f) => JOURNEY_TEST.test(`apps/customer/tests/real-app/${f}`)),
    );
  } catch {
    return null;
  }
}

const ghApi = (path, encoding = 'utf8') => runGh(['api', path], { encoding });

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
  let carry = { heads: [], lines: [] };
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
    carry = await carriedHeads({
      head: sha,
      commits,
      compare: (a, b) => json(`repos/${repo}/compare/${a}...${b}?per_page=250`),
      text,
    });
    if (json(`repos/${repo}/pulls/${pr}`)?.head?.sha === sha && branch) {
      const runs = json(
        `repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=${encodeURIComponent(branch)}&event=pull_request&per_page=100`,
      ).workflow_runs;
      stop = supersededRuns(runs, { head: sha, carried: carry.heads, complete: carry.complete, self, repo, branch });
    }
  } catch (e) {
    carry.lines.push(`could not be read (${printable(String(e?.message ?? e)).slice(0, 200)}): nothing carried`);
  }
  console.log(JSON.stringify({ heads: carry.heads, stop, lines: carry.lines.map(printable) }));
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
  if (args[0] === '--fallback') return console.log(everyCritical(checkoutJourneyFiles()).join(' '));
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
  const t = prPick(paths, { atHead, journeyFiles: checkoutJourneyFiles() });
  if (args.includes('--json')) return console.log(JSON.stringify(t));
  console.log(`${t.mode}: ${t.why}`);
  if (t.mode === 'files') {
    let branch = '';
    try {
      branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {}
    for (const c of dispatchCommands(branch && branch !== 'HEAD' ? branch : '<branch>', t.files, 'INTAFACED/intafaced')) console.log(c);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
