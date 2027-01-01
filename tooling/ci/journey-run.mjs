#!/usr/bin/env node
// A run title can tell us what was requested. Only the jobs and report can say what actually ran.
import { execFileSync } from 'node:child_process';
import { JOURNEY_DIR, launchFiles, targetFiles } from '../scripts/journey-shards.mjs';
import { isEntry } from '../scripts/is-entry.mjs';
import { isMainRun, JOURNEYS_ARTIFACT, JOURNEYS_FILE, JOURNEYS_PATH, testsOf } from './journey-verdict.mjs';
import { runJobsSync } from './run-jobs.mjs';
import { api as read, artifactJson, listArtifacts } from './shard-download.mjs';

const repo = 'INTAFACED/intafaced';
const url = `https://github.com/${repo}`;
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const get = (path) => JSON.parse(run('gh', 'api', '--hostname', 'github.com', path));

function remoteHead(branch) {
  // Resolve locally against public names. Never send a private branch name to look it up.
  const refs = run('git', 'ls-remote', '--refs', '--heads', '--tags', `${url}.git`).split('\n');
  const head = refs.find((line) => line.endsWith(`\trefs/heads/${branch}`))?.split('\t')[0];
  if (!/^[0-9a-f]{40}$/.test(head) || refs.some((line) => line.endsWith(`\trefs/tags/${branch}`))) {
    throw new Error('Need a pushed branch with no tag of the same name.');
  }
  return head;
}

/** The walks of that commit, even if the current checkout is on a different branch or has untracked files. */
function walksAt(sha, names) {
  const files = run('git', '--no-replace-objects', 'ls-tree', '--name-only', `${sha}:${JOURNEY_DIR}`)
    .split('\n')
    .filter((f) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.pw\.mjs$/.test(f));
  const wanted = targetFiles(names.join(' '), files);
  const listed = JSON.parse(run('git', '--no-replace-objects', 'show', `${sha}:${JOURNEYS_PATH}`));
  return { files, wanted, full: launchFiles(files, new Set(listed.map((j) => j.id))) };
}

/** Every run on exactly that commit which set out to run one of the wanted walks. */
export function runsOf({ sha, files, wanted, full }, get) {
  const { workflow_runs: runs, total_count: count } = get(
    `repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?head_sha=${sha}&per_page=100`,
  );
  if (!Array.isArray(runs) || runs.length !== count || new Set(runs.map((r) => r.id)).size !== count) {
    throw new Error('Incomplete run list. Inspect GitHub before dispatching.');
  }
  const out = [];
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
    if (overlap.length) out.push({ r, link, overlap, whole: scope === full });
  }
  return out;
}

const PASSED = 'PASSED';
const FAILED = 'FAILED';
const NONE = 'NO EVIDENCE';
// The walk itself passed, but its run's final Verdict is red for something else. That proves no pass, and contradicts none.
const OWN_ONLY = 'OWN TESTS ONLY';

const testsIn = (report, file) => testsOf(report).filter((t) => t.file === file);
const broke = (t) => t.state === 'failed' || t.state === 'flaky';
const sameTests = (a, b) => {
  const key = (tests) => JSON.stringify(tests.map((t) => [t.title, t.state]).sort());
  return key(a) === key(b);
};

/**
 * What one attempt of a run says about one walk. An artifact doesn't name its attempt, so the final report is the one that
 * was kept while this attempt's Verdict job ran.
 */
function judgeAttempt({ r, link, file, sha, attempt, artifacts, get, json }) {
  const jobs = runJobsSync(`repos/${repo}/actions/runs/${r.id}/attempts/${attempt}/jobs`, get) ?? [];
  const finals = jobs.filter((j) => j.name === 'Real-app journeys');
  const [job] = finals;
  const links = [job?.html_url && `Verdict: ${job.html_url}`].filter(Boolean);
  const say = (state, why, tests = []) => ({ state, why, links, tests });
  if (finals.length !== 1 || job.head_sha !== sha || job.status !== 'completed') return say(NONE, 'it has no finished Verdict job');

  const until = Date.parse(job.completed_at);
  const kept = artifacts.filter((a) => a.workflow_run?.head_sha === sha && Date.parse(a.created_at) <= until);
  const reports = kept.filter((a) => a.name === JOURNEYS_ARTIFACT && Date.parse(a.created_at) >= Date.parse(job.started_at));
  if (reports.length !== 1) return say(NONE, `it kept ${reports.length} final reports`);
  if (reports[0].expired) return say(NONE, 'its final report has expired');
  links.push(`Final report: ${link}/artifacts/${reports[0].id}`);
  const final = json(repo, reports[0], 'failed.json');
  const merged = json(repo, reports[0], 'report.json');
  if (!Array.isArray(final?.failed) || !Array.isArray(final.missing) || !Array.isArray(final.shards) || !merged)
    return say(NONE, 'its final report is not whole');

  const judged = testsIn(merged, file);
  const named = final.failed.filter((f) => f.file === file && broke(f));
  if (judged.some(broke) || named.length) return say(FAILED, named[0]?.why || 'a test failed or needed a second try', judged);

  const planned = final.shards.flatMap((files, i) => (files.split(' ').includes(file) ? [i + 1] : []));
  if (planned.length !== 1 || final.missing.includes(file)) return say(NONE, 'the walk did not run');
  const name = `real-app-journeys-shard-${planned[0]}`;
  const shards = kept
    .filter((a) => a.name === name || a.name === `${name}-retry`)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  if (!shards.length) return say(NONE, `shard ${planned[0]} kept no report`);
  if (shards.some((a) => a.expired)) return say(NONE, `the report of shard ${planned[0]} has expired`);
  links.push(...shards.map((a) => `Shard ${planned[0]}: ${link}/artifacts/${a.id}`));
  const sent = shards.map((a) => json(repo, a, 'report.json'));
  const own = sent.map((report) => testsIn(report, file));
  const bad = own.find((tests) => tests.some(broke));
  if (bad) return say(FAILED, 'a test failed or needed a second try', bad);
  const [tests] = own;
  if (sent.some((report) => report?.config?.metadata?.gitCommit?.hash !== sha))
    return say(NONE, 'a shard report does not say that it ran on this commit');
  if (!tests.length) return say(NONE, 'the shard report does not hold this walk');
  if (sent.some((report) => !Array.isArray(report.errors) || report.errors.length)) return say(NONE, 'the shard stopped early', tests);
  if (tests.some((t) => t.state !== 'passed')) return say(NONE, 'a test was skipped', tests);
  if (own.some((other) => !sameTests(tests, other)) || !sameTests(tests, judged))
    return say(NONE, 'its reports contradict each other', tests);

  const verdicts = (job.steps ?? []).filter((s) => s.name === 'Verdict');
  if (verdicts.length !== 1 || verdicts[0].conclusion !== 'success' || job.conclusion !== 'success')
    return say(OWN_ONLY, 'its own tests passed, but the final Verdict of the run is not green', tests);
  return say(PASSED, `${tests.length} of ${tests.length} tests passed, and so did the final Verdict`, tests);
}

/**
 * For each wanted walk, what its runs on exactly this commit prove. One failure in any run or attempt decides, and one that
 * can't be read leaves it open: it may hold a failure.
 */
export function evidenceOf({ sha, files, wanted, full }, { get = read, json = artifactJson } = {}) {
  const found = new Map(wanted.map((file) => [file, []]));
  for (const { r, link, overlap } of runsOf({ sha, files, wanted, full }, get)) {
    const done = r.status === 'completed';
    const artifacts = done ? listArtifacts(repo, r, get) : [];
    for (const file of overlap) {
      if (!done || !Number.isSafeInteger(r.run_attempt) || r.run_attempt < 1) {
        found.get(file).push({ link, state: NONE, why: `the run is ${r.status}`, links: [], tests: [] });
        continue;
      }
      for (let attempt = 1; attempt <= r.run_attempt; attempt++) {
        const said = judgeAttempt({ r, link, file, sha, attempt, artifacts, get, json });
        // The Verdict can be green in a run that ended red for another reason.
        const red = attempt === r.run_attempt && said.state === PASSED && r.conclusion !== 'success';
        const open = red ? { state: OWN_ONLY, why: `its own tests passed, but the run ended as ${r.conclusion}` } : {};
        found.get(file).push({ link: `${link}/attempts/${attempt}`, ...said, ...open });
      }
    }
  }
  return wanted.map((file) => {
    const runs = found.get(file);
    const state = [FAILED, NONE, PASSED].find((s) => runs.some((x) => x.state === s)) ?? NONE;
    return { file, state, runs };
  });
}

function evidence([sha, ...names]) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? '') || !names.length) {
    throw new Error('Usage: node tooling/ci/journey-run.mjs --evidence <full commit id> <walk> [walk ...]');
  }
  try {
    run('git', 'cat-file', '-e', `${sha}^{commit}`);
  } catch {
    throw new Error(`This checkout doesn't have that commit. First: git fetch origin ${sha}`);
  }
  console.log(`${repo} @ ${sha}`);
  for (const { file, state, runs } of evidenceOf({ sha, ...walksAt(sha, names) })) {
    console.log(`\n${state}  ${file}`);
    if (!runs.length) console.log('  No run on this commit set out to run it.');
    for (const x of runs) {
      console.log(`  ${x.link}\n    ${x.state}: ${x.why}`);
      for (const t of x.tests) console.log(`    - ${t.state}: ${t.title}`);
      for (const link of x.links) console.log(`    ${link}`);
    }
    if (state !== PASSED) process.exitCode = 1;
  }
}

function main(args) {
  if (args[0] === '--evidence') return evidence(args.slice(1));
  const dry = args[0] === '--dry-run';
  const [branch, ...names] = args.slice(dry ? 1 : 0);
  if (!branch || branch.startsWith('-') || branch.startsWith('refs/') || branch === 'main' || !names.length) {
    throw new Error(
      'Usage: node tooling/ci/journey-run.mjs [--dry-run] <pushed branch other than main> <walk> [walk ...]\n       node tooling/ci/journey-run.mjs --evidence <full commit id> <walk> [walk ...]',
    );
  }
  const info = get(`repos/${repo}`);
  if (info.full_name !== repo || info.visibility !== 'public' || info.fork) throw new Error(`Expected public ${repo}.`);
  const sha = remoteHead(branch);
  const { files, wanted, full } = walksAt(sha, names);
  const missing = new Set(wanted);
  console.log(`${repo} ${branch} @ ${sha} — ${wanted.join(' ')}`);
  console.log('This only finds or requests runs. What they prove: --evidence with this SHA and the same files.');

  for (const { r, link, overlap, whole } of runsOf({ sha, files, wanted, full }, get)) {
    for (const file of overlap) missing.delete(file);
    console.log(`${link} — ${whole ? 'full' : 'targeted'} request includes ${overlap.join(' ')} (run ${r.status})`);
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

if (isEntry(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.stderr?.trim() || error.message);
    process.exitCode = 1;
  }
}
