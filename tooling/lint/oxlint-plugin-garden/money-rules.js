const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__)\/)/u;
const isTest = (context) =>
  TEST_FILE.test(
    String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/'),
  );

function some(node, visit) {
  if (!node || typeof node !== 'object') return false;
  if (typeof node.type === 'string' && visit(node)) return true;
  for (const k in node) {
    if (k === 'parent' || k === 'loc' || k === 'range') continue;
    const v = node[k];
    if (Array.isArray(v)) {
      if (v.some((x) => some(x, visit))) return true;
    } else if (v && typeof v === 'object' && typeof v.type === 'string' && some(v, visit)) return true;
  }
  return false;
}

const MONEY = /(?:^|[a-z])(?:amount|balance|fee|price|notional|total|minor|cents|units)s?$/iu;
const propName = (m) =>
  m?.type === 'MemberExpression'
    ? m.computed
      ? m.property?.type === 'Literal' && typeof m.property.value === 'string'
        ? m.property.value
        : null
      : m.property?.name
    : null;

function moneyNumberCheck(n) {
  if (n?.type !== 'BinaryExpression' || !['===', '==', '!==', '!='].includes(n.operator)) return null;
  const [t, lit] = n.left?.type === 'UnaryExpression' ? [n.left, n.right] : [n.right, n.left];
  if (t?.type !== 'UnaryExpression' || t.operator !== 'typeof') return null;
  if (lit?.type !== 'Literal' || lit.value !== 'number') return null;
  let arg = t.argument;
  if (arg?.type === 'ChainExpression') arg = arg.expression;
  const name = propName(arg);
  if (!name || !MONEY.test(name)) return null;
  return { name, negated: n.operator.startsWith('!') };
}
function checksIn(test) {
  if (test?.type === 'LogicalExpression') return [...checksIn(test.left), ...checksIn(test.right)];
  const c = moneyNumberCheck(test);
  return c ? [c] : [];
}
const CONVERTERS = new Set(['String', 'Number', 'BigInt', 'Decimal', 'Big', 'BigNumber', 'parseFloat', 'parseInt']);
const CONVERT_METHODS = new Set(['toString', 'toFixed', 'toPrecision', 'toLocaleString']);
const converts = (branch) =>
  some(branch, (n) => {
    if (n.type === 'ThrowStatement') return false;
    if ((n.type === 'CallExpression' || n.type === 'NewExpression') && n.callee?.type === 'Identifier' && CONVERTERS.has(n.callee.name))
      return true;
    if (n.type === 'CallExpression' && n.callee?.type === 'MemberExpression' && CONVERT_METHODS.has(n.callee.property?.name)) return true;
    if (n.type === 'TemplateLiteral' && n.expressions.length > 0) return true;
    return false;
  });

const NUMBER_MONEY_MESSAGE =
  'money is never a number at the wire: refuse it (AGENTS.md floor 2); parse the body with the contract’s decimal-string schema from @intafaced/contracts';

const noNumberMoney = {
  meta: {
    type: 'problem',
    docs: {
      description: 'A money field that arrives as a number is refused, never converted; the customer app never makes money a float.',
    },
  },
  create(context) {
    if (isTest(context)) return /\.test\.[cm]?[jt]sx?$/u.test(String(context.filename)) ? {} : customerFloats(context, true);
    const check = (node) => {
      for (const c of checksIn(node.test)) {
        const numberBranch = c.negated ? node.alternate : node.consequent;
        if (numberBranch && converts(numberBranch)) {
          context.report({ node: node.test, message: `\`${c.name}\` accepted as a number and converted: ${NUMBER_MONEY_MESSAGE}` });
          return;
        }
      }
    };
    return { ConditionalExpression: check, IfStatement: check, ...customerFloats(context) };
  },
};

const SOURCE = /\.tsx?$/u;
const FOLDER_KINDS = new Set(['Number()', 'parseFloat()', 'new Number()', '.toFixed()', 'unary +']);
const UI_LEFT_OUT = /sparkline|chart|__gallery__|\.test\.|(^|\/)theme\/|(^|\/)lit\/fx\//iu;
const SCOPES = [
  {
    at: /\/apps\/customer\/src\/(.+)$/u,
    everyFile: true,
    where: 'a money folder (data/, the desk, the Options room)',
    kinds: (rel) =>
      (rel.startsWith('data/') && !rel.split('/').some((d) => d.startsWith('__')) && !/chart|sparkline/iu.test(rel.split('/').pop())) ||
      /^features\/trade\/screen\/(desk|options)\/[^/]+$/u.test(rel)
        ? FOLDER_KINDS
        : null,
  },
  { at: /\/packages\/ui\/src\/(.+)$/u, where: 'the UI kit', kinds: (rel) => (UI_LEFT_OUT.test(rel) ? null : FOLDER_KINDS) },
  {
    at: /\/packages\/i18n\/src\/(format\.ts)$/u,
    where: 'the i18n formatter',
    kinds: () => new Set(['Number()', 'parseFloat()', 'parseInt()', 'new Number()']),
  },
];
const MONEY_WORDS = new Set(
  'amount balance carry fee price notional total minor cents units cost pnl margin collateral equity premium strike payout principal volume size qty quantity px sz mark bid ask mid last spot oracle high low'.split(
    ' ',
  ),
);
const NOT_MONEY_WORDS = new Set(
  'bps pct percent ratio rate count index ms seconds places digits decimals precision width height page pages contrast seen'.split(' '),
);
let heldMoney = new Map();
const CANDLE_FIELDS = new Set(['o', 'h', 'l', 'c', 'v']);
const unwrap = (n) =>
  ['ChainExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression'].includes(n?.type)
    ? unwrap(n.expression)
    : n;
function moneyName(arg) {
  const n = unwrap(arg);
  if (n?.type === 'Identifier' && heldMoney.get(n.name)?.length) return `${n.name} (an element of ${heldMoney.get(n.name).at(-1)})`;
  if (n?.type === 'MemberExpression' && !n.computed && CANDLE_FIELDS.has(n.property?.name))
    return `${nameOf(n.object) ?? '…'}.${n.property.name}`;
  const name = nameOf(n);
  if (!name) return null;
  const parts = name
    .split(/_|-|(?<=[a-z0-9])(?=[A-Z])/u)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
  if (parts.some((w) => NOT_MONEY_WORDS.has(w))) return null;
  return parts.some((w) => MONEY_WORDS.has(w) || (w.endsWith('s') && MONEY_WORDS.has(w.slice(0, -1)))) ? name : null;
}
const EXIT_FILES = new Map([
  ['shared/chart-value.ts', 'chartValue'],
  ['next/base/dec.ts', 'toPixel'],
]);
const EXITS = new Set(EXIT_FILES.values());
const FLOAT_FIX =
  'keep money a decimal string and compute with parseAmount/formatAmount (@intafaced/money-math) or the data/decimal helpers ' +
  '(AGENTS.md floor 2); a value drawn on a chart goes through chartValue() from shared/chart-value or toPixel() from next/base/dec';
const EXIT_FIX =
  'chartValue() / toPixel() is a drawing-only float and never becomes text, a request body or money again: send or show the decimal string it was made from';
const NEG_FLOAT_FIX =
  'negating a decimal string via -Number(…) and turning it back into text makes a float (risking scientific notation and precision loss): use neg() from next/base/dec or @intafaced/money-math (AGENTS.md floor 2)';
const TEXT_CALLS = new Set([
  'String',
  'BigInt',
  'Decimal',
  'Big',
  'BigNumber',
  'parseAmount',
  'formatAmount',
  'displayAmount',
  'numberWords',
]);
const TEXT_METHODS = new Set(['toString', 'toFixed', 'toPrecision', 'toLocaleString', 'format', 'stringify']);
const SVG_GEOM_ATTRS = new Set([
  'd',
  'viewBox',
  'points',
  'transform',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'strokeDasharray',
  'strokeDashoffset',
]);
const SVG_PATH_START = /^[MLHVCSQTA](?:[\s,+-]*[\d.]+)*[\s,]*$/u;
const SVG_PATH_PART = /^[\s,MLHVCSQTAZ+-]*$/u;
const CSS_PIXEL_PART = /^(?:(?:translate[XY3d]*|scale[XY3d]*|rotate[XY3d]*|calc)\s*\(|[\s,()+-]*)(?:px)?[\s,()]*$/u;
const GEOM_CLIMB = new Set([
  'BinaryExpression',
  'TemplateLiteral',
  'ConditionalExpression',
  'LogicalExpression',
  'UnaryExpression',
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'Property',
  'ObjectExpression',
  'JSXExpressionContainer',
]);

function isInsideGeomAttr(node) {
  let cur = node.parent;
  let propKey = null;
  while (cur && GEOM_CLIMB.has(cur.type)) {
    if (cur.type === 'Property') propKey = keyName(cur.key);
    cur = cur.parent;
  }
  if (cur?.type !== 'JSXAttribute') return false;
  const attr = cur.name?.name;
  if (attr === 'style') return propKey !== 'content';
  return SVG_GEOM_ATTRS.has(attr);
}

function svgPathLiteral(n, re) {
  const u = unwrap(n);
  if (u?.type === 'Literal' && typeof u.value === 'string') return re.test(u.value);
  if (u?.type === 'ConditionalExpression') return svgPathLiteral(u.consequent, re) && svgPathLiteral(u.alternate, re);
  return false;
}

function isSvgPathConcat(node) {
  let root = node;
  while (root.parent?.type === 'BinaryExpression' && root.parent.operator === '+') root = root.parent;
  if (root.type !== 'BinaryExpression' || root.operator !== '+') return false;
  const parts = [];
  const collect = (n) => {
    if (n?.type === 'BinaryExpression' && n.operator === '+') {
      collect(n.left);
      collect(n.right);
    } else parts.push(n);
  };
  collect(root);
  if (!svgPathLiteral(parts[0], SVG_PATH_START)) return false;
  for (let i = 1; i < parts.length; i++) {
    const p = unwrap(parts[i]);
    if (p?.type === 'Literal' && typeof p.value === 'string' && !SVG_PATH_PART.test(p.value) && !SVG_PATH_START.test(p.value)) return false;
  }
  return true;
}

function isGeometryText(node) {
  if (isInsideGeomAttr(node)) return true;
  if (node.type === 'TemplateLiteral') {
    const quasis = node.quasis.map((q) => q.value?.cooked ?? '');
    if (quasis.some((q) => q.includes('px')) && quasis.every((q) => CSS_PIXEL_PART.test(q))) return true;
    if (SVG_PATH_START.test(quasis[0] ?? '') && quasis.slice(1).every((q) => SVG_PATH_PART.test(q))) return true;
    return false;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const isPx = (n) => n?.type === 'Literal' && n.value === 'px';
    if (isPx(node.left) || isPx(node.right)) return true;
    if (isSvgPathConcat(node)) return true;
    return false;
  }
  if (node.type === 'CallExpression' && isSvgPathConcat(node)) return true;
  return false;
}

function negatedFloatCall(n) {
  const u = unwrap(n);
  if (u?.type !== 'UnaryExpression' || u.operator !== '-') return null;
  const arg = unwrap(u.argument);
  return arg?.type === 'CallExpression' && floatCall(arg) ? arg : null;
}

function nameOf(n) {
  switch (n?.type) {
    case 'Identifier':
      return n.name;
    case 'MemberExpression':
      return propName(n) ?? (n.computed ? nameOf(n.object) : null);
    case 'CallExpression':
      if (n.callee?.type === 'Identifier' && ['String', 'Number'].includes(n.callee.name)) return nameOf(n.arguments[0]);
      return n.callee?.type === 'MemberExpression' ? nameOf(n.callee.object) : n.callee?.type === 'Identifier' ? n.callee.name : null;
    case 'TemplateLiteral':
      return n.expressions.length === 1 && n.quasis.every((q) => q.value?.cooked === '') ? nameOf(n.expressions[0]) : null;
    case 'LogicalExpression':
      return nameOf(n.left);
    case 'ChainExpression':
    case 'TSAsExpression':
    case 'TSNonNullExpression':
    case 'TSSatisfiesExpression':
    case 'ParenthesizedExpression':
      return nameOf(n.expression);
    default:
      return null;
  }
}
function floatCall(n) {
  const c = n.callee;
  const name = c?.type === 'Identifier' ? c.name : c?.type === 'MemberExpression' && !c.computed ? c.property?.name : null;
  if (name === 'parseFloat') return 'parseFloat()';
  if (name === 'parseInt') return 'parseInt()';
  if (name !== 'Number') return null;
  if (c.type === 'MemberExpression' && !['globalThis', 'window', 'self'].includes(c.object?.name)) return null;
  return 'Number()';
}

function customerFloats(context, strictOnly = false) {
  const path = String(context.filename).split('\\').join('/');
  const scope = SCOPES.find((x) => x.at.test(path));
  const rel = scope?.at.exec(path)[1];
  if (!rel || !SOURCE.test(rel)) return {};
  const strict = scope.kinds(rel);
  if ((strictOnly || !scope.everyFile) && !strict) return {};
  const exitFn = EXIT_FILES.get(rel);
  const scopes = [new Map()];
  const bindIds = (pat, out = []) => {
    if (!pat) return out;
    switch (pat.type) {
      case 'Identifier':
        out.push(pat.name);
        break;
      case 'AssignmentPattern':
        bindIds(pat.left, out);
        break;
      case 'RestElement':
        bindIds(pat.argument, out);
        break;
      case 'ArrayPattern':
        for (const e of pat.elements) bindIds(e, out);
        break;
      case 'ObjectPattern':
        for (const p of pat.properties) bindIds(p.type === 'Property' ? p.value : p.argument, out);
        break;
    }
    return out;
  };
  const pushScope = (params = []) => {
    const s = new Map();
    for (const p of params) for (const name of bindIds(p)) s.set(name, false);
    scopes.push(s);
  };
  const popScope = () => {
    if (scopes.length > 1) scopes.pop();
  };
  const hasExitVar = (name) => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].has(name)) return scopes[i].get(name);
    }
    return false;
  };
  const exitNames = new Set(EXITS);
  heldMoney = new Map();
  const held = [];
  const exitSpaces = new Set();
  const isExit = (n) =>
    n?.type === 'CallExpression' &&
    ((n.callee?.type === 'Identifier' && exitNames.has(n.callee.name)) ||
      (n.callee?.type === 'MemberExpression' &&
        !n.callee.computed &&
        exitSpaces.has(n.callee.object?.name) &&
        EXITS.has(n.callee.property?.name)));
  const holdsExit = (n) => {
    switch (n?.type) {
      case 'CallExpression': {
        if (isExit(n)) return true;
        const c = n.callee;
        if (c?.type === 'MemberExpression' && !c.computed) {
          if (c.object?.name === 'Math' && n.arguments.some(holdsExit)) return true;
          if (
            (c.property?.name === 'reduce' || c.property?.name === 'reduceRight') &&
            isFunction(n.arguments[0]) &&
            holdsExit(n.arguments[0].body)
          )
            return true;
        }
        return false;
      }
      case 'Identifier':
        return hasExitVar(n.name);
      case 'BinaryExpression':
      case 'LogicalExpression':
        return holdsExit(n.left) || holdsExit(n.right);
      case 'UnaryExpression':
        return holdsExit(n.argument);
      case 'ConditionalExpression':
        return holdsExit(n.consequent) || holdsExit(n.alternate);
      case 'ArrayExpression':
        return n.elements.some(holdsExit);
      case 'ObjectExpression':
        return n.properties.some((p) => holdsExit(p.type === 'Property' ? p.value : p.argument));
      case 'SpreadElement':
      case 'ChainExpression':
      case 'TSAsExpression':
      case 'TSNonNullExpression':
      case 'TSSatisfiesExpression':
      case 'ParenthesizedExpression':
        return holdsExit(n.argument ?? n.expression);
      default:
        return false;
    }
  };
  let inExit = 0;
  const enterFn = (node) => {
    if (exitFn && functionName(node) === exitFn) inExit += 1;
  };
  const leaveFn = (node) => {
    if (exitFn && functionName(node) === exitFn) inExit -= 1;
  };
  const float = (node, kind, arg) => {
    if (inExit) return;
    const name = moneyName(arg);
    if (name) context.report({ node, message: `\`${name}\` is money and ${kind} makes it a float: ${FLOAT_FIX}` });
    else if (strict?.has(kind)) context.report({ node, message: `${kind} in ${scope.where} makes a float: ${FLOAT_FIX}` });
  };
  const leak = (node, what) => context.report({ node, message: `${what} of a chartValue()/toPixel() result: ${EXIT_FIX}` });
  const checkNegFloat = (node, expr) => {
    if (inExit) return;
    const neg = negatedFloatCall(expr);
    if (!neg) return;
    const kind = floatCall(neg);
    if (moneyName(neg.arguments[0]) || strict?.has(kind)) return;
    context.report({ node, message: NEG_FLOAT_FIX });
  };
  return {
    BlockStatement: () => pushScope(),
    'BlockStatement:exit': popScope,
    FunctionDeclaration(node) {
      enterFn(node);
      pushScope(node.params);
    },
    'FunctionDeclaration:exit'(node) {
      popScope();
      leaveFn(node);
    },
    FunctionExpression(node) {
      pushScope(node.params);
    },
    'FunctionExpression:exit': popScope,
    ArrowFunctionExpression(node) {
      pushScope(node.params);
    },
    'ArrowFunctionExpression:exit': popScope,
    ForStatement: () => pushScope(),
    'ForStatement:exit': popScope,
    ForInStatement: () => pushScope(),
    'ForInStatement:exit': popScope,
    CatchClause(node) {
      pushScope(node.param ? [node.param] : []);
    },
    'CatchClause:exit': popScope,
    VariableDeclarator(node) {
      if (node.id?.type === 'Identifier' && isFunction(node.init)) {
        enterFn(node);
        scopes.at(-1).set(node.id.name, false);
      } else {
        const taint = holdsExit(node.init);
        for (const name of bindIds(node.id)) scopes.at(-1).set(name, taint);
      }
    },
    'VariableDeclarator:exit'(node) {
      if (node.id?.type === 'Identifier' && isFunction(node.init)) leaveFn(node);
    },
    AssignmentExpression(node) {
      if (node.left?.type === 'Identifier' && holdsExit(node.right)) {
        const name = node.left.name;
        for (let i = scopes.length - 1; i >= 0; i--) {
          if (scopes[i].has(name)) {
            scopes[i].set(name, true);
            return;
          }
        }
        scopes.at(-1).set(name, true);
      }
    },
    CallExpression(node) {
      const kind = floatCall(node);
      if (kind) return void (node.arguments[0] && float(node, kind, node.arguments[0]));
      const c = node.callee;
      const method = c?.type === 'MemberExpression' && !c.computed ? c.property?.name : null;
      const array = ARRAY_METHODS.has(method) ? moneyName(c.object) : null;
      const fn = node.arguments[0];
      if (array && floatFn(fn)) float(node, `.${method}(${floatFn(fn)})`, c.object);
      if (array && isFunction(fn)) {
        const params = (method.startsWith('reduce') ? [fn.params[1]] : method === 'sort' ? fn.params.slice(0, 2) : [fn.params[0]])
          .flatMap((x) => (x?.type === 'ArrayPattern' ? x.elements : [x]))
          .filter((x) => x?.type === 'Identifier')
          .map((x) => x.name);
        for (const name of params) heldMoney.set(name, [...(heldMoney.get(name) ?? []), nameOf(c.object) ?? array]);
        held.push([node, params]);
      }
      if (c?.type === 'MemberExpression' && c.object?.name === 'Array' && c.property?.name === 'from' && floatFn(node.arguments[1]))
        float(node, `Array.from(…, ${floatFn(node.arguments[1])})`, node.arguments[0]);
      if (strict && c?.type === 'MemberExpression' && !c.computed && c.property?.name === 'toFixed') float(node, '.toFixed()', c.object);
      if (c?.type === 'Identifier' && c.name === 'String' && node.arguments[0]) checkNegFloat(node, node.arguments[0]);
      if (c?.type === 'Identifier' && TEXT_CALLS.has(c.name) && node.arguments.some(holdsExit)) leak(node, `${c.name}()`);
      if (c?.type === 'MemberExpression' && !c.computed && TEXT_METHODS.has(c.property?.name)) {
        if (holdsExit(c.object) && !isGeometryText(node)) leak(node, `.${c.property.name}()`);
        else if (['format', 'stringify'].includes(c.property.name) && node.arguments.some(holdsExit)) leak(node, `.${c.property.name}()`);
      }
    },
    ForOfStatement(node) {
      pushScope();
      const array = moneyName(node.right);
      const id = node.left?.type === 'VariableDeclaration' ? node.left.declarations[0]?.id : null;
      if (!array || !id) return;
      const params = (id.type === 'ArrayPattern' ? id.elements : [id]).filter((x) => x?.type === 'Identifier').map((x) => x.name);
      for (const name of params) heldMoney.set(name, [...(heldMoney.get(name) ?? []), nameOf(node.right) ?? array]);
      held.push([node, params]);
    },
    'ForOfStatement:exit'(node) {
      popScope();
      if (held.at(-1)?.[0] !== node) return;
      for (const name of held.pop()[1]) heldMoney.get(name)?.pop();
    },
    JSXExpressionContainer(node) {
      if (['JSXElement', 'JSXFragment'].includes(node.parent?.type) && holdsExit(node.expression)) leak(node, 'JSX text');
    },
    'CallExpression:exit'(node) {
      if (held.at(-1)?.[0] !== node) return;
      for (const name of held.pop()[1]) heldMoney.get(name)?.pop();
    },
    ImportNamespaceSpecifier(node) {
      exitSpaces.add(node.local.name);
    },
    ImportSpecifier(node) {
      if (EXITS.has(node.imported?.name ?? node.imported?.value)) exitNames.add(node.local.name);
    },
    NewExpression(node) {
      if (node.callee?.type === 'Identifier' && node.callee.name === 'Number' && node.arguments[0])
        float(node, 'new Number()', node.arguments[0]);
      if (node.callee?.type === 'Identifier' && TEXT_CALLS.has(node.callee.name) && node.arguments.some(holdsExit))
        leak(node, `new ${node.callee.name}()`);
    },
    UnaryExpression(node) {
      if (node.operator === '+') float(node, 'unary +', node.argument);
    },
    TemplateLiteral(node) {
      if (node.expressions.length === 1 && node.quasis.every((q) => q.value?.cooked === '')) checkNegFloat(node, node.expressions[0]);
      if (node.expressions.some(holdsExit) && !isGeometryText(node)) leak(node, 'a template string');
    },
    BinaryExpression(node) {
      const text = (x) => (x?.type === 'Literal' && typeof x.value === 'string') || x?.type === 'TemplateLiteral';
      if (
        node.operator === '+' &&
        ((text(node.left) && holdsExit(node.right)) || (text(node.right) && holdsExit(node.left))) &&
        !isGeometryText(node)
      )
        leak(node, 'text joined to');
    },
  };
}
const ARRAY_METHODS = new Set([
  'map',
  'flatMap',
  'forEach',
  'filter',
  'some',
  'every',
  'find',
  'findIndex',
  'sort',
  'reduce',
  'reduceRight',
]);
const floatFn = (fn) =>
  fn?.type === 'Identifier' && ['Number', 'parseFloat', 'parseInt'].includes(fn.name)
    ? fn.name
    : fn?.type === 'MemberExpression' &&
        !fn.computed &&
        fn.object?.name === 'Number' &&
        ['parseFloat', 'parseInt'].includes(fn.property?.name)
      ? `Number.${fn.property.name}`
      : null;
const isFunction = (n) => n?.type === 'ArrowFunctionExpression' || n?.type === 'FunctionExpression';
const functionName = (n) => (n?.type === 'FunctionDeclaration' ? n.id?.name : n?.type === 'VariableDeclarator' ? n.id?.name : null);

const KEY_NAME = /idempotenc|clientRequestId|clientOrderId|requestKey|dedupe/iu;
const isRandomCall = (n) => {
  if (n.type !== 'CallExpression') return false;
  const c = n.callee;
  if (c?.type === 'Identifier') return c.name === 'randomUUID';
  if (c?.type !== 'MemberExpression' || c.computed) return false;
  const obj = c.object?.type === 'Identifier' ? c.object.name : null;
  const prop = c.property?.name;
  return prop === 'randomUUID' || (obj === 'Date' && prop === 'now') || (obj === 'Math' && prop === 'random');
};
const keyName = (n) => {
  if (!n) return null;
  if (n.type === 'Identifier') return n.name;
  if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
  if (n.type === 'MemberExpression') return propName(n) ?? null;
  return null;
};
const RANDOM_KEY_MESSAGE =
  'a request key must be a business key (`deposit:crypto-native:0xabc…`), stable across retries: build it from the ' +
  'business identity of the operation, never randomUUID(), Date.now() or Math.random() (AGENTS.md floor 3)';

function randomValue(n, randomConsts) {
  if (!n) return false;
  const r = (x) => randomValue(x, randomConsts);
  switch (n.type) {
    case 'CallExpression':
      if (isRandomCall(n)) return true;
      if (n.callee?.type === 'MemberExpression') return r(n.callee.object);
      if (n.callee?.type === 'Identifier' && n.callee.name === 'String') return r(n.arguments[0]);
      return false;
    case 'MemberExpression':
      return r(n.object);
    case 'Identifier':
      return randomConsts.has(n.name);
    case 'TemplateLiteral':
      return n.expressions.some(r);
    case 'BinaryExpression':
      return n.operator === '+' && (r(n.left) || r(n.right));
    case 'ConditionalExpression':
      return r(n.consequent) || r(n.alternate);
    case 'LogicalExpression':
      return r(n.left);
    case 'TSAsExpression':
    case 'TSNonNullExpression':
    case 'TSSatisfiesExpression':
    case 'ParenthesizedExpression':
    case 'ChainExpression':
      return r(n.expression);
    default:
      return false;
  }
}
const intoState = (prop) => {
  const call = prop.parent?.parent;
  return call?.type === 'CallExpression' && call.callee?.type === 'Identifier' && /^set[A-Z]/u.test(call.callee.name);
};

const noRandomRequestKey = {
  meta: {
    type: 'problem',
    docs: { description: 'Idempotency keys are business keys, not random values.' },
    schema: [{ type: 'object', properties: { anyRandomUUID: { type: 'boolean' } }, additionalProperties: false }],
  },
  create(context) {
    if (isTest(context)) return {};
    if (context.options[0]?.anyRandomUUID) {
      const any = (node) =>
        context.report({ node, message: `randomUUID in a file that must never mint a random key: ${RANDOM_KEY_MESSAGE}` });
      return {
        Identifier(node) {
          if (node.name === 'randomUUID') any(node);
        },
        Literal(node) {
          if (node.value === 'randomUUID') any(node);
        },
      };
    }
    const randomConsts = new Set();
    const pending = [];
    const site = (name, value, node) => {
      if (name && KEY_NAME.test(name) && value) pending.push([node, value, name]);
    };
    return {
      VariableDeclarator(node) {
        if (node.id?.type !== 'Identifier' || !node.init) return;
        if (randomValue(node.init, randomConsts)) randomConsts.add(node.id.name);
        site(node.id.name, node.init, node);
      },
      Property(node) {
        if ((!node.computed || node.key?.type === 'Literal') && !intoState(node)) site(keyName(node.key), node.value, node);
      },
      AssignmentExpression(node) {
        site(keyName(node.left), node.right, node);
      },
      'Program:exit'() {
        for (const [node, value, name] of pending)
          if (randomValue(value, randomConsts)) context.report({ node, message: `\`${name}\` is random: ${RANDOM_KEY_MESSAGE}` });
      },
    };
  },
};

export const moneyRules = { 'no-number-money': noNumberMoney, 'no-random-request-key': noRandomRequestKey };
