#!/usr/bin/env node
// When one of main's runs ends red, opens one alarm for each cause and tells the pull request that broke it. project-state's
// machine/run/watch.py (`red`) reads the label and every number of four digits or more in the text, and asks the chat
// behind the first pull request it knows to repair it. Nothing takes a change back by itself (the owner, 22 Dec 2026, project-state#5207), and until the
// launch a red walk doesn't stop the beta (phase.mjs).
//
// What fails is told unless an alarm already says it, for the same reason: one that is open, or that closed after this version
// came in. A second try or a newer run that passes takes nothing back. main-trust.yml lets one judge work at a time, so two never tell the same.
//
// Usage: GH_TOKEN=… GITHUB_REPOSITORY=… node tooling/ci/main-trust.mjs <run id> [--print]
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { packagesReached } from './ci-affected.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { isMainRun, JOURNEYS_ARTIFACT, JOURNEYS_FILE, nameOf, testsOf } from './journey-verdict.mjs';
import { building } from './phase.mjs';
import { runJobs } from './run-jobs.mjs';
import { artifactJson, listArtifacts, newestArtifacts } from './shard-download.mjs';
import { loadWorkspace } from './workspace-graph.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

const VERDICTS = new Set(['success', 'failure', 'timed_out']);
const RED = new Set(['failure', 'timed_out']);
/** The two whose jobs and reports say in our own words what fails (main-trust.yml). No other workflow's run becomes an alarm. */
export const judges = (run) => ['.github/workflows/ci.yml', `.github/workflows/${JOURNEYS_FILE}`].includes(run.path);
const SHOWN = 12;
const LOOK_BACK = 8;
// As long as project-state gives a chat for a repair before another one gets the alarm.
const ANSWERS_MS = 6 * 60 * 60_000;
/** The short walks' own reports (real-app-journeys.yml). */
export const SHORT_REPORT = 'real-app-journeys-short-report-';

/**
 * The red runs that can be judged now that `run` has ended, each with the runs before it, the newest first. Main's runs
 * overlap, so a run is judged once the one before it has ended too: `run` itself, the run after it, and the newest one that
 * ended, for what had to wait. `runs`: one workflow's on one branch. A cancelled run has no verdict, so its commits are looked at with the next one's.
 */
export function toJudge(run, runs) {
  const line = runs.filter((r) => r.status !== 'completed' || VERDICTS.has(r.conclusion)).sort((a, b) => a.run_number - b.run_number);
  const at = line.findIndex((r) => r.id === run.id);
  if (at < 0) return [];
  return [...new Set([line[at], line[at + 1], line.findLast((r) => r.status === 'completed')])]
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

const COMPARE_FILES_MAX = 300; // GitHub lists no more files of a comparison
/**
 * Whether what came in, `files`, can reach the test that fails. Of 98 alarms in two days 43 were a test that failed by chance, and
 * each named the change that happened to come in just before, whose builder then left their work for it. What can't be told counts as
 * reached: a walk, a build, a long list of files, one that went or moved, and a crate, which tests read without an import that
 * says so. `reached`: the packages a change's tests run in, null for all of them.
 */
export function canReach(f, files, reached = packagesReached) {
  if (!f.packages?.length || !files || files.length >= COMPARE_FILES_MAX) return true;
  if (files.some((x) => x.status === 'removed' || x.status === 'renamed' || x.filename.startsWith('crates/'))) return true;
  try {
    const names = reached(files.map((x) => x.filename))?.map((name) => name.replace(/^@intafaced\//, ''));
    return !names || f.packages.some((name) => names.includes(name));
  } catch (e) {
    console.log(`what came in counts as the cause, because its reach could not be read: ${e.message}`);
    return true;
  }
}

const quoted = (text) => `\`${String(text).replace(/[`\r\n]+/g, ' ').trim().slice(0, 240)}\``; // prettier-ignore
const named = (pulls) => pulls.map((n) => `#${n}`).join(', ');

const listOf = (red) => (red.path.endsWith(JOURNEYS_FILE) ? "main's launch walks" : "main's CI");
const rowOf = (f) =>
  `- ${quoted(f.what)}${f.why ? `: ${quoted(f.why)}` : ''}${f.state === 'flaky' ? ' (passed when run again)' : ''}${f.log ? ` ([its log](${f.log}))` : ''}`;
const rowsOf = (failing) => [
  ...failing.slice(0, SHOWN).map(rowOf),
  ...(failing.length > SHOWN ? [`- and ${failing.length - SHOWN} more, named in the run`] : []),
];

/**
 * What stopped a walk before it measured anything: the test stack that didn't start again, or a sign-in answered with a 5xx.
 * The walks it stops change from run to run, so this is the cause and not the walk. Everything else is known by its walk alone.
 */
export function stoppedBy(why) {
  const said = String(why ?? '').replace(/^Error: /, '');
  if (/^tool local-test-stack\.mjs [\w -]+ exit \d+$/.test(said)) return said;
  const refused = /^(auth\.\w+|sign-in|register)\b.{0,120}? refused:? \(?(5\d\d)\b/.exec(said);
  return refused && `${refused[1]} refused ${refused[2]}`;
}

export const REPAIR = 'regression';
// Short, because an outage fails 500 walks at once and GitHub takes no longer text (24 Dec 2026: "GitHub 422", and no alarm).
const markOfCause = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);
const causeOf = (f) => f.cause ?? stoppedBy(f.why);
// Numbers and ids change with every run, the rest of what a walk says doesn't.
const wordsOf = (f) => `| ${String(f.why ?? '').replace(/[\w-]*\d[\w.,-]*/g, '#')}`;
const reasonOf = (f) => `${f.what} ${wordsOf(f)}`;
const marksOf = (f) => [f.what, reasonOf(f), wordsOf(f), ...(causeOf(f) ? [causeOf(f)] : [])].map(markOfCause);
const marks = (failing) => `<!-- main-red: ${[...new Set(failing.flatMap(marksOf))].join(' ')} -->`;
const says = (alarm, text) => String(alarm.body ?? '').includes(markOfCause(text));
const saysCause = (alarm, f) => Boolean(causeOf(f)) && says(alarm, causeOf(f));
const isAbout = (alarm, f) => says(alarm, f.what) || saysCause(alarm, f);

/**
 * What to do about what `red` fails. `known`: what the run before it failed. `alarms`: the open ones and those closed lately,
 * as GitHub lists them.
 *   fresh  no alarm is about it, and the run before it didn't fail it
 *   also   comes with `fresh` and gets no line of its own: it never ran because a walk that failed used up its machine's time,
 *          or another alarm names it for another reason
 *   lost   no alarm is about it, and its machine stopped before a walk began: by cause, because that says nothing of the change
 *   old    no open alarm is about it, and the run before failed it too: with the newest alarm that was about it, if there is one
 *   joins  an open alarm is about it, but doesn't name this walk, or what it fails on by now: by that alarm
 */
export function sort({ red, failing, known, alarms }) {
  // One that never ran in the run before failed nothing there.
  const didNotRun = new Set(known.filter((f) => f.skipped).map((f) => f.what));
  const ranNow = (failing ?? []).filter((f) => !f.skipped && !f.lost && didNotRun.has(f.what));
  const isNew = new Set([...newlyFailing(failing, known), ...ranNow]);
  const reasons = new Set(known.map(reasonOf));
  const broken = (failing ?? []).filter((f) => !f.skipped && !f.lost);
  const out = { fresh: [], also: [], lost: new Map(), old: [], joins: new Map() };
  const put = (map, key, f) => map.set(key, [...(map.get(key) ?? []), f]);
  for (const f of new Set([...isNew, ...(failing ?? [])])) {
    if (f.skipped && f.machine !== undefined && broken.some((b) => b.machine === f.machine)) {
      out.also.push(f);
      continue;
    }
    const about = alarms.filter((a) => isAbout(a, f)).sort((a, b) => b.number - a.number);
    // The same words in another walk prove nothing, but in one that the alarm says never ran because of it they do.
    const same = (a) => saysCause(a, f) || says(a, reasonOf(f)) || (didNotRun.has(f.what) && says(a, f.what) && says(a, wordsOf(f)));
    // An alarm closed after this version came in: its repair wasn't in this version yet.
    const later = about.filter((a) => a.state !== 'open' && a.closed_at > red.created_at);
    const open = about.filter((a) => a.state === 'open');
    // One that stays open long after its repair may not swallow what breaks next, nor may one with another reason.
    const [answers] = isNew.has(f)
      ? open.filter((a) => same(a) && Date.parse(red.created_at) - Date.parse(a.created_at) < ANSWERS_MS)
      : open;
    if (answers) {
      if (!says(answers, reasonOf(f))) put(out.joins, answers, f);
    } else if (later.some(same)) continue;
    // Closed as a duplicate, it is told by the other one for as long as it goes on failing.
    else if (!isNew.has(f) && about.some((a) => a.state_reason !== 'completed')) continue;
    else if (f.lost) put(out.lost, causeOf(f) ?? f.what, f);
    else if (isNew.has(f) || (later.length && !reasons.has(reasonOf(f)))) out.fresh.push(f);
    else if (later.length) out.also.push(f);
    else out.old.push({ f, was: about[0] ?? null });
  }
  // What an open alarm names fails in another way from the very run in which something new breaks: it belongs to the new cause.
  if (out.fresh.length)
    for (const [alarm, rows] of out.joins) {
      const other = rows.filter((f) => !saysCause(alarm, f));
      out.also.push(...other);
      if (other.length === rows.length) out.joins.delete(alarm);
      else out.joins.set(alarm, rows.filter((f) => !other.includes(f))); // prettier-ignore
    }
  return out;
}

/** The numbers an alarm names as the changes that came in before it. */
export const pullsOf = (alarm) =>
  [...(/^Between the two came ([^.]*)\./m.exec(alarm.body ?? '')?.[1] ?? '').matchAll(/#(\d+)/g)].map((m) => Number(m[1]));

/**
 * The alarm. `again`: the one that was closed although this still fails. `before`: null when it began longer ago than we look.
 * `unreached`: what came in, when none of it can reach what fails. It stands there without the # that wakes its builder.
 */
export function repairOf({ red, before, failing, also = [], pulls, again = null, unreached = [], repo }) {
  const [first] = failing;
  const more = failing.length > 1 ? ` and ${failing.length - 1} more` : '';
  const lost = first.lost && first.cause ? `${first.cause}: ` : '';
  const at = `[${listOf(red)} on \`${red.head_sha.slice(0, 9)}\`](${red.html_url})`;
  return {
    title: `Main is red: ${lost}${first.what.replace(/\s+/g, ' ').slice(0, 150)}${more}`,
    labels: [REPAIR],
    body: [
      marks([...failing, ...also]),
      again
        ? `These still fail in ${at}, a version that came in after #${again.number} about them was closed:`
        : before
          ? `These fail in ${at}, and did not in [the run before](${before.html_url}):`
          : `These fail in ${at} and in the ${LOOK_BACK} runs before it, and no alarm said so:`,
      '',
      ...rowsOf(failing),
      ...(also.length
        ? [`- ${also.length} more never ran because of these, or fail in another way than the open alarm about them says`]
        : []),
      '',
      unreached.length
        ? `What came in between the two (pull request ${unreached.join(', ')}) doesn't reach this test, as far as our list of who reads what can tell. Look first for the clock, the order of events, a busy machine, or an older fault that only shows now and then.`
        : pulls.length
          ? `Between the two came ${named(pulls)}. Find out first which of them it is, or whether the test itself is wrong.`
          : before && !again
            ? 'No pull request came in between the two: it may be a machine or the network.'
            : 'Which change it is, nobody has looked at yet.',
      ...(lost ? ['Its machine stopped before a walk began, which is rarely the change: read its log first.'] : []),
      ...(failing.some((f) => f.state === 'flaky') ? ['What passed when it was run again may be older than these changes.'] : []),
      '',
      `${unreached.length ? 'Repair its cause, in the test or in the code it runs.' : `Repair it, or take the change back: \`gh pr revert <number> -R ${repo}\`.`} If newer runs on main pass it, say what made it fail and close this; if another alarm has the same cause, close this as its duplicate. An amount that was wrong, an order sent twice or somebody else's data on a screen is never closed as chance.`,
    ].join('\n'),
  };
}

/** What an open alarm says once more walks, or another reason, turn out to belong to it. */
export const joined = (alarm, red, failing) =>
  [String(alarm.body).trimEnd(), '', `Since then also in [${red.head_sha.slice(0, 9)}](${red.html_url}):`, '', ...rowsOf(failing), marks(failing)].join('\n'); // prettier-ignore

export const markOf = (run) => `<!-- main-broke: ${run.id} -->`;
export function message({ red, before, failing, pull, others, repo, repair, early = building }) {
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
    `If it is yours, nothing takes it back for you. **Fix it in a new pull request now, with \`Fixes #${repair}\`, or take it back:** \`gh pr revert ${pull} -R ${repo}\`.` +
      (early ? '' : ' Until main passes again, the beta stays on the last version that passed everything.'),
    '',
    `If it isn't yours (a machine, the network, a test that fails at random), say so on #${repair} with what you found. A walk about money stays failed on this version however often it runs.`,
  ].join('\n');
}

async function gh(path, body, method = 'POST') {
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const res = await githubFetch(path, body ? { method, headers, body: JSON.stringify(body) } : { headers });
  if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}`);
  return res.json();
}

let workspace;
const holdsFile = (name, file) => {
  workspace ??= loadWorkspace();
  const pkg = workspace.byName.get(`@intafaced/${name}`) ?? workspace.byName.get(name);
  return Boolean(pkg) && existsSync(fileURLToPath(new URL(`../../${pkg.dir}/${file}`, import.meta.url)));
};

/**
 * What a CI run fails: each test file by its name, and a red job that names none by its own. One name for all tests put whatever broke
 * next into the alarm of a test that had failed by chance: on 1 January a real break of svc-trade stood in the one about svc-partner-desk.
 * `holds`: whether a package has that file, because a job that fails two packages doesn't say whose it is.
 */
export function redsOf(jobs, holds = holdsFile) {
  const rows = [];
  for (const j of jobs.filter((j) => RED.has(j.conclusion))) {
    // Which machine a test lands on changes from run to run, so its number says nothing.
    const job = j.name.replace(/ \(\d+\/\d+\)$/, '');
    const said = j.steps?.find((s) => s.name.startsWith('Failing: '))?.name.slice(9);
    const packages = [...(said?.split(';')[0] ?? '').matchAll(/([\w.-]+)#test\b/g)].map((m) => m[1]);
    const files = Map.groupBy([...(said ?? '').matchAll(/ FAIL {2}([^\s;]+)([^;]*)/g)], (m) => m[1]);
    const log = j.html_url && { log: j.html_url };
    if (packages.length)
      for (const [file, tests] of files) {
        const owners = packages.length > 1 ? packages.filter((name) => holds(name, file)) : packages;
        const whose = owners.length ? owners : packages;
        const why = tests.map((t) => t[2].replace(/^ > /, '').trim()).join('; ');
        rows.push({ what: `${whose.join(', ')} › ${file}`, why, packages: whose, ...log });
      }
    if (!packages.length || !files.size)
      rows.push({
        what: packages.length ? `${job} of ${packages.join(', ')}` : job,
        why: said ?? j.steps?.find((s) => RED.has(s.conclusion))?.name,
        ...(packages.length && { packages }),
        ...log,
      });
  }
  return [...new Map(rows.map((t) => [t.what, t])).values()];
}

/**
 * What a run of the walks fails: its verdict (`said`, failed.json), the short walks' own reports, and for a walk that never ran
 * the step its machine stopped at. The short walk runs one of the same files, so its failure carries the same name.
 */
export function walksFailed({ said, short = [], jobs = [] }) {
  const machines = new Map((said?.shards ?? []).flatMap((files, i) => files.split(' ').map((file) => [file, i + 1])));
  const lost = (file) => {
    const job = jobs.find((j) => RED.has(j.conclusion) && j.name.startsWith(`Journeys (shard ${machines.get(file)} of `));
    const step = job?.steps?.find((s) => RED.has(s.conclusion))?.name;
    const why = step ? `its machine stopped at "${step}"` : 'its machine sent no report';
    // One that stopped among the walks may have met a fault of the app, so it is known by its walk.
    const cause = step && !step.startsWith('Journeys ') ? `a machine stopped at "${step}"` : undefined;
    return { what: `${file} did not run`, why, file, lost: true, cause, log: job?.html_url };
  };
  const rows = [
    ...(said?.failed ?? []).map((r) => ({ ...r, what: nameOf(r), skipped: r.state === 'skipped', machine: machines.get(r.file) })),
    ...short.flatMap(testsOf).flatMap((t) => (t.state === 'failed' ? [{ what: nameOf(t), why: t.why, file: t.file }] : [])),
    ...(said?.missing ?? []).map(lost),
    ...(said?.untested ?? []).map((step) => ({ what: `${step} has no walk`, why: 'it is on the launch list' })),
  ];
  return rows.filter((r, i) => rows.findIndex((x) => x.what === r.what) === i);
}

const read = new Map();
const failingIn = (repo, run) => read.get(run.id) ?? read.set(run.id, readFailing(repo, run)).get(run.id);
async function readFailing(repo, run) {
  if (run.conclusion === 'success') return [];
  const jobs = async () => (await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs`, gh)) ?? [];
  if (run.path.endsWith(JOURNEYS_FILE)) {
    const kept = newestArtifacts(listArtifacts(repo, run));
    const [verdict] = kept.filter((a) => a.name === JOURNEYS_ARTIFACT);
    const said = verdict && artifactJson(repo, verdict, 'failed.json');
    const short = kept.filter((a) => a.name.startsWith(SHORT_REPORT)).map((a) => artifactJson(repo, a, 'report.json'));
    const failed = walksFailed({ said, short, jobs: said?.missing.length ? await jobs() : [] });
    if (failed.length) return failed;
    // A short walk that died before its report: its own name is what fails.
    const reds = redsOf((await jobs()).filter((j) => j.name.startsWith('Short walk (')));
    return reds.length ? reds : null;
  }
  const reds = redsOf(await jobs());
  return reds.length ? reds : null;
}

/**
 * Where a failure that isn't new began: the first of the red runs in a row, and the run before it (null when that is longer ago
 * than we look). `null` while an earlier run still works: what it fails may be the beginning, and its end judges this again.
 */
export async function beganAt(f, red, earlier, failing) {
  if (earlier.slice(0, 3 * LOOK_BACK).some((r) => r.status !== 'completed')) return null;
  let first = red;
  for (const run of earlier.slice(0, LOOK_BACK)) {
    const failed = await failing(run);
    if (failed && !failed.some((x) => x.what === f.what && !x.skipped)) return { first, before: run };
    if (failed) first = run;
  }
  return { first, before: null };
}
/**
 * The alarms to open for what isn't new, each `{ red, before, failing, pulls, again }`. What failed on all the while since its
 * alarm was closed is told again with the changes that alarm named; anything else with those that came in where it began.
 */
export async function oldAlarms({ old, red, earlier, failing, between }) {
  const out = new Map();
  for (const { f, was } of old) {
    const at = await beganAt(f, red, earlier, failing);
    if (!at) continue;
    const again = was && (!at.before || at.first.created_at < was.closed_at) ? was : null;
    const key = again ?? at.first.id;
    if (!out.has(key))
      out.set(key, {
        ...(again ? { red, before: at.before, again, pulls: pullsOf(again) } : { red: at.first, before: at.before }),
        ...(again ? {} : { pulls: at.before ? await between(at.before, at.first) : [] }),
        failing: [],
      });
    out.get(key).failing.push(f);
  }
  return [...out.values()];
}

async function main(id, print) {
  const repo = process.env.GITHUB_REPOSITORY;
  const run = await gh(`/repos/${repo}/actions/runs/${id}`);
  if (!judges(run)) return console.log(`run ${id} is of neither CI nor Real-app journeys: nothing to tell`);
  const branch = run.head_branch;
  const listed = await gh(`/repos/${repo}/actions/workflows/${run.workflow_id}/runs?branch=${encodeURIComponent(branch)}&per_page=100`);
  const runs = listed.workflow_runs.filter((r) => (branch === 'main' ? isMainRun(r, repo) : r.event === 'workflow_dispatch'));
  const pairs = toJudge(run, runs);
  if (!pairs.length) return console.log(`run ${run.run_number} ended ${run.conclusion}: nothing to tell now`);

  const ask = (query) => gh(`/repos/${repo}/issues?labels=${REPAIR}&${query}`);
  const alarms = [...(await ask('state=open&per_page=100')), ...(await ask('state=closed&sort=updated&direction=desc&per_page=100'))];
  const since = (a, b) => gh(`/repos/${repo}/compare/${a.head_sha}...${b.head_sha}`);
  const between = async (a, b) => mergedIn((await since(a, b)).commits);
  const failing = (r) => failingIn(repo, r);
  const open = async (about) => {
    const issue = repairOf({ ...about, repo });
    if (print) console.log(`would open: ${issue.title}\n${issue.body}\n`);
    const made = print ? { number: 0 } : await gh(`/repos/${repo}/issues`, issue);
    alarms.unshift({ ...made, body: issue.body, state: 'open' });
    if (!print) console.log(`opened the alarm: ${made.html_url}`);
    return made.number;
  };
  const tell = async (about) => {
    const repair = await open(about);
    for (const pull of about.pulls) {
      const body = message({ ...about, pull, others: about.pulls.filter((n) => n !== pull), repo, repair });
      if (print) console.log(`#${pull}:\n${body}\n`);
      else if ((await gh(`/repos/${repo}/issues/${pull}/comments?per_page=100`)).some((c) => c.body.includes(markOf(about.red))))
        console.log(`#${pull} already knows about run ${about.red.run_number}`);
      else console.log(`told #${pull}: ${(await gh(`/repos/${repo}/issues/${pull}/comments`, { body })).html_url}`);
    }
  };

  for (const { red, before: earlier } of pairs) {
    const last = await lastThatSays(earlier, failing);
    if (!last) {
      console.log(`run ${red.run_number}: no run before it says what it failed, so nobody is told`);
      continue;
    }
    const before = last.run;
    const found = await failing(red);
    const { fresh, also, lost, old, joins } = sort({ red, failing: found, known: last.failed, alarms });
    const count = (map) => [...map.values()].flat().length;
    console.log(
      `run ${red.run_number} fails ${found?.length ?? 'without saying what'}: ${fresh.length} new, ${old.length} not new and in no alarm, ${count(lost)} that did not run, ${count(joins)} more of an open alarm`,
    );
    if (fresh.length) {
      const { commits, files } = await since(before, red);
      const pulls = mergedIn(commits);
      const theirs = fresh.filter((f) => !pulls.length || canReach(f, files));
      const nobodys = fresh.filter((f) => !theirs.includes(f));
      if (theirs.length) await tell({ red, before, failing: theirs, also, pulls });
      if (nobodys.length) await open({ red, before, failing: nobodys, also: theirs.length ? [] : also, pulls: [], unreached: pulls });
    }
    for (const rows of lost.values()) await open({ red, before, failing: rows, pulls: await between(before, red) });
    for (const about of await oldAlarms({ old, red, earlier, failing, between })) await (about.again ? open : tell)(about);
    for (const [alarm, rows] of joins) {
      if (print) console.log(`would add to #${alarm.number}:\n${rowsOf(rows).join('\n')}\n`);
      else if (alarm.body.length < 50_000) {
        const other = rows.filter((f) => !saysCause(alarm, f));
        alarm.body = joined(alarm, red, rows);
        await gh(`/repos/${repo}/issues/${alarm.number}`, { body: alarm.body }, 'PATCH');
        // The text changes silently, so a new reason is also said aloud to whoever is at work there.
        const body = `These walks now fail for another reason in [${red.head_sha.slice(0, 9)}](${red.html_url}). If that isn't the same cause, it needs its own repair:\n\n${rowsOf(other).join('\n')}`;
        if (other.length) await gh(`/repos/${repo}/issues/${alarm.number}/comments`, { body });
        console.log(`added to #${alarm.number}: ${rows.length}, ${other.length} of them for another reason`);
      }
    }
  }
}

if (isEntry(import.meta.url)) await main(process.argv[2], process.argv.includes('--print'));
