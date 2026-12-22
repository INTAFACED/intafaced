const CI_SCRIPT = /\/tooling\/ci\/[^/]+\.mjs$/u;
const ASKS_ITSELF = /\/tooling\/ci\/(api-budget|github-fetch|test-catches)\.mjs$/u;

const noPlainGh = {
  meta: { type: 'problem', docs: { description: 'A CI script runs gh through runGh, which waits for the hourly budget.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!CI_SCRIPT.test(file) || file.endsWith('.test.mjs') || ASKS_ITSELF.test(file)) return {};
    return {
      CallExpression(node) {
        const [command] = node.arguments;
        if (command?.type !== 'Literal' || command.value !== 'gh') return;
        context.report({
          node,
          message:
            'a plain gh call goes red for nothing when the shared hourly API budget is spent: call `runGh(args)` from ' +
            'tooling/ci/api-budget.mjs, which counts the call, waits for the reset and says when the budget is why',
        });
      },
    };
  },
};

export const oneGhRules = { 'no-plain-gh': noPlainGh };
