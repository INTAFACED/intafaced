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
 * The baseline's rows the deletion cleared are dropped (dead-code.mjs --write). The files it touched are formatted.
 *
 *   node tooling/ci/test-snap.mjs --list <file of paths> [--rounds 8]   delete them and clear the dead code
 *
 * Its test, tooling/ci/test-snap.test.mjs, plants each edit's cases.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSync } from 'oxc-parser';
import { BASELINE, KEEPERS, compare, findingsOf, runKnip } from './dead-code.mjs';

// A journey file keeps every protection: never deleted here, even when knip finds nothing starting it.
const JOURNEY = /\.pw\.mjs$|(^|\/)tests\/real-app\//;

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
  const gone = list.filter((f) => existsSync(f) && !keeperTests.has(f));
  for (let i = 0; i < gone.length; i += 200) git(['rm', '-q', '--', ...gone.slice(i, i + 200)]);
  console.log(`deleted ${gone.length} test file(s)`);
  const touched = new Set();
  const removed = [];
  const baseline = JSON.parse(readFileSync(join(root, BASELINE), 'utf8'));
  for (let r = 1; r <= rounds; r++) {
    const { added } = compare(findingsOf(runKnip(root)), baseline);
    if (!added.length) break;
    const files = added.filter((f) => !f.includes('#') && !JOURNEY.test(f) && !KEEPERS.includes(f));
    const exportsBy = new Map();
    for (const f of added.filter((x) => x.includes('#'))) {
      const [file, name] = f.split('#');
      if (!exportsBy.has(file)) exportsBy.set(file, []);
      exportsBy.get(file).push(name);
    }
    for (const f of files) {
      rmSync(f);
      removed.push(f);
    }
    let edited = 0;
    for (const [file, names] of exportsBy) {
      if (!existsSync(file) || !/\.[cm]?[jt]sx?$/.test(file)) continue;
      const before = readFileSync(file, 'utf8');
      const { src } = unexport(file, before, names);
      const after = prune(file, src, names);
      if (after !== before) {
        writeFileSync(file, after);
        touched.add(file);
        edited++;
      }
    }
    console.log(`round ${r}: ${added.length} new finding(s); deleted ${files.length} file(s), edited ${edited}`);
    if (!files.length && !edited) break;
  }
  // Imports a pruned file still names but no longer reads, in every file it touched.
  for (const f of touched) if (existsSync(f)) writeFileSync(f, prune(f, readFileSync(f, 'utf8'), []));
  const fmt = [...touched].filter((f) => existsSync(f));
  if (fmt.length)
    spawnSync(join(root, 'node_modules', '.bin', 'prettier'), ['--write', '--log-level', 'warn', ...fmt], { stdio: 'inherit' });
  // dead-code.mjs drops the baseline rows the deletion cleared, and fails on any finding still new: left for a person.
  const dc = spawnSync(process.execPath, ['tooling/ci/dead-code.mjs', '--write'], { stdio: 'inherit' });
  // Only what it changed is staged: a copy of this tool beside the change stays out of it.
  const staged = [...removed, ...touched, BASELINE];
  for (let i = 0; i < staged.length; i += 200) git(['add', '-A', '--', ...staged.slice(i, i + 200)]);
  if (dc.status !== 0) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
