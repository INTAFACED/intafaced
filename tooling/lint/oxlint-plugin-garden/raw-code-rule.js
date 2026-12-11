const FIX = {
  code: "show the room's words for the code (refusals.ts), or quote it as <RefusalReference code={…} /> (shared/refusal-reference)",
  at: "a stored time is not for people: format it with the locale's formatter (stamp, dayTime) and keep the raw value on <time dateTime>",
};
const FAILURE = /(?:refus\w*|fail\w*|err(?:or)?|result|res|outcome|reply|answer|said|problem|denial|reject\w*|stage\.failed)$/iu;
function machineKind(name, owner) {
  if (!name) return null;
  if (/^(?:refusal|error|reason|failure|reject|denial|deny)Code$/u.test(name)) return 'code';
  if (name === 'code' && owner && FAILURE.test(owner)) return 'code';
  if (/[a-z](?:At|Iso)$/u.test(name) && !/(?:Look|Aim|Hint|Format|Repe|Ch|Wh|Fl|Th)at$/u.test(name)) return 'at';
  return null;
}
const nameOf = (n) => (n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' && !n.computed ? n.property?.name : null);
const WRAPPERS = new Set(['ChainExpression', 'TSAsExpression', 'TSNonNullExpression', 'ParenthesizedExpression', 'TSSatisfiesExpression']);
const SHOWN_ATTR = new Set(['title', 'aria-label', 'placeholder', 'alt', 'label', 'aria-valuetext']);
function shown(node) {
  let n = node;
  while (n.parent) {
    const p = n.parent;
    if (p.type === 'JSXExpressionContainer') {
      const q = p.parent;
      if (q?.type === 'JSXElement' || q?.type === 'JSXFragment') return true;
      return q?.type === 'JSXAttribute' && SHOWN_ATTR.has(q.name?.name);
    }
    if (WRAPPERS.has(p.type)) n = p;
    else if (p.type === 'TemplateLiteral' && p.expressions.includes(n)) n = p;
    else if (p.type === 'LogicalExpression' && p.right === n) n = p;
    else if (p.type === 'LogicalExpression' && p.left === n && p.operator !== '&&') n = p;
    else if (p.type === 'BinaryExpression' && p.operator === '+') n = p;
    else if (p.type === 'ConditionalExpression' && p.test !== n) n = p;
    else return false;
  }
  return false;
}
const TEST = /(\.(test|spec|testkit|stories)\.[cm]?[jt]sx?$)|(\/(test|tests|__tests__|fixtures)\/)/u;
const noRawCodeOnScreen = {
  meta: { type: 'problem', docs: { description: 'A customer screen never prints a code, id, key or stored time as it is.' } },
  create(context) {
    if (TEST.test(String(context.filename ?? context.getFilename()))) return {};
    const check = (node) => {
      if (node.type === 'MemberExpression' && node.computed) return;
      if (node.type === 'Identifier' && node.parent?.type === 'MemberExpression' && node.parent.property === node && !node.parent.computed)
        return;
      const owner =
        node.type === 'MemberExpression'
          ? node.object?.type === 'MemberExpression'
            ? `${nameOf(node.object.object) ?? ''}.${nameOf(node.object) ?? ''}`
            : nameOf(node.object)
          : null;
      const kind = machineKind(nameOf(node), owner);
      if (kind && shown(node)) context.report({ node, message: `\`${nameOf(node)}\` is printed as it is: ${FIX[kind]}` });
    };
    return {
      MemberExpression: check,
      Identifier: check,
      CallExpression(node) {
        if (node.callee?.type === 'MemberExpression' && node.callee.property?.name === 'toISOString' && shown(node))
          context.report({ node, message: `toISOString() is printed as it is: ${FIX.at}` });
      },
    };
  },
};
export const rawCodeRules = { 'no-raw-code-on-screen': noRawCodeOnScreen };
