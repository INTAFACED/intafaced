import { parseSync } from 'vite';

const CONTRACT_DIST = /\/packages\/(?:contracts|exchange-contract)\/dist\/(?!openapi-from-zod\.js$|procedure-registry\.js$).+\.js$/;
const PROCEDURE_RUNTIME = /\/packages\/contracts\/dist\/procedure\.js$/;
const STRIPPED_METADATA = new Set(['samples', 'checks', 'outputChecks', 'refusals', 'access']);
const KEEP_INPUT_PROCEDURES = new Set(['market.listing']);

function normalizeId(id) {
  return id.split('?')[0].replace(/\\/g, '/');
}

function propKeyName(prop) {
  if (prop.type !== 'Property' || prop.computed || prop.kind !== 'init') return null;
  if (prop.key.type === 'Identifier') return prop.key.name;
  if (prop.key.type === 'Literal' && typeof prop.key.value === 'string') return prop.key.value;
  return null;
}

function procedureNameOf(obj) {
  for (const prop of obj.properties) {
    if (propKeyName(prop) !== 'name') continue;
    if (prop.value.type === 'Literal' && typeof prop.value.value === 'string') return prop.value.value;
  }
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

function endWithTrailingComma(code, end) {
  let cursor = end;
  while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
  return code[cursor] === ',' ? cursor + 1 : end;
}

function applyEdits(code, edits) {
  const ordered = [...edits].sort((a, b) => b.start - a.start || b.order - a.order);
  let out = code;
  for (const edit of ordered) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

export function stripContractsSource(id, code, options = {}) {
  const file = normalizeId(id);
  if (!CONTRACT_DIST.test(file)) return null;
  const { program, errors } = parseSync(file, code);
  if (errors.length > 0) return null;

  const stripInput = options.stripInput !== false;
  const edits = [];

  if (PROCEDURE_RUNTIME.test(file)) {
    for (const stmt of program.body) {
      const fn = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
      if (fn?.type !== 'FunctionDeclaration' || fn.id?.name !== 'defineProcedure') continue;
      const param = fn.params[0]?.type === 'Identifier' ? fn.params[0].name : 'record';
      edits.push({ start: fn.body.start, end: fn.body.end, text: `{ return ${param}; }`, order: 1 });
    }
  }

  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
    if (decl?.type !== 'VariableDeclaration') continue;
    for (const item of decl.declarations) {
      if (!item.init || !hasTopLevelCall(item.init) || hasTopLevelAwait(item.init)) continue;
      edits.push({ start: item.init.start, end: item.init.start, text: '/*#__PURE__*/ (() => (', order: 0 });
      edits.push({ start: item.init.end, end: item.init.end, text: '))()', order: 2 });
    }
  }

  walk(program, (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'defineProcedure') return;
    const arg = node.arguments[0];
    if (arg?.type !== 'ObjectExpression') return;
    const procName = procedureNameOf(arg);
    const dropInput = stripInput && (procName === null || !KEEP_INPUT_PROCEDURES.has(procName));
    for (const prop of arg.properties) {
      const key = propKeyName(prop);
      if (key === null) continue;
      if (!STRIPPED_METADATA.has(key) && !(dropInput && key === 'input')) continue;
      edits.push({ start: prop.start, end: endWithTrailingComma(code, prop.end), text: '', order: 1 });
    }
  });

  if (edits.length === 0) return null;
  return applyEdits(code, edits);
}

export function stripContracts(env = process.env) {
  const enabled = env.INTAFACED_STRIP_CONTRACTS !== '0';
  return {
    name: 'intafaced-strip-contracts',
    apply: 'build',
    transform(code, id) {
      if (!enabled || this.environment?.config.consumer === 'server') return null;
      const next = stripContractsSource(id, code);
      return next === null ? null : { code: next, map: null };
    },
  };
}
