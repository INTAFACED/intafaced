const FIX = "show the room's own words for the refusal's code (refusals.ts), never the service's sentence";
const OPERATOR_FIELDS = new Set(['residual', 'residuals', 'statusLine']);
const REPLY = /(?:failure|result)$/u;

const nameOf = (n) => (n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' && !n.computed ? n.property?.name : null);
const WRAPPERS = new Set(['ChainExpression', 'TSAsExpression', 'TSNonNullExpression', 'ParenthesizedExpression']);

function printed(node) {
  let n = node;
  while (n.parent) {
    const p = n.parent;
    if (p.type === 'JSXExpressionContainer' || p.type === 'TemplateLiteral') return true;
    if (WRAPPERS.has(p.type)) n = p;
    else if ((p.type === 'LogicalExpression' || p.type === 'BinaryExpression') && p.right === n) n = p;
    else if (p.type === 'ConditionalExpression' && p.test !== n) n = p;
    else return false;
  }
  return false;
}

const noServiceSentence = {
  meta: { type: 'problem', docs: { description: "A screen never prints a service's sentence." } },
  create(context) {
    return {
      MemberExpression(node) {
        if (node.computed) return;
        const field = node.property?.name;
        if (OPERATOR_FIELDS.has(field)) context.report({ node, message: `\`.${field}\` is the service's operator line: ${FIX}` });
        else if (field === 'message' && (REPLY.test(nameOf(node.object) ?? '') || printed(node)))
          context.report({ node, message: `\`.message\` is the service's sentence: ${FIX}` });
      },
    };
  },
};

export const serviceSentenceRules = { 'no-service-sentence': noServiceSentence };
