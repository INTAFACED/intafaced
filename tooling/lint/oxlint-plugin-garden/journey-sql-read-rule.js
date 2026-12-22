const fileOf = (context) =>
  String(context.filename ?? context.getFilename())
    .split('\\')
    .join('/');
const JOURNEY = /(?:^|\/)apps\/customer\/tests\/real-app\/.+\.mjs$/u;

const textOf = (n) => {
  if (n?.type === 'Literal' && typeof n.value === 'string') return n.value;
  if (n?.type === 'TemplateLiteral') return n.quasis.map((q) => q.value.cooked ?? q.value.raw).join('X');
  return null;
};

const READ = /^\s*(?:\(\s*)?(?:SELECT|WITH)\b/iu;
const TABLE = /\b(?:FROM|JOIN)\s+"?[a-z_][\w]*"?\."?[a-z_][\w]*/iu;
const noJourneySqlRead = {
  meta: { type: 'problem', docs: { description: "A journey checks what the page or the service's API shows, not its tables." } },
  create(context) {
    if (!JOURNEY.test(fileOf(context))) return {};
    return {
      TaggedTemplateExpression(node) {
        const text = textOf(node.quasi);
        if (text === null || !READ.test(text) || !TABLE.test(text)) return;
        context.report({
          node,
          message:
            "this journey reads a service's tables: check what the page shows, or ask the service through its own route " +
            '(the tRPC or HTTP call the room uses); a fact no route gives (a row that must be gone, a stored hash) keeps the ' +
            'read with `// oxlint-disable-next-line garden/no-journey-sql-read -- why`',
        });
      },
    };
  },
};

export const journeySqlReadRules = { 'no-journey-sql-read': noJourneySqlRead };
