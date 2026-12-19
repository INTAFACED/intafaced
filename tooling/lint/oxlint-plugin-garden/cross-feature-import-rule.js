import { dirname, posix } from 'node:path';

const APP = /^(.*\/apps\/(customer|admin)\/src)\//u;
const ROOTS = { customer: ['features'], admin: ['components', 'lib', 'app/(console)'] };
const ENTRY = /^index(?:\.[cm]?[jt]sx?)?$/u;

function featureOf(src, roots, path) {
  for (const root of roots) {
    const base = `${src}/${root}/`;
    if (!path.startsWith(base)) continue;
    const [name, ...rest] = path.slice(base.length).split('/');
    if (!name || (rest.length === 0 && /\.[cm]?[jt]sx?$/u.test(name))) return undefined;
    return { root, key: `${root}/${name}`, rest: rest.join('/') };
  }
  return undefined;
}

function targetOf(src, file, source) {
  if (source?.type !== 'Literal' || typeof source.value !== 'string') return undefined;
  const spec = source.value;
  if (spec.startsWith('./') || spec.startsWith('../')) return posix.join(dirname(file), spec);
  return spec.startsWith('@/') ? posix.join(src, spec.slice(2)) : undefined;
}
const importsChecked = (check) => ({
  ImportDeclaration: (node) => check(node.source),
  ExportNamedDeclaration: (node) => check(node.source),
  ExportAllDeclaration: (node) => check(node.source),
  ImportExpression: (node) => check(node.source),
  TSImportType: (node) => check(node.source ?? node.argument?.literal ?? node.argument),
});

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
      const target = targetOf(src, file, source);
      if (!target) return;
      const other = featureOf(src, roots, target);
      if (!other || other.root !== own.root || other.key === own.key || other.rest === '' || ENTRY.test(other.rest)) return;
      context.report({
        node: source,
        message:
          `\`${source.value}\` reaches inside the feature \`${other.key}\`: import what it exposes from its entry, ` +
          `\`${other.key}/index.ts\` (export the piece there if it isn't yet), or move the piece both use out of the feature`,
      });
    };
    return importsChecked(check);
  },
};

const ADAPTERS = 'actions/adapters/';
const ONE_SENDER = 'actions/send.ts';
const TEST_FILE = /\.(?:test|spec|testkit)\.[cm]?[jt]sx?$/u;

const noAdapterImport = {
  meta: { type: 'problem', docs: { description: 'Only the one sender reaches the adapters that send money.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    const app = APP.exec(file);
    if (app?.[2] !== 'customer' || TEST_FILE.test(file)) return {};
    const own = file.slice(app[1].length + 1);
    if (own === ONE_SENDER || own.startsWith(ADAPTERS)) return {};
    const check = (source) => {
      const target = targetOf(app[1], file, source);
      if (!`${target}/`.startsWith(`${app[1]}/${ADAPTERS}`)) return;
      context.report({
        node: source,
        message: `only ${ONE_SENDER} imports an adapter: ask with \`useReview().ask(…)\` and let the one sender send what was confirmed`,
      });
    };
    return importsChecked(check);
  },
};

const CUSTOMER_ENTRY = /\/apps\/customer\/src\/features\/[^/]+\/index\.([cm]?[jt]sx?)$/u;
const ENTRY_FIX =
  "a feature's entry only re-exports (`export { … } from './…'`) or exports a type: move this, a lazy loader too, into a file of the feature (as features/trade/loaders.ts) and re-export it from there";

function entryMayHold(node) {
  if (node.type === 'ImportDeclaration') return node.importKind === 'type';
  if (node.type !== 'ExportNamedDeclaration') return false;
  if (node.source) return true;
  const declaration = node.declaration;
  if (!declaration) return node.exportKind === 'type';
  return declaration.type === 'TSTypeAliasDeclaration' || declaration.type === 'TSInterfaceDeclaration';
}

const entryOnlyReexports = {
  meta: { type: 'problem', docs: { description: "A customer feature's entry holds only re-exports and types." } },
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
  'no-adapter-import': noAdapterImport,
  'entry-only-reexports': entryOnlyReexports,
};
