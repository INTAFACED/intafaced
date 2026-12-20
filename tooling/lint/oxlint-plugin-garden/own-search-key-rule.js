const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const CUSTOMER = /(^|\/)apps\/customer\/src\//u;
const SEARCH_ENTRY = /(^|\/)apps\/customer\/src\/shared\/search-entry\.ts$/u;
const K_KEY = /^(?:k|KeyK)$/iu;
const FOLDS = new Set(['toLowerCase', 'toUpperCase', 'toLocaleLowerCase', 'toLocaleUpperCase']);

const nameOf = (node) => (node?.type === 'MemberExpression' && !node.computed ? node.property?.name : undefined);

function readsKey(node) {
  if (node?.type === 'ChainExpression') return readsKey(node.expression);
  if (node?.type === 'CallExpression') return FOLDS.has(nameOf(node.callee)) && readsKey(node.callee.object);
  if (node?.type === 'Identifier') return node.name === 'key' || node.name === 'code';
  return nameOf(node) === 'key' || nameOf(node) === 'code';
}

const noOwnSearchKey = {
  meta: { type: 'problem', docs: { description: 'The search key (⌘K, Ctrl K) is heard in one place.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename()).replaceAll('\\', '/');
    if (TEST_FILE.test(file) || !CUSTOMER.test(file) || SEARCH_ENTRY.test(file)) return {};
    const isK = (node) => node?.type === 'Literal' && typeof node.value === 'string' && K_KEY.test(node.value);
    return {
      BinaryExpression(node) {
        if (!/^[!=]==?$/u.test(node.operator)) return;
        if (!(isK(node.left) && readsKey(node.right)) && !(isK(node.right) && readsKey(node.left))) return;
        context.report({
          node,
          message:
            'a second listener for the search key: the box on screen says how it opens with `useSearchBox`, a page that has its own ' +
            'search field names it with `useSearchField`, and a button calls `openSearch()` (apps/customer/src/shared/search-entry.ts).',
        });
      },
    };
  },
};

export const ownSearchKeyRules = { 'no-own-search-key': noOwnSearchKey };
