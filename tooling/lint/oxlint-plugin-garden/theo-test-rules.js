import {
  CAP_SCHEMA,
  TEST_FILE,
  VENDOR_OR_DIST,
  createCapTracker,
  isId,
  memberPath,
  propName,
  repoRelPath,
  unwrap,
} from './theo-allowlist.js';

const VI_MOCK_METHODS = new Set(['mock', 'doMock', 'spyOn']);
const WALL_CLOCK_CALLS = new Set(['Date.now', 'performance.now', 'process.hrtime', 'process.hrtime.bigint']);
const VI_MOCKING_FUNCTIONS = new Set(['fn', 'mock', 'setSystemTime', 'spyOn']);
const MOCK_METHODS = new Set([
  'mockImplementation',
  'mockImplementationOnce',
  'mockResolvedValue',
  'mockResolvedValueOnce',
  'mockReturnValue',
  'mockReturnValueOnce',
]);

function isMockingCall(callee) {
  const expr = unwrap(callee);
  if (!expr || expr.type !== 'MemberExpression') return false;
  const p = propName(expr.property);
  if (!p) return false;
  if (MOCK_METHODS.has(p)) return true;
  return VI_MOCKING_FUNCTIONS.has(p) && isId(expr.object, 'vi');
}

function isMockArgument(node) {
  let child = node;
  let cur = node.parent;
  while (cur) {
    if (cur.type === 'CallExpression' && cur.callee !== child && isMockingCall(cur.callee)) return true;
    child = cur;
    cur = cur.parent;
  }
  return false;
}

const noMockSoupInTests = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow vi.mock, vi.doMock, vi.spyOn, and Layer.mock in tests; prefer real-flow stories and pure unit tests.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!TEST_FILE.test(rel) || VENDOR_OR_DIST.test(rel)) return {};
    if (!/\b(?:vi|Layer)\b/u.test(context.sourceCode.text)) return {};
    const allow = createCapTracker(context, 'legacy-mock-soup-allowlist.json');
    return {
      CallExpression(node) {
        const expr = unwrap(node.callee);
        if (!expr || expr.type !== 'MemberExpression') return;
        if (expr.computed && expr.property.type === 'Identifier') return;
        const prop = propName(expr.property);
        if (!prop) return;
        let name = null;
        if (isId(expr.object, 'vi') && VI_MOCK_METHODS.has(prop)) name = `vi.${prop}`;
        else if (isId(expr.object, 'Layer') && prop === 'mock') name = 'Layer.mock';
        if (!name || allow()) return;
        context.report({
          node: node.callee,
          message:
            `Do not use ${name} in tests. Test pure logic with zero mocks, service flows with real in-memory/test-db stories, ` +
            'or app flows with an e2e/journey scenario; shrink legacy-mock-soup-allowlist.json as suites migrate.',
        });
      },
    };
  },
};

const noWallClockInTests = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow wall-clock readings (Date.now, new Date(), performance.now, process.hrtime) in tests.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!TEST_FILE.test(rel) || VENDOR_OR_DIST.test(rel)) return {};
    if (!/\b(?:Date|performance|hrtime)\b/u.test(context.sourceCode.text)) return {};
    const allow = createCapTracker(context, 'legacy-wall-clock-allowlist.json');
    const msg =
      'Wall-clock reading in a test; elapsed-time assertions flake under runner load. ' +
      'Use vi.useFakeTimers() + vi.setSystemTime(...), inject a Clock, or pass a fixed epoch.';
    return {
      CallExpression(node) {
        const path = memberPath(node.callee);
        if (!path || !WALL_CLOCK_CALLS.has(path.join('.'))) return;
        if (isMockArgument(node) || allow()) return;
        context.report({ node, message: msg });
      },
      NewExpression(node) {
        if (node.arguments.length > 0 || !isId(node.callee, 'Date')) return;
        if (isMockArgument(node) || allow()) return;
        context.report({ node, message: msg });
      },
    };
  },
};

export const theoTestRules = {
  'no-mock-soup-in-tests': noMockSoupInTests,
  'no-wall-clock-in-tests': noWallClockInTests,
};
