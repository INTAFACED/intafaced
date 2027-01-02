import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';

const CONTRACT_DIST = /\/packages\/contracts\/dist\/(?!procedure-registry\.js$).+\.js$/;
/** The app's own files: nothing is taken out of them, they only build their schemas later. */
const APP = /\/apps\/customer\/src\/.+\.tsx?$/;
const CONTRACTS = '@intafaced/contracts/';
const CONTRACTS_AT = normalizeId(fileURLToPath(new URL('../../../packages/contracts/dist/', import.meta.url)));
const PROCEDURE_RUNTIME = /\/packages\/contracts\/dist\/procedure\.js$/;
const PROCEDURE_STRICT_SCHEMA = /\/packages\/contracts\/dist\/procedure-strict-schema\.js$/;
const SERVER_ONLY_PROCEDURE_EXPORTS = new Set(['procedureJsonSchema', 'procedureSchemaFiles']);
const STRIPPED_METADATA = new Set(['samples', 'checks', 'outputChecks', 'access', 'refusals']);

/**
 * Building a schema costs far more than keeping the function that would build it, and a page asks only a few of all the schemas it holds. So a
 * constant made by a call becomes such a function here, `<name>$lazy`: it builds on the first use and gives the same one from then on.
 * The files of the contracts and of the app ask for that function. The old name stays beside it for anybody else, and leaves the bundle unread.
 */
const LAZY = '$lazy';
const LAZY_HELPER = '__lazy';
const LAZY_SOURCE = `\nexport function ${LAZY_HELPER}(make) { let made; return () => (made ??= make()); }\n`;

const BROWSER_STRICT_SCHEMA = [
  "import { z } from 'zod';",
  "export const REFINEMENT = '.refine/.superRefine (a TypeScript predicate the export drops)';",
  "export const REWRITTEN_CHECK = 'a check on the rewritten text (.trim, .toLowerCase) JSON Schema cannot say; name it in checks';",
  'export class SchemaNotPortableError extends Error {',
  '  constructor(label, findings) {',
  '    super(String(label));',
  '    this.label = label;',
  '    this.findings = findings;',
  "    this.name = 'SchemaNotPortableError';",
  '  }',
  '}',
  'export const jsonValueSchema = /*#__PURE__*/ (() => z.json())();',
  "const serverOnly = () => { throw new Error('JSON schema export is not available in browser builds'); };",
  'export const portabilityFindings = serverOnly;',
  'export const strictJsonSchema = serverOnly;',
  'export const exportJsonSchema = serverOnly;',
  '',
].join('\n');

function normalizeId(id) {
  return id.split('?')[0].replace(/\\/g, '/');
}

function propKeyName(prop) {
  if (prop.type !== 'Property' || prop.computed || prop.kind !== 'init') return null;
  if (prop.key.type === 'Identifier') return prop.key.name;
  if (prop.key.type === 'Literal' && typeof prop.key.value === 'string') return prop.key.value;
  return null;
}

function hasTopLevelCall(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasTopLevelCall);
  if (node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression' || node.type === 'FunctionDeclaration') {
    return false;
  }
  if (node.type === 'CallExpression' || node.type === 'NewExpression') return true;
  for (const key in node) {
    if (key !== 'parent' && hasTopLevelCall(node[key])) return true;
  }
  return false;
}

function hasTopLevelAwait(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasTopLevelAwait);
  if (node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression' || node.type === 'FunctionDeclaration') {
    return false;
  }
  if (node.type === 'AwaitExpression') return true;
  for (const key in node) {
    if (key !== 'parent' && hasTopLevelAwait(node[key])) return true;
  }
  return false;
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (typeof node.type === 'string') visit(node);
  for (const key in node) {
    if (key !== 'parent') walk(node[key], visit);
  }
}

const isFunction = (node) => /^(FunctionExpression|ArrowFunctionExpression|FunctionDeclaration)$/.test(node.type);

/** The names a pattern gives: `a`, `{ a }`, `[a = 1]`, `...a`. */
function namesIn(pattern) {
  if (!pattern) return [];
  switch (pattern.type) {
    case 'Identifier':
      return [pattern.name];
    case 'ObjectPattern':
      return pattern.properties.flatMap((prop) => namesIn(prop.type === 'Property' ? prop.value : prop.argument));
    case 'ArrayPattern':
      return pattern.elements.flatMap(namesIn);
    case 'AssignmentPattern':
      return namesIn(pattern.left);
    case 'RestElement':
      return namesIn(pattern.argument);
    default:
      return [];
  }
}

/** Every name given again inside a function or a block. This file doesn't follow scopes: such a name is left as it is. */
function innerNames(program) {
  const outer = new Set(program.body.map((stmt) => (stmt.type.startsWith('Export') ? stmt.declaration : stmt)));
  const names = new Set();
  walk(program, (node) => {
    if (isFunction(node)) node.params.flatMap(namesIn).forEach((name) => names.add(name));
    if (node.type === 'CatchClause') namesIn(node.param).forEach((name) => names.add(name));
    if (outer.has(node)) return;
    if (node.type === 'VariableDeclaration') node.declarations.flatMap((item) => namesIn(item.id)).forEach((name) => names.add(name));
    if ((isFunction(node) || node.type.startsWith('Class')) && node.id) names.add(node.id.name);
  });
  return names;
}

/** Every place that reads a name: not a field, not a key, not an import or an export. */
function readsIn(root) {
  const found = [];
  const look = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(look);
    if (/^(Import|ExportSpecifier|ExportAll)/.test(node.type) && node.type !== 'ImportExpression') return;
    if (node.type === 'Identifier') return void found.push({ node, short: false });
    if (node.type === 'Property' && node.shorthand && node.value.type === 'Identifier')
      return void found.push({ node: node.value, short: true });
    for (const key in node) {
      if (key === 'parent') continue;
      if ((key === 'property' || key === 'key') && !node.computed) continue;
      if (key === 'label') continue;
      look(node[key]);
    }
  };
  look(root);
  return found;
}

/** What a chain starts with: `z` in `z.object({}).strict()`. */
function rootOf(node) {
  if (node.type === 'CallExpression') return rootOf(node.callee);
  if (node.type === 'MemberExpression') return rootOf(node.object);
  return node.type === 'Identifier' ? node.name : null;
}

/**
 * The top-level constants of a file that are built on first use: those made by a call that has to do with zod, with another of them, or with
 * something of a neighbour file. A record itself is not one, only what stands in it.
 *
 * `schemas` is given for a file of the app, where a call may do more than make something: the names in it that are schemas of a contract. There
 * only a chain that starts with zod, or with a schema, is one.
 */
function lazyNames(program, schemas) {
  const inner = innerNames(program);
  const from = new Set(schemas);
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration' || !(stmt.source.value === 'zod' || (!schemas && stmt.source.value.startsWith('.')))) continue;
    for (const spec of stmt.specifiers) from.add(spec.local.name);
  }
  const open = [];
  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
    if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const' || decl.declarations.length !== 1) continue;
    const [{ id, init }] = decl.declarations;
    if (id.type !== 'Identifier' || inner.has(id.name) || !init || !hasTopLevelCall(init) || hasTopLevelAwait(init)) continue;
    const reads = schemas ? [rootOf(init)] : readsIn(init).map(({ node }) => node.name);
    if (!reads.includes('defineProcedure')) open.push({ name: id.name, exported: decl !== stmt, reads });
  }
  const lazy = new Map();
  for (let before = -1; before !== lazy.size;) {
    before = lazy.size;
    for (const { name, exported, reads } of open) if (reads.some((one) => from.has(one) || lazy.has(one))) lazy.set(name, exported);
  }
  return lazy;
}

/** What a neighbour file exports that is built on first use. */
function readNeighbour(file) {
  const { program, errors } = parseSync(file, readFileSync(file, 'utf8'));
  if (errors.length > 0) return new Set();
  return new Set([...lazyNames(program)].filter(([, exported]) => exported).map(([name]) => name));
}

function endWithTrailingComma(code, end) {
  let cursor = end;
  while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
  return code[cursor] === ',' ? cursor + 1 : end;
}

function applyEdits(code, edits) {
  // What stands inside a piece that goes, goes with it.
  const gone = edits.filter((edit) => edit.text === '');
  const kept = edits.filter((edit) => !gone.some((all) => all !== edit && all.start <= edit.start && edit.end <= all.end));
  const ordered = kept.sort((a, b) => b.start - a.start || b.order - a.order);
  let out = code;
  for (const edit of ordered) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

export function stripContractsSource(id, code, options = {}) {
  const file = normalizeId(id);
  const app = APP.test(file);
  if (!app && !CONTRACT_DIST.test(file)) return null;
  if (PROCEDURE_STRICT_SCHEMA.test(file)) return BROWSER_STRICT_SCHEMA;
  const { program, errors } = parseSync(file, code, { lang: 'js' });
  if (errors.length > 0) return null;

  const neighbour = options.neighbour ?? readNeighbour;
  const stripInput = options.stripInput !== false;
  const edits = [];

  if (PROCEDURE_RUNTIME.test(file)) {
    for (const stmt of program.body) {
      if (stmt.type === 'ImportDeclaration' && stmt.source?.value === './procedure-strict-schema.js') {
        edits.push({ start: stmt.start, end: stmt.end, text: '', order: 1 });
        continue;
      }
      const fn = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
      if (fn?.type !== 'FunctionDeclaration') continue;
      if (fn.id?.name === 'defineProcedure') {
        const param = fn.params[0]?.type === 'Identifier' ? fn.params[0].name : 'record';
        const lazy = `Object.defineProperty(${param}, 'output', { get: ${LAZY_HELPER}(${param}.output) })`;
        const text = `{ return typeof ${param}.output === 'function' ? ${lazy} : ${param}; }`;
        edits.push({ start: fn.body.start, end: fn.body.end, text, order: 1 });
      } else if (fn.id?.name && SERVER_ONLY_PROCEDURE_EXPORTS.has(fn.id.name)) {
        edits.push({
          start: fn.body.start,
          end: fn.body.end,
          text: "{ throw new Error('JSON schema export is not available in browser builds'); }",
          order: 1,
        });
      }
    }
  }

  const names = new Set();
  const taken = new Set(
    program.body.filter((stmt) => stmt.type === 'ExportNamedDeclaration').flatMap((stmt) => stmt.specifiers.map((s) => s.local.name)),
  );
  const again = innerNames(program);
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration') continue;
    const from = stmt.source.value;
    if (!from.startsWith(app ? CONTRACTS : './')) continue;
    const there = neighbour(app ? `${CONTRACTS_AT}${from.slice(CONTRACTS.length)}.js` : posix.join(posix.dirname(file), from));
    for (const spec of stmt.specifiers) {
      if (spec.type !== 'ImportSpecifier' || !there.has(spec.imported.name) || again.has(spec.local.name)) continue;
      names.add(spec.local.name);
      const old = taken.has(spec.local.name) ? `, ${code.slice(spec.start, spec.end)}` : '';
      edits.push({ start: spec.start, end: spec.end, text: `${spec.imported.name}${LAZY} as ${spec.local.name}${LAZY}${old}`, order: 1 });
    }
  }
  const lazy = PROCEDURE_RUNTIME.test(file) ? new Map() : lazyNames(program, app ? names : undefined);
  for (const name of lazy.keys()) names.add(name);
  const usesLazy = (node) => readsIn(node).some((read) => names.has(read.node.name));
  let helper = false;
  const wrap = (node, before, after) => {
    edits.push({ start: node.start, end: node.start, text: before, order: 0 }, { start: node.end, end: node.end, text: after, order: 2 });
  };

  const declared = new Set();
  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
    if (decl?.type !== 'VariableDeclaration') continue;
    for (const item of decl.declarations) {
      if (item.id.type === 'Identifier' && lazy.has(item.id.name)) {
        const { name } = item.id;
        declared.add(item.id);
        helper = true;
        edits.push({ start: item.id.start, end: item.id.end, text: name + LAZY, order: 1 });
        wrap(item.init, `/*#__PURE__*/ ${LAZY_HELPER}(() => (`, '))');
        if (decl !== stmt || taken.has(name)) {
          const old = `\n${decl === stmt ? '' : 'export '}const ${name} = /*#__PURE__*/ ${name}${LAZY}();`;
          edits.push({ start: stmt.end, end: stmt.end, text: old, order: 3 });
        }
        continue;
      }
      if (
        app ||
        !item.init ||
        !(hasTopLevelCall(item.init) || (!isFunction(item.init) && usesLazy(item.init))) ||
        hasTopLevelAwait(item.init)
      )
        continue;
      wrap(item.init, '/*#__PURE__*/ (() => (', '))()');
    }
  }

  const passed = new Set();
  walk(program, (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'defineProcedure') return;
    const arg = node.arguments[0];
    if (arg?.type !== 'ObjectExpression') return;
    for (const prop of arg.properties) {
      const key = propKeyName(prop);
      if (key === null) continue;
      if (key === 'output' && !hasTopLevelAwait(prop.value)) {
        if (prop.value.type === 'Identifier' && names.has(prop.value.name)) {
          passed.add(prop.value);
          edits.push({ start: prop.start, end: prop.end, text: `output: ${prop.value.name}${LAZY}`, order: 1 });
        } else if (hasTopLevelCall(prop.value) || usesLazy(prop.value)) {
          wrap(prop.value, '() => (', ')');
        }
      }
      if (!STRIPPED_METADATA.has(key) && !(stripInput && key === 'input')) continue;
      edits.push({ start: prop.start, end: endWithTrailingComma(code, prop.end), text: '', order: 1 });
    }
  });

  for (const { node, short } of readsIn(program.body)) {
    if (!names.has(node.name) || declared.has(node) || passed.has(node)) continue;
    edits.push({ start: node.start, end: node.end, text: `${short ? `${node.name}: ` : ''}${node.name}${LAZY}()`, order: 1 });
  }

  if (edits.length === 0) return null;
  const out = applyEdits(code, edits);
  if (PROCEDURE_RUNTIME.test(file)) return out + LAZY_SOURCE;
  return helper ? `import { ${LAZY_HELPER} } from '${app ? `${CONTRACTS}procedure` : './procedure.js'}';\n${out}` : out;
}

export function stripContracts(env = process.env) {
  const enabled = env.INTAFACED_STRIP_CONTRACTS !== '0';
  if (!enabled) {
    return { name: 'intafaced-strip-contracts', apply: 'build' };
  }
  const known = new Map();
  const neighbour = (file) => {
    if (!known.has(file))
      known.set(
        file,
        CONTRACT_DIST.test(file) && !PROCEDURE_RUNTIME.test(file) && !PROCEDURE_STRICT_SCHEMA.test(file) ? readNeighbour(file) : new Set(),
      );
    return known.get(file);
  };
  return {
    name: 'intafaced-strip-contracts',
    apply: 'build',
    buildStart: () => known.clear(),
    transform: {
      filter: { id: [CONTRACT_DIST, APP] },
      handler(code, id) {
        if (this.environment?.config.consumer === 'server') return null;
        const next = stripContractsSource(id, code, { neighbour });
        return next === null ? null : { code: next, map: null };
      },
    },
  };
}
