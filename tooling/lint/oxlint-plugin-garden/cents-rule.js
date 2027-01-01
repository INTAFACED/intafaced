const SCOPE = /(?:^|\/)apps\/customer\/src\/next\/.+\.tsx?$/u;
const HOME = /(?:^|\/)apps\/customer\/src\/next\/base\/cents\.ts$/u;
const LEFT_OUT = /\.(?:test|spec|testkit|fixtures)\.tsx?$|\/testing\//u;
const WRAPPERS = new Set(['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ChainExpression']);

const USE =
  'two screens that round for themselves say two amounts of one thing. Take it from next/base/cents.ts: noBetter (what somebody gets, rounded down), ' +
  'noLess (what it costs, rounded up) or nearest (what was booked), centsDown / centsUp / centsNear on exact whole numbers, sharedCents or centsTo for parts ' +
  'that come to a sum, usd for the text, and hundredths or percentOf for a share or a multiple, which is no money';

const bare = (node) => {
  let n = node;
  while (WRAPPERS.has(n?.type)) n = n.expression;
  return n;
};
const nameOf = (node) => {
  const n = bare(node);
  return n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' && !n.computed ? n.property.name : '';
};
const is = (node, value) => bare(node)?.type === 'Literal' && bare(node).value === value;
const big = (node, value) => bare(node)?.type === 'Literal' && String(bare(node).bigint ?? '') === value;

/** What rounds to so many places, and where in its call the number stands. */
const ROUNDS = new Map([
  ['round', 1],
  ['roundScaled', 1],
  ['inUnits', 1],
  ['toFixedString', 1],
]);
/** The same by a step. */
const STEPS = new Set(['toStep', 'downTo', 'upTo']);
const READS = new Set(['dec', 'parse', 'parseAmount', 'toAtoms']);
/** What writes dollars. A float cut to two digits on its way in there is a rounding of its own. */
const WRITES = new Set(['cash', 'usd', 'money', 'exact', 'dollars', 'makes', 'gets', 'costs']);

/** `v.toFixed(2)`, also as one side of a choice. */
const isCutFloat = (node) => {
  const n = bare(node);
  if (n?.type === 'ConditionalExpression') return isCutFloat(n.consequent) || isCutFloat(n.alternate);
  return n?.type === 'CallExpression' && nameOf(n.callee) === 'toFixed' && is(n.arguments[0], 2);
};

const centsInOnePlace = {
  meta: {
    type: 'problem',
    docs: { description: 'An amount becomes cents in one place, next/base/cents.ts, and its name says which way.' },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!SCOPE.test(file) || HOME.test(file) || LEFT_OUT.test(file)) return {};
    const tell = (node, what) => context.report({ node, message: `${what}: ${USE}` });
    return {
      CallExpression(node) {
        const name = nameOf(node.callee),
          given = node.arguments;
        if (ROUNDS.has(name) && is(given[ROUNDS.get(name)], 2)) tell(node, `${name}(…, 2) rounds to the cent by itself`);
        else if (STEPS.has(name) && is(given[1], '0.01')) tell(node, `${name}(…, '0.01') rounds to the cent by itself`);
        else if (READS.has(name) && is(given[0], '0.01')) tell(node, 'a cent of its own');
        else if (WRITES.has(name) && given.some(isCutFloat)) tell(node, `${name}(….toFixed(2)) rounds a float to the cent by itself`);
      },
      VariableDeclarator(node) {
        if (/^CENTS?$/iu.test(node.id?.name ?? '') && is(node.init, 2)) tell(node, 'the two digits of a cent under a name');
      },
      BinaryExpression(node) {
        if (node.operator === '**' && big(node.left, '10') && big(node.right, '16')) tell(node, 'a cent of its own (10n ** 16n)');
        // "$" + money(x): dollars written by hand, with the minus behind the sign.
        if (node.operator === '+' && is(node.left, '$') && nameOf(bare(node.right)?.callee) === 'money')
          tell(node, 'dollars written by hand');
      },
      TemplateLiteral(node) {
        for (const [i, one] of node.expressions.entries())
          if (node.quasis[i].value.cooked?.endsWith('$') && nameOf(bare(one)?.callee) === 'money') tell(one, 'dollars written by hand');
      },
    };
  },
};

export const centsRules = { 'cents-in-one-place': centsInOnePlace };
