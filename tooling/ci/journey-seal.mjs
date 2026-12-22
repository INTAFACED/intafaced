#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { runJobs, runJobsUntil } from './run-jobs.mjs';
import {
  BASELINE_PATH,
  BETA_GATE,
  JOURNEYS_ARTIFACT,
  fetchInputs,
  isMainRun,
  judge,
  judgeOwn,
  provenAt,
  moneyRule,
  NO_LANE,
  betaLane,
  isBetaPull,
  readReport,
  rootInputs,
} from './journey-verdict.mjs';
import {
  DISPATCH_GROUP_MAX,
  RUN_FILE,
  SHARD_JOB,
  dispatchCommands,
  journeyTouch,
  mayBeQuiet,
  namedInputs,
  namedJourneyIds,
  noShardReported,
  pathKind,
  printable,
  prPick,
  stackImporters,
} from './journey-touch.mjs';
import { COMPARE_FILES_MAX, carriedHeads } from './journey-carry.mjs';
import { subscribesVia, builtMap, headWanted, loadMap, newerMap, readHead, runsBehind, workspace } from './journey-reach-map.mjs';
import { REVIEW_JOB, VERDICT_STEPS, isJudgeDown, mergedNothingToSeal, requiredChecks, reviewRan } from './review-marker.mjs';
import { DEFER_MARK, TOUCH_JOB, readMainWaiting, strandedWhy } from './main-first.mjs';
import { httpMessage, runGh, titleFor } from './api-budget.mjs';
import { pastEveryRed, spentWhy } from './journeys-revert.mjs';

export const JOURNEYS_WORKFLOW = '.github/workflows/real-app-journeys.yml';
const SHA40 = /^[0-9a-f]{40}$/;
const STEP_RUN = /\b(J-[a-z0-9]+(?:-[a-z0-9]+)*-\d+)((?:(?:\s*(?:,|&|\/|\band\b)\s*|\s*)#\d+(?:\s*(?:[-–—]|\bto\b)\s*#?\d+)?)+)/gi;
const NUMBER = /#(\d+)(?:\s*(?:[-–—]|\bto\b)\s*#?(\d+))?/gi;
const STEP_MAX = 99;
const EXEMPT_LINE = /^Left-or-replaced:(.*)$/;
const LOOKS_EXEMPT = /left[ \t]*-[ \t]*or[ \t]*-[ \t]*replaced[ \t]*:/i;
const byStep = (a, b) => a.localeCompare(b, 'en', { numeric: true });

export function stepsIn(text) {
  const out = new Set();
  for (const m of String(text ?? '').matchAll(STEP_RUN)) {
    const id = m[1].toLowerCase().replace(/^j-/, 'J-');
    for (const n of m[2].matchAll(NUMBER)) {
      const a = Number(n[1]);
      const b = n[2] === undefined ? a : Number(n[2]);
      if (a > STEP_MAX || b > STEP_MAX) continue;
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) out.add(`${id}#${i}`);
    }
  }
  return [...out].sort(byStep);
}

const REVERT_TITLE = /^Revert ".+"$/s;
const isRevert = (title) => REVERT_TITLE.test(String(title ?? '').trim());

const JOURNEY_ID = /\bJ-[a-z0-9]+(?:-[a-z0-9]+)*-\d+\b/gi;

function strayNumbers(title) {
  const rest = String(title ?? '').replace(STEP_RUN, ' ');
  return [...rest.matchAll(NUMBER)].map((n) => ({ text: n[0], a: Number(n[1]), b: n[2] === undefined ? Number(n[1]) : Number(n[2]) }));
}
const journeyIds = (title) => [
  ...new Set([...String(title ?? '').matchAll(JOURNEY_ID)].map((m) => m[0].toLowerCase().replace(/^j-/, 'J-'))),
];

export function titleSteps(title) {
  if (isRevert(title)) return [];
  const out = new Set(stepsIn(title));
  const ids = journeyIds(title);
  if (ids.length === 1)
    for (const { a, b } of strayNumbers(title)) {
      if (a > STEP_MAX || b > STEP_MAX) continue;
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) out.add(`${ids[0]}#${i}`);
    }
  return [...out].sort(byStep);
}

export function titleProblems(title) {
  const out = [];
  if (isRevert(title)) return out;
  for (const m of String(title ?? '').matchAll(STEP_RUN))
    for (const n of m[2].matchAll(NUMBER))
      if (n[2] !== undefined && (Number(n[1]) > STEP_MAX || Number(n[2]) > STEP_MAX)) out.push(`${m[1]} ${n[0]}`.replace(/\s+/g, ' '));
  const strays = strayNumbers(title).filter(({ a, b }) => a <= STEP_MAX && b <= STEP_MAX);
  if (strays.length && journeyIds(title).length > 1)
    out.push(
      `${strays.map((n) => n.text.replace(/\s+/g, ' ')).join(' ')}: step numbers after the words of a title that names more than one journey; write each journey's steps right after its id`,
    );
  for (const { a, b, text } of strayNumbers(title))
    if (journeyIds(title).length === 1 && a <= STEP_MAX !== b <= STEP_MAX) out.push(`${journeyIds(title)[0]} ${text}`.replace(/\s+/g, ' '));
  return out;
}

export function linesOutsideCode(body) {
  const out = [];
  let fence = null;
  for (const line of String(body ?? '')
    .replace(/\r/g, '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, (c) => c.replace(/[^\n]/g, ''))
    .split('\n')) {
    const f = /^(`{3,}|~{3,})(.*)$/.exec(line.trimStart());
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
      continue;
    }
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) {
      fence = f[1];
      continue;
    }
    out.push(line);
  }
  return out;
}

const SEAL_LINE = /^(?:Reverts |- Failing: |- Red run: )|```|~~~|<!--|-->/;
export const sealLines = (body) =>
  String(body ?? '')
    .replace(/\r/g, '')
    .split('\n')
    .filter((l) => LOOKS_EXEMPT.test(l) || SEAL_LINE.test(l))
    .join('\n');

export const editSealsNothing = (event) =>
  event?.action === 'edited' &&
  !event.changes?.base &&
  !event.changes?.title &&
  sealLines(event.changes?.body ? event.changes.body.from : event.pull_request?.body) === sealLines(event.pull_request?.body);

export function exemptions(body) {
  const steps = new Set();
  const problems = [];
  for (const line of linesOutsideCode(body)) {
    if (!LOOKS_EXEMPT.test(line)) continue;
    const m = EXEMPT_LINE.exec(line);
    const rest = m ? m[1] : '';
    const named = m ? stepsIn(rest) : [];
    const leftover = rest.replace(STEP_RUN, '').replace(/[\s,;]+/g, '');
    if (!m || named.length === 0 || leftover || titleProblems(rest).length) {
      problems.push(line.trim());
      continue;
    }
    for (const k of named) steps.add(k);
  }
  return { steps, problems };
}

export function exemptionLine(keys) {
  const by = new Map();
  for (const k of [...keys].sort(byStep)) {
    const [id, n] = k.split('#');
    if (!by.has(id)) by.set(id, []);
    by.get(id).push(`#${n}`);
  }
  return `Left-or-replaced: ${[...by].map(([id, ns]) => `${id} ${ns.join(' ')}`).join(', ')}`;
}
const notes = (left) => left.problems.map((l) => `note: "${l.slice(0, 80)}" exempts nothing; only step ids at a line's start do`);
const leaveLine = (keys) =>
  `to leave these steps instead, add this line to the body, at the start of a line and outside code: ${exemptionLine(keys)}`;

export const flakyWay = (key, sha, repo, runId) =>
  `a step that fails then passes on one commit is flaky and never counts as passing (project-state AGENTS.md "How work flows" 4), so a re-run that passes does not clear it; open its flaky item (node tooling/ci/open-flaky.mjs --step "${String(key).replace('#', ' #')}" --sha ${sha} --run https://github.com/${repo}/actions/runs/${runId} --title "<what fails>" --body-file <file>) and push a head on which every run passes it (its deterministic fix, made here or merged in from main)`;

export async function judgeSteps({ sha, repo, title, body, runs, reportOf, derived = [], carried = [], scoped = [] }) {
  const named = [...new Set([...titleSteps(title), ...derived])];
  const unreadable = titleProblems(title);
  if (unreadable.length)
    return {
      ok: false,
      state: 'fail',
      kinds: ['yours'],
      lines: [`the title's ${unreadable.join(', ')} can't be read as steps (a step number past ${STEP_MAX}); name the steps it means`],
    };
  if (named.length === 0) return { ok: true, state: 'none', lines: ['the title names no journey step'] };
  const left = exemptions(body);
  const lines = notes(left);
  const needed = [];
  for (const k of named) {
    if (left.steps.has(k)) lines.push(`${k}: exempted on a Left-or-replaced line`);
    else needed.push(k);
  }
  if (needed.length === 0) return { ok: true, state: 'pass', lines };
  const mine = onHead(runs, sha, repo, carried, scoped);
  const exclBySha = scopedExclusions(scoped);
  const running = mine.filter((r) => r.status !== 'completed');
  if (running.length) {
    const ids = running.map((r) => `${r.id} (attempt ${r.run_attempt ?? 1}, ${r.status})`).join(', ');
    return {
      ok: false,
      state: 'wait',
      lines: [
        ...lines,
        `Real-app journeys run ${ids} on this head has not finished; the seal reads the steps once it does (its last job, ${START_JOB}, starts it)`,
        leaveLine(needed),
      ],
    };
  }
  const { finished, noJob } = speaking(mine);
  lines.push(...noJob);
  const reports = new Map();
  const report = async (r) => {
    if (!reports.has(r.id)) {
      let rep;
      try {
        rep = await reportOf(r);
      } catch (e) {
        rep = { error: e.message };
      }
      reports.set(r.id, rep ?? { error: 'no report' });
    }
    return reports.get(r.id);
  };
  let ok = true;
  const notGreen = [];
  const kinds = new Set();
  for (const k of needed) {
    const kj = journeyOf(k);
    let decided = null;
    let unreadable = null;
    const failedIn = [];
    for (const r of finished) {
      if (exclBySha.get(r.head_sha)?.journeys.has(kj)) continue;
      const rep = await report(r);
      const where = `run ${r.id} (attempt ${r.run_attempt ?? 1})`;
      if (reportedNothing(rep)) {
        if (!lines.includes(nothingLine(r))) lines.push(nothingLine(r));
        continue;
      }
      if (rep.error) {
        unreadable ??= `${where}'s report couldn't be read (${rep.error}), so a failure there can't be ruled out`;
        if (!decided) break;
        continue;
      }
      for (const e of rep.earlier ?? [])
        if (e.error)
          unreadable ??= `run ${r.id} (attempt ${e.attempt})'s report couldn't be read (${e.error}), so a failure there can't be ruled out`;
        else if (e.states?.[k] === 'failed') failedIn.push({ where: `run ${r.id} (attempt ${e.attempt})`, run: r.id });
      const st = rep.states?.[k];
      if (st === undefined) continue;
      if (!decided)
        decided = st === 'passed' ? { green: true, why: `passed in ${where}` } : { green: false, kind: 'yours', why: `${st} in ${where}` };
      else if (st === 'failed') failedIn.push({ where, run: r.id });
    }
    if (decided?.green && failedIn.length)
      decided = {
        green: false,
        kind: 'yours',
        why: `${decided.why}, but failed in ${failedIn.map((f) => f.where).join(', ')} on this same head: ${flakyWay(k, sha, repo, failedIn[0].run)}`,
      };
    if (unreadable && (!decided || decided.green)) decided = { green: false, kind: 'runner', why: unreadable };
    if (!decided)
      decided = {
        green: false,
        kind: 'runner',
        why: finished.length
          ? `no finished Real-app journeys run on this head reports it (${finished.length} read)`
          : 'no finished Real-app journeys run on this head',
      };
    if (!decided.green) {
      ok = false;
      notGreen.push(k);
      kinds.add(decided.kind);
    }
    lines.push(`${k}: ${decided.why}`);
  }
  if (notGreen.length) lines.push(leaveLine(notGreen));
  return { ok, state: ok ? 'pass' : 'fail', lines, kinds: [...kinds] };
}

export const SHARED_SETUP = [
  { glob: 'tooling/scripts/local-stack-services/**' },
  { glob: 'tooling/scripts/local-stack-fixtures/**' },
  { glob: 'tooling/scripts/local-test-*.mjs' },
  { glob: 'tooling/scripts/journey-world.mjs' },
  { glob: 'apps/customer/tests/real-app/**', unless: /\.pw\.mjs$/, trigger: 'apps/**' },
];
export const globRe = (glob) =>
  new RegExp(
    `^${String(glob)
      .split(/(\*\*|\*)/)
      .map((part) => (part === '**' ? '.*' : part === '*' ? '[^/]*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
      .join('')}$`,
  );
export const isSharedSetup = (file) =>
  SHARED_SETUP.some(({ glob, unless }) => globRe(glob).test(String(file)) && !(unless && unless.test(String(file))));

export const pullFilePaths = (files) => (files ?? []).flatMap((f) => [f?.filename, f?.previous_filename].filter(Boolean));

const scopedExclusions = (scoped) => {
  const by = new Map();
  for (const entry of scoped ?? []) {
    if (!entry?.sha) continue;
    const files = new Set(entry.excluded ?? []);
    const journeys = new Set([...files].map((f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1] ?? f));
    by.set(entry.sha, { files, journeys });
  }
  return by;
};

const onHead = (runs, sha, repo, carried = [], scoped = []) => {
  const heads = new Set([sha, ...carried]);
  const scopedHeads = new Set((scoped ?? []).map((e) => e?.sha).filter(Boolean));
  return (runs ?? []).filter(
    (r) =>
      (heads.has(r?.head_sha) || (scopedHeads.has(r?.head_sha) && (r.status !== 'completed' || r.conclusion === 'success'))) &&
      r?.path === JOURNEYS_WORKFLOW &&
      r?.head_repository?.full_name === repo &&
      r?.repository?.full_name === repo,
  );
};
const newestFirst = (a, b) => Date.parse(b.run_started_at ?? b.created_at) - Date.parse(a.run_started_at ?? a.created_at) || b.id - a.id;

export const startedNoJob = (r) => r?.status === 'completed' && r?.jobCount === 0;

function speaking(mine) {
  const done = mine.filter((r) => r.status === 'completed' && !['cancelled', 'skipped'].includes(r.conclusion));
  return {
    finished: done.filter((r) => !startedNoJob(r)).sort(newestFirst),
    noJob: done
      .filter(startedNoJob)
      .map(
        (r) =>
          `run ${r.id} (attempt ${r.run_attempt ?? 1}) started no job (GitHub lists none for its current attempt), so it ran no journey and is passed over`,
      ),
  };
}

const reportedNothing = (rep) => rep?.noReport === true && !(rep.earlier ?? []).length;
const nothingLine = (r) =>
  `run ${r.id} (attempt ${r.run_attempt ?? 1}) ended before any of its shards kept a report, so it proves no step and fails none, and is passed over`;

export async function countJobs(runs, jobsOf) {
  const out = [];
  for (const r of runs ?? [])
    out.push(
      r?.status === 'completed' && !['cancelled', 'skipped'].includes(r.conclusion) ? { ...r, jobCount: (await jobsOf(r.id)).length } : r,
    );
  return out;
}

export async function judgeTouchedRun({
  sha,
  repo,
  files,
  runs,
  reportOf,
  verdictOf,
  inherited = null,
  reach = null,
  named = null,
  branch = null,
  carried = [],
  scoped = [],
  mainRunTests = null,
}) {
  const why = `it touches ${files.length} journey file(s) (${files.slice(0, 5).join(', ')}${files.length > 5 ? `, ${files.length - 5} more` : ''})${reach?.length ? `, by the touched-journeys map (${reach.slice(0, 3).join('; ')}${reach.length > 3 ? `; ${reach.length - 3} more` : ''})` : ''}${named ? `, because ${named}` : ''}`;
  const how = (left) => {
    const cmds = dispatchCommands(branch ?? '<branch>', left);
    return `${cmds.length > 1 ? `run them in these ${cmds.length} runs by hand (each within GitHub's ${DISPATCH_GROUP_MAX}-character concurrency group limit): ` : 'run them by hand: '}${cmds.join(' ; ')}; the seal re-runs when they finish`;
  };
  const mine = onHead(runs, sha, repo, carried, scoped);
  const exclBySha = scopedExclusions(scoped);
  const running = mine.filter((r) => r.status !== 'completed');
  if (running.length) {
    const ids = running.map((r) => `${r.id} (attempt ${r.run_attempt ?? 1}, ${r.status})`).join(', ');
    return {
      ok: false,
      state: 'wait',
      lines: [`touched journeys: ${why}; Real-app journeys run ${ids} on this head has not finished; the seal reads it once it does`],
    };
  }
  const { finished, noJob } = speaking(mine);
  const passedOver = noJob.map((l) => `touched journeys: ${l}`);
  const left = new Set(files);
  const read = [];
  const reps = [];
  for (const r of finished) {
    const where = `run ${r.id} (attempt ${r.run_attempt ?? 1})`;
    let rep;
    try {
      rep = (await reportOf(r)) ?? { error: 'no report' };
    } catch (e) {
      rep = { error: e.message };
    }
    if (reportedNothing(rep)) {
      passedOver.push(`touched journeys: ${nothingLine(r)}`);
      continue;
    }
    const bad = rep.error
      ? { where, error: rep.error }
      : (rep.earlier ?? []).filter((e) => e.error).map((e) => ({ where: `run ${r.id} (attempt ${e.attempt})`, error: e.error }))[0];
    if (bad)
      return {
        ok: false,
        state: 'fail',
        kinds: ['runner'],
        lines: [`touched journeys: ${why}; ${bad.where}'s report couldn't be read (${bad.error}), so the seal fails closed`, ...passedOver],
      };
    reps.push({ r, rep, where });
  }
  const passedIn = new Map();
  for (const { r, rep, where } of reps) {
    const excl = exclBySha.get(r.head_sha);
    for (const [k, st] of Object.entries(rep.states ?? {})) {
      if (excl?.journeys.has(journeyOf(k))) continue;
      if (st === 'passed' && !passedIn.has(k)) passedIn.set(k, where);
    }
  }
  const flaky = (x, where, r) =>
    passedIn.has(x.step) && passedIn.get(x.step) !== where
      ? `${x.step}: ${x.why}; it passed in ${passedIn.get(x.step)}: ${flakyWay(x.step, sha, repo, r.id)}`
      : `${x.step}: ${x.why}`;
  for (const { r, rep, where } of reps) {
    const excl = exclBySha.get(r.head_sha);
    for (const e of rep.earlier ?? []) {
      const at = `run ${r.id} (attempt ${e.attempt})`;
      let v;
      try {
        v = await verdictOf(e, r);
      } catch (err) {
        return {
          ok: false,
          state: 'fail',
          kinds: ['runner'],
          lines: [
            `touched journeys: ${why}; ${at}'s verdict couldn't be worked out (${err.message}), so the seal fails closed`,
            ...passedOver,
          ],
        };
      }
      const failed = (v.red ?? []).filter(
        (x) => !excl?.journeys.has(journeyOf(x.step)) && e.states?.[x.step] === 'failed' && passedIn.has(x.step),
      );
      const split = await splitOrAll(inherited, failed, r);
      read.push(...inheritedLines(split));
      if (split.blocking.length)
        return {
          ok: false,
          state: 'fail',
          kinds: redKinds(split.blocking),
          lines: [
            `touched journeys: ${why}; ${at} failed ${split.blocking.length} step(s) a run on this head now passes: ${split.blocking
              .slice(0, 10)
              .map((x) => flaky(x, at, r))
              .join('; ')}${split.blocking.length > 10 ? `; ${split.blocking.length - 10} more` : ''}`,
            ...read.map((l) => `touched journeys: ${l}`),
            ...passedOver,
          ],
        };
    }
    let v;
    try {
      v = await verdictOf(rep, r);
    } catch (e) {
      return {
        ok: false,
        state: 'fail',
        kinds: ['runner'],
        lines: [
          `touched journeys: ${why}; ${where}'s verdict couldn't be worked out (${e.message}), so the seal fails closed`,
          ...passedOver,
        ],
      };
    }
    if (v.moneyByHead?.length)
      read.push(
        `${where}: main's money rule disagrees with the baseline on ${v.moneyByHead.join(', ')}, and this head's own rule agrees with the baseline, so each is read under the baseline's flag and any red there counts as money`,
      );
    if (v.offBeta?.length)
      read.push(
        `${where}: ${v.offBeta.length} red step(s) outside the beta's own journeys, money and sign-in hold no beta pull request (the beta lane; main's run after the merge judges them): ${v.offBeta
          .slice(0, 10)
          .map((x) => x.step)
          .join(', ')}${v.offBeta.length > 10 ? `, ${v.offBeta.length - 10} more` : ''}`,
      );
    const vRed = excl ? (v.red ?? []).filter((x) => !excl.journeys.has(journeyOf(x.step))) : v.red;
    const split = await splitOrAll(inherited, vRed, r);
    read.push(...inheritedLines(split));
    const red = split.blocking;
    if (red.length)
      return {
        ok: false,
        state: 'fail',
        kinds: redKinds(red),
        lines: [
          `touched journeys: ${why}; ${where} has ${red.length} step(s) outside the list or against its rules: ${red
            .slice(0, 10)
            .map((x) => flaky(x, where, r))
            .join('; ')}${red.length > 10 ? `; ${red.length - 10} more` : ''}`,
          ...read.map((l) => `touched journeys: ${l}`),
          ...passedOver,
        ],
      };
    const covered = (rep.ran ?? []).filter((f) => left.has(f) && !excl?.files.has(f));
    for (const f of covered) left.delete(f);
    if (covered.length) read.push(`${where} ran ${covered.join(', ')} clean`);
  }
  const own = [];
  const stepLess = [...left].filter((f) => reps.some(({ r, rep }) => !exclBySha.get(r.head_sha)?.files.has(f) && rep.runTests?.[f]));
  if (stepLess.length) {
    let ref;
    try {
      ref = mainRunTests ? await mainRunTests() : { none: 'no run on main was read' };
    } catch (e) {
      ref = { none: `main's run couldn't be read (${e.message})` };
    }
    for (const f of stepLess) {
      const onMain = ref.runTests?.[f];
      const journeyFile = JOURNEY_TEST.test(`apps/customer/tests/real-app/${f}`);
      const mine = [];
      const inherited = new Set();
      for (const { r, rep, where } of reps) {
        if (exclBySha.get(r.head_sha)?.files.has(f)) continue;
        for (const [title, x] of Object.entries(rep.runTests?.[f] ?? {}))
          if (x === 'passed') continue;
          else if (onMain && !journeyFile && sameFailure(onMain[title], x)) inherited.add(title);
          else
            mine.push(
              `${title} (${where}: ${printable(x.first).slice(0, 160)}; ${journeyFile ? "a journey file's test, never passed over as main's" : !onMain ? 'not compared with main' : onMain[title] === undefined ? 'not on main' : onMain[title] === 'passed' ? 'passes on main' : 'fails another way on main'})`,
            );
      }
      if (mine.length) {
        if (!onMain) read.push(`${f}'s red tests count: ${ref.none ?? `main's run ${ref.at} didn't run ${f}`}`);
        own.push(`${f}: ${mine.slice(0, 5).join('; ')}${mine.length > 5 ? `; ${mine.length - 5} more` : ''}`);
        continue;
      }
      left.delete(f);
      read.push(
        inherited.size
          ? `${f} ran, and each of its ${inherited.size} red test(s) fails the same way on main's run ${ref.at}, which this head contains, so it is inherited: ${[...inherited].slice(0, 5).join('; ')}${inherited.size > 5 ? `; ${inherited.size - 5} more` : ''}`
          : `${f} ran clean`,
      );
    }
  }
  if (own.length)
    return {
      ok: false,
      state: 'fail',
      kinds: ['yours'],
      lines: [
        `touched journeys: ${why}; tests in run files with no journey steps failed in a Real-app journeys run on this exact head, and not the same way on main's newest finished full run it contains: ${own.join(' / ')}`,
        ...read.map((l) => `touched journeys: ${l}`),
        ...passedOver,
      ],
    };
  if (!left.size) return { ok: true, state: 'pass', lines: [`touched journeys: ${why}; ${read.join('; ')}`, ...passedOver] };
  return {
    ok: false,
    state: 'fail',
    kinds: ['runner'],
    lines: [
      `touched journeys: ${why}, and no finished Real-app journeys run on this exact head ran ${[...left].join(', ')}; ${how([...left])}`,
      ...read.map((l) => `touched journeys: ${l}`),
      ...passedOver,
    ],
  };
}

export function currentReportArtifact(run, artifacts, since = null) {
  const start = Date.parse(since ?? run?.run_started_at ?? run?.created_at ?? '');
  const fits = (artifacts ?? []).filter(
    (a) => a?.name === JOURNEYS_ARTIFACT && !a.expired && Number.isFinite(start) && Date.parse(a.created_at) >= start,
  );
  return fits.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)[0] ?? null;
}

export function reportSince(jobs) {
  const ran = (jobs ?? []).filter((j) => (j?.name === REPORT_JOB || SHARD_JOB.test(j?.name ?? '')) && j.conclusion !== 'skipped');
  const last = Math.max(...ran.map((j) => Date.parse(j.started_at ?? '')));
  return ran.some((j) => j.name === REPORT_JOB) && Number.isFinite(last) ? new Date(last).toISOString() : null;
}

export function earlierReportArtifacts(run, artifacts, starts) {
  const current = Number(run?.run_attempt ?? 1);
  const at = (k) => Date.parse(k === current ? (run?.run_started_at ?? '') : (starts?.get(k) ?? ''));
  const out = [];
  for (let k = 1; k < current; k++) {
    const [from, to] = [at(k), at(k + 1)];
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
      out.push({ attempt: k, error: `attempt ${k}'s start couldn't be read` });
      continue;
    }
    const fits = (artifacts ?? []).filter(
      (a) => a?.name === JOURNEYS_ARTIFACT && !a.expired && Date.parse(a.created_at) >= from && Date.parse(a.created_at) < to,
    );
    const art = fits.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)[0];
    out.push(art ? { attempt: k, artifact: art } : { attempt: k, missing: true, from: new Date(from).toISOString() });
  }
  return out;
}

export const KEEP_REPORT_STEP = 'Keep the report';

const UNEXPANDED_SHARD_JOB = 'Journeys (shard ${{';

export function ranNoShard(jobs) {
  const shards = jobs.filter((j) => SHARD_JOB.test(j?.name ?? '') || (j?.name ?? '').startsWith(UNEXPANDED_SHARD_JOB));
  if (shards.some((j) => j.conclusion !== 'skipped')) return false;
  const touch = jobs.find((j) => j?.name === TOUCH_JOB);
  return shards.length > 0 || (typeof touch?.conclusion === 'string' && touch.conclusion !== 'success');
}

export function keptReport(jobs, from) {
  const start = Date.parse(from ?? '');
  if (!Array.isArray(jobs) || !Number.isFinite(start)) return null;
  if (ranNoShard(jobs)) return false;
  const own = jobs.filter((j) => j?.name === REPORT_JOB && j.conclusion !== 'skipped' && Date.parse(j.started_at ?? '') >= start);
  if (!own.length) return false;
  for (const j of own) {
    const step = (j.steps ?? []).find((s) => s?.name === KEEP_REPORT_STEP);
    if (!step || step.conclusion === 'success') return true;
  }
  return false;
}

const TRANSIENT = new Set([502, 503, 504]);

export async function getTried(
  url,
  init,
  { fetchImpl = githubFetch, tries = 3, waitMs = 3000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {},
) {
  for (let n = 1; ; n++) {
    try {
      const res = await fetchImpl(url, init);
      if (!TRANSIENT.has(res.status) || n >= tries) return res;
    } catch (e) {
      if (n >= tries) {
        const code = e?.cause?.code ?? e?.cause?.message;
        throw Object.assign(new Error(`${e?.message ?? e}${code ? ` (${code})` : ''} after ${n} tries`, { cause: e }), {
          unanswered: true,
        });
      }
    }
    await sleep(waitMs * n);
  }
}

export const httpError = (path, res) => Object.assign(new Error(httpMessage(path, res)), { status: res.status });

export function unanswered(e) {
  for (let x = e, depth = 0; x && depth < 5; x = x.cause, depth++) if (x.unanswered === true || x.status >= 500) return true;
  return false;
}

async function api(path, token, { raw = false } = {}) {
  const res = await getTried(path, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
    redirect: 'follow',
  });
  if (!res.ok) throw httpError(path, res);
  return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
}

async function listWhole(path, key, token, what) {
  const all = [];
  for (let page = 1; page <= 10; page++) {
    const r = await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, token);
    if (!Array.isArray(r?.[key])) throw new Error(`${what}: not a list`);
    all.push(...r[key]);
    if (r[key].length < 100) {
      if (Number.isSafeInteger(r.total_count) && all.length < r.total_count)
        throw new Error(`${what}: ${all.length} of ${r.total_count} read`);
      return all;
    }
  }
  throw new Error(`${what}: more than 1,000 listed, not whole`);
}

function setAsideFile(zip, exec) {
  try {
    return JSON.parse(
      exec('unzip', ['-p', zip, 'set-aside.json'], { maxBuffer: 64 * 2 ** 20, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
    );
  } catch {
    return null;
  }
}

export function asideOfArtifact(zip, exec = execFileSync) {
  const list = setAsideFile(zip, exec);
  return list?.ref === 'refs/heads/main' && !list.incomplete && Array.isArray(list.steps) ? list.steps : [];
}

export function betaOfArtifact(zip, exec = execFileSync) {
  const list = setAsideFile(zip, exec);
  if (list === null) return { unread: 'the run kept no readable set-aside.json' };
  if (list?.betaUnread) return { unread: String(list.betaUnread) };
  if (!Array.isArray(list?.notOnBeta)) return { unread: 'its set-aside.json holds no notOnBeta list' };
  return { steps: list.notOnBeta };
}

export function makeIo(repo, token) {
  const file = JOURNEYS_WORKFLOW.split('/').pop();
  const readArtifactReport = async (art) => {
    const dir = mkdtempSync(join(tmpdir(), 'journey-seal-'));
    try {
      const zip = join(dir, 'a.zip');
      writeFileSync(zip, await api(`/repos/${repo}/actions/artifacts/${art.id}/zip`, token, { raw: true }));
      const names = execFileSync('unzip', ['-Z1', zip], { maxBuffer: 16 * 2 ** 20, encoding: 'utf8' }).split('\n');
      if (!names.includes('report.json')) return { none: `artifact ${art.id} holds no report.json` };
      const text = execFileSync('unzip', ['-p', zip, 'report.json'], { maxBuffer: 256 * 2 ** 20, encoding: 'utf8' });
      const { states, files, ran, runTests } = readReport(JSON.parse(text));
      return { states, files, ran, runTests, artifact: art.id, beta: betaOfArtifact(zip), aside: asideOfArtifact(zip) };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  return {
    toolingReach: async (sha) => {
      const { commitTree, reachOf } = await import('./tooling-reach.mjs');
      const tree = commitTree(BASE_ROOT, sha);
      try {
        return reachOf(tree)?.journeys ?? null;
      } finally {
        tree.cleanup();
      }
    },
    pull: (n) => api(`/repos/${repo}/pulls/${n}`, token),
    pullsOn: (sha) => api(`/repos/${repo}/commits/${sha}/pulls?per_page=100`, token),
    pullCommits: (n) => api(`/repos/${repo}/pulls/${n}/commits?per_page=2`, token),
    commit: (sha) => api(`/repos/${repo}/commits/${sha}?per_page=300`, token),
    runs: async (sha) => {
      const jobsOf = async (id) => {
        const jobs = await runJobs(`/repos/${repo}/actions/runs/${id}/jobs?filter=latest`, (p) => api(p, token));
        if (!jobs) throw new Error(`run ${id}'s jobs: not a list`);
        return jobs;
      };
      return countJobs(
        await settleRuns(
          await listWhole(
            `/repos/${repo}/actions/workflows/${file}/runs?head_sha=${sha}`,
            'workflow_runs',
            token,
            `${file} runs on ${sha}`,
          ),
          jobsOf,
        ),
        jobsOf,
      );
    },
    async reportOf(run) {
      const arts = await listWhole(
        `/repos/${repo}/actions/runs/${run.id}/artifacts?name=${JOURNEYS_ARTIFACT}`,
        'artifacts',
        token,
        `run ${run.id}'s artifacts`,
      );
      let art = currentReportArtifact(run, arts);
      if (!art && arts.length && Number(run.run_attempt ?? 1) > 1) {
        const since = reportSince(await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, (p) => api(p, token)));
        if (since) art = currentReportArtifact(run, arts, since);
      }
      if (!art) return { error: `no ${JOURNEYS_ARTIFACT} artifact from its current attempt` };
      const rep = await readArtifactReport(art);
      if (!rep.none) return rep;
      const whole = await api(`/repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100`, token);
      return { error: rep.none, noReport: noShardReported(whole) };
    },
    async earlierReports(run) {
      const current = Number(run?.run_attempt ?? 1);
      if (!(current > 1)) return [];
      try {
        const starts = new Map();
        for (let k = 1; k < current; k++)
          starts.set(k, (await api(`/repos/${repo}/actions/runs/${run.id}/attempts/${k}`, token))?.run_started_at);
        const arts = await listWhole(
          `/repos/${repo}/actions/runs/${run.id}/artifacts?name=${JOURNEYS_ARTIFACT}`,
          'artifacts',
          token,
          `run ${run.id}'s artifacts`,
        );
        const out = [];
        for (const e of earlierReportArtifacts(run, arts, starts))
          if (e.error) out.push(e);
          else if (e.missing) {
            const jobs = await runJobs(`/repos/${repo}/actions/runs/${run.id}/attempts/${e.attempt}/jobs`, (p) => api(p, token));
            const kept = keptReport(jobs, e.from);
            if (kept === null) out.push({ attempt: e.attempt, error: `attempt ${e.attempt}'s jobs couldn't be read` });
            else if (kept)
              out.push({
                attempt: e.attempt,
                error: `attempt ${e.attempt} kept a report, but no ${JOURNEYS_ARTIFACT} artifact of it is left (a later attempt replaced it); start a new run on this head`,
              });
          } else
            try {
              const rep = await readArtifactReport(e.artifact);
              if (!rep.none) out.push({ attempt: e.attempt, ...rep });
            } catch (err) {
              out.push({ attempt: e.attempt, error: err.message });
            }
        return out;
      } catch (e) {
        return [{ attempt: 1, error: e.message }];
      }
    },
    compare: (base, head) => api(`/repos/${repo}/compare/${base}...${head}?per_page=250`, token),
    treeFiles: async (ref) => {
      const t = await api(`/repos/${repo}/git/trees/${ref}?recursive=1`, token);
      return t?.truncated === false && Array.isArray(t.tree)
        ? new Map(t.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]))
        : null;
    },
    blobText: async (path, ref) => {
      const [owner, name] = repo.split('/');
      const res = await getTried('/graphql', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          query:
            'query($o: String!, $n: String!, $e: String!) { repository(owner: $o, name: $n) { object(expression: $e) { ... on Blob { text isTruncated isBinary } } } }',
          variables: { o: owner, n: name, e: `${ref}:${path}` },
        }),
      });
      if (!res.ok) throw new Error(`GraphQL: HTTP ${res.status}`);
      const got = await res.json();
      if (got.errors?.length) throw new Error('GraphQL: the file could not be read');
      const b = got.data?.repository?.object;
      return typeof b?.text === 'string' && !b.isTruncated && !b.isBinary ? b.text : null;
    },
    // External: GitHub lists at most 250 commits of a pull request.
    prCommits: async (n) => {
      const out = [];
      for (let page = 1; page <= 3; page++) {
        const got = await api(`/repos/${repo}/pulls/${n}/commits?per_page=100&page=${page}`, token);
        if (!Array.isArray(got)) throw new Error(`#${n}'s commits: not a list`);
        out.push(...got.map((c) => c?.sha));
        if (got.length < 100) break;
      }
      return out;
    },
    reachMap: async (before) =>
      newerMap(
        await builtMap({ get: (path) => api(path, token), raw: (path) => api(path, token, { raw: true }), before, repo }),
        loadMap(),
      ),
    mainIssues: async () =>
      (
        await Promise.all(
          ['regression', 'flaky'].map(async (label) => {
            const r = await api(`/repos/${repo}/issues?labels=${label}&state=open&per_page=100`, token);
            if (!Array.isArray(r)) throw new Error(`open ${label} issues: not a list`);
            return r;
          }),
        )
      ).flat(),
    mainRuns: async () => {
      const r = await api(`/repos/${repo}/actions/workflows/${file}/runs?branch=main&status=completed&per_page=100`, token);
      if (!Array.isArray(r?.workflow_runs)) throw new Error(`${file} runs on main: not a list`);
      return r.workflow_runs;
    },
    contains: async (sha, head) =>
      ['ahead', 'identical'].includes((await api(`/repos/${repo}/compare/${sha}...${head}?per_page=1`, token))?.status),
    mergeBase: async (base, head) =>
      (await api(`/repos/${repo}/compare/${base}...${head}?per_page=1`, token))?.merge_base_commit?.sha ?? null,
    files: (n) => pullFiles((path) => api(path, token), repo, n),
    dirNames: async (dir, ref) => {
      const list = await api(`/repos/${repo}/contents/${dir.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`, token);
      if (!Array.isArray(list) || list.length >= 1000) throw new Error(`${dir} could not be listed whole`);
      return list.map((e) => String(e?.name));
    },
    journeyFiles: async (ref) => {
      const list = await api(`/repos/${repo}/contents/apps/customer/tests/real-app?ref=${ref}`, token);
      if (!Array.isArray(list) || list.length >= 1000) throw new Error('the real-app folder could not be listed whole');
      return new Set(
        list.filter((e) => e?.type === 'file' && JOURNEY_TEST.test(`apps/customer/tests/real-app/${e.name}`)).map((e) => e.name),
      );
    },
    async text(path, ref) {
      const url = `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`;
      const res = await getTried(url, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github.raw+json' },
        redirect: 'follow',
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
      return res.text();
    },
    journeyTexts: async (ref) => {
      if (!SHA40.test(String(ref))) throw new Error('journeyTexts: a head sha is needed');
      const list = await api(`/repos/${repo}/contents/apps/customer/tests/real-app?ref=${ref}`, token);
      if (!Array.isArray(list) || list.length >= 1000) throw new Error('the real-app folder could not be listed whole');
      const names = list.filter((e) => e?.type === 'file' && e.name.endsWith('.mjs')).map((e) => e.name);
      const [owner, name] = repo.split('/');
      const out = new Map();
      for (let i = 0; i < names.length; i += 100) {
        const part = names.slice(i, i + 100);
        const fields = part.map(
          (f, k) =>
            `f${k}: object(expression: ${JSON.stringify(`${ref}:apps/customer/tests/real-app/${f}`)}) { ... on Blob { text isTruncated } }`,
        );
        const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields.join(' ')} } }`;
        const res = await getTried('/graphql', {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ query, variables: { owner, name } }),
        });
        if (!res.ok) throw new Error(`GraphQL: HTTP ${res.status}`);
        const got = await res.json();
        if (got.errors?.length || !got.data?.repository) throw new Error('GraphQL: the journey files could not be read');
        part.forEach((f, k) => {
          const blob = got.data.repository[`f${k}`];
          if (typeof blob?.text !== 'string' || blob.isTruncated) throw new Error(`${f} could not be read whole`);
          out.set(f, blob.text);
        });
      }
      return out;
    },
    verdictOf: (report, run, { headMoney = null, headBaseline = null } = {}) =>
      fullVerdict({ repo, report, run, inputs: baseInputs(), headMoney, headBaseline }),
    headMoney: (ref) => moneyVia(repo, token, ref),
  };
}

const BASE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
let base = null;
const baseInputs = () =>
  (base ??= {
    ...rootInputs(BASE_ROOT),
    proven: provenAt(BASE_ROOT),
    onMain: journeyFilesAt(BASE_ROOT),
    reports: new Map(),
    memo: new Map(),
  });

export function journeyFilesAt(root) {
  try {
    return new Set(readdirSync(join(root, 'apps/customer/tests/real-app')).filter((f) => f.endsWith('.pw.mjs')));
  } catch {
    return null;
  }
}

export function fullVerdict({ repo, report, run, inputs, read = fetchInputs, headMoney = null, headBaseline = null }) {
  const { baseline, money, reports, memo } = inputs;
  const betaPull =
    run?.event === 'pull_request' &&
    !isMainRun(run, repo) &&
    isBetaPull({ headRef: run?.head_branch, headRepo: run?.head_repository?.full_name, repo });
  const offBeta = betaPull ? betaLane({ beta: report?.beta, guard: inputs.guard, modules: inputs.owners, orders: inputs.orders }) : NO_LANE;
  if (!isMainRun(run, repo)) {
    const failingRegression = (baseline?.steps ?? []).some((e) => e?.state === 'regression' && report?.states?.[e.step] === 'failed');
    const got = failingRegression ? read({ repo, baseline, thisRun: run, reports, memo, log: () => {}, issuesOnly: true }) : null;
    const v = judgeOwn({
      newest: report,
      proven: inputs.proven,
      money,
      baseline,
      target: new Set(report?.ran ?? []),
      listed: Object.keys(headMoney ?? money),
      offBeta,
      headMoney,
      headBaseline,
      issues: got?.issues ?? {},
    });
    const problems = (got?.problems ?? []).map((why) => ({ step: '(input)', why }));
    return { red: [...problems, ...v.red], failing: v.failing, missing: [], lastPass: {}, moneyByHead: v.moneyByHead, offBeta: v.offBeta };
  }
  const got = read({ repo, baseline, thisRun: run, reports, memo, log: () => {} });
  const red = got.problems.map((why) => ({ step: '(input)', why }));
  if (!got.named) return { red, failing: 0, missing: [] };
  if (!Array.isArray(got.named.ran))
    return { red: [...red, { step: '(input)', why: "the named run's report has no list of the files it ran" }], failing: 0, missing: [] };
  const have = new Set(report.ran ?? []);
  const onMain = inputs.onMain instanceof Set ? inputs.onMain : null;
  const missing = got.named.ran.filter((f) => !have.has(f) && (onMain === null || onMain.has(f)));
  const target = missing.length ? have : null;
  const v = judge({
    newest: report,
    named: got.named,
    baseline,
    money,
    passedSince: got.passedSince,
    issues: got.issues,
    target,
    headMoney,
    headBaseline: headMoney ? (headBaseline ?? baseline) : null,
    offBeta,
  });
  const lastPass = {};
  for (const { step } of v.red) {
    const n = got.passedSince?.[step];
    lastPass[step] =
      n !== undefined
        ? (got.shas?.[n] ?? '')
        : got.named.states?.[step] === 'passed' || got.named.tests?.[step] === 'passed'
          ? String(baseline?.run?.sha ?? '')
          : null;
  }
  return { red: [...red, ...v.red], failing: v.failing, missing, lastPass, moneyByHead: v.moneyByHead ?? [], offBeta: v.offBeta ?? [] };
}

export async function moneyAt({ list, blobs, text }) {
  const dirs = [];
  for (const parent of ['apps', 'services', 'packages', 'tooling'])
    for (const e of (await list(parent)) ?? []) if (e?.type === 'dir') dirs.push(`${parent}/${e.name}`);
  const crates = ((await list('crates')) ?? [])
    .filter((e) => e?.type === 'dir' && /^svc-[a-z0-9-]+$/.test(e.name))
    .map((e) => `crates/${e.name}`);
  const got = await blobs([...dirs.map((d) => `${d}/package.json`), ...crates.map((d) => `${d}/Cargo.toml`)]);
  const manifests = new Map();
  for (const d of dirs) {
    const t = got.get(`${d}/package.json`);
    if (typeof t === 'string') manifests.set(d, JSON.parse(t));
  }
  for (const d of crates)
    if (typeof got.get(`${d}/Cargo.toml`) === 'string') manifests.set(d, { name: d.slice('crates/'.length), rustService: true });
  const read = async (p) => {
    const t = await text(p);
    if (typeof t !== 'string') throw new Error(`${p} could not be read`);
    return JSON.parse(t);
  };
  return moneyRule({ journeys: await read('docs/roadmap/journeys.json'), slices: await read('docs/roadmap/slices.json'), manifests });
}

function moneyVia(repo, token, ref) {
  if (!SHA40.test(String(ref))) throw new Error('moneyVia: a head sha is needed');
  const [owner, name] = repo.split('/');
  return moneyAt({
    list: async (dir) => {
      const res = await getTried(`/repos/${repo}/contents/${dir}?ref=${ref}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
        redirect: 'follow',
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(httpMessage(`/repos/${repo}/contents/${dir}`, res));
      const got = await res.json();
      if (!Array.isArray(got) || got.length >= 1000) throw new Error(`${dir} could not be listed whole`);
      return got;
    },
    blobs: async (paths) => {
      const out = new Map();
      for (let i = 0; i < paths.length; i += 100) {
        const part = paths.slice(i, i + 100);
        const fields = part.map(
          (p, k) => `f${k}: object(expression: ${JSON.stringify(`${ref}:${p}`)}) { ... on Blob { text isTruncated } }`,
        );
        const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields.join(' ')} } }`;
        const res = await getTried('/graphql', {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ query, variables: { owner, name } }),
        });
        if (!res.ok) throw new Error(`GraphQL: HTTP ${res.status}`);
        const got = await res.json();
        if (got.errors?.length || !got.data?.repository) throw new Error("GraphQL: the head's manifests could not be read");
        part.forEach((p, k) => {
          const blob = got.data.repository[`f${k}`];
          if (blob === null) return out.set(p, null);
          if (typeof blob?.text !== 'string' || blob.isTruncated) throw new Error(`${p} could not be read whole`);
          out.set(p, blob.text);
        });
      }
      return out;
    },
    text: (p) => makeIo(repo, token).text(p, ref),
  });
}

export const moneyInput = (path) =>
  ['docs/roadmap/journeys.json', 'docs/roadmap/slices.json', BASELINE_PATH].includes(path) ||
  /^(?:apps|services|packages|tooling)\/[^/]+\/package\.json$/.test(path) ||
  /^crates\/[^/]+\/Cargo\.toml$/.test(path);

/** External: GitHub lists at most 3,000 changed files of a pull request. */
export async function pullFiles(get, repo, n) {
  const all = [];
  for (let page = 1; page <= 30; page++) {
    const r = await get(`/repos/${repo}/pulls/${n}/files?per_page=100&page=${page}`);
    if (!Array.isArray(r)) throw new Error(`#${n}'s files: not a list`);
    all.push(...r);
    if (r.length < 100) return pullFilePaths(all);
  }
  throw new Error(`#${n} changes 3,000 files or more, which GitHub can't list whole`);
}

export const JOURNEY_TEST = /^apps\/customer\/tests\/real-app\/(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/;

export function fileSteps(journey, text) {
  const out = new Set();
  const id = journey.replace(/[-]/g, '\\-');
  const re = new RegExp(`\\btest(?:\\.[a-z]+)*\\(\\s*[\`'"](?:\\$\\{J\\}|${id})\\s*#(\\d+)\\b`, 'g');
  for (const m of String(text ?? '').matchAll(re)) if (Number(m[1]) <= STEP_MAX) out.add(`${journey}#${Number(m[1])}`);
  return [...out].sort(byStep);
}

export function judgeTouched({ title, body, touched, repo }) {
  if (!touched.length) return { ok: true, lines: [] };
  const reverts = revertOf({ title, body, repo });
  if (reverts) return { ok: true, lines: [`a revert of #${reverts} (GitHub's Revert form): its journey tests need no steps named`] };
  const left = exemptions(body);
  const named = new Set([...titleSteps(title), ...left.steps]);
  const lines = [];
  const derived = new Set();
  let ok = true;
  for (const { file, journey, steps, from, siblings = [] } of touched) {
    if (steps.some((k) => named.has(k))) continue;
    if (!steps.length && siblings.length) {
      lines.push(
        `${file} holds no \`test(\` titled \`${journey} #n\` at the head or the base; ${journey}'s steps live in ${siblings.join(', ')}, so it changes none, and its run on this head must still be clean`,
      );
      continue;
    }
    if (!steps.length) {
      ok = false;
      lines.push(
        `${file} changes a journey test, but no \`test(\` titled \`${journey} #n\` could be read in it, so the steps it touches can't be named; the seal fails closed`,
      );
      continue;
    }
    for (const k of steps) derived.add(k);
    lines.push(
      `${file} ${from === 'base' ? 'retitles out the last of its steps, ' : 'changes the tests of '}${steps.map((k) => k.replace('#', ' #')).join(', ')}, and neither the title nor a Left-or-replaced line names any of them, so the seal judges them all on this head`,
    );
  }
  return { ok, lines, derived: [...derived].sort(byStep) };
}

export function titleBeforePush({ title, body, touched, repo }) {
  const runOf = ({ journey, steps }) => `${journey} ${steps.map((k) => `#${k.split('#')[1]}`).join(' ')}`;
  const need = touched.filter((t) => t.steps.length).map(runOf);
  if (title == null) return { ok: true, need };
  const pass = (t) => judgeTouched({ title: t, body, touched, repo }).ok && !titleProblems(t).length;
  if (pass(title)) return { ok: true, need };
  let fix = title;
  for (const t of touched.filter((t) => t.steps.length && !t.steps.some((k) => titleSteps(fix).includes(k)))) {
    const at = new RegExp(`\\b${t.journey}\\b(?!\\s*#)`, 'i');
    fix = at.test(fix) ? fix.replace(at, runOf(t)) : fix.replace(/( \(#\d+\))?\s*$/, (end) => `, ${runOf(t)}${end}`);
  }
  return {
    ok: false,
    need,
    lines: [...titleProblems(title), ...judgeTouched({ title, body, touched, repo }).lines],
    fix: pass(fix) ? fix : null,
  };
}

export function revertOf({ title, body, repo }) {
  if (!isRevert(title) || !repo) return null;
  const esc = String(repo).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^Reverts ${esc}#(\\d+)[ \\t]*$`, 'm').exec(String(body ?? '').replace(/\r/g, ''));
  return m ? Number(m[1]) : null;
}

export const AUTO_REVERT_BRANCH = /^revert\/auto-([0-9a-f]{10})$/;
export const AUTO_REVERT_AUTHOR = 'intafaced-mac-agents[bot]';
const REVERTS_COMMIT = /^This reverts commit ([0-9a-f]{40})\.$/m;
const CULPRIT_PULL = /^Revert #(\d+), which turned the Real-app journeys red \(run \d+\)$/;

export function autoRevertScope({ pull, repo, paths, commits, culprit, culpritTitle = '', journeyFiles }) {
  const origin = autoRevertOrigin({ pull, repo, commits });
  if (!origin) return null;
  const no = (why) => ({ ok: false, why: `an automatic revert's branch, but ${why}, so it runs the ordinary scope` });
  if (!origin.sha) return no(origin.why);
  const { sha } = origin;
  if (!Array.isArray(culprit?.files) || culprit.sha !== sha) return no(`the reverted commit ${sha.slice(0, 10)} could not be read`);
  const own = new Set(pullFilePaths(culprit.files));
  const outside = paths.filter((f) => !own.has(f));
  if (outside.length) return no(`it changes ${outside.length} file(s) the reverted commit didn't`);
  const failing = /^- Failing: (.+)$/m.exec(String(pull?.body ?? '').replace(/\r/g, ''))?.[1] ?? '';
  const journeys = new Set([
    ...[...failing.matchAll(/`(J-[a-z][a-z0-9-]*-\d+) #\d+`/g)].map((m) => m[1]),
    ...paths.map((f) => JOURNEY_TEST.exec(f)?.[1]).filter(Boolean),
    ...stepsIn(culpritTitle).map(journeyOf),
  ]);
  const dir = 'apps/customer/tests/real-app';
  const files = [...journeyFiles].filter((f) => journeys.has(JOURNEY_TEST.exec(`${dir}/${f}`)?.[1])).sort();
  if (!files.length) return no('it names no journey file');
  return {
    ok: true,
    sha,
    files,
    why: `the automatic revert of ${sha.slice(0, 10)} runs the journeys that failed on main and the reverted change's own (${files.length}); main's full journeys run after the merge guards main`,
  };
}

export function autoRevertOrigin({ pull, repo, commits }) {
  const branch = AUTO_REVERT_BRANCH.exec(String(pull?.head?.ref ?? ''));
  if (!branch) return null;
  if (pull?.head?.repo?.full_name !== repo) return { why: 'its head is not in this repository' };
  if (pull?.user?.login !== AUTO_REVERT_AUTHOR || pull?.user?.type !== 'Bot') return { why: `it was not opened by ${AUTO_REVERT_AUTHOR}` };
  if (!Array.isArray(commits) || commits.length !== 1) return { why: 'it does not hold exactly one commit' };
  const sha = REVERTS_COMMIT.exec(String(commits[0]?.commit?.message ?? ''))?.[1];
  if (!sha || !sha.startsWith(branch[1])) return { why: `its commit does not say it reverts ${branch[1]}` };
  return { sha };
}

export function pureRevert({ origin, culprit, parent, paths, sinceCulprit, parentOnMain, parentSince, restored }) {
  if (!origin) return null;
  const no = (why) => ({ ok: false, why: `not a pure revert: ${why}, so the seal judges it in full` });
  if (!origin.sha) return no(origin.why);
  const { sha } = origin;
  const short = sha.slice(0, 10);
  if (culprit?.sha !== sha || !Array.isArray(culprit?.files) || !culprit.files.length || culprit.files.length >= 300)
    return no(`the reverted commit ${short} could not be read whole`);
  if (!Array.isArray(culprit.parents) || culprit.parents.length !== 1 || !SHA40.test(String(culprit.parents[0]?.sha)))
    return no(`the reverted commit ${short} does not have exactly one parent`);
  if (!SHA40.test(String(parent ?? ''))) return no("its commit's parent could not be read");
  const own = new Set(pullFilePaths(culprit.files));
  const mine = new Set(paths ?? []);
  const extra = [...mine].filter((f) => !own.has(f));
  const missing = [...own].filter((f) => !mine.has(f));
  if (extra.length || missing.length)
    return no(
      `it changes ${extra.length ? `${extra.length} file(s) the reverted commit didn't (${extra.slice(0, 3).join(', ')})` : ''}${extra.length && missing.length ? ' and ' : ''}${missing.length ? `not ${missing.length} of its files (${missing.slice(0, 3).join(', ')})` : ''}`,
    );
  const changed = (c) => {
    if (!['ahead', 'identical'].includes(c?.status) || !Array.isArray(c?.files) || c.files.length >= 300) return null;
    return pullFilePaths(c.files).filter((f) => own.has(f));
  };
  const since = changed(sinceCulprit);
  if (!since) return no(`main's history since ${short} could not be read whole, or does not hold it`);
  if (since.length) return no(`main changed ${since.length} of its files since ${short} (${since.slice(0, 3).join(', ')})`);
  if (!changed(parentOnMain)) return no("its commit's parent is not in main's history");
  const base = changed(parentSince);
  if (!base) return no(`its commit's parent does not hold ${short}`);
  if (base.length) return no(`its commit's parent has ${base.length} of the reverted files changed since ${short}`);
  const left = changed(restored);
  if (!left) return no("its head could not be compared with the reverted commit's parent");
  if (left.length) return no(`${left.length} of the reverted files differ from before ${short} (${left.slice(0, 3).join(', ')})`);
  return {
    ok: true,
    sha,
    why: `a pure revert of ${short}: merged, main's tree has its ${own.size} file(s) back as main held them before it and nothing else changed, so no journeys are judged here; main's full journeys run after the merge judges it`,
  };
}

export async function readPureRevert({ io, repo, pull, number, paths, main = pull?.base?.ref }) {
  if (!AUTO_REVERT_BRANCH.test(String(pull?.head?.ref ?? ''))) return null;
  try {
    const commits = await io.pullCommits(number);
    const origin = autoRevertOrigin({ pull, repo, commits });
    if (!origin?.sha) return pureRevert({ origin });
    const head = String(pull.head.sha);
    const parents = commits[0]?.parents ?? [];
    const parent = parents.length === 1 ? parents[0]?.sha : null;
    const culprit = await io.commit(origin.sha);
    const before = culprit?.parents?.[0]?.sha;
    if (!SHA40.test(String(parent)) || !SHA40.test(String(before)) || !main) return pureRevert({ origin, culprit, parent, paths });
    const [sinceCulprit, parentOnMain, parentSince, restored] = await Promise.all([
      io.compare(origin.sha, main),
      io.compare(parent, main),
      io.compare(origin.sha, parent),
      io.compare(before, head),
    ]);
    return pureRevert({ origin, culprit, parent, paths, sinceCulprit, parentOnMain, parentSince, restored });
  } catch (e) {
    return { ok: false, why: `not a pure revert: it could not be read (${e.message}), so the seal judges it in full` };
  }
}

export const autoRevertPlan = (scope) => (scope?.ok ? { files: scope.files, why: scope.why } : { files: null, why: scope?.why ?? '' });

export const autoRevertCulprit = (title) => Number(CULPRIT_PULL.exec(String(title ?? ''))?.[1]) || null;

export async function readAutoRevertScope({ io, repo, pull, number, paths }) {
  if (!AUTO_REVERT_BRANCH.test(String(pull?.head?.ref ?? ''))) return null;
  const commits = await io.pullCommits(number);
  const sha = REVERTS_COMMIT.exec(String(commits?.[0]?.commit?.message ?? ''))?.[1];
  const culprit = sha ? await io.commit(sha) : null;
  const n = autoRevertCulprit(pull.title);
  const culpritTitle = n ? String((await io.pull(n))?.title ?? '') : '';
  const journeyFiles = await io.journeyFiles(pull.head.sha);
  return autoRevertScope({ pull, repo, paths, commits, culprit, culpritTitle, journeyFiles });
}

export async function revertSpent({ io, repo, pull, culprit }) {
  if (!io.mainRuns || !io.reportOf || !io.contains) return null;
  const all = (await io.mainRuns()) ?? [];
  const newest = all
    .filter((r) => isMainRun(r, repo) && r?.path === JOURNEYS_WORKFLOW && r?.repository?.full_name === repo)
    .filter((r) => r.status === 'completed' && !['cancelled', 'skipped'].includes(r.conclusion))
    .sort(newestCreated)[0];
  if (!newest || !SHA40.test(String(newest.head_sha))) return null;
  const rep = await io.reportOf(newest);
  if (!rep || rep.error) return null;
  const d = spentWhy(pull, {
    repo,
    states: new Map(Object.entries(rep.states ?? {})),
    holdsCulprit: SHA40.test(String(culprit)) ? await io.contains(culprit, newest.head_sha) : false,
    pastRed: await pastEveryRed(pull.body, (id) => {
      const redHead = all.find((r) => r.id === id)?.head_sha;
      return SHA40.test(String(redHead ?? '')) && io.contains(redHead, newest.head_sha);
    }),
  });
  return d.close
    ? `main no longer needs this revert: main's journeys run ${newest.run_number ?? newest.id} on ${newest.head_sha.slice(0, 10)} ${d.why}, so it would undo a change that is not the cause (journeys-revert.mjs spent closes it)`
    : null;
}

export async function touchedSteps({ paths, head, base, text, journeyFiles = null }) {
  const out = [];
  let names;
  const dir = 'apps/customer/tests/real-app';
  for (const file of [...new Set(paths)].sort()) {
    const m = JOURNEY_TEST.exec(file);
    if (!m) continue;
    const atHead = await text(file, head);
    const atBase = atHead === null || !fileSteps(m[1], atHead).length ? await text(file, base) : null;
    if (atHead === null && atBase === null) throw new Error(`${file} could not be read at the head or the base`);
    const steps = fileSteps(m[1], atHead ?? atBase);
    if (steps.length) {
      out.push({ file, journey: m[1], steps });
      continue;
    }
    const before = fileSteps(m[1], atBase);
    if (before.length) {
      out.push({ file, journey: m[1], steps: before, from: 'base' });
      continue;
    }
    const siblings = [];
    if (journeyFiles) {
      names ??= [...(await journeyFiles(head))].sort();
      for (const n of names) {
        const f = `${dir}/${n}`;
        if (f === file || JOURNEY_TEST.exec(f)?.[1] !== m[1]) continue;
        if (fileSteps(m[1], await text(f, head)).length) siblings.push(f);
      }
    }
    out.push({ file, journey: m[1], steps: [], siblings });
  }
  return out;
}

export const MAIN_LOOKBACK = 10;
export const journeyOf = (step) => String(step).split('#')[0];
const reasonOf = (why) => String(why).replace(/\d+/g, 'N');
const newestCreated = (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.run_number - a.run_number || b.id - a.id;

export async function mainReference({ repo, mainRuns, contains, reportOf, verdictOf }) {
  const mine = (mainRuns ?? [])
    .filter((r) => isMainRun(r, repo) && r?.path === JOURNEYS_WORKFLOW && r?.repository?.full_name === repo)
    .filter((r) => r.status === 'completed' && !['cancelled', 'skipped'].includes(r.conclusion))
    .sort(newestCreated)
    .slice(0, MAIN_LOOKBACK);
  for (const r of mine) {
    if (!SHA40.test(String(r.head_sha)) || !(await contains(r.head_sha))) continue;
    const rep = (await reportOf(r)) ?? { error: 'no report' };
    if (rep.error) throw new Error(`main's run ${r.id} report couldn't be read (${rep.error})`);
    const v = await verdictOf(rep, r);
    if (v.missing?.length) continue;
    const problems = v.red.filter((x) => x.step === '(input)').map((x) => x.why);
    const red = new Map(v.red.map((x) => [x.step, x.why]));
    return { run: r, red, lastPass: v.lastPass ?? {}, problems, runTests: rep.runTests ?? {}, aside: rep.aside ?? [] };
  }
  return null;
}

export const kindOfLine = (why) => /, (skipped|missing) now\b/.exec(String(why))?.[1] ?? 'failed';
const sameOnMain = (main, x) =>
  x.step !== '(input)' &&
  main.red.has(x.step) &&
  (x.own === true ? x.kind === kindOfLine(main.red.get(x.step)) : reasonOf(main.red.get(x.step)) === reasonOf(x.why));

export const redKinds = (red) => (red.length && red.every((x) => x.onMain) ? ["main's"] : ['yours']);
export const KIND_ORDER = ['yours', "main's", 'runner'];
export const kindTitle = (kinds, title) => {
  const k = KIND_ORDER.filter((x) => (kinds ?? []).includes(x));
  return k.length ? `${k.join(' + ')}: ${title}` : title;
};

export async function splitInherited({ red, main: inHistory, latest }) {
  const main = inHistory ?? latest ?? null;
  if (!main) return { blocking: red, passed: [], notes: [`no finished full run on main is in this head's history, so every red counts`] };
  const at = `main's ${inHistory ? '' : 'newest '}run ${main.run.id} on ${String(main.run.head_sha).slice(0, 10)}${inHistory ? '' : " (none is in this head's history)"}`;
  if (main.problems.length)
    return { blocking: red, passed: [], notes: [`${at} has unreadable inputs (${main.problems[0]}), so every red counts`] };
  const blocking = [];
  const passed = [];
  for (const x of red) {
    if (!sameOnMain(main, x)) blocking.push(x);
    else
      passed.push({
        step: x.step,
        why: `${at} has it red too${x.money !== false ? ', a money step' : ''}; it is main's, which this pull request adds no new red to (project-state decision PR #4578)`,
      });
  }
  return { blocking, passed, notes: passed.length ? [`reds inherited from main are read against ${at}`] : [] };
}

export const MAINS_TEST_PATHS = ['apps/customer/tests/', 'apps/customer/playwright'];
const FLAKY_TITLE = /^Flaky (?:money )?step on main: (J-[\w-]+)((?: #\d+)+)\s*$/;
export function trackingIssue(issues, step) {
  const journey = journeyOf(step);
  const n = String(step).split('#')[1];
  return (issues ?? []).find((i) => {
    if (i?.state !== 'open' || i?.pull_request) return false;
    const labels = (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
    if (labels.includes('regression') && i.title === `Journey broken on main: ${journey}`) return true;
    const m = labels.includes('flaky') ? FLAKY_TITLE.exec(String(i.title)) : null;
    return Boolean(m && m[1] === journey && m[2].trim().split(/\s+/).includes(`#${n}`));
  });
}
export function mainsOwn({ blocking, latest, issues, touches }) {
  if (touches.shared || !latest || latest.problems.length) return { blocking, passed: [] };
  const tests = [...touches.paths].find((p) => MAINS_TEST_PATHS.some((t) => p.startsWith(t)));
  const at = `main's newest finished run ${latest.run.id} on ${String(latest.run.head_sha).slice(0, 10)}`;
  const out = { blocking: [], passed: [] };
  for (const x of blocking) {
    const journey = journeyOf(x.step);
    const issue = sameOnMain(latest, x) ? trackingIssue(issues, x.step) : null;
    if (!issue) out.blocking.push(x);
    else if (touches.journeys.has(journey) || tests)
      out.blocking.push({
        ...x,
        why: `${x.why}; ${at} has it red too (#${issue.number}), but this pull request changes ${tests ? printable(tests) : journey}, so it is this pull request's`,
      });
    else out.passed.push({ step: x.step, why: `it is main's: ${at} has it red too and #${issue.number} tracks it there` });
  }
  return out;
}

export function failsAtRandom({ blocking, latest, touches, now = Date.now() }) {
  const tests = [...touches.paths].some((p) => MAINS_TEST_PATHS.some((t) => p.startsWith(t)));
  if (touches.shared || tests || !latest || latest.problems.length) return { blocking, passed: [] };
  const aside = new Map(latest.aside.filter((e) => e?.active === true && Date.parse(e.until) > now).map((e) => [e.step, e]));
  const out = { blocking: [], passed: [] };
  for (const x of blocking) {
    const e = aside.get(x.step);
    if (!e || x.money !== false || (x.kind ?? kindOfLine(x.why)) !== 'failed' || touches.journeys.has(journeyOf(x.step)))
      out.blocking.push(x);
    else
      out.passed.push({
        step: x.step,
        why: `it fails at random on main too: set aside there since run ${e.since}, until ${new Date(e.until).toISOString()}, and it moves no money (project-state decision PR #5008)`,
      });
  }
  return out;
}

async function splitOrAll(inherited, red, run) {
  if (!red.length || !inherited) return { blocking: red, passed: [], notes: [] };
  try {
    return await inherited(red, run);
  } catch (e) {
    return { blocking: red, passed: [], notes: [`which reds main already had couldn't be read (${e.message}), so every red counts`] };
  }
}
const NEVER_RAN = new Set(['skipped', 'none']);
export const sameFailure = (main, head) =>
  Boolean(main && main !== 'passed' && head && head !== 'passed') &&
  !NEVER_RAN.has(head.status) &&
  main.status === head.status &&
  main.first === head.first &&
  head.diff.every((l) => main.diff.includes(l));
export const inheritedLines = (split) => [
  ...split.notes,
  ...split.passed.map((x) => `${x.step} is red on this head and inherited: ${x.why}`),
];

/** External: GitHub keeps 10 notices a step. */
export const MAINS_TITLE = "main's: ";
export const MAINS_NOTICES = 10;
const INHERITED_LINE = /(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+#\d+) is red on this head and inherited: (.*)$/;
const escapeData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
export function mainsNotices(lines) {
  const seen = new Map();
  for (const l of lines ?? []) {
    const m = INHERITED_LINE.exec(String(l));
    if (m && !seen.has(m[1])) seen.set(m[1], m[2]);
  }
  return [...seen].slice(0, MAINS_NOTICES).map(([step, why]) => `::notice title=${MAINS_TITLE}${step}::${escapeData(why)}`.slice(0, 1000));
}

export function mapChosenAt(runs) {
  const made = (rs) => rs.map((r) => Date.parse(r?.created_at)).filter(Number.isFinite);
  const pulls = made((runs ?? []).filter((r) => r?.event === 'pull_request'));
  if (pulls.length) return Math.min(...pulls);
  const any = made(runs ?? []);
  return any.length ? Math.max(...any) : null;
}

async function runMap(io, head) {
  let before = Date.now();
  try {
    before = mapChosenAt((io.runs ? await io.runs(head) : []) ?? []) ?? before;
  } catch {}
  return io.reachMap ? await io.reachMap(before) : loadMap();
}

export async function namedSealInputs({ io, pull, head }) {
  const ids = namedJourneyIds({ title: pull?.title, branch: pull?.head?.ref });
  if (!ids.length || !io.journeyFiles) return null;
  let journeyFiles = null;
  try {
    journeyFiles = await io.journeyFiles(head);
  } catch {
    return null;
  }
  let texts = null;
  if (pull?.stack?.length && io.journeyTexts) {
    try {
      texts = await io.journeyTexts(head);
    } catch {
      texts = null;
    }
  }
  return namedInputs({
    ids,
    journeyFiles,
    importers: texts ? (stack) => stackImporters(stack, texts) : null,
  });
}

export async function reachInputs({ io, paths, head, base, text }) {
  const kinds = paths.map((p) => [p, pathKind(p)]);
  const product = kinds.filter(([, k]) => k.product).map(([p]) => p);
  if (!kinds.some(([, k]) => k.kind !== 'none') || !io.mainRuns || !io.journeyFiles) return null;
  const map = await runMap(io, head);
  let behind = null;
  try {
    behind = runsBehind(map, await io.mainRuns());
  } catch {
    behind = null;
  }
  let journeyFiles = null;
  try {
    journeyFiles = await io.journeyFiles(head);
  } catch {
    journeyFiles = null;
  }
  const subs = new Map();
  for (const p of product.filter((f) => f.startsWith('services/'))) {
    let t;
    try {
      t = await text(p, head);
    } catch {
      t = undefined;
    }
    subs.set(p, t === undefined ? true : t !== null && (await subscribesVia(p, (f) => (f === p ? t : text(f, head)))));
  }
  const want = headWanted(map, paths);
  let headIn = null;
  if (want)
    try {
      const mb = await io.mergeBase(base, head);
      if (!SHA40.test(String(mb))) throw new Error('no merge base');
      headIn = await readHead(map, want, {
        read: (p) => text(p, head),
        list: (d) => io.dirNames(d, head),
        mergeBase: mb,
        atBase: async (u) => (await text(u, mb)) !== null,
        compare: io.compare,
      });
    } catch {
      headIn = {};
    }
  return {
    map,
    behind,
    journeyFiles,
    subscribes: (p) => subs.get(p) ?? false,
    head: headIn,
    ...(io.reachMode ? { mode: io.reachMode } : {}),
  };
}

const STALE_RENDER = /^apps\/customer\/render-record\//;
const STALE_SHELL =
  /^(?:packages\/ui\/src\/|apps\/customer\/src\/(?:app|shared|styles|theme)\/|apps\/customer\/index\.html$|apps\/customer\/scripts\/render-record)/;
const STALE_HARNESS =
  /^(?:tooling\/scripts\/local-test-stack\.mjs$|tooling\/scripts\/local-stack-services\/|tooling\/scripts\/local-stack-fixtures\/|tooling\/scripts\/journey-world\.mjs$|apps\/customer\/tests\/real-app\/(?:real-app\.playwright\.config|journey|stack|services|world-line|world-restore|way-in|test-browser|as-beta|launch|venue|venue-reads|venue-door)\.mjs$)/;
const STALE_NON_RUNTIME =
  /(?:^|\/)(?:README|CHANGELOG|AGENTS|CLAUDE|LICENSE|.*\.md)$|^\.(?:github\/ISSUE_TEMPLATE|vscode)\/|\/(?:tests?|__tests__|fixtures|stories)\/|\.(?:test|spec|compare)\.[cm]?[jt]sx?$/;

export function staleScope(files) {
  const rt = new Set();
  const domains = new Set();
  let render = false;
  let shell = false;
  let harness = false;
  for (const raw of files ?? []) {
    const p = String(raw);
    if (STALE_RENDER.test(p)) {
      render = true;
      rt.add(p);
      continue;
    }
    if (JOURNEY_TEST.test(p)) {
      rt.add(p);
      continue;
    }
    if (STALE_HARNESS.test(p)) {
      harness = true;
      rt.add(p);
      continue;
    }
    if (STALE_NON_RUNTIME.test(p)) continue;
    const key = p.replace(/^crates\/(svc-[a-z0-9-]+)\//, 'services/$1/');
    if (STALE_SHELL.test(key)) {
      shell = true;
      rt.add(key);
    }
    const feat = /^apps\/customer\/src\/(?:features|screens)\/([^/]+)\//.exec(key);
    if (feat) {
      domains.add(`feat:${feat[1]}`);
      rt.add(key);
    }
    if (key.startsWith('apps/customer/src/')) {
      rt.add(key);
      continue;
    }
    const svc = /^(services\/svc-[a-z0-9-]+)\//.exec(key);
    if (svc) {
      domains.add(svc[1]);
      rt.add(key);
      continue;
    }
    const pkg = /^(packages\/[a-z0-9-]+)\//.exec(key);
    if (pkg) {
      domains.add(pkg[1]);
      rt.add(key);
      continue;
    }
    const crate = /^(crates\/[a-z0-9-]+)\//.exec(key);
    if (crate) {
      domains.add(crate[1]);
      rt.add(key);
      continue;
    }
    if (key.startsWith('apps/')) rt.add(key);
  }
  return { rt, domains, render, shell, harness };
}

const THE_LEDGER = ['packages/ledger-client', 'services/svc-ledger'];
export function usesAt(root) {
  const uses = new Map(Object.entries(workspace(root).deps).map(([dir, deps]) => [dir, new Set(deps)]));
  const key = (crate) => (crate.startsWith('svc-') ? `services/${crate}` : `crates/${crate}`);
  for (const crate of readdirSync(join(root, 'crates'))) {
    const f = join(root, 'crates', crate, 'Cargo.toml');
    if (!existsSync(f)) continue;
    const live = readFileSync(f, 'utf8')
      .split(/^\[/m)
      .find((part) => part.startsWith('dependencies]'));
    const own = [...(live ?? '').matchAll(/path\s*=\s*"\.\.\/([a-z0-9-]+)/g)].map((m) => key(m[1]));
    uses.set(key(crate), new Set([...own, ...(crate.startsWith('svc-') ? THE_LEDGER : [])]));
  }
  for (const set of uses.values()) if (set.has(THE_LEDGER[0])) set.add(THE_LEDGER[1]);
  for (const set of uses.values()) for (const d of set) for (const next of uses.get(d) ?? []) set.add(next);
  return uses;
}
let usesHere;

export function staleCrossing(prFiles, mainFiles, uses = (usesHere ??= usesAt(BASE_ROOT))) {
  const a = staleScope(prFiles);
  const b = staleScope(mainFiles);
  const reasons = [];
  const sameFile = [...a.rt].filter((f) => b.rt.has(f));
  if (sameFile.length) reasons.push(`same-file(${sameFile.length}: ${printable(sameFile[0])})`);
  const sameDomain = [...a.domains].filter((d) => b.domains.has(d));
  if (sameDomain.length) reasons.push(`same-domain(${sameDomain.slice(0, 3).join(',')})`);
  if ((a.render && b.shell) || (a.shell && b.render)) reasons.push('shell-vs-render-record');
  if ((a.harness && b.rt.size) || (b.harness && a.rt.size)) reasons.push('shared-harness');
  const pairs = [...a.domains].flatMap((x) =>
    [...b.domains].flatMap((y) => (uses.get(x)?.has(y) ? [`${x} on ${y}`] : uses.get(y)?.has(x) ? [`${y} on ${x}`] : [])),
  );
  if (pairs.length) reasons.push(`depends(${pairs.slice(0, 3).join(', ')})`);
  return reasons;
}

async function changedSinceByWholeTrees(base, mainRef, treeFiles) {
  if (!base || !treeFiles) return null;
  const [was, is] = await Promise.all([treeFiles(base), treeFiles(mainRef)]).catch(() => []);
  if (!was || !is) return null;
  return [...new Set([...was.keys(), ...is.keys()])].filter((p) => was.get(p) !== is.get(p));
}

export async function judgeStaleMain({ head, mainRef, paths, compare, treeFiles, reverting }) {
  if (reverting || !compare || !mainRef) return { ok: true, lines: [], kinds: [] };
  const pr = staleScope(paths);
  if (!pr.rt.size) return { ok: true, lines: [], kinds: [] };
  let cmp;
  try {
    cmp = await compare(head, mainRef);
  } catch (e) {
    return {
      ok: false,
      kinds: ['runner'],
      lines: [
        `stale main: could not compare this head against ${printable(mainRef)} (${printable(String(e?.message ?? e)).slice(0, 120)}), so the seal fails closed`,
      ],
    };
  }
  if (cmp?.status === 'identical' || cmp?.status === 'behind' || cmp?.ahead_by === 0) return { ok: true, lines: [], kinds: [] };
  if (cmp?.status !== 'ahead' && cmp?.status !== 'diverged')
    return {
      ok: false,
      kinds: ['runner'],
      lines: [`stale main: unreadable compare status (${printable(String(cmp?.status ?? 'unknown'))}) against ${printable(mainRef)}`],
    };
  const ahead = Number(cmp.ahead_by ?? 0);
  const rawFiles = Array.isArray(cmp.files) ? cmp.files : null;
  if (!rawFiles)
    return {
      ok: false,
      kinds: ['runner'],
      lines: [`stale main: changed files on ${printable(mainRef)} could not be read`],
    };
  const onMain =
    rawFiles.length < COMPARE_FILES_MAX
      ? pullFilePaths(rawFiles)
      : await changedSinceByWholeTrees(cmp.merge_base_commit?.sha, mainRef, treeFiles);
  if (!onMain)
    return {
      ok: false,
      kinds: ['yours'],
      lines: [
        `stale main: ${printable(mainRef)} moved ${ahead} commit(s) ahead (${rawFiles.length}+ changed files, past GitHub's ${COMPARE_FILES_MAX}-file compare limit); merge origin/${printable(mainRef)} and push so CI and Real-app journeys prove the code that lands`,
      ],
    };
  const reasons = staleCrossing(paths, onMain);
  if (!reasons.length)
    return {
      ok: true,
      kinds: [],
      lines: [`stale main: ${printable(mainRef)} moved ${ahead} commit(s) ahead, all disjoint from this pull request's code`],
    };
  return {
    ok: false,
    kinds: ['yours'],
    lines: [
      `stale main: ${printable(mainRef)} moved ${ahead} commit(s) ahead of this head in crossing code (${reasons.join('; ')}); merge origin/${printable(mainRef)} and push so CI and Real-app journeys prove the code that lands`,
    ],
  };
}

export async function sealPull({ repo, number, sha, io: given, requireOpen = true, mainAt }) {
  let mainRuns;
  const headRuns = new Map();
  const io = {
    ...given,
    ...(given.mainRuns ? { mainRuns: () => (mainRuns ??= Promise.resolve().then(() => given.mainRuns())) } : {}),
    ...(given.runs
      ? {
          runs: (h) =>
            headRuns.has(h)
              ? headRuns.get(h)
              : headRuns
                  .set(
                    h,
                    Promise.resolve().then(() => given.runs(h)),
                  )
                  .get(h),
        }
      : {}),
  };
  const pull = await io.pull(number);
  const head = String(pull?.head?.sha ?? '');
  if (!SHA40.test(head)) return { ok: false, lines: [`#${number}: its head could not be read`] };
  if (sha && head !== sha)
    return { ok: false, lines: [`#${number}: its head is now ${head}, not ${sha}; the newer head gets its own seal run`] };
  if (requireOpen && pull.merged_at && io.pullsOn) {
    const merged = mergedNothingToSeal(pull, head, await io.pullsOn(head));
    if (merged) return { ok: true, lines: [merged] };
  }
  if (requireOpen && pull.state !== 'open') return { ok: false, lines: [`#${number}: is ${pull.state}`] };
  const paths = await io.files(number);
  const texts = new Map();
  const text = (f, ref) => {
    const k = `${ref}:${f}`;
    if (!texts.has(k)) texts.set(k, Promise.resolve(io.text(f, ref)));
    return texts.get(k);
  };
  const touchedFiles = await touchedSteps({ paths, head, base: pull.base?.sha, text, journeyFiles: io.journeyFiles });
  const auto = await readAutoRevertScope({ io, repo, pull, number, paths });
  const pure = io.compare ? await readPureRevert({ io, repo, pull, number, paths, main: mainAt }) : null;
  const touched = pure?.ok
    ? { ok: true, lines: [pure.why] }
    : auto?.ok
      ? { ok: true, lines: [`${auto.why}: its journey tests need no steps named`] }
      : judgeTouched({ repo, title: pull.title, body: pull.body, touched: touchedFiles });
  const atHead = new Map();
  for (const f of paths) if (RUN_FILE.test(f)) atHead.set(f, (await text(f, head)) !== null);
  const reverting = (revertOf({ title: pull.title, body: pull.body, repo }) && !paths.some(isSharedSetup)) || Boolean(pure?.ok);
  const stack = paths.filter((p) => pathKind(p).stack);
  const named = reverting || auto?.ok ? null : await namedSealInputs({ io, pull: { ...pull, stack }, head });
  const touchAt = (f) => atHead.get(f) ?? true;
  const inputs = reverting || auto?.ok ? null : await reachInputs({ io, paths, head, base: pull.base?.sha, text });
  let tooling = null;
  if (!reverting && !auto?.ok && io.toolingReach && mayBeQuiet(paths))
    try {
      tooling = (await io.toolingReach(head)) ?? null;
    } catch {
      tooling = null;
    }
  const reach = reverting
    ? { mode: 'none', full: [], files: [] }
    : auto?.ok
      ? { mode: 'files', full: [], files: auto.files, reach: [auto.why] }
      : prPick(paths, journeyTouch(paths, touchAt, inputs, named, tooling), {
          atHead: touchAt,
          reach: inputs,
          named,
        });
  const narrowed = new Set(reach.stack ?? []);
  const shared = reverting ? [] : paths.filter((p) => isSharedSetup(p) && !narrowed.has(p));
  const derived = touched.derived ?? [];
  const needRuns = titleSteps(pull.title).length || derived.length || shared.length || reach.mode !== 'none';
  let carry = { heads: [], scoped: [], lines: [] };
  if (needRuns && io.prCommits && io.compare && io.blobText)
    try {
      carry = await carriedHeads({
        head,
        commits: await io.prCommits(number),
        compare: io.compare,
        text: io.blobText,
        map: inputs?.map ?? null,
      });
    } catch (e) {
      carry = {
        heads: [],
        scoped: [],
        lines: [`earlier commits: could not be read (${printable(String(e?.message ?? e)).slice(0, 160)}), so only this head's runs count`],
      };
    }
  const carriedLines = carry.heads.length || carry.scoped?.length ? carry.lines.map((l) => `carried: ${l}`) : [];
  const carryShas = [...carry.heads, ...(carry.scoped ?? []).map((e) => e.sha)];
  const runs = needRuns ? [...(await io.runs(head)), ...(await Promise.all(carryShas.map((c) => io.runs(c)))).flat()] : [];
  const reports = new Map();
  const reportOf = (r) => {
    if (!reports.has(r.id)) reports.set(r.id, io.reportOf(r));
    return reports.get(r.id);
  };
  const headReports = new Map();
  const headReportOf = (r) => {
    if (!headReports.has(r.id))
      headReports.set(
        r.id,
        Promise.resolve(reportOf(r)).then(async (rep) =>
          rep && (!rep.error || rep.noReport) && io.earlierReports && Number(r.run_attempt ?? 1) > 1
            ? { ...rep, earlier: await io.earlierReports(r) }
            : rep,
        ),
      );
    return headReports.get(r.id);
  };
  const steps = await judgeSteps({
    sha: head,
    repo,
    title: pull.title,
    body: pull.body,
    runs,
    reportOf: headReportOf,
    derived,
    carried: carry.heads,
    scoped: carry.scoped ?? [],
  });
  const verdictOf = (rep, r) => io.verdictOf(rep, r);
  const changesMoney = paths.filter(moneyInput);
  let headMoney;
  const ownVerdictOf = async (rep, r) => {
    const v = await verdictOf(rep, r);
    if (!io.headMoney || !(changesMoney.length || (v?.red ?? []).some((x) => x?.mismatch))) return v;
    let got;
    try {
      got = await (headMoney ??= Promise.resolve().then(async () => {
        const rule = await io.headMoney(head);
        if (!paths.includes(BASELINE_PATH)) return { headMoney: rule };
        const t = await text(BASELINE_PATH, head);
        if (typeof t !== 'string') throw new Error(`${BASELINE_PATH} is not on this head`);
        return { headMoney: rule, headBaseline: JSON.parse(t) };
      }));
    } catch (e) {
      const why = `; this head's own money rule couldn't be read (${e.message}), so it stays red`;
      const red = v.red.map((x) => (x?.mismatch ? { ...x, why: x.why + why } : x));
      if (changesMoney.length)
        red.push({
          step: '(input)',
          why: `this pull request changes ${changesMoney.slice(0, 3).join(', ')}${changesMoney.length > 3 ? `, ${changesMoney.length - 3} more` : ''}, which the money rule or the baseline is read from, and its head's couldn't be read (${e.message}), so the seal fails closed`,
        });
      return { ...v, red };
    }
    return io.verdictOf(rep, r, got);
  };
  const touches = {
    journeys: new Set([
      ...touchedFiles.map((t) => t.journey),
      ...[...titleSteps(pull.title), ...exemptions(pull.body).steps].map(journeyOf),
      ...(reach.importers ?? []).map((f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1]).filter(Boolean),
    ]),
    paths: new Set(paths),
    shared: shared.length > 0,
  };
  let main;
  let latest;
  let issues;
  const inHistory = async () =>
    (main ??= mainReference({
      repo,
      mainRuns: await io.mainRuns(),
      contains: (sha) => io.contains(sha, head),
      reportOf,
      verdictOf,
    }));
  const mainRunTests = async () => {
    if (!io.mainRuns) return { none: "main's runs can't be read here" };
    const ref = await inHistory();
    if (!ref) return { none: "no finished full run on main is in this head's history" };
    const at = `${ref.run.id} on ${String(ref.run.head_sha).slice(0, 10)}`;
    if (ref.problems.length) return { none: `main's run ${at} has unreadable inputs (${ref.problems[0]})` };
    return { at, runTests: ref.runTests ?? {} };
  };
  const newestMain = async () =>
    (latest ??= mainReference({ repo, mainRuns: await io.mainRuns(), contains: async () => true, reportOf, verdictOf }));
  const inheritedFor = (full) =>
    io.mainRuns
      ? async (red) => {
          const atHead = await inHistory();
          let { blocking, passed, notes } = await splitInherited({ red, main: atHead, latest: atHead ? null : await newestMain() });
          const take = (more) => {
            blocking = more.blocking;
            passed = [...passed, ...more.passed];
          };
          if (full && io.mainIssues && !touches.shared && blocking.length)
            take(mainsOwn({ blocking, latest: await newestMain(), issues: await (issues ??= io.mainIssues()), touches }));
          if (!touches.shared && blocking.some((x) => x.money === false))
            take(failsAtRandom({ blocking, latest: await newestMain(), touches }));
          return { blocking, passed, notes };
        }
      : null;
  const inherited = inheritedFor(Boolean(reach.bounded));
  const full =
    reach.mode === 'files'
      ? await judgeTouchedRun({
          sha: head,
          repo,
          files: reach.files,
          runs,
          reportOf: headReportOf,
          verdictOf: ownVerdictOf,
          inherited,
          reach: reach.bounded ? [reach.bounded] : reach.reach,
          named: reach.named,
          branch: pull.head?.ref ?? null,
          carried: carry.heads,
          scoped: carry.scoped ?? [],
          mainRunTests,
        })
      : { ok: true, state: 'none', lines: [] };
  const stale = await judgeStaleMain({
    head,
    mainRef: mainAt ?? pull?.base?.ref,
    paths,
    compare: io.compare,
    treeFiles: io.treeFiles,
    reverting: reverting || Boolean(auto?.ok),
  });
  const culprit = pure?.ok ? pure.sha : auto?.ok ? auto.sha : null;
  const spent = culprit ? await revertSpent({ io, repo, pull, culprit }).catch(() => null) : null;
  const v = {
    ok: steps.ok && full.ok && touched.ok && stale.ok && !spent,
    stepsOk: steps.ok && touched.ok && !spent,
    fullOk: full.ok,
    staleOk: stale.ok,
    stepsKinds: [
      ...(steps.ok ? [] : (steps.kinds ?? ['yours'])),
      ...(touched.ok ? [] : (touched.kinds ?? ['yours'])),
      ...(spent ? ['yours'] : []),
    ],
    fullKinds: full.ok ? [] : (full.kinds ?? []),
    staleKinds: stale.ok ? [] : (stale.kinds ?? ['yours']),
    lines: [
      ...carriedLines,
      ...steps.lines,
      ...touched.lines,
      ...full.lines,
      ...stale.lines,
      ...(pure && !pure.ok ? [pure.why] : []),
      ...(spent ? [spent] : []),
    ],
  };
  return { ...v, lines: v.lines.map((l) => `#${number} (${head.slice(0, 10)}): ${l}`) };
}

export const SEAL = 'CI merge seal';
const SEAL_POLL_MS = 20_000;
const SEAL_POLLS = 12;

export const CI_WORKFLOW = 'ci.yml';

export const SEAL_WORKFLOWS = [
  { workflow: CI_WORKFLOW, event: 'pull_request' },
  { workflow: 'merge-seal.yml', event: 'pull_request_target' },
];

export const CI_JOBS_NAME = 'CI jobs';

export const namesCiJobs = (headCi) => String(headCi ?? '').includes(`\n    name: ${CI_JOBS_NAME}\n`);

export const SEAL_APP_ID = 6023382;

export function sealApp(rules) {
  const seals = (Array.isArray(rules) ? rules : [])
    .filter((r) => r?.type === 'required_status_checks')
    .flatMap((r) => r?.parameters?.required_status_checks ?? [])
    .filter((c) => c?.context === SEAL);
  return seals.length > 0 && seals.every((c) => c?.integration_id === SEAL_APP_ID);
}

export const isWaitingSeal = (j) =>
  j?.name !== SEAL && j?.status === 'completed' && j?.conclusion === 'skipped' && String(j?.name ?? '').includes("'CI merge seal'");

export const SEAL_INPUTS = [
  { workflow: 'ci.yml', event: 'pull_request', what: 'CI', always: true },
  { workflow: 'ci-review.yml', event: 'pull_request_target', what: 'the CI review', judge: true },
  { workflow: 'real-app-journeys.yml', event: null, what: 'Real-app journeys', journeys: true },
  { workflow: 'customer-money-browser.yml', event: 'pull_request', what: 'the money browser checks' },
  { workflow: 'model-check.yml', event: 'pull_request', what: 'the Model check', down: true },
];

export const MODEL_JOB = 'Model check';
export const MODEL_DOWN_STEP = 'Judge down';
export const MODEL_VERDICT_STEP = 'Verdict';
export const isModelDown = (job) =>
  job?.name === MODEL_JOB &&
  job?.status === 'completed' &&
  (job.steps ?? []).some((s) => s?.name === MODEL_DOWN_STEP && s?.conclusion === 'success') &&
  !(job.steps ?? []).some((s) => s?.name === MODEL_VERDICT_STEP && ['success', 'failure'].includes(s?.conclusion));

export const START_JOB = 'Start the seal';
export const REPORT_JOB = 'Real-app journeys';

export function settledRun(run, jobs) {
  if (run?.status === 'completed' || !Array.isArray(jobs)) return run;
  const start = jobs.filter((j) => j?.name === START_JOB);
  const rest = jobs.filter((j) => j?.name !== START_JOB);
  if (!start.length || !start.every((j) => ['queued', 'in_progress'].includes(j?.status))) return run;
  if (!rest.length || rest.some((j) => j?.status !== 'completed')) return run;
  const c = rest.map((j) => j?.conclusion);
  const conclusion = c.some((x) => ['failure', 'timed_out', 'startup_failure'].includes(x))
    ? 'failure'
    : c.includes('cancelled')
      ? 'cancelled'
      : 'success';
  return { ...run, status: 'completed', conclusion, settled: true };
}

export async function settleRuns(runs, jobsOf) {
  const out = [];
  for (const r of runs ?? []) out.push(r?.status === 'completed' ? r : settledRun(r, await jobsOf(r.id)));
  return out;
}

export const NO_RUN = 'no run on this head yet';

export function inputsGoing({ sha, runsOf, needJourneys, needJudge = false, unstarted = true }) {
  const out = [];
  for (const { workflow, event, what, journeys, judge, down, always } of SEAL_INPUTS) {
    if (journeys && !needJourneys) continue;
    const onHead = (runsOf?.[workflow] ?? []).filter((r) => r?.head_sha === sha && (!event || r?.event === event));
    if (always && !onHead.length)
      out.push(`${what}: ${NO_RUN} (GitHub starts none while the pull request conflicts with its base: merge main)`);
    for (const r of onHead) {
      if (judge && !unstarted && UNSTARTED.includes(r?.status)) continue;
      if (r?.status !== 'completed') out.push(`${what} run ${r.id} (${r.status})`);
      else if (journeys && r?.deferred === true)
        out.push(`${what} run ${r.id} (deferred behind main's journeys; it is re-run once main's shards are queued)`);
      else if (judge && needJudge && r?.judgeDown === true)
        out.push(`${what} run ${r.id} (judge down: no verdict; it re-runs when the judge is back)`);
      else if (down && r?.judgeDown === true)
        out.push(`${what} run ${r.id} (judge down: a model could not be checked, no verdict; re-run it once the cause in its log is gone)`);
    }
  }
  return out;
}

export const UNSTARTED = ['requested', 'queued', 'pending', 'waiting'];

export const needsJourneys = (pull, files) => namesSteps(pull?.title ?? '') || journeyTouch(files).mode !== 'none';

export function sealNow({ files, headCi, going, red = [], verdict = false, green = false, appOnly = false, draft = false }) {
  const gh = (files ?? []).filter((f) => f.startsWith('.github/'));
  if (gh.length && !appOnly)
    return {
      now: true,
      open: true,
      why: `the change touches ${gh[0]}${gh.length > 1 ? ` and ${gh.length - 1} more under .github/` : ''}, which could add its own seal`,
    };
  if (!appOnly && !namesCiJobs(headCi))
    return { now: true, open: true, why: "the head's ci.yml still names its seal job `CI merge seal` on a pull request" };
  if (draft && appOnly && !verdict)
    return { now: false, open: false, why: "a draft, which can't merge: `gh pr ready` starts the CI review, whose end starts the seal" };
  if (!going.length && !red.length) return { now: true, open: true, why: 'every input on this head has finished' };
  if (going.length && verdict)
    return { now: true, open: true, why: 'a seal verdict is already on this head, so this change re-judges it now' };
  if (going.length)
    return {
      now: false,
      open: !draft,
      why: `waiting for ${going.join(', ')}; the re-check starts the seal when the last one finishes`,
    };
  if (green)
    return { now: true, open: true, why: 'a green seal verdict is on this head while an input is red, so this change re-judges it now' };
  return { now: false, open: false, why: redWait(red) };
}

export const PR_READ_STEPS = new Set(['Require the named journey steps on this exact head', 'Require the CI review on this exact head']);

export const ciSealReads = (job) =>
  job?.conclusion !== 'success' && (job?.steps ?? []).some((s) => PR_READ_STEPS.has(s?.name) && s?.conclusion === 'failure');

export function recheckStep(runs, jobsByRun = new Map(), event = 'pull_request', { finished = '' } = {}) {
  const prs = (runs ?? []).filter((r) => r?.event === event).sort((a, b) => b.id - a.id);
  if (!prs.length) return { act: 'done', msg: 'CI has not run on this head; its seal will read the steps itself' };
  for (const run of prs) {
    const runId = String(run.id);
    if (!jobsByRun.has(runId)) return { act: 'jobs', runId, msg: `reading run ${runId}'s jobs` };
    const seal = (jobsByRun.get(runId) ?? []).filter((j) => j?.name === SEAL).sort((a, b) => b.id - a.id)[0];
    // External: GitHub reads the required check from the newest run of a workflow on the head alone.
    if (event === 'pull_request_target' && run.status === 'completed' && (!seal || seal.conclusion === 'skipped'))
      return { act: 'start', runId, msg: `run ${runId}, the newest seal run on this head, has no verdict` };
    if (seal?.status === 'completed' && seal?.conclusion === 'skipped') continue;
    if (!seal || ['queued', 'waiting', 'pending', 'requested'].includes(seal.status)) {
      if (run.status === 'completed') continue;
      if (event === 'pull_request_target' && run.status === 'in_progress')
        return { act: 'wait', runId, msg: `run ${runId} is deciding whether its seal waits for its inputs` };
      return { act: 'done', msg: 'the seal has not started; it will read the steps itself' };
    }
    if (
      seal.status !== 'completed' &&
      (seal.steps ?? []).some((s) => [WAIT_STEP, REPAIR_STEP].includes(s?.name) && s?.status !== 'completed')
    )
      return { act: 'done', msg: `the seal in run ${runId} is waiting for its inputs and judges once they finish` };
    if (
      finished === 'CI' &&
      event === 'pull_request_target' &&
      seal.status !== 'completed' &&
      (seal.steps ?? []).some((s) => s?.name === CI_JOBS_STEP && s?.status === 'in_progress')
    )
      return { act: 'done', msg: `the seal in run ${runId} is judging CI's jobs and reads them again itself once a job it re-ran ends` };
    if (seal.status !== 'completed')
      return { act: 'wait', runId, msg: 'the seal is running and may have read the steps before this change' };
    if (run.status !== 'completed') return { act: 'wait', runId, msg: `run ${runId} is still finishing` };
    return { act: 'rerun', runId, jobId: String(seal.id) };
  }
  const read = prs.filter((r) => jobsByRun.has(String(r.id)));
  const waiting = read.find((r) => r.status === 'completed' && jobsByRun.get(String(r.id)).some(isWaitingSeal));
  if (waiting) return { act: 'start', runId: String(waiting.id), msg: `run ${waiting.id} waits for its inputs` };
  if (read.some((r) => jobsByRun.get(String(r.id)).some((j) => j?.name === 'CI jobs')))
    return { act: 'done', msg: "ci.yml's job on this head is `CI jobs`, not a seal; merge-seal.yml's seal decides" };
  return { act: 'fail', msg: `no CI run on this head has a ${SEAL} job (${prs.map((r) => r.id).join(', ')} finished with none)` };
}

export function rerunBlocker({ sha, pulls, headRuns, event = 'pull_request' }) {
  for (const p of pulls ?? []) {
    if (p?.state !== 'open') return { act: 'skip', msg: `#${p?.number} is no longer open` };
    if (p?.head?.sha !== sha)
      return { act: 'skip', msg: `#${p.number}'s head moved to ${String(p?.head?.sha).slice(0, 10)}; its own CI seal reads the change` };
  }
  const going = (headRuns ?? [])
    .filter((r) => r?.event === event && r?.head_sha === sha && r?.status !== 'completed')
    .sort((a, b) => b.id - a.id);
  if (going.length)
    return {
      act: 'wait',
      msg: `CI run ${going.map((r) => `${r.id} (${r.status})`).join(', ')} on this head is still going; a re-run now would join its concurrency group and cancel it`,
    };
  return null;
}

export async function rerunSealJob({
  repo,
  sha,
  get,
  post,
  blocker = async () => null,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
  workflow = CI_WORKFLOW,
  event = 'pull_request',
  finished = '',
}) {
  let said = '';
  for (let poll = 1; ; poll++) {
    const runs = (await get(`/repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${sha}&event=${event}&per_page=100`))
      ?.workflow_runs;
    if (!Array.isArray(runs)) throw new Error(`${workflow} runs on ${sha}: not a list`);
    const jobsByRun = new Map();
    let step = recheckStep(runs, jobsByRun, event, { finished });
    while (step.act === 'jobs') {
      const jobs = await runJobs(`/repos/${repo}/actions/runs/${step.runId}/jobs?filter=latest`, get);
      if (!Array.isArray(jobs)) throw new Error(`run ${step.runId}'s jobs: not a list`);
      jobsByRun.set(step.runId, jobs);
      step = recheckStep(runs, jobsByRun, event, { finished });
    }
    if (step.act === 'done') return step.msg;
    if (step.act === 'fail') throw new Error(step.msg);
    if (step.act === 'start') {
      const held = await blocker();
      if (held?.act === 'skip') return `not started: ${held.msg}`;
      if (held?.act !== 'wait') {
        const { status, message = '' } = await post(`/repos/${repo}/actions/runs/${step.runId}/rerun`);
        if (status === 403 && /already running/i.test(message)) return `run ${step.runId} is already starting (${message})`;
        if (status !== 201) throw new Error(`could not start the seal run ${step.runId}: HTTP ${status} ${message}`);
        return `started the seal: run ${step.runId}, whose first attempt waited for its inputs`;
      }
      step = { act: 'wait', runId: step.runId, msg: held.msg };
    }
    if (step.act === 'rerun' && workflow === CI_WORKFLOW) {
      const job = (jobsByRun.get(step.runId) ?? []).find((j) => String(j?.id) === step.jobId);
      if (!ciSealReads(job))
        return `not re-run: ci.yml's seal job ${step.jobId} reads only CI's own jobs on this head (${job?.conclusion}); merge-seal.yml's reads the steps and the review`;
    }
    if (step.act === 'rerun') {
      const held = await blocker();
      if (held?.act === 'skip') return `not re-run: ${held.msg}`;
      if (held?.act === 'wait') step = { act: 'wait', runId: step.runId, msg: held.msg };
    }
    if (step.act === 'rerun') {
      const { status, message = '' } = await post(`/repos/${repo}/actions/jobs/${step.jobId}/rerun`);
      if (status === 403 && /already running/i.test(message)) return `run ${step.runId} is already re-running (${message})`;
      if (status !== 201) throw new Error(`could not re-run the seal job ${step.jobId} of run ${step.runId}: HTTP ${status} ${message}`);
      return `re-ran the seal job ${step.jobId} of run ${step.runId}`;
    }
    if (poll >= SEAL_POLLS)
      throw new Error(`${step.msg} after ${(SEAL_POLLS * SEAL_POLL_MS) / 60_000} min; re-run the seal once it finishes`);
    if (step.msg !== said) log(`${(said = step.msg)}; checking every ${SEAL_POLL_MS / 1000}s`);
    await sleep(SEAL_POLL_MS);
  }
}

export const namesSteps = (title) => titleSteps(title).length > 0 || titleProblems(title).length > 0;

export const recheckPulls = ({ pulls, sha, repo, oldTitle = '', oldBody = '', shared = new Set() }) =>
  (pulls ?? [])
    .filter((p) => p?.state === 'open' && p?.head?.sha === sha && p?.base?.repo?.full_name === repo)
    .filter(
      (p) =>
        namesSteps(p.title) ||
        namesSteps(oldTitle) ||
        LOOKS_EXEMPT.test(p.body ?? '') ||
        LOOKS_EXEMPT.test(oldBody ?? '') ||
        shared.has(p.number),
    );

export async function sharedPulls({ pulls, sha, repo, filesOf }) {
  const out = new Set();
  for (const p of pulls ?? [])
    if (p?.state === 'open' && p?.head?.sha === sha && p?.base?.repo?.full_name === repo && !namesSteps(p.title))
      if (journeyTouch(await filesOf(p.number)).mode !== 'none') out.add(p.number);
  return out;
}

export async function carriedPulls({ pulls, sha, repo, io }) {
  const out = [];
  for (const p of pulls ?? []) {
    if (p?.state !== 'open' || p?.base?.repo?.full_name !== repo || !SHA40.test(String(p?.head?.sha)) || p.head.sha === sha) continue;
    try {
      const { heads } = await carriedHeads({
        head: p.head.sha,
        commits: await io.prCommits(p.number),
        compare: io.compare,
        text: io.blobText,
      });
      if (heads.includes(sha)) out.push(p);
    } catch {}
  }
  return out;
}

export const sealsToRecheck = (finished) =>
  SEAL_WORKFLOWS.filter((w) => !['CI', REVIEWED, MONEY, MODEL_JOB].includes(finished) || w.workflow !== CI_WORKFLOW);

export const MONEY = 'Money browser checks';

export const REVIEWED = 'CI review';

export const armed = (p) => p?.auto_merge !== null && p?.auto_merge !== undefined;

export const sealedOnReview = (finished, p) => finished === REVIEWED && p?.draft !== true;

export async function recheckTargets({ finished, pulls, sha, repo, oldTitle = '', oldBody = '', filesOf }) {
  const live = (pulls ?? []).filter((p) => armed(p) || sealedOnReview(finished, p));
  if (finished === 'CI' || finished === REVIEWED || finished === MONEY || finished === MODEL_JOB)
    return live.filter((p) => p?.state === 'open' && p?.head?.sha === sha && p?.base?.repo?.full_name === repo);
  return recheckPulls({ pulls: live, sha, repo, oldTitle, oldBody, shared: await sharedPulls({ pulls: live, sha, repo, filesOf }) });
}

export async function readVerdicts({ get, repo, sha, want }) {
  const runs = (await get(`/repos/${repo}/actions/workflows/merge-seal.yml/runs?head_sha=${sha}&event=pull_request_target&per_page=100`))
    ?.workflow_runs;
  if (!Array.isArray(runs)) throw new Error(`merge-seal.yml runs on ${sha}: not a list`);
  const out = { any: false, green: false, live: false };
  for (const r of runs.filter((x) => x?.head_sha === sha).sort((a, b) => b.id - a.id)) {
    const jobs = await runJobs(`/repos/${repo}/actions/runs/${r.id}/jobs?filter=latest`, get);
    if (!Array.isArray(jobs)) throw new Error(`run ${r.id}'s jobs: not a list`);
    for (const j of jobs.filter((x) => x?.name === SEAL)) {
      out.any = true;
      if (j.status === 'completed' && j.conclusion === 'success') out.green = true;
      if (j.status !== 'completed' || j.conclusion === 'success') out.live = true;
    }
    if (out[want]) return out;
  }
  return out;
}

export const whileGoing = ({ going, red = [], green }) => (!going.length && !red.length ? 'seal' : green ? 'rerun-green' : 'leave');

export const redWait = (red) =>
  `an input is red on this head (${red.join('; ')}): its own check already says so, and the missing seal blocks the merge; a re-run that turns it green, or a push, starts the seal`;

export const REVIEW_RUNS_READ = 5;

const pureIo = (get, repo) => ({
  pullCommits: (n) => get(`/repos/${repo}/pulls/${n}/commits?per_page=2`),
  commit: (sha) => get(`/repos/${repo}/commits/${sha}?per_page=300`),
  compare: (base, head) => get(`/repos/${repo}/compare/${base}...${head}?per_page=1`),
});

export async function readGoing({
  get,
  repo,
  sha,
  pulls,
  settle = true,
  unstarted = true,
  filesOf = (n) => pullFiles(get, repo, n),
  onDeferred = null,
}) {
  const runsOf = {};
  const whole = new Map();
  const jobsOf = (id) => {
    if (!whole.has(id))
      whole.set(
        id,
        runJobs(`/repos/${repo}/actions/runs/${id}/jobs?filter=latest`, get).then((jobs) => {
          if (!Array.isArray(jobs)) throw new Error(`run ${id}'s jobs: not a list`);
          return jobs;
        }),
      );
    return whole.get(id);
  };
  const stillGoing = (j) => j?.name !== START_JOB && j?.status !== 'completed';
  const settledOf = async (r) => {
    if (whole.has(r.id)) return settledRun(r, await jobsOf(r.id));
    const got = await runJobsUntil(`/repos/${repo}/actions/runs/${r.id}/jobs?filter=latest`, get, stillGoing);
    if (!Array.isArray(got?.jobs)) throw new Error(`run ${r.id}'s jobs: not a list`);
    if (got.whole) whole.set(r.id, Promise.resolve(got.jobs));
    return settledRun(r, got.jobs);
  };
  const read = async ({ workflow, event }) => {
    const runs = (
      await get(`/repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${sha}${event ? `&event=${event}` : ''}&per_page=100`)
    )?.workflow_runs;
    if (!Array.isArray(runs)) throw new Error(`${workflow} runs on ${sha}: not a list`);
    const onHead = runs.filter((r) => r?.head_sha === sha);
    if (!settle) return onHead;
    const out = [];
    for (const r of onHead) out.push(r?.status === 'completed' ? r : await settledOf(r));
    return out;
  };
  for (const input of SEAL_INPUTS) {
    if (input.journeys) continue;
    runsOf[input.workflow] = await read(input);
    const going = inputsGoing({ sha, runsOf, needJourneys: false, unstarted });
    if (going.length) return going;
  }
  let needJourneys = false;
  let needJudge = false;
  for (const p of pulls ?? []) {
    if (needJourneys && needJudge) break;
    const files = await filesOf(p.number);
    needJourneys ||=
      needsJourneys(p, files) && !(await readPureRevert({ io: pureIo(get, repo), repo, pull: p, number: p.number, paths: files }))?.ok;
    needJudge ||= requiredChecks(files).length > 0;
  }
  if (needJourneys) {
    const journeys = SEAL_INPUTS.find((i) => i.journeys);
    runsOf[journeys.workflow] = await read(journeys);
    const newest = [...runsOf[journeys.workflow]].sort((a, b) => b.id - a.id)[0];
    if (newest?.status === 'completed') {
      const touch = (await jobsOf(newest.id)).find((j) => j?.name === TOUCH_JOB);
      newest.deferred = (touch?.steps ?? []).some((st) => st?.name === DEFER_MARK && st?.conclusion === 'success');
      if (newest.deferred) onDeferred?.(newest);
    }
    const going = inputsGoing({ sha, runsOf, needJourneys, unstarted });
    if (going.length) return going;
  }
  if (needJudge) {
    const { workflow, event } = SEAL_INPUTS.find((i) => i.judge);
    const finished = runsOf[workflow]
      .filter((r) => r?.head_sha === sha && r?.event === event && r?.status === 'completed')
      .sort((a, b) => b.id - a.id);
    for (const run of finished.slice(0, REVIEW_RUNS_READ)) {
      const job = (await jobsOf(run.id)).find(reviewRan);
      if (!job) continue;
      run.judgeDown = isJudgeDown(job);
      break;
    }
    const going = inputsGoing({ sha, runsOf, needJourneys, needJudge, unstarted });
    if (going.length) return going;
  }
  for (const { workflow, event } of SEAL_INPUTS.filter((i) => i.down)) {
    const newest = runsOf[workflow]
      .filter((r) => r?.head_sha === sha && r?.event === event && r?.status === 'completed')
      .sort((a, b) => b.id - a.id)[0];
    if (!newest) continue;
    newest.judgeDown = (await jobsOf(newest.id)).some(isModelDown);
  }
  return inputsGoing({ sha, runsOf, needJourneys, needJudge, unstarted });
}

export const RED_JOB = ['failure', 'cancelled', 'timed_out', 'startup_failure'];
export const MONEY_WORKFLOW_PATH = '.github/workflows/customer-money-browser.yml';
export const MONEY_PATHS = [
  'apps/customer/**',
  'packages/ui/**',
  'packages/i18n/**',
  'packages/exchange-contract/**',
  'packages/contracts/**',
  '.github/workflows/customer-money-browser.yml',
];
export const touchesMoney = (files) =>
  (files ?? []).some((f) => MONEY_PATHS.some((p) => (p.endsWith('/**') ? f.startsWith(p.slice(0, -2)) : f === p)));

export const MODEL_WORKFLOW_PATH = '.github/workflows/model-check.yml';
export const MODEL_PATHS = [
  'services/**',
  'packages/**',
  'crates/**',
  '**/*.tla',
  '.github/workflows/model-check.yml',
  'tooling/ci/model-check.mjs',
];
export const touchesModel = (files) =>
  (files ?? []).some((f) =>
    MODEL_PATHS.some((p) => (p.endsWith('/**') ? f.startsWith(p.slice(0, -2)) : p === '**/*.tla' ? f.endsWith('.tla') : f === p)),
  );

const CI_SEAL_JOBS = [SEAL, 'CI jobs', START_JOB];
const LOOK_JOBS = /^Look( \/ .+)?$/;

export function inputsRed({ ci = null, money = null, model = null, review = null, failedSteps = [], beta = false }) {
  const red = (j) => j?.status === 'completed' && RED_JOB.includes(j?.conclusion);
  const newest = (jobs) => {
    const by = new Map();
    for (const j of [...(jobs ?? [])].sort((a, b) => (a?.id ?? 0) - (b?.id ?? 0))) by.set(j?.name, j);
    return [...by.values()];
  };
  const at = (what, run) => `${what} run ${run.id} (attempt ${run.run_attempt ?? 1})`;
  const out = [];
  if (ci?.run)
    for (const j of newest(ci.jobs))
      if (red(j) && !CI_SEAL_JOBS.includes(j.name) && !(beta && BETA_GATE === 'lane' && LOOK_JOBS.test(j.name ?? '')))
        out.push(`${at('CI', ci.run)}: ${j.name} was ${j.conclusion}`);
  if (money?.run)
    for (const j of newest(money.jobs))
      if (j.name === 'Money browser checks' && red(j)) out.push(`${at('the money browser checks,', money.run)}: ${j.conclusion}`);
  if (model?.run)
    for (const j of newest(model.jobs))
      if (j.name === MODEL_JOB && red(j) && !isModelDown(j)) out.push(`${at('the Model check,', model.run)}: ${j.conclusion}`);
  if (review?.run)
    for (const j of newest(review.jobs))
      if (j.name === REVIEW_JOB && (j.steps ?? []).some((st) => VERDICT_STEPS.includes(st?.name) && st?.conclusion === 'failure'))
        out.push(`${at('the CI review,', review.run)}: FAIL`);
  for (const { step, run } of failedSteps) out.push(`${step}: failed in ${at('Real-app journeys', run)}`);
  return out;
}

export async function readRed({ get, repo, sha, pulls, reportOf, files = null, log = console.log }) {
  try {
    const newest = async (workflow, event) =>
      ((await get(`/repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${sha}&event=${event}&per_page=100`))?.workflow_runs ?? [])
        .filter((r) => r?.head_sha === sha && r?.event === event)
        .sort((a, b) => b.id - a.id)[0] ?? null;
    const jobsOf = async (run) => {
      if (!run || (run.status === 'completed' && run.conclusion === 'success')) return [];
      const jobs = await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, get);
      if (!Array.isArray(jobs)) throw new Error(`run ${run.id}'s jobs: not a list`);
      return jobs;
    };
    const read = async (workflow, event = 'pull_request') => {
      const run = await newest(workflow, event);
      return run ? { run, jobs: await jobsOf(run) } : null;
    };
    const ci = await read(CI_WORKFLOW);
    const money = files === null || touchesMoney(files) ? await read('customer-money-browser.yml') : null;
    const model = files === null || touchesModel(files) ? await read('model-check.yml') : null;
    const review = await read('ci-review.yml', 'pull_request_target');
    const pull = pulls?.length === 1 ? pulls[0] : null;
    const beta = Boolean(pull && isBetaPull({ headRef: pull?.head?.ref, headRepo: pull?.head?.repo?.full_name, repo }));
    const failedSteps = [];
    const left = exemptions(pull?.body ?? '').steps;
    const needed = pull ? titleSteps(pull.title ?? '').filter((k) => !left.has(k)) : [];
    if (needed.length && reportOf) {
      const runs = (
        (await get(`/repos/${repo}/actions/workflows/real-app-journeys.yml/runs?head_sha=${sha}&per_page=100`))?.workflow_runs ?? []
      ).filter((r) => r?.head_sha === sha && r?.head_repository?.full_name === repo && r?.repository?.full_name === repo);
      for (const r of runs) {
        const settled = r.status === 'completed' ? r : settledRun(r, await jobsOf(r));
        if (settled?.status !== 'completed' || settled.conclusion !== 'failure') continue;
        const rep = await reportOf(settled);
        if (!rep || rep.error) continue;
        for (const k of needed) if (rep.states?.[k] === 'failed') failedSteps.push({ step: k, run: settled });
      }
    }
    return inputsRed({ ci, money, model, review, failedSteps, beta });
  } catch (e) {
    log(`::warning title=Red inputs not read::${e.message}; the seal judges them itself`);
    return [];
  }
}

async function sealNowStep({ repo, token }) {
  const { HEAD_SHA, PR_NUMBER, GITHUB_OUTPUT } = process.env;
  if (!SHA40.test(HEAD_SHA ?? '') || !/^\d+$/.test(PR_NUMBER ?? '')) throw new Error('--seal-now needs HEAD_SHA and PR_NUMBER');
  const get = (path) => api(path, token);
  if (editSealsNothing(JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH || '/dev/null', 'utf8') || 'null'))) {
    let appOnly = false;
    try {
      appOnly = sealApp(await get(`/repos/${repo}/rules/branches/main`));
    } catch {}
    if (appOnly) {
      console.log('waits: this edit changes no title, base or body line the seal reads, so the verdict on the head stands');
      if (GITHUB_OUTPUT) writeFileSync(GITHUB_OUTPUT, 'now=false\nopen=false\n', { flag: 'a' });
      return;
    }
  }
  const pull = await get(`/repos/${repo}/pulls/${PR_NUMBER}`);
  const files = await pullFiles(get, repo, Number(PR_NUMBER));
  let headCi = null;
  try {
    const c = await get(`/repos/${repo}/contents/.github/workflows/ci.yml?ref=${HEAD_SHA}`);
    headCi = Buffer.from(String(c?.content ?? ''), 'base64').toString('utf8');
  } catch (e) {
    if (!/HTTP 404/.test(e.message)) throw e;
  }
  let appOnly = false;
  try {
    appOnly = sealApp(await get(`/repos/${repo}/rules/branches/main`));
  } catch (e) {
    console.log(`::warning title=Ruleset not read::${e.message}; a change under .github/ seals at once`);
  }
  const going = await readGoing({ get, repo, sha: HEAD_SHA, pulls: [pull], filesOf: async () => files });
  const red = going.length ? [] : await readRed({ get, repo, sha: HEAD_SHA, pulls: [pull], files, reportOf: makeIo(repo, token).reportOf });
  const draft = pull?.draft === true;
  const verdicts =
    going.length || red.length || (draft && appOnly)
      ? await readVerdicts({ get, repo, sha: HEAD_SHA, want: red.length ? 'live' : 'any' })
      : { any: false, green: false, live: false };
  const v = sealNow({ files, headCi, going, red, appOnly, draft, verdict: verdicts.any, green: verdicts.live });
  console.log(`${v.now ? 'seals now' : 'waits'}: ${v.why}`);
  if (GITHUB_OUTPUT) writeFileSync(GITHUB_OUTPUT, `now=${v.now}\nopen=${v.open}\n`, { flag: 'a' });
}

export function waitStep({ pull, sha, going }) {
  if (pull?.state !== 'open') return { act: 'judge', msg: `#${pull?.number} is no longer open` };
  if (pull?.head?.sha !== sha) return { act: 'judge', msg: `#${pull.number}'s head moved to ${String(pull?.head?.sha).slice(0, 10)}` };
  // External: GitHub runs no CI on a pull request that conflicts with its base.
  if (pull?.draft === true) return { act: 'wait', msg: `#${pull.number} is a draft, which the CI review skips: \`gh pr ready\` starts it` };
  if (pull?.mergeable === false && going.some((g) => g.includes(NO_RUN)))
    return { act: 'judge', msg: `#${pull.number} conflicts with its base, so no CI runs on it` };
  if (going.length) return { act: 'wait', msg: `waiting for ${going.join(', ')}` };
  return { act: 'judge', msg: 'every input on this head has finished' };
}

export const WAIT_STEP = 'Wait for CI, the CI review and the journeys this change needs';
export const REPAIR_STEP = 'A change to the judges alone: every other check green, and a PASS from the CI review';
export const CI_JOBS_STEP = "Require CI's jobs on this exact head";
export const WAIT_POLLS = 12;
export const WAIT_POLL_MS = 300_000;

async function waitInputsStep({ repo, token }) {
  const { HEAD_SHA, PR_NUMBER } = process.env;
  if (!SHA40.test(HEAD_SHA ?? '') || !/^\d+$/.test(PR_NUMBER ?? '')) throw new Error('--wait-inputs needs HEAD_SHA and PR_NUMBER');
  const get = (path) => api(path, token);
  const post = poster(token);
  const jobsOf = (id) => runJobs(`/repos/${repo}/actions/runs/${id}/jobs?filter=latest`, get);
  return waitInputs({ get, repo, sha: HEAD_SHA, number: PR_NUMBER, release: releaser({ repo, get, post, jobsOf }) });
}

export const releaser =
  ({ repo, get, post, jobsOf, now = Date.now }) =>
  async (run) => {
    const why = await strandedWhy(run, () => readMainWaiting((p) => get(`/repos/${repo}${p}`), jobsOf), now());
    if (!why) return null;
    const { status, message } = await post(`/repos/${repo}/actions/runs/${run.id}/rerun`);
    return `${why}: re-ran it (HTTP ${status}${status === 201 ? '' : `, ${message}`})`;
  };

export async function waitInputs({
  get,
  repo,
  sha,
  number,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
  now = Date.now,
  release = null,
}) {
  let said = '';
  let deferred = null;
  let released = false;
  const start = now();
  const bound = WAIT_POLLS * WAIT_POLL_MS;
  const last = (poll) => poll >= WAIT_POLLS || now() - start >= bound;
  const waited = () => `${Math.round(Math.max(now() - start, bound) / 60_000)} min`;
  for (let poll = 1; ; poll++) {
    let step;
    try {
      const pull = await get(`/repos/${repo}/pulls/${number}`);
      deferred = null;
      const going = await readGoing({ get, repo, sha, pulls: [pull], settle: false, onDeferred: (r) => (deferred = r) });
      step = waitStep({ pull, sha, going });
      if (step.act === 'wait' && deferred && release && !released && pull?.head?.sha === sha) {
        const did = await release(deferred).catch((e) => `deferred run ${deferred.id} was not let go (${e.message})`);
        if (did) {
          released = true;
          log(`::notice title=Deferred journeys run::${did}`);
        }
      }
    } catch (e) {
      if (!unanswered(e)) throw e;
      if (last(poll))
        throw new Error(`${e.message} on the last poll, after ${waited()}; the seal fails closed (re-run it once GitHub answers)`, {
          cause: e,
        });
      log(
        `::warning title=GitHub did not answer::poll ${poll} of ${WAIT_POLLS} could not be read (${e.message}); it counts as waiting, next check in ${WAIT_POLL_MS / 1000}s`,
      );
      said = '';
      await sleep(WAIT_POLL_MS);
      continue;
    }
    if (step.act === 'judge') return log(`judging now: ${step.msg}`);
    if (last(poll)) throw new Error(`${step.msg} after ${waited()}; the seal fails closed (re-run it once they finish)`);
    if (step.msg !== said) log(`${(said = step.msg)}; checking every ${WAIT_POLL_MS / 1000}s`);
    await sleep(WAIT_POLL_MS);
  }
}

const poster = (token) => async (path) => {
  const res = await githubFetch(path, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
  });
  const text = await res.text();
  let message = text;
  try {
    message = JSON.parse(text)?.message ?? text;
  } catch {}
  return { status: res.status, message: String(message).slice(0, 200) };
};

async function recheck({ repo, token, sha = process.env.SHA, carriedFrom = null }) {
  const { PR_NUMBER, OLD_TITLE = '', OLD_BODY = '', FINISHED = '' } = process.env;
  const SHA = sha;
  if (!SHA40.test(SHA ?? '')) throw new Error('recheck needs SHA');
  const get = (path) => api(path, token);
  const post = poster(token);
  const files = new Map();
  const filesOf = (n) => {
    if (!files.has(n)) files.set(n, pullFiles(get, repo, n));
    return files.get(n);
  };
  const pulls = PR_NUMBER
    ? [await get(`/repos/${repo}/pulls/${PR_NUMBER}`)]
    : await get(`/repos/${repo}/commits/${SHA}/pulls?per_page=100`);
  if (!carriedFrom && FINISHED === 'Real-app journeys') {
    const io = makeIo(repo, token);
    for (const p of await carriedPulls({ pulls, sha: SHA, repo, io }))
      try {
        console.log(
          `#${p.number}: its head ${p.head.sha.slice(0, 10)} carries this run on ${SHA.slice(0, 10)}, so its seal is re-checked too`,
        );
        await recheck({ repo, token, sha: p.head.sha, carriedFrom: SHA });
      } catch (e) {
        console.log(`::warning::#${p.number}'s seal on ${p.head.sha.slice(0, 10)} could not be re-checked (${e.message})`);
      }
  }
  const named = await recheckTargets({
    finished: FINISHED,
    pulls,
    sha: SHA,
    repo,
    oldTitle: OLD_TITLE,
    oldBody: OLD_BODY,
    filesOf,
  });
  if (!named.length)
    return console.log(
      `no open pull request with auto-merge armed on ${SHA} needs its seal re-run (${FINISHED || 'an edit'}); the seal is left as it is`,
    );
  const outcomes = [];
  const going = await readGoing({ get, repo, sha: SHA, pulls: named, unstarted: false, filesOf });
  const red = going.length
    ? []
    : await readRed({
        get,
        repo,
        sha: SHA,
        pulls: named,
        reportOf: makeIo(repo, token).reportOf,
        files: named.length === 1 ? await filesOf(named[0].number) : null,
      });
  for (const { workflow, event } of sealsToRecheck(FINISHED)) {
    if (
      workflow !== CI_WORKFLOW &&
      whileGoing({
        going,
        red,
        green: going.length
          ? (await readVerdicts({ get, repo, sha: SHA, want: 'green' })).green
          : red.length
            ? (await readVerdicts({ get, repo, sha: SHA, want: 'live' })).live
            : false,
      }) === 'leave'
    ) {
      outcomes.push(`${workflow}: not re-run: ${going.length ? `waiting for ${going.join(', ')}; its end starts the seal` : redWait(red)}`);
      continue;
    }
    const blocker = async () => {
      const now = await Promise.all(named.map((p) => get(`/repos/${repo}/pulls/${p.number}`)));
      const headRuns = (await get(`/repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${SHA}&event=${event}&per_page=100`))
        ?.workflow_runs;
      if (!Array.isArray(headRuns)) throw new Error(`${workflow} runs on ${SHA}: not a list`);
      return rerunBlocker({ sha: SHA, pulls: now, headRuns, event });
    };
    outcomes.push(`${workflow}: ${await rerunSealJob({ repo, sha: SHA, get, post, blocker, workflow, event, finished: FINISHED })}`);
  }
  const outcome = outcomes.join('; ');
  console.log(
    `${outcomes.every((o) => o.includes(': not re-run')) ? '::notice::' : ''}#${named.map((p) => p.number).join(', #')} on ${SHA}: ${outcome}`,
  );
}

function report({ ok, lines, stepsOk = ok, fullOk = true, staleOk = true, stepsKinds = [], fullKinds = [], staleKinds = [] }, how) {
  for (const l of lines) console.log(l);
  for (const n of mainsNotices(lines)) console.log(n);
  if (ok) return console.log(`journey steps: ${how}`);
  if (!staleOk)
    console.error(
      `::error title=${kindTitle(staleKinds, 'Pull request proof is stale against main')}::${lines
        .filter((l) => /: stale main: /.test(l))
        .join('; ')
        .slice(0, 3000)}`,
    );
  if (!fullOk)
    console.error(
      `::error title=${kindTitle(fullKinds, 'The journeys this pull request touches are not proven on this head')}::${lines
        .filter((l) => /: (full run|touched journeys): /.test(l))
        .join('; ')
        .slice(
          0,
          3000,
        )}. A pull request is held to the journeys its own run was given (tooling/ci/journey-touch.mjs pullPick), never the full suite: each must be run clean on its exact head by the journeys verdict (its pull request run does it; or dispatch real-app-journeys.yml on the branch with the journeys input naming them). Read with the default branch's baseline; the seal re-runs when the run finishes. \`node tooling/ci/journey-touch.mjs --base origin/main\` prints which.`,
    );
  if (stepsOk) process.exit(1);
  const down = lines.some((l) => /the judge was down in run/.test(l));
  console.error(
    `::error title=${down ? 'judge down: CI review (no verdict yet; the review re-runs when the judge is back)' : kindTitle(stepsKinds, 'Named journey steps not green on this head')}::${lines
      .filter(
        (l) => !/on a Left-or-replaced line$/.test(l) && !/add this line to the body/.test(l) && !/: (full run|touched journeys): /.test(l),
      )
      .join('; ')
      .slice(
        0,
        3000,
      )}. A pull request whose title names journey steps needs each one passing in a finished Real-app journeys run on its exact head (dispatch real-app-journeys.yml on the branch with the journeys input naming the journey files, e.g. J-bank-13.pw.mjs, so they run with the ordinary limits rather than a full run's fail-fast; the seal re-runs when it finishes), or the step exempted on its own body line: copy the Left-or-replaced line printed above, at column 0 outside code.`,
  );
  for (const l of lines) {
    const m = /(Left-or-replaced: .*)$/.exec(l);
    if (/add this line to the body/.test(l) && m)
      console.error(`::error title=To leave these steps, add this line to the body (column 0, outside code)::${m[1]}`);
  }
  process.exit(1);
}

async function beforePushStep() {
  const sh = (...a) => execFileSync(a[0], a.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
  const base = sh('git', 'merge-base', 'HEAD', 'origin/main').trim();
  const paths = sh('git', 'diff', '--name-only', base, 'HEAD').split('\n').filter(Boolean);
  const text = (f, ref) => { try { return sh('git', 'show', `${ref}:${f}`); } catch { return null; } }; // prettier-ignore
  const dir = 'apps/customer/tests/real-app';
  const journeyFiles = () => sh('git', 'ls-tree', '--name-only', 'HEAD', `${dir}/`).split('\n').filter(Boolean).map((f) => f.slice(dir.length + 1)); // prettier-ignore
  const touched = await touchedSteps({ paths, head: 'HEAD', base, text, journeyFiles });
  if (!touched.length) return;
  let pull = null;
  try {
    pull = process.env.CI ? null : JSON.parse(runGh(['pr', 'view', '--json', 'number,title,body,state,url'], { timeout: 20_000 }));
  } catch {}
  if (pull?.state !== 'OPEN') pull = null;
  const repo = /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(pull?.url ?? '')?.[1];
  const v = titleBeforePush({ title: pull?.title ?? null, body: pull?.body, touched, repo });
  if (v.ok)
    return console.log(
      `journey seal: the changed journey tests hold ${v.need.join(', ')}; a file none of whose steps the title names or a line leaves is judged on all of them`,
    );
  console.error([`✖ #${pull.number}'s title fails the merge seal's step rule — push refused.`, ...v.lines].join('\n  '));
  console.error(v.fix ? `  Fix: gh pr edit ${pull.number} --title '${v.fix.replace(/'/g, `'\\''`)}'` : `  Fix: name ${v.need.join(', ')}`);
  process.exit(1);
}

async function main() {
  if (process.argv.includes('--before-push')) return beforePushStep();
  const { REPO } = process.env;
  const GH_TOKEN = githubToken();
  if (!REPO) {
    console.error('::error::journey-seal needs REPO');
    process.exit(1);
  }
  if (process.argv.includes('--recheck')) return recheck({ repo: REPO, token: GH_TOKEN });
  if (process.argv.includes('--seal-now')) return sealNowStep({ repo: REPO, token: GH_TOKEN });
  if (process.argv.includes('--wait-inputs')) return waitInputsStep({ repo: REPO, token: GH_TOKEN });
  const io = makeIo(REPO, GH_TOKEN);
  const scopeAt = process.argv.indexOf('--auto-revert-scope');
  if (scopeAt > 0) {
    const n = Number(process.argv[scopeAt + 1]);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error('--auto-revert-scope needs a pull request number');
    const pull = await io.pull(n);
    const scope = await readAutoRevertScope({ io, repo: REPO, pull, number: n, paths: await io.files(n) });
    return console.log(JSON.stringify(autoRevertPlan(scope)));
  }
  const dry = process.argv.indexOf('--dry-run');
  if (dry > 0) {
    const [n, sha] = process.argv.slice(dry + 1).filter((a, i, all) => a !== '--main' && all[i - 1] !== '--main');
    const at = process.argv.indexOf('--main');
    const mainAt = at > 0 ? process.argv[at + 1] : undefined;
    return report(await sealPull({ repo: REPO, number: Number(n), sha: sha || undefined, io, requireOpen: false, mainAt }), 'dry run');
  }
  if (process.env.PR_NUMBER) {
    const { switchProblem } = await import('./factory-switch.mjs');
    const problem = await switchProblem({ repo: REPO, token: GH_TOKEN });
    if (problem) {
      console.error(`::error title=${problem.title}::${problem.why}`);
      process.exit(1);
    }
  }
  const { HEAD_SHA, PR_NUMBER } = process.env;
  if (!PR_NUMBER) return console.log('not a pull request: no journey steps to read');
  if (!SHA40.test(HEAD_SHA ?? '')) {
    console.error('::error::journey-seal needs HEAD_SHA on a pull request');
    process.exit(1);
  }
  return report(
    await sealPull({ repo: REPO, number: Number(PR_NUMBER), sha: HEAD_SHA, io }),
    'each named step is green or left on this head',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().catch((e) => {
    console.error(`::error title=${titleFor(e.message, 'Named journey steps unreadable')}::${e.message}; the seal fails closed`);
    process.exit(1);
  });
