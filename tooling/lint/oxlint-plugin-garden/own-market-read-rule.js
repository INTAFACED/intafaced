// garden/no-own-market-read: screens read markets and prices from the one market catalogue
// (`apps/customer/src/data/market-catalogue.ts`), never from our own book (`useMarkets`, `useTickers`, raw `/markets`)
// or by linking to a hardcoded default spot/futures pair (`/trade/spot/BTC-USDT`, `/trade/spot/${defaultDeskPair}`).
// On the venue-only beta our own book is empty or lists delisted pairs, so screens that bypass the catalogue pass in
// CI with seeded test markets and break on the beta (intafaced#12369: #11105, #11742, #11743, #11750, #12317, #12318).
// Judged by the lint ratchet with failInAddedFiles: existing callers on main are each file's ceiling, and any new
// caller or added file fails (tooling/ci/lint-ratchet.mjs, tooling/lint/ratchet.json).
const CUSTOMER = /(?:^|\/)apps\/customer\/src\//u;
const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const CATALOGUE = /(?:^|\/)apps\/customer\/src\/data\/market-catalogue\.ts$/u;

const OWN_HOOKS = new Set(['useMarkets', 'useTickers']);
const REST_METHODS = new Set(['rest', 'get']);
const FETCH_GLOBALS = new Set(['window', 'globalThis', 'self']);

// Direct own-book REST path: '/markets', '/markets?limit=500', '/api/v1/markets'. Not '/venue/markets' or '/markets/<id>'.
const OWN_MARKETS_PATH = /^\/(?:api\/v1\/)?markets(?:$|\?)/u;
const FETCH_MARKETS_URL = /(?:^|\/)api\/v1\/markets(?:$|\?)|^\/markets(?:$|\?)/u;

// Hardcoded pair links: '/trade/spot/BTC-USDT', '/trade/spot/BTC-USDC?side=sell', '/trade/futures/BTC-PERP', '/exchange/ETH-USDT'.
const HARDCODED_PAIR_LINK = /^\/(?:trade\/(?:spot|futures)|exchange)\/[A-Z][A-Z0-9]{1,9}[-_][A-Z][A-Z0-9]{1,9}(?:$|[/?#])/u;
const DESK_LINK_PREFIX = /^\/(?:trade\/(?:spot|futures)|exchange)\//u;
const PAIR_LITERAL = /^[A-Z][A-Z0-9]{1,9}[-/_][A-Z][A-Z0-9]{1,9}$/u;

const CATALOGUE_FIX =
  'read the one market catalogue (`useMarketCatalogue`, `everyMarket` or `venueSpotMarkets` in apps/customer/src/data/market-catalogue.ts), ' +
  "which returns the venue's markets and prices when the venue door is on and our own book only when it is off";
const LINK_FIX =
  'link to `/trade` or derive the pair from `useMarketCatalogue` / `venueSpotMarkets` (apps/customer/src/data/market-catalogue.ts), ' +
  'never a hardcoded default pair that may not be listed or open on the venue';

/** Strip `as T`, `satisfies T`, `x!`, parentheses and `?.` chains. */
const bare = (n) => {
  let x = n;
  while (
    x &&
    (x.type === 'TSAsExpression' ||
      x.type === 'TSSatisfiesExpression' ||
      x.type === 'TSNonNullExpression' ||
      x.type === 'ParenthesizedExpression' ||
      x.type === 'TSTypeAssertion' ||
      x.type === 'ChainExpression')
  )
    x = x.expression;
  return x;
};

/** The static string value of a literal, or the first quasi of a template literal. */
const headText = (n) => {
  const x = bare(n);
  if (x?.type === 'Literal' && typeof x.value === 'string') return x.value;
  if (x?.type === 'TemplateLiteral') return x.quasis?.[0]?.value?.cooked ?? x.quasis?.[0]?.value?.raw ?? null;
  return null;
};

/** Every cooked quasi text of a literal or template literal. */
const quasiTexts = (n) => {
  const x = bare(n);
  if (x?.type === 'Literal' && typeof x.value === 'string') return [x.value];
  if (x?.type === 'TemplateLiteral') return (x.quasis ?? []).map((q) => q.value.cooked ?? q.value.raw ?? '');
  return [];
};

/** True when an AST expression tree references `defaultDeskPair` or a hardcoded pair string literal (e.g. `'BTC/USDT'`). */
function hasDefaultOrPair(root) {
  let found = false;
  const walk = (n) => {
    if (!n || found || typeof n !== 'object') return;
    if (n.type === 'Identifier' && n.name === 'defaultDeskPair') {
      found = true;
      return;
    }
    if (n.type === 'Literal' && typeof n.value === 'string' && PAIR_LITERAL.test(n.value)) {
      found = true;
      return;
    }
    for (const k in n) {
      if (k === 'parent') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
    }
  };
  walk(root);
  return found;
}

/** True when `callee` is `fetch`, `window.fetch`, `globalThis.fetch` or `self.fetch`. */
function isFetchCall(callee) {
  const c = bare(callee);
  if (c?.type === 'Identifier') return c.name === 'fetch';
  if (c?.type === 'MemberExpression' && !c.computed && c.property?.type === 'Identifier' && c.property.name === 'fetch') {
    const obj = bare(c.object);
    return obj?.type === 'Identifier' && FETCH_GLOBALS.has(obj.name);
  }
  return false;
}

const noOwnMarketRead = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Customer screens read markets and prices from data/market-catalogue.ts, never own-book hooks, raw /markets or hardcoded pair links.',
    },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!CUSTOMER.test(file) || TEST_FILE.test(file) || CATALOGUE.test(file)) return {};

    // Track aliased value imports of `useMarkets` / `useTickers` (e.g. `import { useMarkets as readOwn } from '../data'`).
    const hookAliases = new Map();

    return {
      ImportDeclaration(node) {
        if (node.importKind === 'type') return;
        for (const s of node.specifiers ?? []) {
          if (s.type !== 'ImportSpecifier' || s.importKind === 'type') continue;
          const imported = s.imported?.name;
          if (OWN_HOOKS.has(imported) && s.local?.name) hookAliases.set(s.local.name, imported);
        }
      },

      ExportSpecifier(node) {
        if (node.exportKind === 'type' || node.parent?.exportKind === 'type') return;
        const name = OWN_HOOKS.has(node.local?.name) ? node.local.name : OWN_HOOKS.has(node.exported?.name) ? node.exported.name : null;
        if (!name) return;
        context.report({
          node,
          message: `re-exporting \`${name}\` exposes the own-book read outside data/market-catalogue.ts: ${CATALOGUE_FIX}`,
        });
      },

      CallExpression(node) {
        const c = bare(node.callee);

        // 1. Direct, aliased, or member calls to useMarkets() / useTickers().
        if (c?.type === 'Identifier') {
          const hook = OWN_HOOKS.has(c.name) ? c.name : hookAliases.get(c.name);
          if (hook) {
            context.report({
              node,
              message: `\`${hook}()\` reads our own book instead of the venue catalogue: ${CATALOGUE_FIX}`,
            });
            return;
          }
        }
        if (c?.type === 'MemberExpression' && !c.computed && c.property?.type === 'Identifier' && OWN_HOOKS.has(c.property.name)) {
          context.report({
            node,
            message: `\`${c.property.name}()\` reads our own book instead of the venue catalogue: ${CATALOGUE_FIX}`,
          });
          return;
        }

        // 2. Raw `/markets` reads through api.rest('/markets', ...), client.get('/markets', ...), or fetch('/api/v1/markets').
        const firstArg = node.arguments?.[0];
        if (!firstArg) return;
        if (c?.type === 'MemberExpression' && !c.computed && c.property?.type === 'Identifier' && REST_METHODS.has(c.property.name)) {
          const path = headText(firstArg);
          if (typeof path === 'string' && OWN_MARKETS_PATH.test(path)) {
            context.report({
              node,
              message: `raw \`${path}\` read reads our own book instead of the venue catalogue: ${CATALOGUE_FIX}`,
            });
            return;
          }
        }
        if (isFetchCall(c) && quasiTexts(firstArg).some((s) => FETCH_MARKETS_URL.test(s))) {
          context.report({
            node,
            message: `raw \`/markets\` fetch reads our own book instead of the venue catalogue: ${CATALOGUE_FIX}`,
          });
        }
      },

      // 3. Hardcoded default pair links (string literals and template literals).
      Literal(node) {
        if (typeof node.value !== 'string') return;
        if (HARDCODED_PAIR_LINK.test(node.value)) {
          context.report({
            node,
            message: `hardcoded pair link \`${node.value}\`: ${LINK_FIX}`,
          });
        }
      },

      TemplateLiteral(node) {
        const first = node.quasis?.[0]?.value?.cooked ?? node.quasis?.[0]?.value?.raw ?? '';
        if (HARDCODED_PAIR_LINK.test(first)) {
          context.report({
            node,
            message: `hardcoded pair link \`${first}\`: ${LINK_FIX}`,
          });
          return;
        }
        if (DESK_LINK_PREFIX.test(first) && (node.expressions ?? []).some(hasDefaultOrPair)) {
          context.report({
            node,
            message: `hardcoded default pair link in \`${first}…\`: ${LINK_FIX}`,
          });
        }
      },
    };
  },
};

export const ownMarketReadRules = { 'no-own-market-read': noOwnMarketRead };
