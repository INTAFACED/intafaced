#!/usr/bin/env node
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { countCall } from './api-count.mjs';
import { parseSync } from 'oxc-parser';
import { caseSources } from './test-diff-guard.mjs';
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

export const ANNOTATIONS_CAP = 10;

export function casesInAnnotations(ann) {
  const files = new Set(failedInAnnotations(ann));
  const out = new Map();
  for (const f of files) out.set(f, null);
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

export function newest(catches) {
  const out = {};
  for (const c of catches) if (!out[c.file] || out[c.file].at < c.at) out[c.file] = c;
  return Object.fromEntries(
    Object.entries(out)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([f, c]) => [
        f,
        `${c.at} ${c.kind} ${c.pr ? `#${c.pr}` : c.sha.slice(0, 10)}${c.run ? ` run ${c.run}` : ''}${c.issue ? ` bug #${c.issue}` : ''}`,
      ]),
  );
}

export function renamedNow(renames) {
  const later = new Map(renames);
  return (f) => {
    let n = f;
    for (let i = 0; later.has(n) && i < 100; i++) n = later.get(n);
    return n;
  };
}

export function forward(list, renames) {
  const out = { ...list };
  for (const [from, to] of renames) if (out[from] && !out[to]) out[to] = out[from];
  return out;
}

export function renamesOf(log) {
  return String(log)
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((p) => /^R\d*$/.test(p[0]) && p.length === 3)
    .map(([, from, to]) => [from, to]);
}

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

/** External: GitHub times out a large batch with a 502. */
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

const PURGE = /delete \d+ tests|test files? that caught no bug|90-day rule|Theo's rule|test purge/i;
const FIX = /^(fix|revert)\b|\bregress|\bbug\b/i;
const TAG_FIX = /^[A-Z][A-Z0-9-]{2,}:/;
export const isFixSubject = (s) => !PURGE.test(s) && (FIX.test(s) || TAG_FIX.test(s));

export function testPatches(log) {
  const out = [];
  let commit = null;
  let cur = null;
  for (const l of String(log).split('\n')) {
    let m;
    if ((m = /^\0(\w{40}) (\S+) (.*)$/.exec(l))) {
      commit = { sha: m[1], at: m[2], subject: m[3], pr: Number(/\(#(\d+)\)$/.exec(m[3])?.[1]) || null };
      cur = null;
      continue;
    }
    if (!commit) continue;
    if (l.startsWith('diff --git ')) {
      cur = null;
      continue;
    }
    if ((m = /^--- (?:a\/(.+)|\/dev\/null)$/.exec(l))) {
      cur = { ...commit, created: !m[1], file: null, ranges: [] };
      continue;
    }
    if (cur && (m = /^\+\+\+ (?:b\/(.+)|\/dev\/null)$/.exec(l))) {
      if (m[1] && TEST_FILE.test(m[1])) {
        cur.file = m[1];
        out.push(cur);
      } else cur = null;
      continue;
    }
    if (cur?.file && (m = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(l))) {
      const a = Number(m[1]);
      const n = m[2] === undefined ? 1 : Number(m[2]);
      cur.ranges.push(n ? [a, a + n - 1] : [a, a + 1]);
    }
  }
  return out;
}

export function casesFixed(file, src, ranges) {
  const cases = caseSources(file, src);
  if (!cases) return null;
  const lineOf = (offset) => src.slice(0, offset).split('\n').length;
  const program = parseSync(file, src, { sourceType: 'module' }).program;
  const setup = program.body
    .filter((s) => s.type === 'ImportDeclaration' || /^vi\.(?:mock|hoisted)\b/.test(src.slice(s.start, s.start + 11)))
    .map((s) => [lineOf(s.start), lineOf(s.end - 1)]);
  const lines = src.split('\n');
  const spans = cases.map((c) => ({ c, from: lineOf(c.start), to: lineOf(c.end - 1) }));
  const names = new Set();
  const outside = [];
  for (const [a, b] of ranges) {
    const hit = spans.filter((s) => s.from <= b && s.to >= a);
    for (let l = a; l <= Math.min(b, lines.length); l++)
      if (!hit.some((s) => s.from <= l && l <= s.to) && !setup.some(([x, y]) => x <= l && l <= y) && /\S/.test(lines[l - 1]))
        outside.push(l);
    for (const s of hit) {
      if (s.c.title === null) return null;
      names.add([...s.c.path, s.c.title].join(' > '));
    }
  }
  if (names.size || !outside.length) return names;
  return setupUsers(src, program, outside, spans, lineOf);
}

const HOOK = new Set(['beforeEach', 'afterEach', 'beforeAll', 'afterAll']);
const DECLARES = new Set([
  'VariableDeclaration',
  'FunctionDeclaration',
  'ClassDeclaration',
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'TSEnumDeclaration',
]);
const calleeName = (st) => {
  if (st.type !== 'ExpressionStatement' || st.expression.type !== 'CallExpression') return null;
  let c = st.expression.callee;
  while (c.type === 'CallExpression' || c.type === 'MemberExpression') c = c.type === 'CallExpression' ? c.callee : c.object;
  return c.type === 'Identifier' ? c.name : null;
};

function setupUsers(src, program, outside, spans, lineOf) {
  const units = [];
  const scopeOf = (from, to) => ({ from, to });
  const visit = (stmts, scope) => {
    for (const st of stmts) {
      const u = { from: lineOf(st.start), to: lineOf(st.end - 1), text: src.slice(st.start, st.end), scope };
      const name = calleeName(st);
      if (name === 'it' || name === 'test') continue;
      if (name === 'describe' || name === 'suite') {
        const fn = st.expression.arguments.find((x) => x.type === 'ArrowFunctionExpression' || x.type === 'FunctionExpression');
        const a = st.expression.arguments[0];
        const fixed =
          st.expression.callee.type === 'Identifier' &&
          ((a?.type === 'Literal' && typeof a.value === 'string') || (a?.type === 'TemplateLiteral' && !a.expressions.length));
        if (!fixed || fn?.body?.type !== 'BlockStatement') units.push({ ...u, kind: 'scope', scope: null });
        else {
          const inner = scopeOf(u.from, u.to);
          units.push({ ...u, kind: 'scope', scope: inner, outer: true });
          visit(fn.body.body, inner);
        }
        continue;
      }
      if (HOOK.has(name)) units.push({ ...u, kind: 'scope' });
      else if (st.type === 'ImportDeclaration' || /^vi\.(?:mock|hoisted)\b/.test(u.text)) continue;
      else {
        const d = st.type === 'ExportNamedDeclaration' && st.declaration ? st.declaration : st;
        const ids = !DECLARES.has(d.type)
          ? []
          : d.type === 'VariableDeclaration'
            ? d.declarations.flatMap((x) => src.slice(x.id.start, x.id.end).match(/[A-Za-z_$][\w$]*/g) ?? [])
            : d.id?.name
              ? [d.id.name]
              : [];
        units.push(ids.length ? { ...u, kind: 'names', ids } : { ...u, kind: 'scope' });
      }
    }
  };
  visit(program.body, null);
  const at = (l) => units.filter((u) => u.from <= l && l <= u.to).sort((x, y) => x.to - x.from - (y.to - y.from))[0];
  const scopes = [];
  const used = new Set();
  for (const l of outside) {
    const u = at(l);
    if (!u) return null;
    if (u.kind === 'names') u.ids.forEach((n) => used.add(n));
    else if (!u.scope) return null;
    else scopes.push(u.scope);
  }
  const names = (text) => [...used].some((n) => new RegExp(`(?<![\\w$])${n.replace(/\$/g, '\\$')}(?![\\w$])`).test(text));
  for (let more = true; more;) {
    more = false;
    for (const u of units)
      if (u.kind === 'names' && !u.ids.every((n) => used.has(n)) && names(u.text)) {
        u.ids.forEach((n) => used.add(n));
        more = true;
      }
  }
  for (const u of units)
    if (u.kind === 'scope' && !u.outer && names(u.text)) {
      if (!u.scope) return null;
      scopes.push(u.scope);
    }
  const kept = spans.filter((s) => scopes.some((x) => x.from <= s.from && s.to <= x.to) || (used.size && names(s.c.text)));
  if (!kept.length || kept.some((s) => s.c.title === null)) return null;
  return new Set(kept.map((s) => [...s.c.path, s.c.title].join(' > ')));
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

  const fixes = new Map(merged.filter((p) => p.bugs.length).map((p) => [p.number, p]));
  const read = new Set();
  let fixed = 0;
  for (const p of testPatches(
    git([
      'log',
      '--first-parent',
      '--no-renames',
      '--diff-filter=AM',
      '-U0',
      '-p',
      '--format=%x00%H %cI %s',
      `--since=${new Date(since).toISOString()}`,
      'HEAD',
      '--',
      '*.test.*',
      '*.spec.*',
      '*__tests__*',
    ]),
  )) {
    const bug = fixes.get(p.pr);
    if (!bug && !isFixSubject(p.subject)) continue;
    if (bug) read.add(p.pr);
    else if (/\bput back\b|^test\(purge\)/i.test(p.subject)) continue;
    const cases = casesFixed(p.file, git(['show', `${p.sha}:${p.file}`]), p.ranges);
    if (cases && !cases.size) continue;
    fixed++;
    catches.push(
      bug
        ? { file: p.file, at: bug.mergedAt, kind: 'regression', pr: p.pr, issue: bug.bugs[0] }
        : { file: p.file, at: p.at, kind: 'fix', pr: p.pr, sha: p.sha },
    );
    found.push({ file: p.file, cases });
  }
  const unread = [...fixes.keys()].filter((n) => !read.has(n)).length;
  log(
    `merged fixes of bugs: ${fixes.size}; ${unread} with no test change on main's first-parent history; fix commits read: ${fixed} test file edit(s)`,
  );

  const have = new Set(git(['ls-files']).split('\n'));
  const nameNow = renamedNow(
    renamesOf(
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
    ),
  );
  for (const c of [...catches, ...found]) c.file = nameNow(c.file);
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
      bugFixes: fixes.size,
      bugFixesUnread: unread,
    },
    catches: Object.fromEntries(Object.entries(newest(catches)).filter(([f]) => have.has(f))),
    cases: Object.fromEntries(Object.entries(casesOf(found)).filter(([f]) => have.has(f))),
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
