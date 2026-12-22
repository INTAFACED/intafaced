#!/usr/bin/env node
import { runJobs } from './run-jobs.mjs';
import { autoRevertOf } from './exact-revert.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { judgeRunsFor, leftToJudge } from './judged-paths.mjs';
import { githubFetch } from './github-fetch.mjs';
import { budgetLine, isBudgetResponse, titleFor } from './api-budget.mjs';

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
  const withCode = reverted ? [] : changes.filter((c) => c.status === 'D' && TEST_FILE.test(c.path) && c.sourceDeleted);
  for (const c of withCode) console.log(`  deleted with the code it tests (its source of the same name is gone here): ${c.path}`);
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
    console.error(`\n✖ test-diff-guard FAILED — ${green.length} test(s) removed or loosened after failing (no line clears this)\n`);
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
