const PRODUCT = /(?:^|\/)(?:apps|services|packages|sdks|sites|plugins)\//u;
const VENDORED = /\/(?:vendor|vendored|node_modules)\//u;
const DIRECTIVE = /^\s*(?:(?:oxlint|eslint)-|@ts-|prettier-ignore|biome-ignore|c8 |istanbul |#(?:end)?region)/u;
const PRIVATE = /\bOWNER(?:\.md)?(?:\s+item)?\s+\d+|\bproject-state\b|DEFINITIVE_BUILD/u;
const CODE_SPAN = /`[^`\n]*`/gu;

export const citesPrivateRecord = (text) => !DIRECTIVE.test(text) && PRIVATE.test(text.replace(CODE_SPAN, ''));

const noHistoryComment = {
  meta: { type: 'suggestion', docs: { description: 'Product comments cite no record a reader of this public code cannot open.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!PRODUCT.test(file) || VENDORED.test(file)) return {};
    return {
      Program() {
        for (const c of context.sourceCode.getAllComments())
          if (citesPrivateRecord(c.value))
            context.report({
              loc: c.loc,
              message:
                "[private-record] this comment cites a record readers of this public code cannot open (an OWNER number or project-state): say the rule it stands for in the code's own words, or drop it; the PR carries the citation",
            });
      },
    };
  },
};

export const historyCommentRules = { 'no-history-comment': noHistoryComment };
