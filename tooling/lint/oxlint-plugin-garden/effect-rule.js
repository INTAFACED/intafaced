const TEST_FILE = /(\.(test|spec|testkit|render\.test)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing)\/)/u;

const repoPath = (context) => {
  const file = String(context.filename ?? context.getFilename())
    .split('\\')
    .join('/');
  const i = file.lastIndexOf('/apps/');
  if (i >= 0) return file.slice(i + 1);
  return file.startsWith('apps/') ? file : null;
};

const CUSTOMER = 'apps/customer/src/';
const ADMIN_APP = 'apps/admin/src/';
const HOMES = {
  [CUSTOMER]: {
    homes: [`${CUSTOMER}data/`, `${CUSTOMER}shared/`],
    fix: 'load data with useResource (src/shared/resource.ts) or a data hook (src/data/hooks.ts)',
    keep: 'is a hook in src/shared/, as resource.ts is',
  },
  [ADMIN_APP]: {
    homes: [`${ADMIN_APP}lib/hooks/`],
    fix: "load data with useResource (src/lib/hooks/use-resource.ts), as src/components/founder-names.ts does, or in the page's server component",
    keep: 'is a hook in src/lib/hooks/, as use-resource.ts is',
  },
};
const EFFECTS = new Set(['useEffect', 'useLayoutEffect']);
const noEffectInProduct = {
  meta: {
    type: 'problem',
    docs: {
      description: 'No useEffect in app product code; effects live in the data hooks (customer src/data, src/shared; admin src/lib/hooks).',
    },
  },
  create(context) {
    const path = repoPath(context);
    const app = path && Object.keys(HOMES).find((root) => path.startsWith(root));
    if (!app || TEST_FILE.test(path) || HOMES[app].homes.some((h) => path.startsWith(h))) return {};
    const { fix, keep } = HOMES[app];
    return {
      CallExpression(node) {
        const c = node.callee;
        const name = c?.type === 'Identifier' ? c.name : c?.type === 'MemberExpression' && !c.computed ? c.property?.name : null;
        if (!EFFECTS.has(name)) return;
        context.report({
          node: c,
          message:
            `${name} in product code: ${fix}; compute a value from props or state during render; reset state with a \`key\`; ` +
            `do an action in its event handler. Something outside React kept in step (a listener, a timer, a focus) ${keep}.`,
        });
      },
    };
  },
};

export const effectRules = { 'no-effect-in-product': noEffectInProduct };
