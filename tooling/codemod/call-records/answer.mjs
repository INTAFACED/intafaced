import { relative } from 'node:path';
import { bindingOf, keyedEntry, load, resolveRelative } from './ast.mjs';

const at = (repo, s) => `${relative(repo, s.file)}:${s.line}`;

function declarationOf(p, node, depth = 0) {
  if (!node || depth > 8) return { p, node };
  if (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression' || node.type === 'ParenthesizedExpression')
    return declarationOf(p, node.expression, depth + 1);
  if (node.type !== 'Identifier') return { p, node };
  const b = bindingOf(p, node, node.name);
  if (b.kind === 'var' && b.declaration?.kind === 'const' && b.declarator.init) return declarationOf(p, b.declarator.init, depth + 1);
  return { p, node };
}

function throughNamespace(p, node) {
  if (node?.type !== 'MemberExpression' || node.computed || node.object?.type !== 'Identifier' || node.property?.type !== 'Identifier')
    return { p, node };
  const b = bindingOf(p, node.object, node.object.name);
  const file = b.kind === 'import' && b.imported === '*' ? resolveRelative(p.file, b.from) : undefined;
  if (!file) return { p, node };
  const q = load(file);
  const name = node.property.name;
  for (const stmt of q.program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' && stmt.declaration ? stmt.declaration : undefined;
    if (decl?.type === 'VariableDeclaration')
      for (const d of decl.declarations) if (d.id.type === 'Identifier' && d.id.name === name) return { p: q, node: d.id };
    if (stmt.type === 'ExportNamedDeclaration' && !stmt.declaration && stmt.exportKind !== 'type')
      for (const sp of stmt.specifiers ?? [])
        if (
          (sp.exported.name ?? sp.exported.value) === name &&
          (sp.local.name ?? sp.local.value) === name &&
          sp.local.type === 'Identifier'
        )
          return { p: q, node: sp.local };
  }
  return { p, node };
}

function throughKeyedRead(p, node) {
  if (node?.type !== 'MemberExpression' || !node.computed || node.object?.type !== 'Identifier') return { p, node };
  const key = node.property?.type === 'Literal' && typeof node.property.value === 'string' ? node.property.value : undefined;
  if (!key) return { p, node };
  return keyedEntry(p, bindingOf(p, node.object, node.object.name), node.object.name, key) ?? { p, node };
}

export function answerFromCallers(repo, sites, { schemaOf, checksOf, itemOf = () => undefined }) {
  let taken;
  let first;
  for (const s of sites) {
    const item = s.schema || schemaOf(s) ? undefined : itemOf(s);
    const written = s.schema ?? (schemaOf(s) ? { p: load(s.file), node: schemaOf(s) } : item ? { p: load(s.file), node: item } : undefined);
    const named = written && throughNamespace(written.p, written.node);
    const own = named && { ...throughKeyedRead(named.p, named.node), ...(item ? { page: true } : {}) };
    if (!own)
      return {
        why: `${at(repo, s)} reads the answer ${s.reader ? 'with its own reader function' : 'unparsed'}, not a zod schema a record can take`,
      };
    const checks = checksOf(own.p, own.node);
    if (checks.length) return { why: `${at(repo, s)} parses it with a schema that is not pure zod (${checks.join(', ')})` };
    const d = declarationOf(own.p, own.node);
    const key = `${own.page ? 'page of ' : ''}${d.p.file}:${d.node.start}`;
    if (!taken) {
      taken = own;
      first = { s, key };
    } else if (first.key !== key)
      return { why: `${at(repo, first.s)} and ${at(repo, s)} parse it with different schemas: the record can take only one` };
  }
  return taken ? { output: taken } : { why: 'no caller parses the answer with a schema' };
}
