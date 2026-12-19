#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DEFAULT_DEPTH = 64;

export function pickBase({ candidates, build, named = false }) {
  if (!Array.isArray(candidates) || candidates.length === 0) return { ok: false, tried: [], reason: 'no base commit to build' };
  const list = named ? candidates.slice(0, 1) : candidates;
  const tried = [];
  const failed = [];
  const builds = (i) => {
    tried.push(list[i]);
    const ok = build(list[i]) === true;
    if (!ok) failed.push(list[i]);
    return ok;
  };
  const found = (i) => ({ ok: true, base: list[i], back: i, failed, tried });
  if (builds(0)) return found(0);
  let bad = 0;
  let good = -1;
  for (let i = 1; good < 0 && bad < list.length - 1; i = 2 * i + 1) {
    const at = Math.min(i, list.length - 1);
    if (builds(at)) good = at;
    else bad = at;
  }
  if (good < 0)
    return {
      ok: false,
      tried,
      reason: named
        ? `the named base ${list[0]} does not build`
        : `none of main's last ${list.length} commits that were tried builds the Customer app`,
    };
  while (good - bad > 1) {
    const mid = (bad + good) >> 1;
    if (builds(mid)) good = mid;
    else bad = mid;
  }
  if (tried.at(-1) !== list[good] && !builds(good))
    return { ok: false, tried, reason: `${list[good]} built once and then failed to build again` };
  return found(good);
}

export function report(result) {
  if (!result.ok)
    return { level: 'error', text: `look gate: no base to compare with: ${result.reason} (tried ${result.tried.join(', ')})` };
  if (result.back === 0) return { level: null, text: `look gate: base ${result.base} builds` };
  return {
    level: 'notice',
    text:
      `look gate: main's tip does not build the Customer app (failed: ${result.failed.join(', ')}), so this pull request ` +
      `is compared with ${result.base}, ${result.back} commits back on main, the newest it found that builds (#12150). ` +
      `What main changed since is drawn at the head too, so it is reached and judged here as well.`,
  };
}

function sh(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  return r.status === 0;
}

function out(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

let buildAttempts = 0;

function buildAt(commit) {
  const first = buildAttempts++ === 0;
  console.log(`::group::build the Customer app at ${commit}`);
  try {
    return (
      sh('git', ['checkout', '--force', '--detach', commit]) &&
      (first || sh('git', ['clean', '-ffdxq'])) &&
      sh('git', ['log', '-1', '--oneline']) &&
      sh('pnpm', ['install', '--frozen-lockfile', '--filter', '@intafaced/customer...', '--filter', '.']) &&
      sh('pnpm', ['turbo', 'run', 'build', '--filter=@intafaced/customer^...']) &&
      sh('pnpm', ['--filter', '@intafaced/customer', 'exec', 'vite', 'build'])
    );
  } finally {
    console.log('::endgroup::');
  }
}

function main(argv) {
  const at = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const before = at('--before') || '';
  const depth = Number(at('--depth') ?? DEFAULT_DEPTH);
  if (!Number.isInteger(depth) || depth < 1) throw new Error(`--depth must be a whole number of at least 1, not ${at('--depth')}`);
  const named = before !== '';
  const listCandidates = () =>
    named
      ? [out('git', ['rev-parse', '--verify', `${before}^{commit}`])]
      : out('git', ['rev-list', '--first-parent', `--max-count=${depth}`, 'HEAD^1'])
          .split('\n')
          .filter(Boolean);
  let candidates = listCandidates();
  let result;
  if (!named && candidates.length === 1 && depth > 1) {
    if (buildAt(candidates[0])) {
      result = { ok: true, base: candidates[0], back: 0, failed: [], tried: [candidates[0]] };
    } else {
      console.log(
        `::notice::look gate: base ${candidates[0]} did not build on shallow checkout; fetching ${depth} commits of main history`,
      );
      sh('git', ['fetch', '--no-tags', '--filter=blob:none', `--depth=${depth + 2}`, 'origin', candidates[0]]);
      candidates = listCandidates();
      const firstFailed = candidates[0];
      result = pickBase({
        candidates,
        build: (c) => (c === firstFailed ? false : buildAt(c)),
        named,
      });
    }
  } else {
    result = pickBase({ candidates, build: buildAt, named });
  }
  const { level, text } = report(result);
  console.log(level ? `::${level}::${text}` : text);
  if (process.env.GITHUB_STEP_SUMMARY && level) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  return result.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
