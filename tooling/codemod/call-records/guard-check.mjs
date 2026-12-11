import { bindingOf, resolveRelative } from './ast.mjs';

export function checkedUse(p, node) {
  if (node?.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return undefined;
  if (node.callee.computed || node.callee.property.name !== 'use' || node.arguments.length !== 1) return undefined;
  const fn = node.arguments[0];
  if (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression') return undefined;
  const [param] = fn.params;
  if (fn.params.length !== 1 || param.type !== 'ObjectPattern') return undefined;
  const names = param.properties.map((x) => (x.type === 'Property' && x.shorthand ? x.key.name : undefined));
  if (names.length !== 2 || !names.includes('ctx') || !names.includes('next')) return undefined;
  if (fn.body.type !== 'BlockStatement' || fn.body.body.length !== 2) return undefined;
  const [first, last] = fn.body.body;
  let call = first.type === 'ExpressionStatement' ? first.expression : undefined;
  if (call?.type === 'AwaitExpression') call = call.argument;
  if (call?.type !== 'CallExpression' || call.callee.type !== 'Identifier') return undefined;
  if (call.arguments.length !== 1 || call.arguments[0].type !== 'Identifier' || call.arguments[0].name !== 'ctx') return undefined;
  const ret = last.type === 'ReturnStatement' ? last.argument : undefined;
  if (ret?.type !== 'CallExpression' || ret.callee.type !== 'Identifier' || ret.callee.name !== 'next' || ret.arguments.length)
    return undefined;
  const name = call.callee.name;
  const b = bindingOf(p, call.callee, name);
  if (b.kind === 'import') {
    const file = resolveRelative(p.file, b.from);
    return file ? { base: node.callee.object, check: { name: b.imported, file, exported: true } } : undefined;
  }
  if (b.kind !== 'function' && b.kind !== 'var') return undefined;
  return { base: node.callee.object, check: { name, file: p.file, exported: b.exported } };
}

export function optionCheck(p, ident) {
  const b = bindingOf(p, ident, ident.name);
  if (b.kind === 'import') {
    const file = resolveRelative(p.file, b.from);
    return file && b.imported === ident.name ? { name: ident.name, file, exported: true } : undefined;
  }
  if (b.kind !== 'function' && b.kind !== 'var') return undefined;
  return { name: ident.name, file: p.file, exported: b.exported, names: [{ name: ident.name, binding: b, at: ident }] };
}

export function withCheck(access, check) {
  if (!access.text.startsWith("{ caller: 'scope'") || /\bcheck: '/.test(access.text)) return undefined;
  return { ...access, text: `${access.text.slice(0, -2)}, check: '${check.name}' }`, check };
}

export function partsFor(readers, file, guard, readerOf) {
  if (guard.check?.inline) {
    const reader = readerOf();
    if (!reader || guard.check.file !== file) return undefined;
    return {
      name: `{ refusalOf: ${reader.name}, checks: { ${guard.check.name}: ${guard.check.inline} } }`,
      file,
      imports: reader.file === file ? [] : [{ file: reader.file, name: reader.name }],
    };
  }
  const declared = readers.find((r) => r.parts && r.file === file);
  if (declared) return declared;
  const check = guard.check;
  const reader = readerOf();
  if (!check || !reader || (!check.exported && check.file !== file)) return undefined;
  const imports = [
    ...(reader.file === file ? [] : [{ file: reader.file, name: reader.name }]),
    ...(check.file === file ? [] : [{ file: check.file, name: check.name }]),
  ];
  return { name: `{ refusalOf: ${reader.name}, checks: { ${check.name} } }`, file, imports };
}
