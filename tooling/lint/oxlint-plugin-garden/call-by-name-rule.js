import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|__fixtures__)\/)/u;
const APP_SRC = /(?:^|\/)apps\/(?:customer|admin)\/src\//u;
const CALL_NAME = /^[a-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+$/u;
const NAMED_AT = { query: [0, 1], mutate: [0, 1], founderCall: [1, 2], founderEdgeCall: [1, 2], payCall: [1], useBankRead: [0] };
const FIX =
  'call it through its record in @intafaced/contracts: `api.call(<RECORD>, input)` (packages/contracts/src/procedure.ts), ' +
  'declaring the record there if it has none';

const isString = (n) => (n?.type === 'Literal' && typeof n.value === 'string') || n?.type === 'TemplateLiteral';
const keyName = (p) =>
  p.key?.type === 'Literal' && typeof p.key.value === 'string'
    ? p.key.value
    : p.key?.type === 'Identifier' && !p.computed
      ? p.key.name
      : undefined;
const isSchema = (v) => {
  let n = v;
  while (n && (n.type === 'CallExpression' || n.type === 'MemberExpression')) n = n.type === 'CallExpression' ? n.callee : n.object;
  return (n?.type === 'Identifier' && (n.name === 'z' || n.name.endsWith('Schema'))) || false;
};

const SKIP_KEYS = new Set(['parent', 'loc', 'range', 'start', 'end', 'type']);
const isFunction = (n) => n?.type === 'FunctionDeclaration' || n?.type === 'FunctionExpression' || n?.type === 'ArrowFunctionExpression';
function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  if (visit(node) === false) return;
  for (const key of Object.keys(node)) {
    if (SKIP_KEYS.has(key)) continue;
    const v = node[key];
    if (Array.isArray(v)) for (const c of v) walk(c, visit);
    else if (v && typeof v.type === 'string') walk(v, visit);
  }
}
const calleeName = (c) =>
  c?.type === 'Identifier' ? c.name : c?.type === 'MemberExpression' && !c.computed ? c.property?.name : undefined;
function namedAt(node) {
  const name = calleeName(node.callee);
  if (!name || !Object.hasOwn(NAMED_AT, name)) return undefined;
  if ((name === 'query' || name === 'mutate') && node.callee.type !== 'MemberExpression') return undefined;
  return NAMED_AT[name];
}
function carries(arg, name) {
  if (arg?.type === 'Identifier') return arg.name === name;
  if (arg?.type === 'TemplateLiteral') return arg.expressions.some((e) => carries(e, name));
  if (arg?.type === 'BinaryExpression' && arg.operator === '+') return carries(arg.left, name) || carries(arg.right, name);
  if (arg?.type === 'TSAsExpression' || arg?.type === 'TSNonNullExpression') return carries(arg.expression, name);
  return false;
}
const paramNames = (fn) =>
  fn.params.map((p) =>
    p.type === 'Identifier' ? p.name : p.type === 'AssignmentPattern' && p.left.type === 'Identifier' ? p.left.name : undefined,
  );
function boundNames(p, out) {
  if (!p) return out;
  if (p.type === 'Identifier') out.push(p.name);
  else if (p.type === 'AssignmentPattern') boundNames(p.left, out);
  else if (p.type === 'RestElement') boundNames(p.argument, out);
  else if (p.type === 'ArrayPattern') for (const e of p.elements) boundNames(e, out);
  else if (p.type === 'ObjectPattern') for (const x of p.properties) boundNames(x.type === 'RestElement' ? x : x.value, out);
  return out;
}

function helpersOf(program) {
  const bindings = new Map();
  const fns = [];
  const exported = new Map();
  const bind = (n) => bindings.set(n, (bindings.get(n) ?? 0) + 1);
  walk(program, (n) => {
    if (n.type === 'FunctionDeclaration' && n.id) {
      bind(n.id.name);
      fns.push({ name: n.id.name, fn: n });
    } else if (n.type === 'VariableDeclarator') {
      for (const x of boundNames(n.id, [])) bind(x);
      if (n.id.type === 'Identifier' && isFunction(n.init)) fns.push({ name: n.id.name, fn: n.init });
    } else if (n.type === 'ImportSpecifier' || n.type === 'ImportDefaultSpecifier' || n.type === 'ImportNamespaceSpecifier')
      bind(n.local.name);
    else if (n.type === 'ClassDeclaration' && n.id) bind(n.id.name);
    else if (n.type === 'CatchClause') for (const x of boundNames(n.param, [])) bind(x);
    if (isFunction(n)) for (const p of n.params) for (const x of boundNames(p, [])) bind(x);
    if (n.type === 'ExportNamedDeclaration') {
      const d = n.declaration;
      if (d?.type === 'FunctionDeclaration' && d.id) exported.set(d.id.name, d.id.name);
      if (d?.type === 'VariableDeclaration')
        for (const v of d.declarations) if (v.id.type === 'Identifier') exported.set(v.id.name, v.id.name);
      if (!n.source) for (const s of n.specifiers ?? []) exported.set(s.exported.name ?? s.exported.value, s.local.name ?? s.local.value);
    }
  });
  const once = fns.filter((f) => bindings.get(f.name) === 1);
  const senders = new Map();
  for (let changed = true; changed;) {
    changed = false;
    for (const { name, fn } of once) {
      const params = paramNames(fn);
      const at = new Set(senders.get(name) ?? []);
      const before = at.size;
      walk(fn.body, (n) => {
        if (n.type !== 'CallExpression') return;
        const positions = namedAt(n) ?? (n.callee.type === 'Identifier' && n.callee.name !== name ? senders.get(n.callee.name) : undefined);
        if (!positions) return;
        for (const i of positions) params.forEach((p, k) => p && carries(n.arguments[i], p) && at.add(k));
      });
      if (at.size > before) {
        senders.set(name, [...at].sort());
        changed = true;
      }
    }
  }
  const returned = new Map();
  for (const { name, fn } of once) {
    if (fn.body?.type !== 'BlockStatement') continue;
    const methods = {};
    walk(fn.body, (n) => {
      if (isFunction(n)) return false;
      if (n.type !== 'ReturnStatement' || n.argument?.type !== 'ObjectExpression') return;
      for (const p of n.argument.properties) {
        const key = p.type === 'Property' && !p.computed ? keyName(p) : undefined;
        if (key && p.value?.type === 'Identifier' && senders.has(p.value.name)) methods[key] = senders.get(p.value.name);
      }
    });
    if (Object.keys(methods).length) returned.set(name, methods);
  }
  return { senders, returned, bindings, exported };
}

const FILE_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js'];
const parsed = new Map();
let parser;
function parse(file, text) {
  if (parser === undefined) {
    parser = null;
    for (const from of [import.meta.url, process.env.GARDEN_TREE && join(process.env.GARDEN_TREE, 'package.json')].filter(Boolean)) {
      try {
        parser = createRequire(from)('oxc-parser');
        break;
      } catch {
      }
    }
  }
  return parser ? parser.parseSync(file, text).program : undefined;
}
function exportedSenders(file) {
  if (parsed.has(file)) return parsed.get(file);
  let out = new Map();
  try {
    const program = parse(file, readFileSync(file, 'utf8'));
    if (program) {
      const h = helpersOf(program);
      out = new Map([...h.exported].filter(([, local]) => h.senders.has(local)).map(([name, local]) => [name, h.senders.get(local)]));
    }
  } catch {
  }
  parsed.set(file, out);
  return out;
}
function importedFile(file, spec) {
  const app = /^(.*?)(apps\/(?:customer|admin)\/src\/)/u.exec(file);
  if (!app) return undefined;
  const rel = spec.startsWith('@/')
    ? app[2] + spec.slice(2)
    : spec.startsWith('.')
      ? join(dirname(file.slice(app[1].length)), spec)
      : undefined;
  if (!rel || !APP_SRC.test(rel) || TEST_FILE.test(rel)) return undefined;
  for (const root of [app[1] || '.', process.env.GARDEN_TREE].filter(Boolean))
    for (const ext of FILE_EXT) {
      const f = join(root, rel + ext);
      if (/\.[cm]?[jt]sx?$/u.test(f) && existsSync(f)) return f;
    }
  return undefined;
}

const noCallByName = {
  meta: { type: 'suggestion', docs: { description: 'An app calls a service through its written record, never by name.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!APP_SRC.test(file) || TEST_FILE.test(file)) return {};
    let local = { senders: new Map(), returned: new Map(), bindings: new Map() };
    const imported = new Map();
    const madeBy = new Map();
    const helperAt = (node) => {
      const c = node.callee;
      if (c?.type === 'Identifier') return local.senders.get(c.name) ?? imported.get(c.name);
      if (c?.type !== 'MemberExpression' || c.computed || c.object.type !== 'Identifier') return undefined;
      return local.returned.get(madeBy.get(c.object.name))?.[c.property.name];
    };
    return {
      Program(node) {
        local = helpersOf(node);
        for (const s of node.body) {
          if (s.type !== 'ImportDeclaration' || s.importKind === 'type') continue;
          const from = importedFile(file, s.source.value);
          if (!from) continue;
          for (const sp of s.specifiers) {
            if (sp.type !== 'ImportSpecifier' || local.bindings.get(sp.local.name) !== 1) continue;
            const at = exportedSenders(from).get(sp.imported.name ?? sp.imported.value);
            if (at) imported.set(sp.local.name, at);
          }
        }
        const made = new Map();
        walk(node, (n) => {
          if (n.type !== 'VariableDeclarator' || n.id.type !== 'Identifier') return;
          const init = n.init?.type === 'AwaitExpression' ? n.init.argument : n.init;
          const by = init?.type === 'CallExpression' && init.callee.type === 'Identifier' ? init.callee.name : undefined;
          const was = made.get(n.id.name) ?? { by, n: 0 };
          made.set(n.id.name, { by: was.by === by ? by : undefined, n: was.n + 1 });
        });
        for (const [name, m] of made) if (m.by && local.returned.has(m.by) && m.n === local.bindings.get(name)) madeBy.set(name, m.by);
      },
      CallExpression(node) {
        const at = namedAt(node);
        if (at) {
          if (at.some((i) => isString(node.arguments[i])))
            context.report({ node, message: `\`${calleeName(node.callee)}\` names its service or call by a string: ${FIX}` });
          return;
        }
        const helper = helperAt(node);
        if (helper?.some((i) => isString(node.arguments[i])))
          context.report({
            node,
            message: `a helper given the call's name, \`${calleeName(node.callee)}\`, is handed it by a string: ${FIX}`,
          });
      },
      Property(node) {
        const key = keyName(node);
        if (key === 'procedure' && isString(node.value) && node.value.value !== '') {
          context.report({ node, message: `\`procedure:\` names a call by a string: ${FIX}` });
          return;
        }
        if (node.key?.type === 'Literal' && key && CALL_NAME.test(key) && isSchema(node.value))
          context.report({ node, message: `a schema keyed by the call's name \`${key}\` is a hand copy of its answer: ${FIX}` });
      },
    };
  },
};

export const callByNameRules = { 'no-call-by-name': noCallByName };
