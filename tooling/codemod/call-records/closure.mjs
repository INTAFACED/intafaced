import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { bindingOf, freeNames, load, resolveRelative, text, walk } from './ast.mjs';
import { packageRefusal, typeParametersIn } from './outside.mjs';

const GLOBALS = new Set([
  'const',
  'undefined',
  'Infinity',
  'NaN',
  'Number',
  'String',
  'Boolean',
  'BigInt',
  'Symbol',
  'Object',
  'Array',
  'Math',
  'Date',
  'JSON',
  'RegExp',
  'Error',
  'Set',
  'Map',
  'Record',
  'Readonly',
  'Partial',
  'Pick',
  'Omit',
  'ReadonlyArray',
  'Exclude',
  'Extract',
  'NonNullable',
  'ReturnType',
  'Parameters',
  'Promise',
  'URL',
  'isFinite',
  'parseInt',
  'parseFloat',
  'encodeURIComponent',
]);

let contractsIndex;
export function contractsExports(repo) {
  if (contractsIndex) return contractsIndex;
  contractsIndex = new Map();
  const dir = join(repo, 'packages/contracts/src');
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.ts') || f.endsWith('.test.ts') || f.endsWith('.d.ts') || f === 'index.ts') continue;
    const src = readFileSync(join(dir, f), 'utf8');
    for (const m of src.matchAll(/^export (?:const|function|class|enum|type|interface|let) ([A-Za-z_$][\w$]*)/gm))
      if (!contractsIndex.has(m[1])) contractsIndex.set(m[1], join(dir, f));
  }
  return contractsIndex;
}

function subpathFile(repo, from, name) {
  const sub = from.slice('@intafaced/contracts/'.length);
  if (!sub || from === '@intafaced/contracts') return undefined;
  const file = join(repo, 'packages/contracts/src', `${sub}.ts`);
  if (!existsSync(file)) return undefined;
  const declares = new RegExp(`^export (?:const|function|class|enum|type|interface|let) ${name.replace(/\$/g, '\\$')}\\b`, 'm');
  return declares.test(readFileSync(file, 'utf8')) ? file : undefined;
}

const unsafeCache = new Map();
function nodeOnly(file, seen = new Set()) {
  if (unsafeCache.has(file)) return unsafeCache.get(file);
  if (seen.has(file)) return false;
  seen.add(file);
  const src = readFileSync(file, 'utf8');
  let bad = /from ['"]node:|import\(['"]node:/.test(src);
  if (!bad)
    for (const m of src.matchAll(/^import (?!type)[^;]*? from ['"](\.[^'"]+)['"]/gm)) {
      const next = resolveRelative(file, m[1]);
      if (next && nodeOnly(next, seen)) {
        bad = true;
        break;
      }
    }
  unsafeCache.set(file, bad);
  return bad;
}

export function closureOf(repo, roots) {
  const moved = new Map();
  const order = [];
  const fromContracts = new Map();
  const fromPackages = new Map();
  const problems = [];
  const visiting = new Set();
  const index = contractsExports(repo);
  const addPkg = (spec, line) => {
    if (!fromPackages.has(spec)) fromPackages.set(spec, new Set());
    fromPackages.get(spec).add(line);
  };
  const visit = (p, node, where) => {
    const own = typeParametersIn(node);
    for (const [name, use] of freeNames(p, node)) {
      if (own.has(name)) continue;
      if (name === 'z') {
        const b = bindingOf(p, use, name);
        if (b.kind !== 'import' || b.from !== 'zod') problems.push(`${where}: z is not zod's`);
        continue;
      }
      const b = bindingOf(p, use, name);
      if (b.kind === 'global') {
        if (name === 'process')
          problems.push(
            `${where}: reads process.env, so its schema changes with the service's settings: a record takes one schema; write it with the setting's field optional and refuse in the handler`,
          );
        else if (!GLOBALS.has(name)) problems.push(`${where}: ${name} is not declared anywhere it can be read`);
        continue;
      }
      if (b.kind === 'param') {
        problems.push(`${where}: ${name} is a function parameter, so the schema is built per call`);
        continue;
      }
      if (b.kind === 'import') {
        viaImport(p, name, b, where);
        continue;
      }
      take(p, name, b);
    }
  };
  const viaImport = (p, name, b, where) => {
    const from = b.from;
    if (from === '@intafaced/contracts' || from.startsWith('@intafaced/contracts/')) {
      const file = subpathFile(repo, from, b.imported) ?? index.get(b.imported);
      if (!file) problems.push(`${where}: ${b.imported} from ${from} not found in contracts' files`);
      else if (nodeOnly(file)) inlineOrRefuse(p, name, file, b.imported);
      else fromContracts.set(name, { file, imported: b.imported, typeOnly: b.typeOnly });
      return;
    }
    const file = from.startsWith('.') ? resolveRelative(p.file, from) : null;
    if (!file) {
      const refused = from.startsWith('.') ? 'which does not resolve' : packageRefusal(repo, from);
      if (refused) problems.push(`${where}: ${name} comes from ${from}, ${refused}`);
      else addPkg(from, b.imported === name ? name : `${b.imported} as ${name}`);
      return;
    }
    const q = load(file);
    const target = topLevel(q, b.imported);
    if (target) {
      if (b.imported !== name) problems.push(`${where}: ${b.imported} is imported as ${name}`);
      take(q, b.imported, target);
      return;
    }
    const again = reExport(q, b.imported);
    if (!again) problems.push(`${where}: ${b.imported} is not a declaration in ${relative(repo, file)}`);
    else if (again.kind === 'import') viaImport(q, name, { ...again, typeOnly: b.typeOnly || again.typeOnly }, where);
    else if (again.local !== name) problems.push(`${where}: ${again.local} is re-exported as ${name}`);
    else take(q, again.local, again.target);
  };
  const inlineOrRefuse = (p, name, file, imported) => {
    const q = load(file);
    const t = topLevel(q, imported);
    const init = t?.declarator?.init;
    const list = init?.type === 'TSAsExpression' ? init.expression : init;
    if (list?.type === 'ArrayExpression' && list.elements.every((e) => e?.type === 'Literal')) {
      const key = `${file}#${imported}`;
      if (!moved.has(key)) {
        moved.set(key, {
          name,
          text: `/** ${imported} in contracts' \`${relative(join(repo, 'packages/contracts/src'), file)}\`, written out: that file is not browser-safe. */\nconst ${name} = ${text(q, init)};`,
          inline: true,
        });
        order.push(key);
      }
      return;
    }
    problems.push(`${relative(repo, p.file)}: ${imported} lives in ${relative(repo, file)}, which the browser can't load`);
  };
  const take = (q, name, b) => {
    const key = `${q.file}#${name}`;
    if (moved.has(key) || visiting.has(key)) return;
    if (b.kind !== 'var' && b.kind !== 'function' && b.kind !== 'type' && b.kind !== 'other') {
      problems.push(`${relative(repo, q.file)}: ${name} is a ${b.kind}`);
      return;
    }
    visiting.add(key);
    const node = b.kind === 'var' ? b.declarator : b.declaration;
    visit(q, node, `${relative(repo, q.file)}#${name}`);
    visiting.delete(key);
    moved.set(key, { name, q, binding: b, text: declText(q, b) });
    order.push(key);
  };
  for (const { p, node, where } of roots) if (node) visit(p, node, where);
  for (const key of order.filter((k) => fromContracts.has(moved.get(k).name) && !moved.get(k).inline)) {
    const m = moved.get(key);
    const c = fromContracts.get(m.name);
    if (declaresSame(c.file, c.imported, m.text.replace(new RegExp(`\\b${m.name}\\b`), c.imported))) {
      moved.delete(key);
      order.splice(order.indexOf(key), 1);
    } else problems.push(`${key}: ${m.name} clashes with another ${m.name} the record imports from ${relative(repo, c.file)}`);
  }
  const names = new Map();
  for (const key of order) {
    const m = moved.get(key);
    if (names.has(m.name) && names.get(m.name) !== key)
      problems.push(`two declarations named ${m.name} move (${names.get(m.name)} and ${key})`);
    names.set(m.name, key);
  }
  return { moved: order.map((k) => moved.get(k)), fromContracts, fromPackages, problems };
}

function reExport(q, name) {
  for (const stmt of q.program.body) {
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.declaration) continue;
    for (const sp of stmt.specifiers ?? []) {
      if ((sp.exported.name ?? sp.exported.value) !== name) continue;
      const local = sp.local.name ?? sp.local.value;
      const typeOnly = stmt.exportKind === 'type' || sp.exportKind === 'type';
      if (stmt.source) return { kind: 'import', from: stmt.source.value, imported: local, typeOnly };
      const b = bindingOf(q, stmt, local);
      if (b.kind === 'import') return { ...b, typeOnly: typeOnly || b.typeOnly };
      const target = topLevel(q, local);
      return target ? { local, target } : null;
    }
  }
  return null;
}

function topLevel(q, name) {
  for (const stmt of q.program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' && stmt.declaration ? stmt.declaration : stmt;
    if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations)
        if (d.id.type === 'Identifier' && d.id.name === name)
          return { kind: 'var', declarator: d, statement: stmt, declaration: decl, exported: stmt !== decl };
    } else if (
      decl.id?.name === name &&
      /^(FunctionDeclaration|TSTypeAliasDeclaration|TSInterfaceDeclaration|TSEnumDeclaration|ClassDeclaration)$/.test(decl.type)
    ) {
      return {
        kind: decl.type === 'FunctionDeclaration' ? 'function' : /^TS(TypeAlias|Interface)/.test(decl.type) ? 'type' : 'other',
        statement: stmt,
        declaration: decl,
        exported: stmt !== decl,
      };
    }
  }
  return undefined;
}

function declText(q, b) {
  const doc = (() => {
    const before = q.src.slice(
      0,
      (b.kind === 'var' && b.declaration.declarations.length === 1 ? b.statement : b.kind === 'var' ? b.declarator : b.statement).start,
    );
    const m = /(\/\*\*(?:(?!\*\/)[\s\S])*\*\/)\s*$/.exec(before);
    return m ? `${m[1]}\n` : '';
  })();
  if (b.kind === 'var') return `${doc}export ${b.declaration.kind} ${text(q, b.declarator)};`;
  return `${doc}export ${text(q, b.declaration)}`;
}

export function declaresSame(file, name, text) {
  if (!existsSync(file)) return false;
  const q = load(file);
  const b = topLevel(q, name);
  return !!b && asWritten(declText(q, b)) === asWritten(text);
}

export function asWritten(text) {
  return text
    .replace(/^\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function usedOutside(p, name, ranges) {
  let used = false;
  walk(p.program, (n, parent) => {
    if (used) return false;
    if (ranges.some((r) => n.start >= r.start && n.end <= r.end)) return false;
    if (
      n.type === 'JSXIdentifier' &&
      n.name === name &&
      parent?.type !== 'JSXAttribute' &&
      !(parent?.type === 'JSXMemberExpression' && parent.property === n)
    ) {
      used = true;
      return;
    }
    if (n.type !== 'Identifier' || n.name !== name) return;
    if (parent?.type === 'MemberExpression' && parent.property === n && !parent.computed) return;
    if (parent?.type === 'Property' && parent.key === n && !parent.computed && !parent.shorthand) return;
    if (parent?.type === 'VariableDeclarator' && parent.id === n) return;
    if (/^(ImportSpecifier|ImportDefaultSpecifier|ImportNamespaceSpecifier)$/.test(parent?.type ?? '')) return;
    if (parent?.type === 'ExportSpecifier' && parent.local !== n) return;
    if (parent?.type === 'FunctionDeclaration' && parent.id === n) return;
    if (/^TS(TypeAlias|Interface|Enum)Declaration$/.test(parent?.type ?? '') && parent.id === n) return;
    used = true;
  });
  return used;
}
