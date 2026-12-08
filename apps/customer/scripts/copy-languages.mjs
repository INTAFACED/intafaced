import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseSync } from 'vite';

/**
 * Every customer copy file carries its English and, beside it, each language it is written in (shared/i18n.tsx
 * `defineCopy(namespace, en, { es, fr })`), so every visitor downloaded every language. In a build this takes each
 * language out of the copy files and puts it beside the script file the copy lands in: `index-abc.js` gets
 * `copy-es-<hash>.js` and `copy-fr-<hash>.js`, and a line at its end tells shared/i18n.tsx where they are, so only a
 * person who reads Spanish fetches the Spanish, and only for the parts of the app the page loaded. In each copy file,
 * `defineCopy(namespace, en, { es, fr })` becomes `defineCopy(namespace, en, {}, { es: [...], fr: [...] })`, the last
 * argument naming the keys each language left in English, so the languages on offer and how much of each is written
 * read the same before its file arrives.
 *
 * Only what is plain text moves: a dictionary written inline, or a top-level `const` named nowhere else, holding only
 * strings and objects of strings. Any other copy file keeps its languages where they are. Tests and `vite dev` see the
 * copy files as written.
 */

/** The name shared/i18n.tsx answers to: each script file with copy in it calls it with its language files. */
const COPY_FILES = 'intafaced.copy-files';

const unwrap = (node) => {
  while (node && ['TSAsExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression'].includes(node.type)) node = node.expression;
  return node;
};

/** The value of a node that is only text: a string, a template with no `${}`, or an object of those. Else undefined. */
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

/** The keys of an object written out key by key, with no spread or computed key. */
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
  if (Array.isArray(node)) return node.forEach((one) => walk(one, visit));
  if (typeof node.type === 'string') visit(node);
  for (const key in node) if (key !== 'parent') walk(node[key], visit);
}

/**
 * One copy file's languages and the edits that take them out: `{ namespace, languages: { es: {...} }, late, edits }` for
 * each `defineCopy` whose languages can move. Edits are `[start, end, text]` in the source's own offsets.
 */
function splitCopy(file, code) {
  const { program, errors } = parseSync(file, code);
  if (errors.length) return [];
  const consts = new Map();
  for (const statement of program.body) {
    if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const' || statement.declarations.length !== 1) continue;
    const [one] = statement.declarations;
    if (one.id.type === 'Identifier') consts.set(one.id.name, { statement, init: one.init });
  }
  const named = new Map();
  walk(program, (node) => {
    if (node.type === 'Identifier') named.set(node.name, (named.get(node.name) ?? 0) + 1);
  });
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
        // Named only where it is declared and here (twice here when written `{ es }`): taking it out breaks nothing else.
        if (!held || named.get(value.name) !== (p.shorthand ? 3 : 2)) return;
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

/**
 * The copy file with its movable languages taken out. Each cut keeps its line breaks, so every line after it keeps its
 * number and the build's source maps (the journeys' reach recorder reads them) still point at the right lines.
 */
function withoutLanguages(code, splits) {
  const edits = splits.flatMap((one) => one.edits).sort((a, b) => b[0] - a[0]);
  for (const [start, end, text] of edits) {
    const breaks = code.slice(start, end).split('\n').length - 1;
    code = code.slice(0, start) + text + '\n'.repeat(breaks) + code.slice(end);
  }
  return code;
}

/**
 * The text an area of labels holds: a top-level `const` (exported or not) whose value, maybe wrapped in `areaCopy(...)`,
 * is `{ en: {...}, es: {...}, ... }`, every part plain text. Its languages move with the catalog that gathers them
 * (`gatheredSplits`), and each is cut to `{}` here. Keyed by its name.
 */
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

/** The file a relative import names, as Vite finds it (`.ts`, `.tsx`, or the folder's index), from `files` or the disk. */
function resolveFrom(file, from, files) {
  if (!from.startsWith('.')) return undefined;
  const base = join(file, '..', from);
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(
    (one) => files.has(one) || (existsSync(one) && !statSync(one).isDirectory()),
  );
}

/**
 * A catalog gathered from areas of labels (app/navigation-copy.ts): `defineCopy(ns, messages, { es: { ...a.es, ...b.es },
 * ... })`, where `messages` is `{ ...a.en, ...b.en }` and each area is plain text (`areasOf`) in this file or one it
 * imports. Each language moves to the file beside the catalog's script, as splitCopy's do; each area's languages are
 * cut where they are written. All or nothing: one part that is not plain text keeps every language where it is.
 * `files` holds each file's source by path; the result holds, by path, the splits to apply there.
 */
function gatheredSplits(files) {
  const out = new Map();
  const parsed = new Map();
  const parse = (file) => {
    if (!parsed.has(file)) {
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
    /** The area `name` points at, from this file or the one it imports it from: `{ file, area }`, else undefined. */
    const areaFor = (name) => {
      if (here.areas.has(name)) return { file, area: here.areas.get(name) };
      const link = imported.get(name);
      const there = link && resolveFrom(file, link.from, files);
      const area = there && parse(there)?.areas.get(link.name);
      return area ? { file: there, area } : undefined;
    };
    /** `{ ...a.<language>, ...b.<language> }`: the areas it spreads, in order, else undefined. */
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
      // Each area is cut once, in its own file, whichever catalogs gather it.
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

/** Each copy file under `src` whose languages can move, by its path. */
function copySplits(src) {
  const splits = new Map();
  if (!existsSync(src)) return splits;
  const files = new Map();
  for (const file of copyFiles(src)) {
    const code = readFileSync(file, 'utf8');
    files.set(file, code);
    if (!code.includes('defineCopy(')) continue;
    const found = splitCopy(file, code);
    if (found.length) splits.set(file, found);
  }
  for (const [file, found] of gatheredSplits(files))
    splits.set(file, [...(splits.get(file) ?? []), ...found.map((one) => ({ ...one, source: files.get(file) }))]);
  return splits;
}

/**
 * The language files for one script file, from the copy files in it: `{ files: { es: [name, source] }, namespaces }`, or
 * null when it holds no copy that moved. A file's name carries a hash of its text, as the build's own files do.
 */
function languageFiles(moduleIds, splits) {
  const tables = {};
  const namespaces = [];
  for (const id of moduleIds) {
    for (const one of splits.get(id) ?? []) {
      if (!one.namespace) continue; // an area's cut: its text moves with the catalog that gathers it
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

/**
 * The line a script file ends with: each language's file, beside it, with a loader that names it in plain text (so no
 * file of the app's own source holds an import of a computed address), and the catalogs it holds.
 */
function languageLine({ files, namespaces }) {
  const loaders = Object.entries(files).map(
    ([language, [name]]) => `${JSON.stringify(language)}: [${JSON.stringify(name)}, () => import(${JSON.stringify('./' + name)})]`,
  );
  return `\nglobalThis[Symbol.for(${JSON.stringify(COPY_FILES)})]?.({ ${loaders.join(', ')} }, ${JSON.stringify(namespaces)});\n`;
}

/** The Vite plugin. Only a build moves anything. */
export function copyLanguages() {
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
    buildStart() {
      if (moving) splits = copySplits(src);
    },
    transform(code, id) {
      if (!moving || !splits.has(id)) return null;
      // A gathered catalog's splits (gatheredSplits) read other files, so they apply only to the source they were read from.
      const found = [...splitCopy(id, code), ...splits.get(id).filter((one) => one.source === code)];
      return found.length ? { code: withoutLanguages(code, found), map: null } : null;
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
