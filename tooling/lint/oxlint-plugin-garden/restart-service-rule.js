const REAL_APP = /(^|\/)apps\/customer\/tests\/real-app\/[^/]+\.[cm]?js$/u;
const HOME = /(^|\/)apps\/customer\/tests\/real-app\/stack\.mjs$/u;
const TOOLS = new Set(['tool', 'toolAwaited']);
const VERBS = new Set(['restart', 'stop', 'start']);
const BLOCKING = new Set(['restartWith', 'restartWithSetting']);
const literal = (n) => (n?.type === 'Literal' ? n.value : undefined);

const restartThroughHelper = {
  meta: { type: 'problem', docs: { description: 'A journey restarts a stack service only through restartService.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!REAL_APP.test(file) || HOME.test(file)) return {};
    return {
      CallExpression(node) {
        const name = node.callee?.type === 'Identifier' ? node.callee.name : undefined;
        const [script, verb] = node.arguments;
        let what;
        if (TOOLS.has(name) && literal(script) === 'local-test-stack.mjs' && VERBS.has(literal(verb)))
          what = `\`${name}('local-test-stack.mjs', '${literal(verb)}', …)\``;
        else if (BLOCKING.has(name)) what = `\`${name}(…)\`, a blocking restart,`;
        else return;
        context.report({
          node,
          message:
            `${what} restarts a stack service by hand: a restart that blocks the worker, or does not drop the sockets Edge ` +
            'closed while it ran, sends the next call on a dead socket ("other side closed", #7449). Use ' +
            '`await restartService(service, settings)`, `await stopService(service)` or `await startService(service)` from ' +
            'apps/customer/tests/real-app/stack.mjs, which await the health-checked restart and drop the closed sockets',
        });
      },
    };
  },
};

export const restartServiceRules = { 'restart-through-helper': restartThroughHelper };
