#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TAIL_LINES = 2000;
export const MARGIN_MS = 60_000;
export const WINDOW_MAX_LINES = 4000;

export function failedAttempts(report) {
  const out = [];
  const all = [];
  const walk = (suite, path) => {
    for (const spec of suite?.specs ?? []) {
      const title = [...path, spec.title].filter(Boolean).join(' › ');
      for (const t of spec.tests ?? [])
        for (const r of t.results ?? []) {
          const start = Date.parse(r.startTime);
          if (!Number.isFinite(start)) continue;
          all.push({ start, slot: r.parallelIndex });
          if (r.status === 'passed' || r.status === 'skipped') continue;
          const duration = Math.max(0, Number(r.duration) || 0);
          out.push({
            title,
            status: r.status,
            retry: r.retry ?? 0,
            start,
            end: start + duration,
            slot: r.parallelIndex,
            untimed: duration === 0,
          });
        }
    }
    for (const s of suite?.suites ?? []) walk(s, [...path, s.title]);
  };
  for (const s of report?.suites ?? []) walk(s, []);
  const shardStart = Date.parse(report?.stats?.startTime);
  const shardEnd = Number.isFinite(shardStart) ? shardStart + Math.max(0, Number(report?.stats?.duration) || 0) : null;
  return out
    .map(({ slot, untimed, ...a }) => {
      let until = a.end;
      if (untimed) {
        const next = all.filter((x) => x.slot === slot && x.start > a.start).reduce((m, x) => Math.min(m, x.start), Infinity);
        if (Number.isFinite(next)) until = next;
        else if (shardEnd !== null && shardEnd > a.end) until = shardEnd;
      }
      return { ...a, until };
    })
    .sort((a, b) => a.start - b.start);
}

export function windows(attempts, margin = MARGIN_MS) {
  const out = [];
  for (const a of [...attempts].sort((x, y) => x.start - y.start)) {
    const w = { from: a.start - margin, to: Math.max(a.end, a.until ?? a.end) + margin };
    const last = out.at(-1);
    if (last && w.from <= last.to) last.to = Math.max(last.to, w.to);
    else out.push(w);
  }
  return out;
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const JSON_TIME = /"time":(\d{12,14})\b/;
const LEADING = /^\s*\[?(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s*(Z|UTC|[+-]\d{2}:?\d{2})?/;

export function lineTime(line) {
  const text = line.replace(ANSI, '');
  const j = JSON_TIME.exec(text);
  if (j) return Number(j[1]);
  const m = LEADING.exec(text);
  if (!m) return null;
  const zone = !m[3] || m[3] === 'UTC' ? 'Z' : m[3];
  const t = Date.parse(`${m[1]}T${m[2]}${zone}`);
  return Number.isFinite(t) ? t : null;
}

export function selectLines(lines, wins, { tail = TAIL_LINES, max = WINDOW_MAX_LINES } = {}) {
  const tailStart = Math.max(0, lines.length - tail);
  const runs = [];
  if (wins.length) {
    let t = null;
    let run = null;
    for (let i = 0; i < tailStart; i++) {
      t = lineTime(lines[i]) ?? t;
      const w = t === null ? -1 : wins.findIndex((x) => t >= x.from && t <= x.to);
      if (w < 0) {
        run = null;
        continue;
      }
      if (!run || run.window !== w) runs.push((run = { window: w, first: i, lines: [] }));
      run.lines.push(lines[i]);
    }
  }
  for (const r of runs)
    if (r.lines.length > max) {
      const half = Math.floor(max / 2);
      r.omitted = r.lines.length - 2 * half;
      r.lines = [...r.lines.slice(0, half), `… ${r.omitted} lines of this window left out …`, ...r.lines.slice(-half)];
    }
  return { runs, tail: lines.slice(tailStart) };
}

const iso = (ms) => new Date(ms).toISOString();

export function render(report, logsDir, opts = {}) {
  const attempts = report ? failedAttempts(report) : [];
  const wins = windows(attempts, opts.margin);
  const out = [];
  if (attempts.length) {
    out.push(
      `Failed attempts in this shard (each log first prints its lines from ${MARGIN_MS / 1000}s before to ${MARGIN_MS / 1000}s after each):`,
    );
    for (const a of attempts) {
      const hook = a.until > a.end ? ` (timed at 0 ms: a hook ran on until ${iso(a.until)})` : '';
      out.push(`  ${iso(a.start)} → ${iso(a.end)}${hook}  ${a.status}, try ${a.retry + 1}: ${a.title}`);
    }
  }
  let names = [];
  try {
    names = readdirSync(logsDir)
      .filter((n) => n.endsWith('.log'))
      .sort();
  } catch {
    return out;
  }
  for (const name of names) {
    const file = join(logsDir, name);
    try {
      if (!statSync(file).isFile()) continue;
    } catch {
      continue;
    }
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    const { runs, tail } = selectLines(lines, wins, opts);
    out.push(`::group::${file}`);
    for (const r of runs) {
      const w = wins[r.window];
      out.push(`----- line ${r.first + 1}: the window ${iso(w.from)} → ${iso(w.to)} -----`);
      out.push(...r.lines);
    }
    if (runs.length) out.push(`----- the last ${tail.length} lines -----`);
    out.push(...tail);
    out.push('::endgroup::');
  }
  return out;
}

function readReport(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [reportPath, logsDir] = process.argv.slice(2);
  if (!logsDir) {
    console.error('usage: node tooling/ci/stack-log-window.mjs <report.json> <logs dir>');
    process.exit(2);
  }
  const out = render(readReport(reportPath), logsDir);
  if (out.length) process.stdout.write(`${out.join('\n')}\n`);
}
