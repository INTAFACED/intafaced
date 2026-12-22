#!/usr/bin/env node
// Says why a pull request can't merge yet: what the merge seal answered, and for each red check the lines that name the
// fault. `why-red.mjs <pull request or commit> [-R owner/name]`
import { execFileSync } from 'node:child_process';
import { isEntry } from '../scripts/is-entry.mjs';
import { ghJson, makeGh } from '../scripts/gate-gh.mjs';
import { downloadReport } from './journey-verdict.mjs';

const SEAL = 'CI merge seal';
const JOURNEYS = 'Real-app journeys';
const DEFAULT_REPO = 'INTAFACED/intafaced';
const WIDTH = 240;
const GREEN = new Set(['success', 'neutral', 'skipped']);
const MAX_LINES = 10;
const ESC = String.fromCharCode(27);
const plain = (text) =>
  String(text ?? '')
    .split(ESC)
    .map((part, i) => (i ? part.replace(/^\[[0-9;]*m/, '') : part))
    .join('');
const runOf = (check) => /\/actions\/runs\/(\d+)/.exec(check.details_url ?? '')?.[1] ?? null;

export function newestPerName(checks) {
  const out = new Map();
  for (const c of [...checks].sort((a, b) => a.id - b.id)) out.set(c.name, c);
  return [...out.values()];
}

const FAULT = /^(FAIL\b|not ok\b|[✗✖✘×]|[1-9]\d* failed\b|[\w.]*(Error|Exception)\b|error(\[[\w-]+\])?:|thread '.*' panicked)/;

// The lines of a job's log that name the fault, and its last three before the step that ended red.
export function logLines(log) {
  const lines = plain(log)
    .split('\n')
    .map((l) => l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').trim());
  const end = lines.findIndex((l) => l.startsWith('##[error]'));
  if (end < 0) return [];
  const start = lines.slice(0, end).findLastIndex((l) => l.startsWith('##[endgroup]'));
  const said = [...new Set(lines.slice(start + 1, end).filter(Boolean))];
  const tail = said.slice(-3);
  return [...said.filter((l) => FAULT.test(l) && !tail.includes(l)).slice(0, MAX_LINES - tail.length), ...tail].map((l) =>
    l.slice(0, WIDTH),
  );
}

// Each test that failed on every try: its step, where it stopped and what the browser said.
export function journeyFailures(report) {
  const out = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? [])
      for (const t of spec.tests ?? []) {
        if (t.status !== 'unexpected') continue;
        const errors = t.results?.at(-1)?.errors ?? [];
        const at = errors.find((e) => e.location) ?? errors[0];
        const said = plain(at?.message)
          .split('\n')
          .filter((l, i) => i === 0 || /^(Expected|Received|Locator)[\w ]*:/.test(l))
          .join('; ');
        const file = String(at?.location?.file ?? spec.file ?? '').replace(/^.*?\/(?=(apps|packages|tooling)\/)/, '');
        out.push(`${spec.title}`.slice(0, WIDTH), `  ${file}:${at?.location?.line ?? '?'}: ${said}`.slice(0, WIDTH));
      }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report?.suites ?? []) walk(suite);
  return out;
}

export function summarize({ sha, checks, lines = {} }) {
  const newest = newestPerName(checks);
  const seal = newest.find((c) => c.name === SEAL);
  const others = newest.filter((c) => c !== seal);
  const running = others.filter((c) => c.status !== 'completed');
  const red = others.filter((c) => c.status === 'completed' && !GREEN.has(c.conclusion));
  return [
    `${sha.slice(0, 12)}: ${others.length} checks, ${running.length} running, ${red.length} red`,
    ...red.flatMap((c) => [`RED      ${c.name} (${c.conclusion})`, ...(lines[c.id] ?? []).map((l) => `         ${l}`)]),
    ...running.map((c) => `RUNNING  ${c.name}`),
    seal ? `SEAL     ${seal.output?.title ?? seal.conclusion ?? seal.status}` : 'SEAL     it has not answered yet',
    ...String(seal?.output?.summary ?? '')
      .split('\n')
      .filter(Boolean)
      .map((l) => `         ${l}`),
  ];
}

function collect(gh, repo, ref) {
  const sha = /^[0-9a-f]{40}$/.test(ref) ? ref : ghJson(gh, ['api', `repos/${repo}/pulls/${ref}`]).head.sha;
  const checks = [];
  for (let page = 1; ; page++) {
    const { check_runs } = ghJson(gh, ['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`]);
    checks.push(...check_runs);
    if (check_runs.length < 100) break;
  }
  const lines = {};
  for (const c of newestPerName(checks).filter((c) => c.name !== SEAL && c.status === 'completed' && !GREEN.has(c.conclusion))) {
    if (c.name === JOURNEYS && runOf(c)) lines[c.id] = journeyFailures(downloadReport(repo, runOf(c), 'report.json', true));
    if (lines[c.id]?.length) continue;
    const path = `repos/${repo}/actions/jobs/${c.id}/logs`;
    // An older gh doesn't know the flag, and a newer one holds back a log with colour codes in it without it.
    let log = gh(['api', path, '--allow-escape-sequences'], { allowFail: true });
    if (log.status !== 0 && /unknown flag/.test(log.stderr)) log = gh(['api', path], { allowFail: true });
    const notes = ghJson(gh, ['api', `repos/${repo}/check-runs/${c.id}/annotations?per_page=50`])
      .filter((a) => a.annotation_level === 'failure' && !a.message.startsWith('Process completed with exit code'))
      .map((a) =>
        `${a.path && a.path !== '.github' ? `${a.path}:${a.start_line} ` : ''}${plain(a.message).replace(/\s+/g, ' ')}`.slice(0, WIDTH),
      );
    lines[c.id] = [
      ...new Set([...notes.slice(0, MAX_LINES), ...(log.status === 0 ? logLines(log.stdout) : ['its log could not be read'])]),
    ];
  }
  return { sha, checks, lines };
}

function originRepo() {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\s*$/.exec(url)?.[1] ?? null;
  } catch {
    return null;
  }
}

if (isEntry(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.findIndex((a) => a === '--repo' || a === '-R');
  const repo = (at >= 0 ? args.splice(at, 2)[1] : originRepo()) ?? DEFAULT_REPO;
  const [ref] = args;
  if (!/^(\d+|[0-9a-f]{40})$/.test(ref ?? '') || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.error('usage: why-red.mjs <pull request number | 40-character commit> [-R owner/name]');
    process.exit(2);
  }
  console.log(summarize(collect(makeGh(), repo, ref)).join('\n'));
}
