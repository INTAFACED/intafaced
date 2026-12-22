#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubFetch } from './github-fetch.mjs';

export const ISSUE_TITLE = 'Tests a year ahead are red on main';
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DAY = 86_400_000;
const AHEAD_DAYS = 366;

const ESC = String.fromCharCode(27);
const stripColour = (s) =>
  s
    .split(ESC)
    .map((part, i) => (i ? part.replace(/^\[[0-9;]*m/, '') : part))
    .join('');

export function parseFailures(text) {
  const out = [];
  const seen = new Set();
  for (const raw of text.split('\n')) {
    const line = stripColour(raw)
      .replace(/^::error::/, '')
      .trim();
    let f = null;
    const v = /^(?:@intafaced\/)?([\w.-]+):test:\s+FAIL\s+(\S+)(?:\s+(?:>\s*(.*)|\[.*\]))?$/.exec(line);
    if (v) f = { kind: 'vitest', pkg: v[1], file: v[2], test: (v[3] ?? '').trim() };
    const r = /^rust:\s+test\s+(\S+)\s+\.\.\.\s+FAILED$/.exec(line);
    if (r) f = { kind: 'rust', test: r[1] };
    if (!f) continue;
    const key = JSON.stringify(f);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

export function packageDirs(root = ROOT) {
  const dirs = new Map();
  for (const top of ['apps', 'packages', 'services', 'tooling']) {
    const base = join(root, top);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base, { withFileTypes: true })) {
      const pj = join(base, d.name, 'package.json');
      if (!d.isDirectory() || !existsSync(pj)) continue;
      try {
        const name = JSON.parse(readFileSync(pj, 'utf8')).name ?? '';
        dirs.set(name.replace(/^@intafaced\//, ''), join(top, d.name));
      } catch {}
    }
  }
  return dirs;
}

export function locate(f, { root = ROOT, dirs = packageDirs(root), grep = gitGrep } = {}) {
  if (f.kind === 'vitest') {
    const dir = dirs.get(f.pkg);
    const file = dir ? join(dir, f.file) : null;
    return file && existsSync(join(root, file)) ? file : null;
  }
  const name = f.test.split('::').at(-1);
  if (!/^\w+$/.test(name)) return null;
  const hits = grep(`fn ${name}\\b`, root);
  return hits.length === 1 ? hits[0] : (hits.find((h) => f.test.split('::').some((seg) => h.includes(`/${seg}`))) ?? hits[0] ?? null);
}

function gitGrep(pattern, root) {
  try {
    return execFileSync('git', ['grep', '-l', '-E', pattern, '--', 'crates'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function datesAhead(source, now = Date.now()) {
  const found = new Set();
  for (const m of source.matchAll(/(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)/g)) found.add(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  for (const m of source.matchAll(/Date\.UTC\(\s*(20\d\d)\s*,\s*(\d{1,2})(?:\s*,\s*(\d{1,2}))?/g))
    found.add(Date.UTC(+m[1], +m[2], m[3] ? +m[3] : 1));
  const today = Math.floor(now / DAY) * DAY;
  return [...found]
    .filter((t) => Number.isFinite(t) && t > today && t <= today + AHEAD_DAYS * DAY)
    .sort((a, b) => a - b)
    .map((t) => new Date(t).toISOString().slice(0, 10));
}

export function describe(failures, { root = ROOT, now = Date.now(), dirs, grep } = {}) {
  const opts = { root, ...(dirs ? { dirs } : {}), ...(grep ? { grep } : {}) };
  return failures.map((f) => {
    const file = locate(f, opts);
    const dates = file ? datesAhead(readFileSync(join(root, file), 'utf8'), now) : [];
    return { ...f, where: file, dates };
  });
}

export function issueBody({ rows, runUrl, now = Date.now() }) {
  const day = new Date(now).toISOString().slice(0, 10);
  const lines = [
    `The unit and Rust tests ran on main with the clock a year ahead (${day} moved 365 days on, \`tooling/ci/clock-ahead.sh\`) and these failed: ${runUrl}`,
    '',
    'A test here passes today and fails once the date it depends on passes. Fix the test (or the code) so it holds on any date: read the date from the clock it is given, or build it relative to now. Never move the literal date a year on.',
    '',
    '| Test | File | Date it depends on |',
    '| --- | --- | --- |',
  ];
  const cell = (s) => String(s).replaceAll('|', '\\|').replaceAll('\n', ' ');
  for (const r of rows) {
    const name = r.kind === 'vitest' ? `${r.pkg}: ${r.test || r.file}` : `rust: ${r.test}`;
    const date = r.dates.length
      ? r.dates.join(', ')
      : r.where
        ? 'no literal date in the file inside the year: read its fixtures'
        : 'file not found: read the log';
    lines.push(`| ${cell(name)} | ${r.where ? `\`${r.where}\`` : '?'} | ${cell(date)} |`);
  }
  if (!rows.length) lines.push('| the run failed before a test failed: read the log | ? | ? |');
  lines.push(
    '',
    'The next green run of `.github/workflows/year-ahead.yml` closes this issue; dispatch it on main once the fix merges. #14664.',
  );
  return lines.join('\n');
}

export function readFailures(dir) {
  if (!dir || !existsSync(dir)) return '';
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.txt')) out.push(readFileSync(p, 'utf8'));
    }
  };
  walk(dir);
  return out.join('\n');
}

export function makeApi({ token, repo, fetchImpl = githubFetch }) {
  return async (method, path, body) => {
    const res = await fetchImpl(`/repos/${repo}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`GitHub ${method} ${path}: ${res.status} ${text.slice(0, 500)}`);
    return text ? JSON.parse(text) : null;
  };
}

export async function keepIssue({ api, result, body, runUrl }) {
  const open = (await api('GET', `/issues?state=open&labels=bug&per_page=100`)) ?? [];
  const issue = open.find((i) => i.title === ISSUE_TITLE && !i.pull_request);
  if (result === 'success') {
    if (!issue) return { action: 'none' };
    await api('POST', `/issues/${issue.number}/comments`, { body: `Green again: ${runUrl}` });
    await api('PATCH', `/issues/${issue.number}`, { state: 'closed', state_reason: 'completed' });
    return { action: 'closed', number: issue.number };
  }
  if (result !== 'failure') return { action: 'none' };
  if (issue) {
    await api('PATCH', `/issues/${issue.number}`, { body });
    await api('POST', `/issues/${issue.number}/comments`, { body: `Still red: ${runUrl}. The table above is this run's.` });
    return { action: 'updated', number: issue.number };
  }
  const made = await api('POST', '/issues', { title: ISSUE_TITLE, body, labels: ['bug'] });
  return { action: 'opened', number: made?.number };
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = arg('--result') ?? 'failure';
  const dryRun = process.argv.includes('--dry-run');
  const runUrl = process.env.RUN_URL ?? '(no run)';
  const rows = describe(parseFailures(readFailures(arg('--failures'))));
  const body = issueBody({ rows, runUrl });
  for (const r of rows)
    console.log(
      `${r.kind === 'vitest' ? `${r.pkg}: ${r.test || r.file}` : `rust: ${r.test}`} | ${r.where ?? '?'} | ${r.dates.join(', ') || 'no date found'}`,
    );
  if (dryRun) {
    console.log(`--dry-run: on ${result} this run would keep the issue "${ISSUE_TITLE}" with this body:\n${body}`);
  } else {
    const { GH_TOKEN: token, GITHUB_REPOSITORY: repo } = process.env;
    if (!token || !repo) {
      console.error('year-ahead-issue: GH_TOKEN and GITHUB_REPOSITORY are needed (or pass --dry-run)');
      process.exit(2);
    }
    const done = await keepIssue({ api: makeApi({ token, repo }), result, body, runUrl });
    console.log(`year-ahead issue: ${done.action}${done.number ? ` #${done.number}` : ''}`);
  }
}
