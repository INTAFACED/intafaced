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
