#!/usr/bin/env node
/**
 * TEST DELTA — how many test cases a change adds and removes, and whether each one it adds names the regression it
 * catches (project-state#4595, "the suite never grows back"; after t3code's .github/scripts/test-delta.cjs, Theo's
 * docs/internals/15_testing.md). The keep bar it enforces: docs/agents/testing.md. Counting declarations keeps the number
 * the same on every run, unlike CI timings, which move with runner load.
 *
 * Counted: a JS or TS test case (`it(`, `test(`, `it.each`… in a *.test.* or *.spec.* file), a Rust test (`#[test]`,
 * `#[tokio::test]`, `#[sqlx::test]`), a Forge test (`function test…` or `invariant_…` in a *.t.sol file). A journey test
 * (*.pw.mjs, or any case titled `J-<id> #<n>`) is counted apart and never judged here: every journey step keeps its test. A case whose
 * declaration line the same change removes elsewhere moved, and is neither added nor removed.
 *
 * Named: an added case with `Catches:` on its own line or on the added lines just above it (back to the previous case or
 * the hunk's start). A file whose cases grow by k needs k named cases; a file that only rewrites or replaces its cases
 * needs none. A change that adds an unnamed case fails (`guard`); one that grows the suite past t3code's bar (+8 cases,
 * +150 test lines, or a new test file) is named on the run either way.
 *
 *   node tooling/ci/test-delta.mjs guard [base]   CI (rules from main): HEAD against base (HEAD^1), fails on an unnamed case
 *   node tooling/ci/test-delta.mjs read [n]       the scorer: the last n (30) merged PRs on HEAD's first-parent line
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { autoRevertOf } from './exact-revert.mjs';

const NET_CASES_TO_REPORT = 8;
const NET_LINES_TO_REPORT = 150;
const NAMED = /\bCatches:/;
// A test titled for a journey step is a journey test wherever it sits (REVIEW.md's 90-day entry; BUILDER.md: a step's
// test sits at the lowest layer that fails).
const JOURNEY_TITLE = /\bJ-[\w-]+ #\d+/;
const LOOK_BACK = 12;

const JS_CASE = /^\s*(?:it|test)(?:\.\w+)*\s*[(<`]/;
const CASE = {
  unit: JS_CASE,
  tooling: JS_CASE,
  journey: JS_CASE,
  rust: /^\s*#\[(?:tokio::test|sqlx::test|test)\b/,
  forge: /^\s*function\s+(?:test|invariant_)\w*\s*\(/,
};

/** The kind of test a path holds, or null when it holds none counted. */
function kindOf(path) {
  if (path.endsWith('.pw.mjs')) return 'journey';
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)) return /^(?:tooling|\.github)\//.test(path) ? 'tooling' : 'unit';
  if (path.endsWith('.t.sol')) return 'forge';
  if (path.endsWith('.rs')) return 'rust';
  return null;
}

/** Whether a file's every changed line is a test line: a Rust file only under a `tests/` folder (inline `#[cfg(test)]`
 *  modules count their cases alone). */
const wholeTestFile = (kind, path) => kind !== 'journey' && (kind !== 'rust' || /(?:^|\/)tests\//.test(path));

/** @param {string} diff output of `git diff -U0 base head` */
function countTestDelta(diff) {
  const kinds = { unit: 0, tooling: 0, rust: 0, forge: 0, journey: 0 };
  const newTestFiles = [];
  const added = []; // { path, kind, line, text, named }
  const removed = []; // { path, kind, text }
  let netLines = 0;
  let path = null,
    kind = null,
    file = null,
    at = 0,
    back = [];
  const flush = () => {
    const k = file?.isNew && kindOf(file.target);
    if (k && wholeTestFile(k, file.target)) newTestFiles.push(file.target);
  };
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      flush();
      path = kind = null;
      file = { target: line.replace(/^diff --git a\/.* b\//, ''), isNew: false };
      continue;
    }
    if (line.startsWith('new file mode') && file) file.isNew = true;
    if (line.startsWith('rename from ') && file) file.isNew = !kindOf(line.slice(12));
    if (line.startsWith('--- ')) {
      const source = line.slice(4).replace(/^a\//, '');
      kind = source === '/dev/null' ? null : kindOf(source);
      path = kind ? source : null;
      continue;
    }
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).replace(/^b\//, '');
      // A deleted file's target is /dev/null: keep its old path to count the removed cases.
      if (target !== '/dev/null') {
        kind = kindOf(target);
        path = kind ? target : null;
      }
      continue;
    }
    if (!path) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
    if (hunk) {
      at = Number(hunk[1]);
      back = [];
      continue;
    }
    const sign = line[0] === '+' ? 1 : line[0] === '-' ? -1 : 0;
    if (sign === 0) continue;
    const text = line.slice(1);
    if (wholeTestFile(kind, path)) netLines += sign;
    const isCase = CASE[kind].test(text);
    const k = isCase && JOURNEY_TITLE.test(text) ? 'journey' : kind;
    if (sign < 0) {
      if (isCase) removed.push({ path, kind: k, text: text.trim() });
      continue;
    }
    if (isCase) {
      added.push({ path, kind: k, line: at, text: text.trim(), named: NAMED.test(text) || back.some((b) => NAMED.test(b)) });
      back = [];
    } else back = [...back, text].slice(-LOOK_BACK);
    at++;
  }
  flush();
  // A declaration removed in one place and added in another moved: it is neither.
  const gone = new Map();
  for (const r of removed) gone.set(r.text, (gone.get(r.text) ?? 0) + 1);
  const kept = added.filter((a) => {
    const n = gone.get(a.text) ?? 0;
    if (n > 0) gone.set(a.text, n - 1);
    return n === 0;
  });
  const stayRemoved = [];
  const moved = new Map();
  for (const a of added) moved.set(a.text, (moved.get(a.text) ?? 0) + 1);
  for (const r of removed) {
    const n = moved.get(r.text) ?? 0;
    if (n > 0) moved.set(r.text, n - 1);
    else stayRemoved.push(r);
  }
  for (const a of kept) kinds[a.kind] += 1;
  for (const r of stayRemoved) kinds[r.kind] -= 1;
  // Per file: the cases it grows by must be named; the named ones count first.
  const unnamed = [];
  const byFile = new Map();
  for (const a of kept) if (a.kind !== 'journey') byFile.set(a.path, [...(byFile.get(a.path) ?? []), a]);
  for (const [p, cases] of byFile) {
    const grows = cases.length - stayRemoved.filter((r) => r.path === p).length;
    const named = cases.filter((c) => c.named).length;
    const short = Math.max(0, grows - named);
    unnamed.push(...cases.filter((c) => !c.named).slice(0, short));
  }
  return {
    kinds,
    net: kinds.unit + kinds.tooling + kinds.rust + kinds.forge,
    netLines,
    newTestFiles,
    unnamed: unnamed.map(({ path: p, line: l, text }) => ({ path: p, line: l, text })),
  };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** The note for a change that grows the suite past t3code's bar, or null. */
function growing(delta) {
  if (delta.net < NET_CASES_TO_REPORT && delta.netLines < NET_LINES_TO_REPORT && delta.newTestFiles.length === 0) return null;
  const k = delta.kinds;
  return [
    `This change grows the test suite by ${signed(delta.net)} test cases (unit ${signed(k.unit)}, tooling ${signed(k.tooling)}, ` +
      `rust ${signed(k.rust)}, forge ${signed(k.forge)}; ${signed(delta.netLines)} test lines; journey tests apart: ${signed(k.journey)}).`,
    ...(delta.newTestFiles.length
      ? [`New test files: ${delta.newTestFiles.join(', ')}. Extend an existing test file before adding one for a single fix.`]
      : []),
    'Proof of a fix is not a permanent test: keep one only when it clears the keep bar in docs/agents/testing.md.',
  ].join('\n');
}

const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 });
const diffOf = (base, head) => git(['diff', '-U0', '--no-color', '-M', base, head]);

/** The lower middle of a list of numbers, so a tie between 0 and 1 reads 0. */
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

/** How long after main deleted a test file a change may put its cases back unnamed (row d76's 90 days, project-state#4594). */
const RESTORE_DAYS = 90;
/** The unnamed cases left once a restore's are set aside. A restore brings a case back as it was: in a file at a path main deleted within RESTORE_DAYS, each case
 *  whose declaration line the deleted file held (as many times as it held it). Putting back a regression test a purge cut
 *  wrongly returns main's own tests, as main-bisect's revert does; a case the restore adds beyond them still needs naming.
 *  `heldAt(path)`: the declaration lines of `path` as main last held it before deleting it in the window, else null. */
export function unrestored(unnamed, heldAt) {
  const left = new Map();
  return unnamed.filter((u) => {
    if (!left.has(u.path)) {
      const held = heldAt(u.path);
      left.set(u.path, held ? held.reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map()) : null);
    }
    const counts = left.get(u.path);
    const n = counts?.get(u.text) ?? 0;
    if (n > 0) counts.set(u.text, n - 1);
    return n === 0;
  });
}
const heldOn = (base, now) => (path) => {
  let sha, at;
  try {
    [sha, at] = git(['log', '-1', '--diff-filter=D', '--format=%H%x09%at', base, '--', path]).trim().split('\t');
  } catch {
    return null;
  }
  if (!sha || (now ?? Date.now() / 1000) - Number(at) > RESTORE_DAYS * 86400) return null;
  const kind = kindOf(path);
  try {
    return git(['show', `${sha}^:${path}`])
      .split('\n')
      .filter((l) => kind && CASE[kind].test(l))
      .map((l) => l.trim());
  } catch {
    return null;
  }
};

function guard(base) {
  const reverted = autoRevertOf(process.env, base, git);
  if (reverted) {
    console.log(
      `main-bisect's automatic revert of ${reverted.slice(0, 10)}: it returns main's tests from before it, so no case needs naming`,
    );
    return 0;
  }
  const delta = countTestDelta(diffOf(base, 'HEAD'));
  const k = delta.kinds;
  console.log(
    `test cases: ${signed(delta.net)} net (unit ${signed(k.unit)}, tooling ${signed(k.tooling)}, rust ${signed(k.rust)}, forge ${signed(k.forge)}; ` +
      `${signed(delta.netLines)} test lines; journey tests apart: ${signed(k.journey)})`,
  );
  const note = growing(delta);
  if (note) {
    console.log(`::warning title=This change grows the test suite::${note.replace(/\n/g, '%0A')}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${note}\n`);
  }
  const left = unrestored(delta.unnamed, heldOn(base));
  if (left.length < delta.unnamed.length)
    console.log(
      `${delta.unnamed.length - left.length} case(s) come back as a test file main deleted in the last ${RESTORE_DAYS} days held them: main's own tests, so they need no naming`,
    );
  delta.unnamed = left;
  for (const u of delta.unnamed) {
    console.log(
      `::error file=${u.path},line=${u.line},title=A test with no Catches: line::${u.text.slice(0, 120)} — ` +
        'name the realistic regression it catches and why types, schemas, lint and existing tests miss it, in a `Catches:` comment just above it; ' +
        'or delete it: proof of a fix is not a permanent test (docs/agents/testing.md).',
    );
  }
  if (delta.unnamed.length) {
    console.log(`${delta.unnamed.length} added test case(s) name no regression (docs/agents/testing.md, project-state#4595)`);
    return 1;
  }
  return 0;
}

function read(n) {
  const log = git(['log', '--first-parent', '--format=%H %ct %s', `-${n * 3}`, 'HEAD'])
    .trim()
    .split('\n');
  const rows = [];
  for (const l of log) {
    const pr = /\(#(\d+)\)$/.exec(l);
    if (!pr) continue;
    const [sha, at] = l.split(' ');
    const delta = countTestDelta(diffOf(`${sha}^`, sha));
    // As the guard judged it at the merge: a restore's cases are main's own tests, not new ones (project-state#4594).
    delta.unnamed = unrestored(delta.unnamed, heldOn(`${sha}^`, Number(at)));
    rows.push({ pr: Number(pr[1]), sha: sha.slice(0, 10), ...delta });
    if (rows.length === n) break;
  }
  for (const r of rows) {
    const k = r.kinds;
    console.log(
      `#${r.pr} ${r.sha} net ${signed(r.net)} (unit ${k.unit}, tooling ${k.tooling}, rust ${k.rust}, forge ${k.forge}; journey ${k.journey}) unnamed ${r.unnamed.length}`,
    );
  }
  const nets = rows.map((r) => r.net);
  console.log(
    `last ${rows.length} merged PRs: median net test cases ${median(nets)}; growing ${nets.filter((x) => x > 0).length}, ` +
      `flat ${nets.filter((x) => x === 0).length}, shrinking ${nets.filter((x) => x < 0).length}; ` +
      `PRs adding an unnamed test ${rows.filter((r) => r.unnamed.length).length}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'guard') process.exitCode = guard(arg ?? 'HEAD^1');
  else if (cmd === 'read') read(Number(arg ?? 30));
  else {
    console.error('usage: test-delta.mjs guard [base] | read [n]');
    process.exitCode = 2;
  }
}
