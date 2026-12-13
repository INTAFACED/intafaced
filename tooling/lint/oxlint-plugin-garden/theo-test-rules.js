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
const TIMER_PROMISES_MODULES = new Set(['node:timers/promises', 'timers/promises']);
const TIMER_FUNCTIONS = new Set(['setTimeout', 'setInterval', 'setImmediate']);
const SLEEP_CALLS = new Set(['sleep', 'delay', 'wait', 'pause', 'waitMs']);
const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);
const COUNTER_OPERATORS = new Set(['<', '<=', '>', '>=']);
const TEST_FUNCTIONS = new Set(['describe', 'it', 'suite', 'test']);
const HOOK_FUNCTIONS = new Set(['afterAll', 'afterEach', 'beforeAll', 'beforeEach']);
const FOCUS_OR_SKIP_MODIFIERS = new Set(['only', 'skip', 'todo']);
const FOCUS_OR_SKIP_FUNCTIONS = new Set(['fdescribe', 'fit', 'xdescribe', 'xit', 'xtest']);
const TIMEOUT_OPTIONS = new Set(['retry', 'timeout']);
const SET_CONFIG_OPTIONS = new Set(['hookTimeout', 'retry', 'testTimeout']);
const LIVE_TEST_FILE = /\.live\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const QUARANTINE_PATTERN = /quarantine:\s*#\d+|https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/\d+/u;
const PROBED_SKIP_TITLE = /\(Postgres unavailable/u;

const isNode = (v) => typeof v === 'object' && v !== null && typeof v.type === 'string';

function someDescendant(node, match) {
  if (Array.isArray(node)) return node.some((c) => someDescendant(c, match));
  if (!isNode(node)) return false;
  if (match(node)) return true;
  if (FUNCTIONS.has(node.type)) return false;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'parent') continue;
    if (someDescendant(v, match)) return true;
  }
  return false;
}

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

const isPromiseExecutor = (fn) => fn.parent?.type === 'NewExpression' && fn.parent.arguments[0] === fn && isId(fn.parent.callee, 'Promise');

function isInsidePromiseExecutor(node) {
  let cur = node.parent;
  while (cur) {
    if (FUNCTIONS.has(cur.type)) return isPromiseExecutor(cur);
    cur = cur.parent;
  }
  return false;
}

const noRealTimeWaitInTests = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow real-time waits (timers/promises, sleep helpers, setTimeout in Promise or callback waits) in tests.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!TEST_FILE.test(rel) || VENDOR_OR_DIST.test(rel)) return {};
    if (!/\b(?:setTimeout|setInterval|setImmediate|sleep|delay|wait|pause|waitMs|timers\/promises)\b/u.test(context.sourceCode.text))
      return {};
    const allow = createCapTracker(context, 'legacy-real-time-wait-allowlist.json');
    const timerPromiseLocals = new Set();
    const timerPromiseNamespaces = new Set();
    let usesFakeTimers = false;
    const rawTimerNodes = [];
    const msg =
      'Real-time wait in a test. Await the promise/event/Deferred that marks the milestone, ' +
      'or drive timers deterministically with vi.useFakeTimers() and vi.advanceTimersByTimeAsync().';

    const report = (node) => {
      if (!allow()) context.report({ node, message: msg });
    };

    return {
      ImportDeclaration(node) {
        if (!TIMER_PROMISES_MODULES.has(node.source.value)) return;
        for (const s of node.specifiers) {
          if (s.type === 'ImportNamespaceSpecifier') timerPromiseNamespaces.add(s.local.name);
          else if (s.type === 'ImportSpecifier') {
            const imp = propName(s.imported);
            if (imp && TIMER_FUNCTIONS.has(imp)) timerPromiseLocals.add(s.local.name);
          }
        }
      },
      CallExpression(node) {
        const path = memberPath(node.callee);
        if (path && path.length === 2 && path[0] === 'vi' && path[1] === 'useFakeTimers') {
          usesFakeTimers = true;
          return;
        }
        const expr = unwrap(node.callee);
        if (expr?.type === 'Identifier' && timerPromiseLocals.has(expr.name)) {
          report(node.callee);
          return;
        }
        if (path && path.length === 2 && timerPromiseNamespaces.has(path[0]) && TIMER_FUNCTIONS.has(path[1])) {
          report(node.callee);
          return;
        }
        if (expr?.type === 'Identifier' && TIMER_FUNCTIONS.has(expr.name) && !timerPromiseLocals.has(expr.name)) {
          if (isInsidePromiseExecutor(node)) report(node.callee);
          else if (expr.name === 'setTimeout' || expr.name === 'setInterval') rawTimerNodes.push(node.callee);
        }
      },
      AwaitExpression(node) {
        const a = unwrap(node.argument);
        if (a?.type === 'CallExpression' && isId(a.callee)) {
          const name = unwrap(a.callee).name;
          if (SLEEP_CALLS.has(name) && !timerPromiseLocals.has(name)) report(a.callee);
        }
      },
      'Program:exit'() {
        if (usesFakeTimers) return;
        for (const n of rawTimerNodes) report(n);
      },
    };
  },
};

function isTickPromise(node) {
  const expr = unwrap(node);
  if (!expr) return false;
  if (expr.type === 'CallExpression') {
    const p = memberPath(expr.callee);
    return Boolean(p && p.length === 2 && p[0] === 'Promise' && p[1] === 'resolve');
  }
  if (expr.type !== 'NewExpression' || !isId(expr.callee, 'Promise')) return false;
  const [exec] = expr.arguments;
  if (isId(exec) && (unwrap(exec).name === 'setTimeout' || unwrap(exec).name === 'setImmediate')) return true;
  if (!isNode(exec) || !FUNCTIONS.has(exec.type)) return false;
  return someDescendant(
    exec.body,
    (c) =>
      c.type === 'CallExpression' && isId(c.callee) && (unwrap(c.callee).name === 'setTimeout' || unwrap(c.callee).name === 'setImmediate'),
  );
}

function isPollWait(node) {
  if (node.type === 'AwaitExpression') {
    if (isTickPromise(node.argument)) return true;
    const a = unwrap(node.argument);
    if (a?.type === 'CallExpression' && isId(a.callee) && SLEEP_CALLS.has(unwrap(a.callee).name)) return true;
    return false;
  }
  if (node.type === 'NewExpression') return isTickPromise(node);
  if (node.type === 'CallExpression') {
    if (isId(node.callee, 'setImmediate')) return true;
    const p = memberPath(node.callee);
    if (p && p.length === 2 && p[0] === 'Effect' && (p[1] === 'sleep' || p[1] === 'yieldNow')) return true;
  }
  return false;
}

const hasConditionalExit = (body) =>
  someDescendant(
    body,
    (n) =>
      n.type === 'IfStatement' &&
      someDescendant(
        [n.consequent, n.alternate],
        (c) => c.type === 'ReturnStatement' || c.type === 'BreakStatement' || c.type === 'ThrowStatement',
      ),
  );

const isNumericBound = (node) => {
  const n = unwrap(node);
  return Boolean(n && (n.type === 'Identifier' || (n.type === 'Literal' && typeof n.value === 'number')));
};

const updatesCounter = (node, name) =>
  someDescendant(
    node,
    (c) =>
      (c.type === 'UpdateExpression' && isId(c.argument, name)) ||
      (c.type === 'AssignmentExpression' && (c.operator === '+=' || c.operator === '-=') && isId(c.left, name)),
  );

function isCounterTest(loop) {
  if (!loop.test) return false;
  const expr = unwrap(loop.test);
  if (!expr || expr.type !== 'BinaryExpression' || !COUNTER_OPERATORS.has(expr.operator)) return false;
  const advances = [loop.body, loop.type === 'ForStatement' ? loop.update : null];
  return [
    [expr.left, expr.right],
    [expr.right, expr.left],
  ].some(([counter, bound]) => {
    const name = unwrap(counter);
    return Boolean(name && name.type === 'Identifier' && isNumericBound(bound) && updatesCounter(advances, name.name));
  });
}

const isTrueLiteral = (test) => {
  const n = unwrap(test);
  return Boolean(n && n.type === 'Literal' && n.value === true);
};

const hasPredicateExit = (loop) =>
  hasConditionalExit(loop.body) || (loop.test != null && !isTrueLiteral(loop.test) && !isCounterTest(loop));

const noPollingLoopInTests = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow polling loops spinning on sleep/timers in tests; await the milestone instead.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!TEST_FILE.test(rel) || VENDOR_OR_DIST.test(rel)) return {};
    const text = context.sourceCode.text;
    if (!/\b(?:for|while)\b/u.test(text) || !/\b(?:setTimeout|setImmediate|sleep|delay|wait|pause|waitMs|Promise|Effect)\b/u.test(text))
      return {};
    const allow = createCapTracker(context, 'legacy-polling-loop-allowlist.json');
    const msg =
      'Polling loop in a test. Spinning on sleep/timers is scheduler- and load-dependent. ' +
      'Await the event/promise/Deferred or use vi.waitFor() / expect.poll().';
    const check = (loop) => {
      if (!someDescendant(loop.body, isPollWait)) return;
      if (!hasPredicateExit(loop)) return;
      if (allow()) return;
      context.report({ node: loop, message: msg });
    };
    return { ForStatement: check, WhileStatement: check, DoWhileStatement: check };
  },
};

function chainRoot(node) {
  const n = unwrap(node);
  if (!n) return null;
  if (n.type === 'Identifier') return n.name;
  if (n.type === 'MemberExpression') return chainRoot(n.object);
  if (n.type === 'CallExpression') return chainRoot(n.callee);
  return null;
}

const isTestChain = (node) => TEST_FUNCTIONS.has(chainRoot(node));

function hasOption(node, names, mustBeTrue = false) {
  const n = unwrap(node);
  if (!n || n.type !== 'ObjectExpression') return false;
  return n.properties.some((p) => {
    if (p.type !== 'Property') return false;
    const k = propName(p.key);
    if (!k || !names.has(k)) return false;
    if (!mustBeTrue) return true;
    const v = unwrap(p.value);
    return Boolean(v && v.type === 'Literal' && v.value === true);
  });
}

const isNumLit = (node) => {
  const n = unwrap(node);
  return Boolean(n && n.type === 'Literal' && typeof n.value === 'number');
};

const isStrLit = (node) => {
  const n = unwrap(node);
  return Boolean(n && n.type === 'Literal' && typeof n.value === 'string');
};

function enclosingStatement(node) {
  let cur = node;
  while (cur.parent && !/(?:Statement|Declaration)$/u.test(cur.type)) cur = cur.parent;
  return cur;
}

const noTestTimeoutOrUnreasonedSkip = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow per-test timeouts and retries, and require a tracking issue for skipped or focused tests.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!TEST_FILE.test(rel) || VENDOR_OR_DIST.test(rel)) return {};
    const allow = createCapTracker(context, 'legacy-test-timeout-skip-allowlist.json');
    const checkTimeouts = !LIVE_TEST_FILE.test(rel);
    const timeoutMsg =
      'Per-test timeouts and retries hide waits that should be event-driven; the project timeout is the ceiling. ' +
      'Remove the override and await the milestone.';
    const skipMsg =
      'A skipped or focused test needs a tracking issue in the comment above it: `// quarantine: #1234 <why>`, or delete the dead test.';

    const reportUnlessQuarantined = (node, callNode) => {
      const firstArg = callNode?.arguments?.[0];
      if (firstArg?.type === 'Literal' && typeof firstArg.value === 'string' && PROBED_SKIP_TITLE.test(firstArg.value)) return;
      const comments = context.sourceCode.getCommentsBefore(enclosingStatement(node));
      if (comments.some((c) => QUARANTINE_PATTERN.test(c.value))) return;
      if (allow()) return;
      context.report({ node, message: skipMsg });
    };

    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (!callee) return;
        if (callee.type === 'MemberExpression' && chainRoot(callee.object) === 'vi' && propName(callee.property) === 'setConfig') {
          if (checkTimeouts && hasOption(node.arguments[0], SET_CONFIG_OPTIONS) && !allow()) {
            context.report({ node, message: timeoutMsg });
          }
          return;
        }
        if (callee.type === 'Identifier' && HOOK_FUNCTIONS.has(callee.name)) {
          if (checkTimeouts && isNumLit(node.arguments[1]) && !allow()) {
            context.report({ node, message: timeoutMsg });
          }
          return;
        }
        if (!isTestChain(callee)) return;
        const [, second, third] = node.arguments;
        if (checkTimeouts && (isNumLit(third) || hasOption(third, TIMEOUT_OPTIONS) || hasOption(second, TIMEOUT_OPTIONS)) && !allow()) {
          context.report({ node, message: timeoutMsg });
        }
        if (hasOption(second, FOCUS_OR_SKIP_MODIFIERS, true) || hasOption(third, FOCUS_OR_SKIP_MODIFIERS, true)) {
          reportUnlessQuarantined(node, node);
        }
      },
      Identifier(node) {
        if (!FOCUS_OR_SKIP_FUNCTIONS.has(node.name)) return;
        if (node.parent?.type !== 'CallExpression' || node.parent.callee !== node) return;
        reportUnlessQuarantined(node, node.parent);
      },
      MemberExpression(node) {
        const p = propName(node.property);
        if (!p || !FOCUS_OR_SKIP_MODIFIERS.has(p)) return;
        if (node.computed && !isStrLit(node.property)) return;
        if (!isTestChain(node.object)) return;
        const call = node.parent?.type === 'CallExpression' ? node.parent : null;
        reportUnlessQuarantined(node, call);
      },
    };
  },
};

export const theoTestRules = {
  'no-mock-soup-in-tests': noMockSoupInTests,
  'no-wall-clock-in-tests': noWallClockInTests,
  'no-real-time-wait-in-tests': noRealTimeWaitInTests,
  'no-polling-loop-in-tests': noPollingLoopInTests,
  'no-test-timeout-or-unreasoned-skip': noTestTimeoutOrUnreasonedSkip,
};
