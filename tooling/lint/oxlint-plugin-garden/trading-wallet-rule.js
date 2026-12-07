// garden/no-read-only-use-owner and garden/no-duplicate-wallet-bar: the customer app has ONE read-only trading wallet
// hook (`useTradingAddress` / `useTradingWallet` in apps/customer/src/features/trade/venue/VenueKit.tsx) and ONE
// `WalletBar` (apps/customer/src/features/trade/venue/WalletBar.tsx).
//
// Read-only screens that call `useOwner()` ignore a person's made INTAFACED wallet until a browser wallet connects
// (#10842, #11131, #11208, #11346, #11942); copies of `WalletBar` miss wallet fixes (#10886).
// - `garden/no-read-only-use-owner`: forbids `useOwner()` in apps/customer/src outside tests, VenueKit.tsx, and files
//   that sign or manage a trading session (`useVenueActions`, `useDeskSession`, `<DeskSessionProvider>`,
//   `signWithSessionKey`, or a wallet `.sign()` / `.sendSequence()` call in a file that uses the wallet).
// - `garden/no-duplicate-wallet-bar`: forbids defining a second `*WalletBar` component in apps/customer/src outside
//   tests and apps/customer/src/features/trade/venue/WalletBar.tsx.
//
// Both are ratcheted with `failInAddedFiles` (tooling/ci/lint-ratchet.mjs, tooling/lint/ratchet.json).
const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const CUSTOMER = /(^|\/)apps\/customer\/src\//u;
const VENUE_KIT = /(^|\/)apps\/customer\/src\/features\/trade\/venue\/VenueKit\.tsx$/u;
const ONE_WALLET_BAR = /(^|\/)apps\/customer\/src\/features\/trade\/venue\/WalletBar\.tsx$/u;

const SESSION_OR_SIGN_CALLS = new Set(['useVenueActions', 'useDeskSession', 'signWithSessionKey']);
const WALLET_IMPORTS = new Set(['useWallet', 'WalletProvider', 'walletTypedData']);
const WALLET_BAR_NAME = /WalletBar$/u;

const FIX_OWNER =
  'use `useTradingAddress()` (or `useTradingWallet()`) from the trade feature for read-only views; ' +
  'keep `useOwner()` in signing and session files only';

const FIX_WALLET_BAR =
  'import the one `WalletBar` from `features/trade/venue/WalletBar` (or `features/trade` outside trade) so wallet fixes land once';

const noReadOnlyUseOwner = {
  meta: {
    type: 'problem',
    docs: { description: 'Read-only views take the trading wallet from useTradingAddress(), not useOwner().' },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename()).replaceAll('\\', '/');
    if (TEST_FILE.test(file) || !CUSTOMER.test(file) || VENUE_KIT.test(file)) return {};

    const ownerNames = new Set(['useOwner']);
    const signingCalls = new Set(SESSION_OR_SIGN_CALLS);
    const sessionProviders = new Set(['DeskSessionProvider']);
    const ownerCallNodes = [];
    let importsWallet = false;
    let hasSignCall = false;
    let isSigningOrSession = false;

    const jsxName = (node) => {
      if (node?.type === 'JSXIdentifier') return node.name;
      if (node?.type === 'JSXMemberExpression') return node.property?.name;
      return undefined;
    };

    return {
      ImportDeclaration(node) {
        for (const sp of node.specifiers ?? []) {
          if (sp.type !== 'ImportSpecifier') continue;
          const imported = sp.imported?.name;
          const local = sp.local?.name;
          if (!imported || !local) continue;
          if (imported === 'useOwner') ownerNames.add(local);
          if (SESSION_OR_SIGN_CALLS.has(imported)) signingCalls.add(local);
          if (imported === 'DeskSessionProvider') sessionProviders.add(local);
          if (WALLET_IMPORTS.has(imported)) importsWallet = true;
        }
      },
      JSXOpeningElement(node) {
        const name = jsxName(node.name);
        if (name && sessionProviders.has(name)) isSigningOrSession = true;
      },
      CallExpression(node) {
        const c = node.callee;
        if (c?.type === 'Identifier') {
          if (ownerNames.has(c.name)) ownerCallNodes.push(node);
          if (signingCalls.has(c.name)) isSigningOrSession = true;
          if (c.name === 'useWallet') importsWallet = true;
          return;
        }
        if (c?.type === 'MemberExpression' && !c.computed && c.property?.type === 'Identifier') {
          const prop = c.property.name;
          if (prop === 'useOwner') ownerCallNodes.push(node);
          if (SESSION_OR_SIGN_CALLS.has(prop)) isSigningOrSession = true;
          if ((prop === 'sign' || prop === 'sendSequence') && !(c.object?.type === 'Identifier' && c.object.name === 'Math')) {
            hasSignCall = true;
          }
        }
      },
      'Program:exit'() {
        if (isSigningOrSession || (importsWallet && hasSignCall) || ownerCallNodes.length === 0) return;
        for (const node of ownerCallNodes) {
          context.report({
            node,
            message: `\`useOwner()\` reads only a connected browser wallet and ignores a made INTAFACED wallet: ${FIX_OWNER}.`,
          });
        }
      },
    };
  },
};

const isComponentInit = (node) =>
  node && (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression' || node.type === 'CallExpression');

const noDuplicateWalletBar = {
  meta: {
    type: 'problem',
    docs: { description: 'Only apps/customer/src/features/trade/venue/WalletBar.tsx may define WalletBar.' },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename()).replaceAll('\\', '/');
    if (TEST_FILE.test(file) || !CUSTOMER.test(file) || ONE_WALLET_BAR.test(file)) return {};

    const report = (node, name) => context.report({ node, message: `\`${name}\` is a second WalletBar definition: ${FIX_WALLET_BAR}.` });

    return {
      FunctionDeclaration(node) {
        if (node.id?.type === 'Identifier' && WALLET_BAR_NAME.test(node.id.name)) report(node.id, node.id.name);
      },
      ClassDeclaration(node) {
        if (node.id?.type === 'Identifier' && WALLET_BAR_NAME.test(node.id.name)) report(node.id, node.id.name);
      },
      VariableDeclarator(node) {
        if (node.id?.type === 'Identifier' && WALLET_BAR_NAME.test(node.id.name) && isComponentInit(node.init))
          report(node.id, node.id.name);
      },
    };
  },
};

export const tradingWalletRules = {
  'no-read-only-use-owner': noReadOnlyUseOwner,
  'no-duplicate-wallet-bar': noDuplicateWalletBar,
};
