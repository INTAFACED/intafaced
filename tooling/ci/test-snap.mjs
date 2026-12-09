#!/usr/bin/env node
/**
 * TEST SNAP: deletes the test files the 90-day rule frees, and the code only they reached (project-state#4594).
 *
 * The owner's rule (project-state row d76, REVIEW.md's d76 entry): a test stays only if it caught a bug in the last 90
 * days or is the regression test of a bug fixed in that window; journey tests keep every protection. Which files that
 * frees is data: `node tooling/ci/test-catches.mjs free --list tooling/ci/test-catches.json` (journey files and files
 * with a catch never appear there). This deletes a given list of them, then clears what the deletion left dead, the way
 * tooling/ci/dead-code.mjs asks ("Drop `export` if this file uses it, else delete it"), until knip finds nothing new
 * against tooling/ci/dead-code-baseline.json:
 *   - a file no entry reaches any more is deleted (never a KEEPERS module, never a journey file);
 *   - an export no other file imports loses its `export`; a top-level declaration then used nowhere in its file is
 *     deleted, and so is each one only it used; an import name used nowhere is dropped, and an import left with no
 *     name goes whole (the module was loaded only for that name).
 * Names are matched by text, never by scope, so a shadowed name reads as used: it can keep code, never delete used code.
 * The baseline's rows the deletion cleared are dropped (dead-code.mjs --write), turbo.json's cache keys follow the reads
 * left (cross-package-reads.mjs --write-turbo), and the files it touched are formatted.
 *
 *   node tooling/ci/test-snap.mjs --list <file of paths> [--rounds 8] [--keep-out <file>]   delete them and clear the dead code
 *     exit 3: a file the cut would delete is read by path elsewhere; the tests that reach it are written to
 *     --keep-out, and the cut is run again from a clean tree without them.
 *
 * Its test, tooling/ci/test-snap.test.mjs, plants each edit's cases.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSync } from 'oxc-parser';
import { BASELINE, KEEPERS, compare, findingsOf, runKnip } from './dead-code.mjs';
import { forward, renamesOf } from './test-catches.mjs';
import { casesKept, titleMatches } from './test-diff-guard.mjs';

// A journey file keeps every protection: never deleted here, even when knip finds nothing starting it.
const JOURNEY = /\.pw\.mjs$|(^|\/)tests\/real-app\//;
// tooling/'s node:test files stay: they hold the merge checks' planted-fault proofs, and the scorer (vitest's own count,
// project-state tooling/board/tests.mjs) does not read them, so cutting one moves no number.
/** Whether a freed test is the snap's to cut: product tests only, never a journey or a tooling test. */
export const snappable = (f) => !f.startsWith('tooling/') && !JOURNEY.test(f);

function parse(file, src) {
  const r = parseSync(file, src, { sourceType: 'module' });
  if (r.errors.length) throw new Error(`${file}: does not parse: ${r.errors[0].message}`);
  r.program.comments = r.comments;
  return r.program;
}

/** Each Identifier (and JSX name) of the tree that reads a name: keys, member properties and declared names left out. */
function references(program) {
  const refs = new Map();
  const add = (n) => refs.set(n.name, (refs.get(n.name) ?? 0) + 1);
  const skipped = new WeakSet();
  const skip = { add: (n) => n && typeof n === 'object' && skipped.add(n), has: (n) => skipped.has(n) };
  const walk = (node, parent) => {
    if (!node || typeof node.type !== 'string') return;
    if ((node.type === 'Identifier' || node.type === 'JSXIdentifier') && !skip.has(node)) add(node);
    // Names that are not reads: an object key or class member name (not computed), a.b's b, an import or export's
    // outer name, a declaration's own name (counted separately as its declaration).
    if (
      (node.type === 'Property' ||
        node.type === 'MethodDefinition' ||
        node.type === 'PropertyDefinition' ||
        node.type === 'TSPropertySignature' ||
        node.type === 'TSMethodSignature' ||
        node.type === 'TSEnumMember' ||
        node.type === 'AccessorProperty') &&
      !node.computed &&
      node.key &&
      !(node.type === 'Property' && node.shorthand)
    )
      skip.add(node.key);
    if (node.type === 'MemberExpression' && !node.computed) skip.add(node.property);
    if (node.type === 'JSXMemberExpression') skip.add(node.property);
    if (node.type === 'JSXAttribute') skip.add(node.name);
    if (node.type === 'TSQualifiedName') skip.add(node.right);
    if (node.type === 'ImportSpecifier') {
      skip.add(node.imported);
      skip.add(node.local);
    }
    if (node.type === 'ImportDefaultSpecifier' || node.type === 'ImportNamespaceSpecifier') skip.add(node.local);
    if (node.type === 'ExportSpecifier' && parent?.source) {
      skip.add(node.local);
      skip.add(node.exported);
    }
    if (node.type === 'ExportSpecifier' && !parent?.source) skip.add(node.exported);
    if (node.type === 'LabeledStatement' || node.type === 'BreakStatement' || node.type === 'ContinueStatement') skip.add(node.label);
    if (TOP_DECL.has(node.type) && node.id) skip.add(node.id);
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && parent?.top) skip.add(node.id);
    for (const [k, v] of Object.entries(node)) {
      if (k === 'parent' || k === 'top') continue;
      if (Array.isArray(v)) for (const c of v) walk(c, node);
      else if (v && typeof v === 'object') walk(v, node);
    }
  };
  for (const s of program.body) {
    const d = s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration' ? (s.declaration ?? s) : s;
    if (d?.type === 'VariableDeclaration') d.top = true;
    walk(s, null);
  }
  return refs;
}

const TOP_DECL = new Set([
  'FunctionDeclaration',
  'ClassDeclaration',
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'TSEnumDeclaration',
  'TSDeclareFunction',
  'TSModuleDeclaration',
]);

/** The names one top-level statement declares (its own, not exported ones), or [] when it declares none we remove. */
function declared(s) {
  if (TOP_DECL.has(s.type) && s.id?.type === 'Identifier') return [s.id.name];
  if (s.type === 'VariableDeclaration')
    return s.declarations.every((d) => d.id.type === 'Identifier') ? s.declarations.map((d) => d.id.name) : [];
  return [];
}

/** `src` with the edits applied: [{ start, end, text }], none overlapping. */
function apply(src, edits) {
  let out = src;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/** A statement's span with its own line's end, so a deleted statement leaves no blank line; its leading comments go too. */
function span(src, s, comments) {
  let start = s.start;
  for (const c of [...comments].reverse()) {
    if (c.end > start) continue;
    if (/^\s*$/.test(src.slice(c.end, start)) && (src.slice(c.end, start).match(/\n/g) ?? []).length <= 1) start = c.start;
    else if (c.end <= start) break;
  }
  let end = s.end;
  const nl = /^[ \t]*\r?\n/.exec(src.slice(end));
  if (nl) end += nl[0].length;
  return { start, end };
}

/**
 * `src` with `names` no longer exported: an `export` dropped from their declarations, their names dropped from
 * `export { … }` lists (the list goes when it empties). Returns { src, missed } with the names it found nowhere.
 */
export function unexport(file, src, names) {
  const want = new Set(names);
  const found = new Set();
  const program = parse(file, src);
  const edits = [];
  for (const s of program.body) {
    if (s.type !== 'ExportNamedDeclaration') continue;
    if (s.declaration) {
      const own =
        s.declaration.type === 'VariableDeclaration' ? s.declaration.declarations.map((d) => d.id?.name) : [s.declaration.id?.name];
      const hit = own.filter((n) => want.has(n));
      if (!hit.length) continue;
      if (hit.length !== own.length) continue; // `export const a, b` with only one unused: left for a person (rare)
      hit.forEach((n) => found.add(n));
      edits.push({ start: s.start, end: s.declaration.start, text: '' });
      continue;
    }
    const keep = s.specifiers.filter((sp) => !want.has(sp.exported.name ?? sp.exported.value));
    if (keep.length === s.specifiers.length) continue;
    s.specifiers.filter((sp) => !keep.includes(sp)).forEach((sp) => found.add(sp.exported.name ?? sp.exported.value));
    if (!keep.length) edits.push({ ...span(src, s, program.comments ?? []), text: '' });
    else {
      const text = keep.map((sp) => src.slice(sp.start, sp.end)).join(', ');
      edits.push({ start: s.specifiers[0].start, end: s.specifiers.at(-1).end, text });
    }
  }
  return { src: apply(src, edits), missed: names.filter((n) => !found.has(n)) };
}

/**
 * `src` with `names` dropped from its re-exports of `target` (`export { a, b } from './target.js'`); a list left empty
 * goes. A name un-exported from `target` had no importer through these either: knip reads the chain whole.
 */
export function dropReexports(file, src, target, names, isFile) {
  const want = new Set(names);
  const program = parse(file, src);
  const edits = [];
  for (const s of program.body) {
    if (s.type !== 'ExportNamedDeclaration' || !s.source || resolveSpecifier(file, s.source.value, isFile) !== target) continue;
    const keep = s.specifiers.filter((sp) => !want.has(sp.local.name ?? sp.local.value));
    if (keep.length === s.specifiers.length) continue;
    if (!keep.length) edits.push({ ...span(src, s, program.comments ?? []), text: '' });
    else
      edits.push({
        start: s.specifiers[0].start,
        end: s.specifiers.at(-1).end,
        text: keep.map((sp) => src.slice(sp.start, sp.end)).join(', '),
      });
  }
  return apply(src, edits);
}

/**
 * `src` without the top-level declarations of `candidates` that nothing in the file reads, nor those only they read,
 * nor import names nothing reads (an import left with no name goes whole; a side-effect import `import 'x'` stays).
 * Exported declarations always stay.
 */
export function prune(file, src, candidates) {
  let cur = src;
  let pending = new Set(candidates);
  for (let round = 0; round < 50; round++) {
    const program = parse(file, cur);
    const refs = references(program);
    const edits = [];
    const next = new Set();
    for (const s of program.body) {
      const names = declared(s);
      if (!names.length || !names.some((n) => pending.has(n))) continue;
      if (names.some((n) => (refs.get(n) ?? 0) > 0)) continue;
      edits.push({ ...span(cur, s, program.comments ?? []), text: '' });
      // What only this statement read may now be unused: try those names next round.
      for (const n of references({ body: [s] }).keys()) next.add(n);
    }
    for (const s of program.body) {
      if (s.type !== 'ImportDeclaration' || !s.specifiers?.length) continue;
      const used = s.specifiers.filter((sp) => (refs.get(sp.local.name) ?? 0) > 0);
      if (used.length === s.specifiers.length) continue;
      if (!used.length) edits.push({ ...span(cur, s, []), text: '' });
      else if (!used.some((sp) => sp.type !== 'ImportSpecifier')) {
        const open = cur.indexOf('{', s.start);
        const close = cur.lastIndexOf('}', s.source.start);
        const named = used.map((sp) => cur.slice(sp.start, sp.end)).join(', ');
        edits.push({ start: open, end: close + 1, text: `{ ${named} }` });
      } else continue; // a default or namespace import beside unused named ones: left as it is
    }
    if (!edits.length) break;
    cur = apply(cur, edits);
    pending = next;
  }
  return cur;
}

const SOURCE = /\.[cm]?[jt]sx?$/;
// `vi.importActual('./x.test.js')`, `vi.mock('./x')` and the like load a file too (Sol's read, ps#4594).
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\b(?:importActual|importMock|mock|doMock|unmock)\s*(?:<[^>]*>)?\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

/** The repo path a relative specifier in `from` names, `.js` read as its `.ts`/`.tsx` source, or null. */
export function resolveSpecifier(from, spec, exists) {
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  const stem = base.replace(/\.[cm]?jsx?$/, '');
  for (const c of [base, `${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.js`, `${stem}.mjs`, `${base}/index.ts`, `${base}/index.tsx`])
    if (exists(c)) return c;
  return null;
}

/**
 * `files` and every file of `dead` (knip's dead files, baseline included) that imports or re-exports one of them or one
 * of `edited` (whose exports this round took away), until no more: deleting a file or an export must not break a file
 * that still names it (svc-trade's copy/index.ts re-exported names the cut un-exported). `tracked`: the repo's files.
 */
export function withDeadReferrers(files, dead, tracked, read = (f) => readFileSync(f, 'utf8'), isFile = existsSync, edited = []) {
  const all = new Set(tracked);
  const out = new Set(files);
  const exists = (p) => all.has(p);
  let grew = true;
  while (grew) {
    grew = false;
    for (const d of dead) {
      if (out.has(d) || !SOURCE.test(d) || !isFile(d)) continue;
      for (const m of read(d).matchAll(SPECIFIER)) {
        const to = resolveSpecifier(d, m[1], exists) ?? '';
        if (out.has(to) || edited.includes(to)) {
          out.add(d);
          grew = true;
          break;
        }
      }
    }
  }
  return [...out];
}

/**
 * The files of `files` another kept file names by path (`market-halt-notice.ts` in svc-notify's event-href-targets
 * test, a service path a journey cites): knip sees imports, not a path read, so deleting one breaks its reader. Read by
 * `grep(needle)`, the tracked files holding it; `gone`: files leaving now, whose mentions don't count.
 */
export function cited(files, grep, gone, tracked = [], read = () => '') {
  const out = [];
  const named = new Map();
  for (const t of tracked) {
    const b = t.split('/').pop();
    named.set(b, (named.get(b) ?? 0) + 1);
  }
  for (const f of files) {
    if (!SOURCE.test(f)) continue;
    const base = f.split('/').pop();
    const needle = /^index\.[cm]?[jt]sx?$/.test(base) ? f.split('/').slice(-2).join('/') : base;
    // A name several files share (mount-vs-tracker.ts) is this file's only from its own package, or with its path.
    const shared = (named.get(base) ?? 0) > 1;
    const pkg = packageOf(f);
    const local = pkg ? f.slice(pkg.length + 1) : f;
    const mine = (h) => !shared || (pkg && packageOf(h) === pkg) || read(h).includes(f) || (local !== f && read(h).includes(local));
    const by = grep(needle).filter((h) => h !== f && !gone.has(h) && h !== BASELINE && !NOT_A_READ.test(h) && mine(h));
    if (by.length) out.push({ file: f, by });
  }
  return out;
}

const TEST_ROOTS = new Set(['it', 'test', 'describe', 'suite']);
const JOURNEY_STEP = /\bJ-[a-z0-9-]+ #\d+/;

/** A call statement's test function: { kind: 'test'|'describe', title (null when not a plain string), dynamic }. */
function testCall(stmt) {
  if (stmt.type !== 'ExpressionStatement' || stmt.expression.type !== 'CallExpression') return null;
  const call = stmt.expression;
  let callee = call.callee;
  let dynamic = false;
  // it.each([...])('title', fn): the callee is itself a call.
  if (callee.type === 'CallExpression') {
    dynamic = true;
    callee = callee.callee;
  }
  while (callee.type === 'MemberExpression') {
    if (callee.property?.name === 'each' || callee.property?.name === 'for') dynamic = true;
    callee = callee.object;
  }
  if (callee.type !== 'Identifier' || !TEST_ROOTS.has(callee.name)) return null;
  const a = call.arguments[0];
  const title =
    a?.type === 'Literal' && typeof a.value === 'string'
      ? a.value
      : a?.type === 'TemplateLiteral' && !a.expressions.length
        ? a.quasis[0].value.cooked
        : null;
  const fn = call.arguments.find((x) => x.type === 'ArrowFunctionExpression' || x.type === 'FunctionExpression');
  return { kind: callee.name === 'describe' || callee.name === 'suite' ? 'describe' : 'test', title, dynamic, fn };
}

/** The `<describe> > <case>` names of the cases whose describe path or own title names a journey step (`J-<id> #<n>`):
 *  under REVIEW.md's d76 entry a test titled for a journey step keeps every protection; the file's other cases are tests
 *  like any other (project-state#4594). */
export function journeyCases(file, src) {
  const out = [];
  const visit = (stmts, path) => {
    for (const st of stmts) {
      const t = testCall(st);
      if (!t || t.title === null) continue;
      if (t.kind === 'describe') {
        if (t.fn?.body?.type === 'BlockStatement') visit(t.fn.body.body, [...path, t.title]);
        continue;
      }
      const name = [...path, t.title].join(' > ');
      if (JOURNEY_STEP.test(name)) out.push(name);
    }
  };
  visit(parse(file, src).body, []);
  return out;
}

/**
 * `src` cut down to the cases `keep` names (the 90-day list's `cases`: `<describe> > <case>`, or a case's own title):
 * every other plain-titled case goes, and a describe left with no case goes with it. A case whose title is built at run
 * time (`.each`, a template), a describe of that kind, and a case titled for a journey step always stay. Returns
 * { src, removed, kept }; `src` is null when no case `keep` names is found, so the file is left whole.
 */
export function cutCases(file, src, keep) {
  const want = new Set(keep);
  const program = parse(file, src);
  const edits = [];
  let removed = 0;
  let kept = 0;
  let matched = 0;
  // A statement's span from its line's start, so a removed case leaves no indentation behind.
  const whole = (st) => {
    const sp = span(src, st, program.comments);
    let start = sp.start;
    while (start > 0 && (src[start - 1] === ' ' || src[start - 1] === '\t')) start--;
    return { start: start === 0 || src[start - 1] === '\n' ? start : sp.start, end: sp.end, text: '' };
  };
  const visit = (stmts, path) => {
    let tests = 0;
    let left = 0;
    for (const st of stmts) {
      const t = testCall(st);
      if (!t) continue;
      if (t.kind === 'describe') {
        if (t.title === null || t.dynamic || !t.fn || t.fn.body.type !== 'BlockStatement') {
          tests++;
          left++;
          kept++;
          continue;
        }
        const before = edits.length;
        const inner = visit(t.fn.body.body, [...path, t.title]);
        tests += inner.tests;
        if (inner.tests && !inner.left) {
          edits.length = before;
          edits.push(whole(st));
        } else left += inner.left;
        continue;
      }
      tests++;
      const name = [...path, t.title].join(' > ');
      const wanted =
        t.title !== null &&
        (want.has(name) ||
          want.has(t.title) ||
          (t.dynamic &&
            [...want].some((w) => titleMatches([...path, t.title].join(' > '), w) || titleMatches(t.title, w.split(' > ').pop()))));
      const stays = t.title === null || t.dynamic || JOURNEY_STEP.test(name) || wanted;
      if (wanted) matched++;
      if (stays) {
        left++;
        kept++;
      } else {
        removed++;
        edits.push(whole(st));
      }
    }
    return { tests, left };
  };
  visit(program.body, []);
  if (!matched || !kept) return { src: null, removed: 0, kept };
  let out = apply(src, edits);
  // Helpers and imports only the cut cases used go too.
  const names = parse(file, out).body.flatMap((s) => (s.type.startsWith('Export') ? [] : declared(s)));
  out = prune(file, prune(file, out, names), []);
  return { src: out, removed, kept };
}

// Files whose mention of a path is history, a fixture or a list about tests, never a read: a test listed there may go.
// The source-text verdicts are the record of a finished purge (`garden/no-source-text-test` is an error, so no site is
// left for classify.mjs to check a guard of); the clock-readers list loses the deleted files (`dropClockReaders`); the
// tracker's features.mjs is data no code reads (its renderer was removed), and loses them from `requires` (`dropRequires`);
// boundary-allow.json only warns on a stale entry (boundary-scan.mjs), and loses a deleted file's entries; this tool and
// its test name paths as examples.
const NOT_A_READ =
  /^tooling\/ci\/(dead-code-baseline|test-file-seconds|test-catches)\.json$|^tooling\/ci\/fixtures\/|^tooling\/lint\/source-text\/verdicts\/[^/]+\.json$|^apps\/customer\/scripts\/clock-readers\.json$|^tooling\/tracker\/features\.mjs$|^tooling\/ci\/boundary-allow\.json$|^tooling\/ci\/test-snap(?:\.test)?\.mjs$|\.md$/;

const CLOCK_READERS = 'apps/customer/scripts/clock-readers.json';
const FEATURES_FILE = 'tooling/tracker/features.mjs';
const ALLOW_FILE = 'tooling/ci/boundary-allow.json';
/** boundary-allow.json's text without the entries for deleted files, or the same text. */
export function dropAllows(text, removed) {
  const gone = new Set(removed);
  const doc = JSON.parse(text);
  const allow = doc.allow.filter((e) => !gone.has(e.file));
  return allow.length === doc.allow.length ? text : `${JSON.stringify({ ...doc, allow }, null, 2)}\n`;
}
/** features.mjs without the `requires` lines naming a deleted file (each such line is one quoted path and a comma). */
export function dropRequires(text, removed) {
  const gone = new Set(removed);
  return text
    .split('\n')
    .filter((l) => {
      const m = /^\s*'([^']+)',?$/.exec(l);
      return !(m && gone.has(m[1]));
    })
    .join('\n');
}
/** clock-readers.json's text without the deleted test files (it lists them from the package root), or the same text. */
export function dropClockReaders(text, gone) {
  const leaving = new Set(gone.filter((f) => f.startsWith('apps/customer/')).map((f) => f.slice('apps/customer/'.length)));
  const list = JSON.parse(text);
  const files = list.files.filter((f) => !leaving.has(f));
  return files.length === list.files.length ? text : `${JSON.stringify({ ...list, files }, null, 2)}\n`;
}
const PATH_CH = /[\w.@/-]/;

/** The paths `text` (the file `from`) names that end in a test file name, read as the file names them: from the repo root,
 *  from `from`'s folder, from its package or its package's src. */
export function namedTestPaths(from, text) {
  const out = new Set();
  const parts = from.split('/');
  const pkg = ['services', 'packages', 'apps'].includes(parts[0]) ? parts.slice(0, 2).join('/') : '';
  for (const mark of ['.test.', '.spec.']) {
    for (let i = text.indexOf(mark); i >= 0; i = text.indexOf(mark, i + 1)) {
      let a = i;
      while (a > 0 && PATH_CH.test(text[a - 1])) a--;
      let b = i + mark.length;
      while (b < text.length && /\w/.test(text[b])) b++;
      const tok = text.slice(a, b);
      for (const c of [tok, posix.join(posix.dirname(from), tok), pkg && posix.join(pkg, tok), pkg && posix.join(pkg, 'src', tok)])
        if (c) out.add(posix.normalize(c));
    }
  }
  return out;
}

const DYNAMIC = /\b(?:import|mock|doMock|importActual|importOriginal)\s*(?:<[^>]*>)?\(\s*['"](\.{1,2}\/[^'"]+)['"]/g;

/** The `names` of `file` a referrer reads through a mock or a dynamic import of it (customer's
 *  `vi.mock('./partner-settings', async (original) => ... real.mergePartnerSettings ...)`): knip sees no import, so the
 *  name looks unused, yet un-exporting it breaks the referrer. */
export function dynamicReads(file, names, referrers, read, isFile) {
  const out = new Set();
  for (const r of referrers) {
    const text = read(r);
    if (![...text.matchAll(DYNAMIC)].some((m) => resolveSpecifier(r, m[1], isFile) === file)) continue;
    for (const n of names) if (new RegExp(`\\b${n}\\b`).test(text)) out.add(n);
  }
  return [...out];
}

const packageOf = (f) => {
  const parts = f.split('/');
  return ['services', 'packages', 'apps'].includes(parts[0]) ? parts.slice(0, 2).join('/') : parts[0];
};

/** Whether `text` loads `file` from its package's build (`path.join(REPO, 'services', 'svc-mining-pool', 'dist', 'pow.js')`,
 *  local-test-stack.mjs): knip never sees that read, so the names it uses look unused. */
export function readsBuildOf(file, text) {
  const m = /^((?:services|packages|apps)\/([^/]+))\/src\/(.+)\.[cm]?[jt]sx?$/.exec(file);
  if (!m || !text.includes(m[2])) return false;
  const rest = m[3]
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .split('/')
    .join(`['"]?\\s*[,/]\\s*['"]?`);
  return new RegExp(`dist['"]?\\s*[,/]\\s*['"]?${rest}\\.js`).test(text);
}

/** The packages `tests` leaves with no test file at all (packages/money-math): vitest finds none and exits 1, so their
 *  `vitest run` takes --passWithNoTests, as svc-execution's does. */
export function emptied(tests, tracked) {
  const leaving = new Set(tests);
  const pkgs = new Set(tests.map(packageOf));
  for (const f of tracked)
    if (pkgs.has(packageOf(f)) && !leaving.has(f) && /\.(test|spec)\.[cm]?[jt]sx?$/.test(f)) pkgs.delete(packageOf(f));
  return [...pkgs].filter((p) => p.includes('/')).sort();
}

// A purge's own commit (this tool's, cut90's, Theo's rule) is no evidence of a bug.
const PURGE = /delete \d+ tests|test files? that caught no bug|90-day rule|Theo's rule|test purge/i;
const FIX = /^(fix|revert)\b|\bregress|\bbug\b/i;

/**
 * Why a test test-catches.json does not list still shows its bug happened in the window (REVIEW.md, the 2026-12-08 entry:
 * the list is a lower bound): it names a CI run from the window (`runMin`, the oldest run the list cites), says it went red
 * or is a regression test, or a commit of the window touching it reads as a fix. Null when nothing does.
 */
export function bugEvidence(text, subjects, runMin) {
  const run = [...text.matchAll(/\b\d{11}\b/g)].map(Number).find((n) => n >= runMin);
  if (run) return `names run ${run}`;
  const red = /\bRED before\b|\bwent red\b|\bregression (?:test|case)\b/i.exec(text);
  if (red) return `reads "${red[0]}"`;
  const fix = subjects.find((s) => !PURGE.test(s) && FIX.test(s));
  return fix ? `touched by "${fix.slice(0, 90)}"` : null;
}

/** The tests of `candidates` citing in a title a bug number (`(#4724)`) that a test kept for its bug names: the same bug's
 *  other cases (svc-identity's approval router beside its operator gate). */
export function sameBug(keptTexts, candidates, read) {
  const bugs = new Set(keptTexts.flatMap((t) => [...t.matchAll(/#(\d{3,6})\b/g)].map((m) => m[1])));
  return candidates.filter((f) => [...read(f).matchAll(/\(#(\d{3,6})\b/g)].some((m) => bugs.has(m[1])));
}

/** Each file's commit subjects since `since`, from one git log. */
export function subjectsSince(log) {
  const by = new Map();
  for (const block of log.split('\0').slice(1)) {
    const [subject, ...files] = block.split('\n').filter(Boolean);
    for (const f of files) {
      if (!by.has(f)) by.set(f, []);
      by.get(f).push(subject);
    }
  }
  return by;
}

/** `by` (subjectsSince) with each file's commits under its former names added: `renames` is `[old, new]` pairs, oldest
 *  first. A fix commit that touched a test before it moved (customer's screens/ to features/) is still its evidence. */
export function carrySubjects(by, renames) {
  const out = new Map(by);
  for (const [from, to] of renames) if (out.has(from)) out.set(to, [...(out.get(to) ?? []), ...out.get(from)]);
  return out;
}

/** The test files of `listed` a test kept for its bug (`shown`) or by a name (`named`) names or imports, not kept yet. */
export function keptByKept(listed, named, shown, read = (f) => readFileSync(f, 'utf8'), isFile = existsSync) {
  const kept = [...named, ...shown.keys()];
  const keptSet = new Set(kept);
  return namedTests(
    listed.filter((f) => !keptSet.has(f)),
    kept,
    read,
    isFile,
  );
}

/** The test files of `tests` another kept file names by path (svc-notify's ALERTS_DONE_BAR_TEST_FILES, the tracker's
 *  evidence, a source-text verdict's guard) or imports: deleting one turns that file red. `files`: the tracked files. */
export function namedTests(tests, files, read, isFile = existsSync) {
  const leaving = new Set(tests);
  const out = new Set();
  for (const f of files) {
    if (leaving.has(f) || NOT_A_READ.test(f)) continue;
    const text = read(f);
    for (const p of namedTestPaths(f, text)) if (leaving.has(p)) out.add(p);
    // A bare quoted name joined to a folder (`join(here, 'fabric', 'latency.test.ts')`, venue-adapter's done bar): any test
    // of that name in the same package.
    const pkg = packageOf(f);
    for (const m of text.matchAll(/['"`]([\w.@-]+\.(?:test|spec)\.[cm]?[jt]sx?)['"`]/g))
      for (const t of tests) if (packageOf(t) === pkg && t.endsWith(`/${m[1]}`)) out.add(t);
    // A kept file importing a test file (`from '../../../data/money-paths.test'`, customer's desk test) needs it too.
    if (SOURCE.test(f))
      for (const m of text.matchAll(SPECIFIER))
        if (leaving.has(resolveSpecifier(f, m[1], isFile) ?? '')) out.add(resolveSpecifier(f, m[1], isFile));
  }
  return [...out].sort();
}

/**
 * The test files of `tests` that reach any of `targets`, directly or through files of `between` (code leaving with this
 * cut): keeping those tests keeps the targets reached. `read` gives a file's text as it was before the cut.
 */
export function reachers(tests, targets, between, read, isFile) {
  const reached = new Set(targets);
  const pool = [...between].filter((f) => !reached.has(f));
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of pool) {
      if (reached.has(f)) continue;
      for (const m of read(f).matchAll(SPECIFIER))
        if (reached.has(resolveSpecifier(f, m[1], isFile) ?? '')) {
          reached.add(f);
          grew = true;
          break;
        }
    }
  }
  const byImport = tests.filter((t) => [...read(t).matchAll(SPECIFIER)].some((m) => reached.has(resolveSpecifier(t, m[1], isFile) ?? '')));
  // A target no import reaches was reached by path (`new URL('../../../public/push-sw.js', import.meta.url)`): the tests
  // naming its file name.
  const unreached = targets.filter(
    (t) => !byImport.some((b) => [...read(b).matchAll(SPECIFIER)].some((m) => resolveSpecifier(b, m[1], isFile) === t)),
  );
  const byName = unreached.length
    ? tests.filter((t) => !byImport.includes(t) && unreached.some((u) => read(t).includes(u.split('/').pop())))
    : [];
  return [...byImport, ...byName];
}

/** The files to keep reached for `kept`: each one, and each file of `leaving` it imports (svc-pay's dump-openapi.ts,
 *  run by path and dead to knip, imports merchant-webhooks.ts, which only the cut's tests reached). */
export function keptTargets(kept, leaving, read, isFile) {
  const out = new Set(kept);
  for (const k of kept) {
    const text = read(k);
    if (!text) continue;
    for (const m of text.matchAll(SPECIFIER)) {
      const r = resolveSpecifier(k, m[1], isFile);
      if (r && leaving.has(r)) out.add(r);
    }
  }
  return [...out];
}

/** The baseline's rows, read from disk as they are now. */
function baselineNow(root) {
  return JSON.parse(readFileSync(join(root, BASELINE), 'utf8'));
}

/** The files knip finds dead, beyond the baseline, once `cut` is deleted: the files are removed from disk for the one
 *  knip run and put back from git, so the tree ends as it began. */
export function deadAfter(root, cut, baseline, knip = runKnip) {
  for (const f of cut) rmSync(join(root, f), { force: true });
  try {
    return new Set(compare(findingsOf(knip(root)), baseline).added.filter((f) => !f.includes('#')));
  } finally {
    for (let i = 0; i < cut.length; i += 200) git(['checkout', '--', ...cut.slice(i, i + 200)]);
  }
}

let trackedCache = null;
const trackedNow = () => (trackedCache ??= new Set(git(['ls-files']).stdout.split('\n')));

const git = (args) => spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });

function main() {
  const at = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
  const list = readFileSync(at('--list'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const rounds = Number(at('--rounds', 8));
  const root = process.cwd();
  // A KEEPERS module's own test is its runner: without it knip finds the keeper dead and dead-code.mjs refuses.
  const keeperTests = new Set(KEEPERS.map((k) => k.replace(/\.ts$/, '.test.ts')));
  // --cases: the list's files are kept files cut down to the cases test-catches.json names; none is deleted.
  const journeyMode = process.argv.includes('--journey-cases');
  const casesMode = process.argv.includes('--cases') || journeyMode || process.argv.includes('--cases-from');
  const listed = casesMode ? [] : list.filter((f) => snappable(f) && existsSync(f) && !keeperTests.has(f));
  const naming = git(['grep', '-l', '-I', '-e', '.test', '-e', '.spec']).stdout.split('\n').filter(Boolean);
  // A test whose bug the list missed but its text or history shows in the window stays.
  const catches = JSON.parse(readFileSync(join(root, 'tooling/ci/test-catches.json'), 'utf8'));
  const runMin = Math.min(...Object.values(catches.catches).flatMap((v) => [...String(v).matchAll(/run (\d+)/g)].map((m) => Number(m[1]))));
  const renames = renamesOf(
    git([
      '-c',
      'core.quotePath=false',
      'log',
      '--reverse',
      '-M',
      '--diff-filter=R',
      '--name-status',
      '--format=',
      `--since=${catches.since}`,
    ]).stdout,
  );
  const subjects = carrySubjects(
    subjectsSince(git(['-c', 'core.quotePath=false', 'log', `--since=${catches.since}`, '--format=%x00%s', '--name-only']).stdout),
    renames,
  );
  // The list names a case's file as it was at its catch: a file renamed since is read under its name now.
  // --cases-from <json>: case names from another reading (the bug-evidence cases of files held for their bug).
  const caseNames = at('--cases-from') ? JSON.parse(readFileSync(at('--cases-from'), 'utf8')) : forward(catches.cases ?? {}, renames);
  const keepFor = (namers, quiet) => {
    const named = new Set(namedTests(listed, namers, (f) => readFileSync(f, 'utf8')));
    if (!quiet && named.size) console.log(`named by path in a kept file, kept: ${named.size} test file(s)`);
    const shown = new Map();
    for (const f of listed) {
      if (named.has(f)) continue;
      const why = bugEvidence(readFileSync(f, 'utf8'), subjects.get(f) ?? [], runMin);
      if (why) shown.set(f, why);
    }
    const red = [...shown].filter(([, w]) => w.startsWith('reads')).map(([f]) => readFileSync(f, 'utf8'));
    const rest = listed.filter((f) => !named.has(f) && !shown.has(f));
    for (const f of sameBug(red, rest, (x) => readFileSync(x, 'utf8'))) shown.set(f, 'cites the bug a kept regression test names');
    if (!quiet && shown.size) console.log(`bug evidence in the window, kept: ${shown.size} test file(s)`);
    // A test kept for its bug keeps what it names or imports, and so on: namedTests read only files outside the cut.
    for (let more = keptByKept(listed, named, shown); more.length; more = keptByKept(listed, named, shown))
      for (const f of more) named.add(f);
    return { named, shown };
  };
  // A file that names a test holds it only if it outlives the cut. A done bar only its own freed tests reach (svc-ws's
  // gateway-mount-vs-tracker.ts, with its existsSync list of tests) names them and is kept alive by them: a circle. So
  // every source file naming a test starts as going with the cut; knip, asked with the cut made on disk and put back,
  // names the ones that outlive it, and those hold their tests again, until no more come back. When that does not
  // settle, every namer holds, as before.
  let deadNamers = new Set(
    process.argv.includes('--namers-live') ? [] : naming.filter((f) => SOURCE.test(f) && !/\.(?:test|spec)\.|\/__tests__\//.test(f)),
  );
  for (let pass = 1; deadNamers.size; pass++) {
    if (pass > 8) {
      console.log('the namers did not settle in 8 passes: every namer holds its tests');
      deadNamers = new Set();
      break;
    }
    const { named, shown } = keepFor(
      naming.filter((f) => !deadNamers.has(f)),
      true,
    );
    const dead = deadAfter(
      root,
      listed.filter((f) => !named.has(f) && !shown.has(f)),
      baselineNow(root),
    );
    const next = new Set([...deadNamers].filter((f) => dead.has(f)));
    console.log(`pass ${pass}: ${next.size} of ${deadNamers.size} file(s) naming tests go with the cut`);
    if (next.size === deadNamers.size) break;
    deadNamers = next;
  }
  const { named, shown } = keepFor(naming.filter((f) => !deadNamers.has(f)));
  if (at('--evidence-out')) writeFileSync(at('--evidence-out'), [...shown].map(([f, w]) => `${f}\t${w}\n`).join(''));
  const gone = listed.filter((f) => !named.has(f) && !shown.has(f));
  for (let i = 0; i < gone.length; i += 200) git(['rm', '-q', '--', ...gone.slice(i, i + 200)]);
  console.log(`deleted ${gone.length} test file(s)`);
  const touched = new Set();
  if (existsSync(CLOCK_READERS)) {
    const text = readFileSync(CLOCK_READERS, 'utf8');
    const out = dropClockReaders(text, gone);
    if (out !== text) {
      writeFileSync(CLOCK_READERS, out);
      touched.add(CLOCK_READERS);
    }
  }
  if (casesMode) {
    let cases = 0;
    for (const f of list) {
      let names = caseNames[f];
      // --journey-cases: an uncaught file held whole only for a journey step keeps its step cases, and a file whose bug
      // shows in the window stays whole.
      if (journeyMode) {
        if (catches.catches[f] || !existsSync(f) || f.startsWith('tooling/')) continue;
        const text = readFileSync(f, 'utf8');
        if (text.includes('\0') || bugEvidence(text, subjects.get(f) ?? [], runMin)) continue;
        names = journeyCases(f, text);
        if (!names.length) continue;
      }
      // tooling/'s node:test files hold the merge checks' planted-fault proofs, and the scorer does not read them.
      if (!names || !existsSync(f) || JOURNEY.test(f) || f.startsWith('tooling/')) continue;
      const before = readFileSync(f, 'utf8');
      if (before.includes('\0')) continue;
      const { src, removed } = cutCases(f, before, names);
      // Check 8 reads the same: every listed case must still stand, else the file stays whole.
      if (!src || !removed || !casesKept(names, src, before, f)) continue;
      writeFileSync(f, src);
      git(['add', '--', f]);
      touched.add(f);
      cases += removed;
    }
    console.log(`cut ${cases} case(s) from ${touched.size} listed file(s), keeping the cases their catches name`);
  }
  for (const pkg of emptied(gone, trackedNow())) {
    const file = join(pkg, 'package.json');
    const text = readFileSync(file, 'utf8');
    const out = text.replace(/"test": "vitest run"/, '"test": "vitest run --passWithNoTests"');
    if (out === text) continue;
    writeFileSync(file, out);
    touched.add(file);
    console.log(`${pkg} keeps no test: its test script passes with none`);
  }
  const removed = [];
  const baseline = JSON.parse(readFileSync(join(root, BASELINE), 'utf8'));
  const held = new Set();
  for (let r = 1; r <= rounds; r++) {
    const found = findingsOf(runKnip(root));
    const { added } = compare(found, baseline);
    if (!added.length) break;
    const exportsBy = new Map();
    for (const f of added.filter((x) => x.includes('#'))) {
      const [file, name] = f.split('#');
      if (held.has(file)) continue;
      if (!exportsBy.has(file)) exportsBy.set(file, []);
      exportsBy.get(file).push(name);
    }
    let edited = 0;
    const editedNow = [];
    const binary = [];
    // A file a kept script loads from its package's build keeps its names: the tests reaching it stay (below).
    const buildRead = [];
    for (const file of exportsBy.keys()) {
      const name = file.split('/')[1];
      const by = git(['grep', '-l', '-F', '--', name])
        .stdout.split('\n')
        .filter((f) => f && !f.startsWith(`${file.split('/').slice(0, 2).join('/')}/`) && !gone.includes(f) && existsSync(f))
        .filter((f) => readsBuildOf(file, readFileSync(f, 'utf8')));
      if (by.length) buildRead.push({ file, by });
      // A name a kept file reads through a mock or a dynamic import of this one: the same, the tests reaching it stay.
      const tracked0 = trackedNow();
      const stem = file
        .split('/')
        .pop()
        .replace(/\.[cm]?[jt]sx?$/, '');
      const referrers = git(['grep', '-l', '-F', '--', stem])
        .stdout.split('\n')
        .filter((f) => SOURCE.test(f) && f !== file && !gone.includes(f) && existsSync(f));
      const read = (f) => readFileSync(f, 'utf8');
      const dyn = referrers.filter((r) => dynamicReads(file, exportsBy.get(file), [r], read, (p) => tracked0.has(p)).length);
      if (dyn.length && !by.length) buildRead.push({ file, by: dyn });
    }
    for (const [file, names] of exportsBy) {
      if (!existsSync(file) || !/\.[cm]?[jt]sx?$/.test(file) || buildRead.some((b) => b.file === file)) continue;
      const before = readFileSync(file, 'utf8');
      if (before.includes('\0')) {
        binary.push(file); // git shows no text diff of it, so no reviewer could read the edit
        continue;
      }
      const { src } = unexport(file, before, names);
      const after = prune(file, src, names);
      if (after !== before) {
        writeFileSync(file, after);
        touched.add(file);
        editedNow.push(file);
        edited++;
      }
      // Files re-exporting a name taken away here (svc-trade's algo/index.ts): the name leaves their lists too.
      const tracked = trackedNow();
      const base = file
        .split('/')
        .pop()
        .replace(/\.[cm]?[jt]sx?$/, '');
      for (const r of git(['grep', '-l', '-F', '--', `/${base}`])
        .stdout.split('\n')
        .filter((f) => SOURCE.test(f) && f !== file && existsSync(f))) {
        const text = readFileSync(r, 'utf8');
        const out = dropReexports(r, text, file, names, (p) => tracked.has(p));
        if (out !== text) {
          writeFileSync(r, out);
          touched.add(r);
          editedNow.push(r);
        }
      }
    }
    const deletable = (f) => !f.includes('#') && !JOURNEY.test(f) && !KEEPERS.includes(f) && !held.has(f);
    // A file knip already lists as dead (the baseline) that imports or re-exports one deleted here would no longer
    // compile: it goes too, and so on (mpc/index.ts re-exported the custody.ts the cut left dead).
    let files = withDeadReferrers(
      added.filter(deletable),
      new Set(found.filter(deletable)),
      git(['ls-files']).stdout.split('\n'),
      undefined,
      undefined,
      editedNow,
    );
    const leaving = new Set([...gone, ...removed, ...files]);
    const grep = (needle) => git(['grep', '-l', '-F', '--', needle]).stdout.split('\n').filter(Boolean);
    const kept = [
      ...cited(files, grep, leaving, trackedNow(), (h) => (existsSync(h) ? readFileSync(h, 'utf8') : '')),
      ...binary.map((file) => ({ file, by: ['(a file git reads as binary: never edited)'] })),
      ...buildRead,
    ];
    if (kept.length) {
      // A file another file reads by path stays reached: the tests that reached it stay, and the cut starts again
      // without them (an edit made already could have taken away what they import).
      const tracked = new Set(git(['ls-tree', '-r', '--name-only', 'HEAD']).stdout.split('\n'));
      const before = (f) => git(['show', `HEAD:${f}`]).stdout;
      // A kept file the cut would have deleted (a dead script another runs by path) keeps what it imports from the cut.
      const targets = keptTargets(
        kept.map((k) => k.file),
        new Set([...leaving, ...touched]),
        before,
        (p) => tracked.has(p),
      );
      const keep = reachers(gone, targets, [...files, ...removed, ...touched], before, (p) => tracked.has(p));
      for (const k of kept) console.log(`cited by path, kept: ${k.file} (named in ${k.by.slice(0, 2).join(', ')})`);
      const out = at('--keep-out');
      if (out) writeFileSync(out, keep.map((t) => `${t}\n`).join(''));
      console.log(`restart without ${keep.length} test file(s) that reach them${out ? ` (listed in ${out})` : ''}`);
      // --cases deletes no test file: what a cut case alone reached and a path still reads stays, with what it imports.
      // So does a file no test of the cut reaches (a residue an earlier cut held): it is held, not left for a person.
      if (casesMode || !keep.length) {
        for (const t of targets) held.add(t);
        console.log(`--cases: ${held.size} file(s) held, the cut goes on`);
        files = files.filter((f) => !held.has(f));
      } else {
        if (!keep.length) {
          console.log('no test of this cut reaches them: left for a person');
          process.exitCode = 1;
          return;
        }
        process.exitCode = 3;
        return;
      }
    }
    for (const f of files) {
      rmSync(f);
      removed.push(f);
    }
    console.log(`round ${r}: ${added.length} new finding(s); deleted ${files.length} file(s), edited ${edited}`);
    if (!files.length && !edited) break;
  }
  // Imports a pruned file still names but no longer reads, in every file it touched.
  for (const f of touched) if (existsSync(f) && SOURCE.test(f)) writeFileSync(f, prune(f, readFileSync(f, 'utf8'), []));
  const fmt = [...touched].filter((f) => existsSync(f));
  if (fmt.length)
    spawnSync(join(root, 'node_modules', '.bin', 'prettier'), ['--write', '--log-level', 'warn', ...fmt], { stdio: 'inherit' });
  // dead-code.mjs drops the baseline rows the deletion cleared, and fails on any finding still new: left for a person.
  const dc = spawnSync(process.execPath, ['tooling/ci/dead-code.mjs', '--write'], { stdio: 'inherit' });
  // A package whose tests no longer read another package's files: turbo's cache keys follow (cross-package-reads gate).
  spawnSync(process.execPath, ['tooling/ci/cross-package-reads.mjs', '--write-turbo'], { stdio: 'inherit' });
  spawnSync(join(root, 'node_modules', '.bin', 'prettier'), ['--write', '--log-level', 'warn', 'turbo.json'], { stdio: 'inherit' });
  touched.add('turbo.json');
  // Only what it changed is staged: a copy of this tool beside the change stays out of it.
  // The boundary allowlist loses the deleted files' entries.
  if (existsSync(ALLOW_FILE)) {
    const text = readFileSync(ALLOW_FILE, 'utf8');
    const out = dropAllows(text, [...gone, ...removed]);
    if (out !== text) {
      writeFileSync(ALLOW_FILE, out);
      spawnSync(join(root, 'node_modules', '.bin', 'prettier'), ['--write', '--log-level', 'warn', ALLOW_FILE], { stdio: 'inherit' });
      touched.add(ALLOW_FILE);
    }
  }
  // The tracker's data loses the deleted files from its `requires` lists.
  if (existsSync(FEATURES_FILE)) {
    const text = readFileSync(FEATURES_FILE, 'utf8');
    const out = dropRequires(text, [...gone, ...removed]);
    if (out !== text) {
      writeFileSync(FEATURES_FILE, out);
      touched.add(FEATURES_FILE);
    }
  }
  const staged = [...removed, ...touched, BASELINE];
  for (let i = 0; i < staged.length; i += 200) git(['add', '-A', '--', ...staged.slice(i, i + 200)]);
  if (dc.status !== 0) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
