/**
 * The concurrency shape of .github/workflows/*.yml (2026-11-07): CI drowned in runs for heads that had already been
 * superseded (47 Real-app journeys runs of 36 shards and 48 CI runs queued at 10:54 UTC), and one Journey seal re-check
 * queued per finished journeys run (that workflow is gone since 9 Nov 2026: each seal input ends with a `Start the seal`
 * job, journey-seal.test.mjs).
 *
 * It holds these rules, each evaluated on the workflow's own `concurrency:` expressions with the event contexts that
 * matter (a tiny evaluator of GitHub's expression syntax below, so a rewrite that keeps the meaning still passes):
 *   1. Every workflow a pull request triggers keeps only the newest run per pull request: its group is one per pull
 *      request and its run cancels the older one (cancel-in-progress true on that event). The exceptions are named in
 *      PR_EXCEPTIONS with the reason a cancel would lose a verdict.
 *   2. A Real-app journeys run on main is never cancelled, and every main run shares one group (OWNER 206).
 *   3. A manual Real-app journeys run on a branch cancels the older run with the same journey selection on that branch,
 *      and never a run of another branch or another selection. A pull request's Real-app journeys run is rule 1's one
 *      exception (#11076): one group per pull request and head, so a push never cancels the run before it by itself;
 *      its `stop` job (the default branch's script alone) stops the pull request's runs still going on a commit shown to
 *      differ in journey code, never one whose runs count for the head (journey-carry.mjs supersededRuns, journey-carry.test.mjs), so a superseded head still holds no runner.
 *      CI (ci.yml) is the other (project-state#4147): one group per pull request and head, so a push never cancels
 *      the run on the head before it, and a check pushed red before its fix keeps the run that shows it red.
 *   4. (Retired with Journey seal re-check, 9 Nov 2026.)
 *   5. CI merge seal (INTAFACED/project-state#1574 item 2): a push's or an open's first attempt cancels the older head's
 *      seal (rule 1), and nothing else is ever cancelled or cancels: an edit's, an arming's or a reopen's seal runs on the head being
 *      merged, and a re-run (run_attempt above 1) keeps its run's own group, so re-running a seal never cancels a newer
 *      head's seal or an older red seal re-run beside it on the same head.
 *   6. Main first (item 3): Real-app journeys holds a run off main back while main's jobs wait for runners, in a step
 *      of the touch job that never runs on main and can't fail the run, inside the job's time limit.
 *   7. Main bisect: a journeys revert, confirm or settle gets one group per red commit and broken steps, so two breaks in
 *      one main run never wait behind or replace each other, and the same break dispatched twice still shares one.
 *   8. CI review (INTAFACED/project-state#3820): as rule 5 for the seal, and a ready-for-review joins the pull request's
 *      group without cancelling, since it reviews the head being merged.
 * Planted faults at the bottom prove each rule fails on the shape it forbids. Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BUILD_JOB, DEFER_MARK, DISPATCH_MARK, PLAN_JOB, RELEASE_JOB } from './main-first.mjs';
import { DISPATCH_GROUP_MAX, dispatchBatches, dispatchGroup } from './journey-touch.mjs';
// A namespace import, so this file loads on code before #9283's fix and its test fails there by its own assert.
import * as revert from './journeys-revert.mjs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const DIR = join(process.cwd(), '.github', 'workflows');
const read = (f) => readFileSync(join(DIR, f), 'utf8');

// ---- a minimal reader of the two top-level blocks this test needs -------------------------------------------------

/** The lines of a top-level YAML block (`on:` or `concurrency:`), without comments; null when absent. */
function block(text, key) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `${key}:` || l.startsWith(`${key}: `));
  if (start < 0) return null;
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line) && !line.startsWith('#')) break;
    if (/^\s*#/.test(line) || !line.trim()) continue;
    out.push(line);
  }
  return out;
}

/** The workflow's trigger names. */
export function triggers(text) {
  return (block(text, 'on') ?? []).filter((l) => /^ {2}[a-z_]+:/.test(l)).map((l) => l.trim().split(':')[0]);
}

/** The top-level concurrency's raw `group` and `cancel-in-progress`, or null. */
export function concurrency(text) {
  const lines = block(text, 'concurrency');
  if (!lines) return null;
  const value = (k) => {
    const line = lines.find((l) => l.trim().startsWith(`${k}:`));
    if (!line) return undefined;
    const v = line
      .trim()
      .slice(k.length + 1)
      .trim();
    return /^'.*'$|^".*"$/.test(v) ? v.slice(1, -1) : v;
  };
  return { group: value('group'), cancel: value('cancel-in-progress') };
}

// ---- a minimal evaluator of GitHub's expression syntax -------------------------------------------------------------

function tokenize(src) {
  const re = /\s*(?:('(?:[^']|'')*')|(==|!=|&&|\|\||[!(),])|([A-Za-z_][A-Za-z0-9_.\-[\]]*)|(-?\d+))/y;
  const out = [];
  re.lastIndex = 0;
  while (re.lastIndex < src.length) {
    if (/^\s*$/.test(src.slice(re.lastIndex))) break;
    const m = re.exec(src);
    if (!m) throw new Error(`cannot read the expression at: ${src.slice(re.lastIndex)}`);
    if (m[1] !== undefined) out.push({ t: 'str', v: m[1].slice(1, -1).replaceAll("''", "'") });
    else if (m[2] !== undefined) out.push({ t: 'op', v: m[2] });
    else if (m[3] !== undefined) out.push({ t: 'id', v: m[3] });
    else out.push({ t: 'num', v: Number(m[4]) });
  }
  return out;
}

const truthy = (v) => !(v === false || v === null || v === undefined || v === '' || v === 0);
const eq = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : (a ?? null) === (b ?? null));
const str = (v) => (v === null || v === undefined ? '' : String(v));

export function evaluate(src, ctx) {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const take = (v) => {
    const t = toks[i++];
    if (v !== undefined && t?.v !== v) throw new Error(`expected ${v} in: ${src}`);
    return t;
  };
  const primary = () => {
    const t = take();
    if (!t) throw new Error(`unexpected end of: ${src}`);
    if (t.t === 'op' && t.v === '!') return !truthy(primary());
    if (t.t === 'op' && t.v === '(') {
      const v = or();
      take(')');
      return v;
    }
    if (t.t === 'str' || t.t === 'num') return t.v;
    if (t.t === 'id') {
      if (t.v === 'true') return true;
      if (t.v === 'false') return false;
      if (t.v === 'null') return null;
      if (peek()?.v === '(') {
        take('(');
        const args = [];
        while (peek()?.v !== ')') {
          args.push(or());
          if (peek()?.v === ',') take(',');
        }
        take(')');
        if (t.v === 'format') return args[0].replace(/\{(\d+)\}/g, (_, n) => str(args[1 + Number(n)]));
        if (t.v === 'cancelled' && args.length === 0) return Boolean(ctx.cancelled);
        throw new Error(`function ${t.v} is not known to this test`);
      }
      return t.v
        .split(/\.|(?=\[)/)
        .map((k) => k.replace(/^\[(\d+)\]$/, '$1'))
        .reduce((o, k) => (o === null || o === undefined ? null : (o[k] ?? null)), ctx);
    }
    throw new Error(`unexpected ${t.v} in: ${src}`);
  };
  const cmp = () => {
    let l = primary();
    while (peek()?.v === '==' || peek()?.v === '!=') {
      const op = take().v;
      const r = primary();
      l = op === '==' ? eq(l, r) : !eq(l, r);
    }
    return l;
  };
  const and = () => {
    let l = cmp();
    while (peek()?.v === '&&') {
      take();
      const r = cmp();
      l = truthy(l) ? r : l;
    }
    return l;
  };
  const or = () => {
    let l = and();
    while (peek()?.v === '||') {
      take();
      const r = and();
      l = truthy(l) ? l : r;
    }
    return l;
  };
  const v = or();
  if (i !== toks.length) throw new Error(`unread tokens in: ${src}`);
  return v;
}

/** A YAML value with `${{ }}` in it, as GitHub would read it: a lone expression keeps its type. */
export function interpolate(raw, ctx) {
  if (raw === undefined) return undefined;
  const lone = raw.match(/^\$\{\{([\s\S]*)\}\}$/);
  if (lone && !lone[1].includes('}}')) return evaluate(lone[1], ctx);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return raw.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, e) => str(evaluate(e, ctx)));
}

/** The group and cancel-in-progress a run with this context gets. */
export function resolve(text, ctx) {
  const c = concurrency(text);
  if (!c) return null;
  return { group: interpolate(c.group, ctx), cancel: truthy(interpolate(c.cancel, ctx) ?? false) };
}

// ---- event contexts ------------------------------------------------------------------------------------------------

const REPO = 'INTAFACED/intafaced';
const prEvent = (event_name, n, sha, extra = {}) => ({
  github: {
    workflow: 'W',
    repository: REPO,
    event_name,
    run_id: Math.random(),
    run_attempt: extra.attempt ?? '1',
    // pull_request runs on the merge ref; pull_request_target on the base branch.
    ref: event_name === 'pull_request' ? `refs/pull/${n}/merge` : 'refs/heads/main',
    // GitHub sets the pull request's branch on both pull request events.
    head_ref: `branch-${n}`,
    event: {
      action: extra.action ?? 'synchronize',
      changes: extra.changes ?? null,
      pull_request: {
        number: extra.number ?? n,
        head: { sha, ref: `branch-${n}`, repo: { full_name: REPO } },
        base: { ref: 'main' },
      },
    },
  },
  inputs: {},
});

// ---- rule 1: one run per pull request ------------------------------------------------------------------------------

/**
 * Workflows a pull request triggers that don't cancel the older run, and why. Each keeps a bounded number of runs.
 * None today. merge-seal.yml is no exception since INTAFACED/project-state#1574 item 2, and ci-review.yml none since
 * INTAFACED/project-state#3820: a push cancels the older head's seal and review, and rules 5 and 8 below hold that
 * nothing else is cancelled.
 */
export const PR_EXCEPTIONS = new Set([
  // One group per pull request and head (rule 3): its `stop` job stops the superseded runs shown to count for nothing,
  // and keeps the one before a push that changes no code a journeys run executes, which the seal reads (#11076).
  'real-app-journeys.yml',
  // One group per pull request and head (project-state#4147; ciProblems): a bug's check pushed alone, red, keeps its run
  // when the fix is pushed after it, so a run shows the check failing on the old code.
  'ci.yml',
]);

/** Problems with rule 1 in one workflow's text, or []. */
export function prProblems(file, text) {
  const on = triggers(text);
  const events = ['pull_request', 'pull_request_target'].filter((e) => on.includes(e));
  if (!events.length || PR_EXCEPTIONS.has(file)) return [];
  if (!concurrency(text)) return [`${file}: a pull request triggers it, but it has no top-level concurrency group`];
  const problems = [];
  for (const e of events) {
    const a1 = resolve(text, prEvent(e, 101, 'aaa'));
    const a2 = resolve(text, prEvent(e, 101, 'bbb'));
    const b = resolve(text, prEvent(e, 202, 'ccc'));
    if (a1.group !== a2.group) problems.push(`${file}: two pushes to one pull request (${e}) land in different groups`);
    if (a1.group === b.group) problems.push(`${file}: two pull requests (${e}) share a group, so one would cancel the other`);
    if (!a2.cancel) problems.push(`${file}: a newer push to a pull request (${e}) doesn't cancel the older run`);
  }
  return problems;
}

// ---- rules 2 and 3: Real-app journeys ------------------------------------------------------------------------------

const journeysRun = (event_name, ref, journeys = '') => ({
  github: { workflow: 'Real-app journeys', repository: REPO, event_name, ref, run_id: Math.random() },
  inputs: { journeys },
});
const MAIN = 'refs/heads/main';

/** Problems with rules 2 and 3 in real-app-journeys.yml's text, or []. */
export function journeysProblems(text) {
  const problems = [];
  if (!concurrency(text)) return ['real-app-journeys.yml has no top-level concurrency group'];
  const mains = ['push', 'schedule', 'workflow_dispatch'].map((e) =>
    resolve(text, journeysRun(e, MAIN, e === 'workflow_dispatch' ? 'J-x.pw.mjs' : '')),
  );
  if (mains.some((m) => m.cancel)) problems.push('a Real-app journeys run on main could cancel the running main run (OWNER 206)');
  if (new Set(mains.map((m) => m.group)).size !== 1) problems.push('main runs of Real-app journeys are not all in one group (OWNER 206)');
  const branch = (j) => resolve(text, journeysRun('workflow_dispatch', 'refs/heads/b1', j));
  if (branch('').group === mains[0].group) problems.push('a branch run shares the main group');
  if (!branch('').cancel) problems.push('a newer manual run on a branch does not cancel the superseded one');
  if (branch('A.pw.mjs').group === branch('B.pw.mjs').group) problems.push('two journey selections on one branch share a group');
  if (branch('').group === resolve(text, journeysRun('workflow_dispatch', 'refs/heads/b2', '')).group)
    problems.push('two branches share a group');
  // A pull request's run: one group per pull request and head (#11076), never a run by hand's on its branch. A second
  // run on the same head replaces the first; a push to another head never cancels the one before it by itself: the touch
  // `stop` job does that, for every run shown to count for nothing (journey-carry.mjs supersededRuns).
  const prAt = (n, sha, action = 'synchronize') =>
    resolve(text, {
      github: {
        workflow: 'Real-app journeys',
        repository: REPO,
        event_name: 'pull_request',
        ref: `refs/pull/${n}/merge`,
        head_ref: 'b1',
        run_id: Math.random(),
        event: { action, pull_request: { number: n, draft: false, head: { sha, repo: { full_name: REPO } } } },
      },
      inputs: {},
    });
  const pr = prAt(7, 'aaa');
  if (pr.group === branch('').group)
    problems.push("a pull request's run shares a run by hand's group on its branch, so either cancels the other");
  if (!pr.cancel || pr.group !== prAt(7, 'aaa', 'reopened').group)
    problems.push('a second pull request run on one head does not replace the first');
  if (pr.group === prAt(7, 'bbb').group)
    problems.push("a push cancels the pull request's run before it by its group, even one the head still needs (#11076)");
  if (pr.group === prAt(8, 'aaa').group) problems.push('two pull requests share a journeys group');
  // Its own job, on the default branch's script alone, holds the write (#11098 review); the touch job only reads.
  const stop = text.slice(text.indexOf('\n  stop:'), text.indexOf('\n  carry-wait:'));
  const touch = text.slice(text.indexOf('\n  touch:'), text.indexOf('\n  release:'));
  if (/actions: write/.test(touch)) problems.push("the touch job, which can run the pull request's own scripts, holds actions: write");
  if (
    text.indexOf('\n  stop:') < 0 ||
    !/ref: \$\{\{ github\.event\.repository\.default_branch \}\}/.test(stop) ||
    !/node \.base\/tooling\/ci\/journey-touch\.mjs --carried/.test(stop) ||
    !/actions\/runs\/\$id\/cancel/.test(stop) ||
    !/actions: write/.test(stop)
  )
    problems.push(
      "the touch job does not stop this pull request's superseded runs (--carried, then a cancel of each), so a superseded head would hold its runners",
    );
  // A fork's pull request runs nothing, in a group of its own, so it never cancels a branch's run (council R1): a fork
  // branch named like this repository's. A draft runs from its first push, in its branch's group, as a ready pull request
  // does (#8707). `ready_for_review` keeps a group of its own: on the head its push already runs, it never cancels that.
  const prRun = (pull, action = 'synchronize', id = 2, number = 8) =>
    resolve(text, {
      github: {
        workflow: 'Real-app journeys',
        repository: REPO,
        event_name: 'pull_request',
        ref: 'refs/pull/8/merge',
        head_ref: 'b1',
        run_id: id,
        event: { action, pull_request: { number, ...pull } },
      },
      inputs: {},
    });
  if (prRun({ draft: false, head: { repo: { full_name: 'someone/fork' } } }).group === branch('').group)
    problems.push("a fork's pull request run shares a branch's group");
  const draft = { draft: true, head: { sha: 'aaa', repo: { full_name: REPO } } };
  for (const action of ['opened', 'synchronize', 'reopened'])
    if (prRun(draft, action).group !== prRun({ ...draft, draft: false }, 'synchronize').group || !prRun(draft, action).cancel)
      problems.push(`a draft's ${action} run is not in its pull request's group for its head, as a ready pull request's is`);
  const ready = prRun({ draft: false, head: { repo: { full_name: REPO } } }, 'ready_for_review', 3);
  if (ready.group === branch('').group)
    problems.push("ready_for_review shares its branch's group, so it would cancel the run its push started");
  if (ready.group === prRun({ draft: false, head: { repo: { full_name: REPO } } }, 'ready_for_review', 4).group)
    problems.push('two ready_for_review runs share a group');
  const run = (ref, j) => resolve(text, journeysRun('workflow_dispatch', ref, j)).group;
  if (run('refs/heads/x', 'J-a') === run('refs/heads/x-J', 'a'))
    problems.push('branch `x` with `J-a` and branch `x-J` with `a` share a group: nothing splits the branch from the selection');
  // GitHub refuses to start a run whose group passes DISPATCH_GROUP_MAX characters, so the seal splits a long list into
  // runs by hand that each stay within it (journey-touch.mjs dispatchBatches), measuring each by dispatchGroup: it must be this
  // workflow's own group, or a split it prints may still not start (run 44766798876, 20 Nov 2026).
  const sel = 'J-a-01.pw.mjs J-b-02.pw.mjs';
  for (const b of ['fix/ps-3298', 'b1'])
    if (run(`refs/heads/${b}`, sel) !== dispatchGroup(b, sel))
      problems.push("journey-touch.mjs dispatchGroup is not the group a run by hand gets, so the seal's split runs may not start");
  return problems;
}

// ---- rule 8: CI review ----------------------------------------------------------------------------------------------

/** Problems with rule 8 in ci-review.yml's text, or []. */
export function reviewProblems(text) {
  if (!concurrency(text)) return ['ci-review.yml has no top-level concurrency group'];
  const problems = [];
  const at = (sha, extra) => resolve(text, prEvent('pull_request_target', 101, sha, extra));
  const opened = at('aaa', { action: 'opened' });
  const pushed = at('bbb', { action: 'synchronize' });
  const ready = at('bbb', { action: 'ready_for_review' });
  if (opened.group !== pushed.group || ready.group !== pushed.group || !pushed.cancel)
    problems.push("a push doesn't cancel the review of the head it replaced");
  if (pushed.group === at('ccc', { action: 'synchronize', number: 202 }).group) problems.push('two pull requests share a group');
  // A ready-for-review run reviews the head being merged: it waits behind a running review rather than cancelling it.
  if (ready.cancel) problems.push('a ready-for-review cancels a running review');
  // Each of these reviews the head being merged, or runs no job; in the pull request's group it could replace a push's
  // waiting review and leave the new head with none, and a re-run there of an old head's review would cancel the new one.
  const own = {
    'a title edit': at('bbb', { action: 'edited', changes: { title: { from: 'x' } } }),
    'a base change': at('bbb', { action: 'edited', changes: { base: { ref: { from: 'x' } } } }),
    'a reopen': at('bbb', { action: 'reopened' }),
    "a push's re-run": at('aaa', { action: 'synchronize', attempt: '2' }),
    "a ready-for-review's re-run": at('aaa', { action: 'ready_for_review', attempt: '2' }),
  };
  for (const [what, r] of Object.entries(own)) {
    if (r.cancel) problems.push(`${what} cancels a running review`);
    if (r.group === pushed.group) problems.push(`${what} shares the pull request's group, so a push could cancel or replace it`);
  }
  return problems;
}

// ---- rule 5: CI merge seal ----------------------------------------------------------------------------------------

/** Problems with rule 5 in merge-seal.yml's text, or []. */
export function sealProblems(text) {
  if (!concurrency(text)) return ['merge-seal.yml has no top-level concurrency group'];
  const problems = [];
  const at = (sha, extra) => resolve(text, prEvent('pull_request_target', 101, sha, extra));
  const opened = at('aaa', { action: 'opened' });
  const pushed = at('bbb', { action: 'synchronize' });
  if (opened.group !== pushed.group || !pushed.cancel) problems.push("a push doesn't cancel the seal of the head it replaced");
  if (pushed.group === at('ccc', { action: 'synchronize', number: 202 }).group) problems.push('two pull requests share a group');
  // Runs on the head being merged: an edit or a reopen joins the pull request's group (a newer one replaces it while it
  // waits, before it has a job) but never cancels a running seal; a re-run is in no group a push or an open cancels in.
  // A title or body edit runs no seal (its job is skipped, INTAFACED/project-state#1574): in the pull request's group it
  // could replace a push's waiting seal and leave the new head with none, so it keeps a group of its own.
  const edit = at('bbb', { action: 'edited', changes: { title: { from: 'x' } } });
  if (edit.cancel) problems.push('an edit cancels a running seal on the head being merged');
  if (edit.group === pushed.group) problems.push("an edit shares the pull request's group, so it could replace a push's waiting seal");
  // Arming (an input's Start the seal touches only armed pull requests, so arming seals one whose inputs already ended):
  // like an edit, a group of its own, never cancelling.
  const arm = at('bbb', { action: 'auto_merge_enabled' });
  if (arm.cancel) problems.push('an arming cancels a running seal on the head being merged');
  if (arm.group === pushed.group) problems.push("an arming shares the pull request's group, so it could replace a push's waiting seal");
  const onHead = {
    'a base change': at('bbb', { action: 'edited', changes: { base: { ref: { from: 'x' } } } }),
    'a reopen': at('bbb', { action: 'reopened' }),
  };
  for (const [what, r] of Object.entries(onHead)) {
    if (r.cancel) problems.push(`${what} cancels a running seal on the head being merged`);
    if (r.group !== pushed.group) problems.push(`${what} is not in the pull request's group, so its runs pile up on one head`);
  }
  const reruns = {
    "a push's re-run": at('bbb', { action: 'synchronize', attempt: '2' }),
    "an open's re-run": at('aaa', { action: 'opened', attempt: '3' }),
    "an edit's re-run": at('bbb', { action: 'edited', attempt: '2' }),
  };
  for (const [what, r] of Object.entries(reruns)) {
    if (r.cancel) problems.push(`${what} cancels another seal`);
    if (r.group === pushed.group) problems.push(`${what} shares the pull request's group, so a push or an open could cancel it`);
  }
  return problems;
}

// ---- rule 6: main first --------------------------------------------------------------------------------------------

/** The text of one job of a workflow (from its key to the next job key), or ''. */
function job(text, key) {
  const start = text.indexOf(`\n  ${key}:\n`);
  if (start < 0) return '';
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

/** The text of one step of a job, from its `- name:` to the next step, or ''. */
function step(jobText, name) {
  const start = jobText.indexOf(`      - name: ${name}\n`);
  if (start < 0) return '';
  const rest = jobText.slice(start);
  const next = rest.slice(1).search(/\n {6}- /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

/** Problems with rule 6 in real-app-journeys.yml's text, or []. */
export function mainFirstProblems(text) {
  const touch = job(text, 'touch');
  const wait = step(touch, "Main's journeys first");
  if (!wait) return ["real-app-journeys.yml's touch job has no step `Main's journeys first`, so branch runs queue ahead of main"];
  const problems = [];
  const cond = /\n {8}if: (.*)\n/.exec(wait)?.[1] ?? '';
  const runsOn = (ref) => cond && evaluate(cond, { github: { ref }, steps: { touch: { outputs: { mode: 'run' } } } });
  if (runsOn(MAIN)) problems.push('the main-first step runs on main, so it could hold a main run');
  if (!runsOn('refs/pull/7/merge') || !runsOn('refs/heads/b1')) problems.push('the main-first step does not run off main');
  if (!/node "\$script"/.test(wait) || !/script=\.base\/tooling\/ci\/main-first\.mjs/.test(wait))
    problems.push("the main-first step does not run the default branch's main-first.mjs");
  if (!/\n {8}continue-on-error: true\n/.test(wait)) problems.push("the main-first step's wait can fail the run");
  // It never holds a runner while it waits (the guide's CI audit, 9 Nov 2026): one read, then a deferred run runs nothing.
  const stepLimit = Number(/\n {8}timeout-minutes: (\d+)/.exec(wait)?.[1]);
  const jobLimit = Number(/\n {4}timeout-minutes: (\d+)/.exec(touch)?.[1]);
  if (!(stepLimit <= 5 && jobLimit <= 15))
    problems.push(`the touch job's limit (${jobLimit} min) or the step's (${stepLimit} min) lets a wait hold a runner`);
  if (!/\n {8}id: first\n/.test(wait)) problems.push('the main-first step has no id `first`, so its decision reaches nothing');
  if (!/\n {6}mode: \$\{\{ steps\.first\.outputs\.deferred == 'true' && 'none' \|\| steps\.touch\.outputs\.mode \}\}\n/.test(touch))
    problems.push("a deferred run's mode is not `none`, so it would still queue its shards ahead of main's");
  const defer = step(touch, `"${DEFER_MARK}"`);
  if (!defer || !/\n {8}if: steps\.first\.outputs\.deferred == 'true'\n/.test(defer))
    problems.push(`the touch job has no step "${DEFER_MARK}" run exactly when deferred, so the release can't find deferred runs`);
  // The touch job plans the shards too: no planner job of its own. The shards wait on the touch job and the build job
  // alone, so no shard holds a runner while the build runs, and no other hop sits between.
  if (job(text, 'plan') || !/\n {4}needs: \[touch, build\]\n/.test(job(text, 'journeys')))
    problems.push('the shards wait on a job other than the touch and build jobs, so every run queues for runners once more');
  // A shard that took a runner before the build ended would hold it while it waits: the shards take the build only
  // through `needs`, never by asking the API in a loop.
  if (/actions\/runs\/\$GITHUB_RUN_ID\/jobs/.test(job(text, 'journeys')))
    problems.push("a shard asks the API for the build job's state, so it holds a runner while the build runs");
  if (/\n {4}if: /.test(touch.split('\n    steps:\n')[0] ?? ''))
    problems.push('the touch job is skipped somewhere, so that run plans no shards');
  for (const key of ['build', 'journeys'])
    if (!/\n {4}if: \$\{\{ !cancelled\(\) && /.test(job(text, key)))
      problems.push(`the ${key} job doesn't start with \`!cancelled()\`, so it would not run after a touch job that says run`);
  // A touch job that never finished (GitHub dropped it, or it was cancelled) leaves its mode empty, and an empty mode
  // isn't 'none': on 9 Nov 2026 from 17:48 UTC, PR runs whose touch job GitHub never ran fell back to the whole suite
  // in 8 shards (run 42673388695, an AGENTS.md-only change). The shards and the build need a touch job that
  // succeeded, on main too: the touch job plans every run's shards.
  for (const key of ['build', 'journeys']) {
    const cond = /\n {4}if: \$\{\{ (.*) \}\}\n/.exec(job(text, key))?.[1] ?? '';
    const runs = (ref, result, mode) =>
      cond &&
      truthy(
        evaluate(cond, {
          github: { ref, event_name: ref === MAIN ? 'push' : 'workflow_dispatch' },
          needs: { touch: { result, outputs: { mode, target: '' } }, plan: { result: 'success' } },
        }),
      );
    if (runs('refs/heads/b1', 'cancelled', '') || runs('refs/heads/b1', '', '') || runs('refs/heads/b1', 'failure', ''))
      problems.push(`the ${key} job runs when the touch job didn't finish, so a dropped touch job runs the whole suite`);
    if (runs(MAIN, 'cancelled', '') || runs(MAIN, 'skipped', '')) problems.push(`the ${key} job runs on main without the touch job's plan`);
    if (!runs(MAIN, 'success', 'run') || !runs('refs/heads/b1', 'success', 'run'))
      problems.push(`the ${key} job doesn't run on main or after a touch job that says run`);
  }
  // ...and the run then fails outright, so a run that decided nothing never reads as an empty one.
  const decided = step(job(text, 'scoreboard'), 'The run decided what it runs');
  const decidedIf = /\n {8}if: (.*)\n/.exec(decided)?.[1] ?? '';
  const failsOn = (ref, result) => decidedIf && truthy(evaluate(decidedIf, { github: { ref }, needs: { touch: { result } } }));
  if (
    !decided ||
    !/\n {10}exit 1(\n|$)/.test(decided) ||
    !failsOn('refs/heads/b1', 'cancelled') ||
    !failsOn('refs/heads/b1', '') ||
    failsOn('refs/heads/b1', 'success') ||
    failsOn(MAIN, 'skipped')
  )
    problems.push("the scoreboard doesn't fail a run off main whose touch job didn't finish, so it can read as an empty run");
  // The release: on main after the planner and the build (the shards queue when both end), with the right to re-run,
  // running main-first.mjs --release.
  const release = job(text, 'release');
  const relIf = /\n {4}if: \$\{\{ (.*) \}\}\n/.exec(release)?.[1] ?? '';
  if (
    !release ||
    !/\n {4}needs: \[touch, build\]\n/.test(release) ||
    !/\n {6}actions: write/.test(release) ||
    !/main-first\.mjs --release/.test(release) ||
    !relIf.includes("github.ref == 'refs/heads/main'")
  )
    problems.push('no `release` job lets deferred runs go on main once its shards are queued, so a deferred run never runs');
  // A released re-run must not wait for main's queued shards again, or it defers every time.
  if (!/\n {10}RUN_ATTEMPT: \$\{\{ github\.run_attempt \}\}/.test(step(touch, "Main's journeys first")))
    problems.push("main-first doesn't get RUN_ATTEMPT, so a run the release let go defers again behind main's queued shards");
  // After a hand-dispatched full run, release only from one that ran: deferred dispatch runs would re-run each other.
  const after = job(text, 'release-after-dispatch');
  if (!after || !/\n {4}needs: \[touch, journeys\]\n/.test(after) || !after.includes("needs.touch.outputs.mode != 'none'"))
    problems.push('release-after-dispatch runs after a deferred run too, so deferred dispatch runs re-run each other');
  // The cap on hand-dispatched full runs: the mark main-first.mjs counts, main's copy of the script, and the flag.
  const mark = step(touch, DISPATCH_MARK);
  const markIf = /\n {8}if: (.*)\n/.exec(mark)?.[1] ?? '';
  const marks = (event, ref, target) =>
    markIf && evaluate(markIf, { github: { event_name: event, ref }, env: { JOURNEYS_TARGET: target } });
  if (
    !mark ||
    !marks('workflow_dispatch', 'refs/heads/b1', '') ||
    marks('workflow_dispatch', 'refs/heads/b1', 'J-a.pw.mjs') ||
    marks('workflow_dispatch', MAIN, '') ||
    marks('pull_request', 'refs/pull/7/merge', '')
  )
    problems.push(
      `the touch job's step "${DISPATCH_MARK}" doesn't mark exactly a hand-dispatched full run off main, so the cap can't count them`,
    );
  if (
    !/\n {10}DISPATCH_FULL: \$\{\{ github\.event_name == 'workflow_dispatch' && env\.JOURNEYS_TARGET == '' \}\}\n/.test(wait) ||
    !/\n {10}RUN_ID: \$\{\{ github\.run_id \}\}\n/.test(wait)
  )
    problems.push('the main-first step does not tell main-first.mjs a hand-dispatched full run from another, so the cap never applies');
  const base = /- uses: actions\/checkout@[^\n]*\n {8}if: (.*)\n(?: {8}.*\n)*? {10}path: \.base\n/.exec(touch)?.[1] ?? '';
  if (
    !base ||
    !evaluate(base, { github: { event_name: 'workflow_dispatch', ref: 'refs/heads/b1' } }) ||
    !evaluate(base, { github: { event_name: 'pull_request', ref: 'refs/pull/7/merge' } })
  )
    problems.push(
      "a manual run off main doesn't check out main's tooling (.base), so its branch's older main-first.mjs, without the cap, would run",
    );
  if (!new RegExp(`\n {4}name: ${PLAN_JOB.replace(/[()]/g, '\\$&')}\n`).test(text))
    problems.push(`no job is named "${PLAN_JOB}", the name main-first.mjs reads to know main's shards are queued`);
  if (!new RegExp(`\n  build:\n    name: ${BUILD_JOB}\n`).test(text))
    problems.push(`no build job is named "${BUILD_JOB}", the name main-first.mjs reads to know main's shards are not queued yet`);
  if (!new RegExp(`\n  release:\n    name: ${RELEASE_JOB}\n`).test(text))
    problems.push(`no release job is named "${RELEASE_JOB}", the name main-first.mjs reads to know main already let deferred runs go`);
  return problems;
}

// ---- rule 7: one main bisect per break ------------------------------------------------------------------------------

const bisectRun = (inputs) => ({ github: { event_name: 'workflow_dispatch', ref: 'refs/heads/main' }, inputs });

/** Problems with rule 7 in main-bisect.yml's text, or []. */
export function bisectProblems(text) {
  const problems = [];
  const group = (i) => resolve(text, bisectRun({ base: 'main', bad: 'b'.repeat(40), confirm: '', ...i }))?.group;
  for (const confirm of ['', 'true', 'settle']) {
    const a = group({ journeys: 'J-a-01#2', confirm });
    const b = group({ journeys: 'J-b-02#8', confirm });
    if (!a || a === b) problems.push(`two breaks on one commit share a group (confirm '${confirm}'): ${a}`);
    if (a !== group({ journeys: 'J-a-01#2', confirm })) problems.push(`the same break gets two groups (confirm '${confirm}')`);
  }
  if (group({ journeys: 'J-a-01#2' }) === group({ journeys: 'J-a-01#2', confirm: 'true' }))
    problems.push('a revert and its confirm share a group');
  if (resolve(text, bisectRun({ journeys: 'J-a-01#2', base: 'main', bad: 'b' }))?.cancel) problems.push('a bisect can be cancelled');
  return problems;
}

// ---- the workflows on this tree ------------------------------------------------------------------------------------

test('every workflow a pull request triggers keeps only the newest run per pull request (or is a named exception)', () => {
  const files = readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(files.length > 5, 'no workflows found');
  const covered = files.filter((f) => triggers(read(f)).some((t) => t === 'pull_request' || t === 'pull_request_target'));
  assert.ok(covered.length >= 5, `only ${covered.length} pull-request workflows found: the trigger reader is broken`);
  for (const f of PR_EXCEPTIONS) assert.ok(covered.includes(f), `PR_EXCEPTIONS names ${f}, which no pull request triggers`);
  assert.deepEqual(
    files.flatMap((f) => prProblems(f, read(f))),
    [],
  );
});

test('Real-app journeys: main is never cancelled and shares one group; a superseded branch run is cancelled', () => {
  assert.deepEqual(journeysProblems(read('real-app-journeys.yml')), []);
});

test("Real-app journeys: every run by hand the seal asks for fits GitHub's group limit, and the whole list did not", () => {
  const t = read('real-app-journeys.yml');
  // The 63 files the seal of #9250 named on 20 Nov 2026 (its run 44764722293), which failed to start as one run.
  const files = `J-agents-12 J-campaigns-18 J-cex-spot-01 J-cex-spot-17 J-charts-desk-04-venue J-charts-desk-04 J-charts-desk-05
    J-charts-desk-09-quota J-charts-desk-09 J-charts-desk-10 J-copy-bots-otc-10 J-derivatives-02-venue J-derivatives-02
    J-derivatives-03 J-derivatives-07 J-derivatives-17 J-derivatives-21 J-derivatives-28 J-developer-03-detail J-developer-03
    J-developer-06 J-developer-15 J-dex-protocol-01 J-dex-protocol-08 J-dex-protocol-11 J-dex-protocol-13 J-dex-protocol-20
    J-home-ia-01-venue J-home-ia-01 J-home-ia-06 J-home-ia-11 J-identity-01 J-merchant-02-payouts J-merchant-02 J-merchant-04
    J-more-catalogue-15 J-ops-console-01-announcements J-ops-console-01-health J-ops-console-01-maintenance
    J-ops-console-01-ops-room J-ops-console-01-search J-ops-console-01-service-page J-ops-console-01-settings J-ops-console-01
    J-ops-console-22 J-ops-console-27 J-p2p-01 J-pay-03-qr J-pay-03 J-portfolio-01-venue J-portfolio-01 J-portfolio-02-venue
    J-portfolio-02 J-portfolio-03-venue J-portfolio-03 J-portfolio-04-venue J-portfolio-04 J-support-public-12
    J-support-public-19 J-wallet-01 J-wallet-09 J-wallet-13 J-wallet-22`
    .split(/\s+/)
    .map((f) => `${f}.pw.mjs`);
  assert.equal(files.length, 63);
  const group = (branch, list) => resolve(t, journeysRun('workflow_dispatch', `refs/heads/${branch}`, list.join(' '))).group;
  // Planted: the old instruction, one run of the whole list, is past the limit (it ended with no jobs).
  assert.ok(group('fix/ps-3298', files).length > DISPATCH_GROUP_MAX);
  for (const branch of ['fix/ps-3298', 'b1', `j/${'x'.repeat(120)}`]) {
    const batches = dispatchBatches(branch, files);
    assert.deepEqual(batches.flat(), files, `${branch}: every file once, in order`);
    for (const b of batches) assert.ok(group(branch, b).length <= DISPATCH_GROUP_MAX, `${branch}: ${group(branch, b).length}`);
    // As few runs as fit: no two neighbouring runs would fit as one.
    for (let i = 1; i < batches.length; i++)
      assert.ok(group(branch, [...batches[i - 1], ...batches[i]]).length > DISPATCH_GROUP_MAX, `${branch}: runs ${i - 1} and ${i}`);
  }
  // A short list stays one run, as before.
  assert.deepEqual(dispatchBatches('b1', files.slice(0, 3)), [files.slice(0, 3)]);
});

test("planted: a dispatchGroup that is not the workflow's group fails", () => {
  const t = read('real-app-journeys.yml');
  const longer = t.replace("format('real-app-journeys-{0}:{1}'", "format('real-app-journeys-by-hand-{0}:{1}'");
  assert.notEqual(longer, t);
  assert.ok(journeysProblems(longer).some((p) => /dispatchGroup is not the group/.test(p)));
});

const ciRun = (event_name, ref, run_attempt = '1') => ({
  github: { workflow: 'CI', repository: REPO, event_name, ref, run_id: Math.random(), run_attempt },
  inputs: {},
});

/**
 * Problems with CI's main runs in ci.yml's text, or []. A main run is never cancelled, and a re-run of a red main run
 * (Main trust's attempt 2) is in no group a later main run joins: GitHub keeps one waiting run per group and the next
 * push replaces it, so in the shared group every re-run was cancelled and no red was ever confirmed (23 Nov 2026).
 */
export function ciProblems(text) {
  const problems = [];
  const first = ['push', 'workflow_dispatch'].map((e) => resolve(text, ciRun(e, MAIN)));
  if (first.some((r) => r.cancel)) problems.push('a CI run on main could be cancelled');
  const rerun = resolve(text, ciRun('push', MAIN, '2'));
  if (rerun.cancel) problems.push('a re-run of a main run could cancel another main run');
  if (first.some((r) => r.group === rerun.group)) problems.push('a re-run of a red main run waits in the group the next main run joins');
  if (rerun.group === resolve(text, ciRun('push', MAIN, '2')).group) problems.push('two main re-runs share one group');
  const pr = (n, attempt, sha = 'x') => {
    const ctx = prEvent('pull_request', n, sha, { attempt });
    return resolve(text, { ...ctx, github: { ...ctx.github, workflow: 'CI' } });
  };
  if (pr(7, '1').group !== 'CI-refs/pull/7/merge:x' || pr(7, '2').group !== 'CI-refs/pull/7/merge:x')
    problems.push(
      "a pull request's CI left its group CI-refs/pull/<n>/merge:<head>, which journey-seal.mjs relies on (a re-run joins its head's run)",
    );
  // project-state#4147: a bug's check pushed alone, red, then its fix: the fix's push must not cancel the check's run.
  if (pr(7, '1', 'test-only').group === pr(7, '1', 'fix').group)
    problems.push('a push to a pull request cancels CI on the head before it, so a check pushed red first never shows it');
  return problems;
}

test("CI: a run on main is never cancelled, and a red main run's re-run is never cancelled by the next merge", () => {
  assert.deepEqual(ciProblems(read('ci.yml')), []);
});

test("planted: yesterday's CI group (one per ref, re-runs included) fails", () => {
  const t = read('ci.yml');
  const old = t.replace(concurrency(t).group, '${{ github.workflow }}-${{ github.ref }}');
  assert.notEqual(old, t);
  assert.ok(ciProblems(old).some((p) => /waits in the group the next main run joins/.test(p)));
  // project-state#4147, the old group on pull requests (one per ref): the fix's push cancelled the red-first run.
  const perRef = t.replace(
    concurrency(t).group,
    "${{ (github.ref != 'refs/heads/main' || github.run_attempt == '1') && format('{0}-{1}', github.workflow, github.ref) || format('{0}-rerun-{1}', github.workflow, github.run_id) }}",
  );
  assert.notEqual(perRef, t);
  assert.ok(ciProblems(perRef).some((p) => /cancels CI on the head before it/.test(p)));
  const always = t.replace(`cancel-in-progress: ${concurrency(t).cancel}`, 'cancel-in-progress: true');
  assert.notEqual(always, t);
  assert.ok(ciProblems(always).some((p) => /could be cancelled/.test(p)));
});

test("CI merge seal: a push cancels the older head's seal; edits, reopens and re-runs are never cancelled and cancel nothing", () => {
  assert.deepEqual(sealProblems(read('merge-seal.yml')), []);
});

test("CI review: a push cancels the older head's review; edits, reopens and re-runs are never cancelled and cancel nothing", () => {
  assert.deepEqual(reviewProblems(read('ci-review.yml')), []);
});

test("planted: yesterday's review (one group per head, never cancelled), and one where every run joins the group, fail rules 1 and 8", () => {
  const t = read('ci-review.yml');
  const c = concurrency(t);
  const old = t
    .replace(
      c.group,
      'ci-review-${{ github.event.pull_request.number }}-${{ github.event.pull_request.base.ref }}-${{ github.event.pull_request.head.sha }}',
    )
    .replace(`cancel-in-progress: ${c.cancel}`, 'cancel-in-progress: false');
  assert.notEqual(old, t);
  assert.match(prProblems('ci-review.yml', old).join(), /land in different groups/);
  assert.ok(reviewProblems(old).some((p) => /a push doesn't cancel/.test(p)));
  const all = t
    .replace(c.group, 'ci-review-pr-${{ github.event.pull_request.number }}')
    .replace(`cancel-in-progress: ${c.cancel}`, 'cancel-in-progress: true');
  const p = reviewProblems(all);
  for (const what of ['a title edit', 'a base change', 'a reopen', "a push's re-run", 'a ready-for-review cancels'])
    assert.ok(
      p.some((x) => x.startsWith(what)),
      `${what}: ${p}`,
    );
  // Keyed on the event alone (no run_attempt), a re-run of an old head's review joins the group and cancels the new head's.
  const noAttempt = t.replaceAll("github.run_attempt == '1' && ", '');
  assert.notEqual(noAttempt, t);
  assert.ok(reviewProblems(noAttempt).some((x) => x.startsWith("a push's re-run cancels")));
});

test("Real-app journeys: a run off main waits for main's jobs to get runners, and never fails or holds main", () => {
  assert.deepEqual(mainFirstProblems(read('real-app-journeys.yml')), []);
});

test('Main bisect: two breaks on one main commit each get their own group, and a bisect is never cancelled', () => {
  assert.deepEqual(bisectProblems(read('main-bisect.yml')), []);
});

// ---- planted faults ------------------------------------------------------------------------------------------------

const drop = (text) => text.replace(/^concurrency:\n(?:[ #].*\n|\n)*/m, '');

test('planted: a pull-request workflow without its concurrency group fails rule 1', () => {
  assert.ok(concurrency(read('pr-checks.yml')), 'pr-checks.yml has a group to remove');
  assert.match(prProblems('pr-checks.yml', drop(read('pr-checks.yml')))[0], /no top-level concurrency group/);
});

test('planted: a pull-request workflow that never cancels, or keys on the base ref, fails rule 1', () => {
  const t = read('pr-checks.yml');
  const never = t.replace("cancel-in-progress: ${{ github.event_name == 'pull_request' }}", 'cancel-in-progress: false');
  assert.notEqual(never, t);
  assert.match(prProblems('pr-checks.yml', never).join(), /doesn't cancel/);
  const target = `on:\n  pull_request_target:\n\nconcurrency:\n  group: x-\${{ github.ref }}\n  cancel-in-progress: true\n`;
  assert.match(prProblems('x.yml', target).join(), /share a group/);
});

test('planted: a main journeys run that could be cancelled fails rule 2', () => {
  const t = read('real-app-journeys.yml');
  const c = concurrency(t);
  const planted = t.replace(`cancel-in-progress: ${c.cancel}`, 'cancel-in-progress: true');
  assert.notEqual(planted, t);
  assert.ok(journeysProblems(planted).some((p) => /OWNER 206/.test(p)));
});

test("planted: today's branch rule (a newer branch run waits) and a missing selection key fail rule 3", () => {
  const t = read('real-app-journeys.yml');
  const c = concurrency(t);
  const waits = t.replace(`cancel-in-progress: ${c.cancel}`, 'cancel-in-progress: false');
  assert.ok(journeysProblems(waits).some((p) => /does not cancel the superseded/.test(p)));
  const noInput = t.replace(
    c.group,
    "${{ github.ref == 'refs/heads/main' && 'real-app-journeys-main' || format('real-app-journeys-{0}', github.ref) }}",
  );
  assert.ok(journeysProblems(noInput).some((p) => /selections/.test(p)));
});

test("planted: an arming in the pull request's group (the group before #1574's Start the seal) fails rule 5", () => {
  const t = read('merge-seal.yml');
  const before = t.replace(
    "((github.event.action != 'edited' && github.event.action != 'auto_merge_enabled') || github.event.changes.base)",
    "(github.event.action != 'edited' || github.event.changes.base)",
  );
  assert.notEqual(before, t);
  assert.ok(sealProblems(before).some((x) => x.startsWith('an arming shares')));
});

test('the evaluator reads the expressions it is used on', () => {
  assert.equal(
    evaluate("github.ref == 'refs/heads/main' && 'm' || format('b-{0}', github.ref)", { github: { ref: 'refs/heads/x' } }),
    'b-refs/heads/x',
  );
  assert.equal(evaluate("github.ref != 'refs/heads/main'", { github: { ref: 'refs/heads/main' } }), false);
  assert.equal(evaluate('!(a.b)', { a: { b: '' } }), true);
  assert.equal(interpolate('g-${{ a }}-${{ b.c }}', { a: 1, b: { c: 'z' } }), 'g-1-z');
});

test('planted: branch `x` + `J-a` and branch `x-J` + `a` in one group fail rule 3', () => {
  const t = read('real-app-journeys.yml');
  const dash = t.replace("format('real-app-journeys-{0}:{1}'", "format('real-app-journeys-{0}-{1}'");
  assert.notEqual(dash, t);
  assert.ok(journeysProblems(dash).some((p) => /share a group: nothing splits/.test(p)));
});

test("planted: yesterday's seal (never cancelled), and one where every run joins the pull request's group, fail rules 1 and 5", () => {
  const t = read('merge-seal.yml');
  const c = concurrency(t);
  const old = t.replace(c.group, 'merge-seal-${{ github.run_id }}').replace(`cancel-in-progress: ${c.cancel}`, 'cancel-in-progress: false');
  assert.notEqual(old, t);
  assert.match(prProblems('merge-seal.yml', old).join(), /doesn't cancel/);
  assert.ok(sealProblems(old).some((p) => /a push doesn't cancel/.test(p)));
  const all = t
    .replace(c.group, 'merge-seal-pr-${{ github.event.pull_request.number }}')
    .replace(`cancel-in-progress: ${c.cancel}`, 'cancel-in-progress: true');
  const p = sealProblems(all);
  for (const what of ['a base change', 'a reopen', "a push's re-run"])
    assert.ok(
      p.some((x) => x.startsWith(`${what} `)),
      `${what}: ${p}`,
    );
  assert.ok(
    p.some((x) => x.startsWith('an edit shares')),
    `an edit in the group: ${p}`,
  );
  // Keyed on the event alone (no run_attempt), a re-run of an old head's push joins the group and cancels the new head's seal.
  const noAttempt = t.replaceAll("github.run_attempt == '1' && ", '');
  assert.notEqual(noAttempt, t);
  assert.ok(sealProblems(noAttempt).some((x) => x.startsWith("a push's re-run ")));
});

test('planted: a main-first step that runs on main, can fail the run, outlives its job, or reads a renamed planner, fails rule 6', () => {
  const t = read('real-app-journeys.yml');
  const onMain = t.replace(
    "if: github.ref != 'refs/heads/main' && steps.touch.outputs.mode == 'run'",
    "if: steps.touch.outputs.mode == 'run'",
  );
  assert.notEqual(onMain, t);
  assert.ok(mainFirstProblems(onMain).some((p) => /runs on main/.test(p)));
  const hard = t.replace(/(- name: Main's journeys first\n(?: {8}.*\n)*?) {8}continue-on-error: true\n/, '$1');
  assert.notEqual(hard, t);
  assert.ok(mainFirstProblems(hard).some((p) => /can fail the run/.test(p)));
  // A wait that holds a runner (the old 30- or 175-minute step) fails: main-first reads once and defers.
  const holds = t.replace(/(- name: Main's journeys first\n(?: {8}.*\n)*? {8})timeout-minutes: \d+/, '$1timeout-minutes: 175');
  assert.notEqual(holds, t);
  assert.ok(mainFirstProblems(holds).some((p) => /lets a wait hold a runner/.test(p)));
  const longJob = t.replace(/(\n  touch:\n(?: {4}.*\n)*? {4})timeout-minutes: \d+/, '$1timeout-minutes: 180');
  assert.notEqual(longJob, t);
  assert.ok(mainFirstProblems(longJob).some((p) => /lets a wait hold a runner/.test(p)));
  const runsDeferred = t.replace(
    "mode: ${{ steps.first.outputs.deferred == 'true' && 'none' || steps.touch.outputs.mode }}",
    'mode: ${{ steps.touch.outputs.mode }}',
  );
  assert.notEqual(runsDeferred, t);
  assert.ok(mainFirstProblems(runsDeferred).some((p) => /still queue its shards/.test(p)));
  const noDefer = t.replace(`- name: "${DEFER_MARK}"`, '- name: Something');
  assert.notEqual(noDefer, t);
  assert.ok(mainFirstProblems(noDefer).some((p) => /release can't find/.test(p)));
  const touchOffMain = t.replace(
    '    name: What this run runs\n',
    "    name: What this run runs\n    if: github.ref != 'refs/heads/main'\n",
  );
  assert.notEqual(touchOffMain, t);
  assert.ok(mainFirstProblems(touchOffMain).some((p) => /plans no shards/.test(p)));
  const planHop = t.replace(/(\n  journeys:\n(?: {4}.*\n)*? {4})needs: \[touch, build\]/, '$1needs: [touch, build, plan]');
  assert.notEqual(planHop, t);
  assert.ok(mainFirstProblems(planHop).some((p) => /once more/.test(p)));
  // The shape this replaced: shards needing the touch job alone, polling the API for the build.
  const pollBuild = t
    .replace(/(\n  journeys:\n(?: {4}.*\n)*? {4})needs: \[touch, build\]/, '$1needs: [touch]')
    .replace(
      "      - name: Download the run's build\n",
      '      - name: Wait\n        run: gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs"\n      - name: Download the run\'s build\n',
    );
  assert.notEqual(pollBuild, t);
  assert.ok(mainFirstProblems(pollBuild).some((p) => /once more/.test(p)));
  assert.ok(mainFirstProblems(pollBuild).some((p) => /holds a runner while the build runs/.test(p)));
  const releaseEarly = t.replace(/(\n  release:\n(?: {4}.*\n)*? {4})needs: \[touch, build\]/, '$1needs: [touch]');
  assert.notEqual(releaseEarly, t);
  assert.ok(mainFirstProblems(releaseEarly).some((p) => /never runs/.test(p)));
  const noRelease = t.replace('run: node .base/tooling/ci/main-first.mjs --release', 'run: node .base/tooling/ci/main-first.mjs');
  assert.notEqual(noRelease, t);
  assert.ok(mainFirstProblems(noRelease).some((p) => /never runs/.test(p)));
  const noAttempt = t.replace(/\n {10}RUN_ATTEMPT: .*/, '');
  assert.notEqual(noAttempt, t);
  assert.ok(mainFirstProblems(noAttempt).some((p) => /defers again/.test(p)));
  const afterDeferred = t.replace(" && needs.touch.outputs.mode != 'none' }}", ' }}');
  assert.notEqual(afterDeferred, t);
  assert.ok(mainFirstProblems(afterDeferred).some((p) => /re-run each other/.test(p)));
  for (const key of ['build', 'journeys']) {
    const failOpen = t.replace(
      new RegExp(`(\\n  ${key}:\\n(?: {4}.*\\n|\\n)*? {4}if: \\$\\{\\{ !cancelled\\(\\) && )needs\\.touch\\.result == 'success' && `),
      '$1',
    );
    assert.notEqual(failOpen, t, key);
    assert.ok(
      mainFirstProblems(failOpen).some((p) => p.startsWith(`the ${key} job runs when the touch job didn't finish`)),
      key,
    );
  }
  const quiet = t.replace(
    "if: github.ref != 'refs/heads/main' && needs.touch.result != 'success'",
    "if: github.ref != 'refs/heads/main' && needs.touch.result == 'failure'",
  );
  assert.notEqual(quiet, t);
  assert.ok(mainFirstProblems(quiet).some((p) => /can read as an empty run/.test(p)));
  const noMark = t.replace(`- name: ${DISPATCH_MARK}\n`, '- name: Something\n');
  assert.notEqual(noMark, t);
  assert.ok(mainFirstProblems(noMark).some((p) => /can't count them/.test(p)));
  const anyDispatch = t.replace(
    "github.ref != 'refs/heads/main' && env.JOURNEYS_TARGET == ''\n        run: echo",
    "github.ref != 'refs/heads/main'\n        run: echo",
  );
  assert.notEqual(anyDispatch, t);
  assert.ok(mainFirstProblems(anyDispatch).some((p) => /can't count them/.test(p)));
  const noFlag = t.replace(/\n {10}DISPATCH_FULL: .*\n/, '\n');
  assert.notEqual(noFlag, t);
  assert.ok(mainFirstProblems(noFlag).some((p) => /cap never applies/.test(p)));
  const prBase = t.replace(
    "if: github.event_name == 'pull_request' || (github.event_name == 'workflow_dispatch' && github.ref != 'refs/heads/main')",
    "if: github.event_name == 'pull_request'",
  );
  assert.notEqual(prBase, t);
  assert.ok(mainFirstProblems(prBase).some((p) => /\.base/.test(p)));
  const renamed = t.replace('\n    name: What this run runs\n', '\n    name: Plan the shards\n');
  assert.notEqual(renamed, t);
  assert.ok(mainFirstProblems(renamed).some((p) => /What this run runs/.test(p)));
  assert.match(mainFirstProblems(t.replace("- name: Main's journeys first", '- name: Something else'))[0], /no step/);
});

test("planted: yesterday's main bisect group (one per red commit, steps only on a settle) fails rule 7", () => {
  const old = read('main-bisect.yml').replace(
    /^  group: .*$/m,
    "  group: ${{ inputs.journeys != '' && format('main-bisect-journeys{0}-{1}-{2}{3}', inputs.confirm == 'true' && '-confirm' || inputs.confirm == 'settle' && '-settle' || '', inputs.base, inputs.bad, inputs.confirm == 'settle' && format('-{0}', inputs.journeys) || '') || 'main-bisect' }}",
  );
  assert.deepEqual(bisectProblems(old), [
    "two breaks on one commit share a group (confirm ''): main-bisect-journeys-main-" + 'b'.repeat(40),
    "two breaks on one commit share a group (confirm 'true'): main-bisect-journeys-confirm-main-" + 'b'.repeat(40),
  ]);
});

// #9283: GitHub starts no run whose group passes 400 characters, and main-bisect.yml's journeys group holds its steps.
// 30 steps of real journey ids, as one wide red on main would name them.
const WIDE_JOURNEYS = `J-ops-console-01 J-ops-console-22 J-ops-console-27 J-charts-desk-09 J-derivatives-02 J-portfolio-03
  J-merchant-02 J-support-public-19 J-more-catalogue-15 J-dex-protocol-20`
  .trim()
  .split(/\s+/);
const WIDE_STEPS = WIDE_JOURNEYS.flatMap((j) => [`${j}#2`, `${j}#11`, `${j}#14`]);

/** The main-bisect.yml dispatches `journeys-revert.mjs settle` makes for `steps`, run as its job runs it, with GitHub
 *  answered by a stub (main's head, and 204 to every dispatch). */
function settleDispatches(steps, { failAfter = Infinity } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bisect-groups-'));
  const stub = join(dir, 'stub.mjs');
  writeFileSync(
    stub,
    `globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.endsWith('/commits/main')) return new Response(JSON.stringify({ sha: '${'c'.repeat(40)}' }), { status: 200 });
      if (u.includes('/main-bisect.yml/dispatches')) {
        globalThis.sent = (globalThis.sent ?? 0) + 1;
        if (globalThis.sent > ${failAfter}) return new Response('{}', { status: 500 });
        process.stderr.write('DISPATCH ' + init.body + '\\n');
        return new Response(null, { status: 204 });
      }
      if (u.includes('/search/issues')) return new Response(JSON.stringify({ items: [] }), { status: 200 });
      if (u.endsWith('/issues') && init.method === 'POST') {
        process.stderr.write('ISSUE ' + JSON.parse(init.body).title + '\\n');
        return new Response(JSON.stringify({ number: 1 }), { status: 201 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    };`,
  );
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, join('tooling', 'ci', 'journeys-revert.mjs'), 'settle'], {
    // GH_TOKEN is a placeholder: every call goes to the stub above.
    env: {
      PATH: process.env.PATH,
      GH_TOKEN: 'TEST',
      GITHUB_REPOSITORY: REPO,
      STEPS: steps.join(','),
      RED_RUN: '46268415359',
      REASON: 'TEST',
    },
    encoding: 'utf8',
  });
  const err = String(run.stderr ?? '');
  settleDispatches.last = run;
  return err
    .split('\n')
    .filter((l) => l.startsWith('DISPATCH '))
    .map((l) => JSON.parse(l.slice('DISPATCH '.length)).inputs);
}

test("Main bisect: a wide red's settle starts runs that each fit GitHub's group limit, every step once", () => {
  const t = read('main-bisect.yml');
  const group = (inputs) => resolve(t, bisectRun(inputs)).group;
  const runs = settleDispatches(WIDE_STEPS);
  assert.ok(runs.length >= 1, 'settle dispatched nothing');
  // Planted: the whole list in one run is past the limit (it would end with no jobs).
  assert.ok(group({ ...runs[0], journeys: WIDE_STEPS.join(',') }).length > DISPATCH_GROUP_MAX);
  for (const r of runs) assert.ok(group(r).length <= DISPATCH_GROUP_MAX, `a run's group is ${group(r).length} characters`);
  assert.deepEqual(runs.flatMap((r) => r.journeys.split(',')).sort(), [...WIDE_STEPS].sort(), 'every step once');
});

test('Main bisect: a settle whose second run fails to start names the steps that did start and fails its job', () => {
  const runs = settleDispatches(WIDE_STEPS, { failAfter: 1 });
  const { status, stdout, stderr } = settleDispatches.last;
  assert.equal(runs.length, 1);
  assert.ok(runs[0].journeys.split(',').length < WIDE_STEPS.length, 'the wide list is one run: nothing was left to fail');
  assert.match(stdout, new RegExp(`Started the settle run: ${runs[0].journeys.split(',').join(', ').replace(/[#]/g, '\\$&')} run alone`));
  assert.equal(status, 1, 'a step whose run did not start fails the job');
  assert.doesNotMatch(stderr, /✖ journeys-revert/, 'the job ends by its own return, not a throw');
  // Each journey whose run did not start gets its break issue; none whose run started does.
  const started = new Set(runs[0].journeys.split(',').map((x) => x.split('#')[0]));
  const issues = stderr.split('\n').filter((l) => l.startsWith('ISSUE '));
  for (const j of WIDE_JOURNEYS)
    assert.equal(
      issues.some((l) => new RegExp(`\\b${j}\\b`).test(l)),
      !started.has(j),
      `${j}: ${started.has(j) ? 'started, yet got a break issue' : 'did not start, and got no break issue'}`,
    );
});

test("Main bisect: every run a journeys red starts fits GitHub's group limit, a journey's steps together, as few as fit", () => {
  const t = read('main-bisect.yml');
  const bad = 'b'.repeat(40);
  const group = (inputs) => resolve(t, bisectRun(inputs)).group;
  assert.equal(revert.BISECT_GROUP_MAX, DISPATCH_GROUP_MAX);
  for (const mode of [{}, { confirm: true, revertPr: 11599 }, { settle: true }]) {
    const runs = revert.bisectDispatches({ good: 'a'.repeat(40), bad, steps: WIDE_STEPS, redRun: 46268415359, ...mode });
    const label = JSON.stringify(mode);
    assert.ok(group({ ...runs[0], journeys: WIDE_STEPS.join(',') }).length > DISPATCH_GROUP_MAX, label);
    assert.deepEqual(
      runs.flatMap((r) => r.journeys.split(',')),
      WIDE_STEPS,
      `${label}: every step once, in order`,
    );
    for (const r of runs) {
      assert.equal(revert.bisectGroup(r), group(r), `${label}: bisectGroup is not the workflow's group`);
      assert.ok(group(r).length <= DISPATCH_GROUP_MAX, `${label}: ${group(r).length}`);
      assert.deepEqual({ ...r, journeys: '' }, { ...runs[0], journeys: '' }, `${label}: every run keeps the other inputs`);
    }
    // A journey's steps stay in one run, so a settle opens one regression issue per journey.
    for (const j of WIDE_JOURNEYS)
      assert.equal(runs.filter((r) => r.journeys.split(',').some((x) => x.startsWith(`${j}#`))).length, 1, `${label}: ${j}`);
    // As few runs as fit: no two neighbouring runs would fit as one.
    for (let i = 1; i < runs.length; i++)
      assert.ok(group({ ...runs[i], journeys: `${runs[i - 1].journeys},${runs[i].journeys}` }).length > DISPATCH_GROUP_MAX, label);
  }
  // A short list stays one run, as before.
  assert.equal(revert.bisectDispatches({ good: 'a'.repeat(40), bad, steps: WIDE_STEPS.slice(0, 3), redRun: 1 }).length, 1);
});

test("planted: a pull request's journeys run in its branch's group (cancelled by the next push), or no stop step, fails rule 3", () => {
  const t = read('real-app-journeys.yml');
  const pr =
    "|| github.event_name == 'pull_request' && format('real-app-journeys-pr-{0}:{1}', github.event.pull_request.number, github.event.pull_request.head.sha) ";
  assert.ok(t.includes(pr));
  // Before #11076: every push's run joined its branch's group and cancelled the run before it.
  assert.ok(journeysProblems(t.replace(pr, '')).some((p) => /a push cancels the pull request's run before it/.test(p)));
  // No stop job, or one that runs the pull request's own script, fails.
  const job = '\n  stop:\n';
  assert.ok(t.includes(job));
  assert.ok(journeysProblems(t.replace(job, '\n  stopped:\n')).some((p) => /does not stop this pull request's superseded runs/.test(p)));
  const own = 'node .base/tooling/ci/journey-touch.mjs --carried)';
  assert.ok(t.includes(own));
  assert.ok(
    journeysProblems(t.replace(own, 'node tooling/ci/journey-touch.mjs --carried)')).some((p) =>
      /does not stop this pull request's superseded runs/.test(p),
    ),
  );
  // Planted (#11098 review): the write back on the touch job, which can run the pull request's own scripts.
  const readOnly = "      actions: read # main's runs, for the touched-journeys map's age";
  assert.ok(t.includes(readOnly));
  assert.ok(
    journeysProblems(t.replace(readOnly, "      actions: write # main's runs, for the touched-journeys map's age")).some((p) =>
      /the touch job, which can run the pull request's own scripts, holds actions: write/.test(p),
    ),
  );
});
