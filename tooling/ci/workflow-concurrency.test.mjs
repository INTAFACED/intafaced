import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BUILD_JOB, DEFER_MARK, DISPATCH_MARK, PLAN_JOB, RELEASE_JOB } from './main-first.mjs';
import { DISPATCH_GROUP_MAX, dispatchBatches, dispatchGroup } from './journey-touch.mjs';
import * as revert from './journeys-revert.mjs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { loadYaml } from './workflow-writes.mjs';

const YAML = await loadYaml();
const DIR = join(process.cwd(), '.github', 'workflows');
const read = (f) => readFileSync(join(DIR, f), 'utf8');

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

export function triggers(text) {
  return (block(text, 'on') ?? []).filter((l) => /^ {2}[a-z_]+:/.test(l)).map((l) => l.trim().split(':')[0]);
}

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

export function interpolate(raw, ctx) {
  if (raw === undefined) return undefined;
  const lone = raw.match(/^\$\{\{([\s\S]*)\}\}$/);
  if (lone && !lone[1].includes('}}')) return evaluate(lone[1], ctx);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return raw.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, e) => str(evaluate(e, ctx)));
}

export function resolve(text, ctx) {
  const c = concurrency(text);
  if (!c) return null;
  return { group: interpolate(c.group, ctx), cancel: truthy(interpolate(c.cancel, ctx) ?? false) };
}

const REPO = 'INTAFACED/intafaced';
const prEvent = (event_name, n, sha, extra = {}) => ({
  github: {
    workflow: 'W',
    repository: REPO,
    event_name,
    run_id: Math.random(),
    run_attempt: extra.attempt ?? '1',
    ref: event_name === 'pull_request' ? `refs/pull/${n}/merge` : 'refs/heads/main',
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

export const PR_EXCEPTIONS = new Set(['real-app-journeys.yml', 'ci.yml']);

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

const journeysRun = (event_name, ref, journeys = '') => ({
  github: { workflow: 'Real-app journeys', repository: REPO, event_name, ref, run_id: Math.random() },
  inputs: { journeys },
});
const MAIN = 'refs/heads/main';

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
  // External: GitHub refuses to start a run whose group passes DISPATCH_GROUP_MAX characters, so the seal splits a long list into
  // runs by hand that each stay within it (journey-touch.mjs dispatchBatches), measuring each by dispatchGroup: it must be this
  // workflow's own group, or a split it prints may still not start (run 44766798876, 20 Nov 2026).
  const sel = 'J-a-01.pw.mjs J-b-02.pw.mjs';
  for (const b of ['fix/ps-3298', 'b1'])
    if (run(`refs/heads/${b}`, sel) !== dispatchGroup(b, sel))
      problems.push("journey-touch.mjs dispatchGroup is not the group a run by hand gets, so the seal's split runs may not start");
  return problems;
}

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
  if (ready.cancel) problems.push('a ready-for-review cancels a running review');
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

export function sealProblems(text) {
  if (!concurrency(text)) return ['merge-seal.yml has no top-level concurrency group'];
  const problems = [];
  const at = (sha, extra) => resolve(text, prEvent('pull_request_target', 101, sha, extra));
  const opened = at('aaa', { action: 'opened' });
  const pushed = at('bbb', { action: 'synchronize' });
  if (opened.group !== pushed.group || !pushed.cancel) problems.push("a push doesn't cancel the seal of the head it replaced");
  if (pushed.group === at('ccc', { action: 'synchronize', number: 202 }).group) problems.push('two pull requests share a group');
  const edit = at('bbb', { action: 'edited', changes: { title: { from: 'x' } } });
  if (edit.cancel) problems.push('an edit cancels a running seal on the head being merged');
  if (edit.group === pushed.group) problems.push("an edit shares the pull request's group, so it could replace a push's waiting seal");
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

function job(text, key) {
  const start = text.indexOf(`\n  ${key}:\n`);
  if (start < 0) return '';
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

function step(jobText, name) {
  const start = jobText.indexOf(`      - name: ${name}\n`);
  if (start < 0) return '';
  const rest = jobText.slice(start);
  const next = rest.slice(1).search(/\n {6}- /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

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
  if (job(text, 'plan') || !/\n {4}needs: \[touch, build\]\n/.test(job(text, 'journeys')))
    problems.push('the shards wait on a job other than the touch and build jobs, so every run queues for runners once more');
  if (/actions\/runs\/\$GITHUB_RUN_ID\/jobs/.test(job(text, 'journeys')))
    problems.push("a shard asks the API for the build job's state, so it holds a runner while the build runs");
  if (/\n {4}if: /.test(touch.split('\n    steps:\n')[0] ?? ''))
    problems.push('the touch job is skipped somewhere, so that run plans no shards');
  for (const key of ['build', 'journeys'])
    if (!/\n {4}if: \$\{\{ !cancelled\(\) && /.test(job(text, key)))
      problems.push(`the ${key} job doesn't start with \`!cancelled()\`, so it would not run after a touch job that says run`);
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
  if (!/\n {10}RUN_ATTEMPT: \$\{\{ github\.run_attempt \}\}/.test(step(touch, "Main's journeys first")))
    problems.push("main-first doesn't get RUN_ATTEMPT, so a run the release let go defers again behind main's queued shards");
  const after = job(text, 'release-after-dispatch');
  if (!after || !/\n {4}needs: \[touch, journeys\]\n/.test(after) || !after.includes("needs.touch.outputs.mode != 'none'"))
    problems.push('release-after-dispatch runs after a deferred run too, so deferred dispatch runs re-run each other');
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

const bisectRun = (inputs) => ({ github: { event_name: 'workflow_dispatch', ref: 'refs/heads/main' }, inputs });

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
  assert.ok(group('fix/ps-3298', files).length > DISPATCH_GROUP_MAX);
  for (const branch of ['fix/ps-3298', 'b1', `j/${'x'.repeat(120)}`]) {
    const batches = dispatchBatches(branch, files);
    assert.deepEqual(batches.flat(), files, `${branch}: every file once, in order`);
    for (const b of batches) assert.ok(group(branch, b).length <= DISPATCH_GROUP_MAX, `${branch}: ${group(branch, b).length}`);
    for (let i = 1; i < batches.length; i++)
      assert.ok(group(branch, [...batches[i - 1], ...batches[i]]).length > DISPATCH_GROUP_MAX, `${branch}: runs ${i - 1} and ${i}`);
  }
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
 * External: Problems with CI's main runs in ci.yml's text, or []. A main run is never cancelled, and a re-run of a red main run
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

// External: #9283: GitHub starts no run whose group passes 400 characters, and main-bisect.yml's journeys group holds its steps.
// 30 steps of real journey ids, as one wide red on main would name them.
const WIDE_JOURNEYS = `J-ops-console-01 J-ops-console-22 J-ops-console-27 J-charts-desk-09 J-derivatives-02 J-portfolio-03
  J-merchant-02 J-support-public-19 J-more-catalogue-15 J-dex-protocol-20`
  .trim()
  .split(/\s+/);
const WIDE_STEPS = WIDE_JOURNEYS.flatMap((j) => [`${j}#2`, `${j}#11`, `${j}#14`]);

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
    for (const j of WIDE_JOURNEYS)
      assert.equal(runs.filter((r) => r.journeys.split(',').some((x) => x.startsWith(`${j}#`))).length, 1, `${label}: ${j}`);
    for (let i = 1; i < runs.length; i++)
      assert.ok(group({ ...runs[i], journeys: `${runs[i - 1].journeys},${runs[i].journeys}` }).length > DISPATCH_GROUP_MAX, label);
  }
  assert.equal(revert.bisectDispatches({ good: 'a'.repeat(40), bad, steps: WIDE_STEPS.slice(0, 3), redRun: 1 }).length, 1);
});

test("planted: a pull request's journeys run in its branch's group (cancelled by the next push), or no stop step, fails rule 3", () => {
  const t = read('real-app-journeys.yml');
  const pr =
    "|| github.event_name == 'pull_request' && format('real-app-journeys-pr-{0}:{1}', github.event.pull_request.number, github.event.pull_request.head.sha) ";
  assert.ok(t.includes(pr));
  assert.ok(journeysProblems(t.replace(pr, '')).some((p) => /a push cancels the pull request's run before it/.test(p)));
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
  const readOnly = "      actions: read # main's runs, for the touched-journeys map's age";
  assert.ok(t.includes(readOnly));
  assert.ok(
    journeysProblems(t.replace(readOnly, "      actions: write # main's runs, for the touched-journeys map's age")).some((p) =>
      /the touch job, which can run the pull request's own scripts, holds actions: write/.test(p),
    ),
  );
});

// External: GitHub starts no run whose concurrency group passes DISPATCH_GROUP_MAX characters; the run ends failed with no
// jobs (#9261 measured 400 starts, 401 fails). #9283 was main-bisect.yml's group holding a red's whole step list. So every
// group is read at its widest: each github field at its longest, each input at its type's longest. A free-text input has
// no longest, so it may sit in a group only in a workflow BATCHED names, while the code named there (which starts that
// workflow in runs that each fit, proven by the tests above) is still exported.
const BRANCH = 255;
const LONGEST = {
  'github.ref': 'refs/heads/'.length + BRANCH,
  'github.head_ref': BRANCH,
  'github.base_ref': BRANCH,
  'github.event.pull_request.base.ref': BRANCH,
  'github.event.pull_request.head.ref': BRANCH,
  'github.repository': 140,
  'github.event.pull_request.head.repo.full_name': 140,
  'github.actor': 39,
  'github.event_name': 27,
  'github.event.action': 24,
  'github.sha': 40,
  'github.event.pull_request.head.sha': 40,
  'github.run_id': 20,
  'github.run_attempt': 10,
  'github.event.pull_request.number': 10,
  'github.event.workflow_run.id': 20,
  'github.event.workflow_run.run_attempt': 10,
};
export const BATCHED = {
  'main-bisect.yml': ['tooling/ci/journeys-revert.mjs', 'bisectDispatches'],
  'real-app-journeys.yml': ['tooling/ci/journey-touch.mjs', 'dispatchBatches'],
};

function widest(src, field) {
  const toks = tokenize(src);
  let i = 0;
  const BOOL = 5;
  const asBool = (w) => (Number.isNaN(w) ? BOOL : Math.min(w, BOOL));
  const take = (v) => {
    const t = toks[i++];
    if (v !== undefined && t?.v !== v) throw new Error(`expected ${v} in: ${src}`);
    return t;
  };
  const primary = () => {
    const t = take();
    if (!t) throw new Error(`unexpected end of: ${src}`);
    if (t.t === 'op' && t.v === '!') {
      primary();
      return { w: BOOL };
    }
    if (t.t === 'op' && t.v === '(') {
      const v = or();
      take(')');
      return v;
    }
    if (t.t === 'str') return { w: t.v.length, s: t.v };
    if (t.t === 'num') return { w: String(t.v).length };
    if (['true', 'false', 'null'].includes(t.v)) return { w: BOOL };
    if (toks[i]?.v === '(') {
      take('(');
      const args = [];
      while (toks[i]?.v !== ')') {
        args.push(or());
        if (toks[i]?.v === ',') take(',');
      }
      take(')');
      if (t.v === 'format')
        return {
          w: [...args[0].s.matchAll(/\{(\d+)\}/g)].reduce((w, m) => w + args[1 + Number(m[1])].w, args[0].s.replace(/\{\d+\}/g, '').length),
        };
      return { w: BOOL };
    }
    return { w: field(t.v) };
  };
  const cmp = () => {
    let l = primary();
    while (toks[i]?.v === '==' || toks[i]?.v === '!=') {
      take();
      primary();
      l = { w: BOOL };
    }
    return l;
  };
  const and = () => {
    let l = cmp();
    while (toks[i]?.v === '&&') {
      take();
      l = { w: Math.max(asBool(l.w), cmp().w) };
    }
    return l;
  };
  const or = () => {
    let l = and();
    while (toks[i]?.v === '||') {
      take();
      l = { w: Math.max(l.w, and().w) };
    }
    return l;
  };
  const v = or();
  if (i !== toks.length) throw new Error(`unread tokens in: ${src}`);
  return v.w;
}

const sourceOf = (path) => readFileSync(join(process.cwd(), path), 'utf8');

export function groupWidthProblems(file, text, source = sourceOf) {
  const wf = YAML.parse(text);
  const on = wf?.on ?? wf?.[true] ?? {};
  const inputs = { ...on.workflow_dispatch?.inputs, ...on.workflow_call?.inputs };
  const [module, name] = BATCHED[file] ?? [];
  const batched = Boolean(module) && new RegExp(`^export (?:async )?(?:function|const) ${name}\\b`, 'm').test(source(module));
  const unsized = new Set();
  const field = (id) => {
    if (id === 'github.workflow') return String(wf?.name ?? `.github/workflows/${file}`).length;
    if (id.startsWith('inputs.')) {
      const input = inputs[id.slice('inputs.'.length)] ?? {};
      if (input.type === 'boolean') return 5;
      if (input.type === 'number') return 20;
      if (input.type === 'choice') return Math.max(0, ...(input.options ?? []).map((o) => String(o).length));
      if (batched) return 0;
      unsized.add(`${id}, a free-text input`);
      return Infinity;
    }
    if (id in LONGEST) return LONGEST[id];
    unsized.add(`${id}, a field this check has no longest for`);
    return NaN;
  };
  const groups = [['', wf?.concurrency], ...Object.entries(wf?.jobs ?? {}).map(([id, job]) => [` job ${id}`, job?.concurrency])];
  const problems = [];
  for (const [where, c] of groups) {
    const raw = typeof c === 'string' ? c : c?.group;
    if (raw === undefined) continue;
    unsized.clear();
    const parts = String(raw).split(/\$\{\{([\s\S]*?)\}\}/);
    const w = parts.reduce((sum, part, k) => sum + (k % 2 ? widest(part, field) : part.length), 0);
    if (w <= DISPATCH_GROUP_MAX) continue;
    problems.push(
      `${file}${where}: its concurrency group can be ${Number.isFinite(w) ? w : 'any number of'} characters` +
        `${unsized.size ? ` (${[...unsized].join('; ')})` : ''}, and GitHub starts no run whose group passes ${DISPATCH_GROUP_MAX}. ` +
        `Key the group on bounded fields, or start the workflow only through code that splits its runs to fit and name that code in BATCHED.`,
    );
  }
  return problems;
}

// Catches: a workflow whose group can pass GitHub's 400 characters (a free-text input or a long field in it), so a run
// starts no job and fails silently, as #9283's main bisect did for a wide red; no type, schema or lint reads a group's width.
test("no workflow's concurrency group can pass GitHub's 400 characters (#9283)", () => {
  const problems = readdirSync(DIR)
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => groupWidthProblems(f, read(f)));
  assert.deepEqual(problems, []);
});

const grouped = (group, inputs = {}) =>
  YAML.stringify({ name: 'W', on: { workflow_dispatch: { inputs } }, concurrency: { group }, jobs: {} });

// Catches: groupWidthProblems sizing a free-text or untyped input, an unknown field or a long literal as if it fit, so the
// rule above would pass a group GitHub refuses; the rule is ours, so only these cases hold its reading.
test('planted: a free-text input or an unsized field in a group fails; a choice, a boolean or a field read only as a condition passes', () => {
  assert.equal(groupWidthProblems('w.yml', grouped('w-${{ inputs.list }}', { list: { type: 'string' } })).length, 1);
  assert.equal(groupWidthProblems('w.yml', grouped('w-${{ inputs.list }}', { list: {} })).length, 1);
  assert.match(groupWidthProblems('w.yml', grouped('w-${{ github.event.issue.title }}'))[0], /github\.event\.issue\.title, a field/);
  assert.deepEqual(groupWidthProblems('w.yml', grouped('w-${{ inputs.mode }}', { mode: { type: 'choice', options: ['a', 'bb'] } })), []);
  assert.deepEqual(groupWidthProblems('w.yml', grouped('w-${{ inputs.plant }}-${{ github.ref }}', { plant: { type: 'boolean' } })), []);
  assert.deepEqual(groupWidthProblems('w.yml', grouped("${{ github.event.changes.base && 'a' || format('b-{0}', github.run_id) }}")), []);
  assert.equal(groupWidthProblems('w.yml', grouped(`w-${'x'.repeat(DISPATCH_GROUP_MAX)}`)).length, 1);
});

// Catches: BATCHED letting a workflow's free-text inputs pass once the code that splits its runs is gone, as on the tree
// #9283 was found on, where main-bisect.yml held the whole step list and nothing split it.
test("planted: #9283's main bisect, its whole step list in its group with no split of its runs, fails; today's split passes it", () => {
  const before = YAML.stringify({
    name: 'Main bisect',
    on: { workflow_dispatch: { inputs: { base: {}, bad: {}, journeys: {}, confirm: {} } } },
    concurrency: {
      group:
        "${{ inputs.journeys != '' && format('main-bisect-journeys{0}-{1}-{2}-{3}', inputs.confirm == 'true' && '-confirm' || inputs.confirm == 'settle' && '-settle' || '', inputs.base, inputs.bad, inputs.journeys) || 'main-bisect' }}",
      'cancel-in-progress': false,
    },
    jobs: {},
  });
  const unsplit = () => 'export function bisectTitle() {}\n';
  assert.match(groupWidthProblems('main-bisect.yml', before, unsplit)[0], /inputs\.journeys, a free-text input/);
  assert.deepEqual(groupWidthProblems('main-bisect.yml', before), []);
});
