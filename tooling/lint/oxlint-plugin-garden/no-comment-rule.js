import { unkept } from './comment-keep.mjs';

const relative = (file) => {
  for (const root of [process.cwd(), process.env.GARDEN_TREE].filter(Boolean))
    if (file.startsWith(root + '/')) return file.slice(root.length + 1);
  return file;
};

const MESSAGE =
  'a comment outside the keep-list: say it in a name, a type or a test, or delete it. Kept: directives and suppressions with their reason, licences, links, JSDoc types in JS, markers tools read, the label of a test-stack value starting LOCAL TEST or SMOKE RIG ONLY, and an External: line naming a vendor, browser or protocol constraint';

const noComment = {
  meta: { type: 'suggestion', docs: { description: 'Code says what it does in names; a comment stays only on the keep-list.' } },
  create(context) {
    const file = relative(
      String(context.filename ?? context.getFilename())
        .split('\\')
        .join('/'),
    );
    const sourceCode = context.sourceCode;
    return {
      Program() {
        if (sourceCode.text.slice(0, 8000).includes('\0')) return;
        const all = sourceCode.getAllComments();
        const at = new Map(all.map((c) => [c.start ?? c.range[0], c]));
        const parts = all.map((c) => ({ start: c.start ?? c.range[0], end: c.end ?? c.range[1] }));
        for (const c of unkept(file, sourceCode.text, parts)) context.report({ loc: at.get(c.start).loc, message: MESSAGE });
      },
    };
  },
};

export const noCommentRules = { 'no-comment': noComment };
