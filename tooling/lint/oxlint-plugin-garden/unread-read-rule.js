const CUSTOMER = /(?:^|\/)apps\/customer\/src\/.+\.tsx?$/u;
const SOURCE = /(?:^|\/)(?:apps\/customer|services\/[^/]+|packages\/[^/]+)\/src\/.+\.tsx?$/u;
const TEST_FILE = /(\.(test|spec|testkit)\.tsx?$)|(\/(test|tests|__tests__|testing|fixtures|harness)\/)/u;
const MERGED = /\bdata\?\.[\s\S]*\?\./u;
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const WRAPPERS = new Set(['ChainExpression', 'ParenthesizedExpression', 'TSNonNullExpression', 'TSAsExpression']);

const bare = (n) => {
  let at = n;
  while (WRAPPERS.has(at?.type)) at = at.expression;
  return at;
};

function pathOf(node) {
  const n = bare(node);
  if (n?.type === 'Identifier') return n.name;
  if (n?.type !== 'MemberExpression' || n.computed) return null;
  const base = pathOf(n.object);
  return base === null ? null : `${base}.${n.property.name}`;
}

function readUnder(node) {
  let n = bare(node);
  let optional = false;
  while (n) {
    if (n.type === 'CallExpression') n = bare(n.callee);
    else if (n.type === 'MemberExpression') {
      const inner = bare(n.object);
      optional ||= n.optional === true;
      if (inner?.type === 'MemberExpression' && !inner.computed && inner.property.name === 'data' && n.optional)
        return pathOf(inner.object);
      if (inner?.type === 'Identifier' && inner.name === 'data' && n.optional) return '';
      n = inner;
    } else return null;
  }
  return null;
}

const isEmpty = (node) => {
  const n = bare(node);
  if (n?.type === 'ArrayExpression') return n.elements.length === 0;
  if (n?.type === 'ObjectExpression') return n.properties.length === 0;
  if (n?.type === 'NewExpression') return ['Map', 'Set'].includes(n.callee?.name) && n.arguments.length === 0;
  return n?.type === 'Literal' && (n.value === 0 || n.value === '' || n.value === '0' || n.value === false || n.bigint === '0');
};

function outermost(node) {
  let found = null;
  for (let n = node.parent; n; n = n.parent) if (FUNCTIONS.has(n.type)) found = n;
  return found;
}

function climb(node) {
  let n = node;
  while (n.parent && WRAPPERS.has(n.parent.type)) n = n.parent;
  return n;
}

const ANSWERED = new Set(['failure', 'error', 'status', 'state']);

function looksAt(scope, path) {
  let seen = false;
  const walk = (n) => {
    if (seen || !n || typeof n.type !== 'string') return;
    if (path === '') {
      if (n.type === 'Property' && n.parent?.type === 'ObjectPattern' && ANSWERED.has(n.key?.name)) seen = true;
    } else if (n.type === 'MemberExpression' && !n.computed && pathOf(n.object) === path && ANSWERED.has(n.property.name)) seen = true;
    else if ((n.type === 'Identifier' || n.type === 'MemberExpression') && pathOf(n) === path) {
      const at = climb(n);
      const p = at.parent;
      const declared = p?.type === 'VariableDeclarator' && p.id === at;
      const inMember = p?.type === 'MemberExpression';
      const key = (p?.type === 'Property' && p.key === at && !p.shorthand) || p?.type === 'JSXAttribute';
      if (!declared && !inMember && !key) seen = true;
    }
    if (!seen && n.type !== 'JSXIdentifier') {
      const isData =
        (path === '' && n.type === 'Identifier' && n.name === 'data') ||
        (path !== '' && n.type === 'MemberExpression' && !n.computed && n.property.name === 'data' && pathOf(n.object) === path);
      if (isData) {
        const at = climb(n);
        const p = at.parent;
        if (
          (p?.type === 'BinaryExpression' && /^[!=]==?$/u.test(p.operator)) ||
          (p?.type === 'UnaryExpression' && p.operator === '!') ||
          (p?.type === 'IfStatement' && p.test === at) ||
          (p?.type === 'ConditionalExpression' && p.test === at) ||
          (p?.type === 'LogicalExpression' && p.operator !== '??' && p.left === at)
        )
          seen = true;
      }
    }
    for (const [key, value] of Object.entries(n)) {
      if (key === 'parent' || !value || typeof value !== 'object') continue;
      if (Array.isArray(value)) value.forEach(walk);
      else walk(value);
    }
  };
  walk(scope);
  return seen;
}

const DATA_FIX =
  'an answer that has not come, or that the venue\'s rate limit held, is not an answer of "none": say what this shows when the read failed ' +
  '(its `failure`) or has not come (`data` is null), or pass the null on to a function that takes it';
const FAILED_FIX =
  'a read that failed is not a read that answered "none": let the error go up, or return null and let the caller say what not knowing means';

const NEXT = /(?:^|\/)apps\/customer\/src\/next\//u;
const FLATTENS = new Set(['known', 'useKnown', 'valueOf']);
/** `known(x) ?? []`, also through fields: `known(x)?.list ?? []`. */
function flattened(node) {
  let n = bare(node);
  while (n?.type === 'MemberExpression') n = bare(n.object);
  return n?.type === 'CallExpression' && n.callee.type === 'Identifier' && FLATTENS.has(n.callee.name) ? n.callee.name : null;
}
/** `known(x)?.length ?? 0`, where "not read" becomes "0". */
const counted = (node) => ['length', 'size'].includes(bare(node)?.property?.name) && flattened(node);
/** `'value' in k ? k.value : []`, the same by hand. */
function byHand({ test, consequent, alternate }) {
  const asks = bare(test);
  if (asks?.type !== 'BinaryExpression' || asks.operator !== 'in' || bare(asks.left)?.value !== 'value') return false;
  const of = pathOf(asks.right);
  let n = bare(consequent);
  while (n && !(n.type === 'MemberExpression' && n.property.name === 'value' && pathOf(n.object) === of))
    n = bare(
      n.type === 'CallExpression' ? n.callee : n.type === 'MemberExpression' ? n.object : n.type === 'LogicalExpression' ? n.left : null,
    );
  return of !== null && !!n && bare(alternate)?.type === 'ArrayExpression' && isEmpty(alternate);
}
const valueAt = (node, name) =>
  bare(node.properties.find((p) => p.type === 'Property' && (p.key.name ?? p.key.value) === name)?.value)?.value;
const LOST_FIX =
  "tells an answer that got lost as a no, and it may have been done. Say `{ result: 'unanswered', item, words }`: every screen then says that nobody knows yet";
const LIST_FIX =
  "makes a list that isn't read look empty. To go through what was read take `someRead(x)`, in a component `useSomeRead(live)`: it has no length, " +
  'so nobody can say "none" of it. To say "none" or how many, look at the reading itself: `x.is === \'known\'`';

const EMPTY_ANSWERS = new Set(['Map', 'Set']);
function isEmptyAnswer(node) {
  const n = bare(node);
  if (n?.type === 'ArrayExpression') return n.elements.length === 0;
  if (n?.type === 'ObjectExpression') return n.properties.some((p) => p.key?.name === 'value' && isEmptyAnswer(p.value));
  if (n?.type === 'NewExpression') return EMPTY_ANSWERS.has(n.callee?.name) && n.arguments.length === 0;
  return n?.type === 'Literal' && (n.bigint === '0' || n.value === '0');
}

function holds(type, node) {
  let found = false;
  const walk = (n) => {
    if (found || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (FUNCTIONS.has(n.type)) return;
    if (n.type === type) {
      found = true;
      return;
    }
    for (const [key, value] of Object.entries(n)) if (key !== 'parent') walk(value);
  };
  walk(node);
  return found;
}

const lastOf = (node) => (node?.type === 'BlockStatement' ? node.body.at(-1) : node);
const returnsEmpty = (node) => {
  const last = lastOf(node);
  return last?.type === 'ReturnStatement' && isEmptyAnswer(last.argument);
};
const setsEmpty = (node) => {
  const last = lastOf(node);
  const set = last?.type === 'ExpressionStatement' ? bare(last.expression) : null;
  return set?.type === 'AssignmentExpression' && set.operator === '=' && isEmptyAnswer(set.right);
};

function failedTest(test) {
  const n = bare(test);
  return (
    n?.type === 'UnaryExpression' &&
    n.operator === '!' &&
    bare(n.argument)?.type === 'MemberExpression' &&
    bare(n.argument).property?.name === 'ok'
  );
}

const unreadIsNotEmpty = {
  meta: { type: 'problem', docs: { description: 'A read that failed or has not answered is never taken for one that answered "none".' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!SOURCE.test(file) || TEST_FILE.test(file)) return {};
    const rules = {
      TryStatement(node) {
        const caught = node.handler?.body;
        if (!caught || !holds('AwaitExpression', node.block) || holds('ThrowStatement', caught)) return;
        if (returnsEmpty(caught) || setsEmpty(caught)) context.report({ node: lastOf(caught), message: FAILED_FIX });
      },
      IfStatement(node) {
        if (failedTest(node.test) && returnsEmpty(node.consequent)) context.report({ node: lastOf(node.consequent), message: FAILED_FIX });
      },
      CallExpression(node) {
        const callee = bare(node.callee);
        if (callee?.type !== 'MemberExpression' || callee.computed || callee.property.name !== 'catch') return;
        const handler = node.arguments[0];
        if (!FUNCTIONS.has(handler?.type)) return;
        if (isEmptyAnswer(handler.body) || returnsEmpty(handler.body)) context.report({ node: handler, message: FAILED_FIX });
      },
    };
    if (!CUSTOMER.test(file)) return rules;
    return {
      ...rules,
      ConditionalExpression(node) {
        if (NEXT.test(file) && byHand(node)) context.report({ node, message: `\`'value' in … ? … : []\` ${LIST_FIX}` });
      },
      ObjectExpression(node) {
        if (valueAt(node, 'result') === 'refused' && /(?:^|\.)no_answer$/u.test(valueAt(node, 'code') ?? ''))
          context.report({ node, message: `\`refused\` with \`no_answer\` ${LOST_FIX}` });
      },
      LogicalExpression(node) {
        if (node.operator !== '??') return;
        const by = NEXT.test(file) && bare(node.right)?.type === 'ArrayExpression' && isEmpty(node.right) ? flattened(node.left) : null;
        if (by) return context.report({ node, message: `\`${by}(…) ?? []\` ${LIST_FIX}` });
        const count = NEXT.test(file) && isEmpty(node.right) ? counted(node.left) : null;
        if (count) return context.report({ node, message: `\`${count}(…)?.length ?? 0\` ${LIST_FIX}` });
        const path = readUnder(node.left);
        if (path === null) return;
        const empty = isEmpty(node.right);
        if (!empty && !MERGED.test(context.sourceCode.getText(node.left))) return;
        const at = climb(node);
        const handedOn = empty && ['CallExpression', 'NewExpression'].includes(at.parent?.type) && at.parent.arguments.includes(at);
        const scope = outermost(node);
        if (handedOn || (scope && !looksAt(scope, path))) context.report({ node, message: `\`${path || 'data'}\`: ${DATA_FIX}` });
      },
    };
  },
};

export const unreadReadRules = { 'unread-is-not-empty': unreadIsNotEmpty };
