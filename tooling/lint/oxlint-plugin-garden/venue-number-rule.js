const SCOPE = /(?:^|\/)(?:apps\/customer\/src|services\/svc-trade\/src\/(?:venue|grid|recurring|quant))\/.+\.tsx?$/u;
const TEST_FILE = /(\.(test|spec|testkit|fixtures)\.tsx?$)|(\/(test|tests|__tests__|testing|fixtures|harness)\/)/u;
const VENUE_WORDS =
  /slippage|priceband(?!watch)|maxleverage|minnotional|minordernotional|(?:asset|withdraw(?:al)?)decimals|venueagentmax|agent(?:validity|expiry)|(?:orders|cancels)peraction|namedagents/u;
const WRAPPERS = new Set(['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ChainExpression']);

const KEY_NAMES = /sessionkeynames?$/u;

const bare = (node) => {
  let n = node;
  while (WRAPPERS.has(n?.type)) n = n.expression;
  return n;
};

const wordsOf = (name) => (typeof name === 'string' ? name.replaceAll('_', '').toLowerCase() : '');

function nameOf(node) {
  const n = bare(node);
  if (n?.type === 'Identifier') return n.name;
  if (n?.type === 'MemberExpression' && !n.computed) return n.property.name;
  return n?.type === 'Literal' && typeof n.value === 'string' ? n.value : null;
}

const isUnitName = (n) => n?.type === 'Identifier' && /^(?:[A-Z]+_)*(?:MS|SECONDS?|MINUTES?|HOURS?|DAYS?)$/u.test(n.name);

const isKeyName = (node) => {
  const n = bare(node);
  return n?.type === 'ArrayExpression' ? n.elements.some(isKeyName) : typeof n?.value === 'string' && n.value !== '';
};

function isOwnValue(node) {
  const n = bare(node);
  if (n?.type === 'Literal') {
    if (typeof n.bigint === 'string') return n.bigint !== '0';
    if (typeof n.value === 'number') return n.value !== 0;
    return typeof n.value === 'string' && /^\d+(?:\.\d+)?$/u.test(n.value) && Number(n.value) !== 0;
  }
  if (n?.type === 'BinaryExpression') {
    const sides = [bare(n.left), bare(n.right)];
    return sides.some(isOwnValue) && sides.every((s) => isOwnValue(s) || isUnitName(s));
  }
  if (n?.type === 'ArrayExpression') return n.elements.length > 0 && n.elements.every(isOwnValue);
  return n?.type === 'CallExpression' && ['parseAmount', 'BigInt', 'Number'].includes(n.callee?.name) && isOwnValue(n.arguments[0]);
}

const FIX =
  "is the venue's or the owner's value, not this code's: a copy here drifts from what the venue takes. Read it from the venue's descriptor, " +
  'its market or `/venue/status`, share one export from packages/, and refuse by name when it is not set';

const noOwnVenueNumber = {
  meta: { type: 'problem', docs: { description: "A venue's rule is read from its owner, never restated by the code that uses it." } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!SCOPE.test(file) || TEST_FILE.test(file)) return {};
    const check = (named, value) => {
      const name = nameOf(named);
      const words = wordsOf(name);
      if ((VENUE_WORDS.test(words) && isOwnValue(value)) || (KEY_NAMES.test(words) && isKeyName(value)))
        context.report({ node: value, message: `\`${name}\` ${FIX}` });
    };
    return {
      VariableDeclarator: (node) => check(node.id, node.init),
      AssignmentPattern: (node) => check(node.left, node.right),
      PropertyDefinition: (node) => check(node.key, node.value),
      Property(node) {
        if (!node.computed && node.parent?.type === 'ObjectExpression') check(node.key, node.value);
      },
      LogicalExpression(node) {
        if (node.operator !== '&&' && bare(node.right)?.value !== 1) check(node.left, node.right);
      },
      JSXAttribute(node) {
        if (node.value?.type === 'JSXExpressionContainer') check({ type: 'Identifier', name: node.name?.name }, node.value.expression);
      },
    };
  },
};

export const venueNumberRules = { 'no-own-venue-number': noOwnVenueNumber };
