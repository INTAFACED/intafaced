// External: Playwright's getByLabel / getByText / getByRole({ name }) match any element whose name contains the string, case-insensitively.
const REAL_APP = /(?:^|\/)apps\/customer\/tests\/real-app\/.+\.mjs$/u;
const BY_STRING = new Set(['getByLabel', 'getByText', 'getByPlaceholder', 'getByTitle', 'getByAltText']);

const isString = (n) => (n?.type === 'Literal' && typeof n.value === 'string') || n?.type === 'TemplateLiteral';
const shown = (n) => (n.type === 'Literal' ? `'${n.value}'` : `\`${n.quasis.map((q) => q.value.cooked ?? q.value.raw).join('${…}')}\``);
const propOf = (obj, key) =>
  obj?.type === 'ObjectExpression'
    ? obj.properties.find(
        (p) => p.type === 'Property' && !p.computed && (p.key?.name === key || (p.key?.type === 'Literal' && p.key.value === key)),
      )
    : undefined;
const decidesExact = (obj) =>
  obj?.type === 'ObjectExpression' && (propOf(obj, 'exact') !== undefined || obj.properties.some((p) => p.type === 'SpreadElement'));

const message = (call, text) =>
  `\`${call}\` matches any element whose name contains ${text}, case-blind, so a later section or a random name ` +
  'that holds it breaks this step (J-support-public-10 #5, J-developer-06 #5, both red on main): add `{ exact: true }`, ' +
  'or pass a regex when a part match is meant';

const exactLocator = {
  meta: { type: 'problem', docs: { description: 'A journey locator named by a string matches that whole name.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!REAL_APP.test(file)) return {};
    return {
      CallExpression(node) {
        const c = node.callee;
        if (c?.type !== 'MemberExpression' || c.computed) return;
        const name = c.property?.name;
        if (BY_STRING.has(name)) {
          const [text, opts] = node.arguments;
          if (isString(text) && !decidesExact(opts) && opts?.type !== 'Identifier')
            context.report({ node, message: message(`${name}(${shown(text)})`, shown(text)) });
          return;
        }
        if (name === 'getByRole') {
          const opts = node.arguments[1];
          const n = propOf(opts, 'name');
          if (n && isString(n.value) && !decidesExact(opts))
            context.report({ node, message: message(`getByRole(…, { name: ${shown(n.value)} })`, shown(n.value)) });
        }
      },
    };
  },
};

export const exactLocatorRules = { 'exact-locator': exactLocator };
