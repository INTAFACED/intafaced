#!/usr/bin/env node
// The futures desk's selector contract: every test id, role and name, label, placeholder, text,
// element id and column header that the futures journey tests, their venue helpers and the factory's tester walk read
// from the desk, written to futures-selectors.json beside this script. The new desk at /trade/perps renders every name
// in it on its default preset before /trade/futures is pointed at it; this list is what it is checked against.
//   node apps/customer/scripts/futures-selectors.mjs           checks the list is current (exit 1 if stale)
//   node apps/customer/scripts/futures-selectors.mjs --write   writes it
//   --factory <dir>        the factory repo's checkout to read the tester walk from (default: the box's own checkout,
//                          read at its origin/main); without one the tester walk's entries are kept from the list as it is.
// It reads the tests' source only (no browser, no stack) and edits no journey test.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'oxc-parser';
import { format, resolveConfig } from 'prettier';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const REAL_APP = 'apps/customer/tests/real-app';
export const LIST = join(ROOT, 'apps/customer/scripts/futures-selectors.json');

/** The futures journeys the contract covers: J-derivatives-01…08 and 25…35 (every part file), and the desk's neighbours. */
export const JOURNEY = /^J-(derivatives-(0[1-8]|2[5-9]|3[0-5])|portfolio-1[89]|charts-desk-(14|15|20)|wallet-26)(-[a-z-]+)?\.pw\.mjs$/;
/** Helpers always read; any `venue-*.mjs` a covered journey imports is read too. */
export const HELPERS = ['futures-desk.mjs', 'venue.mjs'];
const HELPER_FAMILY = /^venue-[a-z-]+\.mjs$/;
/** The factory's tester walk, in the factory repo. */
export const TESTER = ['tooling/beta/tester.mjs', 'tooling/beta/ready.mjs'];
export const TESTER_PREFIX = 'project-state:';

const LOCATORS = new Set(['getByTestId', 'getByRole', 'getByLabel', 'getByText', 'getByPlaceholder', 'getByTitle']);
const KIND_OF = {
  getByTestId: 'testid',
  getByRole: 'role',
  getByLabel: 'label',
  getByText: 'text',
  getByPlaceholder: 'placeholder',
  getByTitle: 'title',
};
const CSS_CALLS = new Set(['locator', 'querySelector', 'querySelectorAll', 'waitForSelector', '$', '$$']);

function walk(node, visit, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === 'start' || key === 'end' || key === 'type') continue;
    const value = node[key];
    if (Array.isArray(value)) for (const child of value) walk(child, visit, node);
    else if (value && typeof value.type === 'string') walk(value, visit, node);
  }
}

/** Top-level `const X = <string or template>` of one file, resolved in order. */
function constantsOf(program, imported = {}) {
  const out = { ...imported };
  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
    if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const') continue;
    for (const d of decl.declarations) {
      if (d.id.type !== 'Identifier' || !d.init) continue;
      const v = values(d.init, out);
      if (v.length === 1 && typeof v[0] === 'string') out[d.id.name] = v[0];
    }
  }
  return out;
}

/**
 * The names an expression can stand for: a string, a template whose `${}` are this file's constants (an unknown one is
 * kept as `${expr}`), each side of a `?:` or `??`/`||`, a regex as `/source/flags`, `new RegExp(<string>)` likewise.
 */
function values(node, consts, src = '') {
  if (!node) return [];
  switch (node.type) {
    case 'Literal':
      if (typeof node.value === 'string') return [node.value];
      if (node.regex) return [`/${node.regex.pattern}/${node.regex.flags}`];
      return [];
    case 'TemplateLiteral': {
      let s = node.quasis[0].value.cooked;
      for (let i = 0; i < node.expressions.length; i++) {
        const e = node.expressions[i];
        const v = values(e, consts, src);
        s += (v.length === 1 && !v[0].startsWith('/') ? v[0] : `\${${src.slice(e.start, e.end)}}`) + node.quasis[i + 1].value.cooked;
      }
      return [s];
    }
    case 'Identifier':
      return node.name in consts ? [consts[node.name]] : [];
    case 'ConditionalExpression':
      return [...values(node.consequent, consts, src), ...values(node.alternate, consts, src)];
    case 'LogicalExpression':
      return [...values(node.left, consts, src), ...values(node.right, consts, src)];
    case 'NewExpression':
      if (node.callee.type === 'Identifier' && node.callee.name === 'RegExp') {
        const [pattern] = values(node.arguments[0], consts, src);
        const [flags = ''] = node.arguments[1] ? values(node.arguments[1], consts, src) : [];
        return pattern === undefined ? [] : [`/${pattern}/${flags}`];
      }
      return [];
    default:
      return [];
  }
}

const calleeName = (callee) =>
  callee.type === 'Identifier' ? callee.name : callee.type === 'MemberExpression' && !callee.computed ? callee.property.name : null;

const propOf = (obj, key) =>
  obj?.type === 'ObjectExpression'
    ? obj.properties.find((p) => p.type === 'Property' && !p.computed && (p.key.name ?? p.key.value) === key)
    : undefined;

/** Test ids and element ids a CSS selector string names. */
export function cssNames(selector) {
  const out = [];
  for (const m of selector.matchAll(/\[data-testid\s*([~^$*|]?=)\s*["']?([^"'\]]+)["']?\s*\]/g))
    out.push({ kind: 'testid', name: m[1] === '=' ? m[2] : `[${m[1]}${m[2]}]` });
  for (const m of selector.matchAll(/\[role\s*=\s*["']?([a-z]+)["']?\s*\]/g)) out.push({ kind: 'role', role: m[1] });
  const bare = selector.replace(/\[[^\]]*\]|"[^"]*"|'[^']*'/g, '');
  for (const m of bare.matchAll(/#([A-Za-z][\w-]*)/g)) out.push({ kind: 'id', name: m[1] });
  return out;
}

/** Every name one source file reads, as `{ kind, role?, name? }` (unsorted, may repeat). */
export function namesIn(src, file = 'file.mjs', imported = {}) {
  const { program, errors } = parseSync(file, src);
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`);
  const consts = constantsOf(program, imported);
  const out = [];
  const headerVars = new Set();
  // A variable holding the column headers' texts (`getByRole('columnheader')…allInnerTexts()`): the literals it is
  // searched for are column headers.
  walk(program, (node) => {
    if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || !node.init) return;
    const text = src.slice(node.init.start, node.init.end);
    if (/getByRole\(\s*['"]columnheader['"]\s*\)/.test(text) || /locator\(\s*['"](thead )?th['"]\s*\)/.test(text))
      headerVars.add(node.id.name);
  });
  walk(program, (node) => {
    if (node.type === 'CallExpression') {
      const name = calleeName(node.callee);
      const [first, second] = node.arguments;
      if (LOCATORS.has(name)) {
        if (name === 'getByRole') {
          const [role] = values(first, consts, src);
          if (role === undefined) return;
          const nameProp = propOf(second, 'name');
          const names = nameProp ? values(nameProp.value, consts, src) : [];
          if (nameProp && names.length === 0)
            out.push({ kind: 'role', role, name: `\${${src.slice(nameProp.value.start, nameProp.value.end)}}` });
          else if (names.length === 0) out.push({ kind: 'role', role });
          else for (const n of names) out.push({ kind: 'role', role, name: n });
        } else {
          for (const n of values(first, consts, src)) out.push({ kind: KIND_OF[name], name: n });
        }
        return;
      }
      if (CSS_CALLS.has(name)) for (const s of values(first, consts, src)) out.push(...cssNames(s));
      if ((name === 'indexOf' || name === 'includes') && node.callee.type === 'MemberExpression' && headerVars.has(node.callee.object.name))
        for (const n of values(first, consts, src)) out.push({ kind: 'column', name: n });
      if ((name === 'toContain' || name === 'toEqual') && node.callee.object?.type === 'CallExpression') {
        const subject = node.callee.object.arguments?.[0];
        if (subject?.type === 'Identifier' && headerVars.has(subject.name)) {
          const items = first?.type === 'ArrayExpression' ? first.elements : [first];
          for (const item of items) for (const n of values(item, consts, src)) out.push({ kind: 'column', name: n });
        }
      }
      return;
    }
    // A selector string anywhere else (an `evaluate` callback, a shared constant) still names a test id.
    if ((node.type === 'Literal' && typeof node.value === 'string') || node.type === 'TemplateLiteral') {
      const [s] = values(node, consts, src);
      if (s && /data-testid/.test(s)) for (const n of cssNames(s)) if (n.kind === 'testid') out.push(n);
    }
  });
  return out;
}

/** The constants a file's relative imports export, one level deep (`import { SYMBOL } from './venue.mjs'`). */
function importedConstants(src, file, read) {
  const { program } = parseSync(file, src);
  const out = {};
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration' || !stmt.source.value.startsWith('.')) continue;
    const target = join(dirname(file), stmt.source.value);
    const text = read(target);
    if (text === undefined) continue;
    const theirs = constantsOf(parseSync(target, text).program);
    for (const spec of stmt.specifiers)
      if (spec.type === 'ImportSpecifier' && spec.imported.name in theirs) out[spec.local.name] = theirs[spec.imported.name];
  }
  return out;
}

const key = (e) => `${e.kind}\u0000${e.role ?? ''}\u0000${e.name ?? ''}`;

/** One sorted list: each distinct name once, with the sources that read it. */
export function merge(perSource) {
  const by = new Map();
  for (const [source, entries] of Object.entries(perSource))
    for (const e of entries) {
      const k = key(e);
      const hit = by.get(k) ?? by.set(k, { ...e, from: new Set() }).get(k);
      hit.from.add(source);
    }
  return [...by.values()].map((e) => ({ ...e, from: [...e.from].sort() })).sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** The intafaced sources the contract reads: the covered journeys, the named helpers and the venue helpers they import. */
export function intafacedSources(root = ROOT) {
  const dir = join(root, REAL_APP);
  const journeys = readdirSync(dir)
    .filter((f) => JOURNEY.test(f))
    .sort();
  const helpers = new Set(HELPERS);
  for (const f of journeys)
    for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/from '\.\/([^']+)'/g)) if (HELPER_FAMILY.test(m[1])) helpers.add(m[1]);
  return [...journeys, ...[...helpers].sort()].map((f) => `${REAL_APP}/${f}`);
}

/** The tester walk's text at the factory repo's origin/main (its working tree when it has no origin/main). */
function testerReader(dir) {
  if (!dir || !existsSync(dir)) return null;
  return (path) => {
    try {
      return execFileSync('git', ['-C', dir, 'show', `origin/main:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      const abs = join(dir, path);
      return existsSync(abs) ? readFileSync(abs, 'utf8') : undefined;
    }
  };
}

/** The list as it should be. Without the factory repo, the tester walk's entries come from `previous`. */
export function build({ root = ROOT, projectState, previous } = {}) {
  const readLocal = (abs) => (existsSync(abs) ? readFileSync(abs, 'utf8') : undefined);
  const perSource = {};
  for (const rel of intafacedSources(root)) {
    const abs = join(root, rel);
    const src = readFileSync(abs, 'utf8');
    perSource[rel] = namesIn(src, abs, importedConstants(src, abs, readLocal));
  }
  const readTester = testerReader(projectState);
  for (const path of TESTER) {
    const source = TESTER_PREFIX + path;
    const src = readTester?.(path);
    if (src !== undefined) {
      const pick = (target) => readTester(target.startsWith('/') ? target.slice(resolve('/').length) : target);
      perSource[source] = namesIn(src, path, importedConstants(src, path, pick));
    } else {
      perSource[source] = (previous?.entries ?? []).filter((e) => e.from.includes(source)).map(({ from: _from, ...e }) => e);
    }
  }
  return {
    about:
      'Every name the futures journey tests, their venue helpers and the tester walk read from the futures desk. Written by apps/customer/scripts/futures-selectors.mjs --write; never edit by hand.',
    sources: Object.keys(perSource),
    entries: merge(perSource),
  };
}

/** The list's text as checked in: JSON in the repo's Prettier format, so `pnpm format` leaves it as written. */
export const render = async (list) => format(JSON.stringify(list), { ...(await resolveConfig(LIST)), parser: 'json', filepath: LIST });

/** The names a list misses from another: what the new desk would fail to render. */
export function missing(want, have) {
  const got = new Set(have.entries.map(key));
  return want.entries.filter((e) => !got.has(key(e)));
}

async function main(argv) {
  const write = argv.includes('--write');
  const at = argv.indexOf('--factory');
  const projectState = at >= 0 ? argv[at + 1] : join(homedir(), 'code/project-state');
  const previous = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')) : undefined;
  const next = await render(build({ projectState, previous }));
  if (write) {
    writeFileSync(LIST, next);
    console.log(`wrote ${JSON.parse(next).entries.length} names to ${LIST.slice(ROOT.length)}`);
    return 0;
  }
  if (previous && readFileSync(LIST, 'utf8') === next) {
    console.log('futures-selectors.json is current');
    return 0;
  }
  console.error('futures-selectors.json is stale: run node apps/customer/scripts/futures-selectors.mjs --write');
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main(process.argv.slice(2)));
