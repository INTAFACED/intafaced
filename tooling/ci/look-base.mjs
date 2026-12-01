#!/usr/bin/env node
// The look gate's base on a pull request (look-pr.yml, `Build (before)`; #12150): the Customer app built at the newest
// commit of main, on its first-parent line from the merge commit's first parent, that builds.
//
// When main itself does not build, the base is not the pull request's fault, and the fix for main (which touches
// apps/customer) must still be judged and merge. So the base walks back main's first-parent line, at most `--tries`
// commits, to the newest one that builds, prints a notice naming it, and the gate compares the head with that: every
// check still runs, against an older main, so a room the head changes is still reached and judged, and what main changed
// since that commit is judged with it (it can hold the pull request, never excuse it). The head's own build is not this script's: a head that does not build still
// fails `Build (after)`. A base named by hand (`--before`, look-pr.yml's dispatch input) is built as named, never walked.
//
// Usage (from a checkout of the merge commit): node look-base.mjs [--before <ref>] [--tries <n>]
// It checks out the base it builds, so look-pr.yml runs a copy from outside the checkout.

import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DEFAULT_TRIES = 8;

/**
 * The base to compare with. `candidates` are main's commits, newest first (the named base alone when one is named);
 * `build(commit)` returns true when the Customer app built there.
 * @returns {{ ok: true, base: string, skipped: string[] } | { ok: false, tried: string[], reason: string }}
 */
export function pickBase({ candidates, build, named = false }) {
  if (!Array.isArray(candidates) || candidates.length === 0) return { ok: false, tried: [], reason: 'no base commit to build' };
  const list = named ? candidates.slice(0, 1) : candidates;
  const tried = [];
  for (const commit of list) {
    tried.push(commit);
    if (build(commit) === true) return { ok: true, base: commit, skipped: tried.slice(0, -1) };
  }
  return {
    ok: false,
    tried,
    reason: named ? `the named base ${list[0]} does not build` : `none of main's last ${tried.length} commits builds the Customer app`,
  };
}

/** What the run prints: a notice when the base is not main's tip, an error when no base built. */
export function report(result) {
  if (!result.ok)
    return { level: 'error', text: `look gate: no base to compare with: ${result.reason} (tried ${result.tried.join(', ')})` };
  if (result.skipped.length === 0) return { level: null, text: `look gate: base ${result.base} builds` };
  return {
    level: 'notice',
    text:
      `look gate: main's tip does not build the Customer app (${result.skipped.join(', ')} failed), so this pull request ` +
      `is compared with ${result.base}, the newest commit of main before them that builds (#12150). The rooms main ` +
      `changed since are drawn at the head too, so they are reached and judged here as well.`,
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

function buildAt(commit) {
  console.log(`::group::build the Customer app at ${commit}`);
  try {
    // Nothing of an earlier attempt survives: no node_modules, no turbo cache, no dist.
    return (
      sh('git', ['checkout', '--force', '--detach', commit]) &&
      sh('git', ['clean', '-ffdxq']) &&
      sh('git', ['log', '-1', '--oneline']) &&
      sh('pnpm', ['install', '--frozen-lockfile']) &&
      sh('pnpm', ['turbo', 'run', 'build', '--filter=@intafaced/customer'])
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
  const tries = Number(at('--tries') ?? DEFAULT_TRIES);
  if (!Number.isInteger(tries) || tries < 1) throw new Error(`--tries must be a whole number of at least 1, not ${at('--tries')}`);
  const named = before !== '';
  const candidates = named
    ? [out('git', ['rev-parse', '--verify', `${before}^{commit}`])]
    : out('git', ['rev-list', '--first-parent', `--max-count=${tries}`, 'HEAD^1'])
        .split('\n')
        .filter(Boolean);
  const result = pickBase({ candidates, build: buildAt, named });
  const { level, text } = report(result);
  console.log(level ? `::${level}::${text}` : text);
  if (process.env.GITHUB_STEP_SUMMARY && level) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  return result.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
