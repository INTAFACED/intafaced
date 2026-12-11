#!/usr/bin/env node
/**
 * TEST CATCHES — each test file's last real catch, read from GitHub, so which tests stay is data, not judgment.
 *
 * The owner's rule on which tests stay (project-state row d76, Nino 8 Dec 2026): a test stays only if, in the last 90
 * days, it failed in CI on a change that was then fixed (it caught a real bug), or it is the regression test of a bug
 * fixed in that window. Every other test may be deleted, money, custody, sign-in and permission tests included, with
 * nothing to replace it. Never to get green: a failing test is fixed or its failure explained, not removed. Journey tests
 * keep every protection. This script writes the list the CI review reads in the diff (REVIEW.md, the d76 entry).
 *
 * A catch is one of:
 *   caught      a test file failed in a CI run of a pull request's head (a failed check run of the workflow: vitest's
 *               annotation of the file, or a node:test `test at <file>` line in the job's log), on a head where no
 *               run of the workflow passed (a re-run that passed is a flake, not a catch), and the pull request was
 *               then merged (it was fixed). A failure main's base-failures excused ("Excused: main fails it too") and
 *               nobody held is main's, not this change's, and is not counted. Main's own failures are not read: a
 *               break on main that was fixed has its fix pull request, counted below.
 *   regression  a test file the merged fix of a bug added, or added a test case to (`it(`/`test(`), read from its squash
 *               commit on main: a pull request that closes an issue labelled bug, regression or main-unknown-red.
 * Runs older than GitHub keeps (90 days for logs) read as nothing, never as a catch. A file renamed since its catch is
 * listed under its old name; `free` carries it to the names the file has had since. The list is a lower bound: a test it misses (red on main and fixed later, or fixed by an
 * unlabelled pull request) still stays when that evidence is shown (REVIEW.md, the d76 entry).
 *
 *   node tooling/ci/test-catches.mjs --repo <owner/name> [--workflow ci.yml] [--days 90] [--now <iso>] [--cache <dir>]
 *        --out <file.json>
 *   node tooling/ci/test-catches.mjs free --list <file.json> [--skip <paths file>]
 *        the test files in this checkout the list frees: not caught, not a regression test, not a journey test
 *        (`*.pw.mjs`, or a file whose tests are titled for a journey step `J-<id> #<n>`). Prints one path a line.
 *
 * Reads through the `gh` CLI (its own sign-in, or GH_TOKEN in CI): REST for runs and node:test job logs (only a job
 * whose failed step runs tests), GraphQL for merged pull requests and the failed check runs' annotations in batches;
 * the fixes' patches from git (`--git <dir>`, a checkout of the repository with origin/main fetched, default `.`).
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { countCall } from './api-count.mjs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const TEST_FILE = /(?:\.(?:test|spec)\.(?:[cm]?[jt]sx?)$|\/__tests__\/)/;
export const JOURNEY_FILE = /\.pw\.mjs$/;
export const JOURNEY_TITLE = /\bJ-[a-z0-9-]+ #\d+/;
export const BUG_LABELS = new Set(['bug', 'regression', 'main-unknown-red']);
const DAY = 86_400_000;

const ESC = String.fromCharCode(27);
const noColour = (line) =>
  line
    .split(ESC)
    .map((part, i) => (i ? part.replace(/^\[[0-9;]*m/, '') : part))
    .join('');

/**
 * The test files a job log names as failed: node:test's `test at <file>:<line>:<col>` (spec and dot reporters), or the
 * `location:` of a TAP `not ok` (the tap reporter).
 */
export function failedInLog(log) {
  const files = new Set();
  let notOk = false;
  for (const raw of String(log ?? '').split('\n')) {
    const l = noColour(raw).replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '');
    if (/^\s*(?:not )?ok \d+/.test(l)) notOk = /^\s*not ok/.test(l);
    const m = /\btest at (?:file:\/\/)?(\S+?):\d+:\d+/.exec(l) ?? (notOk ? /^\s*location: '(?:file:\/\/)?(.+?):\d+:\d+'/.exec(l) : null);
    if (!m) continue;
    const path = m[1].replace(/^\/home\/runner\/work\/[^/]+\/[^/]+\//, '').replace(/^\.\//, '');
    if (TEST_FILE.test(path) && !path.startsWith('/')) files.add(path);
  }
  return [...files];
}

/**
 * The test files one failed check run's annotations name: vitest's annotation path, less any that base-failures
 * excused (main fails it too) and did not hold. `ann`: [{ path, title, message }].
 */
export function failedInAnnotations(ann) {
  const named = (a) => /› (\S+) ›/.exec(a.message ?? '')?.[1];
  const excused = new Set(
    ann
      .filter((a) => (a.title ?? '').startsWith('Excused'))
      .map(named)
      .filter(Boolean),
  );
  const held = new Set(
    ann
      .filter((a) => a.title === 'Held')
      .map(named)
      .filter(Boolean),
  );
  const files = new Set();
  for (const a of ann) if (TEST_FILE.test(a.path ?? '') && (!excused.has(a.path) || held.has(a.path))) files.add(a.path);
  for (const h of held) if (TEST_FILE.test(h)) files.add(h);
  return [...files];
}

/** GitHub's cap on error annotations a step keeps. */
export const ANNOTATIONS_CAP = 10;

/**
 * The cases one failed check run's annotations name, by file: vitest's annotation title is `<file in its package> >
 * <describe> > <case>`, so its case is what follows the first ` > `. A file the annotations name with no case (a suite
 * that failed to load) maps to null: the whole file caught it. Excused files are left out as in failedInAnnotations.
 */
export function casesInAnnotations(ann) {
  const files = new Set(failedInAnnotations(ann));
  const out = new Map();
  for (const f of files) out.set(f, null);
  // GitHub keeps at most 10 error annotations a step, and the query reads 50: at either cap the run's failed cases may
  // be cut short, so none of its files is cut down to the cases it shows (the CI review of 4531cbd9a0).
  if (ann.filter((a) => (a.title ?? '').includes(' > ')).length >= ANNOTATIONS_CAP || ann.length >= 50) return out;
  const named = new Map();
  for (const a of ann) {
    if (!files.has(a.path)) continue;
    const i = (a.title ?? '').indexOf(' > ');
    if (i < 0) continue;
    if (!named.has(a.path)) named.set(a.path, new Set());
    named.get(a.path).add(a.title.slice(i + 3).trim());
  }
  for (const [f, set] of named) out.set(f, set);
  return out;
}

/**
 * The cases a fix's patch (-U0) adds, by file: each added `it('<title>'`/`test('<title>'` line's title. A file the
 * patch creates maps to null (every case in it is the fix's), as does one whose added case title is not a plain string.
 */
export function casesAdded(patch) {
  const out = new Map();
  let file = null;
  for (const l of String(patch).split('\n')) {
    const d = /^diff --git a\/(\S+) b\/(\S+)/.exec(l);
    if (d) {
      file = TEST_FILE.test(d[2]) ? d[2] : null;
      continue;
    }
    if (!file) continue;
    if (l.startsWith('new file mode')) {
      out.set(file, null);
      file = null;
      continue;
    }
    const m = /^\+\s*(?:it|test)(?:\.\w+)*(?:\([^)]*\))?\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(l);
    if (!m) {
      if (/^\+\s*(?:it|test)(?:\.\w+)*(?:\([^)]*\))?\s*\(/.test(l)) out.set(file, null);
      continue;
    }
    if (out.has(file) && out.get(file) === null) continue;
    if (m[1] === '`' && m[2].includes('${')) {
      out.set(file, null);
      continue;
    }
    if (!out.has(file)) out.set(file, new Set());
    out.get(file).add(m[2].replace(/\\(.)/g, '$1'));
  }
  return out;
}

/**
 * Per file, the cases its catches name: the union over every catch of the window, or nothing (the whole file stays)
 * when any catch named none. `found`: [{ file, cases: Set|null }].
 */
export function casesOf(found) {
  const by = new Map();
  for (const { file, cases } of found) {
    if (by.has(file) && by.get(file) === null) continue;
    if (cases === null) by.set(file, null);
    else by.set(file, new Set([...(by.get(file) ?? []), ...cases]));
  }
  return Object.fromEntries(
    [...by]
      .filter(([, c]) => c && c.size)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([f, c]) => [f, [...c].sort()]),
  );
}

/** The newest catch per file, one line each: `<time> <caught|regression> #<pr>[ run <id>][ bug #<issue>]`. */
export function newest(catches) {
  const out = {};
  for (const c of catches) if (!out[c.file] || out[c.file].at < c.at) out[c.file] = c;
  return Object.fromEntries(
    Object.entries(out)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([f, c]) => [f, `${c.at} ${c.kind} #${c.pr}${c.run ? ` run ${c.run}` : ''}${c.issue ? ` bug #${c.issue}` : ''}`]),
  );
}

/**
 * The list with each catch carried to the names its file has had since: `renames` is `[old, new]` pairs, oldest first
 * (`git log --reverse -M --diff-filter=R --name-status`). The list names a file as it was at its catch, so without this a
 * caught test that moved (customer's screens/ to features/, 9 Dec) would read as freed.
 */
export function forward(list, renames) {
  const out = { ...list };
  for (const [from, to] of renames) if (out[from] && !out[to]) out[to] = out[from];
  return out;
}

/** The `[old, new]` pairs of `git log --reverse -M --diff-filter=R --name-status --format=` output. */
export function renamesOf(log) {
  return String(log)
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((p) => /^R\d*$/.test(p[0]) && p.length === 3)
    .map(([, from, to]) => [from, to]);
}

/** Which test files a list frees: every test file not in it, never a journey test. `read(path)` gives a file's text. */
export function freed(files, list, read, skip = new Set()) {
  return files.filter((f) => TEST_FILE.test(f) && !JOURNEY_FILE.test(f) && !list[f] && !skip.has(f) && !JOURNEY_TITLE.test(read(f)));
}

async function gh(args, { cache, key, input } = {}) {
  const file = cache && key ? join(cache, key.replace(/[^a-z0-9._-]/gi, '_')) : null;
  if (file && existsSync(file)) return readFileSync(file, 'utf8');
  for (let attempt = 0; ; attempt++) {
    try {
      countCall();
      const p = run('gh', args, { maxBuffer: 512 * 1024 * 1024 });
      if (input != null) p.child.stdin.end(input);
      const { stdout } = await p;
      if (file) writeFileSync(file, stdout);
      return stdout;
    } catch (e) {
      const msg = String(e.stderr ?? e.message);
      if (/HTTP 404|HTTP 410|Not Found|log not found|has expired/i.test(msg)) {
        if (file) writeFileSync(file, '');
        return '';
      }
      if (/HTTP 403|HTTP 429|rate limit/i.test(msg))
        throw new Error(`GitHub refused (${msg.trim().split('\n')[0]}): stopping, never retrying a limit`);
      if (attempt >= 2) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${msg.trim().split('\n')[0]}`);
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

async function pool(items, n, fn) {
  const out = Array.from({ length: items.length });
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}

/** The workflow's runs created in [from, to), split until each window holds under 1000 (the API's cap per query). */
async function runsIn(repo, workflow, from, to, status, opt) {
  const range = `${new Date(from).toISOString()}..${new Date(to - 1000).toISOString()}`;
  const head = JSON.parse(
    await gh(['api', `repos/${repo}/actions/workflows/${workflow}/runs?status=${status}&created=${range}&per_page=1`], {
      ...opt,
      key: `runs-n-${status}-${range}`,
    }),
  );
  if (head.total_count === 0) return [];
  if (head.total_count >= 1000 && to - from > 3_600_000) {
    const mid = from + Math.floor((to - from) / 2);
    return [...(await runsIn(repo, workflow, from, mid, status, opt)), ...(await runsIn(repo, workflow, mid, to, status, opt))];
  }
  const out = [];
  for (let page = 1; out.length < head.total_count && page <= 10; page++) {
    const j = JSON.parse(
      await gh(['api', `repos/${repo}/actions/workflows/${workflow}/runs?status=${status}&created=${range}&per_page=100&page=${page}`], {
        ...opt,
        key: `runs-${status}-${range}-${page}`,
      }),
    );
    out.push(
      ...j.workflow_runs.map((r) => ({
        id: r.id,
        sha: r.head_sha,
        branch: r.head_branch,
        event: r.event,
        at: r.created_at,
        suite: r.check_suite_node_id,
        prs: (r.pull_requests ?? []).map((p) => p.number),
      })),
    );
    if (j.workflow_runs.length < 100) break;
  }
  return out;
}

const MERGED_Q = `query($q: String!, $after: String) { search(type: ISSUE, query: $q, first: 100, after: $after) { issueCount
  pageInfo { hasNextPage endCursor }
  nodes { ... on PullRequest { number mergedAt headRefName
    closingIssuesReferences(first: 5) { nodes { number labels(first: 10) { nodes { name } } } } } } } }`;

/** Merged pull requests in [from, to), by day (search answers at most 1000: a day that reaches it is an error). */
async function mergedPrs(repo, from, to, opt) {
  const out = [];
  for (let a = from; a < to; a += DAY) {
    const b = Math.min(a + DAY, to);
    const q = `repo:${repo} is:pr is:merged merged:${new Date(a).toISOString().slice(0, 19)}..${new Date(b - 1000).toISOString().slice(0, 19)}`;
    let after = null;
    for (let page = 0; page < 10; page++) {
      const args = ['api', 'graphql', '-f', `query=${MERGED_Q}`, '-f', `q=${q}`, ...(after ? ['-f', `after=${after}`] : [])];
      const j = JSON.parse(await gh(args, { ...opt, key: `merged-${q}-${after ?? 0}` }));
      const s = j.data.search;
      if (s.issueCount >= 1000) throw new Error(`${q}: ${s.issueCount} merged pull requests, past search's 1000`);
      out.push(
        ...s.nodes
          .filter((n) => n.number)
          .map((n) => ({
            number: n.number,
            mergedAt: n.mergedAt,
            branch: n.headRefName,
            bugs: n.closingIssuesReferences.nodes.filter((i) => i.labels.nodes.some((l) => BUG_LABELS.has(l.name))).map((i) => i.number),
          })),
      );
      if (!s.pageInfo.hasNextPage) break;
      after = s.pageInfo.endCursor;
    }
  }
  return out;
}

const SUITES_Q = `query($ids: [ID!]!) { nodes(ids: $ids) { ... on CheckSuite {
  checkRuns(first: 100, filterBy: { conclusions: [FAILURE] }) { nodes { id name databaseId } } } } }`;
const ANNOTATIONS_Q = `query($ids: [ID!]!) { nodes(ids: $ids) { ... on CheckRun { annotations(first: 50) { nodes { path title message } } } } }`;
const STEPS_Q = `query($ids: [ID!]!) { nodes(ids: $ids) { ... on CheckRun { steps(first: 50) { nodes { name conclusion } } } } }`;

/** `query` over `ids` in batches of `size`, each answer's nodes in order; a batch GitHub times out on (502) is halved. */
async function nodesOf(query, ids, size, opt, tag) {
  const out = [];
  const one = async (batch) => {
    const input = JSON.stringify({ query, variables: { ids: batch } });
    try {
      const j = JSON.parse(
        await gh(['api', 'graphql', '--input', '-'], {
          ...opt,
          input,
          key: `${tag}-${createHash('sha256').update(batch.join(',')).digest('hex').slice(0, 16)}`,
        }),
      );
      if (j.errors?.length) throw new Error(`GraphQL: ${j.errors[0].message}`);
      return j.data.nodes;
    } catch (e) {
      if (batch.length === 1 || !/HTTP 50[234]/.test(e.message)) throw e;
      const half = Math.ceil(batch.length / 2);
      return [...(await one(batch.slice(0, half))), ...(await one(batch.slice(half)))];
    }
  };
  for (let k = 0; k < ids.length; k += size) out.push(...(await one(ids.slice(k, k + size))));
  return out;
}

/** Each merged pull request's squash commit on main's first-parent line, by the `(#<n>)` its subject ends with. */
export function mergeCommits(git) {
  const out = new Map();
  for (const l of git(['log', '--first-parent', '--format=%H %s', 'origin/main']).split('\n')) {
    const m = /^(\w+) .*\(#(\d+)\)$/.exec(l);
    if (m && !out.has(Number(m[2]))) out.set(Number(m[2]), m[1]);
  }
  return out;
}

/** The test files a commit's patch (-U0) adds, or adds a test case to (`it(`, `test(`, their `.each`/`.only` forms). */
export function testsAdded(patch) {
  const out = new Set();
  let file = null;
  let added = false;
  for (const l of String(patch).split('\n')) {
    const d = /^diff --git a\/(\S+) b\/(\S+)/.exec(l);
    if (d) {
      file = TEST_FILE.test(d[2]) ? d[2] : null;
      added = false;
      continue;
    }
    if (!file) continue;
    if (l === 'new file mode 100644' || l.startsWith('new file mode')) added = true;
    if (added && l.startsWith('+') && !l.startsWith('+++')) out.add(file);
    if (/^\+\s*(?:it|test)(?:\.\w+)*(?:\([^)]*\))?\s*\(\s*['"`]/.test(l)) out.add(file);
  }
  return [...out];
}

const gitIn = (dir) => (args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });

export async function collect({ repo, workflow = 'ci.yml', days = 90, now = Date.now(), cache = null, log = () => {}, git = gitIn('.') }) {
  const opt = { cache };
  if (cache) mkdirSync(cache, { recursive: true });
  const since = now - days * DAY;
  const [failed, passed, merged] = await Promise.all([
    runsIn(repo, workflow, since, now, 'failure', opt),
    runsIn(repo, workflow, since, now, 'success', opt),
    mergedPrs(repo, since, now, opt),
  ]);
  log(`runs: ${failed.length} failed, ${passed.length} passed; merged pull requests: ${merged.length}`);
  const green = new Set(passed.map((r) => r.sha));
  const byNumber = new Map(merged.map((p) => [p.number, p]));
  const byBranch = new Map();
  for (const p of merged) if (!byBranch.has(p.branch) || byBranch.get(p.branch).mergedAt < p.mergedAt) byBranch.set(p.branch, p);
  const prOf = (r) => r.prs.map((n) => byNumber.get(n)).find(Boolean) ?? byBranch.get(r.branch);
  const candidates = failed.filter((r) => r.event === 'pull_request' && !green.has(r.sha) && prOf(r) && prOf(r).mergedAt > r.at);
  const flakes = failed.filter((r) => r.event === 'pull_request' && green.has(r.sha)).length;
  log(`failed pull request runs: ${candidates.length} on heads later fixed and merged; ${flakes} on heads that also passed (flakes)`);

  const catches = [];
  const suites = await nodesOf(
    SUITES_Q,
    candidates.map((r) => r.suite),
    25,
    opt,
    'suites',
  );
  const tests = [];
  const others = [];
  suites.forEach((s, i) => {
    for (const c of s?.checkRuns?.nodes ?? []) {
      if (/^Tests( a year ahead)? \(/.test(c.name)) tests.push({ r: candidates[i], c });
      else if (!/^(Look|Rust|CI jobs|Start the seal)/.test(c.name)) others.push({ r: candidates[i], c });
    }
  });
  log(`failed check runs: ${tests.length} vitest jobs, ${others.length} other jobs`);
  const ann = await nodesOf(
    ANNOTATIONS_Q,
    tests.map((t) => t.c.id),
    20,
    opt,
    'ann',
  );
  const found = [];
  ann.forEach((a, i) => {
    const { r } = tests[i];
    for (const [file, cases] of casesInAnnotations(a?.annotations?.nodes ?? [])) {
      catches.push({ file, at: r.at, kind: 'caught', pr: prOf(r).number, run: r.id });
      found.push({ file, cases });
    }
  });
  const steps = await nodesOf(
    STEPS_Q,
    others.map((t) => t.c.id),
    30,
    opt,
    'steps',
  );
  const logJobs = others
    .filter((_, i) => (steps[i]?.steps?.nodes ?? []).some((st) => st.conclusion === 'FAILURE' && /test/i.test(st.name)))
    .map(({ r, c }) => ({ r, job: c.databaseId }));
  log(`job logs to read (node:test jobs with no annotation): ${logJobs.length}`);
  await pool(logJobs, 6, async ({ r, job }) => {
    const text = await gh(['api', '--allow-escape-sequences', `repos/${repo}/actions/jobs/${job}/logs`], { ...opt, key: `log-${job}` });
    for (const file of failedInLog(text)) {
      catches.push({ file, at: r.at, kind: 'caught', pr: prOf(r).number, run: r.id });
      found.push({ file, cases: null });
    }
  });

  const fixes = merged.filter((p) => p.bugs.length);
  const commits = mergeCommits(git);
  let unread = 0;
  for (const p of fixes) {
    const sha = commits.get(p.number);
    if (!sha) {
      unread++;
      continue;
    }
    const patch = git(['show', '--format=', '--no-renames', '-U0', sha]);
    const added = casesAdded(patch);
    for (const file of testsAdded(patch)) {
      catches.push({ file, at: p.mergedAt, kind: 'regression', pr: p.number, issue: p.bugs[0] });
      found.push({ file, cases: added.has(file) ? added.get(file) : null });
    }
  }
  log(`merged fixes of bugs: ${fixes.length}; ${unread} with no squash commit on main to read`);

  const have = new Set(git(['ls-files']).split('\n'));
  const renames = renamesOf(
    git([
      '-c',
      'core.quotePath=false',
      'log',
      '--reverse',
      '-M',
      '--diff-filter=R',
      '--name-status',
      '--format=',
      `--since=${new Date(since).toISOString()}`,
      'HEAD',
    ]),
  );
  return {
    repo,
    workflow,
    days,
    since: new Date(since).toISOString(),
    generatedAt: new Date(now).toISOString(),
    read: {
      failedRuns: failed.length,
      passedRuns: passed.length,
      mergedPullRequests: merged.length,
      fixedHeads: candidates.length,
      flakes,
      logsRead: logJobs.length,
      bugFixes: fixes.length,
      bugFixesUnread: unread,
    },
    // A file gone from main since its catch decides nothing (a service removed since); one renamed since is listed under
    // its name now too, so the filter keeps it (customer's screens/ to features/ move).
    catches: Object.fromEntries(Object.entries(forward(newest(catches), renames)).filter(([f]) => have.has(f))),
    // The cases of a listed file that caught or that a fix added (vitest's names, `<describe> > <case>`, or a case's
    // own title): the rest of that file may go (REVIEW.md's 2026-12-08 entry). A file not here stays whole.
    cases: Object.fromEntries(Object.entries(forward(casesOf(found), renames)).filter(([f]) => have.has(f))),
  };
}

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv[2] === 'free') {
    const record = JSON.parse(readFileSync(arg('list'), 'utf8'));
    const log = execFileSync(
      'git',
      [
        '-c',
        'core.quotePath=false',
        'log',
        '--reverse',
        '-M',
        '--diff-filter=R',
        '--name-status',
        '--format=',
        `--since=${record.since}`,
        'HEAD',
      ],
      {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      },
    );
    const list = forward(record.catches, renamesOf(log));
    const skip = new Set(arg('skip') ? readFileSync(arg('skip'), 'utf8').split('\n').filter(Boolean) : []);
    const files = execFileSync('git', ['ls-files'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      .split('\n')
      .filter(Boolean);
    for (const f of freed(files, list, (p) => (existsSync(p) ? readFileSync(p, 'utf8') : ''), skip)) console.log(f);
  } else {
    const out = await collect({
      repo: arg('repo'),
      workflow: arg('workflow', 'ci.yml'),
      days: Number(arg('days', 90)),
      now: arg('now') ? Date.parse(arg('now')) : Date.now(),
      cache: arg('cache', null),
      log: (m) => console.error(m),
      git: gitIn(arg('git', '.')),
    });
    writeFileSync(arg('out'), `${JSON.stringify(out, null, 2)}\n`);
    console.error(`${Object.keys(out.catches).length} test files with a catch in ${out.days} days -> ${arg('out')}`);
  }
}
