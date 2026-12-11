#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  applyEdits,
  bindingOf,
  cachedFiles,
  forget,
  freeNames,
  load,
  resolveRelative,
  statementEnd,
  statementStart,
  walk,
} from '../call-records/ast.mjs';

const REPO = resolve(new URL('../../..', import.meta.url).pathname);
const CONTRACTS = 'packages/contracts/src';
const APP = 'apps/customer/src/';

const BROWSER_HELD = {
  'features/more/more-action-journal.ts': ['pending'],
  'features/public/invitation-guards.ts': ['recordSchema'],
  'features/account/promotions-guards.ts': ['original'],
  'features/account/verification-guards.ts': ['verificationOriginal'],
  'features/account/api-key-revoke-contract.ts': ['originalSchema'],
  'features/account/subaccount-guards.ts': ['subaccountRecord'],
  'features/trade/screen/copybots/guard.ts': ['markerSchema'],
  'features/more/Agents.tsx': ['inspectionSchema'],
  'features/session/session-restore.ts': ['channelMessage', 'tabChoice'],
  'features/more/blueprint-shared-card-contract.ts': ['sharedCardSelection'],
  'features/public/public-auth-guards.ts': ['recordSchema'],
  'features/pay/merchant-refund-api.ts': ['refundOriginalSchema'],
};
const heldIn = (file) => BROWSER_HELD[relative(join(REPO, APP), file)] ?? [];

export function homeOf(file) {
  const rel = relative(join(REPO, APP), resolve(REPO, file)).replace(/\.tsx?$/u, '');
  const parts = rel.split('/').filter((p) => p !== 'features');
  return `customer-${parts
    .join('-')
    .replace(/[^a-z0-9-]+/giu, '-')
    .toLowerCase()}`;
}

function findings(paths = [APP], repo = REPO) {
  const run = spawnSync(join(repo, 'node_modules', '.bin', 'oxlint'), ['-c', '.oxlintrc.json', '--format', 'json', ...paths], {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  });
  let diagnostics;
  try {
    diagnostics = JSON.parse(run.stdout).diagnostics ?? [];
  } catch {
    throw new Error(`oxlint gave no JSON (exit ${run.status}): ${(run.stderr || run.stdout || '').slice(0, 800)}`);
  }
  return diagnostics
    .filter((d) => String(d.code).includes('no-hand-schema'))
    .map((d) => ({ file: resolve(repo, d.filename), offset: d.labels[0].span.offset, line: d.labels[0].span.line }));
}

const GLOBALS = new Set([
  'undefined',
  'Number',
  'String',
  'Boolean',
  'Date',
  'Math',
  'RegExp',
  'Set',
  'Map',
  'Object',
  'Array',
  'JSON',
  'BigInt',
  'Infinity',
  'NaN',
  'Error',
  'URL',
  'encodeURIComponent',
  'globalThis',
  'Symbol',
  'Record',
  'Readonly',
  'ReadonlyArray',
  'Partial',
  'Pick',
  'Omit',
  'Exclude',
  'Extract',
  'NonNullable',
  'ReturnType',
  'Parameters',
]);

function topOf(p, node) {
  let inFn = false;
  for (let n = p.parents.get(node), prev = node; n; prev = n, n = p.parents.get(n)) {
    if (/Function/u.test(n.type)) inFn = true;
    if (n.type === 'Program') return { statement: prev, inFn };
  }
  return { statement: null, inFn };
}

function exportOf(file, name, seen = new Set()) {
  if (!file || seen.has(`${file}#${name}`)) return null;
  seen.add(`${file}#${name}`);
  const p = load(file);
  for (const stmt of p.program.body) {
    if (stmt.type === 'ExportNamedDeclaration' && stmt.source) {
      for (const s of stmt.specifiers) {
        const exported = s.exported.name ?? s.exported.value;
        if (exported !== name) continue;
        const local = s.local.name ?? s.local.value;
        const from = stmt.source.value;
        if (from.startsWith('@intafaced/contracts/')) return { kind: 'contracts', from, imported: local };
        return exportOf(resolveRelative(file, from), local, seen);
      }
    } else if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration) {
      const d = stmt.declaration;
      const names = d.type === 'VariableDeclaration' ? d.declarations.map((x) => x.id.name) : [d.id?.name];
      if (names.includes(name)) return { kind: 'decl', file, name };
    } else if (stmt.type === 'ExportNamedDeclaration') {
      for (const s of stmt.specifiers) {
        if ((s.exported.name ?? s.exported.value) !== name) continue;
        const local = s.local.name ?? s.local.value;
        const b = bindingOf(p, s.local, local);
        if (b.kind === 'import')
          return b.from.startsWith('@intafaced/contracts/')
            ? { kind: 'contracts', from: b.from, imported: b.imported }
            : exportOf(resolveRelative(file, b.from), b.imported, seen);
        if (b.kind === 'var') return { kind: 'decl', file, name: local };
      }
    } else if (stmt.type === 'ExportAllDeclaration' && !stmt.exported && stmt.source?.value?.startsWith('@intafaced/contracts/')) {
      const src = join(REPO, CONTRACTS, `${stmt.source.value.slice('@intafaced/contracts/'.length)}.ts`);
      if (existsSync(src) && exportOf(src, name, seen)) return { kind: 'contracts', from: stmt.source.value, imported: name };
    } else if (stmt.type === 'ExportAllDeclaration' && stmt.source?.value?.startsWith('.')) {
      const hit = exportOf(resolveRelative(file, stmt.source.value), name, seen);
      if (hit) return hit;
    }
  }
  return null;
}

const declNames = (stmt) => {
  const d = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
  if (!d) return [];
  if (d.type === 'VariableDeclaration') return d.declarations.map((x) => x.id.name).filter(Boolean);
  return d.id?.name ? [d.id.name] : [];
};

function plan(found, stored = false) {
  const byFile = new Map();
  for (const f of found) {
    if (!f.file.startsWith(join(REPO, APP))) continue;
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file).push(f);
  }
  const files = new Map();
  const fresh = (file) => ({ file, p: load(file), seeds: new Set(), found: new Set(), left: [] });
  for (const [file, list] of byFile) {
    const p = load(file);
    const entry = { file, p, seeds: new Set(), found: new Set(), left: [] };
    for (const f of list) {
      // External: oxlint's offset counts UTF-8 bytes; the parser's, UTF-16 units.
      const at = Buffer.from(p.src, 'utf8').subarray(0, f.offset).toString('utf8').length;
      let call;
      walk(p.program, (n) => {
        if (n.type === 'CallExpression' && n.callee.start === at && !call) call = n;
      });
      const { statement, inFn } = call ? topOf(p, call) : {};
      const decl = statement?.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
      if (!call || inFn || decl?.type !== 'VariableDeclaration') {
        if (!stored) entry.left.push({ line: f.line, why: inFn ? 'built inside a function' : 'not a top-level const' });
        continue;
      }
      if (declNames(statement).some((n) => heldIn(file).includes(n)) !== stored) continue;
      entry.seeds.add(statement);
      entry.found.add(statement);
    }
    files.set(file, entry);
  }
  const moving = new Map();
  let changed = true;
  const result = new Map();
  for (let round = 0; changed && round < 10; round++) {
    changed = false;
    for (const [file, e] of Array.from(files)) {
      const closure = new Set();
      const needs = new Map();
      const bad = [];
      const visit = (stmt, seed) => {
        if (closure.has(stmt)) return true;
        closure.add(stmt);
        const d = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
        for (const [name, node] of freeNames(e.p, d)) {
          if (declNames(stmt).includes(name) || name === 'const') continue;
          const b = bindingOf(e.p, node, name);
          if (b.kind === 'global') {
            if (!GLOBALS.has(name) && !/^[A-Z]/u.test(name)) return bad.push(`${seed}: reads \`${name}\``) && false;
            continue;
          }
          if (b.kind === 'param') continue;
          if (b.kind === 'import') {
            if (b.from === 'zod') {
              needs.set(name, { from: 'zod', imported: b.imported, typeOnly: b.typeOnly });
              continue;
            }
            if (b.from.startsWith('@intafaced/contracts/')) {
              needs.set(name, { from: b.from, imported: b.imported, typeOnly: b.typeOnly });
              continue;
            }
            if (stored && b.from.startsWith('.')) {
              needs.set(name, { from: b.from, imported: b.imported, typeOnly: b.typeOnly });
              continue;
            }
            const target = b.from.startsWith('.') ? exportOf(resolveRelative(file, b.from), b.imported) : null;
            if (target?.kind === 'contracts') {
              needs.set(name, { from: target.from, imported: target.imported, typeOnly: b.typeOnly });
              continue;
            }
            if (target?.kind === 'decl' && moving.get(target.file)?.has(target.name)) {
              needs.set(name, { from: `@intafaced/contracts/${homeOf(target.file)}`, imported: target.name, typeOnly: b.typeOnly });
              continue;
            }
            if (!stored && target?.kind === 'decl' && target.file.startsWith(join(REPO, APP)) && !/\.test\.tsx?$/u.test(target.file)) {
              const other = files.get(target.file) ?? fresh(target.file);
              const stmt = other.p.program.body.find((s) => declNames(s).includes(target.name));
              const d = stmt?.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
              if (d?.type === 'VariableDeclaration' && !other.seeds.has(stmt)) {
                other.seeds.add(stmt);
                files.set(target.file, other);
                changed = true;
              }
            }
            return bad.push(`${seed}: reads \`${name}\` from ${b.from}`) && false;
          }
          if (b.statement && e.p.parents.get(b.statement)?.type === 'Program') {
            if (!visit(b.statement, seed)) return false;
            continue;
          }
          return bad.push(`${seed}: reads \`${name}\` (${b.kind})`) && false;
        }
        return true;
      };
      const ok = new Set();
      const okNeeds = new Map();
      const left = [...e.left];
      for (const seed of e.seeds) {
        closure.clear();
        needs.clear();
        bad.length = 0;
        const seedName = declNames(seed).join(',');
        if (visit(seed, seedName)) {
          for (const s of closure) ok.add(s);
          for (const [k, v] of needs) okNeeds.set(k, v);
        } else if (e.found.has(seed)) left.push({ line: e.p.src.slice(0, seed.start).split('\n').length, why: bad[0] });
        else if (process.env.HAND_DEBUG) console.error(`extra ${relative(REPO, file)} ${bad[0]}`);
      }
      const names = new Set([...ok].flatMap(declNames));
      const prev = moving.get(file);
      if (!prev || prev.size !== names.size || [...names].some((n) => !prev.has(n))) changed = true;
      moving.set(file, names);
      result.set(file, { ...e, moves: ok, needs: okNeeds, left });
    }
  }
  return result;
}

function namesRead(p, skip) {
  const out = new Set();
  walk(p.program, (n, parent) => {
    if (skip.has(n)) return false;
    if (n.type === 'ImportDeclaration' || (n.type === 'ExportNamedDeclaration' && n.source)) return false;
    if (n.type !== 'Identifier' && n.type !== 'IdentifierReference') return;
    if (parent?.type === 'MemberExpression' && parent.property === n && !parent.computed) return;
    if ((parent?.type === 'Property' || parent?.type === 'ObjectProperty') && parent.key === n && !parent.computed && !parent.shorthand)
      return;
    if (parent?.type === 'TSPropertySignature' && parent.key === n) return;
    if (parent?.type === 'TSQualifiedName' && parent.right === n) return;
    out.add(n.name);
  });
  return out;
}

const importLine = (from, specs, typeOnly = false) => `import ${typeOnly ? 'type ' : ''}{ ${specs.join(', ')} } from '${from}';`;
const spec = (imported, local) => (imported === local ? local : `${imported} as ${local}`);

function rewrite(entry, stored = false) {
  const { file, p, moves, needs } = entry;
  const order = [...moves].sort((a, b) => a.start - b.start);
  const movedNames = order.flatMap(declNames);
  const home = homeOf(file);
  const local = `./${file
    .split('/')
    .at(-1)
    .replace(/\.tsx?$/u, '')}-stored`;
  const homePath = stored ? file.replace(/\.tsx?$/u, '-stored.ts') : join(REPO, CONTRACTS, `${home}.ts`);
  const target = stored ? local : `@intafaced/contracts/${home}`;
  const byFrom = new Map();
  for (const [local, n] of needs) {
    const from =
      n.from === 'zod'
        ? 'zod'
        : stored
          ? n.from
          : n.from === `@intafaced/contracts/${home}`
            ? null
            : `./${n.from.slice('@intafaced/contracts/'.length)}.js`;
    if (!from) continue;
    const key = `${from}|${n.typeOnly ? 't' : 'v'}`;
    if (!byFrom.has(key)) byFrom.set(key, new Set());
    byFrom.get(key).add(n.imported === '*' ? `* as ${local}` : spec(n.imported, local));
  }
  const edits = order.map((stmt) => ({ start: statementStart(p, stmt), end: statementEnd(p, stmt), text: '' }));
  const read = namesRead(parseText(file, applyEdits(p.src, edits)), new Set());
  const used = movedNames.filter((n) => read.has(n));
  const body = order
    .map((stmt) => {
      const start = statementStart(p, stmt);
      const raw = p.src.slice(start, stmt.end).trim();
      if (stmt.type === 'ExportNamedDeclaration') return raw;
      if (stored && !declNames(stmt).some((n) => used.includes(n))) return raw;
      return raw.replace(/^((?:\/\*\*[\s\S]*?\*\/\s*)?)/u, '$1export ');
    })
    .join('\n');
  let homeText;
  if (existsSync(homePath)) homeText = `${readFileSync(homePath, 'utf8').trimEnd()}\n${body}\n`;
  else {
    const imports = [...byFrom]
      .sort(([a], [b]) => (a.startsWith('zod') ? -1 : b.startsWith('zod') ? 1 : a.localeCompare(b)))
      .map(([key, specs]) => {
        const [from, kind] = key.split('|');
        return [...specs].some((s) => s.startsWith('* as '))
          ? `import ${kind === 't' ? 'type ' : ''}${[...specs][0]} from '${from}';`
          : importLine(from, [...specs], kind === 't');
      });
    const rel = relative(REPO, file);
    homeText = stored
      ? `/**\n * What \`${rel.slice(APP.length)}\` keeps in this browser (never a service's answer), apart from its calls (moved by\n * tooling/codemod/hand-schemas/run.mjs).\n */\n${imports.join('\n')}\n\n${body}\n`
      : `/**\n * What the customer app's \`${rel.slice(APP.length)}\` reads from the services, held once here so the app parses each\n` +
        ` * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.\n */\n` +
        `${imports.join('\n')}\n\n${body}\n`;
  }
  const lastImport = p.program.body.filter((s) => s.type === 'ImportDeclaration').at(-1);
  const at = lastImport ? statementEnd(p, lastImport) : 0;
  const typeNames = new Set(
    order
      .filter((s) => /^TS(TypeAlias|Interface)Declaration$/u.test((s.type === 'ExportNamedDeclaration' ? s.declaration : s).type))
      .flatMap(declNames),
  );
  const named = (n) => (typeNames.has(n) ? `type ${n}` : n);
  const exported = order
    .filter((s) => s.type === 'ExportNamedDeclaration')
    .flatMap(declNames)
    .map(named);
  const lines = [];
  if (used.length) lines.push(importLine(target, used.map(named)));
  if (exported.length) lines.push(`export { ${exported.join(', ')} } from '${target}';`);
  const text = applyEdits(p.src, [...edits, { start: at, end: at, text: lines.length ? `${lines.join('\n')}\n` : '' }]);
  return { homePath, homeText, appText: dropUnused(file, text), movedNames };
}

import { parseSync } from 'oxc-parser';
function parseText(file, src) {
  const { program, errors } = parseSync(file, src);
  if (errors.length) throw new Error(`${relative(REPO, file)}: ${errors[0].message}`);
  const parents = new Map();
  walk(program, (n, parent) => parents.set(n, parent));
  return { file, src, program, parents };
}

function dropUnused(file, src) {
  const p = parseText(file, src);
  const read = namesRead(p, new Set());
  walk(p.program, (n) => {
    if (n.type === 'JSXIdentifier') read.add(n.name);
  });
  const edits = [];
  for (const stmt of p.program.body) {
    if (stmt.type !== 'ImportDeclaration' || !stmt.specifiers?.length) continue;
    const keep = stmt.specifiers.filter((s) => read.has(s.local.name));
    if (keep.length === stmt.specifiers.length) continue;
    if (!keep.length) {
      edits.push({ start: statementStart(p, stmt), end: statementEnd(p, stmt), text: '' });
      continue;
    }
    const named = keep.filter((s) => s.type === 'ImportSpecifier');
    const def = keep.find((s) => s.type === 'ImportDefaultSpecifier');
    const ns = keep.find((s) => s.type === 'ImportNamespaceSpecifier');
    const parts = [];
    if (def) parts.push(def.local.name);
    if (ns) parts.push(`* as ${ns.local.name}`);
    if (named.length) parts.push(`{ ${named.map((s) => p.src.slice(s.start, s.end)).join(', ')} }`);
    edits.push({
      start: stmt.start,
      end: stmt.end,
      text: `import ${stmt.importKind === 'type' ? 'type ' : ''}${parts.join(', ')} from '${stmt.source.value}';`,
    });
  }
  return applyEdits(src, edits);
}

function main(argv) {
  const write = argv.includes('--write');
  const paths = argv.filter((a) => !a.startsWith('--'));
  let moved = 0;
  const left = [];
  for (const stored of [false, true]) {
    if (stored) for (const f of cachedFiles()) forget(f);
    moved += phase(paths, stored, write, left);
    if (stored && !write) console.log('(the browser-held pass reads the files the first pass writes: run with --write to see it)');
  }
  for (const l of left) console.log(l);
  console.log(`${moved} copies moved, ${left.length} left for a hand fix`);
}

function phase(paths, stored, write, left) {
  let moved = 0;
  const found = findings(paths.length ? paths : [APP]);
  const planned = plan(found, stored);
  for (const [file, entry] of [...planned].sort(([a], [b]) => a.localeCompare(b))) {
    for (const l of entry.left) left.push(`left ${relative(REPO, file)}:${l.line} ${l.why}`);
    if (!entry.moves.size) continue;
    const { homePath, homeText, appText, movedNames } = rewrite(entry, stored);
    const seeds = [...entry.found].filter((s) => entry.moves.has(s)).length;
    moved += seeds;
    console.log(`moved ${relative(REPO, file)}: ${movedNames.join(', ')} → ${relative(REPO, homePath)}`);
    if (write) {
      writeFileSync(homePath, homeText);
      writeFileSync(file, appText);
      forget(file);
    }
  }
  return moved;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) main(process.argv.slice(2));
