#!/usr/bin/env node
import { runJobs } from './run-jobs.mjs';
import { autoRevertOf } from './exact-revert.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseSync } from 'oxc-parser';
import { judgeRunsFor, leftToJudge } from './judged-paths.mjs';
import { githubFetch } from './github-fetch.mjs';
import { budgetLine, isBudgetResponse, titleFor } from './api-budget.mjs';
import { forward, renamesOf } from './test-catches.mjs';
import { manifestsAt, moneyCodeDirs } from './journey-verdict.mjs';

const TEST_FILE = /(?:\.(?:test|spec)\.(?:[cm]?[jt]sx?)$|\.pw\.mjs$|\/__tests__\/)/;
const BROWSER_TEST = /\.pw\.mjs$/;
const PW_CONFIG = /(?:^|\/)(?:[\w.-]+\.)?playwright\.config\.[cm]?[jt]s$/;
const FOCUS = /\.only\b|\[\s*['"`]only['"`]\s*\]|\bf(?:it|describe)\s*\(/;
const SKIP = /\b(?:(?:it|test|describe|suite)\.(?:skip|todo|only|fixme|skipIf|runIf)\b|x(?:it|describe|test)\s*\(|f(?:it|describe)\s*\()/;
const PG_UNAVAILABLE_SKIP = /^\s*describe\.skip\(\s*'[^']+ \(Postgres unavailable\)'\s*,/;
const PROBED = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+postgresAvailable\s*\(/g;
const PROBED_SKIP = /^\s*describe\.(?:skipIf\(\s*!\s*([A-Za-z_$][\w$]*)\s*\)|runIf\(\s*([A-Za-z_$][\w$]*)\s*\))\s*\(/;
const PROBED_TITLE_SKIP = /^\s*describe\.skip\(\s*(['"`])[^'"`]+ \(Postgres unavailable[^)'"`]*\)\1\s*,/;

export function withoutProbedSkip(line, file) {
  const l = line.replace(PG_UNAVAILABLE_SKIP, '');
  if (l !== line || !/\bpostgresAvailable\s*\(/.test(file ?? '')) return l;
  const names = new Set([...(file ?? '').matchAll(PROBED)].map((m) => m[1]));
  const m = PROBED_SKIP.exec(line);
  if (m && names.has(m[1] ?? m[2])) return line.slice(m[0].length);
  return line.replace(PROBED_TITLE_SKIP, '');
}
const ASSERT = /\b(?:expect(?:\.\w+)?|assert(?:\.\w+)?|t\.(?:is|equal|deepEqual|throws|true|false|truthy|falsy))\s*\(/g;
const WEAK_MATCHER = /\.(?:toBeDefined|toBeTruthy|toBeFalsy|toBeUndefined|not\.toBeNull|toBeInstanceOf|toBeAttached)\s*\(/;
const STRONG_MATCHER =
  /\.(?:(?:toBe|toEqual|toStrictEqual|toMatchObject|toHaveBeenCalledWith|toHaveLength|toContain|toMatch|rejects\.toThrow|toThrow|toHaveText|toContainText|toHaveValue|toHaveURL|toHaveAttribute|toHaveCount|toHaveScreenshot)\s*\([^)]|toBeVisible\s*\()/;
const TOLERANCE = /\b(maxDiffPixels|maxDiffPixelRatio)\s*:\s*([\d.]+)/g;
const BROWSER_TOLERANCE = /\b(maxDiffPixels|maxDiffPixelRatio|threshold)\s*:\s*([\d.]+)/g;
export const UNDECLARED_HINT =
  'If a change is intended, say why in the PR description on a line starting "Test-change:", then re-run the Rules from main job: an edit to the description starts no CI run.';
export const DECLARED = /^\s*Test-change:\s*\S.{7,}$/m;
const SOUP_OR_WAIT = /\b(?:vi\.(?:mock|doMock|spyOn)|Layer\.mock|setTimeout|sleep|waitForTimeout)\s*\(/g;
const JOURNEY_CASE_TITLE = /\bJ-[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d+\b/;
const TRIVIAL_EXPECT = /\bexpect\s*\(\s*(?:true|false|null|undefined|\d+|['"`][^'"`]*['"`])\s*\)/;

export function declaredMigrationStories(body) {
  const out = new Set();
  for (const line of String(body ?? '').split('\n')) {
    if (!/^\s*Test-change:/i.test(line)) continue;
    const m = /\bstor(?:y|ies)\s*:\s*(.+)$/i.exec(line);
    if (!m) continue;
    for (const q of m[1].matchAll(/"([^"\n]+)"/g)) if (q[1].trim()) out.add(q[1].trim());
  }
  return out;
}

const count = (lines) => lines.reduce((n, l) => n + (l.match(ASSERT)?.length ?? 0), 0);

export function judge(changes, { judgeRuns = false } = {}) {
  const problems = [];
  for (const c of changes) {
    if (leftToJudge(c, { judgeRuns })) {
      for (const l of c.added)
        if (FOCUS.test(l)) problems.push({ path: c.path, why: `focus added (runs this test alone): ${l.trim().slice(0, 100)}` });
      continue;
    }
    if (PW_CONFIG.test(c.path) && c.status === 'M') {
      const raised = toleranceRaised(c.path, c.removed, c.added);
      if (raised) problems.push({ path: c.path, why: `screenshot tolerance raised: ${raised}` });
      continue;
    }
    if (!TEST_FILE.test(c.path)) continue;
    if (c.status === 'D') {
      if (BROWSER_TEST.test(c.path)) problems.push({ path: c.path, why: 'journey or harness file deleted' });
      else if (c.sourceExists) problems.push({ path: c.path, why: 'test file deleted while the code it tests still exists' });
      else if (!c.sourceDeleted)
        problems.push({
          path: c.path,
          why: 'test file deleted while the code it tests may still exist (no source file of its name was here, so nothing shows that code is gone)',
        });
      continue;
    }
    for (const l of c.added) {
      if (SKIP.test(withoutProbedSkip(l, c.text ?? c.added.join('\n'))))
        problems.push({ path: c.path, why: `skip/todo/only added: ${l.trim().slice(0, 100)}` });
    }
    if (c.status === 'M') {
      const lost = count(c.removed) - count(c.added);
      if (lost > 0)
        problems.push({
          path: c.path,
          why: `${lost} fewer assertion(s) than before (${count(c.removed)} removed, ${count(c.added)} added)`,
        });
      const strongGone = c.removed.filter((l) => STRONG_MATCHER.test(l)).length;
      const weakIn = c.added.filter((l) => WEAK_MATCHER.test(l)).length;
      const strongIn = c.added.filter((l) => STRONG_MATCHER.test(l)).length;
      if (weakIn > 0 && strongGone > strongIn)
        problems.push({ path: c.path, why: 'a precise matcher was replaced by a weaker one (toBeDefined/toBeTruthy/…)' });
      const raised = toleranceRaised(c.path, c.removed, c.added);
      if (raised) problems.push({ path: c.path, why: `screenshot tolerance raised: ${raised}` });
    }
  }
  return problems;
}

function toleranceRaised(path, removed, added) {
  const re = BROWSER_TEST.test(path) || PW_CONFIG.test(path) ? BROWSER_TOLERANCE : TOLERANCE;
  const values = (lines) => {
    const out = new Map();
    for (const l of lines) for (const [, key, v] of l.matchAll(re)) out.set(key, [...(out.get(key) ?? []), Number(v)]);
    for (const list of out.values()) list.sort((a, b) => a - b);
    return out;
  };
  const before = values(removed);
  for (const [key, after] of values(added)) {
    const was = before.get(key) ?? [];
    const extra = after.length - was.length;
    if (extra > 0) return `${key} ${after[after.length - 1]} set on a line that had none`;
    for (let i = 0; i < after.length; i++)
      if (after[i] > was[i + (was.length - after.length)]) return `${key} ${was[i + (was.length - after.length)]} → ${after[i]}`;
  }
  return null;
}

export function failedInLog(log) {
  const packages = new Set();
  const files = new Set();
  for (const raw of String(log ?? '').split('\n')) {
    const l = raw.replace(/\x1b\[[0-9;]*m/g, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '');
    const failed = /^\s*Failed:\s+(.+)$/.exec(l);
    if (failed) for (const t of failed[1].split(/[\s,]+/)) if (t.endsWith('#test')) packages.add(t.slice(0, -5).replace(/^@[^/]+\//, ''));
    const fail = /(?:^|[: ])FAIL {2}(\S+)/.exec(l);
    if (fail && TEST_FILE.test(fail[1])) files.add(fail[1].replace(/^\.\//, ''));
  }
  return { packages: [...packages], files: [...files] };
}

export function failedEarlier(path, failures) {
  for (const f of failures) {
    if (!(path === f.file || path.endsWith(`/${f.file}`))) continue;
    const root = path.slice(0, path.length - f.file.length);
    if (f.packages.length === 0 || f.packages.some((p) => root.endsWith(`/${p}/`) || root === `${p}/`)) return f;
  }
  return null;
}

export function gotGreen(loosened, failures) {
  const out = [];
  for (const path of loosened) {
    const f = failedEarlier(path, failures);
    if (f)
      out.push({
        path,
        why: `deleted or loosened after it failed on an earlier head (${f.sha.slice(0, 10)}, ${f.job}): fix the test or explain its failure, never remove it to get green`,
      });
  }
  return out;
}

export const CATCHES = 'tooling/ci/test-catches.json';
const WINDOW_MS = 90 * 86_400_000;
const LIST_AGE_MS = 7 * 86_400_000;

export function caseSources(file, src) {
  let program;
  try {
    const r = parseSync(file, src, { sourceType: 'module' });
    if (r.errors.length) return null;
    program = r.program;
  } catch {
    return null;
  }
  const out = [];
  const visit = (stmts, path) => {
    for (const st of stmts) {
      if (st.type !== 'ExpressionStatement' || st.expression.type !== 'CallExpression') continue;
      const call = st.expression;
      let callee = call.callee;
      let dynamic = false;
      if (callee.type === 'CallExpression') {
        dynamic = true;
        callee = callee.callee;
      }
      while (callee.type === 'MemberExpression') {
        if (callee.property?.name === 'each' || callee.property?.name === 'for') dynamic = true;
        callee = callee.object;
      }
      if (callee.type !== 'Identifier' || !['it', 'test', 'describe', 'suite'].includes(callee.name)) continue;
      const a = call.arguments[0];
      const title =
        a?.type === 'Literal' && typeof a.value === 'string'
          ? a.value
          : a?.type === 'TemplateLiteral' && !a.expressions.length
            ? a.quasis[0].value.cooked
            : null;
      const describe = callee.name === 'describe' || callee.name === 'suite';
      if (!describe) out.push({ path, title, dynamic, text: src.slice(st.start, st.end), start: st.start, end: st.end });
      const fn = call.arguments.find((x) => x.type === 'ArrowFunctionExpression' || x.type === 'FunctionExpression');
      if (describe && title !== null && fn?.body?.type === 'BlockStatement') visit(fn.body.body, [...path, title]);
    }
  };
  visit(program.body, []);
  return out;
}

export function casesNamed(name, cases) {
  const last = name.split(' > ').pop();
  return cases.filter((c) => {
    if (c.title === null) return false;
    const full = [...c.path, c.title].join(' > ');
    if (full === name || c.title === name) return true;
    return c.dynamic && (titleMatches(full, name) || (!name.includes(' > ') && titleMatches(c.title, last)));
  });
}

export function casesKept(names, head, base, file = 'x.test.ts') {
  if (typeof head !== 'string' || typeof base !== 'string' || !names?.length) return false;
  const was = caseSources(file, base);
  const now = caseSources(file, head);
  if (!was || !now) return false;
  return names.every((n) => {
    const hits = casesNamed(n, was);
    return (
      hits.length > 0 &&
      hits.every((h) => now.some((c) => c.text === h.text && c.title === h.title && c.path.join('\0') === h.path.join('\0')))
    );
  });
}

export function titleMatches(title, name) {
  if (title === name) return true;
  if (!/%[sdifjoO#]|\$[\w.]+/.test(title)) return false;
  const re = title
    .split(/(%[sdifjoO#]|\$[\w.]+)/)
    .map((piece, i) => (i % 2 ? '.+?' : piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${re}$`, 's').test(name);
}

export const isMoneyTest = (path, dirs) => /\.money\.test\./.test(path) || [...dirs].some((d) => path.startsWith(`${d}/`));

function strongAssertionsOf(text) {
  return String(text ?? '')
    .split('\n')
    .filter((l) => STRONG_MATCHER.test(l) && !TRIVIAL_EXPECT.test(l)).length;
}

export function migratedFromSoupOrWait(path, head, base, keepNames = [], stories = new Set()) {
  if (JOURNEY_FILE.test(path) || typeof head !== 'string' || typeof base !== 'string' || !stories?.size) return false;
  const baseSoup = base.match(SOUP_OR_WAIT)?.length ?? 0;
  const headSoup = head.match(SOUP_OR_WAIT)?.length ?? 0;
  if (baseSoup === 0 || headSoup >= baseSoup) return false;
  const was = caseSources(path, base);
  const now = caseSources(path, head);
  if (!was || !now || now.length === 0) return false;
  const journeyCases = was.filter((c) => c.title !== null && JOURNEY_CASE_TITLE.test([...c.path, c.title].join(' > ')));
  if (!journeyCases.every((h) => now.some((c) => c.text === h.text && c.title === h.title && c.path.join('\0') === h.path.join('\0'))))
    return false;
  const covered = now.filter((c) => {
    if (c.title === null) return false;
    const full = [...c.path, c.title].join(' > ');
    return (stories.has(c.title) || stories.has(full)) && strongAssertionsOf(c.text) > 0;
  });
  if (!covered.length) return false;
  const unkept = (keepNames ?? []).filter((n) => !casesKept([n], head, base, path));
  const needed = Math.max(1, unkept.length);
  const totalStrong = covered.reduce((sum, c) => sum + strongAssertionsOf(c.text), 0);
  return totalStrong >= needed;
}

export function stillCatching(
  cut,
  head,
  main,
  now = Date.now(),
  renames = [],
  texts = () => ({ head: null, base: null }),
  money = () => false,
  proven = new Set(),
  { migrationStories = new Set() } = {},
) {
  if (!cut.length) return [];
  let list;
  try {
    list = JSON.parse(head);
  } catch {
    list = null;
  }
  const gen = Date.parse(list?.generatedAt ?? '');
  const why = !list?.catches
    ? `no readable ${CATCHES} at the head: regenerate it with tooling/ci/test-catches.mjs`
    : !(now - gen <= LIST_AGE_MS)
      ? `${CATCHES} was generated ${list.generatedAt}, more than 7 days ago: regenerate it`
      : null;
  if (why) return cut.map((path) => ({ path, why: `row d76 needs the 90-day list: ${why}` }));
  const since = gen - WINDOW_MS;
  const caught = forward(list.catches, renames);
  const later = new Map(renames);
  const nameNow = (f) => {
    for (let n = f, i = 0; ; i++) {
      if (!later.has(n) || i > renames.length) return n;
      n = later.get(n);
    }
  };
  let base = {};
  let mainList = {};
  try {
    mainList = JSON.parse(main ?? '{}');
    base = mainList.catches ?? {};
  } catch {}
  if (mainList.generatedAt === list.generatedAt && JSON.stringify(mainList.cases ?? {}) !== JSON.stringify(list.cases ?? {}))
    return cut.map((path) => ({
      path,
      why: `row d76: ${CATCHES} names other cases than main's list of the same time: regenerate it, never edit it`,
    }));
  const dropped = Object.entries(base)
    .filter(([f, c]) => Date.parse(String(c).split(' ')[0]) >= since && !caught[f] && !caught[nameNow(f)])
    .filter(([f]) => texts(f).base !== null || texts(nameNow(f)).base !== null)
    .map(([f]) => f);
  if (dropped.length)
    return cut.map((path) => ({
      path,
      why: `row d76: ${CATCHES} drops ${dropped.length} entr${dropped.length === 1 ? 'y' : 'ies'} main lists inside the 90 days (${dropped.slice(0, 3).join(', ')}): regenerate it, never edit it`,
    }));
  const cases = forward(list.cases ?? {}, renames);
  return cut
    .filter((path) => caught[path] && Date.parse(String(caught[path]).split(' ')[0]) >= since)
    .filter((path) => {
      const t = texts(path);
      if (JOURNEY_FILE.test(path)) return true;
      const swap = !money(path);
      if (swap && !cases[path] && proven.has(catchBug(caught[path]))) return false;
      const keep = swap ? cases[path]?.filter((n) => !bugsOf(n).some((b) => proven.has(b))) : cases[path];
      if (cases[path]?.length && !keep.length) return false;
      if (swap && migrationStories.size && migratedFromSoupOrWait(path, t.head, t.base, keep ?? [], migrationStories)) return false;
      return !casesKept(keep, t.head, t.base, path);
    })
    .map((path) => ({
      path,
      why: cases[path]
        ? `row d76, the 90-day rule: it caught a bug (${caught[path]}) in cases ${cases[path].map((c) => `"${c}"`).join(', ')}, and not all of them are still there exactly as on main`
        : `row d76, the 90-day rule: it caught a bug (${caught[path]}), so it stays`,
    }));
}

export const catchBug = (c) => Number(/\bbug #(\d+)\b/.exec(String(c ?? ''))?.[1]) || null;

export const bugsOf = (name) =>
  [
    ...String(name)
      .split(' > ')
      .pop()
      .replace(JOURNEY_STEP, '')
      .matchAll(/#(\d+)\b/g),
  ].map((m) => Number(m[1]));
const JOURNEY_STEP = /\bJ-[\w-]+ #\d+/g;
const JOURNEY_FILE = /\.pw\.[cm]?[jt]s$/;

export function propertyCaught(a, bug, pre, exists = existsSync) {
  const m =
    /^`([^`]+)` fails on the code #(\d+) was found on \(([0-9a-f]{7,40})\) and passes on main, by its own check \(.*: Error: Property failed after \d+ tests?\)\.$/s.exec(
      String(a?.message ?? ''),
    );
  return a?.annotation_level === 'notice' && !!m && Number(m[2]) === bug && String(pre).startsWith(m[3]) && exists(m[1]);
}

export async function provenByProperty(bugs, repo, api, exists = existsSync) {
  const proven = new Set();
  if (!bugs.length) return proven;
  const runs =
    (await api(`/repos/${repo}/actions/workflows/bug-test-found.yml/runs?event=workflow_dispatch&branch=main&status=success&per_page=100`))
      .workflow_runs ?? [];
  for (const bug of bugs) {
    const mine = runs.filter((r) => String(r.display_title ?? '').startsWith(`Bug test on the found code: #${bug} by #`));
    if (!mine.length) continue;
    try {
      const close = (await api(`/repos/${repo}/issues/${bug}/timeline?per_page=100`)).filter((e) => e.event === 'closed').at(-1);
      if (!close) continue;
      const pre = close.commit_id
        ? (await api(`/repos/${repo}/commits/${close.commit_id}`)).parents?.[0]?.sha
        : await mergedCloserParent(api, repo, bug);
      if (!pre) continue;
      for (const r of mine.filter((x) => Date.parse(x.created_at) > Date.parse(close.created_at))) {
        const jobs = ((await runJobs(`/repos/${repo}/actions/runs/${r.id}/jobs`, api)) ?? []).filter(
          (j) => j.name === 'Bug test on the found code' && j.conclusion === 'success',
        );
        for (const j of jobs)
          if ((await api(`/repos/${repo}/check-runs/${j.id}/annotations?per_page=100`)).some((a) => propertyCaught(a, bug, pre, exists)))
            proven.add(bug);
      }
    } catch (e) {
      console.log(`check 8: #${bug}'s property replay was not read (${e.message}), so its cases stay`);
    }
  }
  return proven;
}

export async function earlierFailures({ repo, headRepo = repo, branch, headSha }, { api, text }) {
  const runs =
    (await api(`/repos/${repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(branch)}&event=pull_request&per_page=20`))
      .workflow_runs ?? [];
  const out = [];
  for (const run of runs) {
    if (run.head_sha === headSha || run.head_repository?.full_name !== headRepo) continue;
    const jobs = (await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs`, api)) ?? [];
    for (const job of jobs) {
      if (!/^Tests \(/.test(job.name) || job.conclusion !== 'failure') continue;
      const { packages, files } = failedInLog(await text(`/repos/${repo}/actions/jobs/${job.id}/logs`));
      for (const file of files) out.push({ sha: run.head_sha, job: job.name, packages, file });
    }
  }
  return out;
}

const CLOSER = `query($o:String!,$n:String!,$i:Int!){repository(owner:$o,name:$n){issue(number:$i){timelineItems(itemTypes:[CLOSED_EVENT],last:1){nodes{... on ClosedEvent{closer{... on PullRequest{merged mergeCommit{parents(first:1){nodes{oid}}}}}}}}}}}`;

async function mergedCloserParent(api, repo, bug) {
  const [o, n] = repo.split('/');
  const closer = (await api('/graphql', { query: CLOSER, variables: { o, n, i: bug } }))?.data?.repository?.issue?.timelineItems?.nodes?.[0]
    ?.closer;
  return closer?.merged ? closer.mergeCommit?.parents?.nodes?.[0]?.oid : undefined;
}

export function restReader(token, { fetchImpl = githubFetch } = {}) {
  const get = async (path, body) => {
    const res = await fetchImpl(path, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
    if (res.ok) return res;
    const spent = isBudgetResponse(res) ? `; ${budgetLine(res.headers.get('x-ratelimit-reset'))}` : '';
    throw new Error(`GitHub ${res.status} ${res.statusText} on ${path}${spent}`);
  };
  return { api: async (p, body) => (await get(p, body)).json(), text: async (p) => (await get(p)).text() };
}

export function assertionDeltas(changes) {
  return changes
    .filter((c) => TEST_FILE.test(c.path) && c.status === 'M')
    .map((c) => ({ path: c.path, removed: count(c.removed), added: count(c.added) }))
    .filter((d) => d.removed || d.added);
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function sourcesOf(path) {
  const src = path.replace(/\.(?:test|spec)(\.[cm]?[jt]sx?)$/, '$1');
  if (src === path) return [];
  const withAlt = (p) => [p, p.replace(/\.tsx?$/, (m) => (m === '.ts' ? '.tsx' : '.ts'))];
  const suite = src.replace(/\.[a-z][a-z0-9-]*(\.[cm]?[jt]sx?)$/, '$1');
  return [...withAlt(src), ...(suite !== src ? withAlt(suite) : [])];
}

export function sourceFor(path, exists = existsSync) {
  return sourcesOf(path).some((p) => exists(p));
}

function deletedSource(path, { atHead = existsSync, atBase = () => false, renamed = new Map() } = {}) {
  const names = sourcesOf(path);
  if (names.some((p) => atHead(p) || (renamed.has(p) && atHead(renamed.get(p))))) return { sourceExists: true, sourceDeleted: false };
  return { sourceExists: false, sourceDeleted: names.some((p) => atBase(p)) };
}

function collect(base) {
  const mergeBase = git(['merge-base', base, 'HEAD']).trim();
  const renamed = new Map(
    git(['-c', 'core.quotePath=false', 'diff', '--name-status', '-M', '--diff-filter=R', `${base}...HEAD`])
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t'))
      .map(([, from, to]) => [from, to]),
  );
  const atBase = (p) => {
    try {
      execFileSync('git', ['cat-file', '-e', `${mergeBase}:${p}`], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  const names = git(['diff', '--name-status', '--no-renames', `${base}...HEAD`])
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'))
    .filter(([, p]) => TEST_FILE.test(p) || PW_CONFIG.test(p));
  return names.map(([status, path]) => {
    let removed = [];
    let added = [];
    if (status !== 'D') {
      for (const l of git(['diff', '-U0', '--no-renames', `${base}...HEAD`, '--', path]).split('\n')) {
        if (l.startsWith('+++') || l.startsWith('---')) continue;
        if (l.startsWith('+')) added.push(l.slice(1));
        else if (l.startsWith('-')) removed.push(l.slice(1));
      }
    }
    const text = status === 'D' ? '' : git(['show', `HEAD:${path}`]);
    const source = status === 'D' ? deletedSource(path, { atBase, renamed }) : { sourceExists: true, sourceDeleted: false };
    return { path, status: status[0], removed, added, text, ...source };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const base = process.env.GUARD_BASE || 'origin/main';
  const body = process.env.PR_BODY || '';
  const changes = collect(base);
  for (const d of assertionDeltas(changes))
    console.log(
      `  assertions ${d.path}: ${d.removed} removed, ${d.added} added (net ${d.added - d.removed >= 0 ? '+' : ''}${d.added - d.removed})`,
    );
  const judgeRuns = judgeRunsFor({
    baseRef: process.env.GITHUB_BASE_REF,
    headRepo: process.env.PR_HEAD_REPO,
    repo: process.env.GITHUB_REPOSITORY,
  });
  if (judgeRuns) console.log("journey step files (J-*.pw.mjs) changed here are the test judge's (its verdict is required by the seal)");
  const reverted = autoRevertOf(process.env, base, git);
  if (reverted)
    console.log(
      `main-bisect's automatic revert of ${reverted.slice(0, 10)}: its diff undoes exactly that commit, which main holds, so checks 1-5 don't judge it (its tests return to main's from before it)`,
    );
  const found = reverted ? [] : judge(changes, { judgeRuns });
  const problems = found;
  const loosened = reverted
    ? []
    : [...new Set([...changes.filter((c) => c.status === 'D' && TEST_FILE.test(c.path)).map((c) => c.path), ...found.map((p) => p.path)])];
  let green = [];
  if (loosened.length && process.env.PR_HEAD_REF && process.env.GITHUB_REPOSITORY) {
    try {
      const failures = await earlierFailures(
        {
          repo: process.env.GITHUB_REPOSITORY,
          headRepo: process.env.PR_HEAD_REPO || process.env.GITHUB_REPOSITORY,
          branch: process.env.PR_HEAD_REF,
          headSha: process.env.PR_HEAD_SHA,
        },
        restReader(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || ''),
      );
      green = gotGreen(loosened, failures);
      console.log(
        `earlier heads read: ${new Set(failures.map((f) => f.sha)).size} with a failed Tests job; ${green.length} deleted or loosened test(s) failed there`,
      );
    } catch (e) {
      green = [
        {
          path: loosened[0],
          why: `could not read this pull request's earlier heads to check a deleted or loosened test did not fail there: ${e.message}`,
        },
      ];
    }
  }
  const cut = found.filter((p) => /^test file deleted while|fewer assertion/.test(p.why)).map((p) => p.path);
  const withCode = reverted ? [] : changes.filter((c) => c.status === 'D' && TEST_FILE.test(c.path) && c.sourceDeleted);
  for (const c of withCode) console.log(`  deleted with the code it tests (its source of the same name is gone here): ${c.path}`);
  const show = (ref) => {
    try {
      return execFileSync('git', ['show', `${ref}:${CATCHES}`], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      return null;
    }
  };
  const renames = cut.length
    ? renamesOf(
        git([
          '-c',
          'core.quotePath=false',
          'log',
          '--reverse',
          '-M',
          '--diff-filter=R',
          '--name-status',
          '--format=',
          '--since=120.days.ago',
          'HEAD',
        ]),
      )
    : [];
  const texts = (path) => {
    const read = (ref, at = path) => {
      try {
        return ref
          ? execFileSync('git', ['show', `${ref}:${at}`], {
              encoding: 'utf8',
              maxBuffer: 64 * 1024 * 1024,
              stdio: ['ignore', 'pipe', 'ignore'],
            })
          : readFileSync(path, 'utf8');
      } catch {
        return null;
      }
    };
    const earlier = new Map(renames.map(([from, to]) => [to, from]));
    let before = read(base);
    for (let p = earlier.get(path), i = 0; before === null && p && i < renames.length; p = earlier.get(p), i++) before = read(base, p);
    return { head: read(null), base: before };
  };
  let proven = new Set();
  if (cut.length && process.env.GITHUB_REPOSITORY) {
    let listed = {};
    let held = {};
    try {
      const l = JSON.parse(show('HEAD') ?? '{}');
      listed = forward(l.cases ?? {}, renames);
      held = forward(l.catches ?? {}, renames);
    } catch {}
    const bugs = [...new Set(cut.flatMap((p) => (listed[p] ? listed[p].flatMap(bugsOf) : [catchBug(held[p])].filter(Boolean))))];
    if (bugs.length) {
      try {
        proven = await provenByProperty(
          bugs,
          process.env.GITHUB_REPOSITORY,
          restReader(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').api,
        );
      } catch (e) {
        console.log(`check 8: the found-code replays were not read (${e.message}), so every listed case stays`);
      }
      console.log(`check 8: ${proven.size} of ${bugs.length} bug(s) named by cut catching cases shown caught by a property test`);
    }
  }
  const caught = stillCatching(
    [...new Set(cut)],
    cut.length ? show('HEAD') : null,
    cut.length ? show(base) : null,
    Date.now(),
    renames,
    texts,
    (() => {
      const dirs = cut.length ? moneyCodeDirs(manifestsAt(process.cwd())) : new Set();
      return (path) => isMoneyTest(path, dirs);
    })(),
    proven,
    { migrationStories: declaredMigrationStories(body) },
  );
  if (cut.length) console.log(`90-day list: ${cut.length} test file(s) cut by the d76 route, ${caught.length} of them still catching`);
  green = [...green, ...caught];
  const esc = (t) => String(t).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  // External: One annotation per finding (GitHub keeps 10 per step), so `tooling/ci/why-red.mjs` names them without the job log.
  const annotate = (list) => {
    if (!process.env.GITHUB_ACTIONS) return;
    for (const p of list.slice(0, 10))
      console.log(
        `::error file=${esc(p.path).replace(/:/g, '%3A').replace(/,/g, '%2C')},title=${titleFor(p.why, 'Test-diff guard')}::${esc(p.why)}`,
      );
  };
  const declared = DECLARED.test(body);
  // External: GitHub keeps 10 annotations per step: the test findings the Test-change line does not cover come first.
  annotate([...green, ...(declared ? [] : problems)]);
  let failed = false;
  if (green.length > 0) {
    console.error(
      `\n✖ test-diff-guard FAILED — ${green.length} test(s) removed or loosened after failing, or still catching under the 90-day rule (no line clears this)\n`,
    );
    for (const p of green) console.error(`  ${p.path}\n    → ${p.why}\n`);
    failed = true;
  }
  if (problems.length === 0) {
    if (!failed)
      console.log(
        withCode.length
          ? `✓ test-diff-guard clean — ${withCode.length} test file(s) deleted only with the code they test; no other test was deleted, skipped or weakened`
          : '✓ test-diff-guard clean — no test was deleted, skipped or weakened',
      );
    process.exit(failed ? 1 : 0);
  }
  const head = declared
    ? '⚠ test-diff-guard — declared test change (Test-change: line present); reviewer must check it'
    : '✖ test-diff-guard FAILED';
  console.error(`\n${head} — ${problems.length} finding(s)\n`);
  for (const p of problems) console.error(`  ${p.path}\n    → ${p.why}\n`);
  if (!declared) {
    console.error(`  ${UNDECLARED_HINT}`);
    failed = true;
  }
  process.exit(failed ? 1 : 0);
}
