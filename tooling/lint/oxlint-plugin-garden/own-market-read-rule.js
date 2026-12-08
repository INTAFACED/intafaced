// garden/no-own-market-read: screens read markets and prices from the one market catalogue
// (`apps/customer/src/data/market-catalogue.ts`), never from our own book (`useMarkets`, `useTickers`, raw `/markets`)
// or by linking to a hardcoded default spot/futures pair (`/trade/spot/BTC-USDT`, `/trade/spot/btc-usdt`,
// `/exchange/BTC%2FUSDT`, `/trade/spot/${defaultDeskPair}`).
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

// Hardcoded pair links: '/trade/spot/BTC-USDT', '/trade/spot/btc-usdt', '/exchange/BTC%2FUSDT', '/trade/futures/BTC-PERP'.
const DESK_SEGMENT = /^\/(?:trade\/(?:spot|futures)|exchange)\/([^/?#]+)(?:$|[/?#])/u;
const DESK_LINK_PREFIX = /^\/(?:trade\/(?:spot|futures)|exchange)\//u;
const UPPER_PAIR = /^[A-Z][A-Z0-9]{1,9}[-/_][A-Z][A-Z0-9]{1,9}$/u;
const KNOWN_QUOTE_PAIR = /^[A-Za-z][A-Za-z0-9]{1,9}[-/_](?:USDC|USDT|USD|PERP|BTC|ETH|EUR|GBP)$/iu;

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

/** Decode a URL segment safely; malformed escapes keep their raw text. */
function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** True when `value` spells a market pair (uppercase pair, or any case with a known quote/perp suffix, incl. `%2F`). */
function isPairLiteral(value) {
  const decoded = safeDecode(value);
  return UPPER_PAIR.test(decoded) || KNOWN_QUOTE_PAIR.test(decoded);
}

/** True when `text` is a desk link whose pair segment names a fixed pair (any case or URI-encoded `/`). */
function isHardcodedPairLink(text) {
  const m = DESK_SEGMENT.exec(text);
  return m ? isPairLiteral(m[1]) : false;
}

/** Extract static `{ head, texts }` from a string literal or template literal, or null. */
function staticStringOf(n) {
  const x = bare(n);
  if (x?.type === 'Literal' && typeof x.value === 'string') return { head: x.value, texts: [x.value] };
  if (x?.type === 'TemplateLiteral') {
    const texts = (x.quasis ?? []).map((q) => q.value.cooked ?? q.value.raw ?? '');
    return { head: texts[0] ?? '', texts };
  }
  return null;
}

/** True when an AST expression tree references `defaultDeskPair` or a hardcoded pair string literal (e.g. `'BTC/USDT'`). */
function hasDefaultOrPair(root) {
  let found = false;
  const walk = (n) => {
    if (!n || found || typeof n !== 'object') return;
    if (n.type === 'Identifier' && n.name === 'defaultDeskPair') {
      found = true;
      return;
    }
    if (n.type === 'Literal' && typeof n.value === 'string' && isPairLiteral(n.value)) {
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
    // Scope stack of same-file `const` string/template initializers (index 0 is module scope).
    const constScopes = [new Map()];
    const recordConst = (scope, decl) => {
      if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const') return;
      for (const d of decl.declarations ?? []) {
        if (d.id?.type !== 'Identifier' || !d.init) continue;
        const val = staticStringOf(d.init);
        if (val) scope.set(d.id.name, val);
        else scope.delete(d.id.name);
      }
    };
    const resolveStringArg = (node) => {
      const direct = staticStringOf(node);
      if (direct) return direct;
      const x = bare(node);
      if (x?.type !== 'Identifier') return null;
      for (let i = constScopes.length - 1; i >= 0; i -= 1) {
        const hit = constScopes[i].get(x.name);
        if (hit !== undefined) return hit;
      }
      return null;
    };

    return {
      Program(program) {
        // Pre-populate module-level `const` string bindings so declarations below a function resolve too.
        for (const st of program.body ?? []) {
          const decl = st.type === 'ExportNamedDeclaration' ? st.declaration : st;
          recordConst(constScopes[0], decl);
        }
      },

      BlockStatement() {
        constScopes.push(new Map());
      },

      'BlockStatement:exit'() {
        constScopes.pop();
      },

      VariableDeclaration(node) {
        if (constScopes.length > 1) recordConst(constScopes.at(-1), node);
      },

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

        // 2. Raw `/markets` reads through api.rest('/markets', ...), client.get('/markets', ...), or fetch('/api/v1/markets'),
        //    directly or via a same-file `const` path binding.
        const firstArg = node.arguments?.[0];
        if (!firstArg) return;
        const resolved = resolveStringArg(firstArg);
        if (!resolved) return;
        if (c?.type === 'MemberExpression' && !c.computed && c.property?.type === 'Identifier' && REST_METHODS.has(c.property.name)) {
          if (OWN_MARKETS_PATH.test(resolved.head)) {
            context.report({
              node,
              message: `raw \`${resolved.head}\` read reads our own book instead of the venue catalogue: ${CATALOGUE_FIX}`,
            });
            return;
          }
        }
        if (isFetchCall(c) && resolved.texts.some((s) => FETCH_MARKETS_URL.test(s))) {
          context.report({
            node,
            message: `raw \`/markets\` fetch reads our own book instead of the venue catalogue: ${CATALOGUE_FIX}`,
          });
        }
      },

      // 3. Hardcoded default pair links (string literals and template literals, any case or URI-encoded `/`).
      Literal(node) {
        if (typeof node.value !== 'string') return;
        if (isHardcodedPairLink(node.value)) {
          context.report({
            node,
            message: `hardcoded pair link \`${node.value}\`: ${LINK_FIX}`,
          });
        }
      },

      TemplateLiteral(node) {
        const first = node.quasis?.[0]?.value?.cooked ?? node.quasis?.[0]?.value?.raw ?? '';
        if (isHardcodedPairLink(first)) {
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
