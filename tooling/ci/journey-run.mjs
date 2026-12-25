#!/usr/bin/env node
// A run title can tell us what was requested. Only the jobs and report can say what actually ran.
import { execFileSync } from 'node:child_process';
import { JOURNEY_DIR, launchFiles, targetFiles } from '../scripts/journey-shards.mjs';
import { isMainRun, JOURNEYS_FILE, JOURNEYS_PATH } from './journey-verdict.mjs';

const repo = 'INTAFACED/intafaced';
const url = `https://github.com/${repo}`;
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const api = (path) => JSON.parse(run('gh', 'api', '--hostname', 'github.com', `repos/${repo}${path}`));

function remoteHead(branch) {
  // Resolve locally against public names. Never send a private branch name to look it up.
  const refs = run('git', 'ls-remote', '--refs', '--heads', '--tags', `${url}.git`).split('\n');
  const head = refs.find((line) => line.endsWith(`\trefs/heads/${branch}`))?.split('\t')[0];
  if (!/^[0-9a-f]{40}$/.test(head) || refs.some((line) => line.endsWith(`\trefs/tags/${branch}`))) {
    throw new Error('Need a pushed branch with no tag of the same name.');
  }
  return head;
}

function main(args) {
  const dry = args[0] === '--dry-run';
  const [branch, ...names] = args.slice(dry ? 1 : 0);
  if (!branch || branch.startsWith('-') || branch.startsWith('refs/') || branch === 'main' || !names.length) {
    throw new Error('Usage: node tooling/ci/journey-run.mjs [--dry-run] <pushed branch other than main> <walk> [walk ...]');
  }
  const info = api('');
  if (info.full_name !== repo || info.visibility !== 'public' || info.fork) throw new Error(`Expected public ${repo}.`);
  const sha = remoteHead(branch);
  // Read the tree of that commit, even if the current checkout is on a different branch or has untracked files.
  const files = run('git', '--no-replace-objects', 'ls-tree', '--name-only', `${sha}:${JOURNEY_DIR}`)
    .split('\n')
    .filter((f) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.pw\.mjs$/.test(f));
  const wanted = targetFiles(names.join(' '), files);
  const listed = JSON.parse(run('git', '--no-replace-objects', 'show', `${sha}:${JOURNEYS_PATH}`));
  const full = launchFiles(files, new Set(listed.map((j) => j.id)));
  const missing = new Set(wanted);
  console.log(`${repo} ${branch} @ ${sha} — ${wanted.join(' ')}`);
  console.log('Check each file in the shard reports and the final Verdict on this SHA. This command only finds or requests runs.');

  const { workflow_runs: runs, total_count: count } = api(`/actions/workflows/${JOURNEYS_FILE}/runs?head_sha=${sha}&per_page=100`);
  if (!Array.isArray(runs) || runs.length !== count || new Set(runs.map((r) => r.id)).size !== count) {
    throw new Error('Incomplete run list. Inspect GitHub before dispatching.');
  }
  for (const r of runs) {
    if (
      r.repository?.full_name !== repo ||
      r.head_sha !== sha ||
      r.path !== `.github/workflows/${JOURNEYS_FILE}` ||
      !Number.isSafeInteger(r.id)
    ) {
      throw new Error('Unexpected repository, workflow or commit in run list.');
    }
    const link = `${url}/actions/runs/${r.id}`;
    if (!r.head_repository?.full_name || !r.head_branch || !r.event) throw new Error(`Unclear source. Inspect ${link}`);
    if (r.head_repository.full_name !== repo) continue;
    let scope = full;
    if (!isMainRun(r, repo)) {
      if (r.event !== 'workflow_dispatch') continue;
      const target = /^Real-app journeys by hand, ([A-Za-z0-9._, -]+)$/.exec(r.display_title)?.[1];
      if (target !== 'full') {
        try {
          scope = targetFiles(target, files);
        } catch {
          throw new Error(`Unclear manual scope. Inspect ${link}`);
        }
      }
    }
    const overlap = wanted.filter((file) => scope.includes(file));
    if (!overlap.length) continue;
    for (const file of overlap) missing.delete(file);
    console.log(`${link} — ${scope === full ? 'full' : 'targeted'} request includes ${overlap.join(' ')} (run ${r.status})`);
    if (r.run_attempt !== 1 || (r.status === 'completed' && r.conclusion !== 'success')) {
      console.error(`Inspect this run (${r.conclusion ?? 'unresolved'}) and any earlier attempts. No automatic retry.`);
      process.exitCode = 1;
    }
  }
  if (remoteHead(branch) !== sha) throw new Error('The branch moved during lookup. Check the new commit.');
  if (!missing.size) return console.log('No new request.');
  const journeys = [...missing].join(' ');
  if (dry) return console.log(`Would request only ${journeys}`);
  console.log(`Requesting only ${journeys}. Confirm the run SHA at ${url}/actions/workflows/${JOURNEYS_FILE}`);
  console.log(run('gh', 'workflow', 'run', JOURNEYS_FILE, '--repo', `github.com/${repo}`, '--ref', branch, '-f', `journeys=${journeys}`));
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
