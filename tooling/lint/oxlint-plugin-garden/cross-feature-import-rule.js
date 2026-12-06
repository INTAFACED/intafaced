// garden/no-cross-feature-import: a feature exposes one entry, its folder's `index` file, and another feature imports only
// that entry. An import that reaches a file inside another feature ties the two together so that neither can move, split
// or change its inside alone. A feature is a folder directly under one of these roots, and two features are compared only
// within one root:
//   - apps/customer/src/features/<feature>/
//   - apps/admin/src/components/<area>/, apps/admin/src/lib/<area>/, apps/admin/src/app/(console)/<route>/
// A file directly in a root (`apps/admin/src/components/chip.tsx`) belongs to no feature, and a file outside every feature
// (a screen, `shared/`) is not judged. The import is resolved, not read as text: a relative path from the importing file,
// or the admin app's `@/` alias, is followed to the folder or file it names. `import`, `export … from`, `import('…')` and
// `typeof import('…')` count, type-only ones too; test files count like any other file. The entry is the feature's folder itself or its `index`
// file; `<feature>/index` deeper down is inside.
// Main holds none (tooling/shape/feature-entry.mjs rewrote the last to their entries): judged by the lint ratchet, each
// file's ceiling is main's zero and a file a change adds starts at zero (tooling/ci/lint-ratchet.mjs, tooling/lint/ratchet.json
// failInAddedFiles). `node tooling/lint/count-rule.mjs garden/no-cross-feature-import` prints any there are and where.
import { dirname, posix } from 'node:path';

// The app's src folder, and inside it the roots whose child folders are features.
const APP = /^(.*\/apps\/(customer|admin)\/src)\//u;
const ROOTS = { customer: ['features'], admin: ['components', 'lib', 'app/(console)'] };
const ENTRY = /^index(?:\.[cm]?[jt]sx?)?$/u;

/** The feature a resolved path lies in: { root, key, rest } with rest the path inside the feature folder, or undefined. */
function featureOf(src, roots, path) {
  for (const root of roots) {
    const base = `${src}/${root}/`;
    if (!path.startsWith(base)) continue;
    const [name, ...rest] = path.slice(base.length).split('/');
    // A file directly in the root is no feature; a feature folder is named by a path that goes on, or by the folder itself.
    if (!name || (rest.length === 0 && /\.[cm]?[jt]sx?$/u.test(name))) return undefined;
    return { root, key: `${root}/${name}`, rest: rest.join('/') };
  }
  return undefined;
}

const noCrossFeatureImport = {
  meta: { type: 'suggestion', docs: { description: "A feature imports another feature only through that feature's entry." } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    const app = APP.exec(file);
    if (!app) return {};
    const [, src, name] = app;
    const roots = ROOTS[name];
    const own = featureOf(src, roots, file);
    if (!own) return {};
    const check = (source) => {
      if (source?.type !== 'Literal' || typeof source.value !== 'string') return;
      const spec = source.value;
      let target;
      if (spec.startsWith('./') || spec.startsWith('../')) target = posix.join(dirname(file), spec);
      else if (spec.startsWith('@/')) target = posix.join(src, spec.slice(2));
      else return;
      const other = featureOf(src, roots, target);
      if (!other || other.root !== own.root || other.key === own.key || other.rest === '' || ENTRY.test(other.rest)) return;
      context.report({
        node: source,
        message:
          `\`${spec}\` reaches inside the feature \`${other.key}\`: import what it exposes from its entry, ` +
          `\`${other.key}/index.ts\` (export the piece there if it isn't yet), or move the piece both use out of the feature`,
      });
    };
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source ?? node.argument?.literal ?? node.argument),
    };
  },
};

// garden/entry-only-reexports: a customer feature's entry (apps/customer/src/features/<feature>/index.ts) holds only
// `export { … } from './…'` (types too), a type, or a lazy loader `export const loadX = () => import('./…')…`. The build
// treats the entry as free of side effects (apps/customer/vite.config.ts, FEATURE_ENTRY), so a page importing one name
// through it loads only the file that name comes from; code of the entry's own would be dropped from pages that read none
// of it. An entry under another name (`index.tsx`) is not treated so, and is named here too.
const CUSTOMER_ENTRY = /\/apps\/customer\/src\/features\/[^/]+\/index\.([cm]?[jt]sx?)$/u;
const ENTRY_FIX =
  "a feature's entry only re-exports (`export { … } from './…'`), or exports a type or a lazy loader (`export const loadX = () => import('./…')`): move this into a file of the feature and re-export it from there";

/** Whether an expression is `import('…')`, or a call chained on one (`import('…').then(…)`). */
function isLazyImport(node) {
  if (node?.type === 'ImportExpression') return true;
  if (node?.type === 'CallExpression' && node.callee?.type === 'MemberExpression') return isLazyImport(node.callee.object);
  return false;
}

/** Whether a top-level statement of an entry is one it may hold. */
function entryMayHold(node) {
  if (node.type === 'ImportDeclaration') return node.importKind === 'type';
  if (node.type !== 'ExportNamedDeclaration') return false;
  if (node.source) return true;
  const declaration = node.declaration;
  if (!declaration) return node.exportKind === 'type';
  if (declaration.type === 'TSTypeAliasDeclaration' || declaration.type === 'TSInterfaceDeclaration') return true;
  if (declaration.type !== 'VariableDeclaration' || declaration.kind !== 'const') return false;
  return declaration.declarations.every(
    (d) => d.init?.type === 'ArrowFunctionExpression' && d.init.params.length === 0 && isLazyImport(d.init.body),
  );
}

const entryOnlyReexports = {
  meta: { type: 'problem', docs: { description: "A customer feature's entry holds only re-exports, types and lazy loaders." } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    const entry = CUSTOMER_ENTRY.exec(file);
    if (!entry) return {};
    return {
      Program(program) {
        if (entry[1] !== 'ts') {
          context.report({
            node: program,
            message: `name the entry index.ts: the build treats only index.ts as an entry (apps/customer/vite.config.ts, FEATURE_ENTRY)`,
          });
          return;
        }
        for (const node of program.body) if (!entryMayHold(node)) context.report({ node, message: ENTRY_FIX });
      },
    };
  },
};

export const crossFeatureImportRules = {
  'no-cross-feature-import': noCrossFeatureImport,
  'entry-only-reexports': entryOnlyReexports,
};
