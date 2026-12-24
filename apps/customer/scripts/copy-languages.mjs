import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { parseSync } from 'vite';

const COPY_FILES = 'intafaced.copy-files';

const unwrap = (node) => {
  while (node && ['TSAsExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression'].includes(node.type)) node = node.expression;
  return node;
};

function textOf(node) {
  node = unwrap(node);
  if (!node) return undefined;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  if (node.type !== 'ObjectExpression') return undefined;
  const out = {};
  for (const p of node.properties) {
    if (p.type !== 'Property' || p.computed || p.kind !== 'init') return undefined;
    const key = p.key.type === 'Identifier' ? p.key.name : p.key.value;
    const value = textOf(p.value);
    if (typeof key !== 'string' || value === undefined) return undefined;
    out[key] = value;
  }
  return out;
}

function keysOf(node) {
  node = unwrap(node);
  if (node?.type !== 'ObjectExpression') return undefined;
  const keys = [];
  for (const p of node.properties) {
    if (p.type !== 'Property' || p.computed) return undefined;
    keys.push(p.key.type === 'Identifier' ? p.key.name : String(p.key.value));
  }
  return keys;
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) walk(node[i], visit);
    return;
  }
  if (typeof node.type === 'string') visit(node);
  for (const key in node) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const child = node[key];
    if (child && typeof child === 'object') walk(child, visit);
  }
}

function splitCopy(file, code) {
  const { program, errors } = parseSync(file, code);
  if (errors.length) return [];
  const consts = new Map();
  for (const statement of program.body) {
    if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const' || statement.declarations.length !== 1) continue;
    const [one] = statement.declarations;
    if (one.id.type === 'Identifier') consts.set(one.id.name, { statement, init: one.init });
  }
  let named;
  const countIdentifier = (name) => {
    if (!named) {
      named = new Map();
      walk(program, (node) => {
        if (node.type === 'Identifier') named.set(node.name, (named.get(node.name) ?? 0) + 1);
      });
    }
    return named.get(name);
  };
  const found = [];
  walk(program, (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'defineCopy') return;
    const [namespace, en, written, ...rest] = node.arguments;
    if (namespace?.type !== 'Literal' || typeof namespace.value !== 'string' || !written || rest.length) return;
    const english = unwrap(en)?.type === 'Identifier' ? consts.get(unwrap(en).name)?.init : en;
    const keys = keysOf(english);
    const dictionaries = unwrap(written);
    if (!keys || dictionaries.type !== 'ObjectExpression') return;
    const languages = {};
    const edits = [];
    for (const p of dictionaries.properties) {
      if (p.type !== 'Property' || p.computed) return;
      const language = p.key.type === 'Identifier' ? p.key.name : p.key.value;
      const value = unwrap(p.value);
      let text = textOf(value);
      if (value.type === 'Identifier') {
        const held = consts.get(value.name);
        if (!held || countIdentifier(value.name) !== (p.shorthand ? 3 : 2)) return;
        text = textOf(held.init);
        edits.push([held.statement.start, held.statement.end, '']);
      }
      if (text === undefined || typeof text !== 'object') return;
      languages[language] = text;
    }
    if (!Object.keys(languages).length) return;
    const late = Object.fromEntries(
      Object.entries(languages).map(([language, text]) => [language, keys.filter((key) => !Object.hasOwn(text, key))]),
    );
    edits.push([written.start, written.end, `{}, ${JSON.stringify(late)}`]);
    found.push({ namespace: namespace.value, languages, late, edits });
  });
  return found;
}

function withoutLanguages(code, splits) {
  const edits = splits.flatMap((one) => one.edits).sort((a, b) => b[0] - a[0]);
  for (const [start, end, text] of edits) {
    const breaks = code.slice(start, end).split('\n').length - 1;
    code = code.slice(0, start) + text + '\n'.repeat(breaks) + code.slice(end);
  }
  return code;
}

function areasOf(program) {
  const areas = new Map();
  for (const top of program.body) {
    const statement = top.type === 'ExportNamedDeclaration' ? top.declaration : top;
    if (statement?.type !== 'VariableDeclaration' || statement.kind !== 'const' || statement.declarations.length !== 1) continue;
    const [one] = statement.declarations;
    let init = unwrap(one.init);
    if (
      init?.type === 'CallExpression' &&
      init.callee.type === 'Identifier' &&
      init.callee.name === 'areaCopy' &&
      init.arguments.length === 1
    )
      init = unwrap(init.arguments[0]);
    if (one.id.type !== 'Identifier' || init?.type !== 'ObjectExpression') continue;
    const parts = {};
    const cuts = {};
    let plain = true;
    for (const p of init.properties) {
      const text = p.type === 'Property' && !p.computed ? textOf(p.value) : undefined;
      if (text === undefined || typeof text !== 'object') {
        plain = false;
        break;
      }
      const language = p.key.type === 'Identifier' ? p.key.name : p.key.value;
      parts[language] = text;
      if (language !== 'en') cuts[language] = [p.value.start, p.value.end, '{}'];
    }
    if (plain && parts.en) areas.set(one.id.name, { parts, cuts });
  }
  return areas;
}

function resolveFrom(file, from, files) {
  if (!from.startsWith('.')) return undefined;
  const base = join(file, '..', from);
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(
    (one) => files.has(one) || (existsSync(one) && !statSync(one).isDirectory()),
  );
}

function gatheredSplits(files, parsedFiles) {
  const out = new Map();
  const parsed = new Map();
  const parse = (file) => {
    if (!parsed.has(file)) {
      if (parsedFiles) parsedFiles.add(file);
      const code = files.get(file) ?? (existsSync(file) ? readFileSync(file, 'utf8') : undefined);
      const result = code === undefined ? undefined : parseSync(file, code);
      parsed.set(file, result && !result.errors.length ? { code, program: result.program, areas: areasOf(result.program) } : undefined);
    }
    return parsed.get(file);
  };
  for (const [file, code] of files) {
    if (!code.includes('defineCopy(') || !code.includes('...')) continue;
    const here = parse(file);
    if (!here) continue;
    const imported = new Map();
    const consts = new Map();
    for (const top of here.program.body) {
      if (top.type === 'ImportDeclaration')
        for (const s of top.specifiers)
          if (s.type === 'ImportSpecifier')
            imported.set(s.local.name, { from: top.source.value, name: s.imported.name ?? s.imported.value });
      const statement = top.type === 'ExportNamedDeclaration' ? top.declaration : top;
      if (
        statement?.type === 'VariableDeclaration' &&
        statement.declarations.length === 1 &&
        statement.declarations[0].id.type === 'Identifier'
      )
        consts.set(statement.declarations[0].id.name, statement.declarations[0].init);
    }
    const areaFor = (name) => {
      if (here.areas.has(name)) return { file, area: here.areas.get(name) };
      const link = imported.get(name);
      const there = link && resolveFrom(file, link.from, files);
      const area = there && parse(there)?.areas.get(link.name);
      return area ? { file: there, area } : undefined;
    };
    const spreads = (node, language) => {
      node = unwrap(node);
      if (node?.type !== 'ObjectExpression' || !node.properties.length) return undefined;
      const found = [];
      for (const p of node.properties) {
        const of = p.type === 'SpreadElement' ? unwrap(p.argument) : undefined;
        if (of?.type !== 'MemberExpression' || of.computed || of.object.type !== 'Identifier' || of.property.name !== language)
          return undefined;
        const area = areaFor(of.object.name);
        if (!area) return undefined;
        found.push(area);
      }
      return found;
    };
    walk(here.program, (node) => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'defineCopy') return;
      const [namespace, en, written, ...rest] = node.arguments;
      if (namespace?.type !== 'Literal' || typeof namespace.value !== 'string' || !written || rest.length) return;
      const english = spreads(unwrap(en)?.type === 'Identifier' ? consts.get(unwrap(en).name) : en, 'en');
      const dictionaries = unwrap(written);
      if (!english || dictionaries?.type !== 'ObjectExpression') return;
      const keys = english.flatMap(({ area }) => Object.keys(area.parts.en));
      const languages = {};
      const used = new Set(english);
      for (const p of dictionaries.properties) {
        if (p.type !== 'Property' || p.computed) return;
        const language = p.key.type === 'Identifier' ? p.key.name : p.key.value;
        const areas = spreads(p.value, language);
        if (!areas || areas.some(({ area }) => !area.parts[language])) return;
        languages[language] = Object.assign({}, ...areas.map(({ area }) => area.parts[language]));
        for (const one of areas) used.add(one);
      }
      if (!Object.keys(languages).length) return;
      const late = Object.fromEntries(
        Object.entries(languages).map(([language, text]) => [language, keys.filter((key) => !Object.hasOwn(text, key))]),
      );
      const add = (path, split) => out.set(path, [...(out.get(path) ?? []), split]);
      add(file, { namespace: namespace.value, languages, late, edits: [[written.start, written.end, `{}, ${JSON.stringify(late)}`]] });
      const cut = new Set();
      for (const { file: at, area } of used)
        if (!cut.has(area)) {
          cut.add(area);
          add(at, { namespace: null, languages: {}, late: {}, edits: Object.keys(languages).map((language) => area.cuts[language]) });
        }
    });
  }
  return out;
}

const COPY_FILE = /\.tsx?$/;
const NOT_COPY = /\.test\.|\.test-util\.|\/shared\/i18n\.tsx$/;

function copyFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...copyFiles(path));
    else if (COPY_FILE.test(entry.name) && !NOT_COPY.test(path)) out.push(path);
  }
  return out;
}

function buildSplits(files, depFiles) {
  const splits = new Map();
  for (const [file, code] of files) {
    if (!code.includes('defineCopy(')) continue;
    if (depFiles) depFiles.add(file);
    const found = splitCopy(file, code);
    if (found.length)
      splits.set(
        file,
        found.map((one) => ({ ...one, source: code, direct: true })),
      );
  }
  for (const [file, found] of gatheredSplits(files, depFiles)) {
    if (depFiles) depFiles.add(file);
    splits.set(file, [...(splits.get(file) ?? []), ...found.map((one) => ({ ...one, source: files.get(file), direct: false }))]);
  }
  return splits;
}

const READ_CONCURRENCY = 64;
const CACHE_VERSION = 1;

function fileSig(file) {
  try {
    const st = statSync(file, { bigint: true });
    return `${st.size}:${st.mtimeNs}:${st.ctimeNs}:${st.ino}`;
  } catch {
    return null;
  }
}

function loadCopyCache(cacheFile) {
  try {
    const parsed = JSON.parse(readFileSync(cacheFile, 'utf8'));
    if (parsed && parsed.version === CACHE_VERSION && parsed.deps && parsed.nonDeps && parsed.splits) return parsed;
  } catch {}
  return null;
}

function saveCopyCache(cacheFile, data) {
  const tmp = `${cacheFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(tmp, JSON.stringify({ version: CACHE_VERSION, ...data }));
    renameSync(tmp, cacheFile);
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {}
  }
}

async function copySplitsAsync(src) {
  if (!existsSync(src)) return new Map();
  const list = copyFiles(src);
  const cacheFile = existsSync(join(src, '..', 'node_modules'))
    ? join(src, '..', 'node_modules', '.cache', 'intafaced-copy-languages.json')
    : null;
  const sigs = new Map();
  if (cacheFile) {
    for (const file of list) {
      const sig = fileSig(file);
      if (sig !== null) sigs.set(file, sig);
    }
  }
  const cached = cacheFile ? loadCopyCache(cacheFile) : null;
  if (cached) {
    let depsValid = true;
    for (const [dep, oldSig] of Object.entries(cached.deps)) {
      if (sigs.get(dep) !== oldSig) {
        depsValid = false;
        break;
      }
    }
    if (depsValid) {
      const toCheck = [];
      for (const [file, sig] of sigs) {
        if (Object.hasOwn(cached.deps, file)) continue;
        if (cached.nonDeps[file] !== sig) toCheck.push(file);
      }
      let clean = true;
      for (const file of toCheck) {
        const code = await readFile(file, 'utf8');
        if (code.includes('defineCopy(')) {
          clean = false;
          break;
        }
      }
      if (clean) {
        const out = new Map();
        const splitEntries = Object.entries(cached.splits);
        const sources = await Promise.all(splitEntries.map(([file]) => readFile(file, 'utf8')));
        for (let i = 0; i < splitEntries.length; i++) {
          const [file, items] = splitEntries[i];
          const source = sources[i];
          out.set(
            file,
            items.map((one) => ({ ...one, source })),
          );
        }
        if (toCheck.length > 0) {
          const nonDeps = {};
          for (const [file, sig] of sigs) if (!Object.hasOwn(cached.deps, file)) nonDeps[file] = sig;
          saveCopyCache(cacheFile, { deps: cached.deps, nonDeps, splits: cached.splits });
        }
        return out;
      }
    }
  }
  const codes = Array.from({ length: list.length });
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      codes[i] = await readFile(list[i], 'utf8');
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, list.length) }, worker));
  const files = new Map();
  for (let i = 0; i < list.length; i++) files.set(list[i], codes[i]);
  const depFiles = new Set();
  const splits = buildSplits(files, depFiles);
  if (cacheFile) {
    const deps = {};
    const nonDeps = {};
    for (const [file, sig] of sigs) {
      if (depFiles.has(file)) deps[file] = sig;
      else nonDeps[file] = sig;
    }
    const serializedSplits = {};
    for (const [file, items] of splits) {
      serializedSplits[file] = items.map(({ source: _source, ...rest }) => rest);
    }
    saveCopyCache(cacheFile, { deps, nonDeps, splits: serializedSplits });
  }
  return splits;
}

function languageFiles(moduleIds, splits) {
  const tables = {};
  const namespaces = [];
  for (const id of moduleIds) {
    for (const one of splits.get(id) ?? []) {
      if (!one.namespace) continue;
      namespaces.push(one.namespace);
      for (const [language, text] of Object.entries(one.languages)) (tables[language] ??= {})[one.namespace] = text;
    }
  }
  if (!namespaces.length) return null;
  const files = {};
  for (const [language, table] of Object.entries(tables)) {
    const source = `export default ${JSON.stringify(table)};`;
    files[language] = [`copy-${language}-${createHash('sha256').update(source).digest('base64url').slice(0, 10)}.js`, source];
  }
  return { files, namespaces };
}

function languageLine({ files, namespaces }) {
  const loaders = Object.entries(files).map(
    ([language, [name]]) => `${JSON.stringify(language)}: [${JSON.stringify(name)}, () => import(${JSON.stringify('./' + name)})]`,
  );
  return `\nglobalThis[Symbol.for(${JSON.stringify(COPY_FILES)})]?.({ ${loaders.join(', ')} }, ${JSON.stringify(namespaces)});\n`;
}

export function copyLanguages(options = {}) {
  const cache = options?.cache;
  let moving = false;
  let src = '';
  let splits = new Map();
  const emitted = new Map();
  return {
    name: 'copy-languages',
    enforce: 'pre',
    apply: 'build',
    configResolved(config) {
      moving = config.command === 'build';
      src = join(config.root, 'src') + '/';
    },
    async buildStart() {
      if (!moving) return;
      if (cache) {
        let pending = cache.get(src);
        if (!pending) {
          pending = copySplitsAsync(src);
          cache.set(src, pending);
        }
        splits = await pending;
      } else {
        splits = await copySplitsAsync(src);
      }
    },
    transform: {
      filter: { id: /\/apps\/customer\/src\/.+\.tsx?$/ },
      handler(code, id) {
        if (!moving || !splits.has(id)) return null;
        const entries = splits.get(id);
        const found = entries.every((one) => one.source === code)
          ? entries
          : [...splitCopy(id, code), ...entries.filter((one) => !one.direct && one.source === code)];
        return found.length ? { code: withoutLanguages(code, found), map: null } : null;
      },
    },
    renderChunk(code, chunk) {
      if (!moving || chunk.fileName.endsWith('.worker.js')) return null;
      const made = languageFiles(chunk.moduleIds, splits);
      if (!made) return null;
      const dir = chunk.fileName.includes('/') ? chunk.fileName.slice(0, chunk.fileName.lastIndexOf('/') + 1) : '';
      for (const [name, source] of Object.values(made.files)) emitted.set(dir + name, source);
      return { code: code + languageLine(made), map: null };
    },
    generateBundle() {
      for (const [fileName, source] of emitted) this.emitFile({ type: 'asset', fileName, source });
      emitted.clear();
    },
  };
}
