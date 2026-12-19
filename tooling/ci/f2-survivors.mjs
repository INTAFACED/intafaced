#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { reportBudget, runGh } from './api-budget.mjs';
import { NUMBERS } from './ceilings.mjs';
import { consoleNeeded } from '../scripts/journey-local.mjs';

const NAME = 'F2 survivors';
const DIR = 'apps/customer/tests/real-app/';
const PLANTS = 'tooling/ci/f2-plants.json';
const WAIT_MIN = 90;
const POLL_MS = 5e3;

export function steps(src, file) {
  const J = /^const J = '([^']+)'/m.exec(src)?.[1] ?? /^(J-[a-z][a-z-]*?-\d+)/.exec(file)?.[1];
  const lines = src.split('\n');
  const heads = [];
  lines.forEach((l, i) => {
    const m = /^test(?:\.\w+)*\(\s*[`'"](?:\$\{J\}|(J-[a-z0-9-]+-\d+)) #(\d+)(?!\d)/.exec(l);
    if (m) heads.push({ i, step: `${m[1] ?? J}#${m[2]}` });
  });
  const out = {};
  heads.forEach((h, k) => {
    out[h.step] = (out[h.step] ?? '') + lines.slice(h.i, heads[k + 1]?.i ?? lines.length).join('\n');
  });
  return out;
}

export function changedSteps(before, after, plants) {
  const out = new Map();
  for (const [file, b] of Object.entries(after)) {
    const a = before[file];
    if (a == null || b == null) continue;
    const sa = steps(a, file);
    const sb = steps(b, file);
    for (const [s, t] of Object.entries(sa)) if (plants[s] && s in sb && sb[s] !== t) out.set(s, plants[s]);
  }
  return out;
}

export const isSerialSpec = (src) => /mode:\s*['"]serial['"]|test\.describe\.serial\b/.test(src ?? '');

const STEP_ADMIN_RE = /\b(?:admin|assertAdminUp|team-tls|scoped-session|JOURNEY_ADMIN_URL)\b|\.console\(/i;
const LOCAL_DEP_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.\/[A-Za-z0-9_.-]+\.mjs)['"]/g;

export function stepUsesAdmin(src, step, file) {
  if (!src) return true;
  const bodies = steps(src, file);
  const body = bodies[step];
  if (!body) return true;
  const lines = src.split('\n');
  const firstTest = lines.findIndex((l) => /^test(?:\.\w+)*\(\s*[`'"]/.test(l));
  const preamble = lines
    .slice(0, firstTest === -1 ? lines.length : firstTest)
    .filter((l) => !/^\s*import\b/.test(l))
    .join('\n');
  if (STEP_ADMIN_RE.test(preamble) || STEP_ADMIN_RE.test(body)) return true;
  const deps = [...src.matchAll(LOCAL_DEP_RE)]
    .map((m) => m[1].slice(2))
    .filter((d) => d !== 'admin.mjs' && d !== 'stack.mjs' && d !== 'journey.mjs');
  return deps.length > 0 && consoleNeeded(deps);
}

export function replayTrailers({ step, serial, admin }) {
  return `\n\nF2-Step: ${step}\nF2-Step-Serial: ${serial ? 'yes' : 'no'}\nF2-Step-Admin: ${admin ? 'yes' : 'no'}`;
}

export function verdict(step, report) {
  if (!report) return { state: 'unread', why: 'the run sent no report' };
  const [j, n] = step.split('#');
  const own = new RegExp(`^${j} #${n}(?:\\.[a-z])?(?!\\w)`);
  const tests = [];
  const walk = (s, file) => {
    for (const sp of s.specs ?? []) for (const t of sp.tests ?? []) tests.push({ file, title: sp.title, status: t.status });
    for (const c of s.suites ?? []) walk(c, file);
  };
  for (const s of report.suites ?? []) walk(s, s.file ?? s.title);
  const mine = tests.filter((t) => own.test(t.title));
  if (!mine.length) return { state: 'unread', why: "the step's test is not in the report" };
  if (mine.some((t) => t.status === 'unexpected')) return { state: 'caught' };
  const first = tests.indexOf(mine[0]);
  if (tests.slice(0, first).some((t) => t.status === 'unexpected' && t.file === mine[0].file))
    return { state: 'unread', why: 'an earlier step of its file failed first' };
  if (mine.every((t) => ['expected', 'skipped'].includes(t.status))) return { state: 'survived' };
  return { state: 'unread', why: `the step's test ended ${mine.map((t) => t.status).join(', ')}` };
}

const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const git = (...a) => run('git', a);
const gh = (...a) => runGh(a);
const show = (ref, f) => {
  try {
    return git('show', `${ref}:${f}`);
  } catch {
    return null;
  }
};
const auth = () => [
  '-c',
  `http.extraheader=AUTHORIZATION: basic ${Buffer.from(`x-access-token:${process.env.GH_TOKEN}`).toString('base64')}`,
];
const prefix = (pr, head) => `f2/judge-${pr}-${head ? `${head.slice(0, 8)}-` : ''}`;
const branch = (pr, head, step, at) => `${prefix(pr, head)}${step.replace('#', '-')}-${at}`;

function plantOn(ref, sha, meta = null) {
  try {
    const tree = git('merge-tree', '--write-tree', `--merge-base=${sha}^`, ref, sha).split('\n')[0].trim();
    const trailers = meta ? replayTrailers(meta) : '';
    return git(
      'commit-tree',
      tree,
      '-p',
      ref,
      '-m',
      `F2 survivors replay of plant ${sha.slice(0, 10)} (project-state#4696): never a pull request${trailers}`,
    ).trim();
  } catch {
    return null;
  }
}

function journeyFiles(ref, step) {
  const j = step.split('#')[0];
  return git('ls-tree', '--name-only', ref, DIR)
    .split('\n')
    .map((p) => p.slice(DIR.length))
    .filter((f) => f.endsWith('.pw.mjs') && (f === `${j}.pw.mjs` || (f.startsWith(`${j}-`) && !/^\d/.test(f.slice(j.length + 1)))))
    .filter((f) => step in steps(show(ref, DIR + f) ?? '', f));
}

function dispatchAll(repo, items) {
  if (!items.length) return [];
  git(...auth(), 'push', '-q', '--no-verify', 'origin', ...items.map((x) => `${x.sha}:refs/heads/${x.name}`));
  return items.map((x) => {
    gh('workflow', 'run', 'real-app-journeys.yml', '-R', repo, '--ref', x.name, '-f', `journeys=${x.files.join(' ')}`);
    return { name: x.name, sha: x.sha, files: x.files, since: Date.now() };
  });
}

async function finish(repo, runs) {
  const end = Date.now() + WAIT_MIN * 60e3;
  for (;;) {
    for (const r of runs.filter((x) => !x.done)) {
      if (!r.id) {
        const found = JSON.parse(
          gh(
            'api',
            `repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=${encodeURIComponent(r.name)}&event=workflow_dispatch&per_page=5`,
          ),
        ).workflow_runs.find((x) => x.head_sha === r.sha);
        if (!found) continue;
        r.id = found.id;
      }
      const it = JSON.parse(gh('api', `repos/${repo}/actions/runs/${r.id}`));
      if (it.status !== 'completed') continue;
      const dir = mkdtempSync(join(tmpdir(), 'f2-'));
      try {
        gh('run', 'download', String(r.id), '-R', repo, '-n', 'real-app-journeys', '-D', dir);
        r.report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
      } catch {
        r.report = null;
      }
      rmSync(dir, { recursive: true, force: true });
      r.done = true;
    }
    if (runs.every((r) => r.done) || Date.now() > end) return;
    await new Promise((ok) => setTimeout(ok, POLL_MS));
  }
}

function clean(pr, head, when = 'replay') {
  const list = () =>
    git(...auth(), 'ls-remote', 'origin', `refs/heads/${prefix(pr, head)}*`)
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t')[1]);
  const refs = list();
  if (refs.length) {
    try {
      git(...auth(), 'push', '-q', '--no-verify', 'origin', ...refs.map((r) => `:${r}`));
    } catch {
      for (const r of list()) {
        try {
          git(...auth(), 'push', '-q', '--no-verify', 'origin', `:${r}`);
        } catch (e) {
          if (!/unable to resolve reference|remote ref does not exist/i.test(String(e?.stderr ?? e?.message ?? ''))) throw e;
        }
      }
    }
  }
  console.log(`deleted ${refs.length} ${when} branch(es)`);
}

async function main(argv) {
  const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
  const pr = opt('--pr');
  const head = opt('--head');
  if (argv.includes('--clean')) return clean(pr, head);
  const repo = process.env.GITHUB_REPOSITORY;
  const c = JSON.parse(readFileSync(opt('--ceilings'), 'utf8')).numbers?.[NAME];
  if (!c) return void console.log(`${opt('--ceilings')} holds no ${NAME} ceiling yet: nothing to judge by`);
  const plants = JSON.parse(readFileSync(PLANTS, 'utf8')).plants;
  git('fetch', '--no-tags', '-q', 'origin', head, opt('--base'));
  const base = git('merge-base', opt('--base'), head).trim();
  const files = git('diff', '--name-only', base, head, '--', `${DIR}*.pw.mjs`).split('\n').filter(Boolean);
  const read = (ref) => Object.fromEntries(files.map((f) => [f.slice(DIR.length), show(ref, f)]));
  const changed = changedSteps(read(base), read(head), plants);
  if (!changed.size) return void console.log(`${NAME}: 0 of ceiling ${c.max} (no planted step's test changed)`);
  git('fetch', '--no-tags', '-q', 'origin', ...new Set(changed.values()));
  clean(pr, head, 'leftover replay');
  const replays = [];
  const headQueue = [];
  const replayMeta = (ref, step, where) => {
    const srcs = where.map((f) => [f, show(ref, DIR + f) ?? '']);
    const serial = srcs.some(([, s]) => isSerialSpec(s));
    const admin = serial || srcs.some(([f, s]) => stepUsesAdmin(s, step, f));
    return { step, serial, admin };
  };
  for (const [step, sha] of changed) {
    const where = journeyFiles(head, step);
    const on = where.length ? plantOn(head, sha, replayMeta(head, step, where)) : null;
    if (!on || !where.length)
      console.log(
        `${step}: not replayed (${on ? 'no journey file holds its test' : `plant ${sha.slice(0, 10)} does not apply on this head`})`,
      );
    else {
      const entry = { step, sha, head: null };
      replays.push(entry);
      headQueue.push({ entry, name: branch(pr, head, step, 'head'), sha: on, files: where });
    }
  }
  const headRuns = dispatchAll(repo, headQueue);
  headQueue.forEach((q, idx) => {
    q.entry.head = headRuns[idx];
  });
  await finish(
    repo,
    replays.map((r) => r.head),
  );
  for (const r of replays) Object.assign(r, verdict(r.step, r.head.report));
  const suspects = replays.filter((r) => r.state === 'survived');
  const baseQueue = [];
  for (const r of suspects) {
    const where = journeyFiles(base, r.step);
    const on = where.length ? plantOn(base, r.sha, replayMeta(base, r.step, where)) : null;
    if (on && where.length) baseQueue.push({ entry: r, name: branch(pr, head, r.step, 'base'), sha: on, files: where });
  }
  const baseRuns = dispatchAll(repo, baseQueue);
  baseQueue.forEach((q, idx) => {
    q.entry.base = baseRuns[idx];
  });
  await finish(repo, suspects.map((r) => r.base).filter(Boolean));
  for (const r of suspects) {
    const v = r.base ? verdict(r.step, r.base.report) : { state: 'unread' };
    if (v.state !== 'caught')
      Object.assign(r, {
        state: 'stale',
        why: `main's test does not catch it either (${r.base ? `run ${r.base.id}: ${v.state}` : 'not replayable at the merge base'}): replant it`,
      });
  }
  for (const r of replays)
    console.log(
      `${r.step}: ${r.state} on run ${r.head.id ?? 'never found'}${r.why ? ` (${r.why})` : ''}${r.base?.id ? `; at the merge base: run ${r.base.id}` : ''}`,
    );
  const survived = replays.filter((r) => r.state === 'survived');
  console.log(`${NAME}: ${survived.length} of ceiling ${c.max}`);
  if (survived.length > c.max) {
    console.log(
      `::error title=Ceilings::${NAME}: ${survived.length} is over its ceiling of ${c.max} (+${survived.length - c.max}): ${survived.map((r) => `${r.step}'s plant (git show ${r.sha.slice(0, 10)}) passes this head's test (run ${r.head.id}) and fails main's (run ${r.base.id})`).join('; ')}: ${NUMBERS[NAME].fix}; the ceiling never rises (project-state#4696)`,
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    if (!reportBudget(e)) throw e;
    process.exitCode = 1;
  }
}
