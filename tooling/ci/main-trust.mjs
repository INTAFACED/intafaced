#!/usr/bin/env node
// When one of main's runs ends red, opens the repair, once for each cause, and tells the pull request that broke it what fails.
// The issue's label is what the builders look for. Nothing takes a change back by itself (the owner, 22 Dec 2026,
// project-state#5207), and until the launch a red walk doesn't stop the beta (phase.mjs). project-state's
// machine/run/lost-watch.py wakes the chat behind the pull request.
//
// Usage: GH_TOKEN=… GITHUB_REPOSITORY=… node tooling/ci/main-trust.mjs <run id> [--print]
import { githubFetch, githubToken } from './github-fetch.mjs';
import { isMainRun, JOURNEYS_ARTIFACT, JOURNEYS_FILE, nameOf } from './journey-verdict.mjs';
import { building, onlyLateRed } from './phase.mjs';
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
  // A walk that never ran says nothing new while its file still fails what it failed before.
  const files = new Set(red.filter((f) => f.file && known.has(f.what)).map((f) => f.file));
  return red.filter((f) => !known.has(f.what) && !(f.skipped && files.has(f.file)));
};

/** The pull requests whose squash commits came in between the two runs. */
export const mergedIn = (commits) =>
  commits.map((c) => Number(/\(#(\d+)\)$/.exec(c.commit.message.split('\n')[0])?.[1])).filter(Number.isInteger);

const quoted = (text) => `\`${String(text).replace(/[`\r\n]+/g, ' ').trim().slice(0, 240)}\``; // prettier-ignore

const listOf = (red) => (red.path.endsWith(JOURNEYS_FILE) ? "main's launch walks" : "main's CI");
const rowsOf = (failing) => [
  ...failing.slice(0, SHOWN).map((f) => `- ${quoted(f.what)}${f.why ? `: ${quoted(f.why)}` : ''}`),
  ...(failing.length > SHOWN ? [`- and ${failing.length - SHOWN} more, named in the run`] : []),
];

export const REPAIR = 'regression';
/** What an open repair says it is about, so the same failure in a later run opens no second one. */
export const causeOf = (what) => {
  const plain = String(what).replace(/[^\p{L}\p{N}#./&-]+|-{2,}/gu, ' ');
  return `<!-- main-red: ${plain.trim().slice(0, 200)} -->`;
};

/** The issue for the failures no open repair is about, or null. `open`: the bodies of the open repairs. */
export function repairOf({ red, before, failing, pulls, open, repo }) {
  const fresh = failing.filter((f) => !open.some((body) => body?.includes(causeOf(f.what))));
  if (!fresh.length) return null;
  const more = fresh.length > 1 ? ` and ${fresh.length - 1} more` : '';
  return {
    title: `Main is red: ${fresh[0].what.replace(/\s+/g, ' ').slice(0, 150)}${more}`,
    labels: [REPAIR],
    body: [
      ...fresh.map((f) => causeOf(f.what)),
      `These fail in [${listOf(red)} on \`${red.head_sha.slice(0, 9)}\`](${red.html_url}), and did not in [the run before](${before.html_url}):`,
      '',
      ...rowsOf(fresh),
      '',
      pulls.length
        ? `Between the two came ${pulls.map((n) => `#${n}`).join(', ')}. Find out first which of them it is, or whether the test itself is wrong.`
        : 'No pull request came in between the two: it may be a machine or the network.',
      '',
      `Repair it, or take the change back: \`gh pr revert <number> -R ${repo}\`. If newer runs on main pass it, say what made it fail and close this. An amount that was wrong, an order sent twice or somebody else's data on a screen is never closed as chance.`,
    ].join('\n'),
  };
}

export const markOf = (run) => `<!-- main-broke: ${run.id} -->`;
export function message({ red, before, failing, pull, others, repo, repair = null, early = building }) {
  return [
    markOf(red),
    others.length
      ? `**Main fails since this change and ${others.map((n) => `#${n}`).join(' and ')} came in.** Find out first whether it is yours.`
      : '**Main fails since this change came in.** Find out first whether it is yours.',
    '',
    `These fail in [${listOf(red)} on \`${red.head_sha.slice(0, 9)}\`](${red.html_url}), and did not in [the run before](${before.html_url}):`,
    '',
    ...rowsOf(failing),
    '',
    `If it is yours, nothing takes it back for you. **Fix it in a new pull request now, or take it back:** \`gh pr revert ${pull} -R ${repo}\`.` +
      (repair ? ` A builder takes #${repair}, unless a pull request already says \`Closes #${repair}\`.` : '') +
      (early ? '' : ' Until main passes again, the beta stays on the last version that passed everything.'),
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

// The money rooms and the desk frame name each failing test in an annotation (Playwright's own, `--reporter=github` in ci.yml).
export function testOf({ title, message: said }) {
  const m = /([\w.-]+\.pw\.mjs):\d+:\d+ › (.+?)[\s─]*$/.exec(String(title ?? ''));
  const lines = String(said ?? '').split('\n');
  return m && { what: `${m[1]} › ${m[2]}`, why: lines.find((l) => l.trim())?.trim() ?? '' };
}
/** What a CI run fails: the tests a screen job names, and any other red job by its own name, so one that died early is told too. */
export async function redsOf(jobs, testsOf) {
  const red = jobs.filter((j) => RED.has(j.conclusion));
  const sums = red.filter((j) => j.name === 'Money browser checks');
  const parts = red.length > sums.length ? red.filter((j) => !sums.includes(j)) : red;
  // Which machine a test lands on changes from run to run, so its number says nothing.
  const what = (j) => j.name.replace(/ \(\d+\/\d+\)$/, '');
  const why = (j) =>
    j.steps?.find((s) => s.name.startsWith('Failing: '))?.name.slice(9) ?? j.steps?.find((s) => RED.has(s.conclusion))?.name;
  const rows = await Promise.all(
    parts.map(async (j) => {
      const tests = onlyLateRed([j], true) ? await testsOf(j) : [];
      return tests.length ? tests : [{ what: what(j), why: why(j) }];
    }),
  );
  return [...new Map(rows.flat().map((t) => [t.what, t])).values()];
}

async function failingIn(repo, run) {
  if (run.conclusion === 'success') return [];
  const jobs = async () => (await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs`, gh)) ?? [];
  if (run.path.endsWith(JOURNEYS_FILE)) {
    const [artifact] = newestArtifacts(listArtifacts(repo, run).filter((a) => a.name === JOURNEYS_ARTIFACT));
    const said = artifact && artifactJson(repo, artifact, 'failed.json');
    const untested = said?.untested ?? [];
    if (!said || said.failed.length + said.missing.length + untested.length === 0) {
      // The short walk sends no report: when it alone is red, its own name is what fails.
      const short = (await jobs()).filter((j) => j.name.startsWith('Short walk ('));
      const reds = await redsOf(short, async () => []);
      return reds.length ? reds : null;
    }
    return [
      ...said.failed.map((r) => ({ what: nameOf(r), why: r.why, file: r.file, skipped: r.state === 'skipped' })),
      ...said.missing.map((f) => ({ what: `${f} did not run`, why: 'its machine sent no report' })),
      ...untested.map((step) => ({ what: `${step} has no walk`, why: 'it is on the launch list' })),
    ];
  }
  const named = async (job) => (await gh(`/repos/${repo}/check-runs/${job.id}/annotations?per_page=50`)).map(testOf).filter(Boolean);
  const reds = await redsOf(await jobs(), named);
  return reds.length ? reds : null;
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
    const known = await gh(`/repos/${repo}/issues?labels=${REPAIR}&state=open&per_page=100`);
    const issue = repairOf({ red, before, failing, pulls, open: known.map((i) => i.body), repo });
    if (print) console.log(issue ? `would open: ${issue.title}\n${issue.body}\n` : 'an open repair is already about it');
    const opened = issue && !print ? await gh(`/repos/${repo}/issues`, issue) : null;
    if (opened) console.log(`opened the repair: ${opened.html_url}`);
    const repair = opened?.number ?? known.find((i) => failing.some((f) => i.body?.includes(causeOf(f.what))))?.number ?? null;
    for (const pull of pulls) {
      const body = message({ red, before, failing, pull, others: pulls.filter((n) => n !== pull), repo, repair });
      if (print) console.log(`#${pull}:\n${body}\n`);
      else if ((await gh(`/repos/${repo}/issues/${pull}/comments?per_page=100`)).some((c) => c.body.includes(markOf(red))))
        console.log(`#${pull} already knows about run ${red.run_number}`);
      else console.log(`told #${pull}: ${(await gh(`/repos/${repo}/issues/${pull}/comments`, { body })).html_url}`);
    }
  }
}

if (isEntry(import.meta.url)) await main(process.argv[2], process.argv.includes('--print'));
