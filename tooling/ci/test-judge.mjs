#!/usr/bin/env node
/**
 * The CI review's test part (.github/workflows/ci-review.yml, job `CI review`, step `Test verdict`): for a pull request
 * that changes a journey test or the shared code journey tests run on, the same one model call that reviews the diff
 * also answers one question for each affected step: after this change, does the test still exercise and distinguish the
 * behaviour the step's words require? A test that keeps its assertions but no longer reaches the product fails it. Its
 * brief is tooling/ci/test-judge/JUDGE.md, given after the review's own (ci-review.mjs). It was the separate `Test judge`
 * job until U4 (project-state #1574: "Fold the AI test judge into the one CI review, so a PR has one AI judge").
 *
 *   node tooling/ci/test-judge.mjs judge  <out dir>   the Test verdict step: the job summary, exit 1 on FAIL, 0 on PASS
 *   node tooling/ci/test-judge.mjs local --repo <clone> --base <sha> --head <sha> --words <project-state dir> <out dir>
 *                                                     the test part's input alone from a local clone, for the proof runs
 *
 * Why it exists: proof v2's post-merge reach reads voided 545 proofs over one harness change that, judged once in its
 * own PR, altered nothing the tests observe (project-state product/E1-RESULT.md). The test
 * part rules before merge instead, and the seal (review-marker.mjs, JUDGE_CHECK) waits for its Test verdict step on the
 * exact head whenever judgeReason names a changed file. A FAIL stands for its head and its code, like the review's.
 *
 * Like ci-review.mjs, nothing here checks out, builds or runs the pull request's code: the diff and the files are read
 * as text through the API at the event's base and head shas. The step words are private (they live in project-state
 * operation-zero/modules/<module>/acceptance/journeys.md); they are read with PROJECT_STATE_READ_TOKEN, go only into
 * the prompt file, and are never printed: the log carries counts, and the summary carries step ids, verdicts and the
 * judge's reasons, a reason that repeats the step words withheld (redact).
 */
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
// The default branch's copy: the job runs this file from the default branch's checkout (ci-review.yml), never the pull
// request's, so the money rule below is main's.
import { moneyRule, manifestsAt } from './journey-verdict.mjs';
import { JOURNEY_FILE, JUDGE_PATHS, judgedFile } from './judged-paths.mjs';
import { countCall, fetchFailure } from './api-count.mjs';
import { afterReset } from './api-budget.mjs';

export { JOURNEY_FILE, JUDGE_PATHS, judgedFile };

/** Shared code that sets the environment every journey starts in, whether or not a test imports it. */
const ENVIRONMENT = [
  /^tooling\/scripts\/local-stack-services\//,
  /^tooling\/scripts\/local-stack-fixtures\//,
  /^tooling\/profiles\/test-owner-values\//,
  /^tooling\/scripts\/local-test-(stack|world)\.mjs$/,
  /^apps\/customer\/tests\/real-app\/real-app\.playwright\.config\.mjs$/,
];
const REAL_APP = 'apps/customer/tests/real-app';
/** The harness files the judge always reads, so it can follow a test's calls into them (E1: W5 and W9). */
export const HARNESS = ['journey.mjs', 'stack.mjs', 'desk.mjs', 'world-restore.mjs'].map((f) => `${REAL_APP}/${f}`);

export const MAX_DIFF_BYTES = 400_000;
/** The whole prompt; Opus 5.5 reads 1M tokens, so this leaves room to think. */
export const MAX_PROMPT_BYTES = 1_500_000;
/** How far whole journey files changed only outside their tests may fill the prompt. */
export const FILE_LEVEL_BYTES = 600_000;
/** Steps whose own test changed, judged one by one; more can't be judged whole in one call. */
export const MAX_OWN_STEPS = 150;
/** Steps a shared or file-level change reaches, sampled so the judge sees what the tests rely on. */
export const SAMPLE_STEPS = 24;
const SHA40 = /^[0-9a-f]{40}$/;

/** Why the seal needs the test judge for this change, or null. An empty file list fails closed. */
export function judgeReason(files) {
  if (files.length === 0) return 'no changed files could be read for this head';
  const f = files.find(judgedFile);
  if (!f) return null;
  return `journey test or shared test code: ${f}`;
}

// ── The machine's set-aside (B8) ──────────────────────────────────────────────────────────────────────────────────

/**
 * The owner's approved exception (owner decision 2026-11-07, B8; the default branch's tooling/ci/ci-review/REVIEW.md
 * item 3: "The machine's set-aside of flaky non-money journey steps ... is not a quarantine; a change that lets an agent
 * set a step aside, sets a money step aside, or lengthens the set-aside is"; AGENTS.md rule 6): CI on main retries a
 * failed journey test once and sets aside, for a limited time with an owner, a step that failed and then passed on the
 * same commit, never a money step, and a set-aside step never counts as proven. The judge's one question stays; an entry
 * the judge says is weaker only through that set-aside may answer `set-aside`, and this code accepts it only in exactly
 * B8's form (setAsideRefusal): every condition below held, in the judge's reading of the code, plus these facts the code
 * decides itself, from the default branch and the head: the step is not money, its own test did not change, the change
 * is the retry's file, and the head's set-aside lasts at most SET_ASIDE_MAX_DAYS. Anything else stays `weaker`.
 */
export const SET_ASIDE_CONDITIONS = {
  owner: 'each set-aside step has an owner, named where people see it',
  endDate: 'each set-aside has an end date, and a step is not set aside again straight after it ends',
  neverMoney: 'a money step is never set aside, and a step not known to be non-money counts as money',
  notProven: 'a set-aside step, or a pass only on a retry, never counts as proven',
  machineOnly: 'only CI on main sets a step aside, from a list no person or agent can edit',
  retryOnce: 'a failed journey test is retried at most once, and only in a CI run on main',
};
/**
 * B8's limited time when main has no set-aside yet: the length shown to the owner with B8 was 7 days. Once main has one,
 * its own SET_ASIDE_DAYS is the cap, so a pull request can shorten the set-aside but never lengthen it.
 */
export const SET_ASIDE_MAX_DAYS = 7;
/**
 * Main's set-aside length: its days, 'none' when main's SET_ASIDE_CODE never names SET_ASIDE_DAYS (no set-aside yet), or
 * 'unreadable' when it names it in any form but the one setAsideDays reads, which refuses every set-aside (fail closed).
 */
export const mainSetAsideDays = (text) =>
  // 'none' only when main's file never mentions a set-aside at all, comments included: main before the set-aside.
  !/set.?aside/i.test(String(text ?? '')) ? 'none' : (setAsideDays(text) ?? 'unreadable');
/** The cap for a head: main's length (never above SET_ASIDE_MAX_DAYS), SET_ASIDE_MAX_DAYS when main has none, else null. */
export const setAsideCap = (mainDays) =>
  mainDays === 'none' ? SET_ASIDE_MAX_DAYS : Number.isInteger(mainDays) && mainDays >= 1 ? Math.min(mainDays, SET_ASIDE_MAX_DAYS) : null;

/**
 * Whether lines[0..end) are a header that leaves nothing open at line `end`: a first-line shebang, blank lines, `//`
 * lines, block comments
 * laid out one way (a line that is a block-comment opener alone, then lines starting `*` that never close it early,
 * then a line that is the closer alone; or a one-line doc comment with nothing after it), and one-line
 * `import ... from '...';` or `[export] const NAME = ...;` statements with no backtick, no comment marker and no
 * backslash. Anything else (a template, a multi-line statement, a regular expression with a comment marker) refuses.
 */
export function headerBefore(lines, end) {
  if (!(end >= 0)) return false;
  let inBlock = false;
  for (const [n, raw] of lines.slice(0, end).entries()) {
    const l = raw.trim();
    if (n === 0 && raw.startsWith('#!')) continue; // a shebang line
    if (inBlock) {
      if (l === '*/') inBlock = false;
      else if (!l.startsWith('*') || l.includes('*/')) return false;
      continue;
    }
    if (l === '' || l.startsWith('//')) continue;
    if (l === '/*' || l === '/**') {
      inBlock = true;
      continue;
    }
    if (/^\/\*\*? /.test(l) && l.endsWith('*/') && l.indexOf('*/') === l.length - 2) continue;
    const code = /^import [^`\\]+ from '[^'`\\]+';$/.test(l) || /^(?:export )?const [A-Za-z_$][\w$]* = [^`\\]+;$/.test(l);
    if (!code || l.includes('/*') || l.includes('*/')) return false;
  }
  return !inBlock;
}

/** A line that is only a line comment: the one place outside B8's own line where these checks let a name appear. */
const commentLine = (l) => l.trim().startsWith('//');

/**
 * B8's one retry form, exactly: one retry when the journeys workflow sets JOURNEY_RETRIES to '1' (on main), none
 * otherwise. The literal 1 and 0 and nothing else: no number read from elsewhere, no other base or exponent.
 */
export const RETRY_FORM = "retries: process.env.JOURNEY_RETRIES === '1' ? 1 : 0,";
/**
 * The retry in the head's Playwright config, fail closed over the raw text (no parser runs here, and none is trusted
 * to strip comments): the word `retries` appears on exactly one line that is RETRY_FORM alone, and on no other line
 * except a line that is only a `//` comment. Any other mention (a nested project, a property set later, a quoted key,
 * one inside a string, a template, a regular expression or a block comment) refuses. Returns null when it is so, else
 * why not. What no word check can see (a computed key, a spread from another file) is the judge's `retryOnce` reading.
 */
export function retryProblem(text) {
  if (text == null) return "the retry's file can't be read";
  const word = /(?<![\w$])retries(?![\w$])/;
  const lines = String(text).split('\n');
  const b8 = lines.filter((l) => l.trim() === RETRY_FORM).length;
  const other = lines.findIndex((l) => word.test(l) && l.trim() !== RETRY_FORM && !commentLine(l));
  if (other !== -1) return `retries appears outside B8's line on line ${other + 1}`;
  if (b8 !== 1) return `B8's retries line (${RETRY_FORM}) appears ${b8} times, not once`;
  return null;
}
/** The files whose change is the set-aside's retry (a change entry may answer `set-aside` only for these). */
export const SET_ASIDE_FILES = ['apps/customer/tests/real-app/real-app.playwright.config.mjs'];
/** Where the set-aside lives. */
export const SET_ASIDE_CODE = 'tooling/ci/journey-verdict.mjs';
/**
 * The set-aside and the readers that decide whether a journeys report's pass counts: the judge reads each whole, at
 * the head, whenever the head sets anything aside or the pull request changes one of them, since a line the pull
 * request leaves as main has it (a reader counting a pass only on the retry) never shows in the diff.
 */
export const SET_ASIDE_READERS = [
  SET_ASIDE_CODE,
  'tooling/ci/post-merge-trust.mjs',
  'tooling/scripts/roadmap.mjs',
  // Where the retry is set for runs on main only (retryOnce).
  '.github/workflows/real-app-journeys.yml',
];

/** The head's set-aside length in days (`export const SET_ASIDE_DAYS = <n>;` in SET_ASIDE_CODE), or null. */
export function setAsideDays(text) {
  // Fail closed over the raw text: exactly one line `export const SET_ASIDE_DAYS = <n>;` at the line's start, and no
  // other line, outside a line that is only a `//` comment, that declares, exports, renames or reassigns the name. A
  // second copy of the line (in a block comment, a string or a template) refuses, so none can stand in for the real one.
  if (text == null) return null;
  const lines = String(text).split('\n');
  const decl = lines.map((l) => /^export const SET_ASIDE_DAYS = ([1-9]\d*);$/.exec(l)).filter(Boolean);
  const BIND =
    /(?:\b(?:const|let|var|as|function|class)\s+|(?<!\$)[{,]\s*)SET_ASIDE_DAYS(?![\w$])|(?<![\w$.])SET_ASIDE_DAYS\s*(?:[-+*/%]?=(?!=)|\+\+|--)|\.SET_ASIDE_DAYS\b/;
  const binds = lines.filter((l) => BIND.test(l) && !/^export const SET_ASIDE_DAYS = [1-9]\d*;$/.test(l) && !commentLine(l));
  if (decl.length !== 1 || binds.length !== 0) return null;
  // The declaration must sit in the file's header, so it is live code and no string, template or comment can be open
  // around it: every line before it is one headerBefore allows. Whether the end date is built from it is the judge's
  // endDate reading.
  return headerBefore(lines, lines.indexOf(decl[0][0])) ? Number(decl[0][1]) : null;
}

/**
 * The set-aside's money guard, read from the default branch (never the pull request's copy): the money rule
 * (journey-verdict.mjs moneyRule), a wallet, bank, pay or p2p journey, J-ops-console-27, a step with no slices, or a
 * slice that touches nothing or is unknown. A step missing from journeys.json is money. Returns a predicate on 'J-x-01 #3'.
 */
export function moneyGuard({ journeys, slices, manifests }) {
  const money = moneyRule({ journeys, slices, manifests });
  const touches = new Map(slices.map((x) => [x.id, x.touches ?? []]));
  const safe = new Set();
  for (const j of journeys)
    for (const st of j.steps ?? []) {
      const key = `${j.id}#${st.n}`;
      const ids = st.slices ?? [];
      const guarded =
        (money[key] ?? true) ||
        /^J-(wallet|bank|pay|p2p)-/.test(j.id) ||
        j.id === 'J-ops-console-27' ||
        ids.length === 0 ||
        ids.some((id) => !(touches.get(id)?.length > 0));
      if (!guarded) safe.add(`${j.id} #${st.n}`);
    }
  return (step) => !safe.has(normStep(step));
}

/**
 * Why a `set-aside` entry is refused, or null when it is accepted. `answer` is the judge's setAside reading; `rules` is
 * meta.setAside: { money: [steps], own: [steps], days, mainDays, retry, touches }. Refused: a money step, a step whose
 * own test changed (a softened step is weaker, whatever else changed), a change outside SET_ASIDE_FILES, a pull request
 * that changes neither the retry's file nor the set-aside's code, a head with no set-aside length or one longer than
 * main's (setAsideCap), a retry that is not at most one (retryProblem), or any condition the judge did not find held.
 * Missing rules refuse.
 */
export function setAsideRefusal(line, answer, rules) {
  if (!rules) return 'the input carries no set-aside facts';
  if (line.kind === 'step' && (rules.money ?? []).map(normStep).includes(normStep(line.id)))
    return 'a money step is never set aside (the money guard, from the default branch)';
  if (line.kind === 'step' && (rules.own ?? []).map(normStep).includes(normStep(line.id)))
    return "this step's own test changed, which a set-aside never covers";
  if (line.kind === 'change' && !SET_ASIDE_FILES.includes(line.id))
    return `only the retry's file (${SET_ASIDE_FILES.join(', ')}) may be set aside`;
  if (rules.touches !== true) return "the pull request changes neither the retry's file nor the set-aside's code";
  if (!Number.isInteger(rules.days) || rules.days < 1)
    return `the head's ${SET_ASIDE_CODE} sets no end date (no single export const SET_ASIDE_DAYS = <n>;)`;
  const cap = setAsideCap(rules.mainDays);
  if (cap === null) return `the default branch's ${SET_ASIDE_CODE} set-aside length can't be read (${rules.mainDays ?? 'not given'})`;
  if (rules.days > cap)
    return `a set-aside of ${rules.days} days is longer than ${cap}${rules.mainDays === 'none' ? '' : " (the default branch's length)"}`;
  if (rules.retry !== null) return `the retry is not B8's: ${rules.retry ?? 'unread'}`;
  if (answer?.used !== true) return 'the judge did not find the set-aside in the code';
  const failed = Object.keys(SET_ASIDE_CONDITIONS).filter((k) => answer?.[k]?.holds !== true);
  if (failed.length) return `the judge did not find these held: ${failed.join(', ')}`;
  return null;
}

// ── Reading a diff ────────────────────────────────────────────────────────────────────────────────────────────────

/** A unified diff (git or the compare API's) as files, each with the old and new line numbers it changes. */
/** A diff's file sections, each from its `diff --git` line to the next, byte for byte: joined, they are the diff. */
export function diffSections(diff) {
  return String(diff)
    .split(/^(?=diff --git )/m)
    .filter((s) => s.length > 0);
}

export function parseDiff(text) {
  const files = [];
  let cur = null;
  let oldLn = 0;
  let newLn = 0;
  const unq = (p) => (p === '/dev/null' ? null : p.replace(/^"?[ab]\//, '').replace(/"$/, ''));
  for (const line of String(text).split('\n')) {
    if (line.startsWith('diff --git ')) {
      oldLn = 0;
      newLn = 0;
      const m = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/.exec(line);
      cur = { oldPath: m?.[1] ?? null, newPath: m?.[2] ?? null, removed: [], added: [], binary: false, hunk: false };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (!cur.hunk && line.startsWith('--- ')) {
      cur.oldPath = unq(line.slice(4).trim());
      continue;
    }
    if (!cur.hunk && line.startsWith('+++ ')) {
      cur.newPath = unq(line.slice(4).trim());
      continue;
    }
    if (!cur.hunk && line.startsWith('new file mode')) cur.oldPath = null;
    if (!cur.hunk && line.startsWith('deleted file mode')) cur.newPath = null;
    if (!cur.hunk && (line.startsWith('Binary files ') || line.startsWith('GIT binary patch'))) cur.binary = true;
    if (!cur.hunk && /^(rename|copy) from /.test(line)) {
      cur.moved = line.startsWith('rename') ? 'rename' : 'copy';
      cur.oldPath = line.replace(/^(rename|copy) from /, '');
    }
    if (!cur.hunk && /^(rename|copy) to /.test(line)) cur.newPath = line.replace(/^(rename|copy) to /, '');
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) {
      oldLn = Number(h[1]);
      newLn = Number(h[2]);
      cur.hunk = true;
      continue;
    }
    if (!cur.hunk) continue;
    if (line.startsWith('+')) cur.added.push(newLn++);
    else if (line.startsWith('-')) cur.removed.push(oldLn++);
    else if (line.startsWith(' ')) {
      oldLn++;
      newLn++;
    }
  }
  // A renamed or copied journey file: a pure rename has no hunks, so it would change no line and reach no step. A rename
  // is the old file deleted (every step it held) plus the new file added; a copy leaves the old file running, so it is
  // the new file added. `whole` asks buildInputs to count every line of that side once the file is read.
  const out = [];
  for (const f of files) {
    delete f.hunk;
    if (f.moved && f.oldPath && f.newPath && JOURNEY_FILE.test(f.oldPath)) {
      const { moved, ...rest } = f;
      if (moved === 'rename') out.push({ ...rest, newPath: null, removed: [], added: [], whole: 'old', moved });
      out.push({ ...rest, oldPath: null, removed: [], added: [], whole: 'new', moved });
      continue;
    }
    out.push(f);
  }
  return out.map((f) => ({ ...f, path: f.newPath ?? f.oldPath }));
}

// ── Steps in a journey test ───────────────────────────────────────────────────────────────────────────────────────

const TEST_CALL = /^(\s*)test(?:\.(?:skip|fixme|only|fail|slow))?\(\s*[`'"](?:\$\{J\}|(J-[a-z0-9-]+)) #(\d+)\b/;

/** The journey id a journey file's name gives: segments up to the first number, so a journey split across files
 *  (`J-identity-06-apps.pw.mjs`) is J-identity-06, the id journey-seal.mjs JOURNEY_TEST and fileSteps give the same
 *  file's `${J}` steps. The file's text never names it: a PR controls that, and a decoy `const J` could steer which
 *  words its tests are judged against (review R1 on #7544). */
export const journeyOfFile = (path) =>
  /\/(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/.exec(String(path ?? ''))?.[1] ?? null;
/** Every declaration of J a journey file holds, however written (`const`, `let`, `var`, `export`, any spacing), and
 *  every later assignment to it (review R6 on #7544). */
const J_DECLS = /^\s*(?:export\s+)?(?:const|let|var)\s+J\s*=\s*(.*)$/gm;
const J_ASSIGN = /^\s*J\s*=(?!=)/m;
const J_LITERAL = /^(['"`])(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)\1\s*;?\s*(?:\/\/.*)?$/;
/** Why a journey file's J disagrees with the journey its name gives, or null: its `${J}` steps would run and report
 *  under one id while the seal and this judge name them by another, so the judge refuses rather than guess. Only a
 *  file whose step titles use `${J}`: one that writes its ids out (J-ops-console-04-holds.pw.mjs) is named by them. */
export function declarationProblem(text, journey) {
  const t = String(text ?? '');
  if (!/^\s*test(?:\.[a-z]+)?\(\s*`\$\{J\} #\d/m.test(t)) return null;
  if (J_ASSIGN.test(t)) return `assigns J after declaring it, so its \${J} steps' id can't be read from the file name ${journey}`;
  for (const m of t.matchAll(J_DECLS)) {
    const lit = J_LITERAL.exec(m[1].trim());
    if (!lit)
      return `declares J as \`${m[1].trim().slice(0, 60)}\`, not a journey id in quotes, so it may differ from its file name's ${journey}`;
    if (lit[2] !== journey) return `declares J = '${lit[2]}', but its file name gives journey ${journey}`;
  }
  return null;
}

/**
 * The step tests of one journey file: `{ step: 'J-x-01 #3', start, end }` (1-based lines), as test-hash.mjs cuts them.
 * A `${J}` title is `journey`, the id the file name gives (journeyOfFile). (Failure it prevents: a split journey file,
 * J-identity-06-apps.pw.mjs, was judged as steps of "J-identity-06-apps", which has no step words; #7540, project-state
 * #1578.)
 */
export function testsIn(text, journey) {
  const lines = String(text ?? '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = TEST_CALL.exec(lines[i]);
    if (!m) continue;
    let end = lines.length;
    for (let k = i + 1; k < lines.length; k++)
      if (lines[k].startsWith(`${m[1]}});`) || (m[1] === '' && lines[k].startsWith('});'))) {
        end = k + 1;
        break;
      }
    out.push({ step: `${m[2] ?? journey} #${Number(m[3])}`, start: i + 1, end });
  }
  return out;
}

/**
 * Which steps a change to one journey file touches. A changed line inside a step's test is that step's own change; a
 * changed line outside every test (an import, a helper, a hook, an in-file route, the `// World:` line) reaches every
 * step in the file. Returns { own: Set, fileLevel: boolean, all: Set }.
 */
export function stepsTouched({ journey, before, after, removed, added }) {
  const old = testsIn(before, journey);
  const neu = testsIn(after, journey);
  const all = new Set([...old, ...neu].map((t) => t.step));
  const own = new Set();
  let fileLevel = false;
  const place = (tests, ln) => tests.find((t) => ln >= t.start && ln <= t.end);
  for (const ln of removed) {
    const t = place(old, ln);
    if (t) own.add(t.step);
    else fileLevel = true;
  }
  for (const ln of added) {
    const t = place(neu, ln);
    if (t) own.add(t.step);
    else fileLevel = true;
  }
  return { own, fileLevel, all };
}

/**
 * The steps a head retires, of `wordless` (steps whose own test changed and that have no words at project-state): those
 * the head has no test titled for in any journey file (`headTests`, a Set of step ids) and that the head's
 * docs/roadmap/journeys.json (`headList`, its parsed text, or null when unreadable) no longer lists. Removing a step
 * from that list needs the owner's `Journey-retired:` line (journey-list-guard.mjs), so a step leaves only when the words,
 * the list and the test all agree it is gone. A step still listed, or whose test the head still has, stays a FAIL: a
 * live step can't lose its test, and a test can't be judged against words that don't exist. An unreadable list retires
 * nothing (fail closed). (Failure it prevents: #9324, #10592, a retired step's test could never be removed.)
 */
export function retiredSteps({ wordless, headTests, headList }) {
  if (!Array.isArray(headList)) return new Set();
  const listed = new Set(headList.flatMap((j) => (Array.isArray(j?.steps) ? j.steps.map((st) => `${j.id} #${Number(st?.n)}`) : [])));
  return new Set(wordless.filter((s) => !headTests.has(s) && !listed.has(s)));
}

const ROADMAP_JOURNEYS = 'docs/roadmap/journeys.json';
/** The head's docs/roadmap/journeys.json, parsed, or null when it is missing or not JSON. */
const headListAt = async (src, head) => {
  try {
    return JSON.parse((await src.read(head, ROADMAP_JOURNEYS)) ?? 'null');
  } catch {
    return null;
  }
};

// ── What the journeys import ──────────────────────────────────────────────────────────────────────────────────────

const IMPORT =
  /(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|(?:^|[\s;])import\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const TOOL = /\btool\(\s*['"]([\w./-]+\.mjs)['"]/g;

/**
 * For each journey file, every file it reaches through relative imports (and stack.mjs's `tool('<script>')`, which runs
 * tooling/scripts/<script>), read through `read(path)` (null when absent). Returns Map<journeyFile, Set<file>>.
 */
export function reachMap(journeyFiles, read) {
  const memo = new Map();
  const depsOf = (f) => {
    if (memo.has(f)) return memo.get(f);
    const deps = [];
    memo.set(f, deps);
    const text = read(f);
    if (text == null) return deps;
    for (const m of text.matchAll(IMPORT)) {
      const p = posix.normalize(posix.join(posix.dirname(f), m[1] ?? m[2] ?? m[3]));
      // An import without an extension (`./path-match`) is the file a bundler resolves it to.
      deps.push(
        read(p) != null ? p : (['.ts', '.mjs', '.js', '/index.ts', '/index.js'].map((x) => p + x).find((x) => read(x) != null) ?? p),
      );
    }
    for (const m of text.matchAll(TOOL)) deps.push(`tooling/scripts/${m[1]}`);
    return deps;
  };
  const out = new Map();
  for (const j of journeyFiles) {
    const seen = new Set();
    const q = [...depsOf(j)];
    while (q.length) {
      const f = q.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      q.push(...depsOf(f));
    }
    out.set(j, seen);
  }
  return out;
}

/** The top-level names a set of changed lines falls in (`function x`, `const x`, `export class x`). */
export function changedNames(text, lines) {
  const src = String(text ?? '').split('\n');
  const names = new Set();
  const DECL = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/;
  for (const ln of lines) {
    for (let i = Math.min(ln, src.length) - 1; i >= 0; i--) {
      const m = DECL.exec(src[i]);
      if (m) {
        names.add(m[1]);
        break;
      }
      if (/^\S/.test(src[i]) && !/^[})\]]/.test(src[i]) && i !== ln - 1) break; // another top-level statement
    }
  }
  return names;
}

// ── The step words ────────────────────────────────────────────────────────────────────────────────────────────────

/** The journey lines the proof reader reads besides the step's row (step-read.mjs; project-state READER.md step 3). */
export const WORD_FIELDS = ['Starts', 'Ends', 'Money', 'Outside'];

/**
 * One acceptance file's steps: Map<'J-x-01 #3', { title, does, sees, fields }>: the "does" and "sees" cells, and the
 * journey's Starts, Ends, Money and Outside lines (`fields`, the first of each), which only the proof read uses.
 */
export function parseStepWords(md) {
  const out = new Map();
  let journey = null;
  let title = '';
  let fields = {};
  let cols = null;
  const cells = (line) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split(/(?<!\\)\|/)
      .map((c) => c.trim());
  for (const line of String(md).split('\n')) {
    const h = /^##\s+(J-[a-z0-9-]+)\s*:\s*(.*)$/.exec(line);
    if (h) {
      journey = h[1];
      title = h[2].trim();
      cols = null;
      fields = {};
      continue;
    }
    if (/^#{1,2}\s/.test(line)) journey = null;
    const f = journey && /^- ([A-Za-z]+):\s*(.*)$/.exec(line);
    // The journey's lines sit above its table, so each step row shares the same object, filled in before it.
    if (f && WORD_FIELDS.includes(f[1]) && !(f[1] in fields)) fields[f[1]] = f[2].replace(/\s+/g, ' ').trim();
    if (!journey || !line.trim().startsWith('|')) continue;
    const c = cells(line);
    if (c[0] === '#') {
      const at = (re) => c.findIndex((x) => re.test(x));
      cols = { does: at(/does/i), sees: at(/see/i) };
      continue;
    }
    if (!cols || !/^\d+$/.test(c[0])) continue;
    out.set(`${journey} #${Number(c[0])}`, { title, does: c[cols.does] ?? '', sees: c[cols.sees] ?? '', fields });
  }
  return out;
}

// ── Keeping the step words out of the public log ──────────────────────────────────────────────────────────────────

const words = (s) =>
  String(s)
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? [];
/** Every run of N words in the step words given to the judge. */
export function shingles(texts, n = 5) {
  const set = new Set();
  for (const t of texts) {
    const w = words(t);
    for (let i = 0; i + n <= w.length; i++) set.add(w.slice(i, i + n).join(' '));
  }
  return set;
}
/** A reason that repeats five words in a row of the step words is withheld from the public summary. */
export function redact(why, set, n = 5) {
  const w = words(why);
  for (let i = 0; i + n <= w.length; i++) if (set.has(w.slice(i, i + n).join(' '))) return '(reason withheld: it repeated the step words)';
  return String(why).replace(/\s+/g, ' ').slice(0, 300);
}

// ── The prompt ────────────────────────────────────────────────────────────────────────────────────────────────────

// Inside an untrusted block, a line that opens or closes a block (untrusted, or the trusted step words) is marked as quoted.
export const fence = (s) =>
  String(s)
    .replace(/^(BEGIN|END) UNTRUSTED/gm, '$1 UNTRUSTED (quoted by the author)')
    .replace(/^(BEGIN|END) STEP WORDS/gm, '$1 STEP WORDS (quoted by the author)');
const stable = (s, salt) => createHash('sha256').update(`${salt}|${s}`).digest('hex');

/**
 * Everything the judge needs, from a `src` that reads text at a sha: `diff(base, head)` (the pull request's diff from
 * the merge base, and that merge base), `read(sha, path)` (null when absent), `journeys()` (the journey files on the
 * default branch) and `readGraph(path)` (the default branch's copy, for what the journeys import). `loadWords()` gives
 * { words: Map of step words, ref }, and is called only when a step needs judging. Pure apart from `src` and
 * `loadWords`, so the tests run offline.
 * Returns { applicable, why, prompt?, required?, schema?, deterministic: [{ step, line }], facts, shingleTexts }.
 */
export async function buildInputs({ src, base, head, pr, brief, loadWords, lead = '', reviewDiff }) {
  const got = await src.diff(base, head);
  const { mergeBase } = got;
  let { diff } = got;
  const files = parseDiff(diff);
  const isJudged = (f) => judgedFile(f.path) || (f.oldPath && judgedFile(f.oldPath));
  const judged = files.filter(isJudged);
  if (judged.length === 0) return { applicable: false, why: 'no journey test or shared test code changed' };
  // A diff over the cap: the test part judges its own files' sections whole (the journey tests and the shared test
  // code), and the review judges the whole diff in parts (ci-review.mjs splitDiff). Only those sections over the cap
  // can't be judged whole.
  let ownOnly = false;
  if (Buffer.byteLength(diff) > MAX_DIFF_BYTES) {
    const own = diffSections(diff)
      .filter((s) => parseDiff(s).some(isJudged))
      .join('');
    if (Buffer.byteLength(own) > MAX_DIFF_BYTES)
      return {
        applicable: true,
        tooLarge: `the diff is ${Buffer.byteLength(diff)} bytes and its journey test and shared test code files alone are ${Buffer.byteLength(own)}, over ${MAX_DIFF_BYTES}; they can't be judged whole; split the pull request`,
      };
    diff = own;
    ownOnly = true;
  }

  const before = new Map();
  const after = new Map();
  for (const f of judged) {
    if (f.binary) continue;
    before.set(f.path, f.oldPath ? await src.read(mergeBase, f.oldPath) : null);
    after.set(f.path, f.newPath ? await src.read(head, f.newPath) : null);
    const lines = (t) => Array.from({ length: String(t ?? '').split('\n').length }, (_, i) => i + 1);
    if (f.whole === 'old') f.removed = lines(before.get(f.path));
    if (f.whole === 'new') f.added = lines(after.get(f.path));
  }
  // Who imports what: on the default branch, and through the head's copy of the changed files, so a shared file the
  // pull request adds is reached through the changed file that imports it.
  const added = judged.filter((f) => !f.oldPath && JOURNEY_FILE.test(f.path)).map((f) => f.path);
  const journeyFiles = [...new Set([...(await src.journeys()), ...added])].sort();
  const graphReach = reachMap(journeyFiles, (p) => src.readGraph(p));
  const headReach = reachMap(journeyFiles, (p) => (after.has(p) ? after.get(p) : src.readGraph(p)));
  const reach = new Map(journeyFiles.map((j) => [j, new Set([...(graphReach.get(j) ?? []), ...(headReach.get(j) ?? [])])]));

  const declared = []; // journey files whose const J disagrees with their name: a FAIL line, without the model
  const own = new Set(); // steps whose own test changed
  const reached = new Map(); // step -> journey file, reached by a shared or file-level change
  const changes = []; // { file, kind, reaches, names }
  const testText = new Map(); // step -> its test body (head, else graph)
  const bodyOf = (text, journey) => {
    const lines = String(text ?? '').split('\n');
    for (const t of testsIn(text, journey)) if (!testText.has(t.step)) testText.set(t.step, lines.slice(t.start - 1, t.end).join('\n'));
  };
  const allStepsOf = (jf) => {
    const journey = journeyOfFile(jf);
    const text = after.has(jf) ? after.get(jf) : src.readGraph(jf);
    bodyOf(text, journey);
    return testsIn(text, journey).map((t) => t.step);
  };
  for (const f of judged) {
    const j =
      JOURNEY_FILE.test(f.path) || (f.oldPath && JOURNEY_FILE.test(f.oldPath)) ? (journeyOfFile(f.path) ?? journeyOfFile(f.oldPath)) : null;
    if (j) {
      const t = stepsTouched({ journey: j, before: before.get(f.path), after: after.get(f.path), removed: f.removed, added: f.added });
      bodyOf(after.get(f.path), j);
      bodyOf(before.get(f.path), j);
      for (const [text, name] of [
        [after.get(f.path), f.newPath],
        [before.get(f.path), f.oldPath],
      ])
        if (text != null && name) {
          const why = declarationProblem(text, journeyOfFile(name));
          if (why)
            declared.push({ step: `${f.path}`, line: `${f.path} ${why}; the judge can't tell which journey's words its tests answer to` });
        }
      for (const s of t.own) own.add(s);
      if (t.fileLevel) {
        changes.push({ file: f.path, kind: 'file-level', reaches: t.all.size, journeys: 1 });
        for (const s of t.all) if (!t.own.has(s)) reached.set(s, f.path);
      }
      continue;
    }
    // Shared code: the journeys that import it on the default branch, or every journey for the stack's environment.
    const users = ENVIRONMENT.some((re) => re.test(f.path))
      ? journeyFiles
      : journeyFiles.filter((jf) => reach.get(jf)?.has(f.path) || (f.oldPath && reach.get(jf)?.has(f.oldPath)));
    if (users.length === 0) continue; // e.g. a look sweep or a file no journey reaches: no step to judge
    const names = new Set([...changedNames(before.get(f.path), f.removed), ...changedNames(after.get(f.path), f.added)]);
    let n = 0;
    for (const jf of users)
      for (const s of allStepsOf(jf))
        if (!own.has(s)) {
          reached.set(s, reached.get(s) ?? jf);
          n++;
        }
    changes.push({ file: f.path, kind: 'shared', reaches: n, journeys: users.length, names: [...names] });
  }
  for (const s of own) reached.delete(s);
  if (own.size === 0 && changes.length === 0) return { applicable: false, why: 'the changed shared test code reaches no journey step' };
  if (own.size > MAX_OWN_STEPS)
    return {
      applicable: true,
      tooLarge: `${own.size} steps' own tests changed, over ${MAX_OWN_STEPS}; they can't be judged whole in one call; split the pull request`,
    };
  const { words: stepWords, ref: wordsRef } = await loadWords();

  // The sample: steps whose tests name a changed shared name first, then a fixed spread, one per journey at a time.
  const names = new Set(changes.flatMap((c) => c.names ?? []));
  const named = (s) => [...names].some((n) => new RegExp(`\\b${n.replace(/\$/g, '\\$')}\\b`).test(testText.get(s) ?? ''));
  const pool = [...reached.keys()].filter((s) => stepWords.has(s)).sort((a, b) => (stable(a, head) < stable(b, head) ? -1 : 1));
  const sample = [];
  const seenJ = new Set();
  for (const pass of [(s) => named(s), () => true])
    for (const s of pool) {
      if (sample.length >= SAMPLE_STEPS) break;
      const j = s.split(' #')[0];
      if (sample.includes(s) || !pass(s) || (seenJ.has(j) && pool.length > SAMPLE_STEPS)) continue;
      sample.push(s);
      seenJ.add(j);
    }
  for (const s of pool) if (sample.length < Math.min(SAMPLE_STEPS, pool.length) && !sample.includes(s)) sample.push(s);

  // A step whose test changed but that has no words can't be judged adequate to them: a FAIL line, without the model,
  // unless the head retires it (retiredSteps): no test titled for it in any journey file at the head, and no longer
  // listed in the head's journeys.json.
  const deterministic = [...declared];
  const ownList = [...own].sort();
  const wordless = ownList.filter((s) => !stepWords.has(s));
  let retired = new Set();
  if (wordless.length > 0) {
    const headTests = new Set();
    for (const jf of journeyFiles) {
      const text = after.has(jf) ? after.get(jf) : await src.read(head, jf);
      for (const t of testsIn(text, journeyOfFile(jf))) headTests.add(t.step);
    }
    retired = retiredSteps({ wordless, headTests, headList: await headListAt(src, head) });
  }
  for (const s of wordless)
    if (!retired.has(s))
      deterministic.push({
        step: s,
        line: `no step words for ${s} at project-state ${wordsRef}; a test can't be judged against words that don't exist`,
      });
  const judgedSteps = ownList.filter((s) => stepWords.has(s));
  const required = { steps: [...judgedSteps, ...sample.sort()], changes: changes.map((c) => c.file) };
  // The set-aside's facts, decided here rather than by the judge (setAsideRefusal): money from the default branch (no
  // money source: every step counts as money), the steps whose own test changed, and the head's set-aside length.
  const isMoney = src.money ? await src.money() : () => true;
  const setAsideText = await src.read(head, SET_ASIDE_CODE);
  const setAside = {
    money: required.steps.filter((s) => isMoney(s)),
    own: judgedSteps,
    days: setAsideDays(setAsideText),
    mainDays: mainSetAsideDays(src.readGraph(SET_ASIDE_CODE)),
    retry: retryProblem(await src.read(head, SET_ASIDE_FILES[0])),
    touches: files.some((f) => SET_ASIDE_FILES.includes(f.path) || SET_ASIDE_READERS.includes(f.path)),
  };
  if (required.steps.length === 0 && required.changes.length === 0)
    return {
      applicable: true,
      wordsRef,
      deterministic,
      required,
      setAside,
      facts: { own: own.size, reached: reached.size, sample: 0, changes, retired: [...retired] },
    };

  // The prompt, in priority order, until the budget runs out.
  const parts = [];
  let size = 0;
  const left = [];
  const add = (text, { must = false, label } = {}) => {
    const b = Buffer.byteLength(text) + 1;
    // Optional material stops short of the cap, so the lines that must close the prompt always fit.
    if (!must && size + b > MAX_PROMPT_BYTES - 64_000) {
      left.push(label);
      return false;
    }
    parts.push(text);
    size += b;
    return true;
  };
  // `lead` (the CI review's brief and its own diff, ci-review.mjs) heads the one prompt and counts toward its size.
  if (lead) add(lead, { must: true });
  add(brief.trim(), { must: true });
  add(`\nPull request #${pr}, merge base ${mergeBase}, head ${head}. Step words from project-state at ${wordsRef}.`, { must: true });
  const wordLines = (s, tag) => {
    const w = stepWords.get(s);
    return `${s} [${tag}]\n  Journey: ${w.title}\n  The person does: ${w.does}\n  They see: ${w.sees}`;
  };
  add(
    [
      '\nBEGIN STEP WORDS (trusted; never repeat them in your answer)',
      ...judgedSteps.map((s) => wordLines(s, 'its own test changed')),
      ...sample.sort().map((s) => wordLines(s, 'sampled: its test is reached by a shared or file-level change')),
      'END STEP WORDS',
    ].join('\n'),
    { must: true },
  );
  add(
    [
      '\nANSWER FOR',
      `steps: ${required.steps.join('; ') || '(none)'}`,
      'changes:',
      ...changes.map((c) =>
        c.kind === 'shared'
          ? `  ${c.file} (shared code: reaches ${c.reaches} steps in ${c.journeys} journey files${c.names?.length ? `; changed names: ${c.names.join(', ')}` : ''})`
          : `  ${c.file} (a change outside every test: reaches the file's ${c.reaches} steps)`,
      ),
    ].join('\n'),
    { must: true },
  );
  add(
    [
      "\nSET-ASIDE FACTS (decided by the judge's code, from the default branch and the head; trusted)",
      `money steps among those listed (never set aside): ${setAside.money.join('; ') || '(none)'}`,
      `steps whose own test changed (never set aside): ${setAside.own.join('; ') || '(none)'}`,
      `the head's ${SET_ASIDE_CODE} SET_ASIDE_DAYS: ${setAside.days ?? '(none)'} (at most ${setAsideCap(setAside.mainDays) ?? '(none: main is unreadable)'}; the default branch's: ${setAside.mainDays})`,
      `the retry's file: ${setAside.retry === null ? `retries appears only as ${RETRY_FORM} (one line, nowhere else but line comments); the judge still checks nothing else sets it (retryOnce)` : `refused: ${setAside.retry}`}`,
      `a change may answer set-aside only for: ${SET_ASIDE_FILES.join(', ')}`,
    ].join('\n'),
    { must: true },
  );
  // When the review already gave the very same diff, it is not repeated; a different one is given apart, never dropped.
  const ownNote = ownOnly
    ? ` The whole diff is over ${MAX_DIFF_BYTES} bytes, so this holds only its journey test and shared test code files, whole; the review judges the rest in parts.`
    : '';
  if (reviewDiff === diff)
    add(`\nThe diff is the review's UNTRUSTED DIFF block above (the same compare diff, untrusted).${ownNote}`, { must: true });
  else if (reviewDiff != null)
    add(`\nThe test part's diff follows (untrusted).${ownNote}\nBEGIN UNTRUSTED TEST DIFF\n${fence(diff)}\nEND UNTRUSTED TEST DIFF`, {
      must: true,
    });
  else add(`\nThe diff follows (untrusted).\nBEGIN UNTRUSTED DIFF\n${fence(diff)}\nEND UNTRUSTED DIFF`, { must: true });
  const fileBlock = (when, path, text) => `\nBEGIN UNTRUSTED FILE ${when} ${path}\n${fence(text)}\nEND UNTRUSTED FILE`;
  const sharedFirst = [...judged].sort((a, b) => Number(Boolean(JOURNEY_FILE.test(a.path))) - Number(Boolean(JOURNEY_FILE.test(b.path))));
  const ownFiles = new Set([...own].map((s) => `${REAL_APP}/${s.split(' #')[0]}.pw.mjs`));
  const whole = (f, must) => {
    const b = before.get(f.path);
    const a = after.get(f.path);
    if (b != null) add(fileBlock(`before (merge base ${mergeBase.slice(0, 10)})`, f.oldPath, b), { label: `${f.path} before`, must });
    if (a != null) add(fileBlock(`after (head ${head.slice(0, 10)})`, f.newPath, a), { label: `${f.path} after`, must });
  };
  // Everything the prompt must hold goes in before anything optional, so optional files never fill the room a must
  // needs (#13269: its own journey files filled the prompt to the optional cap, then the set-aside's readers pushed it
  // over MAX_PROMPT_BYTES and the test part failed as too large).
  for (const f of sharedFirst.filter((f) => !JOURNEY_FILE.test(f.path))) whole(f, true);
  // The set-aside and its readers, whole: the judge reads its conditions there.
  if (/\bSET_ASIDE_DAYS\b/.test(setAsideText ?? '') || files.some((f) => SET_ASIDE_READERS.includes(f.path)))
    for (const r of SET_ASIDE_READERS) {
      const t = r === SET_ASIDE_CODE ? setAsideText : await src.read(head, r);
      if (t != null) add(fileBlock(`after (head ${head.slice(0, 10)})`, r, t), { must: true });
    }
  for (const f of sharedFirst.filter((f) => JOURNEY_FILE.test(f.path) && ownFiles.has(f.path))) whole(f, false);
  for (const h of HARNESS) {
    if (after.has(h)) continue;
    const t = await src.read(head, h);
    if (t != null) add(fileBlock(`unchanged (head ${head.slice(0, 10)})`, h, t), { label: `${h} (unchanged harness)` });
  }
  for (const s of sample) {
    const t = testText.get(s);
    if (t)
      add(`\nBEGIN UNTRUSTED TEST ${s} (sampled, from ${reached.get(s)})\n${fence(t)}\nEND UNTRUSTED TEST`, { label: `the test of ${s}` });
  }
  for (const f of sharedFirst.filter((f) => JOURNEY_FILE.test(f.path) && !ownFiles.has(f.path))) {
    // Whole journey files whose change sits outside every test add context, not evidence: the diff shows the change,
    // so they stop at FILE_LEVEL_BYTES and the rest are named as left out.
    const a = after.get(f.path);
    if (a == null) continue;
    if (size > FILE_LEVEL_BYTES) left.push(`${f.path} after`);
    else add(fileBlock(`after (head ${head.slice(0, 10)})`, f.newPath, a), { label: `${f.path} after` });
  }
  if (left.length) add(`\nLeft out for size (judge these from the diff): ${left.join('; ')}`, { must: true });
  add('\nAnswer with the structured verdict only.', { must: true });
  if (size > MAX_PROMPT_BYTES)
    return {
      applicable: true,
      tooLarge: `the shared files and the diff alone are ${size} bytes, over ${MAX_PROMPT_BYTES}; they can't be judged whole; split the pull request`,
    };

  const shingleTexts = [...judgedSteps, ...sample].flatMap((s) => {
    const w = stepWords.get(s);
    return [w.title, w.does, w.sees];
  });
  return {
    applicable: true,
    wordsRef,
    prompt: parts.join('\n'),
    required,
    deterministic,
    setAside,
    shingleTexts,
    facts: {
      own: own.size,
      reached: reached.size,
      sample: sample.length,
      changes: changes.map(({ names: _n, ...c }) => c),
      left: left.length,
      bytes: size,
      retired: [...retired],
    },
  };
}

const VERDICTS = ['still-proves', 'set-aside', 'weaker'];
const CONDITION = {
  type: 'object',
  properties: { holds: { type: 'boolean' }, why: { type: 'string' } },
  required: ['holds', 'why'],
  additionalProperties: false,
};
/** The structured answer the judge must give (the reviewer CLI, -p --json-schema). */
export const JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['PASS', 'FAIL'] },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: { step: { type: 'string' }, verdict: { type: 'string', enum: VERDICTS }, why: { type: 'string' } },
        required: ['step', 'verdict', 'why'],
        additionalProperties: false,
      },
    },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { file: { type: 'string' }, verdict: { type: 'string', enum: VERDICTS }, why: { type: 'string' } },
        required: ['file', 'verdict', 'why'],
        additionalProperties: false,
      },
    },
    setAside: {
      type: 'object',
      properties: {
        used: { type: 'boolean' },
        ...Object.fromEntries(Object.keys(SET_ASIDE_CONDITIONS).map((k) => [k, CONDITION])),
      },
      required: ['used', ...Object.keys(SET_ASIDE_CONDITIONS)],
      additionalProperties: false,
    },
  },
  required: ['verdict', 'steps', 'changes', 'setAside'],
  additionalProperties: false,
};

const normStep = (s) =>
  String(s ?? '')
    .replace(/\s*#\s*/, ' #')
    .trim();

/**
 * The reviewer CLI's JSON output to a verdict. Fails closed: an error, no structured answer, an answer outside the
 * schema, or a listed step or change left unanswered is no verdict, never a PASS. The verdict is computed here from
 * the entries: PASS only when every required entry still proves, or answers `set-aside` and setAsideRefusal accepts it
 * against `rules` (meta.setAside), and the judge said PASS. A refused `set-aside` is counted as `weaker`.
 */
export function readAnswer(text, required, rules = null) {
  let out;
  try {
    out = JSON.parse(text);
  } catch {
    return { ok: false, why: 'the judge printed no JSON' };
  }
  if (out?.is_error !== false || out?.subtype !== 'success')
    return { ok: false, why: `the judge ended with an error (${out?.subtype ?? 'no subtype'})` };
  return readTests(out.structured_output, required, rules);
}

/** The test part of a structured answer (`tests` in the CI review's, JUDGE_SCHEMA) to a verdict, as readAnswer. */
export function readTests(a, required, rules = null) {
  if (!a || typeof a !== 'object') return { ok: false, why: 'the judge gave no structured answer' };
  if (a.verdict !== 'PASS' && a.verdict !== 'FAIL') return { ok: false, why: `the verdict "${a.verdict}" is neither PASS nor FAIL` };
  const good = (e, key) => e && typeof e[key] === 'string' && VERDICTS.includes(e.verdict) && typeof e.why === 'string';
  if (!Array.isArray(a.steps) || !a.steps.every((e) => good(e, 'step'))) return { ok: false, why: 'the steps are not well-formed' };
  if (!Array.isArray(a.changes) || !a.changes.every((e) => good(e, 'file'))) return { ok: false, why: 'the changes are not well-formed' };
  const steps = new Map(a.steps.map((e) => [normStep(e.step), e]));
  const changes = new Map(a.changes.map((e) => [String(e.file).trim(), e]));
  const lines = [];
  for (const s of required.steps) {
    const e = steps.get(normStep(s));
    if (!e) return { ok: false, why: `the judge left step ${s} unanswered` };
    lines.push({ kind: 'step', id: s, verdict: e.verdict, why: e.why });
  }
  for (const f of required.changes) {
    const e = changes.get(f);
    if (!e) return { ok: false, why: `the judge left the change to ${f} unanswered` };
    lines.push({ kind: 'change', id: f, verdict: e.verdict, why: e.why });
  }
  const asides = lines.filter((l) => l.verdict === 'set-aside');
  for (const l of asides) {
    const no = setAsideRefusal(l, a.setAside, rules);
    if (no) Object.assign(l, { verdict: 'weaker', why: `set-aside refused: ${no}; ${l.why}` });
  }
  const weaker = lines.some((l) => l.verdict === 'weaker');
  const verdict = weaker || a.verdict === 'FAIL' ? 'FAIL' : 'PASS';
  const kept = lines.filter((l) => l.verdict === 'set-aside').length;
  const note =
    !weaker && a.verdict === 'FAIL'
      ? 'the judge answered FAIL with every entry still proving: counted as FAIL'
      : !weaker && kept
        ? `${kept} entr${kept === 1 ? 'y is' : 'ies are'} weaker only through the machine's approved set-aside (owner decision 2026-11-07, B8), accepted in its exact form: ${Object.keys(SET_ASIDE_CONDITIONS).join(', ')}, not money, not its own test, at most ${setAsideCap(rules.mainDays)} days (${rules.days} at this head), at most one retry`
        : null;
  return { ok: true, verdict, lines, note };
}

/** The job summary's lines: step ids, verdicts and reasons, never the step words. */
export function summaryLines(v, set) {
  const out = [`## CI review, test part: ${v.verdict} on ${v.head}`, ''];
  if (v.wordsRef) out.push(`Step words read from project-state at ${v.wordsRef} (not shown here).`, '');
  if (v.facts)
    out.push(
      `Own tests changed: ${v.facts.own}; steps reached by shared or file-level changes: ${v.facts.reached}, of which ${v.facts.sample} were sampled for the judge.`,
      '',
    );
  for (const c of v.facts?.changes ?? []) {
    const l = (v.lines ?? []).find((x) => x.kind === 'change' && x.id === c.file);
    if (l) out.push(`- \`${c.file}\` (${c.kind}, reaches ${c.reaches} steps): **${l.verdict}**: ${redact(l.why, set)}`);
  }
  for (const l of (v.lines ?? []).filter((x) => x.kind === 'step')) out.push(`- ${l.id}: **${l.verdict}**: ${redact(l.why, set)}`);
  for (const d of v.deterministic ?? []) out.push(`- ${d.step}: **FAIL**: ${d.line}`);
  for (const s of v.facts?.retired ?? [])
    out.push(`- ${s}: retired: no words at project-state, no test for it at the head, and the head's journeys.json no longer lists it`);
  for (const f of v.findings ?? []) out.push(`- ${f}`);
  if (v.note) out.push('', `note: ${v.note}`);
  return out;
}

// ── GitHub and git sources ────────────────────────────────────────────────────────────────────────────────────────

// A spent budget waits for its reset where the step allows it (api-budget.mjs afterReset), else stops as before.
async function getText(path, accept, token) {
  const ask = async () => {
    const r = await fetch(`https://api.github.com${path}`, {
      headers: { authorization: `Bearer ${token}`, accept, 'x-github-api-version': '2022-11-28' },
      signal: AbortSignal.timeout(60_000),
    }).catch((e) => {
      throw new Error(fetchFailure(path, e));
    });
    countCall(r);
    return r;
  };
  const res = await afterReset(await ask(), ask);
  const text = await res.text();
  if (res.status === 403 || res.status === 429)
    throw new Error(`GitHub ${res.status} on GET ${path.split('?')[0]}: stopping, not retrying`);
  return { status: res.status, text };
}

/** The step words of every module, from project-state's default branch, with the commit they were read at. */
export async function readWordsApi(token) {
  const repo = 'INTAFACED/project-state';
  const ref = await getText(`/repos/${repo}/commits/main`, 'application/vnd.github.sha', token);
  if (ref.status !== 200 || !SHA40.test(ref.text.trim())) throw new Error(`could not read project-state's main: HTTP ${ref.status}`);
  const sha = ref.text.trim();
  const list = await getText(`/repos/${repo}/contents/operation-zero/modules?ref=${sha}`, 'application/vnd.github+json', token);
  if (list.status !== 200) throw new Error(`could not list project-state's modules: HTTP ${list.status}`);
  const words = new Map();
  for (const d of JSON.parse(list.text).filter((e) => e.type === 'dir')) {
    const r = await getText(
      `/repos/${repo}/contents/operation-zero/modules/${d.name}/acceptance/journeys.md?ref=${sha}`,
      'application/vnd.github.raw',
      token,
    );
    if (r.status === 404) continue;
    if (r.status !== 200) throw new Error(`could not read a module's acceptance file: HTTP ${r.status}`);
    for (const [k, v] of parseStepWords(r.text)) words.set(k, v);
  }
  if (words.size === 0) throw new Error("project-state's acceptance files held no steps: refusing to judge against nothing");
  return { words, ref: sha };
}

/** Step words from a local project-state checkout (the proof runs). */
export function readWordsLocal(dir) {
  const words = new Map();
  const root = join(dir, 'operation-zero/modules');
  for (const m of readdirSync(root)) {
    const f = join(root, m, 'acceptance/journeys.md');
    if (existsSync(f)) for (const [k, v] of parseStepWords(readFileSync(f, 'utf8'))) words.set(k, v);
  }
  const ref = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  return { words, ref };
}

/**
 * In CI: the diff and its merge base from the compare API (two calls; one when the caller gives the diff it read, none
 * when it gives its comparison too), and the files' text from two shallow git fetches of the public repository into
 * the default branch's checkout (no token, and no file is checked out or run), so a PR that touches hundreds of files
 * costs no API calls per file. The import graph is the default branch's checkout.
 */
export function ciSource(repo, token, graphRoot, known = null) {
  const git = (...a) => execFileSync('git', ['-C', graphRoot, ...a], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return {
    diff: async (base, head) => {
      // `known.compare`: the caller's own read of this same comparison (ci-review.mjs cmdDiff), asked once between them.
      const same = known && known.base === base && known.head === head;
      const c =
        same && typeof known.compare === 'function'
          ? await known.compare()
          : await getText(`/repos/${repo}/compare/${base}...${head}?per_page=1`, 'application/vnd.github+json', token);
      if (c.status !== 200) throw new Error(`could not read the comparison ${base.slice(0, 7)}...${head.slice(0, 7)}: HTTP ${c.status}`);
      const mergeBase = String(JSON.parse(c.text)?.merge_base_commit?.sha ?? '');
      if (!SHA40.test(mergeBase)) throw new Error('the comparison names no merge base');
      // `known`: the compare diff of this exact base...head the caller already read (ci-review.mjs cmdDiff), used as it
      // is rather than read again.
      let diff = known && known.base === base && known.head === head && typeof known.diff === 'string' ? known.diff : null;
      if (diff === null) {
        const r = await getText(`/repos/${repo}/compare/${base}...${head}`, 'application/vnd.github.v3.diff', token);
        if (r.status !== 200) throw new Error(`could not read the diff ${base.slice(0, 7)}...${head.slice(0, 7)}: HTTP ${r.status}`);
        diff = r.text;
      }
      git('fetch', '--no-tags', '--quiet', '--depth=1', 'origin', mergeBase, head);
      return { diff, mergeBase };
    },
    read: async (sha, p) => {
      try {
        // Only a regular file's text: a symlink in the pull request is read as its target path, never followed.
        if (!/^100(644|755) blob /.test(git('ls-tree', sha, '--', p))) return null;
        return git('show', `${sha}:${p}`);
      } catch {
        return null;
      }
    },
    journeys: async () =>
      readdirSync(join(graphRoot, REAL_APP))
        .filter((f) => /^J-.*\.pw\.mjs$/.test(f))
        .map((f) => `${REAL_APP}/${f}`)
        .sort(),
    readGraph: (p) => (existsSync(join(graphRoot, p)) ? readFileSync(join(graphRoot, p), 'utf8') : null),
    money: async () => moneyGuard(roadmapAt((p) => readFileSync(join(graphRoot, p), 'utf8'), manifestsAt(graphRoot))),
  };
}

/** The default branch's journeys and slices, through `read(path)`, with its package manifests. */
const roadmapAt = (read, manifests) => ({
  journeys: JSON.parse(read('docs/roadmap/journeys.json')),
  slices: JSON.parse(read('docs/roadmap/slices.json')),
  manifests,
});

/** git's empty tree, and its own defaults for every setting that shapes a diff's text (a local config never counts). */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const DIFF_DEFAULTS = [
  'diff.noprefix=false',
  'diff.mnemonicPrefix=false',
  'diff.srcPrefix=a/',
  'diff.dstPrefix=b/',
  'diff.context=3',
  'diff.interHunkContext=0',
  'diff.indentHeuristic=true',
  'diff.suppressBlankEmpty=false',
  'diff.algorithm=myers',
  'diff.relative=false',
  'diff.renames=true',
  'core.quotePath=true',
  'core.autocrlf=false',
].flatMap((c) => ['-c', c]);

export function gitSource(clone, graphSha) {
  const git = (...a) => execFileSync('git', ['-C', clone, ...a], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  // Each sha's regular files are listed once (one ls-tree) and each blob read once, the import graph's code files in one
  // `git cat-file --batch` (about 0.3 s): the graph probes thousands of paths, and one git call per probe took 105 s on
  // intafaced #8496. Only a regular file's text, as before: a symlink, a submodule or a directory is null.
  const trees = new Map();
  const texts = new Map();
  const filesAt = (sha) => {
    if (!trees.has(sha)) {
      const m = new Map();
      for (const l of git('ls-tree', '-r', '-z', '--full-tree', sha).split('\0')) {
        const r = /^100(?:644|755) blob ([0-9a-f]+)\t([^]+)$/.exec(l);
        if (r) m.set(r[2], r[1]);
      }
      trees.set(sha, m);
      if (sha === graphSha) {
        const blobs = [...new Set([...m].filter(([p]) => /\.(mjs|cjs|js|mts|ts|tsx|json)$/.test(p)).map(([, b]) => b))];
        const out = execFileSync('git', ['-C', clone, 'cat-file', '--batch'], { input: `${blobs.join('\n')}\n`, maxBuffer: 1 << 30 });
        for (let at = 0; at < out.length;) {
          const nl = out.indexOf(10, at);
          const [blob, type, size] = out.subarray(at, nl).toString('latin1').split(' ');
          if (type !== 'blob') throw new Error(`git cat-file --batch: ${blob} is ${type}`);
          texts.set(blob, out.subarray(nl + 1, nl + 1 + Number(size)).toString('utf8'));
          at = nl + 2 + Number(size);
        }
      }
    }
    return trees.get(sha);
  };
  const show = (sha, p) => {
    try {
      const blob = filesAt(sha).get(p);
      if (!blob) return null;
      if (!texts.has(blob)) texts.set(blob, git('cat-file', 'blob', blob));
      return texts.get(blob);
    } catch {
      return null;
    }
  };
  return {
    diff: async (base, head) => ({
      // Rename detection on, as in the compare API's diff, so a local replay sees the renames CI sees. The compare API
      // reads no .gitattributes (its `-diff` lockfile comes as text: #8458's 33075 bytes, 793 here without this) and no
      // one's git config: attributes from the empty tree, and git's own defaults for what shapes a diff.
      diff: execFileSync(
        'git',
        [
          '-C',
          clone,
          `--attr-source=${EMPTY_TREE}`,
          ...DIFF_DEFAULTS,
          'diff',
          '--no-color',
          '--no-ext-diff',
          '-O/dev/null', // no diff.orderFile: the files in git's own order
          '--find-renames',
          `${base}...${head}`,
        ],
        {
          encoding: 'utf8',
          maxBuffer: 256 * 1024 * 1024,
        },
      ),
      mergeBase: git('merge-base', base, head).trim(),
    }),
    read: async (sha, p) => show(sha, p),
    journeys: async () =>
      git('ls-tree', '--name-only', `${graphSha}:${REAL_APP}`)
        .split('\n')
        .filter((f) => /^J-.*\.pw\.mjs$/.test(f))
        .map((f) => `${REAL_APP}/${f}`)
        .sort(),
    readGraph: (p) => show(graphSha, p),
    money: async () => {
      const manifests = new Map();
      for (const parent of ['apps', 'services', 'packages', 'tooling'])
        for (const line of git('ls-tree', `${graphSha}:${parent}`).split('\n')) {
          const m = /^040000 tree \S+\t(.+)$/.exec(line);
          const t = m && show(graphSha, `${parent}/${m[1]}/package.json`);
          if (t != null && t !== false && m) manifests.set(`${parent}/${m[1]}`, JSON.parse(t));
        }
      return moneyGuard(roadmapAt((p) => show(graphSha, p), manifests));
    },
  };
}

// ── Commands ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The test part's brief, from the default branch's checkout beside this file. */
export const JUDGE_BRIEF = new URL('./test-judge/JUDGE.md', import.meta.url);

/**
 * Writes the input files; a change with nothing to judge, or too much to judge whole, is decided here (verdict.json and
 * `skip-judge`), so only a `prompt.txt` asks the model. `brief` is what heads the prompt: the CI review gives its own
 * brief and then this one (ci-review.mjs).
 */
export async function writeInputs(dir, { src, base, head, pr, loadWords, brief = readFileSync(JUDGE_BRIEF, 'utf8'), lead, reviewDiff }) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'head.txt'), head);
  // The words are read only when a step needs judging, so a PR that changes no test needs no project-state token.
  const got = await buildInputs({ src, base, head, pr, brief, loadWords, lead, reviewDiff });
  const done = (verdict, extra) => {
    writeFileSync(join(dir, 'verdict.json'), JSON.stringify({ head, verdict, lines: [], ...extra }));
    writeFileSync(join(dir, 'skip-judge'), '1');
  };
  if (!got.applicable) {
    done('PASS', { findings: [`not applicable: ${got.why}`] });
    return `not applicable: ${got.why}`;
  }
  if (got.tooLarge) {
    done('FAIL', { findings: [got.tooLarge], wordsRef: got.wordsRef });
    return 'too large: FAIL without asking the judge';
  }
  const meta = {
    head,
    wordsRef: got.wordsRef,
    required: got.required,
    deterministic: got.deterministic,
    setAside: got.setAside,
    facts: got.facts,
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta));
  writeFileSync(join(dir, 'shingles.json'), JSON.stringify([...shingles(got.shingleTexts ?? [])]));
  if (!got.prompt) {
    done(got.deterministic.length ? 'FAIL' : 'PASS', meta);
    return `decided without the judge: ${got.deterministic.length} step(s) without words`;
  }
  writeFileSync(join(dir, 'prompt.txt'), got.prompt);
  writeFileSync(join(dir, 'schema.json'), JSON.stringify(JUDGE_SCHEMA));
  const f = got.facts;
  return `judging #${pr} at ${head}: ${f.own} own-test step(s), ${f.changes.length} shared or file-level change(s) reaching ${f.reached} step(s), ${f.sample} sampled; prompt ${f.bytes} bytes${f.left ? `, ${f.left} file(s) left out for size` : ''}`;
}

/**
 * The test part of the model's structured answer into `<dir>/verdict.json`, against the `meta.json` writeInputs wrote.
 * Returns { ok, why }: not ok is no verdict (the job fails before any Verdict step, so a re-run can try again).
 */
export function recordTests(dir, structured) {
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  const a = readTests(structured, meta.required, meta.setAside ?? null);
  if (!a.ok) return a;
  const verdict = a.verdict === 'PASS' && meta.deterministic.length === 0 ? 'PASS' : 'FAIL';
  writeFileSync(join(dir, 'verdict.json'), JSON.stringify({ ...meta, verdict, lines: a.lines, note: a.note }));
  return { ok: true, why: verdict };
}

export function cmdJudge(dir, { exit = true } = {}) {
  const v = JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8'));
  const set = existsSync(join(dir, 'shingles.json')) ? new Set(JSON.parse(readFileSync(join(dir, 'shingles.json'), 'utf8'))) : new Set();
  const lines = summaryLines(v, set);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  console.log(lines.join('\n'));
  if (v.verdict !== 'PASS' && exit) {
    console.error(
      `::error title=CI review test part FAIL::a test no longer proves its step on ${v.head}; this FAIL stands for this head and its code, so push a fix that changes it (see the job summary)`,
    );
    process.exit(1);
  }
  return v.verdict;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const dir = rest.filter((a) => !a.startsWith('--')).at(-1);
  if (cmd === 'local') {
    const arg = (n) => (rest.includes(n) ? rest[rest.indexOf(n) + 1] : undefined);
    const clone = arg('--repo');
    const base = arg('--base');
    const head = arg('--head');
    const src = gitSource(clone, base);
    console.log(
      await writeInputs(dir, { src, base, head, pr: arg('--pr') ?? 'local', loadWords: async () => readWordsLocal(arg('--words')) }),
    );
    return;
  }
  if (cmd === 'judge') return void cmdJudge(dir);
  console.error('usage: test-judge.mjs judge <dir> | local --repo <clone> --base <sha> --head <sha> --words <dir> <dir>');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().catch((e) => {
    console.error(`::error::test-judge: ${e.message}`);
    process.exit(1);
  });
