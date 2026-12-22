#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { moneyRule, manifestsAt, setAsideGuard } from './journey-verdict.mjs';
import { JOURNEY_FILE, JUDGE_PATHS, judgedFile } from './judged-paths.mjs';
import { fetchFailure } from './api-count.mjs';
import { githubFetch } from './github-fetch.mjs';
import { isLaunch } from './launch-journeys.mjs';

export { JOURNEY_FILE, JUDGE_PATHS, judgedFile };

const ENVIRONMENT = [
  /^tooling\/scripts\/local-stack-services\//,
  /^tooling\/scripts\/local-stack-fixtures\//,
  /^tooling\/profiles\/test-owner-values\//,
  /^tooling\/scripts\/local-test-(stack|world)\.mjs$/,
  /^apps\/customer\/tests\/real-app\/real-app\.playwright\.config\.mjs$/,
];
const REAL_APP = 'apps/customer/tests/real-app';
export const HARNESS = ['journey.mjs', 'stack.mjs', 'desk.mjs', 'world-restore.mjs'].map((f) => `${REAL_APP}/${f}`);

export const MAX_DIFF_BYTES = 400_000;
export const MAX_PROMPT_BYTES = 1_500_000;
export const FILE_LEVEL_BYTES = 600_000;
export const MAX_OWN_STEPS = 150;
export const SAMPLE_STEPS = 24;
const SHA40 = /^[0-9a-f]{40}$/;

export function judgeReason(files) {
  if (files.length === 0) return 'no changed files could be read for this head';
  const f = files.find(judgedFile);
  if (!f) return null;
  return `journey test or shared test code: ${f}`;
}

export const SET_ASIDE_CONDITIONS = {
  owner: 'each set-aside step has an owner, named where people see it',
  endDate: 'each set-aside has an end date, and a step is not set aside again straight after it ends',
  neverMoney: 'a money step is never set aside, and a step not known to be non-money counts as money',
  notProven: 'a set-aside step, or a pass only on a retry, never counts as proven',
  machineOnly: 'only CI on main sets a step aside, from a list no person or agent can edit',
  retryOnce: 'a failed journey test is retried at most once, and only in a CI run on main',
};
export const SET_ASIDE_MAX_DAYS = 7;
export const mainSetAsideDays = (text) => (!/set.?aside/i.test(String(text ?? '')) ? 'none' : (setAsideDays(text) ?? 'unreadable'));
export const setAsideCap = (mainDays) =>
  mainDays === 'none' ? SET_ASIDE_MAX_DAYS : Number.isInteger(mainDays) && mainDays >= 1 ? Math.min(mainDays, SET_ASIDE_MAX_DAYS) : null;

export function headerBefore(lines, end) {
  if (!(end >= 0)) return false;
  let inBlock = false;
  for (const [n, raw] of lines.slice(0, end).entries()) {
    const l = raw.trim();
    if (n === 0 && raw.startsWith('#!')) continue;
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

const commentLine = (l) => l.trim().startsWith('//');

export const RETRY_FORM = "retries: process.env.JOURNEY_RETRIES === '1' ? 1 : 0,";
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
export const SET_ASIDE_FILES = ['apps/customer/tests/real-app/real-app.playwright.config.mjs'];
export const SET_ASIDE_CODE = 'tooling/ci/journey-verdict.mjs';
export const SET_ASIDE_READERS = [
  SET_ASIDE_CODE,
  'tooling/ci/post-merge-trust.mjs',
  'tooling/scripts/roadmap.mjs',
  '.github/workflows/real-app-journeys.yml',
];

export function setAsideDays(text) {
  if (text == null) return null;
  const lines = String(text).split('\n');
  const decl = lines.map((l) => /^export const SET_ASIDE_DAYS = ([1-9]\d*);$/.exec(l)).filter(Boolean);
  const BIND =
    /(?:\b(?:const|let|var|as|function|class)\s+|(?<!\$)[{,]\s*)SET_ASIDE_DAYS(?![\w$])|(?<![\w$.])SET_ASIDE_DAYS\s*(?:[-+*/%]?=(?!=)|\+\+|--)|\.SET_ASIDE_DAYS\b/;
  const binds = lines.filter((l) => BIND.test(l) && !/^export const SET_ASIDE_DAYS = [1-9]\d*;$/.test(l) && !commentLine(l));
  if (decl.length !== 1 || binds.length !== 0) return null;
  return headerBefore(lines, lines.indexOf(decl[0][0])) ? Number(decl[0][1]) : null;
}

export function moneyGuard({ journeys, slices, manifests }) {
  const guard = setAsideGuard({ journeys, slices, money: moneyRule({ journeys, slices, manifests }) });
  const safe = new Set(
    Object.entries(guard)
      .filter(([, guarded]) => !guarded)
      .map(([key]) => key.replace('#', ' #')),
  );
  return (step) => !safe.has(normStep(step));
}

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

export function diffSections(diff) {
  return String(diff)
    .split(/^(?=diff --git )/m)
    .filter((s) => s.length > 0);
}

const sectionHead = (sec) => sec.split('\n', 1)[0];
const judgedSection = (sec) => parseDiff(sec).some((f) => judgedFile(f.path) || (f.oldPath && judgedFile(f.oldPath)));
const setAsideSection = (sec) =>
  parseDiff(sec).some((f) => [...SET_ASIDE_FILES, ...SET_ASIDE_READERS].some((p) => p === f.path || p === f.oldPath));

export function narrowTests(diff, passed) {
  if (typeof passed !== 'string') return null;
  const was = diffSections(passed);
  const now = diffSections(diff);
  const heads = (secs) => secs.map(sectionHead);
  if (new Set(heads(now)).size !== now.length || new Set(heads(was)).size !== was.length) return null;
  const before = new Map(was.map((sec) => [sectionHead(sec), sec]));
  const same = (sec) => before.get(sectionHead(sec)) === sec;
  const nowHeads = new Set(heads(now));
  if (was.some((sec) => judgedSection(sec) && !nowHeads.has(sectionHead(sec)))) return null;
  const carried = now.filter((sec) => judgedSection(sec) && same(sec));
  if (carried.length === 0 || now.every(same)) return null;
  if (carried.some(setAsideSection)) return null;
  return { carried: carried.flatMap((sec) => parseDiff(sec).map((f) => f.path)) };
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

const TEST_CALL = /^(\s*)test(?:\.(?:skip|fixme|only|fail|slow))?\(\s*[`'"](?:\$\{J\}|(J-[a-z0-9-]+)) #(\d+)\b/;

export const journeyOfFile = (path) =>
  /\/(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/.exec(String(path ?? ''))?.[1] ?? null;
const J_DECLS = /^\s*(?:export\s+)?(?:const|let|var)\s+J\s*=\s*(.*)$/gm;
const J_ASSIGN = /^\s*J\s*=(?!=)/m;
const J_LITERAL = /^(['"`])(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)\1\s*;?\s*(?:\/\/.*)?$/;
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

export function retiredSteps({ wordless, headTests, headList }) {
  if (!Array.isArray(headList)) return new Set();
  const listed = new Set(headList.flatMap((j) => (Array.isArray(j?.steps) ? j.steps.map((st) => `${j.id} #${Number(st?.n)}`) : [])));
  return new Set(wordless.filter((s) => !headTests.has(s) && !listed.has(s)));
}

const ROADMAP_JOURNEYS = 'docs/roadmap/journeys.json';
const listOf = (text) => {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    return null;
  }
};
const headListAt = async (src, head) => listOf(await src.read(head, ROADMAP_JOURNEYS));
const goneLine = (path) =>
  `${path.split('/').pop()}, the test of a journey after the launch; the review judges it by project-state decision PR #5314, and the journey stops counting as proven`;

export function goneWalks({ judged, journeyFiles, journeys }) {
  if (!Array.isArray(journeys)) return [];
  const deleted = judged.filter((f) => !f.newPath && f.oldPath && JOURNEY_FILE.test(f.oldPath));
  const off = new Set(deleted.map((f) => f.oldPath));
  const added = judged.map((f) => f.newPath).filter((p) => p && JOURNEY_FILE.test(p));
  const walked = new Set([...journeyFiles.filter((p) => !off.has(p)), ...added].map(journeyOfFile));
  const later = new Set(journeys.filter((j) => Number.isInteger(j?.order) && !isLaunch(j)).map((j) => j.id));
  return deleted.filter((f) => later.has(journeyOfFile(f.oldPath)) && !walked.has(journeyOfFile(f.oldPath)));
}

const IMPORT =
  /(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|(?:^|[\s;])import\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const TOOL = /\btool\(\s*['"]([\w./-]+\.mjs)['"]/g;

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
      if (/^\S/.test(src[i]) && !/^[})\]]/.test(src[i]) && i !== ln - 1) break;
    }
  }
  return names;
}

export const WORD_FIELDS = ['Starts', 'Ends', 'Money', 'Outside'];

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

const words = (s) =>
  String(s)
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? [];
export function shingles(texts, n = 5) {
  const set = new Set();
  for (const t of texts) {
    const w = words(t);
    for (let i = 0; i + n <= w.length; i++) set.add(w.slice(i, i + n).join(' '));
  }
  return set;
}
export function redact(why, set, n = 5) {
  const w = words(why);
  for (let i = 0; i + n <= w.length; i++) if (set.has(w.slice(i, i + n).join(' '))) return '(reason withheld: it repeated the step words)';
  return String(why).replace(/\s+/g, ' ').slice(0, 300);
}

export const fence = (s) =>
  String(s)
    .replace(/^(BEGIN|END) UNTRUSTED/gm, '$1 UNTRUSTED (quoted by the author)')
    .replace(/^(BEGIN|END) STEP WORDS/gm, '$1 STEP WORDS (quoted by the author)');
const stable = (s, salt) => createHash('sha256').update(`${salt}|${s}`).digest('hex');

export async function buildInputs({ src, base, head, pr, brief, loadWords, lead = '', reviewDiff, narrowed = null }) {
  const got = await src.diff(base, head);
  const { mergeBase } = got;
  let { diff } = got;
  const files = parseDiff(diff);
  const isJudged = (f) => judgedFile(f.path) || (f.oldPath && judgedFile(f.oldPath));
  let judged = files.filter(isJudged);
  if (judged.length === 0) return { applicable: false, why: 'no journey test or shared test code changed' };
  const onMain = await src.journeys();
  const gone = goneWalks({ judged, journeyFiles: onMain, journeys: listOf(src.readGraph(ROADMAP_JOURNEYS)) });
  judged = judged.filter((f) => !gone.includes(f));
  if (judged.length === 0)
    return { applicable: false, why: `every journey test it changes left the code: ${gone.map((f) => goneLine(f.oldPath)).join('; ')}` };
  let ownOnly = false;
  if (Buffer.byteLength(diff) > MAX_DIFF_BYTES) {
    const own = diffSections(diff)
      .filter((s) => parseDiff(s).some((f) => isJudged(f) && !gone.some((g) => g.oldPath === f.oldPath)))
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
  const after = new Map(gone.map((f) => [f.oldPath, null]));
  for (const f of judged) {
    if (f.binary) continue;
    before.set(f.path, f.oldPath ? await src.read(mergeBase, f.oldPath) : null);
    after.set(f.path, f.newPath ? await src.read(head, f.newPath) : null);
    const lines = (t) => Array.from({ length: String(t ?? '').split('\n').length }, (_, i) => i + 1);
    if (f.whole === 'old') f.removed = lines(before.get(f.path));
    if (f.whole === 'new') f.added = lines(after.get(f.path));
  }
  const added = judged.filter((f) => !f.oldPath && JOURNEY_FILE.test(f.path)).map((f) => f.path);
  const journeyFiles = [...new Set([...onMain, ...added])].sort();
  const graphReach = reachMap(journeyFiles, (p) => src.readGraph(p));
  const headReach = reachMap(journeyFiles, (p) => (after.has(p) ? after.get(p) : src.readGraph(p)));
  const reach = new Map(journeyFiles.map((j) => [j, new Set([...(graphReach.get(j) ?? []), ...(headReach.get(j) ?? [])])]));
  let unasked = [];
  if (narrowed) {
    const same = new Set(narrowed.carried);
    const paths = (f) => [f.path, f.oldPath].filter(Boolean);
    const isSame = (f) => paths(f).every((p) => same.has(p));
    const stack = (f) => paths(f).some((p) => ENVIRONMENT.some((re) => re.test(p)));
    const reaches = (a, b) => paths(a).some((j) => paths(b).some((p) => reach.get(j)?.has(p)));
    const since = judged.filter((f) => !isSame(f));
    unasked = judged.filter((c) => isSame(c) && !since.some((x) => stack(x) || stack(c) || reaches(x, c) || reaches(c, x)));
    judged = judged.filter((f) => !unasked.includes(f));
    if (judged.length === 0)
      return {
        applicable: false,
        carried: true,
        why: `every journey test and shared test code patch (${narrowed.carried.join(', ')}) is byte for byte the same as at ${narrowed.from}, whose test part PASSed, and nothing changed since reaches them; the same patch is not judged again (test-judge.mjs narrowTests)`,
      };
  }

  const declared = [];
  const unreached = new Set();
  const own = new Set();
  const reached = new Map();
  const changes = [];
  const testText = new Map();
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
    const users = ENVIRONMENT.some((re) => re.test(f.path))
      ? journeyFiles
      : journeyFiles.filter((jf) => reach.get(jf)?.has(f.path) || (f.oldPath && reach.get(jf)?.has(f.oldPath)));
    if (users.length === 0) {
      unreached.add(f.path);
      continue;
    }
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
      facts: { own: own.size, reached: reached.size, sample: 0, changes, retired: [...retired], gone: gone.map((f) => f.oldPath) },
    };

  const parts = [];
  let size = 0;
  const left = [];
  const add = (text, { must = false, label } = {}) => {
    const b = Buffer.byteLength(text) + 1;
    if (!must && size + b > MAX_PROMPT_BYTES - 64_000) {
      left.push(label);
      return false;
    }
    parts.push(text);
    size += b;
    return true;
  };
  if (lead) add(lead, { must: true });
  add(brief.trim(), { must: true });
  add(`\nPull request #${pr}, merge base ${mergeBase}, head ${head}. Step words from project-state at ${wordsRef}.`, { must: true });
  if (unasked.length)
    add(
      `\nThese test files have a patch byte for byte the same as at head ${narrowed.from}, whose test part PASSed, and no file changed since reaches them or is reached by them, so their steps are not asked about again and their whole files are not sent (test-judge.mjs narrowTests); the diff still holds their patches: ${unasked.map((f) => f.path).join(', ')}. Judge the steps and changes listed, and never fail one for a file left out.`,
      { must: true },
    );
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
  for (const f of sharedFirst.filter((f) => !JOURNEY_FILE.test(f.path) && !unreached.has(f.path))) whole(f, true);
  if (unreached.size)
    add(
      `\nShared test code no journey test reaches, so it reaches no step listed (its patch is in the diff; its whole files are not sent): ${[...unreached].join(', ')}`,
      { must: true },
    );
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
      gone: gone.map((f) => f.oldPath),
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
  for (const p of v.facts?.gone ?? []) out.push(`- left the code: ${goneLine(p)}`);
  for (const f of v.findings ?? []) out.push(`- ${f}`);
  if (v.note) out.push('', `note: ${v.note}`);
  return out;
}

async function getText(path, accept, token) {
  const headers = { authorization: `Bearer ${token}`, accept, 'x-github-api-version': '2022-11-28' };
  const res = await githubFetch(path, { headers }, { timeoutMs: 60_000 }).catch((e) => {
    throw new Error(fetchFailure(path, e));
  });
  const text = await res.text();
  if (res.status === 403 || res.status === 429)
    throw new Error(`GitHub ${res.status} on GET ${path.split('?')[0]}: stopping, not retrying`);
  return { status: res.status, text };
}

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

export function ciSource(repo, token, graphRoot, known = null) {
  const git = (...a) => execFileSync('git', ['-C', graphRoot, ...a], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return {
    diff: async (base, head) => {
      const same = known && known.base === base && known.head === head;
      const c =
        same && typeof known.compare === 'function'
          ? await known.compare()
          : await getText(`/repos/${repo}/compare/${base}...${head}?per_page=1`, 'application/vnd.github+json', token);
      if (c.status !== 200) throw new Error(`could not read the comparison ${base.slice(0, 7)}...${head.slice(0, 7)}: HTTP ${c.status}`);
      const mergeBase = String(JSON.parse(c.text)?.merge_base_commit?.sha ?? '');
      if (!SHA40.test(mergeBase)) throw new Error('the comparison names no merge base');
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

const roadmapAt = (read, manifests) => ({
  journeys: JSON.parse(read('docs/roadmap/journeys.json')),
  slices: JSON.parse(read('docs/roadmap/slices.json')),
  manifests,
});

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
          '-O/dev/null',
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

export const JUDGE_BRIEF = new URL('./test-judge/JUDGE.md', import.meta.url);

export async function writeInputs(
  dir,
  { src, base, head, pr, loadWords, brief = readFileSync(JUDGE_BRIEF, 'utf8'), lead, reviewDiff, narrowed = null },
) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'head.txt'), head);
  let words = null;
  const once = () => (words ??= loadWords());
  const whole = narrowed ? await buildInputs({ src, base, head, pr, brief, loadWords: once, lead, reviewDiff }) : null;
  const got = whole?.tooLarge ? whole : await buildInputs({ src, base, head, pr, brief, loadWords: once, lead, reviewDiff, narrowed });
  const done = (verdict, extra) => {
    writeFileSync(join(dir, 'verdict.json'), JSON.stringify({ head, verdict, lines: [], ...extra }));
    writeFileSync(join(dir, 'skip-judge'), '1');
  };
  if (!got.applicable) {
    const said = `${got.carried ? 'note: carried' : 'not applicable'}: ${got.why}`;
    done('PASS', { findings: [said] });
    return said;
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
