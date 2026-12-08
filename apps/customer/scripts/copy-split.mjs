// The Customer app's Spanish and French copy leaves every bundle an English reader
// downloads. Each `defineCopy('<namespace>', en, { es, fr })` whose written dictionaries are plain text is rewritten to
// `defineCopy('<namespace>', en, {})` and its dictionaries go into one chunk per language
// (`virtual:intafaced-copy-written/<locale>`), which shared/i18n.tsx loads the first time a page asks for that language.
import fs from 'node:fs';
import path from 'node:path';
import { parseSync } from 'vite';

const LOCALES = ['es', 'fr'];
const VIRTUAL = 'virtual:intafaced-copy-written/';
const RESOLVED = '\0intafaced-copy-written:';
const AREAS = 'customer.navigation';

const unwrap = (n) =>
  n && (n.type === 'TSAsExpression' || n.type === 'TSSatisfiesExpression' || n.type === 'ParenthesizedExpression')
    ? unwrap(n.expression)
    : n;
const keyName = (p) =>
  p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' && typeof p.key.value === 'string' ? p.key.value : null;
/** Plain text only: string or expression-free template values, nested objects (plural forms) of the same. */
function pure(n) {
  n = unwrap(n);
  if (!n || n.type !== 'ObjectExpression') return false;
  return n.properties.every((p) => {
    if (p.type !== 'Property' || p.computed || p.method || p.kind !== 'init' || keyName(p) === null) return false;
    const v = unwrap(p.value);
    if (v.type === 'Literal') return typeof v.value === 'string';
    if (v.type === 'TemplateLiteral') return v.expressions.length === 0;
    return pure(v);
  });
}
function walk(node, visit, parent = null, key = null) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((x) => walk(x, visit, parent, key));
  if (typeof node.type === 'string') visit(node, parent, key);
  for (const k in node)
    if (k !== 'parent' && node[k] && typeof node[k] === 'object') walk(node[k], visit, typeof node.type === 'string' ? node : parent, k);
}
/** The places a name is read as a value: not a declared name, a property's key or a member's property. */
function reads(program, name) {
  const out = [];
  walk(program, (n, parent, key) => {
    if (n.type !== 'Identifier' || n.name !== name) return;
    if (parent?.type === 'VariableDeclarator' && key === 'id') return;
    if (
      (parent?.type === 'Property' || parent?.type === 'MethodDefinition' || parent?.type === 'PropertyDefinition') &&
      key === 'key' &&
      !parent.computed &&
      !parent.shorthand
    )
      return;
    if (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
    if (
      parent?.type?.startsWith('TS') &&
      parent.type !== 'TSAsExpression' &&
      parent.type !== 'TSSatisfiesExpression' &&
      parent.type !== 'TSNonNullExpression'
    )
      return; // a type's name
    out.push(n);
  });
  return out;
}

/** The edits for one file and the dictionaries they take out: { edits: [start, end, text][], taken: { locale: { ns: source } } }. */
function analyze(code, id) {
  if (!code.includes('defineCopy(') && !code.includes('defineCopy<') && !code.includes('areaCopy(')) return null;
  const lang = id.endsWith('.tsx') ? 'tsx' : id.endsWith('.ts') ? 'ts' : id.endsWith('.jsx') ? 'jsx' : 'js';
  let program;
  try {
    const r = parseSync(id, code, { lang });
    if (r.errors?.length) return null;
    program = r.program;
  } catch {
    return null;
  }
  const decls = new Map(); // top-level `const name = {...}` (not exported)
  for (const s of program.body)
    if (s.type === 'VariableDeclaration' && s.declarations.length === 1 && s.declarations[0].id.type === 'Identifier')
      decls.set(s.declarations[0].id.name, { stmt: s, init: s.declarations[0].init });
  const edits = [],
    taken = {};
  walk(program, (n) => {
    // An area's room labels (app/rooms/*.ts): read only through navigation-copy.ts's `...<area>Copy.es` spreads into the
    // `customer.navigation` catalog, so their other languages join that catalog's chunk entry.
    if (
      n.type === 'CallExpression' &&
      n.callee.type === 'Identifier' &&
      n.callee.name === 'areaCopy' &&
      unwrap(n.arguments[0])?.type === 'ObjectExpression'
    ) {
      const obj = unwrap(n.arguments[0]),
        keep = [];
      let moved = 0;
      for (const p of obj.properties) {
        const name = p.type === 'Property' && !p.computed ? keyName(p) : null;
        if (LOCALES.includes(name) && pure(p.value)) {
          const v = unwrap(p.value);
          ((taken[name] ??= {})[AREAS] ??= []).push(code.slice(v.start, v.end));
          moved += 1;
        } else keep.push(code.slice(p.start, p.end));
      }
      if (moved) edits.push([obj.start, obj.end, `{${keep.join(', ')}}`]);
      return;
    }
    if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier' || n.callee.name !== 'defineCopy') return;
    const [ns, , written] = n.arguments;
    if (!ns || ns.type !== 'Literal' || typeof ns.value !== 'string' || !written || unwrap(written).type !== 'ObjectExpression') return;
    const obj = unwrap(written);
    const keep = [];
    let moved = 0;
    for (const p of obj.properties) {
      const name = p.type === 'Property' && !p.computed ? keyName(p) : null;
      if (!LOCALES.includes(name)) {
        keep.push(code.slice(p.start, p.end));
        continue;
      }
      const v = unwrap(p.value);
      let source = null;
      if (v.type === 'ObjectExpression' && pure(v)) source = code.slice(v.start, v.end);
      else if (v.type === 'Identifier' && decls.has(v.name) && pure(decls.get(v.name).init)) {
        const d = decls.get(v.name),
          init = unwrap(d.init);
        // The constant goes only when nothing else names it.
        const others = reads(program, v.name).filter((r) => r.start < p.start || r.end > p.end);
        if (others.length) source = null;
        else {
          source = code.slice(init.start, init.end);
          edits.push([d.stmt.start, d.stmt.end, '']);
        }
      }
      if (source === null) {
        keep.push(code.slice(p.start, p.end));
        continue;
      }
      taken[name] ??= {};
      taken[name][ns.value] = source;
      moved += 1;
    }
    if (moved) edits.push([obj.start, obj.end, `{${keep.join(', ')}}`]);
  });
  return edits.length ? { edits, taken } : null;
}
function apply(code, edits) {
  let out = code;
  for (const [s, e, t] of [...edits].sort((a, b) => b[0] - a[0])) out = out.slice(0, s) + t + out.slice(e);
  return out;
}

function sources(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'node_modules') sources(p, out);
    } else if (/\.(tsx?|jsx?)$/.test(e.name) && !/\.(test|spec)\./.test(e.name)) out.push(p);
  }
  return out;
}

export function copySplit({ root }) {
  const tables = Object.fromEntries(LOCALES.map((l) => [l, {}]));
  const plans = new Map();
  let build = false; // dev and tests keep the copy inline; the virtual chunks resolve empty there
  return {
    name: 'intafaced-copy-split',
    enforce: 'pre',
    configResolved(config) {
      build = config.command === 'build' && !process.env.VITEST;
    },
    buildStart() {
      if (!build) return;
      for (const file of sources(path.join(root, 'src'))) {
        const code = fs.readFileSync(file, 'utf8');
        const plan = analyze(code, file);
        if (!plan) continue;
        plans.set(file, { code, plan });
        for (const [l, byNs] of Object.entries(plan.taken))
          for (const [ns, src] of Object.entries(byNs)) tables[l][ns] = ns === AREAS ? [...(tables[l][ns] ?? []), ...src] : src;
      }
    },
    resolveId(id) {
      return id.startsWith(VIRTUAL) ? RESOLVED + id.slice(VIRTUAL.length) : null;
    },
    load(id) {
      if (!id.startsWith(RESOLVED)) return null;
      const l = id.slice(RESOLVED.length);
      return `export default {${Object.entries(tables[l] ?? {})
        .map(([ns, src]) => `${JSON.stringify(ns)}: ${Array.isArray(src) ? `Object.assign({}, ${src.join(', ')})` : src}`)
        .join(',\n')}};`;
    },
    transform(code, id) {
      const file = id.split('?')[0];
      const p = plans.get(file);
      if (!p || p.code !== code) return null; // only the source the scan read
      return { code: apply(code, p.plan.edits), map: null };
    },
  };
}
