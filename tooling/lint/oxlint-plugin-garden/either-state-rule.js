const JOURNEY = /(?:^|\/)apps\/customer\/tests\/real-app\/[^/]+\.pw\.mjs$/u;
const isState = (n) => n?.type === 'Literal' && typeof n.value === 'string';
const LOOPS = new Set(['ForStatement', 'ForOfStatement', 'ForInStatement', 'WhileStatement', 'DoWhileStatement']);
const EACH = new Set(['forEach', 'every', 'map', 'some', 'filter', 'flatMap']);
function inLoop(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (LOOPS.has(n.type)) return true;
    const isFn = n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression';
    const call = n.parent;
    if (isFn && call?.type === 'CallExpression' && call.arguments.includes(n)) {
      const c = call.callee;
      if (c?.type === 'MemberExpression' && !c.computed && EACH.has(c.property?.name)) return true;
    }
  }
  return false;
}

function expectedArray(call) {
  if (call?.type !== 'CallExpression') return null;
  const c = call.callee;
  const isExpect =
    (c?.type === 'Identifier' && c.name === 'expect') ||
    (c?.type === 'MemberExpression' &&
      !c.computed &&
      c.object?.type === 'Identifier' &&
      c.object.name === 'expect' &&
      c.property?.name === 'soft');
  const arg = call.arguments[0];
  return isExpect && arg?.type === 'ArrayExpression' ? arg : null;
}

const noEitherStateMatch = {
  meta: { type: 'problem', docs: { description: 'A journey step pins the one state it names; it never accepts any of a list.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!JOURNEY.test(file)) return {};
    return {
      CallExpression(node) {
        const m = node.callee;
        if (m?.type !== 'MemberExpression' || m.computed || !['toContain', 'toContainEqual'].includes(m.property?.name)) return;
        const list = expectedArray(m.object);
        if (!list || list.elements.length < 2 || !list.elements.every(isState) || inLoop(node)) return;
        context.report({
          node,
          message:
            `either-state match: this passes on any of ${list.elements.length} states, so the step proves none: pin the one ` +
            "state the step names (`expect(x).toBe('qualified')`). When the step's words name a branch, set that branch up " +
            'and pin its state in its own check',
        });
      },
    };
  },
};

export const eitherStateRules = { 'no-either-state-match': noEitherStateMatch };
