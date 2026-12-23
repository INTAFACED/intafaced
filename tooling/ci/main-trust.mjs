#!/usr/bin/env node
// When one of main's runs ends red, tells the pull request that broke it what fails, on that pull request. Nothing takes a
// change back by itself: whoever merged it fixes it or takes it back, and the beta stays on the last version that passed
// everything (Nino, 22 Dec 2026, project-state#5207). project-state's machine/run/lost-watch.py wakes the chat behind it.
//
// Usage: GH_TOKEN=… GITHUB_REPOSITORY=… node tooling/ci/main-trust.mjs <run id> [--print]
import { githubFetch, githubToken } from './github-fetch.mjs';
import { isMainRun, JOURNEYS_ARTIFACT, JOURNEYS_FILE, nameOf } from './journey-verdict.mjs';
import { runJobs } from './run-jobs.mjs';
import { artifactJson, listArtifacts, newestArtifacts } from './shard-download.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

const VERDICTS = new Set(['success', 'failure', 'timed_out']);
const RED = new Set(['failure', 'timed_out']);
const SHOWN = 12;

/**
 * The red runs that can be judged now that `run` has ended, each with the runs before it, the newest first. Main's runs
 * overlap, so a run is judged once the one before it has ended too: `run` itself, and the run after it. `runs`: one
 * workflow's on one branch. A cancelled run has no verdict, so its commits are looked at with the next one's.
 */
export function toJudge(run, runs) {
  const line = runs.filter((r) => r.status !== 'completed' || VERDICTS.has(r.conclusion)).sort((a, b) => a.run_number - b.run_number);
  const at = line.findIndex((r) => r.id === run.id);
  if (at < 0) return [];
  return [line[at], line[at + 1]]
    .filter((r) => r?.status === 'completed' && RED.has(r.conclusion))
    .map((red) => ({ red, before: line.slice(0, line.indexOf(red)).reverse() }))
    .filter(({ before }) => before[0]?.status === 'completed');
}

/** The newest of `before` that says what it failed, and what. One that died before its verdict clears nobody. */
export async function lastThatSays(before, failingIn) {
  for (const run of before) {
    const failed = run.status === 'completed' ? await failingIn(run) : null;
    if (failed) return { run, failed };
  }
  return null;
}

/** What `red` fails and `before` did not. `null`: a run that ended before it could say what it fails. */
export const newlyFailing = (red, before) => {
  if (!red) return [{ what: 'the run ended before it could say what fails' }];
  const known = new Set(before.map((f) => f.what));
  return red.filter((f) => !known.has(f.what));
};

/** The pull requests whose squash commits came in between the two runs. */
export const mergedIn = (commits) =>
  commits.map((c) => Number(/\(#(\d+)\)$/.exec(c.commit.message.split('\n')[0])?.[1])).filter(Number.isInteger);

const quoted = (text) => `\`${String(text).replace(/[`\r\n]+/g, ' ').trim().slice(0, 240)}\``; // prettier-ignore

export const markOf = (run) => `<!-- main-broke: ${run.id} -->`;
export function message({ red, before, failing, pull, others, repo }) {
  const what = red.path.endsWith(JOURNEYS_FILE) ? "main's launch walks" : "main's CI";
  const rows = failing.slice(0, SHOWN).map((f) => `- ${quoted(f.what)}${f.why ? `: ${quoted(f.why)}` : ''}`);
  if (failing.length > SHOWN) rows.push(`- and ${failing.length - SHOWN} more, named in the run`);
  return [
    markOf(red),
    others.length
      ? `**Main fails since this change and ${others.map((n) => `#${n}`).join(' and ')} came in.** Find out first whether it is yours.`
      : '**Main fails since this change came in.** Find out first whether it is yours.',
    '',
    `These fail in [${what} on \`${red.head_sha.slice(0, 9)}\`](${red.html_url}), and did not in [the run before](${before.html_url}):`,
    '',
    ...rows,
    '',
    `If it is yours, nothing takes it back for you. **Fix it in a new pull request now, or take it back:** \`gh pr revert ${pull} -R ${repo}\`. Until main passes again, the beta stays on the last version that passed everything.`,
    '',
    `If it isn't yours (a machine, the network, a test that fails at random), say so here and run it again: \`gh run rerun ${red.id} -R ${repo}\`. A walk about money stays failed on this version however often it runs.`,
  ].join('\n');
}

async function gh(path, body) {
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const res = await githubFetch(path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}`);
  return res.json();
}

async function failingIn(repo, run) {
  if (run.conclusion === 'success') return [];
  if (run.path.endsWith(JOURNEYS_FILE)) {
    const [artifact] = newestArtifacts(listArtifacts(repo, run).filter((a) => a.name === JOURNEYS_ARTIFACT));
    const said = artifact && artifactJson(repo, artifact, 'failed.json');
    const untested = said?.untested ?? [];
    if (!said || said.failed.length + said.missing.length + untested.length === 0) return null;
    return [
      ...said.failed.map((r) => ({ what: nameOf(r), why: r.why })),
      ...said.missing.map((f) => ({ what: `${f} did not run`, why: 'its machine sent no report' })),
      ...untested.map((step) => ({ what: `${step} has no walk`, why: 'it is on the launch list' })),
    ];
  }
  const jobs = (await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs`, gh)) ?? [];
  const failed = jobs.filter((j) => RED.has(j.conclusion));
  // Which machine a test lands on changes from run to run, so its number says nothing.
  const what = (j) => j.name.replace(/ \(\d+\/\d+\)$/, '');
  const why = (j) =>
    j.steps?.find((s) => s.name.startsWith('Failing: '))?.name.slice(9) ?? j.steps?.find((s) => RED.has(s.conclusion))?.name;
  return failed.length ? failed.map((j) => ({ what: what(j), why: why(j) })) : null;
}

async function main(id, print) {
  const repo = process.env.GITHUB_REPOSITORY;
  const run = await gh(`/repos/${repo}/actions/runs/${id}`);
  const branch = run.head_branch;
  const listed = await gh(`/repos/${repo}/actions/workflows/${run.workflow_id}/runs?branch=${encodeURIComponent(branch)}&per_page=100`);
  const runs = listed.workflow_runs.filter((r) => (branch === 'main' ? isMainRun(r, repo) : r.event === 'workflow_dispatch'));
  const pairs = toJudge(run, runs);
  if (!pairs.length) console.log(`run ${run.run_number} ended ${run.conclusion}: nothing to tell now`);
  for (const { red, before: earlier } of pairs) {
    const last = await lastThatSays(earlier, (r) => failingIn(repo, r));
    if (!last) {
      console.log(`run ${red.run_number}: no run before it says what it failed, so nobody is told`);
      continue;
    }
    const before = last.run;
    const failing = newlyFailing(await failingIn(repo, red), last.failed);
    if (!failing.length) {
      console.log(`run ${red.run_number} fails nothing that run ${before.run_number} didn't`);
      continue;
    }
    const pulls = mergedIn((await gh(`/repos/${repo}/compare/${before.head_sha}...${red.head_sha}`)).commits);
    if (!pulls.length)
      console.log(`run ${red.run_number}: ${failing.length} new failure(s), and no pull request between it and run ${before.run_number}`);
    for (const pull of pulls) {
      const body = message({ red, before, failing, pull, others: pulls.filter((n) => n !== pull), repo });
      if (print) console.log(`#${pull}:\n${body}\n`);
      else if ((await gh(`/repos/${repo}/issues/${pull}/comments?per_page=100`)).some((c) => c.body.includes(markOf(red))))
        console.log(`#${pull} already knows about run ${red.run_number}`);
      else console.log(`told #${pull}: ${(await gh(`/repos/${repo}/issues/${pull}/comments`, { body })).html_url}`);
    }
  }
}

if (isEntry(import.meta.url)) await main(process.argv[2], process.argv.includes('--print'));
