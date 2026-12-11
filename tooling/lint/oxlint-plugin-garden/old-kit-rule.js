// garden/no-old-kit: the customer app has one kit, `@intafaced/ui/lit` (intafaced issue 12069). The older kit at the
// package's root (`@intafaced/ui`: packages/ui/src/components and primitives.tsx) is the console's; a customer room built
// on it keeps the old look and has to be redesigned twice. Fires on an import, re-export or dynamic import of
// `@intafaced/ui` itself in apps/customer/src; its subpaths (`/lit`, `/lit/templates`, `/tokens`, `/a11y`, the CSS) stay
// free. The lit kit re-exports the logic a room still needs from the older files (freshness, hide balances, the brand).
// Judged by the lint ratchet with failInAddedFiles: a touched file may not gain one, and a new file may hold none
// (tooling/ci/lint-ratchet.mjs, tooling/lint/ratchet.json).
const CUSTOMER = /(^|\/)apps\/customer\/src\//u;
const OLD_KIT = '@intafaced/ui';
const FIX =
  "import the part from '@intafaced/ui/lit' (or '@intafaced/ui/lit/templates'), the customer app's one kit: Button tone and size, " +
  'Segmented, Dialog or Sheet, Table, KeyValue, Tabs, Field, Tag, EmptyState, StateBlock';

const noOldKit = {
  meta: { type: 'problem', docs: { description: "The customer app imports only the lit kit, never `@intafaced/ui`'s root." } },
  create(context) {
    const file = (context.filename ?? context.getFilename()).replaceAll('\\', '/');
    if (!CUSTOMER.test(file)) return {};
    const check = (node) => {
      if (node.source?.type === 'Literal' && node.source.value === OLD_KIT)
        context.report({ node, message: `\`${OLD_KIT}\` is the older kit: ${FIX}` });
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    };
  },
};

export const oldKitRules = { 'no-old-kit': noOldKit };
