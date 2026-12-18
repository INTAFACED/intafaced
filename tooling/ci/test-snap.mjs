#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSync } from 'oxc-parser';
import { BASELINE, KEEPERS, compare, findingsOf, runKnip } from './dead-code.mjs';
import { casesKept, titleMatches } from './test-diff-guard.mjs';
import { isFixSubject, renamesOf } from './test-catches.mjs';

const JOURNEY = /\.pw\.mjs$|(^|\/)tests\/real-app\//;
export const snappable = (f) => !f.startsWith('tooling/') && !JOURNEY.test(f);

function parse(file, src) {
  const r = parseSync(file, src, { sourceType: 'module' });
  if (r.errors.length) throw new Error(`${file}: does not parse: ${r.errors[0].message}`);
  r.program.comments = r.comments;
  return r.program;
}

function references(program) {
  const refs = new Map();
  const add = (n) => refs.set(n.name, (refs.get(n.name) ?? 0) + 1);
  const skipped = new WeakSet();
  const skip = { add: (n) => n && typeof n === 'object' && skipped.add(n), has: (n) => skipped.has(n) };
  const walk = (node, parent) => {
    if (!node || typeof node.type !== 'string') return;
    if ((node.type === 'Identifier' || node.type === 'JSXIdentifier') && !skip.has(node)) add(node);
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

function declared(s) {
  if (TOP_DECL.has(s.type) && s.id?.type === 'Identifier') return [s.id.name];
  if (s.type === 'VariableDeclaration')
    return s.declarations.every((d) => d.id.type === 'Identifier') ? s.declarations.map((d) => d.id.name) : [];
  return [];
}

function apply(src, edits) {
  let out = src;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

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
      if (hit.length !== own.length) continue;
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
      } else continue;
    }
    if (!edits.length) break;
    cur = apply(cur, edits);
    pending = next;
  }
  return cur;
}

const SOURCE = /\.[cm]?[jt]sx?$/;
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\b(?:importActual|importMock|mock|doMock|unmock)\s*(?:<[^>]*>)?\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

export function resolveSpecifier(from, spec, exists) {
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  const stem = base.replace(/\.[cm]?jsx?$/, '');
  for (const c of [base, `${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.js`, `${stem}.mjs`, `${base}/index.ts`, `${base}/index.tsx`])
    if (exists(c)) return c;
  return null;
}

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
const JOURNEY_NAMED = /\bJ-[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d+\b/;
const CITES_ISSUE = /(?:#|\bissue\s+)\d{4,}\b/i;
const TITLE = /\b(?:describe|suite|it|test)(?:\.\w+)*\(\s*(['"`])((?:(?!\1)[^\n])*)\1/g;

export function namesInTitles(src) {
  return [...src.matchAll(TITLE)].some((m) => JOURNEY_NAMED.test(m[2]) || CITES_ISSUE.test(m[2]));
}
const SAYS_RED = /\bRED before\b|\bwent red\b|\bregression (?:test|case)\b|\b\d{11}\b/i;

function testCall(stmt) {
  if (stmt.type !== 'ExpressionStatement' || stmt.expression.type !== 'CallExpression') return null;
  const call = stmt.expression;
  let callee = call.callee;
  let dynamic = false;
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

export function cutCases(file, src, keep, free = false) {
  const want = new Set(keep);
  const program = parse(file, src);
  const edits = [];
  let removed = 0;
  let kept = 0;
  let matched = 0;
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
      const stays =
        t.title === null ||
        (t.dynamic && !free) ||
        JOURNEY_NAMED.test(name) ||
        CITES_ISSUE.test(name) ||
        SAYS_RED.test(src.slice(st.start, st.end)) ||
        wanted;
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
  if ((!matched && !free) || !kept) return { src: null, removed: 0, kept };
  let out = apply(src, edits);
  const names = parse(file, out).body.flatMap((s) => (s.type.startsWith('Export') ? [] : declared(s)));
  out = prune(file, prune(file, out, names), []);
  return { src: out, removed, kept };
}

const NOT_A_READ =
  /^tooling\/ci\/(dead-code-baseline|test-file-seconds|test-catches)\.json$|^tooling\/ci\/fixtures\/|^tooling\/lint\/oxlint-plugin-garden\/legacy-[^/]+-allowlist\.json$|^apps\/customer\/scripts\/clock-readers\.json$|^tooling\/tracker\/features\.mjs$|^tooling\/ci\/boundary-allow\.json$|^tooling\/ci\/test-snap(?:\.test)?\.mjs$|\.md$/;

const CLOCK_READERS = 'apps/customer/scripts/clock-readers.json';
const FEATURES_FILE = 'tooling/tracker/features.mjs';
const ALLOW_FILE = 'tooling/ci/boundary-allow.json';
export function dropAllows(text, removed) {
  const gone = new Set(removed);
  const doc = JSON.parse(text);
  const allow = doc.allow.filter((e) => !gone.has(e.file));
  return allow.length === doc.allow.length ? text : `${JSON.stringify({ ...doc, allow }, null, 2)}\n`;
}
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
export function dropClockReaders(text, gone) {
  const leaving = new Set(gone.filter((f) => f.startsWith('apps/customer/')).map((f) => f.slice('apps/customer/'.length)));
  const list = JSON.parse(text);
  const files = list.files.filter((f) => !leaving.has(f));
  return files.length === list.files.length ? text : `${JSON.stringify({ ...list, files }, null, 2)}\n`;
}
const PATH_CH = /[\w.@/-]/;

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

export function requiredCheckInputs(added, read = (f) => readFileSync(f, 'utf8')) {
  const checks = new Map();
  const overrides = JSON.parse(read('.oxlintrc.json')).overrides ?? [];
  for (const finding of added) {
    const [file, name] = finding.split('#');
    if (/^packages\/[^/]+\/src\/procedure-registry\.ts$/.test(file)) {
      const manifest = packageOf(file) + '/package.json';
      if (JSON.parse(read(manifest)).scripts?.['procedures:write']?.includes('procedure-registry.mjs')) checks.set(file, manifest);
    }
    for (const override of overrides) {
      const rule = override.rules?.['garden/compose-only'];
      if (rule?.[0] === 'error' && override.files.includes(file) && rule[1]?.spreads?.some((key) => !name || key === name))
        checks.set(file, '.oxlintrc.json');
    }
  }
  return [...checks].map(([file, by]) => ({ file, by: [by] }));
}

export function readsBuildOf(file, text) {
  const m = /^((?:services|packages|apps)\/([^/]+))\/src\/(.+)\.[cm]?[jt]sx?$/.exec(file);
  if (!m || !text.includes(m[2])) return false;
  const rest = m[3]
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .split('/')
    .join(`['"]?\\s*[,/]\\s*['"]?`);
  return new RegExp(`dist['"]?\\s*[,/]\\s*['"]?${rest}\\.js`).test(text);
}

export function emptied(tests, tracked) {
  const leaving = new Set(tests);
  const pkgs = new Set(tests.map(packageOf));
  for (const f of tracked)
    if (pkgs.has(packageOf(f)) && !leaving.has(f) && /\.(test|spec)\.[cm]?[jt]sx?$/.test(f)) pkgs.delete(packageOf(f));
  return [...pkgs].filter((p) => p.includes('/')).sort();
}

export function bugEvidence(text, subjects, runMin) {
  const run = [...text.matchAll(/\b\d{11}\b/g)].map(Number).find((n) => n >= runMin);
  if (run) return `names run ${run}`;
  const red = /\bRED before\b|\bwent red\b|\bregression (?:test|case)\b/i.exec(text);
  if (red) return `reads "${red[0]}"`;
  const fix = subjects.find(isFixSubject);
  return fix ? `touched by "${fix.slice(0, 90)}"` : null;
}

export function sameBug(keptTexts, candidates, read) {
  const bugs = new Set(keptTexts.flatMap((t) => [...t.matchAll(/#(\d{3,6})\b/g)].map((m) => m[1])));
  return candidates.filter((f) => [...read(f).matchAll(/\(#(\d{3,6})\b/g)].some((m) => bugs.has(m[1])));
}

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

export function carrySubjects(by, renames) {
  const out = new Map(by);
  for (const [from, to] of renames) if (out.has(from)) out.set(to, [...(out.get(to) ?? []), ...out.get(from)]);
  return out;
}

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

export function namedTests(tests, files, read, isFile = existsSync) {
  const leaving = new Set(tests);
  const out = new Set();
  for (const f of files) {
    if (leaving.has(f) || NOT_A_READ.test(f)) continue;
    const text = read(f);
    for (const p of namedTestPaths(f, text)) if (leaving.has(p)) out.add(p);
    const pkg = packageOf(f);
    for (const m of text.matchAll(/['"`]([\w.@-]+\.(?:test|spec)\.[cm]?[jt]sx?)['"`]/g))
      for (const t of tests) if (packageOf(t) === pkg && t.endsWith(`/${m[1]}`)) out.add(t);
    if (SOURCE.test(f))
      for (const m of text.matchAll(SPECIFIER))
        if (leaving.has(resolveSpecifier(f, m[1], isFile) ?? '')) out.add(resolveSpecifier(f, m[1], isFile));
  }
  return [...out].sort();
}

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
  const unreached = targets.filter(
    (t) => !byImport.some((b) => [...read(b).matchAll(SPECIFIER)].some((m) => resolveSpecifier(b, m[1], isFile) === t)),
  );
  const byName = unreached.length
    ? tests.filter((t) => !byImport.includes(t) && unreached.some((u) => read(t).includes(u.split('/').pop())))
    : [];
  return [...byImport, ...byName];
}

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

function baselineNow(root) {
  return JSON.parse(readFileSync(join(root, BASELINE), 'utf8'));
}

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
  const keeperTests = new Set(KEEPERS.map((k) => k.replace(/\.ts$/, '.test.ts')));
  const casesMode = process.argv.includes('--cases');
  const listed = casesMode ? [] : list.filter((f) => snappable(f) && existsSync(f) && !keeperTests.has(f));
  const naming = git(['grep', '-l', '-I', '-e', '.test', '-e', '.spec']).stdout.split('\n').filter(Boolean);
  const catches = JSON.parse(readFileSync(join(root, 'tooling/ci/test-catches.json'), 'utf8'));
  const runMin = Math.min(...Object.values(catches.catches).flatMap((v) => [...String(v).matchAll(/run (\d+)/g)].map((m) => Number(m[1]))));
  const subjects = carrySubjects(
    subjectsSince(git(['-c', 'core.quotePath=false', 'log', `--since=${catches.since}`, '--format=%x00%s', '--name-only']).stdout),
    renamesOf(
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
    ),
  );
  const held = new Map();
  for (const f of listed) {
    const before = readFileSync(f, 'utf8');
    if (before.includes('\0') || !(JOURNEY_NAMED.test(before) || CITES_ISSUE.test(before))) continue;
    let r;
    try {
      r = cutCases(f, before, [], true);
    } catch {
      r = { src: before, removed: 0, kept: 1 };
    }
    if (r.src && r.kept) held.set(f, r);
    else if (namesInTitles(before)) held.set(f, { src: before, removed: 0, kept: 1 });
  }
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
    for (let more = keptByKept(listed, named, shown); more.length; more = keptByKept(listed, named, shown))
      for (const f of more) named.add(f);
    return { named, shown };
  };
  let deadNamers = new Set(
    process.argv.includes('--namers-live') || casesMode
      ? []
      : naming.filter((f) => SOURCE.test(f) && !/\.(?:test|spec)\.|\/__tests__\//.test(f)),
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
      listed.filter((f) => !named.has(f) && !shown.has(f) && !held.has(f)),
      baselineNow(root),
    );
    const next = new Set([...deadNamers].filter((f) => dead.has(f)));
    console.log(`pass ${pass}: ${next.size} of ${deadNamers.size} file(s) naming tests go with the cut`);
    if (next.size === deadNamers.size) break;
    deadNamers = next;
  }
  const { named, shown } = keepFor(naming.filter((f) => !deadNamers.has(f)));
  if (at('--evidence-out')) writeFileSync(at('--evidence-out'), [...shown].map(([f, w]) => `${f}\t${w}\n`).join(''));
  const gone = listed.filter((f) => !named.has(f) && !shown.has(f) && !held.has(f));
  for (let i = 0; i < gone.length; i += 200) git(['rm', '-q', '--', ...gone.slice(i, i + 200)]);
  console.log(`deleted ${gone.length} test file(s)`);
  const touched = new Set();
  let heldCases = 0;
  let heldFiles = 0;
  for (const [f, r] of held) {
    if (named.has(f) || shown.has(f)) continue;
    heldFiles++;
    if (!r.removed) continue;
    writeFileSync(f, r.src);
    git(['add', '--', f]);
    touched.add(f);
    heldCases += r.removed;
  }
  if (heldFiles)
    console.log(`a case names a journey or cites an issue, cut to those cases: ${heldFiles} test file(s), ${heldCases} case(s) gone`);
  if (casesMode) {
    let cases = 0;
    for (const f of list) {
      const names = catches.cases?.[f];
      if (!names || !existsSync(f) || JOURNEY.test(f)) continue;
      const before = readFileSync(f, 'utf8');
      if (before.includes('\0')) continue;
      const { src, removed } = cutCases(f, before, names);
      if (!src || !removed || !casesKept(names, src, before, f)) continue;
      writeFileSync(f, src);
      git(['add', '--', f]);
      touched.add(f);
      cases += removed;
    }
    console.log(`cut ${cases} case(s) from ${touched.size} listed file(s), keeping the cases their catches name`);
  }
  const deletedOrTrimmedTests = [...gone, ...touched];
  if (existsSync(CLOCK_READERS)) {
    const text = readFileSync(CLOCK_READERS, 'utf8');
    const out = dropClockReaders(text, gone);
    if (out !== text) {
      writeFileSync(CLOCK_READERS, out);
      touched.add(CLOCK_READERS);
    }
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
  for (let r = 1; r <= rounds; r++) {
    const found = findingsOf(runKnip(root));
    const { added } = compare(found, baseline);
    if (!added.length) break;
    const exportsBy = new Map();
    for (const f of added.filter((x) => x.includes('#'))) {
      const [file, name] = f.split('#');
      if (!exportsBy.has(file)) exportsBy.set(file, []);
      exportsBy.get(file).push(name);
    }
    let edited = 0;
    const editedNow = [];
    const binary = [];
    const buildRead = requiredCheckInputs(added);
    for (const file of exportsBy.keys()) {
      const name = file.split('/')[1];
      const by = git(['grep', '-l', '-F', '--', name])
        .stdout.split('\n')
        .filter((f) => f && !f.startsWith(`${file.split('/').slice(0, 2).join('/')}/`) && !gone.includes(f) && existsSync(f))
        .filter((f) => readsBuildOf(file, readFileSync(f, 'utf8')));
      if (by.length) buildRead.push({ file, by });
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
        binary.push(file);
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
    const deletable = (f) => !f.includes('#') && !JOURNEY.test(f) && !KEEPERS.includes(f);
    const files = withDeadReferrers(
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
      const tracked = new Set(git(['ls-tree', '-r', '--name-only', 'HEAD']).stdout.split('\n'));
      const before = (f) => git(['show', `HEAD:${f}`]).stdout;
      const targets = keptTargets(
        kept.map((k) => k.file),
        new Set([...leaving, ...touched]),
        before,
        (p) => tracked.has(p),
      );
      const keep = reachers(deletedOrTrimmedTests, targets, [...files, ...removed, ...touched], before, (p) => tracked.has(p));
      for (const k of kept) console.log(`cited by path, kept: ${k.file} (named in ${k.by.slice(0, 2).join(', ')})`);
      const out = at('--keep-out');
      if (out) writeFileSync(out, keep.map((t) => `${t}\n`).join(''));
      console.log(`restart without ${keep.length} test file(s) that reach them${out ? ` (listed in ${out})` : ''}`);
      if (!keep.length) {
        console.log('no test of this cut reaches them: left for a person');
        process.exitCode = 1;
        return;
      }
      process.exitCode = 3;
      return;
    }
    for (const f of files) {
      rmSync(f);
      removed.push(f);
    }
    console.log(`round ${r}: ${added.length} new finding(s); deleted ${files.length} file(s), edited ${edited}`);
    if (!files.length && !edited) break;
  }
  for (const f of touched) if (existsSync(f) && SOURCE.test(f)) writeFileSync(f, prune(f, readFileSync(f, 'utf8'), []));
  const fmt = [...touched].filter((f) => existsSync(f));
  if (fmt.length)
    spawnSync(join(root, 'node_modules', '.bin', 'prettier'), ['--write', '--log-level', 'warn', ...fmt], { stdio: 'inherit' });
  const dc = spawnSync(process.execPath, ['tooling/ci/dead-code.mjs', '--write'], { stdio: 'inherit' });
  spawnSync(process.execPath, ['tooling/ci/cross-package-reads.mjs', '--write-turbo'], { stdio: 'inherit' });
  spawnSync(join(root, 'node_modules', '.bin', 'prettier'), ['--write', '--log-level', 'warn', 'turbo.json'], { stdio: 'inherit' });
  touched.add('turbo.json');
  if (existsSync(ALLOW_FILE)) {
    const text = readFileSync(ALLOW_FILE, 'utf8');
    const out = dropAllows(text, [...gone, ...removed]);
    if (out !== text) {
      writeFileSync(ALLOW_FILE, out);
      spawnSync(join(root, 'node_modules', '.bin', 'prettier'), ['--write', '--log-level', 'warn', ALLOW_FILE], { stdio: 'inherit' });
      touched.add(ALLOW_FILE);
    }
  }
  if (existsSync(FEATURES_FILE)) {
    const text = readFileSync(FEATURES_FILE, 'utf8');
    const out = dropRequires(text, [...gone, ...removed]);
    if (out !== text) {
      writeFileSync(FEATURES_FILE, out);
      touched.add(FEATURES_FILE);
    }
  }
  const gardenDir = 'tooling/lint/oxlint-plugin-garden';
  if (existsSync(gardenDir)) {
    const goneAll = new Set([...gone, ...removed]);
    for (const name of readdirSync(gardenDir)) {
      if (!/^legacy-.*-allowlist\.json$/.test(name)) continue;
      const file = join(gardenDir, name);
      const doc = JSON.parse(readFileSync(file, 'utf8'));
      const next = {};
      let dropped = 0;
      for (const [k, v] of Object.entries(doc)) {
        if (goneAll.has(k)) dropped++;
        else next[k] = v;
      }
      if (dropped) {
        writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
        touched.add(file);
      }
    }
  }
  const staged = [...removed, ...touched, BASELINE];
  for (let i = 0; i < staged.length; i += 200) git(['add', '-A', '--', ...staged.slice(i, i + 200)]);
  if (dc.status !== 0) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
