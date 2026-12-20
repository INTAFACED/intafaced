const isMetaUrl = (n) =>
  n?.type === 'MemberExpression' && n.object?.type === 'MetaProperty' && !n.computed && n.property?.name === 'url';
const isUrlOfModule = (n) =>
  n?.type === 'NewExpression' && n.callee?.type === 'Identifier' && n.callee.name === 'URL' && n.arguments.some(isMetaUrl);

const noHandFileUrl = {
  meta: {
    type: 'problem',
    docs: { description: 'A file URL is made from a path, and a path from a file URL, only by node:url.' },
  },
  create(context) {
    return {
      TemplateLiteral(node) {
        const head = node.quasis[0]?.value?.cooked ?? node.quasis[0]?.value?.raw ?? '';
        if (!head.startsWith('file://') || node.expressions.length === 0) return;
        context.report({
          node,
          message:
            "a file URL built by hand: on Windows a path is C:\\…, so \`file://\` + it is not the file's URL and never equals " +
            'import.meta.url. Use pathToFileURL(path).href from node:url; to ask whether this module is the script node ran, ' +
            'isEntry(import.meta.url) from tooling/scripts/is-entry.mjs',
        });
      },
      MemberExpression(node) {
        if (node.computed || node.property?.name !== 'pathname' || !isUrlOfModule(node.object)) return;
        context.report({
          node,
          message:
            "a path read from a file URL's .pathname keeps /C:/ on Windows and %20 for a space: use fileURLToPath(new URL(…, " +
            'import.meta.url)) from node:url',
        });
      },
    };
  },
};

export const handFileUrlRules = { 'no-hand-file-url': noHandFileUrl };
